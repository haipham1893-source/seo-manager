import { describe, expect, it } from "vitest";
import { WpClient, WpError } from "../src/wordpress/client.js";

const PW = "abcd EFGH ijkl MNOP qrst UVWX";
const good = "Basic " + Buffer.from(`admin:${PW.replace(/\s+/g, "")}`).toString("base64");

type H = (url: string, auth: string | undefined, init?: RequestInit) => Response | undefined;
function site(h: H) {
  const seen: { url: string; auth?: string; redirect?: string }[] = [];
  const f = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const auth = (init?.headers as Record<string, string> | undefined)?.authorization;
    seen.push({ url, auth, redirect: init?.redirect });
    const r = h(url, auth, init);
    if (r) return r;
    return new Response("nf", { status: 404 });
  }) as unknown as typeof fetch;
  return { f, seen };
}
const index = (extra: object = {}) => Response.json({ name: "Web", namespaces: ["wp/v2"], authentication: { "application-passwords": {} }, ...extra });
const me = () => Response.json({ name: "Admin", capabilities: { edit_posts: true } });
const client = (f: typeof fetch, password = PW, baseUrl = "https://web.vn/") => new WpClient({ baseUrl, username: "admin", password, fetchImpl: f });
async function code(p: Promise<unknown>) {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof WpError ? e.code : String(e);
  }
}

describe("WordPress auth diagnosis", () => {
  it("wrong password / wrong user come from WordPress's own error code", async () => {
    const s = site((u, a) => {
      if (u === "https://web.vn/wp-json/") return index();
      if (u.includes("users/me")) return a === good ? me() : Response.json({ code: a?.startsWith("Basic " + Buffer.from("nobody").toString("base64").slice(0, 4)) ? "invalid_username" : "incorrect_password" }, { status: 401 });
    });
    expect(await code(client(s.f, "wrong").verifyAuth())).toBe("auth_password");
    expect(await code(client(s.f).verifyAuth())).toBe("ok");
    const u = site((url) => (url.endsWith("/wp-json/") ? index() : Response.json({ code: "invalid_username" }, { status: 401 })));
    expect(await code(client(u.f).verifyAuth())).toBe("auth_user");
  });

  it("hosting that strips the Authorization header is reported as such", async () => {
    const s = site((u) => (u.endsWith("/wp-json/") ? index() : Response.json({ code: "rest_not_logged_in" }, { status: 401 })));
    expect(await code(client(s.f).verifyAuth())).toBe("auth_header");
  });

  it("Application Passwords switched off", async () => {
    const s = site((u) => (u.endsWith("/wp-json/") ? index() : Response.json({ code: "application_passwords_disabled" }, { status: 401 })));
    expect(await code(client(s.f).verifyAuth())).toBe("app_passwords_off");
    const n = site((u) => (u.endsWith("/wp-json/") ? index({ authentication: {} }) : Response.json({ code: "rest_not_logged_in" }, { status: 401 })));
    expect(await code(client(n.f).verifyAuth())).toBe("app_passwords_off");
  });

  it("a firewall 403 page is 'blocked'", async () => {
    const s = site((u) => (u.endsWith("/wp-json/") ? index() : new Response("<html>Access denied</html>", { status: 403 })));
    expect(await code(client(s.f).verifyAuth())).toBe("blocked");
  });

  it("follows the site's redirect (no www → www) before sending the password, and never follows redirects with it", async () => {
    const s = site((u, a) => {
      if (u === "https://web.vn/wp-json/") {
        const r = index();
        Object.defineProperty(r, "url", { value: "https://www.web.vn/wp-json/" });
        return r;
      }
      if (u === "https://www.web.vn/wp-json/wp/v2/users/me?context=edit") return a === good ? me() : undefined;
    });
    expect(await code(client(s.f).verifyAuth())).toBe("ok");
    const authed = s.seen.filter((x) => x.auth);
    expect(authed.every((x) => x.url.startsWith("https://www.web.vn/") && x.redirect === "manual")).toBe(true);
  });

  it("sites without pretty permalinks use ?rest_route=", async () => {
    const s = site((u, a) => {
      if (u === "https://web.vn/?rest_route=/") return index();
      if (u === "https://web.vn/?rest_route=/wp/v2/users/me&context=edit") return a === good ? me() : undefined;
    });
    expect(await code(client(s.f).verifyAuth())).toBe("ok");
  });
});
