/**
 * Minimal WordPress REST client (Application Passwords, Basic auth over HTTPS).
 * Never logs or returns the password.
 */
export class WpError extends Error {
  constructor(public readonly code: "unreachable" | "not_wordpress" | "auth" | "forbidden" | "bad_response", message: string) {
    super(message);
  }
}

export interface WpSiteInfo {
  name: string;
  seoPlugin: "yoast" | "rankmath" | "";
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
  constructor(private readonly o: WpClientOpts) {
    this.f = o.fetchImpl ?? fetch;
  }

  private async req(path: string, auth = true, body?: unknown): Promise<Response> {
    const headers: Record<string, string> = { accept: "application/json", "user-agent": "SEO-Manager/1.0" };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (auth) headers.authorization = "Basic " + Buffer.from(`${this.o.username}:${this.o.password.replace(/\s+/g, "")}`).toString("base64");
    try {
      return await this.f(new URL(path, this.o.baseUrl).toString(), {
        method: body === undefined ? "GET" : "POST",
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.o.timeoutMs ?? 30000),
      });
    } catch (e) {
      throw new WpError("unreachable", e instanceof Error ? e.message : String(e));
    }
  }

  async siteInfo(): Promise<WpSiteInfo> {
    const r = await this.req("wp-json/", false);
    if (!r.ok) throw new WpError(r.status === 404 ? "not_wordpress" : "bad_response", `wp-json answered ${r.status}`);
    const j = (await r.json().catch(() => null)) as { name?: string; namespaces?: string[] } | null;
    if (!j || !Array.isArray(j.namespaces)) throw new WpError("not_wordpress", "no WordPress REST index");
    const ns = j.namespaces;
    return { name: j.name ?? "", seoPlugin: ns.includes("yoast/v1") ? "yoast" : ns.some((n) => n.startsWith("rankmath")) ? "rankmath" : "" };
  }

  /** Checks the credentials can edit content. */
  async verifyAuth(): Promise<{ name: string }> {
    const r = await this.req("wp-json/wp/v2/users/me?context=edit");
    if (r.status === 401) throw new WpError("auth", "wrong username or application password");
    if (r.status === 403) throw new WpError("forbidden", "user may not edit content");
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
          `wp-json/wp/v2/${type}?context=edit&per_page=100&page=${page}&status=publish,future,draft,pending,private` +
            `&_fields=id,status,title,link,slug,modified_gmt,content,yoast_head_json`,
        );
        if (r.status === 400 && page > 1) break; // past the last page
        if (r.status === 401) throw new WpError("auth", "wrong username or application password");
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
    let r = await this.req("wp-json/wp/v2/posts", true, { title: p.title, slug: p.slug, content: p.html, excerpt: p.excerpt, status: p.status, ...(meta ? { meta } : {}) });
    // Sites that do not register those meta keys answer 400: retry without them.
    if (r.status === 400 && meta) r = await this.req("wp-json/wp/v2/posts", true, { title: p.title, slug: p.slug, content: p.html, excerpt: p.excerpt, status: p.status });
    if (r.status === 401) throw new WpError("auth", "wrong username or application password");
    if (r.status === 403) throw new WpError("forbidden", "user may not create posts");
    if (!r.ok) throw new WpError("bad_response", `create post answered ${r.status}`);
    const j = (await r.json()) as { id: number; link: string; status: string };
    return { id: j.id, link: j.link, status: j.status };
  }
}

export interface NewPost {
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
