import { newId } from "@seo/core";
import type Database from "better-sqlite3";
import type { Logger } from "pino";
import { ConflictError, NotFoundError, type WebsitesRepo } from "../repos/websites.js";
import type { Vault } from "../security/vault.js";
import { randomToken } from "@seo/core";
import { DRIVE_SCOPE, GscClient, GscError, matchProperty, oauthAuthUrl, oauthExchange, parseServiceAccount } from "./google.js";

const SECRET = ["app", "gsc", "service_account"] as const;
const OAUTH_CLIENT = ["app", "gsc", "oauth_client"] as const; // {client_id, client_secret}
const OAUTH_TOKEN = ["app", "gsc", "oauth_refresh"] as const; // {refresh_token, email}

export interface KeywordRow {
  id: string;
  keyword: string;
  position: number | null;
  positionDate: string | null;
  change7d: number | null;
  clicks28d: number;
  impressions28d: number;
  history: { date: string; position: number }[];
}

/**
 * Search Console data (T11) and keyword positions taken from it (T12).
 * Position = Google's average position for the exact query on that day. Free, no scraping, no blocking.
 */
export class GscService {
  constructor(
    private readonly sqlite: Database.Database,
    private readonly sites: WebsitesRepo,
    private readonly vault: Vault,
    private readonly logger: Logger,
    private readonly deps: { fetchImpl?: typeof fetch; now?: () => number } = {},
  ) {}

  private nowMs() {
    return (this.deps.now ?? Date.now)();
  }
  private day(offsetDays: number): string {
    return new Date(this.nowMs() - offsetDays * 86_400_000).toISOString().slice(0, 10);
  }

  /** OAuth "state" values waiting for Google's redirect: single use, 10 minutes. */
  private readonly pending = new Map<string, { redirectUri: string; exp: number }>();

  private oauthClientCreds(): { client_id: string; client_secret: string } | null {
    const raw = this.vault.getSecret(...OAUTH_CLIENT);
    return raw ? (JSON.parse(raw) as { client_id: string; client_secret: string }) : null;
  }
  private oauthToken(): { refresh_token: string; email: string | null; scope?: string } | null {
    const raw = this.vault.getSecret(...OAUTH_TOKEN);
    return raw ? (JSON.parse(raw) as { refresh_token: string; email: string | null; scope?: string }) : null;
  }

  /** Google sign-in (D14) wins over the service account when both exist. */
  private client(): GscClient | null {
    const oc = this.oauthClientCreds();
    const ot = this.oauthToken();
    if (oc && ot) return new GscClient({ ...oc, refresh_token: ot.refresh_token }, this.deps.fetchImpl, this.deps.now);
    const raw = this.vault.getSecret(...SECRET);
    if (!raw) return null;
    return new GscClient(parseServiceAccount(raw), this.deps.fetchImpl, this.deps.now);
  }

  /** Stores the OAuth client from Google Cloud ("Web application" type). */
  setOAuthClient(clientId: string, clientSecret: string) {
    const id = clientId.trim();
    if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(id)) throw new GscError("bad_client", "client id must end with .apps.googleusercontent.com");
    this.vault.putSecret(...OAUTH_CLIENT, JSON.stringify({ client_id: id, client_secret: clientSecret.trim() }));
    this.vault.putSecret(...OAUTH_TOKEN, "");
  }

  /** URL of Google's consent page. */
  oauthStart(redirectUri: string): { url: string } {
    const oc = this.oauthClientCreds();
    if (!oc) throw new GscError("bad_client", "OAuth client not set");
    const now = this.nowMs();
    for (const [k, v] of this.pending) if (v.exp < now) this.pending.delete(k);
    const state = randomToken(24);
    this.pending.set(state, { redirectUri, exp: now + 10 * 60_000 });
    return { url: oauthAuthUrl(oc.client_id, redirectUri, state) };
  }

  /** Google redirects back here; the state proves it is the flow this app started. */
  async oauthCallback(code: string, state: string): Promise<{ email: string | null }> {
    const p = this.pending.get(state);
    this.pending.delete(state);
    if (!p || p.exp < this.nowMs()) throw new GscError("auth", "unknown or expired sign-in attempt");
    const oc = this.oauthClientCreds();
    if (!oc) throw new GscError("bad_client", "OAuth client not set");
    const r = await oauthExchange({ clientId: oc.client_id, clientSecret: oc.client_secret, code, redirectUri: p.redirectUri }, this.deps.fetchImpl);
    this.vault.putSecret(...OAUTH_TOKEN, JSON.stringify({ refresh_token: r.refreshToken, email: r.email, scope: r.scope }));
    this.driveClient = null;
    this.logger.info({ email: r.email }, "search console google sign-in saved");
    return { email: r.email };
  }

  /** Google sign-in that also granted Drive read access (W22). */
  driveReady(): boolean {
    return !!this.oauthClientCreds() && !!this.oauthToken()?.scope?.includes(DRIVE_SCOPE);
  }

  private driveClient: GscClient | null = null;
  /** Access token for Drive; null when the sign-in did not grant Drive. */
  async googleAccessToken(): Promise<string | null> {
    if (!this.driveReady()) return null;
    if (!this.driveClient) this.driveClient = this.client();
    return this.driveClient!.getAccessToken();
  }

  removeOAuth() {
    this.vault.putSecret(...OAUTH_TOKEN, "");
    this.vault.putSecret(...OAUTH_CLIENT, "");
  }

  /** Validate the key by listing properties, then store it encrypted. */
  async setKey(json: string) {
    const sa = parseServiceAccount(json);
    const props = await new GscClient(sa, this.deps.fetchImpl, this.deps.now).listProperties();
    this.vault.putSecret(...SECRET, json);
    this.logger.info({ properties: props.length }, "search console key saved");
    return this.status();
  }

  removeKey() {
    this.vault.putSecret(...SECRET, "");
  }

  async status() {
    const oc = this.oauthClientCreds();
    const ot = this.oauthToken();
    const raw = this.vault.getSecret(...SECRET);
    const mode = oc && ot ? ("oauth" as const) : raw ? ("service_account" as const) : null;
    const base = { oauthClientSet: !!oc, oauthClientId: oc?.client_id ?? null, driveReady: this.driveReady() };
    if (!mode) return { ...base, configured: false as const, mode, clientEmail: null, properties: [] as string[], sites: [] as { websiteId: string; name: string; property: string | null }[], error: null as string | null };
    const clientEmail = mode === "oauth" ? ot!.email : parseServiceAccount(raw!).client_email;
    let props: string[] = [];
    let error: string | null = null;
    try {
      props = (await this.client()!.listProperties()).map((p) => p.siteUrl);
    } catch (e) {
      error = e instanceof GscError ? e.code : "unexpected";
    }
    const sites = this.sites.list().map((s) => ({ websiteId: s.id, name: s.name, property: matchProperty(s.url, props) }));
    return { ...base, configured: true as const, mode, clientEmail, properties: props, sites, error };
  }

  /** Pull data for every website that has a matching property. */
  async syncAll(): Promise<{ synced: number; missing: string[] }> {
    const c = this.client();
    if (!c) throw new GscError("auth", "Search Console is not set up");
    const props = (await c.listProperties()).map((p) => p.siteUrl);
    let synced = 0;
    const missing: string[] = [];
    for (const s of this.sites.list()) {
      const property = matchProperty(s.url, props);
      if (!property) {
        missing.push(s.name);
        continue;
      }
      try {
        await this.syncSite(c, s.id, property);
        synced++;
      } catch (err) {
        this.logger.warn({ websiteId: s.id, err: err instanceof Error ? err.message : String(err) }, "search console sync failed");
      }
    }
    return { synced, missing };
  }

  private async syncSite(c: GscClient, websiteId: string, property: string) {
    const first = !this.sqlite.prepare("SELECT 1 FROM gsc_daily WHERE website_id = ? LIMIT 1").get(websiteId);
    const end = this.day(1);
    const daily = await c.query(property, { startDate: this.day(first ? 90 : 7), endDate: end, dimensions: ["date"] });
    const top = await c.query(property, { startDate: this.day(28), endDate: end, dimensions: ["query"], rowLimit: 500 });
    const kws = this.sqlite.prepare("SELECT id, keyword FROM keywords WHERE website_id = ?").all(websiteId) as { id: string; keyword: string }[];
    const byQuery = kws.length
      ? await c.query(property, { startDate: this.day(first ? 90 : 7), endDate: end, dimensions: ["date", "query"] })
      : [];
    const kwMap = new Map(kws.map((k) => [k.keyword.toLowerCase(), k.id]));
    this.sqlite.transaction(() => {
      const d = this.sqlite.prepare(
        "INSERT OR REPLACE INTO gsc_daily (website_id, date, clicks, impressions, ctr, position) VALUES (?, ?, ?, ?, ?, ?)",
      );
      for (const r of daily) d.run(websiteId, r.keys[0], r.clicks, r.impressions, r.ctr, r.position);
      this.sqlite.prepare("DELETE FROM gsc_top_queries WHERE website_id = ?").run(websiteId);
      const t = this.sqlite.prepare("INSERT INTO gsc_top_queries (website_id, query, clicks, impressions, ctr, position) VALUES (?, ?, ?, ?, ?, ?)");
      for (const r of top) t.run(websiteId, r.keys[0], r.clicks, r.impressions, r.ctr, r.position);
      const k = this.sqlite.prepare("INSERT OR REPLACE INTO keyword_daily (keyword_id, date, clicks, impressions, position) VALUES (?, ?, ?, ?, ?)");
      for (const r of byQuery) {
        const id = kwMap.get(r.keys[1]!.toLowerCase());
        if (id) k.run(id, r.keys[0], r.clicks, r.impressions, r.position);
      }
      this.sqlite
        .prepare("INSERT INTO gsc_sites (website_id, property, synced_at) VALUES (?, ?, ?) ON CONFLICT(website_id) DO UPDATE SET property = excluded.property, synced_at = excluded.synced_at")
        .run(websiteId, property, new Date(this.nowMs()).toISOString());
    })();
  }

  siteData(websiteId: string) {
    if (!this.sites.get(websiteId)) throw new NotFoundError(`website ${websiteId} not found`);
    const link = this.sqlite.prepare("SELECT property, synced_at AS syncedAt FROM gsc_sites WHERE website_id = ?").get(websiteId) as
      | { property: string; syncedAt: string }
      | undefined;
    const daily = this.sqlite
      .prepare("SELECT date, clicks, impressions, ctr, position FROM gsc_daily WHERE website_id = ? AND date >= ? ORDER BY date")
      .all(websiteId, this.day(90)) as { date: string; clicks: number; impressions: number; ctr: number; position: number }[];
    const top = this.sqlite
      .prepare("SELECT query, clicks, impressions, ctr, position FROM gsc_top_queries WHERE website_id = ? ORDER BY clicks DESC, impressions DESC LIMIT 100")
      .all(websiteId);
    const sum = (rows: typeof daily) => ({
      clicks: rows.reduce((s, r) => s + r.clicks, 0),
      impressions: rows.reduce((s, r) => s + r.impressions, 0),
    });
    return { property: link?.property ?? null, syncedAt: link?.syncedAt ?? null, daily, last28: sum(daily.slice(-28)), prev28: sum(daily.slice(-56, -28)), topQueries: top };
  }

  // --- Keywords (T12)
  addKeywords(websiteId: string, keywords: string[]): number {
    if (!this.sites.get(websiteId)) throw new NotFoundError(`website ${websiteId} not found`);
    const ins = this.sqlite.prepare("INSERT OR IGNORE INTO keywords (id, website_id, keyword, created_at) VALUES (?, ?, ?, ?)");
    let added = 0;
    this.sqlite.transaction(() => {
      for (const raw of keywords) {
        const k = raw.trim().toLowerCase().replace(/\s+/g, " ");
        if (k) added += ins.run(newId(), websiteId, k, new Date(this.nowMs()).toISOString()).changes;
      }
    })();
    if (added === 0 && keywords.length === 1) throw new ConflictError("keyword already tracked");
    return added;
  }

  removeKeyword(websiteId: string, keywordId: string) {
    this.sqlite.prepare("DELETE FROM keyword_daily WHERE keyword_id = ?").run(keywordId);
    const r = this.sqlite.prepare("DELETE FROM keywords WHERE id = ? AND website_id = ?").run(keywordId, websiteId);
    if (!r.changes) throw new NotFoundError("keyword not found");
  }

  keywords(websiteId: string): KeywordRow[] {
    if (!this.sites.get(websiteId)) throw new NotFoundError(`website ${websiteId} not found`);
    const kws = this.sqlite.prepare("SELECT id, keyword FROM keywords WHERE website_id = ? ORDER BY keyword").all(websiteId) as { id: string; keyword: string }[];
    const hist = this.sqlite.prepare("SELECT date, clicks, impressions, position FROM keyword_daily WHERE keyword_id = ? AND date >= ? ORDER BY date");
    return kws.map((k) => {
      const h = hist.all(k.id, this.day(90)) as { date: string; clicks: number; impressions: number; position: number }[];
      const last = h.at(-1);
      const weekAgo = [...h].reverse().find((r) => last && r.date <= shift(last.date, -7));
      const last28 = h.filter((r) => r.date >= this.day(28));
      return {
        id: k.id,
        keyword: k.keyword,
        position: last ? Math.round(last.position * 10) / 10 : null,
        positionDate: last?.date ?? null,
        change7d: last && weekAgo ? Math.round((weekAgo.position - last.position) * 10) / 10 : null,
        clicks28d: last28.reduce((s, r) => s + r.clicks, 0),
        impressions28d: last28.reduce((s, r) => s + r.impressions, 0),
        history: h.map((r) => ({ date: r.date, position: Math.round(r.position * 10) / 10 })),
      };
    });
  }
}

function shift(date: string, days: number): string {
  return new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
}
