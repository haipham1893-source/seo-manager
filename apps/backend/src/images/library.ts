import type { Logger } from "pino";
import type { FacebookService } from "../facebook/service.js";
import type { WordPressService } from "../wordpress/service.js";
import type { DriveImages } from "./drive.js";
import type { LocalAgents } from "../agent/service.js";

/**
 * Image library with several sources (W21). Add a source (e.g. Zalo) by implementing ImageSource
 * and listing it in SOURCE_ORDER; nothing else changes.
 */
export type SourceId = "wp" | "local" | "drive" | "fanpage" | "openverse";
/** Order used when images are picked automatically. Drive (W22) stays searchable but is no longer used (C19). */
export const SOURCE_ORDER: SourceId[] = ["wp", "local", "fanpage", "openverse"];
export const SOURCE_IDS: SourceId[] = ["wp", "local", "drive", "fanpage", "openverse"];
export const SOURCE_LABEL: Record<SourceId, string> = { wp: "Media web", local: "Máy tính", drive: "Google Drive", fanpage: "Fanpage", openverse: "Ảnh bản quyền mở" };

export interface LibImage {
  source: SourceId;
  /** WordPress media id when the image is already in the site's Media library. */
  wpId: number | null;
  url: string;
  thumb: string;
  title: string;
  /** Credit line required by the licence, shown under the image (Openverse). */
  credit: string | null;
}

export interface ImageSource {
  id: SourceId;
  search(websiteId: string, q: string): Promise<LibImage[]>;
}

class WpSource implements ImageSource {
  id = "wp" as const;
  constructor(private readonly wp: WordPressService) {}
  async search(websiteId: string, q: string) {
    if (!this.wp.isConnected(websiteId)) return [];
    return (await this.wp.searchMedia(websiteId, q)).map((m) => ({ source: this.id, wpId: m.id, url: m.url, thumb: m.thumb, title: m.title, credit: null }));
  }
}

class FanpageSource implements ImageSource {
  id = "fanpage" as const;
  constructor(private readonly fb: FacebookService) {}
  async search(websiteId: string, q: string) {
    return (await this.fb.searchPhotos(websiteId, q)).map((p) => ({ source: this.id, wpId: null, url: p.url, thumb: p.thumb, title: p.caption.slice(0, 120) || p.page, credit: null }));
  }
}

/** Openverse (WordPress.org): openly licensed images; only licences that allow commercial use. */
class OpenverseSource implements ImageSource {
  id = "openverse" as const;
  constructor(private readonly f: typeof fetch) {}
  async search(_websiteId: string, q: string) {
    const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&license_type=commercial&page_size=20&mature=false`;
    const r = await this.f(url, { headers: { accept: "application/json", "user-agent": "SEO-Manager/1.0" }, signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`openverse answered ${r.status}`);
    const j = (await r.json()) as { results?: { url: string; thumbnail?: string; title?: string; creator?: string; license?: string; license_version?: string; width?: number }[] };
    return (j.results ?? [])
      .filter((x) => x.url && (!x.width || x.width >= 600))
      .map((x) => ({
        source: this.id,
        wpId: null,
        url: x.url,
        thumb: x.thumbnail || x.url,
        title: x.title ?? "",
        credit: `Ảnh: ${x.creator || "không rõ tác giả"} / ${x.license === "cc0" || x.license === "pdm" ? x.license.toUpperCase() : `CC ${String(x.license ?? "").toUpperCase()} ${x.license_version ?? ""}`.trim()} (Openverse)`,
      }));
  }
}

class DriveSource implements ImageSource {
  id = "drive" as const;
  constructor(private readonly drive: DriveImages) {}
  search(_websiteId: string, q: string) {
    return this.drive.search(q);
  }
}

/** Images on the boss's computers (W23): thumbnails here, original pushed by the agent when picked. */
class LocalSource implements ImageSource {
  id = "local" as const;
  constructor(private readonly agents: LocalAgents) {}
  async search(_websiteId: string, q: string) {
    return this.agents.search(q).map((h) => ({ source: this.id, wpId: null, url: `local:${h.id}`, thumb: `/api/local/thumb/${h.id}`, title: h.title, credit: null }));
  }
}

export class ImageLibrary {
  private readonly sources: Record<SourceId, ImageSource>;
  constructor(
    private readonly wp: WordPressService,
    fb: FacebookService,
    private readonly drive: DriveImages,
    private readonly agents: LocalAgents,
    private readonly logger: Logger,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.sources = { wp: new WpSource(wp), local: new LocalSource(agents), drive: new DriveSource(drive), fanpage: new FanpageSource(fb), openverse: new OpenverseSource(fetchImpl) };
  }

  async search(websiteId: string, q: string, source: SourceId): Promise<LibImage[]> {
    try {
      return await this.sources[source].search(websiteId, q);
    } catch (e) {
      this.logger.warn({ source, err: e instanceof Error ? e.message : String(e) }, "image source failed");
      return [];
    }
  }

  /**
   * Up to `max` images for an article, sources in order, each query from most to least specific.
   * Images not yet in the site's Media library are imported into it (needed for the featured image).
   */
  async pick(websiteId: string, queries: string[], max: number, altFor: (i: number) => string): Promise<(LibImage & { wpId: number; alt: string })[]> {
    const chosen: LibImage[] = [];
    const seen = new Set<string>();
    for (const src of SOURCE_ORDER) {
      for (const q of queries) {
        if (chosen.length >= max) break;
        for (const im of await this.search(websiteId, q, src)) {
          if (chosen.length >= max) break;
          if (!seen.has(im.url)) {
            seen.add(im.url);
            chosen.push(im);
          }
        }
      }
      if (chosen.length >= max) break;
    }
    const out: (LibImage & { wpId: number; alt: string })[] = [];
    for (const im of chosen) {
      const alt = altFor(out.length);
      try {
        out.push(im.wpId ? { ...im, wpId: im.wpId, alt } : { ...(await this.importImage(websiteId, im, alt)), alt });
      } catch (e) {
        this.logger.warn({ source: im.source, err: e instanceof Error ? e.message : String(e) }, "image import failed");
      }
    }
    return out;
  }

  /** Downloads an outside image and uploads it to the site's Media library. */
  async importImage(websiteId: string, im: LibImage, alt: string): Promise<LibImage & { wpId: number }> {
    if (im.wpId) return { ...im, wpId: im.wpId };
    let mime: string;
    let data: Buffer;
    if (im.url.startsWith("local:")) {
      ({ mime, data } = await this.agents.requestOriginal(im.url.slice(6)));
    } else if (im.url.startsWith("drive:")) {
      ({ mime, data } = await this.drive.download(im.url.slice(6)));
    } else {
      if (!/^https:\/\//.test(im.url)) throw new Error("only https images");
      const r = await this.fetchImpl(im.url, { headers: { "user-agent": "SEO-Manager/1.0" }, signal: AbortSignal.timeout(60_000) });
      if (!r.ok) throw new Error(`image download answered ${r.status}`);
      mime = (r.headers.get("content-type") ?? "").split(";")[0]!.trim();
      data = Buffer.from(await r.arrayBuffer());
    }
    if (!/^image\/(jpeg|png|webp|gif)$/.test(mime)) throw new Error(`not an image (${mime})`);
    if (data.length > 8 * 1024 * 1024) throw new Error("image larger than 8 MB");
    const ext = mime.split("/")[1]!.replace("jpeg", "jpg");
    const name = `${alt || im.title || "anh"}`.slice(0, 60) + "." + ext;
    const m = await this.wp.uploadMedia(websiteId, name, mime, data, alt);
    return { ...im, wpId: m.id, url: m.url, thumb: m.thumb };
  }
}
