/**
 * Minimal WordPress REST client (Application Passwords, Basic auth over HTTPS).
 * Never logs or returns the password.
 */
export type WpErrorCode =
  | "unreachable"
  | "not_wordpress"
  | "auth" // not connected / generic
  | "auth_user" // WordPress: no such username or email
  | "auth_password" // WordPress: wrong application password
  | "auth_header" // the Authorization header never reached WordPress (hosting strips it)
  | "app_passwords_off" // Application Passwords disabled (security plugin, or site without HTTPS)
  | "blocked" // a firewall / security plugin refused the REST request
  | "forbidden"
  | "bad_response";

export class WpError extends Error {
  constructor(public readonly code: WpErrorCode, message: string) {
    super(message);
  }
}

export interface WpSiteInfo {
  name: string;
  seoPlugin: "yoast" | "rankmath" | "";
  /** The REST index lists "application-passwords" under authentication when the feature is on. */
  appPasswords: boolean;
  /** Real site base after redirects. */
  restBase: string;
}

export interface WpPost {
  id: number;
  type: "post" | "page";
  status: string;
  title: string;
  link: string;
  slug: string;
  modified: string;
  html: string;
  seoTitle: string | null;
  seoDesc: string | null;
}

export interface WpClientOpts {
  baseUrl: string; // ends with /
  username: string;
  password: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export class WpClient {
  private readonly f: typeof fetch;
  /** Where the REST API really lives, found by discover(): the site may redirect (http→https, www) or use ?rest_route=. */
  private rest: { base: string; style: "pretty" | "query" } | null = null;
  private info: WpSiteInfo | null = null;
  constructor(private readonly o: WpClientOpts) {
    this.f = o.fetchImpl ?? fetch;
  }

  private url(route: string): string {
    const r = this.rest ?? { base: this.o.baseUrl, style: "pretty" as const };
    if (r.style === "pretty") return new URL("wp-json" + route, r.base).toString();
    const [p, q] = route.split("?");
    return new URL(`?rest_route=${encodeURIComponent(p!).replace(/%2F/g, "/")}${q ? "&" + q : ""}`, r.base).toString();
  }

  private async fetchRaw(url: string, auth: boolean, body?: unknown): Promise<Response> {
    const headers: Record<string, string> = { accept: "application/json", "user-agent": "SEO-Manager/1.0" };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (auth) headers.authorization = "Basic " + Buffer.from(`${this.o.username.trim()}:${this.o.password.replace(/\s+/g, "")}`).toString("base64");
    try {
      return await this.f(url, {
        method: body === undefined ? "GET" : "POST",
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        // Authenticated calls never follow redirects: fetch drops the Authorization header on a cross-host redirect.
        redirect: auth ? "manual" : "follow",
        signal: AbortSignal.timeout(this.o.timeoutMs ?? 30000),
      });
    } catch (e) {
      throw new WpError("unreachable", e instanceof Error ? e.message : String(e));
    }
  }

  private async req(route: string, auth = true, body?: unknown): Promise<Response> {
    if (auth) await this.siteInfo();
    const r = await this.fetchRaw(this.url(route), auth, body);
    if (auth && r.status >= 300 && r.status < 400) {
      throw new WpError("bad_response", `REST API redirects to ${r.headers.get("location") ?? "?"}; check the website address`);
    }
    return r;
  }

  /** Turns a 401/403 from WordPress into the real reason (WordPress puts it in the JSON "code"). */
  private async authFail(r: Response, what: string): Promise<never> {
    const j = (await r.json().catch(() => null)) as { code?: string; message?: string } | null;
    const code = j?.code ?? "";
    if (code === "invalid_username" || code === "invalid_email") throw new WpError("auth_user", "unknown username");
    if (code === "incorrect_password") throw new WpError("auth_password", "wrong application password");
    if (code === "application_passwords_disabled" || code === "application_passwords_disabled_for_user") throw new WpError("app_passwords_off", code);
    if (r.status === 401 && (code === "rest_not_logged_in" || code === "rest_forbidden_context" || code === "rest_cannot_view")) {
      throw new WpError("auth_header", "WordPress saw no credentials: the Authorization header was stripped");
    }
    if (r.status === 403 && !j) throw new WpError("blocked", `${what}: 403 without WordPress JSON (firewall/security plugin)`);
    if (r.status === 401 && !code) throw new WpError("blocked", `${what}: 401 without WordPress JSON`);
    if (r.status === 403) throw new WpError("forbidden", `${what}: ${code || r.status}`);
    throw new WpError("auth", `${what}: ${code || r.status}`);
  }

  async siteInfo(): Promise<WpSiteInfo> {
    if (this.info) return this.info;
    // 1) /wp-json/ (following redirects), 2) ?rest_route=/ for sites without pretty permalinks.
    for (const style of ["pretty", "query"] as const) {
      const url = style === "pretty" ? new URL("wp-json/", this.o.baseUrl).toString() : new URL("?rest_route=/", this.o.baseUrl).toString();
      const r = await this.fetchRaw(url, false);
      if (r.status === 403) throw new WpError("blocked", `REST index answered 403`);
      if (!r.ok) continue;
      const j = (await r.json().catch(() => null)) as { name?: string; namespaces?: string[]; home?: string; authentication?: Record<string, unknown> } | null;
      if (!j || !Array.isArray(j.namespaces)) continue;
      const finalUrl = new URL(r.url || url);
      const base = style === "pretty" ? finalUrl.toString().replace(/wp-json\/?(\?.*)?$/, "") : `${finalUrl.origin}${finalUrl.pathname.replace(/[^/]*$/, "")}`;
      this.rest = { base: base.endsWith("/") ? base : base + "/", style };
      const ns = j.namespaces;
      this.info = {
        name: j.name ?? "",
        seoPlugin: ns.includes("yoast/v1") ? "yoast" : ns.some((n) => n.startsWith("rankmath")) ? "rankmath" : "",
        appPasswords: !j.authentication || "application-passwords" in j.authentication,
        restBase: this.rest.base,
      };
      return this.info;
    }
    throw new WpError("not_wordpress", "no WordPress REST index");
  }

  /** Checks the credentials can edit content. */
  async verifyAuth(): Promise<{ name: string }> {
    const info = await this.siteInfo();
    const r = await this.req("/wp/v2/users/me?context=edit");
    if (r.status === 401 || r.status === 403) {
      try {
        await this.authFail(r, "users/me");
      } catch (e) {
        // No credentials reached WordPress and the site does not advertise Application Passwords: that is the likelier cause.
        if (e instanceof WpError && e.code === "auth_header" && !info.appPasswords) throw new WpError("app_passwords_off", "not advertised in REST index");
        throw e;
      }
    }
    if (!r.ok) throw new WpError("bad_response", `users/me answered ${r.status}`);
    const j = (await r.json()) as { name?: string; capabilities?: Record<string, boolean> };
    if (j.capabilities && !j.capabilities.edit_posts) throw new WpError("forbidden", "user may not edit posts");
    return { name: j.name ?? "" };
  }

  /** All posts and pages (published, drafts, scheduled), 100 per request. */
  async listContent(maxItems = 2000): Promise<WpPost[]> {
    const out: WpPost[] = [];
    for (const type of ["posts", "pages"] as const) {
      for (let page = 1; out.length < maxItems; page++) {
        const r = await this.req(
          `/wp/v2/${type}?context=edit&per_page=100&page=${page}&status=publish,future,draft,pending,private` +
            `&_fields=id,status,title,link,slug,modified_gmt,content,yoast_head_json`,
        );
        if (r.status === 400 && page > 1) break; // past the last page
        if (r.status === 401 || r.status === 403) await this.authFail(r, type);
        if (!r.ok) throw new WpError("bad_response", `${type} answered ${r.status}`);
        const items = (await r.json()) as RawPost[];
        for (const it of items) out.push(toPost(it, type === "posts" ? "post" : "page"));
        const total = Number(r.headers.get("x-wp-totalpages") ?? "1");
        if (page >= total || items.length === 0) break;
      }
    }
    return out;
  }

  /** Creates a NEW post (never edits an existing one). */
  async createPost(p: NewPost): Promise<{ id: number; link: string; status: string }> {
    const meta = p.metaDescription ? { _yoast_wpseo_metadesc: p.metaDescription, rank_math_description: p.metaDescription } : undefined;
    const base = { title: p.title, slug: p.slug, content: p.html, excerpt: p.excerpt, status: p.status, ...(p.featuredMedia ? { featured_media: p.featuredMedia } : {}) };
    let r = await this.req("/wp/v2/posts", true, { ...base, ...(meta ? { meta } : {}) });
    // Sites that do not register those meta keys answer 400: retry without them.
    if (r.status === 400 && meta) r = await this.req("/wp/v2/posts", true, base);
    if (r.status === 401 || r.status === 403) await this.authFail(r, "create post");
    if (!r.ok) throw new WpError("bad_response", `create post answered ${r.status}`);
    const j = (await r.json()) as { id: number; link: string; status: string };
    return { id: j.id, link: j.link, status: j.status };
  }

  /** Images in the site's Media library matching the words (title, caption, alt, file name). */
  async searchMedia(search: string, perPage = 20): Promise<WpMedia[]> {
    const r = await this.req(`/wp/v2/media?media_type=image&per_page=${perPage}&search=${encodeURIComponent(search)}&_fields=id,source_url,alt_text,title,media_details`);
    if (r.status === 401 || r.status === 403) await this.authFail(r, "media");
    if (!r.ok) throw new WpError("bad_response", `media answered ${r.status}`);
    return ((await r.json()) as RawMedia[]).map(toMedia);
  }

  /** Uploads an image to the Media library and sets its alt text. */
  async uploadMedia(filename: string, mime: string, data: Buffer, alt: string): Promise<WpMedia> {
    await this.siteInfo();
    const auth = "Basic " + Buffer.from(`${this.o.username.trim()}:${this.o.password.replace(/\s+/g, "")}`).toString("base64");
    const safe = filename.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w.-]+/g, "-").slice(-80) || "anh.jpg";
    let r: Response;
    try {
      r = await this.f(this.url("/wp/v2/media"), {
        method: "POST",
        headers: { authorization: auth, "content-type": mime, "content-disposition": `attachment; filename="${safe}"`, accept: "application/json", "user-agent": "SEO-Manager/1.0" },
        body: new Uint8Array(data),
        redirect: "manual",
        signal: AbortSignal.timeout(120_000),
      });
    } catch (e) {
      throw new WpError("unreachable", e instanceof Error ? e.message : String(e));
    }
    if (r.status === 401 || r.status === 403) await this.authFail(r, "upload");
    if (!r.ok) throw new WpError("bad_response", `upload answered ${r.status}`);
    const m = toMedia((await r.json()) as RawMedia);
    if (alt) {
      const u = await this.req(`/wp/v2/media/${m.id}`, true, { alt_text: alt });
      if (u.ok) m.alt = alt;
    }
    return m;
  }
}

export interface WpMedia {
  id: number;
  url: string;
  thumb: string;
  alt: string;
  title: string;
}

export interface NewPost {
  featuredMedia?: number;
  title: string;
  slug: string;
  html: string;
  excerpt: string;
  status: "draft" | "publish";
  /** Yoast / Rank Math meta description; ignored by WordPress when the plugin does not expose it. */
  metaDescription?: string;
}

interface RawPost {
  id: number;
  status: string;
  title?: { raw?: string; rendered?: string };
  link: string;
  slug: string;
  modified_gmt: string;
  content?: { raw?: string; rendered?: string };
  yoast_head_json?: { title?: string; description?: string };
}

function toPost(it: RawPost, type: "post" | "page"): WpPost {
  const y = it.yoast_head_json;
  return {
    id: it.id,
    type,
    status: it.status,
    title: decode(it.title?.raw ?? it.title?.rendered ?? ""),
    link: it.link,
    slug: decodeURIComponentSafe(it.slug),
    modified: it.modified_gmt + "Z",
    html: it.content?.rendered ?? it.content?.raw ?? "",
    seoTitle: y?.title ? decode(y.title) : null,
    seoDesc: y ? decode(y.description ?? "") : null,
  };
}

function decode(s: string): string {
  return s.replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n))).replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#039;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}

function decodeURIComponentSafe(s: string): string {
  return s; // keep %xx so the audit can flag accented slugs
}

interface RawMedia {
  id: number;
  source_url: string;
  alt_text?: string;
  title?: { rendered?: string; raw?: string };
  media_details?: { sizes?: Record<string, { source_url: string }> };
}

function toMedia(m: RawMedia): WpMedia {
  const sizes = m.media_details?.sizes ?? {};
  return {
    id: m.id,
    url: m.source_url,
    thumb: (sizes.medium ?? sizes.thumbnail ?? sizes.medium_large)?.source_url ?? m.source_url,
    alt: decode(m.alt_text ?? ""),
    title: decode(m.title?.raw ?? m.title?.rendered ?? ""),
  };
}
