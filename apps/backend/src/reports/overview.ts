import type Database from "better-sqlite3";
import type { WebsitesRepo } from "../repos/websites.js";
import type { WordPressService } from "../wordpress/service.js";

export interface SiteOverview {
  id: string;
  name: string;
  url: string;
  up: boolean | null;
  error: string | null;
  uptime7d: number | null;
  wpConnected: boolean;
  posts: number;
  avgScore: number | null;
  needWork: number;
  clicks28: number;
  clicksPrev28: number;
  impressions28: number;
  impressionsPrev28: number;
  position28: number | null;
  hasGsc: boolean;
  articlesReady: number;
  published30d: number;
  keywords: number;
}

export interface Opportunity {
  websiteId: string;
  site: string;
  query: string;
  impressions: number;
  clicks: number;
  position: number;
  tracked: boolean;
}

/** Cross-site report (W18). Read-only over the cache tables; nothing here calls WordPress or Google. */
export class OverviewService {
  constructor(
    private readonly sqlite: Database.Database,
    private readonly sites: WebsitesRepo,
    private readonly wp: WordPressService,
    private readonly now: () => number = Date.now,
  ) {}

  private day(offset: number) {
    return new Date(this.now() - offset * 86_400_000).toISOString().slice(0, 10);
  }

  overview(): { sites: SiteOverview[]; totals: Omit<SiteOverview, "id" | "name" | "url" | "up" | "error" | "uptime7d" | "wpConnected" | "avgScore" | "hasGsc"> & { avgScore: number | null; down: number }; opportunities: Opportunity[] } {
    const g = this.sqlite.prepare(
      `SELECT coalesce(sum(clicks),0) c, coalesce(sum(impressions),0) i, CASE WHEN sum(impressions) > 0 THEN sum(position * impressions) / sum(impressions) END p
       FROM gsc_daily WHERE website_id = ? AND date > ? AND date <= ?`,
    );
    const a = this.sqlite.prepare(
      `SELECT sum(CASE WHEN status = 'ready' THEN 1 ELSE 0 END) ready, sum(CASE WHEN status = 'published' AND published_at >= ? THEN 1 ELSE 0 END) pub FROM articles WHERE website_id = ?`,
    );
    const kw = this.sqlite.prepare("SELECT count(*) n FROM keywords WHERE website_id = ?");
    const hasGsc = this.sqlite.prepare("SELECT 1 FROM gsc_sites WHERE website_id = ?");
    // GSC data lags ~2 days: windows end at the latest day we have.
    const last = (this.sqlite.prepare("SELECT max(date) d FROM gsc_daily").get() as { d: string | null }).d ?? this.day(1);
    const shift = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") - n * 86_400_000).toISOString().slice(0, 10);
    const since30 = new Date(this.now() - 30 * 86_400_000).toISOString();

    const sites: SiteOverview[] = this.sites.list().map((s) => {
      const w = this.wp.summary(s.id);
      const cur = g.get(s.id, shift(last, 28), last) as { c: number; i: number; p: number | null };
      const prev = g.get(s.id, shift(last, 56), shift(last, 28)) as { c: number; i: number };
      const art = a.get(since30, s.id) as { ready: number | null; pub: number | null };
      return {
        id: s.id,
        name: s.name,
        url: s.url,
        up: w.lastCheck ? !w.lastCheck.error : null,
        error: w.lastCheck?.error ?? null,
        uptime7d: w.uptime7d,
        wpConnected: w.connected,
        posts: w.posts.total,
        avgScore: w.posts.avgScore,
        needWork: w.posts.needWork,
        clicks28: cur.c,
        clicksPrev28: prev.c,
        impressions28: cur.i,
        impressionsPrev28: prev.i,
        position28: cur.p === null ? null : Math.round(cur.p * 10) / 10,
        hasGsc: !!hasGsc.get(s.id),
        articlesReady: art.ready ?? 0,
        published30d: art.pub ?? 0,
        keywords: (kw.get(s.id) as { n: number }).n,
      };
    });

    const sum = (k: keyof SiteOverview) => sites.reduce((t, s) => t + (Number(s[k]) || 0), 0);
    const scored = sites.filter((s) => s.avgScore !== null && s.posts > 0);
    const totals = {
      posts: sum("posts"),
      needWork: sum("needWork"),
      clicks28: sum("clicks28"),
      clicksPrev28: sum("clicksPrev28"),
      impressions28: sum("impressions28"),
      impressionsPrev28: sum("impressionsPrev28"),
      position28: null,
      articlesReady: sum("articlesReady"),
      published30d: sum("published30d"),
      keywords: sum("keywords"),
      avgScore: scored.length ? Math.round(scored.reduce((t, s) => t + s.avgScore! * s.posts, 0) / scored.reduce((t, s) => t + s.posts, 0)) : null,
      down: sites.filter((s) => s.up === false).length,
    };

    const opportunities = this.sqlite
      .prepare(
        `SELECT q.website_id websiteId, w.name site, q.query, q.impressions, q.clicks, round(q.position, 1) position,
                EXISTS (SELECT 1 FROM keywords k WHERE k.website_id = q.website_id AND k.keyword = lower(q.query)) tracked
         FROM gsc_top_queries q JOIN websites w ON w.id = q.website_id AND w.deleted_at IS NULL
         WHERE q.position >= 4 AND q.position <= 20 AND q.impressions >= 5
           AND NOT EXISTS (SELECT 1 FROM articles x WHERE x.website_id = q.website_id AND lower(x.keyword) = lower(q.query))
         ORDER BY q.impressions DESC LIMIT 30`,
      )
      .all()
      .map((r) => ({ ...(r as Opportunity), tracked: !!(r as { tracked: number }).tracked }));

    return { sites, totals, opportunities };
  }
}
