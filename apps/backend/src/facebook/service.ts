import type Database from "better-sqlite3";
import type { Logger } from "pino";
import { NotFoundError, type WebsitesRepo } from "../repos/websites.js";
import type { Vault } from "../security/vault.js";
import { FbError, GraphClient } from "./graph.js";

const APP = ["app", "fb", "app"] as const; // {app_id, app_secret}
const pageSecret = (pageId: string) => ["fb_pages", pageId, "token"] as const;

export interface PageRow {
  pageId: string;
  name: string;
  picture: string | null;
  websiteId: string | null;
  autoPost: boolean;
  canPost: boolean;
}

export interface FbPostResult {
  pageId: string;
  pageName: string;
  postId: string | null;
  error: string | null;
}

/**
 * Facebook Pages (W20). Page tokens live in the Vault; this class reads them and hands them only to GraphClient.
 * Never throws out of postArticle: a Facebook failure must not undo a WordPress publish.
 */
export class FacebookService {
  private readonly graph: GraphClient;
  constructor(
    private readonly sqlite: Database.Database,
    private readonly sites: WebsitesRepo,
    private readonly vault: Vault,
    private readonly logger: Logger,
    deps: { version: string; fetchImpl?: typeof fetch; now?: () => number },
  ) {
    this.graph = new GraphClient(deps.version, deps.fetchImpl);
    this.now = () => new Date((deps.now ?? Date.now)()).toISOString();
  }
  private readonly now: () => string;

  status() {
    const app = this.vault.getSecret(...APP);
    const appId = app ? (JSON.parse(app) as { app_id: string }).app_id : null;
    return { appSet: !!appId, appId, pages: this.pages() };
  }

  pages(): PageRow[] {
    return (this.sqlite.prepare("SELECT page_id, name, picture, website_id, auto_post, can_post FROM fb_pages ORDER BY name").all() as {
      page_id: string; name: string; picture: string | null; website_id: string | null; auto_post: number; can_post: number;
    }[]).map((r) => ({ pageId: r.page_id, name: r.name, picture: r.picture, websiteId: r.website_id, autoPost: !!r.auto_post, canPost: !!r.can_post }));
  }

  /** App ID + secret from the boss's Meta app, and a user token from Graph API Explorer → stores non-expiring Page tokens. */
  async connect(appId: string, appSecret: string, userToken: string) {
    if (!/^\d{5,20}$/.test(appId.trim())) throw new FbError("bad_app", "App ID must be digits");
    const longToken = await this.graph.longLivedUserToken(appId.trim(), appSecret.trim(), userToken.trim());
    const pages = await this.graph.pages(longToken);
    if (!pages.length) throw new FbError("no_pages", "the token sees no Pages (tick the Pages when granting access)");
    this.vault.putSecret(...APP, JSON.stringify({ app_id: appId.trim(), app_secret: appSecret.trim() }));
    const up = this.sqlite.prepare(
      `INSERT INTO fb_pages (page_id, name, picture, website_id, auto_post, can_post, connected_at) VALUES (?, ?, ?, NULL, 1, ?, ?)
       ON CONFLICT(page_id) DO UPDATE SET name = excluded.name, picture = excluded.picture, can_post = excluded.can_post, connected_at = excluded.connected_at`,
    );
    for (const p of pages) {
      this.vault.putSecret(...pageSecret(p.id), p.token);
      up.run(p.id, p.name, p.picture, p.canPost ? 1 : 0, this.now());
    }
    this.autoLink();
    this.logger.info({ pages: pages.length }, "facebook pages connected");
    return this.status();
  }

  /** Links a page to the website whose name or domain it resembles, when not linked yet. */
  private autoLink() {
    const sites = this.sites.list();
    const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]/g, "");
    for (const p of this.pages().filter((x) => !x.websiteId)) {
      const n = norm(p.name);
      const hit = sites.find((s) => {
        const host = norm(new URL(s.url).hostname.replace(/^www\./, "").split(".")[0]!);
        return (host.length >= 4 && n.includes(host)) || (norm(s.name).length >= 4 && n.includes(norm(s.name)));
      });
      if (hit) this.sqlite.prepare("UPDATE fb_pages SET website_id = ? WHERE page_id = ?").run(hit.id, p.pageId);
    }
  }

  setPage(pageId: string, p: { websiteId?: string | null; autoPost?: boolean }) {
    const cur = this.pages().find((x) => x.pageId === pageId);
    if (!cur) throw new NotFoundError(`page ${pageId} not connected`);
    if (p.websiteId && !this.sites.get(p.websiteId)) throw new NotFoundError(`website ${p.websiteId} not found`);
    this.sqlite
      .prepare("UPDATE fb_pages SET website_id = ?, auto_post = ? WHERE page_id = ?")
      .run(p.websiteId === undefined ? cur.websiteId : p.websiteId, (p.autoPost ?? cur.autoPost) ? 1 : 0, pageId);
    return this.status();
  }

  disconnect() {
    for (const p of this.pages()) this.vault.putSecret(...pageSecret(p.pageId), "");
    this.sqlite.prepare("DELETE FROM fb_pages").run();
    this.vault.putSecret(...APP, "");
  }

  pagesFor(websiteId: string, onlyAuto: boolean): PageRow[] {
    return this.pages().filter((p) => p.websiteId === websiteId && (!onlyAuto || p.autoPost));
  }

  /** Posts the article link on the given pages; records each result. */
  async postArticle(articleId: string, websiteId: string, message: string, link: string, onlyAuto: boolean): Promise<FbPostResult[]> {
    const out: FbPostResult[] = [];
    for (const p of this.pagesFor(websiteId, onlyAuto)) {
      let postId: string | null = null;
      let error: string | null = null;
      try {
        const token = this.vault.getSecret(...pageSecret(p.pageId));
        if (!token) throw new FbError("not_configured", "page token missing");
        postId = await this.graph.postLink(p.pageId, token, message, link);
      } catch (e) {
        error = e instanceof FbError ? `${FB_MESSAGES[e.code]} (${e.message})` : "Lỗi không mong đợi.";
        this.logger.warn({ pageId: p.pageId, articleId, err: e instanceof Error ? e.message : String(e) }, "facebook post failed");
      }
      this.sqlite
        .prepare("INSERT INTO fb_posts (article_id, page_id, post_id, error, created_at) VALUES (?, ?, ?, ?, ?)")
        .run(articleId, p.pageId, postId, error, this.now());
      out.push({ pageId: p.pageId, pageName: p.name, postId, error });
    }
    return out;
  }

  postsFor(articleId: string): FbPostResult[] {
    return (this.sqlite
      .prepare("SELECT f.page_id, coalesce(p.name, f.page_id) name, f.post_id, f.error FROM fb_posts f LEFT JOIN fb_pages p ON p.page_id = f.page_id WHERE f.article_id = ? ORDER BY f.created_at")
      .all(articleId) as { page_id: string; name: string; post_id: string | null; error: string | null }[])
      .map((r) => ({ pageId: r.page_id, pageName: r.name, postId: r.post_id, error: r.error }));
  }

  /** Photos of the website's linked Pages whose caption contains the words (W21). Cached 1 hour per page. */
  private photoCache = new Map<string, { at: number; photos: { id: string; caption: string; url: string; thumb: string }[] }>();
  async searchPhotos(websiteId: string, q: string) {
    const words = q.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
    const out: { id: string; caption: string; url: string; thumb: string; page: string }[] = [];
    for (const p of this.pagesFor(websiteId, false)) {
      let c = this.photoCache.get(p.pageId);
      if (!c || Date.now() - c.at > 3_600_000) {
        const token = this.vault.getSecret(...pageSecret(p.pageId));
        if (!token) continue;
        try {
          c = { at: Date.now(), photos: await this.graph.pagePhotos(p.pageId, token) };
          this.photoCache.set(p.pageId, c);
        } catch (e) {
          this.logger.warn({ pageId: p.pageId, err: e instanceof Error ? e.message : String(e) }, "facebook photos failed");
          continue;
        }
      }
      for (const ph of c.photos) {
        const cap = ph.caption.toLowerCase();
        const hits = words.filter((w) => cap.includes(w)).length;
        if (!words.length || hits >= Math.min(2, words.length)) out.push({ ...ph, page: p.name });
      }
    }
    return out;
  }
}

export const FB_MESSAGES: Record<string, string> = {
  bad_app: "App ID hoặc App Secret không đúng.",
  bad_token: "Token Facebook sai hoặc đã hết hạn. Tạo token mới trong Graph API Explorer rồi dán lại.",
  permission: "Token thiếu quyền đăng lên Trang. Khi tạo token, thêm quyền pages_manage_posts, pages_read_engagement, pages_show_list và tích chọn các Fanpage.",
  no_pages: "Token không thấy Fanpage nào. Khi Facebook hỏi, chọn các Fanpage cần dùng.",
  unreachable: "Không kết nối được tới Facebook.",
  bad_response: "Facebook báo lỗi.",
  not_configured: "Chưa kết nối Facebook, hoặc website chưa gắn Fanpage nào (Cài đặt → Facebook).",
};
