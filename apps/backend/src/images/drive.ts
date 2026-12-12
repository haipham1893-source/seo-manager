import type { Logger } from "pino";
import type { LibImage } from "./library.js";

/**
 * Images from a Google Drive folder that the boss syncs from his computers with Google Drive for desktop (W22).
 * Matching: words of the query against file name + parent folder names (accents ignored).
 */
export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  path: string; // parent folder names, for matching
}

const API = "https://www.googleapis.com/drive/v3";
export const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase();

export class DriveImages {
  private cache: { at: number; files: DriveFile[] } | null = null;
  constructor(
    private readonly token: () => Promise<string | null>,
    private readonly folderName: string,
    private readonly logger: Logger,
    private readonly f: typeof fetch = fetch,
  ) {}

  private async get<T>(path: string, token: string): Promise<T> {
    const r = await this.f(`${API}${path}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
    if (!r.ok) throw new Error(`drive answered ${r.status}`);
    return (await r.json()) as T;
  }

  private async list(q: string, token: string): Promise<{ id: string; name: string; mimeType: string }[]> {
    const out: { id: string; name: string; mimeType: string }[] = [];
    let pageToken = "";
    do {
      const j = await this.get<{ files: { id: string; name: string; mimeType: string }[]; nextPageToken?: string }>(
        `/files?q=${encodeURIComponent(q)}&fields=nextPageToken,files(id,name,mimeType)&pageSize=1000${pageToken ? `&pageToken=${pageToken}` : ""}`,
        token,
      );
      out.push(...j.files);
      pageToken = j.nextPageToken ?? "";
    } while (pageToken && out.length < 5000);
    return out;
  }

  /** All images in the folder and its subfolders (depth ≤ 3, ≤ 3000 files); cached 10 minutes. */
  async files(): Promise<DriveFile[]> {
    if (this.cache && Date.now() - this.cache.at < 600_000) return this.cache.files;
    const token = await this.token();
    if (!token) return [];
    const roots = await this.list(`name = '${this.folderName.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`, token);
    const files: DriveFile[] = [];
    let level = roots.map((r) => ({ id: r.id, path: "" }));
    for (let depth = 0; depth <= 3 && level.length && files.length < 3000; depth++) {
      const next: { id: string; path: string }[] = [];
      for (const folder of level) {
        for (const it of await this.list(`'${folder.id}' in parents and trashed = false`, token)) {
          if (it.mimeType === "application/vnd.google-apps.folder") next.push({ id: it.id, path: `${folder.path} ${it.name}` });
          else if (/^image\/(jpeg|png|webp|gif)$/.test(it.mimeType)) files.push({ ...it, path: folder.path });
        }
      }
      level = next;
    }
    this.cache = { at: Date.now(), files };
    this.logger.info({ files: files.length, folders: roots.length }, "drive image folder listed");
    return files;
  }

  async search(q: string): Promise<LibImage[]> {
    const words = norm(q).split(/\s+/).filter((w) => w.length > 1);
    const need = Math.min(2, words.length);
    return (await this.files())
      .filter((f) => {
        const hay = norm(`${f.path} ${f.name}`).replace(/[-_.]+/g, " ");
        return !words.length || words.filter((w) => hay.includes(w)).length >= need;
      })
      .slice(0, 30)
      .map((f) => ({ source: "drive" as const, wpId: null, url: `drive:${f.id}`, thumb: `/api/drive/thumb/${f.id}`, title: f.name.replace(/\.[a-z0-9]+$/i, ""), credit: null }));
  }

  /** File bytes for importing into the site's Media library. */
  async download(fileId: string): Promise<{ mime: string; data: Buffer }> {
    if (!/^[\w-]{10,}$/.test(fileId)) throw new Error("bad drive file id");
    const token = await this.token();
    if (!token) throw new Error("drive not connected");
    const r = await this.f(`${API}/files/${fileId}?alt=media`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(60_000) });
    if (!r.ok) throw new Error(`drive download answered ${r.status}`);
    return { mime: (r.headers.get("content-type") ?? "").split(";")[0]!.trim(), data: Buffer.from(await r.arrayBuffer()) };
  }

  /** Small preview for the picker (Drive thumbnails need the token, so the app serves them). */
  async thumbnail(fileId: string): Promise<{ mime: string; data: Buffer } | null> {
    if (!/^[\w-]{10,}$/.test(fileId)) return null;
    const token = await this.token();
    if (!token) return null;
    const meta = await this.get<{ thumbnailLink?: string }>(`/files/${fileId}?fields=thumbnailLink`, token);
    if (!meta.thumbnailLink) return null;
    const r = await this.f(meta.thumbnailLink.replace(/=s\d+$/, "=s320"), { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
    if (!r.ok) return null;
    return { mime: r.headers.get("content-type") ?? "image/jpeg", data: Buffer.from(await r.arrayBuffer()) };
  }
}
