import type Database from "better-sqlite3";
import type { Logger } from "pino";
import { NotFoundError, type WebsitesRepo } from "../repos/websites.js";
import type { Vault } from "../security/vault.js";
import { auditPost, type Issue } from "./audit.js";
import { WpClient, WpError, type NewPost, type WpMedia } from "./client.js";
import { checkHealth, type SslChecker } from "./health.js";

const SECRET = "wp_app_password";

export interface SiteSummary {
  websiteId: string;
  connected: boolean;
  username: string | null;
  siteName: string | null;
  seoPlugin: string | null;
  lastError: string | null;
  lastCheck: { checkedAt: string; httpStatus: number | null; responseMs: number | null; sslDaysLeft: number | null; error: string | null } | null;
  uptime7d: number | null;
  posts: { total: number; avgScore: number | null; needWork: number; lastSync: string | null };
}

export interface PostRow {
  wpId: number;
  type: string;
  status: string;
  title: string;
  link: string;
  slug: string;
  modifiedAt: string;
  wordCount: number;
  seoTitle: string | null;
  seoDesc: string | null;
  score: number;
  issues: Issue[];
}

/**
 * WordPress features (phase 2W): connect with an Application Password, health checks, post sync + SEO audit.
 * The password is only ever read from the Vault inside this class and handed to WpClient.
 */
export class WordPressService {
  constructor(
    private readonly sqlite: Database.Database,
    private readonly sites: WebsitesRepo,
    private readonly vault: Vault,
    private readonly logger: Logger,
    private readonly deps: { fetchImpl?: typeof fetch; ssl?: SslChecker; now?: () => number } = {},
  ) {}

  private now() {
    return new Date((this.deps.now ?? Date.now)()).toISOString();
  }

  private site(id: string) {
    const s = this.sites.get(id);
    if (!s) throw new NotFoundError(`website ${id} not found`);
    return s;
  }

  private client(id: string): WpClient {
    const s = this.site(id);
    const c = this.sqlite.prepare("SELECT username FROM wp_connections WHERE website_id = ?").get(id) as { username: string } | undefined;
    const password = this.vault.getSecret("websites", id, SECRET);
    if (!c || !password) throw new WpError("auth", "website is not connected to WordPress");
    return new WpClient({ baseUrl: s.url, username: c.username, password, fetchImpl: this.deps.fetchImpl });
  }

  /** Verify the credentials against the site, then store them (password encrypted). */
  async connect(id: string, username: string, password: string): Promise<SiteSummary> {
    const s = this.site(id);
    const c = new WpClient({ baseUrl: s.url, username, password, fetchImpl: this.deps.fetchImpl });
    let info;
    try {
      info = await c.siteInfo();
      await c.verifyAuth();
    } catch (e) {
      // Reason only, never the password: needed to tell the boss what to fix on the site.
      this.logger.warn({ websiteId: id, url: s.url, reason: e instanceof WpError ? e.code : "unexpected", detail: e instanceof Error ? e.message : String(e) }, "wordpress connect failed");
      throw e;
    }
    this.vault.putSecret("websites", id, SECRET, password.replace(/\s+/g, ""));
    this.sqlite
      .prepare(
        `INSERT INTO wp_connections (website_id, username, site_name, seo_plugin, connected_at, last_error) VALUES (?, ?, ?, ?, ?, NULL)
         ON CONFLICT(website_id) DO UPDATE SET username = excluded.username, site_name = excluded.site_name,
           seo_plugin = excluded.seo_plugin, connected_at = excluded.connected_at, last_error = NULL`,
      )
      .run(id, username.trim(), info.name, info.seoPlugin, this.now());
    this.logger.info({ websiteId: id, seoPlugin: info.seoPlugin, restBase: info.restBase }, "wordpress connected");
    return this.summary(id);
  }

  disconnect(id: string): void {
    this.site(id);
    this.vault.putSecret("websites", id, SECRET, "");
    this.sqlite.prepare("DELETE FROM wp_connections WHERE website_id = ?").run(id);
  }

  async check(id: string): Promise<SiteSummary> {
    const s = this.site(id);
    const h = await checkHealth(s.url, { fetchImpl: this.deps.fetchImpl, ssl: this.deps.ssl });
    this.sqlite
      .prepare("INSERT INTO site_checks (website_id, checked_at, http_status, response_ms, ssl_days_left, error) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, this.now(), h.httpStatus, h.responseMs, h.sslDaysLeft, h.error);
    return this.summary(id);
  }

  /** Pull all posts/pages from WordPress and re-audit them. */
  async syncPosts(id: string): Promise<{ total: number }> {
    const s = this.site(id);
    let items;
    try {
      items = await this.client(id).listContent();
    } catch (e) {
      this.sqlite.prepare("UPDATE wp_connections SET last_error = ? WHERE website_id = ?").run(e instanceof Error ? e.message : String(e), id);
      throw e;
    }
    const host = new URL(s.url).host.replace(/^www\./, "");
    const now = this.now();
    const ins = this.sqlite.prepare(
      `INSERT INTO wp_posts (website_id, wp_id, type, status, title, link, slug, modified_at, word_count, seo_title, seo_desc, score, issues, fetched_at)
       VALUES (@websiteId, @wpId, @type, @status, @title, @link, @slug, @modifiedAt, @wordCount, @seoTitle, @seoDesc, @score, @issues, @fetchedAt)`,
    );
    this.sqlite.transaction(() => {
      this.sqlite.prepare("DELETE FROM wp_posts WHERE website_id = ?").run(id);
      for (const p of items) {
        const a = auditPost({ title: p.title, seoTitle: p.seoTitle, seoDesc: p.seoDesc, html: p.html, slug: p.slug, siteHost: host });
        ins.run({
          websiteId: id, wpId: p.id, type: p.type, status: p.status, title: p.title, link: p.link, slug: p.slug, modifiedAt: p.modified,
          wordCount: a.wordCount, seoTitle: p.seoTitle, seoDesc: p.seoDesc, score: a.score, issues: JSON.stringify(a.issues), fetchedAt: now,
        });
      }
      this.sqlite.prepare("UPDATE wp_connections SET last_error = NULL WHERE website_id = ?").run(id);
    })();
    return { total: items.length };
  }

  posts(id: string): PostRow[] {
    this.site(id);
    const rows = this.sqlite
      .prepare(
        `SELECT wp_id AS wpId, type, status, title, link, slug, modified_at AS modifiedAt, word_count AS wordCount,
                seo_title AS seoTitle, seo_desc AS seoDesc, score, issues
         FROM wp_posts WHERE website_id = ? ORDER BY score ASC, modified_at DESC`,
      )
      .all(id) as (Omit<PostRow, "issues"> & { issues: string })[];
    return rows.map((r) => ({ ...r, issues: JSON.parse(r.issues) as Issue[] }));
  }

  summary(id: string): SiteSummary {
    this.site(id);
    const c = this.sqlite.prepare("SELECT * FROM wp_connections WHERE website_id = ?").get(id) as
      | { username: string; site_name: string; seo_plugin: string; last_error: string | null }
      | undefined;
    const last = this.sqlite
      .prepare("SELECT checked_at, http_status, response_ms, ssl_days_left, error FROM site_checks WHERE website_id = ? ORDER BY id DESC LIMIT 1")
      .get(id) as { checked_at: string; http_status: number | null; response_ms: number | null; ssl_days_left: number | null; error: string | null } | undefined;
    const since = new Date((this.deps.now ?? Date.now)() - 7 * 86_400_000).toISOString();
    const up = this.sqlite
      .prepare("SELECT count(*) AS n, sum(CASE WHEN error IS NULL THEN 1 ELSE 0 END) AS ok FROM site_checks WHERE website_id = ? AND checked_at >= ?")
      .get(id, since) as { n: number; ok: number | null };
    const p = this.sqlite
      .prepare("SELECT count(*) AS total, avg(score) AS avg, sum(CASE WHEN score < 70 THEN 1 ELSE 0 END) AS low, max(fetched_at) AS last FROM wp_posts WHERE website_id = ? AND status = 'publish'")
      .get(id) as { total: number; avg: number | null; low: number | null; last: string | null };
    return {
      websiteId: id,
      connected: !!c,
      username: c?.username ?? null,
      siteName: c?.site_name ?? null,
      seoPlugin: c?.seo_plugin ?? null,
      lastError: c?.last_error ?? null,
      lastCheck: last
        ? { checkedAt: last.checked_at, httpStatus: last.http_status, responseMs: last.response_ms, sslDaysLeft: last.ssl_days_left, error: last.error }
        : null,
      uptime7d: up.n ? Math.round(((up.ok ?? 0) / up.n) * 1000) / 10 : null,
      posts: { total: p.total, avgScore: p.avg === null ? null : Math.round(p.avg), needWork: p.low ?? 0, lastSync: p.last },
    };
  }

  /** Background job: health of every site, and a post sync for connected sites once a day. */
  async runScheduled(opts: { syncPosts: boolean }): Promise<void> {
    for (const s of this.sites.list()) {
      try {
        await this.check(s.id);
        if (opts.syncPosts && this.summary(s.id).connected) await this.syncPosts(s.id);
      } catch (err) {
        this.logger.warn({ websiteId: s.id, err: err instanceof Error ? err.message : String(err) }, "scheduled website job failed");
      }
    }
    this.sqlite.prepare("DELETE FROM site_checks WHERE checked_at < ?").run(new Date(Date.now() - 90 * 86_400_000).toISOString());
  }

  /** Publishes a NEW post on the site (W17). */
  async createPost(id: string, p: NewPost) {
    return this.client(id).createPost(p);
  }

  /** Published posts for internal links (from the last sync). */
  linkTargets(id: string, limit = 40): { title: string; link: string }[] {
    return this.sqlite
      .prepare("SELECT title, link FROM wp_posts WHERE website_id = ? AND status = 'publish' ORDER BY modified_at DESC LIMIT ?")
      .all(id, limit) as { title: string; link: string }[];
  }

  isConnected(id: string): boolean {
    return !!this.sqlite.prepare("SELECT 1 FROM wp_connections WHERE website_id = ?").get(id);
  }

  async searchMedia(id: string, q: string): Promise<WpMedia[]> {
    return this.client(id).searchMedia(q);
  }

  async uploadMedia(id: string, filename: string, mime: string, data: Buffer, alt: string): Promise<WpMedia> {
    return this.client(id).uploadMedia(filename, mime, data, alt);
  }
}
