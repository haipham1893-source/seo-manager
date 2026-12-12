import { newId } from "@seo/core";
import type Database from "better-sqlite3";
import type { Logger } from "pino";
import { ClaudeError, type ClaudeRunner } from "../claude/runner.js";
import { ConflictError, NotFoundError, type WebsitesRepo } from "../repos/websites.js";
import type { Vault } from "../security/vault.js";
import { auditPost, type Issue } from "../wordpress/audit.js";
import { WpError } from "../wordpress/client.js";
import type { WordPressService } from "../wordpress/service.js";
import type { FacebookService, FbPostResult } from "../facebook/service.js";
import { FbError } from "../facebook/graph.js";
import type { ImageLibrary } from "../images/library.js";
import { FB_SYSTEM, SYSTEM_PROMPT, buildFbPrompt, buildPrompt, cleanFbText, composeHtml, mediaQueries, parseDraft, sanitizeHtml, slugify, type ArticleImage } from "./prompt.js";

const TOKEN = ["app", "claude", "oauth_token"] as const;

export class BadImageError extends Error {}

export type ArticleStatus = "writing" | "ready" | "failed" | "published";

export interface Article {
  id: string;
  websiteId: string;
  keyword: string;
  notes: string;
  status: ArticleStatus;
  title: string;
  slug: string;
  metaDesc: string;
  html: string;
  images: ArticleImage[];
  fbText: string;
  fbPosts: FbPostResult[];
  /** Body with images, for preview. */
  preview: string;
  score: number | null;
  issues: Issue[];
  error: string | null;
  wpId: number | null;
  wpStatus: string | null;
  wpLink: string | null;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
}

export const CLAUDE_MESSAGES: Record<string, string> = {
  not_configured: "Chưa kết nối Claude. Vào Cài đặt để dán token.",
  auth: "Token Claude không hợp lệ hoặc đã hết hạn. Chạy lại `claude setup-token` rồi dán token mới.",
  limit: "Gói Claude đã hết hạn mức tạm thời. Thử lại sau.",
  timeout: "Claude trả lời quá lâu (hơn 5 phút). Thử lại.",
  failed: "Claude báo lỗi.",
  bad_output: "Claude trả về nội dung không đúng định dạng. Thử viết lại.",
  missing_cli: "Máy chủ chưa cài Claude Code CLI.",
};

/**
 * Claude writes articles (W16) that are published as NEW WordPress posts (W17).
 * Reads the token from the Vault and hands only the token string to the runner (D13).
 * One article at a time: the Max plan has a shared usage limit.
 */
export class WriterService {
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly sqlite: Database.Database,
    private readonly sites: WebsitesRepo,
    private readonly vault: Vault,
    private readonly wp: WordPressService,
    private readonly runner: ClaudeRunner,
    private readonly logger: Logger,
    private readonly deps: { now?: () => number; minWords?: number; fb?: FacebookService; images?: ImageLibrary } = {},
  ) {
    // Articles cut off by a restart.
    this.sqlite.prepare("UPDATE articles SET status = 'failed', error = ? WHERE status = 'writing'").run("Bị gián đoạn do máy chủ khởi động lại. Bấm Viết lại.");
  }

  private now() {
    return new Date((this.deps.now ?? Date.now)()).toISOString();
  }

  private token(): string {
    const t = this.vault.getSecret(...TOKEN);
    if (!t) throw new ClaudeError("not_configured", "no Claude token");
    return t;
  }

  status() {
    return { configured: !!this.vault.getSecret(...TOKEN) };
  }

  /** Checks the token with a tiny prompt, then stores it encrypted (W15). */
  async setToken(raw: string) {
    const token = raw.trim();
    const answer = await this.runner.run({ prompt: "Trả lời đúng một từ: OK", system: "Bạn chỉ trả lời OK.", token, timeoutMs: 90_000 });
    this.vault.putSecret(...TOKEN, token);
    this.logger.info({ answered: answer.trim().slice(0, 10) }, "claude token saved");
    return this.status();
  }

  removeToken() {
    this.vault.putSecret(...TOKEN, "");
  }

  async test() {
    await this.runner.run({ prompt: "Trả lời đúng một từ: OK", system: "Bạn chỉ trả lời OK.", token: this.token(), timeoutMs: 90_000 });
    return { ok: true };
  }

  list(websiteId: string): Article[] {
    this.site(websiteId);
    return (this.sqlite.prepare("SELECT * FROM articles WHERE website_id = ? ORDER BY created_at DESC").all(websiteId) as Row[]).map((r) => toArticle(r));
  }

  get(websiteId: string, id: string): Article {
    const r = this.sqlite.prepare("SELECT * FROM articles WHERE id = ? AND website_id = ?").get(id, websiteId) as Row | undefined;
    if (!r) throw new NotFoundError(`article ${id} not found`);
    return toArticle(r, this.deps.fb?.postsFor(id) ?? []);
  }

  /** Queues a new article; returns at once with status "writing". */
  create(websiteId: string, keyword: string, notes = ""): Article {
    this.site(websiteId);
    this.token();
    const id = newId();
    const now = this.now();
    this.sqlite
      .prepare("INSERT INTO articles (id, website_id, keyword, notes, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'writing', ?, ?)")
      .run(id, websiteId, keyword.trim(), notes.trim(), now, now);
    this.enqueue(websiteId, id);
    return this.get(websiteId, id);
  }

  /** Writes a failed or ready (not yet published) article again. */
  rewrite(websiteId: string, id: string): Article {
    const a = this.get(websiteId, id);
    if (a.status === "published") throw new ConflictError("article already published");
    if (a.status === "writing") return a;
    this.token();
    this.sqlite.prepare("UPDATE articles SET status = 'writing', error = NULL, updated_at = ? WHERE id = ?").run(this.now(), id);
    this.enqueue(websiteId, id);
    return this.get(websiteId, id);
  }

  /** Resolves when every queued article is done (tests). */
  idle(): Promise<void> {
    return this.queue;
  }

  private enqueue(websiteId: string, id: string) {
    this.queue = this.queue.then(() => this.write(websiteId, id)).catch(() => undefined);
  }

  private async write(websiteId: string, id: string) {
    const a = this.get(websiteId, id);
    const s = this.site(websiteId);
    try {
      const prompt = buildPrompt({
        siteName: s.name,
        siteUrl: s.url,
        keyword: a.keyword,
        notes: a.notes,
        existing: this.wp.linkTargets(websiteId),
        minWords: this.deps.minWords ?? 1200,
      });
      const text = await this.runner.run({ prompt, system: SYSTEM_PROMPT, token: this.token() });
      const d = parseDraft(text);
      const images = a.images.length ? a.images : await this.autoImages(websiteId, a.keyword, d.title);
      const audit = auditPost({ title: d.title, seoTitle: d.title, seoDesc: d.metaDescription, html: composeHtml(d.html, images, true), slug: d.slug, siteHost: new URL(s.url).host });
      this.sqlite
        .prepare("UPDATE articles SET status = 'ready', title = ?, slug = ?, meta_desc = ?, html = ?, images = ?, fb_text = ?, score = ?, issues = ?, error = NULL, updated_at = ? WHERE id = ?")
        .run(d.title, d.slug, d.metaDescription, d.html, JSON.stringify(images), d.facebookPost, audit.score, JSON.stringify(audit.issues), this.now(), id);
      this.logger.info({ article: id, score: audit.score }, "article written");
    } catch (e) {
      const msg = e instanceof ClaudeError ? `${CLAUDE_MESSAGES[e.code]}${e.code === "failed" ? " " + e.message : ""}` : "Lỗi không mong đợi khi viết bài.";
      this.logger.warn({ article: id, err: e instanceof Error ? e.message : String(e) }, "article failed");
      this.sqlite.prepare("UPDATE articles SET status = 'failed', error = ?, updated_at = ? WHERE id = ?").run(msg, this.now(), id);
    }
  }

  /** Up to 3 images: site Media → Fanpage photos → openly licensed images (W19, W21). Never fails the article. */
  private async autoImages(websiteId: string, keyword: string, title: string): Promise<ArticleImage[]> {
    if (!this.wp.isConnected(websiteId) || !this.deps.images) return [];
    try {
      const picked = await this.deps.images.pick(websiteId, mediaQueries(keyword), 3, (i) => (i === 0 ? title : `${keyword} - ảnh ${i + 1}`));
      return picked.map((p) => ({ wpId: p.wpId, url: p.url, thumb: p.thumb, alt: p.alt, credit: p.credit }));
    } catch (e) {
      this.logger.warn({ websiteId, err: e instanceof Error ? e.message : String(e) }, "auto images failed");
      return [];
    }
  }

  /** Images in the site's Media library, for the picker. */
  async searchMedia(websiteId: string, q: string) {
    this.site(websiteId);
    return this.wp.searchMedia(websiteId, q);
  }

  /** Uploads one image from the boss's computer to the site's Media library. */
  async uploadMedia(websiteId: string, p: { filename: string; mime: string; dataBase64: string; alt: string }) {
    this.site(websiteId);
    if (!/^image\/(jpeg|png|webp|gif)$/.test(p.mime)) throw new BadImageError("only jpg, png, webp or gif images");
    const data = Buffer.from(p.dataBase64, "base64");
    if (data.length > 8 * 1024 * 1024) throw new BadImageError("image larger than 8 MB");
    return this.wp.uploadMedia(websiteId, p.filename, p.mime, data, p.alt);
  }

  /** Edits title/slug/meta/html before publishing; re-scores. */
  update(websiteId: string, id: string, p: { title?: string; slug?: string; metaDesc?: string; html?: string; images?: ArticleImage[]; fbText?: string }): Article {
    const a = this.get(websiteId, id);
    // The Facebook text can still be edited after the WordPress publish (to post again).
    if (p.fbText !== undefined) this.sqlite.prepare("UPDATE articles SET fb_text = ? WHERE id = ?").run(p.fbText.trim().slice(0, 2000), id);
    if (Object.keys(p).every((k) => k === "fbText")) return this.get(websiteId, id);
    if (a.status !== "ready") throw new ConflictError("only a written, unpublished article can be edited");
    const title = p.title?.trim() || a.title;
    const slug = p.slug !== undefined ? slugify(p.slug) || a.slug : a.slug;
    const metaDesc = p.metaDesc !== undefined ? p.metaDesc.trim() : a.metaDesc;
    const html = p.html !== undefined ? sanitizeHtml(p.html) : a.html;
    const images = p.images ?? a.images;
    const audit = auditPost({ title, seoTitle: title, seoDesc: metaDesc, html: composeHtml(html, images, true), slug, siteHost: new URL(this.site(websiteId).url).host });
    this.sqlite
      .prepare("UPDATE articles SET title = ?, slug = ?, meta_desc = ?, html = ?, images = ?, score = ?, issues = ?, updated_at = ? WHERE id = ?")
      .run(title, slug, metaDesc, html, JSON.stringify(images), audit.score, JSON.stringify(audit.issues), this.now(), id);
    return this.get(websiteId, id);
  }

  /** Creates a NEW WordPress post: draft or published (W17). */
  async publish(websiteId: string, id: string, status: "draft" | "publish"): Promise<Article> {
    const a = this.get(websiteId, id);
    if (a.status !== "ready") throw new ConflictError(a.status === "published" ? "article already sent to WordPress" : "article is not written yet");
    if (!this.wp.isConnected(websiteId)) throw new WpError("auth", "website is not connected to WordPress");
    const r = await this.wp.createPost(websiteId, {
      title: a.title,
      slug: a.slug,
      html: composeHtml(a.html, a.images, false),
      excerpt: a.metaDesc,
      status,
      metaDescription: a.metaDesc,
      featuredMedia: a.images[0]?.wpId,
    });
    const now = this.now();
    this.sqlite
      .prepare("UPDATE articles SET status = 'published', wp_id = ?, wp_status = ?, wp_link = ?, published_at = ?, updated_at = ? WHERE id = ?")
      .run(r.id, r.status, r.link, now, now, id);
    this.logger.info({ article: id, wpId: r.id, status: r.status }, "article sent to wordpress");
    // Live post → share on the website's Fanpages with auto-post on (W20). Never fails the publish.
    if (r.status === "publish" && this.deps.fb && this.deps.fb.pagesFor(websiteId, true).length) {
      await this.deps.fb.postArticle(id, websiteId, await this.fbTextFor(websiteId, a), r.link, true);
    }
    return this.get(websiteId, id);
  }

  /** Claude writes the Fanpage caption (for articles written before W20, or to rewrite it). */
  async writeFbText(websiteId: string, id: string): Promise<Article> {
    const a = this.get(websiteId, id);
    if (a.status !== "ready" && a.status !== "published") throw new ConflictError("article is not written yet");
    const text = a.html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const out = await this.runner.run({ prompt: buildFbPrompt({ title: a.title, metaDesc: a.metaDesc, text }), system: FB_SYSTEM, token: this.token(), timeoutMs: 120_000 });
    this.sqlite.prepare("UPDATE articles SET fb_text = ?, updated_at = ? WHERE id = ?").run(cleanFbText(out), this.now(), id);
    return this.get(websiteId, id);
  }

  /** Caption for posting: the stored one, else Claude writes it now, else the meta description. */
  private async fbTextFor(websiteId: string, a: Article): Promise<string> {
    if (a.fbText) return a.fbText;
    try {
      return (await this.writeFbText(websiteId, a.id)).fbText || a.metaDesc;
    } catch {
      return a.metaDesc;
    }
  }

  /** Manual (re)post of a live article to the website's Fanpages. */
  async shareOnFacebook(websiteId: string, id: string) {
    const a = this.get(websiteId, id);
    if (a.status !== "published" || a.wpStatus !== "publish" || !a.wpLink) throw new ConflictError("article is not live on the website yet");
    if (!this.deps.fb || !this.deps.fb.pagesFor(websiteId, false).length) throw new FbError("not_configured", "no Facebook Page linked to this website");
    await this.deps.fb.postArticle(id, websiteId, await this.fbTextFor(websiteId, a), a.wpLink, false);
    return this.get(websiteId, id);
  }

  /** Removes the article from this app only; nothing is deleted on WordPress. UI asks for confirmation. */
  remove(websiteId: string, id: string) {
    const a = this.get(websiteId, id);
    if (a.status === "writing") throw new ConflictError("article is being written");
    this.sqlite.prepare("DELETE FROM articles WHERE id = ?").run(id);
  }

  private site(id: string) {
    const s = this.sites.get(id);
    if (!s) throw new NotFoundError(`website ${id} not found`);
    return s;
  }
}

interface Row {
  id: string;
  website_id: string;
  keyword: string;
  notes: string;
  status: ArticleStatus;
  title: string;
  slug: string;
  meta_desc: string;
  html: string;
  images: string;
  fb_text: string;
  score: number | null;
  issues: string;
  error: string | null;
  wp_id: number | null;
  wp_status: string | null;
  wp_link: string | null;
  created_at: string;
  updated_at: string;
  published_at: string | null;
}

function toArticle(r: Row, fbPosts: FbPostResult[] = []): Article {
  const images = JSON.parse(r.images || "[]") as ArticleImage[];
  return {
    images,
    fbText: r.fb_text,
    fbPosts,
    preview: composeHtml(r.html, images, true),
    id: r.id,
    websiteId: r.website_id,
    keyword: r.keyword,
    notes: r.notes,
    status: r.status,
    title: r.title,
    slug: r.slug,
    metaDesc: r.meta_desc,
    html: r.html,
    score: r.score,
    issues: JSON.parse(r.issues) as Issue[],
    error: r.error,
    wpId: r.wp_id,
    wpStatus: r.wp_status,
    wpLink: r.wp_link,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    publishedAt: r.published_at,
  };
}
