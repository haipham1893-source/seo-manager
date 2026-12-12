import { describe, expect, it } from "vitest";
import type { ClaudeRunner } from "../src/claude/runner.js";
import { makeLoggedInApp } from "./helpers.js";

const TOKEN = "sk-ant-oat01-FAKE-TOKEN-1234567890abcdef";
const PW = "abcd EFGH ijkl MNOP qrst UVWX";
const ARTICLE = { title: "Vinhomes Ocean Park 3: giá bán, tiện ích và tiến độ mới nhất 2026", slug: "x", metaDescription: "m", html: `<h2>A</h2><p>${"chữ ".repeat(500)}</p><h2>B</h2><h2>C</h2>`, facebookPost: "fb" };
const claude: ClaudeRunner = { async run(i) { return i.prompt.includes("OK") ? "OK" : JSON.stringify(ARTICLE); } };

function fake() {
  const uploads: string[] = [];
  const okAuth = "Basic " + Buffer.from(`admin:${PW.replace(/\s+/g, "")}`).toString("base64");
  let nextId = 500;
  const f = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const h = (init?.headers ?? {}) as Record<string, string>;
    if (url.startsWith("https://graph.facebook.com/v25.0/oauth/access_token")) return Response.json({ access_token: "LONG" });
    if (url.startsWith("https://graph.facebook.com/v25.0/me/accounts")) return Response.json({ data: [{ id: "111", name: "Nhadat Fanpage", access_token: "PT", tasks: ["CREATE_CONTENT"] }] });
    if (url.startsWith("https://graph.facebook.com/v25.0/111/photos")) {
      return Response.json({ data: [
        { id: "p1", name: "Phối cảnh Vinhomes Ocean Park 3 nhìn từ hồ", images: [{ source: "https://fb.cdn/p1-big.jpg", width: 1200, height: 800 }, { source: "https://fb.cdn/p1-small.jpg", width: 320, height: 213 }] },
        { id: "p2", name: "Khai trương văn phòng", images: [{ source: "https://fb.cdn/p2.jpg", width: 1200, height: 800 }] },
      ] });
    }
    if (url.startsWith("https://api.openverse.org/v1/images/")) {
      return Response.json({ results: [
        { url: "https://live.staticflickr.com/ov1.jpg", thumbnail: "https://api.openverse.org/t/ov1", title: "Ocean park", creator: "Lan", license: "by", license_version: "2.0", width: 1600 },
        { url: "https://live.staticflickr.com/tiny.jpg", title: "tiny", creator: "X", license: "by", license_version: "2.0", width: 300 },
      ] });
    }
    if (url.startsWith("https://fb.cdn/") || url.startsWith("https://live.staticflickr.com/")) return new Response(new Uint8Array([1, 2, 3, 4]), { headers: { "content-type": "image/jpeg" } });
    if (url === "https://nhadat.vn/wp-json/") return Response.json({ name: "N", namespaces: ["wp/v2"] });
    if (h.authorization !== okAuth) return Response.json({ code: "incorrect_password" }, { status: 401 });
    if (url.includes("/users/me")) return Response.json({ name: "A", capabilities: { edit_posts: true } });
    if (url.includes("/wp/v2/media?")) return Response.json([]); // Media library has nothing
    if (url.endsWith("/wp/v2/media") && init?.method === "POST") {
      uploads.push(h["content-disposition"]!);
      const id = nextId++;
      return Response.json({ id, source_url: `https://nhadat.vn/wp-content/uploads/${id}.jpg`, media_details: { sizes: {} } }, { status: 201 });
    }
    if (/\/wp\/v2\/media\/\d+$/.test(url)) return Response.json({});
    return Response.json([], { headers: { "x-wp-totalpages": "1" } });
  }) as unknown as typeof fetch;
  return { f, uploads };
}

describe("Image library sources (W21)", () => {
  it("falls back to Fanpage photos then Openverse, imports them into Media, credits the licence", async () => {
    const fk = fake();
    const { app, cookie, writer } = await makeLoggedInApp({ fetchImpl: fk.f, claude });
    const h = { cookie };
    const site = (await app.inject({ method: "POST", url: "/api/websites", headers: h, payload: { name: "Nhà đất", url: "https://nhadat.vn" } })).json();
    await app.inject({ method: "POST", url: `/api/websites/${site.id}/wp/connect`, headers: h, payload: { username: "admin", appPassword: PW } });
    await app.inject({ method: "PUT", url: "/api/fb/connect", headers: h, payload: { appId: "123456789", appSecret: "secret-1234567", userToken: "EAA-short-user-token-xyz" } });
    await app.inject({ method: "PATCH", url: "/api/fb/pages/111", headers: h, payload: { websiteId: site.id } });
    await app.inject({ method: "PUT", url: "/api/claude/token", headers: h, payload: { token: TOKEN } });

    const r = (await app.inject({ method: "POST", url: `/api/websites/${site.id}/articles`, headers: h, payload: { keyword: "vinhomes ocean park 3" } })).json();
    await writer.idle();
    const a = (await app.inject({ method: "GET", url: `/api/websites/${site.id}/articles/${r.id}`, headers: h })).json();
    expect(a.images).toHaveLength(2); // 1 Fanpage photo (caption matches), 1 Openverse (the tiny one is filtered)
    expect(a.images[0]).toMatchObject({ wpId: 500, credit: null, alt: ARTICLE.title });
    expect(a.images[1].credit).toBe("Ảnh: Lan / CC BY 2.0 (Openverse)");
    expect(fk.uploads).toHaveLength(2);
    expect(a.preview).toContain("<figcaption>Ảnh: Lan / CC BY 2.0 (Openverse)</figcaption>");

    const fan = (await app.inject({ method: "GET", url: `/api/websites/${site.id}/images?source=fanpage&q=${encodeURIComponent("ocean park")}`, headers: h })).json();
    expect(fan.map((x: { url: string }) => x.url)).toEqual(["https://fb.cdn/p1-big.jpg"]);
    expect(fan[0].thumb).toBe("https://fb.cdn/p1-small.jpg");
    const imp = await app.inject({ method: "POST", url: `/api/websites/${site.id}/images/import`, headers: h, payload: { source: "fanpage", url: "https://fb.cdn/p2.jpg", thumb: "", title: "x", credit: null, alt: "văn phòng" } });
    expect(imp.json()).toMatchObject({ wpId: 502, alt: "văn phòng" });
    const bad = await app.inject({ method: "POST", url: `/api/websites/${site.id}/images/import`, headers: h, payload: { source: "openverse", url: "https://nhadat.vn/not-image", thumb: "", title: "x", credit: null, alt: "a" } });
    expect(bad.json().error).toBe("image_import");
  });
});
