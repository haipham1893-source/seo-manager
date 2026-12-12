import { describe, expect, it } from "vitest";
import { makeLoggedInApp } from "./helpers.js";

const PASSWORD = "abcd EFGH ijkl MNOP qrst UVWX";

/** Fake WordPress at https://nhadat.vn/ */
function fakeWp(opts: { password?: string; yoast?: boolean } = {}) {
  const calls: string[] = [];
  const f = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    const auth = (init?.headers as Record<string, string> | undefined)?.authorization;
    const okAuth = auth === "Basic " + Buffer.from(`admin:${(opts.password ?? PASSWORD).replace(/\s+/g, "")}`).toString("base64");
    if (url === "https://nhadat.vn/") return new Response("<html>ok</html>", { status: 200 });
    if (url === "https://nhadat.vn/wp-json/") return Response.json({ name: "Nhà Đất", namespaces: ["wp/v2", ...(opts.yoast === false ? [] : ["yoast/v1"])] });
    if (!okAuth) return Response.json({ code: auth ? "incorrect_password" : "rest_not_logged_in" }, { status: 401 });
    if (url.startsWith("https://nhadat.vn/wp-json/wp/v2/users/me")) return Response.json({ name: "Admin", capabilities: { edit_posts: true } });
    if (url.includes("/wp/v2/posts")) {
      return Response.json(
        [
          { id: 1, status: "publish", title: { raw: "Bán nhà mặt phố Quận 7 giá tốt, sổ hồng chính chủ 2026" }, link: "https://nhadat.vn/a", slug: "a", modified_gmt: "2026-12-01T00:00:00",
            content: { rendered: `<h2>A</h2><p>${"chữ ".repeat(700)}</p><a href="/b">b</a>` }, yoast_head_json: { title: "Bán nhà mặt phố Quận 7 giá tốt, sổ hồng chính chủ 2026", description: "Danh sách nhà mặt phố Quận 7 đang bán, giá từ 8 tỷ, sổ hồng riêng, pháp lý rõ ràng, hỗ trợ vay." } },
          { id: 2, status: "publish", title: { raw: "Ngắn" }, link: "https://nhadat.vn/b", slug: "b", modified_gmt: "2026-12-02T00:00:00", content: { rendered: "<p>ít chữ</p>" }, yoast_head_json: { title: "Ngắn", description: "" } },
        ],
        { headers: { "x-wp-totalpages": "1" } },
      );
    }
    if (url.includes("/wp/v2/pages")) return Response.json([], { headers: { "x-wp-totalpages": "1" } });
    return new Response("not found", { status: 404 });
  }) as unknown as typeof fetch;
  return { f, calls };
}

async function setup(fake = fakeWp()) {
  const ctx = await makeLoggedInApp({ fetchImpl: fake.f, ssl: async () => 42 });
  const h = { cookie: ctx.cookie };
  const site = (await ctx.app.inject({ method: "POST", url: "/api/websites", headers: h, payload: { name: "Nhà đất", url: "https://nhadat.vn" } })).json() as { id: string };
  return { ...ctx, h, id: site.id };
}

describe("WordPress (phase 2W)", () => {
  it("connects with an application password, stores it encrypted, never returns it", async () => {
    const { app, h, id, opened } = await setup();
    const bad = await app.inject({ method: "POST", url: `/api/websites/${id}/wp/connect`, headers: h, payload: { username: "admin", appPassword: "wrong-password-123" } });
    expect(bad.statusCode).toBe(422);
    expect(bad.json().error).toBe("wp_auth_password");
    const ok = await app.inject({ method: "POST", url: `/api/websites/${id}/wp/connect`, headers: h, payload: { username: "admin", appPassword: PASSWORD } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ connected: true, username: "admin", siteName: "Nhà Đất", seoPlugin: "yoast" });
    expect(ok.body).not.toContain("EFGH");
    const dump = (opened.sqlite.prepare("SELECT * FROM secrets").all() as Record<string, unknown>[]).map((r) => JSON.stringify(r)).join();
    expect(dump).not.toContain("EFGH");
  });

  it("not a WordPress site gives a clear error", async () => {
    const fake = fakeWp();
    const f = (async (u: string | URL, i?: RequestInit) => (String(u).endsWith("/wp-json/") ? new Response("", { status: 404 }) : fake.f(u, i))) as typeof fetch;
    const { app, h, id } = await setup({ f, calls: [] });
    const r = await app.inject({ method: "POST", url: `/api/websites/${id}/wp/connect`, headers: h, payload: { username: "admin", appPassword: PASSWORD } });
    expect(r.json().error).toBe("wp_not_wordpress");
  });

  it("health check records status, speed and SSL", async () => {
    const { app, h, id } = await setup();
    const r = (await app.inject({ method: "POST", url: `/api/websites/${id}/check`, headers: h })).json();
    expect(r.lastCheck).toMatchObject({ httpStatus: 200, sslDaysLeft: 42, error: null });
    expect(r.uptime7d).toBe(100);
  });

  it("syncs posts and audits them, worst first", async () => {
    const { app, h, id } = await setup();
    await app.inject({ method: "POST", url: `/api/websites/${id}/wp/connect`, headers: h, payload: { username: "admin", appPassword: PASSWORD } });
    expect((await app.inject({ method: "POST", url: `/api/websites/${id}/wp/sync`, headers: h })).json()).toEqual({ total: 2 });
    const posts = (await app.inject({ method: "GET", url: `/api/websites/${id}/posts`, headers: h })).json() as { wpId: number; score: number; issues: { code: string }[] }[];
    expect(posts.map((p) => p.wpId)).toEqual([2, 1]);
    expect(posts[1]!.score).toBe(95); // only "no image"
    expect(posts[0]!.issues.map((i) => i.code)).toContain("desc_missing");
    const sum = (await app.inject({ method: "GET", url: "/api/websites-summary", headers: h })).json() as { wp: { posts: { total: number; needWork: number } } }[];
    expect(sum[0]!.wp.posts).toMatchObject({ total: 2, needWork: 1 });
  });

  it("sync without a connection is refused", async () => {
    const { app, h, id } = await setup();
    expect((await app.inject({ method: "POST", url: `/api/websites/${id}/wp/sync`, headers: h })).json().error).toBe("wp_auth");
  });
});
