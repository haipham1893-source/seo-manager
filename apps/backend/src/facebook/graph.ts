/** Minimal Meta Graph API client for Facebook Pages (W20, D15). Tokens are never logged. */
export type FbErrorCode = "bad_app" | "bad_token" | "permission" | "no_pages" | "unreachable" | "bad_response" | "not_configured";

export class FbError extends Error {
  constructor(public readonly code: FbErrorCode, message: string) {
    super(message);
  }
}

export interface FbPage {
  id: string;
  name: string;
  picture: string | null;
  token: string;
  canPost: boolean;
}

export class GraphClient {
  private readonly f: typeof fetch;
  constructor(private readonly version: string, fetchImpl?: typeof fetch) {
    this.f = fetchImpl ?? fetch;
  }

  private async call<T>(path: string, params: Record<string, string>, method: "GET" | "POST" = "GET"): Promise<T> {
    const url = new URL(`https://graph.facebook.com/${this.version}${path}`);
    const body = new URLSearchParams(params);
    if (method === "GET") url.search = body.toString();
    let r: Response;
    try {
      r = await this.f(url.toString(), {
        method,
        headers: method === "POST" ? { "content-type": "application/x-www-form-urlencoded" } : {},
        body: method === "POST" ? body.toString() : undefined,
        signal: AbortSignal.timeout(30_000),
      });
    } catch (e) {
      throw new FbError("unreachable", e instanceof Error ? e.message : String(e));
    }
    const j = (await r.json().catch(() => ({}))) as T & { error?: { message?: string; code?: number; type?: string } };
    if (!r.ok || j.error) {
      const e = j.error ?? {};
      const msg = (e.message ?? `graph answered ${r.status}`).slice(0, 300);
      // 101/1: bad app id/secret; 190: invalid/expired token; 10/200-299: permission.
      if (e.code === 101 || (e.code === 1 && /client.?secret|app.?id|application/i.test(msg))) throw new FbError("bad_app", msg);
      if (e.code === 190 || e.code === 102) throw new FbError("bad_token", msg);
      if (e.code === 10 || (e.code !== undefined && e.code >= 200 && e.code < 300)) throw new FbError("permission", msg);
      throw new FbError("bad_response", msg);
    }
    return j;
  }

  /** Short-lived user token (Graph API Explorer) → long-lived user token (~60 days). */
  async longLivedUserToken(appId: string, appSecret: string, shortToken: string): Promise<string> {
    const j = await this.call<{ access_token: string }>("/oauth/access_token", {
      grant_type: "fb_exchange_token",
      client_id: appId,
      client_secret: appSecret,
      fb_exchange_token: shortToken,
    });
    return j.access_token;
  }

  /** Pages the user manages; tokens derived from a long-lived user token do not expire. */
  async pages(userToken: string): Promise<FbPage[]> {
    const j = await this.call<{ data: { id: string; name: string; access_token?: string; tasks?: string[]; picture?: { data?: { url?: string } } }[] }>(
      "/me/accounts",
      { access_token: userToken, fields: "id,name,access_token,tasks,picture{url}", limit: "100" },
    );
    return j.data
      .filter((p) => p.access_token)
      .map((p) => ({
        id: p.id,
        name: p.name,
        picture: p.picture?.data?.url ?? null,
        token: p.access_token!,
        canPost: !p.tasks || p.tasks.includes("CREATE_CONTENT") || p.tasks.includes("MANAGE"),
      }));
  }

  /** Link post on a Page; Facebook builds the preview (title, featured image) from the article's Open Graph tags. */
  async postLink(pageId: string, pageToken: string, message: string, link: string): Promise<string> {
    const j = await this.call<{ id: string }>(`/${pageId}/feed`, { access_token: pageToken, message, link }, "POST");
    return j.id;
  }

  /** Photos the Page uploaded (newest first), with their caption. */
  async pagePhotos(pageId: string, pageToken: string, limit = 100): Promise<{ id: string; caption: string; url: string; thumb: string }[]> {
    const j = await this.call<{ data: { id: string; name?: string; images?: { source: string; width: number; height: number }[] }[] }>(
      `/${pageId}/photos`,
      { access_token: pageToken, type: "uploaded", fields: "id,name,images", limit: String(limit) },
    );
    return j.data
      .filter((p) => p.images?.length)
      .map((p) => {
        const imgs = [...p.images!].sort((a, b) => b.width - a.width);
        const thumb = [...imgs].reverse().find((x) => x.width >= 200) ?? imgs[imgs.length - 1]!;
        return { id: p.id, caption: p.name ?? "", url: imgs[0]!.source, thumb: thumb.source };
      });
  }
}
