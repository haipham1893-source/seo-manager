import { describe, expect, it } from "vitest";
import type { ClaudeRunner } from "../src/claude/runner.js";
import { makeLoggedInApp } from "./helpers.js";

const TOKEN = "sk-ant-oat01-FAKE-TOKEN-1234567890abcdef";
const PW = "abcd EFGH ijkl MNOP qrst UVWX";
const ARTICLE = {
  title: "Mua nhà Quận 7: kinh nghiệm chọn nhà đẹp, giá tốt năm 2026",
  slug: "mua-nha-quan-7",
  metaDescription: "Mô tả meta đủ dài cho bài mua nhà Quận 7 năm 2026, nói về khu vực, pháp lý, giá và mẹo đàm phán để mua được nhà đẹp với giá tốt.",
  html: `<h2>A</h2><p>${"chữ ".repeat(900)}</p><h2>B</h2><h2>C</h2><h2>D</h2>`,
  facebookPost: "🏡 Bạn đang tìm nhà Quận 7? Đọc ngay kinh nghiệm này https://spam.example #nhaquan7",
};
const claude: ClaudeRunner = { async run(i) { return i.prompt.includes("OK") ? "OK" : JSON.stringify(ARTICLE); } };

function fake() {
  const fbPosts: Record<string, string>[] = [];
  const okAuth = "Basic " + Buffer.from(`admin:${PW.replace(/\s+/g, "")}`).toString("base64");
  const f = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const h = (init?.headers ?? {}) as Record<string, string>;
    if (url.startsWith("https://graph.facebook.com/v25.0/oauth/access_token")) {
      const q = new URL(url).searchParams;
      if (q.get("client_secret") !== "secret-1234567") return Response.json({ error: { message: "Error validating client secret.", code: 1 } }, { status: 400 });
      if (q.get("fb_exchange_token") !== "EAA-short-user-token-xyz") return Response.json({ error: { message: "Invalid OAuth access token", code: 190 } }, { status: 400 });
      return Response.json({ access_token: "EAA-long-user" });
    }
    if (url.startsWith("https://graph.facebook.com/v25.0/me/accounts")) {
      return Response.json({ data: [
        { id: "111", name: "Nhà Đất Quận 7 - Nhadat", access_token: "PAGE-TOKEN-111", tasks: ["CREATE_CONTENT", "MANAGE"], picture: { data: { url: "https://p/1.jpg" } } },
        { id: "222", name: "Trang khác", access_token: "PAGE-TOKEN-222", tasks: ["ANALYZE"] },
      ] });
    }
    if (url === "https://graph.facebook.com/v25.0/111/feed") {
      fbPosts.push(Object.fromEntries(new URLSearchParams(String(init?.body))));
      return Response.json({ id: "111_999" });
    }
    if (url === "https://nhadat.vn/wp-json/") return Response.json({ name: "N", namespaces: ["wp/v2"] });
    if (h.authorization !== okAuth) return Response.json({ code: "incorrect_password" }, { status: 401 });
    if (url.includes("/users/me")) return Response.json({ name: "A", capabilities: { edit_posts: true } });
    if (url.endsWith("/wp/v2/posts") && init?.method === "POST") {
      const b = JSON.parse(String(init.body));
      if (b.meta) return Response.json({}, { status: 400 });
      return Response.json({ id: 7, link: "https://nhadat.vn/mua-nha-quan-7/", status: b.status }, { status: 201 });
    }
    return Response.json([], { headers: { "x-wp-totalpages": "1" } });
  }) as unknown as typeof fetch;
  return { f, fbPosts };
}

describe("Facebook Pages (W20)", () => {
  it("connects, auto-links the page to the website, auto-posts on publish, reposts manually", async () => {
    const fk = fake();
    const { app, cookie, writer, opened } = await makeLoggedInApp({ fetchImpl: fk.f, claude });
    const h = { cookie };
    const site = (await app.inject({ method: "POST", url: "/api/websites", headers: h, payload: { name: "Nhà đất", url: "https://nhadat.vn" } })).json();

    const bad = await app.inject({ method: "PUT", url: "/api/fb/connect", headers: h, payload: { appId: "123456789", appSecret: "wrong-secret-1", userToken: "EAA-short-user-token-xyz" } });
    expect(bad.json().error).toBe("fb_bad_app");
    const badTok = await app.inject({ method: "PUT", url: "/api/fb/connect", headers: h, payload: { appId: "123456789", appSecret: "secret-1234567", userToken: "EAA-expired-token-000000" } });
    expect(badTok.json().error).toBe("fb_bad_token");
    const ok = await app.inject({ method: "PUT", url: "/api/fb/connect", headers: h, payload: { appId: "123456789", appSecret: "secret-1234567", userToken: "EAA-short-user-token-xyz" } });
    const st = ok.json();
    expect(st.appSet).toBe(true);
    expect(st.pages.find((p: { pageId: string }) => p.pageId === "111")).toMatchObject({ websiteId: site.id, autoPost: true, canPost: true });
    expect(st.pages.find((p: { pageId: string }) => p.pageId === "222")).toMatchObject({ websiteId: null, canPost: false });
    expect(ok.body).not.toContain("PAGE-TOKEN");
    const dump = JSON.stringify(opened.sqlite.prepare("SELECT * FROM secrets").all()) + JSON.stringify(opened.sqlite.prepare("SELECT * FROM fb_pages").all());
    expect(dump).not.toContain("PAGE-TOKEN");
    expect(dump).not.toContain("secret-1234567");

    await app.inject({ method: "POST", url: `/api/websites/${site.id}/wp/connect`, headers: h, payload: { username: "admin", appPassword: PW } });
    await app.inject({ method: "PUT", url: "/api/claude/token", headers: h, payload: { token: TOKEN } });
    const r = (await app.inject({ method: "POST", url: `/api/websites/${site.id}/articles`, headers: h, payload: { keyword: "mua nhà quận 7" } })).json();
    await writer.idle();
    const a = (await app.inject({ method: "GET", url: `/api/websites/${site.id}/articles/${r.id}`, headers: h })).json();
    expect(a.fbText).toBe("🏡 Bạn đang tìm nhà Quận 7? Đọc ngay kinh nghiệm này  #nhaquan7");

    // Draft on WordPress → no Facebook post.
    // (publish "publish" → auto post)
    const p = (await app.inject({ method: "POST", url: `/api/websites/${site.id}/articles/${r.id}/publish`, headers: h, payload: { status: "publish" } })).json();
    expect(p.fbPosts).toEqual([{ pageId: "111", pageName: "Nhà Đất Quận 7 - Nhadat", postId: "111_999", error: null }]);
    expect(fk.fbPosts[0]).toMatchObject({ access_token: "PAGE-TOKEN-111", link: "https://nhadat.vn/mua-nha-quan-7/" });
    expect(fk.fbPosts[0]!.message).toContain("Quận 7");

    await app.inject({ method: "PATCH", url: `/api/websites/${site.id}/articles/${r.id}`, headers: h, payload: { fbText: "Bài mới nè" } });
    const again = (await app.inject({ method: "POST", url: `/api/websites/${site.id}/articles/${r.id}/facebook`, headers: h })).json();
    expect(again.fbPosts).toHaveLength(2);
    expect(fk.fbPosts[1]!.message).toBe("Bài mới nè");

    // Turn auto-post off / unlink.
    const off = (await app.inject({ method: "PATCH", url: "/api/fb/pages/111", headers: h, payload: { websiteId: null } })).json();
    expect(off.pages.find((x: { pageId: string }) => x.pageId === "111").websiteId).toBeNull();
    const none = await app.inject({ method: "POST", url: `/api/websites/${site.id}/articles/${r.id}/facebook`, headers: h });
    expect(none.json().error).toBe("fb_not_configured");
  });
});

describe("Fanpage caption for older articles", () => {
  it("Claude writes the caption on demand", async () => {
    const runner: ClaudeRunner = { async run(i) { return i.prompt.includes("OK") ? "OK" : i.system.startsWith("Bạn viết bài đăng Fanpage") ? '"🏡 Caption mới https://x.y #nhadat"' : JSON.stringify({ ...ARTICLE, facebookPost: "" }); } };
    const fk = fake();
    const { app, cookie, writer } = await makeLoggedInApp({ fetchImpl: fk.f, claude: runner });
    const h = { cookie };
    const site = (await app.inject({ method: "POST", url: "/api/websites", headers: h, payload: { name: "Nhà đất", url: "https://nhadat.vn" } })).json();
    await app.inject({ method: "PUT", url: "/api/claude/token", headers: h, payload: { token: TOKEN } });
    const r = (await app.inject({ method: "POST", url: `/api/websites/${site.id}/articles`, headers: h, payload: { keyword: "nhà" } })).json();
    await writer.idle();
    expect((await app.inject({ method: "GET", url: `/api/websites/${site.id}/articles/${r.id}`, headers: h })).json().fbText).toBe("");
    const w = (await app.inject({ method: "POST", url: `/api/websites/${site.id}/articles/${r.id}/fb-text`, headers: h })).json();
    expect(w.fbText).toBe("🏡 Caption mới  #nhadat");
  });
});
