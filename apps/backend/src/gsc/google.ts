import { createSign } from "node:crypto";

/**
 * Google Search Console API with a service account (no OAuth consent screen, no 7-day token expiry).
 * sếp adds the service account e-mail as a user on each Search Console property.
 */
export interface ServiceAccount {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

/** OAuth "Web application" client + the boss's refresh token (D14). */
export interface OAuthCreds {
  client_id: string;
  client_secret: string;
  refresh_token: string;
}

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.readonly";
/** Search Console (read) + Drive (read, for the image folder W22). */
export const OAUTH_SCOPES = `openid email https://www.googleapis.com/auth/webmasters.readonly ${DRIVE_SCOPE}`;
const TOKEN_URI = "https://oauth2.googleapis.com/token";

export function oauthAuthUrl(clientId: string, redirectUri: string, state: string): string {
  const q = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: OAUTH_SCOPES,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q.toString()}`;
}

/** Exchanges the authorization code for a refresh token; also returns the Google account e-mail from the id_token. */
export async function oauthExchange(
  p: { clientId: string; clientSecret: string; code: string; redirectUri: string },
  fetchImpl: typeof fetch = fetch,
): Promise<{ refreshToken: string; email: string | null; scope: string }> {
  let r: Response;
  try {
    r = await fetchImpl(TOKEN_URI, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: p.clientId, client_secret: p.clientSecret, code: p.code, redirect_uri: p.redirectUri, grant_type: "authorization_code" }).toString(),
      signal: AbortSignal.timeout(20000),
    });
  } catch (e) {
    throw new GscError("unreachable", e instanceof Error ? e.message : String(e));
  }
  const j = (await r.json().catch(() => ({}))) as { refresh_token?: string; id_token?: string; error?: string; scope?: string };
  if (!r.ok) throw new GscError(j.error === "invalid_client" ? "bad_client" : "auth", `token exchange failed: ${j.error ?? r.status}`);
  if (!j.refresh_token) throw new GscError("auth", "Google returned no refresh token");
  let email: string | null = null;
  try {
    email = (JSON.parse(Buffer.from(j.id_token!.split(".")[1]!, "base64url").toString()) as { email?: string }).email ?? null;
  } catch {
    email = null;
  }
  return { refreshToken: j.refresh_token, email, scope: j.scope ?? "" };
}

export class GscError extends Error {
  constructor(public readonly code: "bad_key" | "bad_client" | "auth" | "revoked" | "forbidden" | "unreachable" | "bad_response", message: string) {
    super(message);
  }
}

export function parseServiceAccount(json: string): ServiceAccount {
  let j: Partial<ServiceAccount> & { type?: string };
  try {
    j = JSON.parse(json) as typeof j;
  } catch {
    throw new GscError("bad_key", "not JSON");
  }
  if (j.type !== "service_account" || !j.client_email || !j.private_key?.includes("PRIVATE KEY")) {
    throw new GscError("bad_key", "not a service account key file");
  }
  return { client_email: j.client_email, private_key: j.private_key, token_uri: j.token_uri };
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const API = "https://www.googleapis.com/webmasters/v3";

export interface GscRow {
  keys: string[];
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export class GscClient {
  private token: { value: string; exp: number } | null = null;
  private readonly f: typeof fetch;

  constructor(private readonly cred: ServiceAccount | OAuthCreds, fetchImpl?: typeof fetch, private readonly now: () => number = Date.now) {
    this.f = fetchImpl ?? fetch;
  }

  /** Access token for other Google APIs with the same sign-in (Drive). */
  getAccessToken(): Promise<string> {
    return this.accessToken();
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.exp > this.now() + 60_000) return this.token.value;
    if ("refresh_token" in this.cred) return this.oauthToken(this.cred);
    return this.saToken(this.cred);
  }

  private async oauthToken(c: OAuthCreds): Promise<string> {
    let r: Response;
    try {
      r = await this.f(TOKEN_URI, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: c.client_id, client_secret: c.client_secret, refresh_token: c.refresh_token, grant_type: "refresh_token" }).toString(),
        signal: AbortSignal.timeout(20000),
      });
    } catch (e) {
      throw new GscError("unreachable", e instanceof Error ? e.message : String(e));
    }
    const j = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
    if (!r.ok || !j.access_token) throw new GscError(j.error === "invalid_grant" ? "revoked" : j.error === "invalid_client" ? "bad_client" : "auth", `refresh failed: ${j.error ?? r.status}`);
    this.token = { value: j.access_token, exp: this.now() + (j.expires_in ?? 3600) * 1000 };
    return j.access_token;
  }

  private async saToken(sa: ServiceAccount): Promise<string> {
    const iat = Math.floor(this.now() / 1000);
    const aud = sa.token_uri ?? TOKEN_URI;
    const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud, iat, exp: iat + 3600 }))}`;
    let sig: string;
    try {
      sig = createSign("RSA-SHA256").update(unsigned).sign(sa.private_key, "base64url");
    } catch {
      throw new GscError("bad_key", "private key cannot sign");
    }
    let r: Response;
    try {
      r = await this.f(aud, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${sig}` }).toString(),
        signal: AbortSignal.timeout(20000),
      });
    } catch (e) {
      throw new GscError("unreachable", e instanceof Error ? e.message : String(e));
    }
    if (!r.ok) throw new GscError("auth", `token endpoint answered ${r.status}`);
    const j = (await r.json()) as { access_token: string; expires_in: number };
    this.token = { value: j.access_token, exp: this.now() + j.expires_in * 1000 };
    return j.access_token;
  }

  private async call<T>(path: string, body?: unknown): Promise<T> {
    const token = await this.accessToken();
    let r: Response;
    try {
      r = await this.f(`${API}${path}`, {
        method: body ? "POST" : "GET",
        headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(30000),
      });
    } catch (e) {
      throw new GscError("unreachable", e instanceof Error ? e.message : String(e));
    }
    if (r.status === 403) throw new GscError("forbidden", "no access to this property (add the service account as a user)");
    if (r.status === 401) throw new GscError("auth", "Search Console rejected the token");
    if (!r.ok) throw new GscError("bad_response", `Search Console answered ${r.status}`);
    return (await r.json()) as T;
  }

  async listProperties(): Promise<{ siteUrl: string; permissionLevel: string }[]> {
    const j = await this.call<{ siteEntry?: { siteUrl: string; permissionLevel: string }[] }>("/sites");
    return (j.siteEntry ?? []).filter((s) => s.permissionLevel !== "siteUnverifiedUser");
  }

  async query(property: string, req: { startDate: string; endDate: string; dimensions: string[]; rowLimit?: number }): Promise<GscRow[]> {
    const j = await this.call<{ rows?: GscRow[] }>(`/sites/${encodeURIComponent(property)}/searchAnalytics/query`, {
      ...req,
      rowLimit: req.rowLimit ?? 25000,
      dataState: "all",
    });
    return j.rows ?? [];
  }
}

/** Pick the property for a website: domain property first, then URL-prefix with/without www. */
export function matchProperty(siteUrl: string, properties: string[]): string | null {
  const u = new URL(siteUrl);
  const bare = u.hostname.toLowerCase().replace(/^www\./, "");
  const norm = (p: string) => p.toLowerCase();
  const props = properties.map(norm);
  // Domain property first, then URL-prefix: same scheme first, then the other (sites often moved http → https), with/without www.
  const other = u.protocol === "https:" ? "http:" : "https:";
  const candidates = [`sc-domain:${bare}`];
  for (const proto of [u.protocol, other]) for (const host of [u.hostname.toLowerCase(), `www.${bare}`, bare]) candidates.push(`${proto}//${host}/`);
  for (const c of candidates) {
    const k = props.indexOf(c);
    if (k >= 0) return properties[k]!;
  }
  // Last resort: a URL-prefix property on a sub-path of the same host.
  const k = props.findIndex((p) => {
    try {
      return !p.startsWith("sc-domain:") && new URL(p).hostname.replace(/^www\./, "") === bare;
    } catch {
      return false;
    }
  });
  return k >= 0 ? properties[k]! : null;
}
