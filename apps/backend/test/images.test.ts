import { describe, expect, it } from "vitest";
import type { ClaudeRunner } from "../src/claude/runner.js";
import { composeHtml, mediaQueries } from "../src/writer/prompt.js";
import { makeLoggedInApp } from "./helpers.js";

const TOKEN = "sk-ant-oat01-FAKE-TOKEN-1234567890abcdef";
const PW = "abcd EFGH ijkl MNOP qrst UVWX";
const ARTICLE = {
  title: "Căn hộ Vinhomes Grand Park: giá, tiện ích và kinh nghiệm mua 2026",
  slug: "can-ho-vinhomes-grand-park",
  metaDescription: "Căn hộ Vinhomes Grand Park 2026: bảng giá mới, tiện ích nổi bật, pháp lý và kinh nghiệm chọn căn đẹp cho người mua ở và nhà đầu tư lâu dài.",
  html: `<h2>Tổng quan</h2><p>${"chữ ".repeat(400)}</p><h2>Giá</h2><p>${"giá ".repeat(300)}</p><h2>Tiện ích</h2><p>${"x ".repeat(200)}</p><h2>Pháp lý</h2><p>y</p>`,
};
const claude: ClaudeRunner = { async run(i) { return i.prompt.includes("OK") ? "OK" : JSON.stringify(ARTICLE); } };

function fakeWp() {
  const created: Record<string, unknown>[] = [];
  const uploads: { type: string; disp: string; size: number }[] = [];
  const okAuth = "Basic " + Buffer.from(`admin:${PW.replace(/\s+/g, "")}`).toString("base64");
  const media = (id: number, title: string) => ({ id, source_url: `https://nhadat.vn/wp-content/uploads/${id}.jpg`, alt_text: "", title: { rendered: title }, media_details: { sizes: { medium: { source_url: `https://nhadat.vn/wp-content/uploads/${id}-300.jpg` } } } });
  const f = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const h = (init?.headers ?? {}) as Record<string, string>;
    if (url === "https://nhadat.vn/wp-json/") return Response.json({ name: "Nhà Đất", namespaces: ["wp/v2"] });
    if (h.authorization !== okAuth) return Response.json({ code: "incorrect_password" }, { status: 401 });
    if (url.includes("/users/me")) return Response.json({ name: "Admin", capabilities: { edit_posts: true } });
    if (url.includes("/wp/v2/media?")) {
      const q = new URL(url).searchParams.get("search");
      if (q === "căn hộ vinhomes grand park") return Response.json([media(11, "vinhomes grand park phối cảnh")]);
      if (q === "vinhomes grand park") return Response.json([media(11, "dup"), media(12, "vgp tiện ích"), media(13, "vgp hồ bơi"), media(14, "dư")]);
      return Response.json([]);
    }
    if (url.endsWith("/wp/v2/media") && init?.method === "POST") {
      uploads.push({ type: h["content-type"]!, disp: h["content-disposition"]!, size: (init.body as Uint8Array).length });
      return Response.json(media(99, "upload"), { status: 201 });
    }
    if (url.endsWith("/wp/v2/media/99")) return Response.json({ id: 99 });
    if (url.endsWith("/wp/v2/posts") && init?.method === "POST") {
      const b = JSON.parse(String(init.body)) as Record<string, unknown>;
      if (b.meta) return Response.json({}, { status: 400 });
      created.push(b);
      return Response.json({ id: 5, link: "https://nhadat.vn/?p=5", status: b.status }, { status: 201 });
    }
    return Response.json([], { headers: { "x-wp-totalpages": "1" } });
  }) as unknown as typeof fetch;
  return { f, created, uploads };
}

describe("Article images (W19)", () => {
  it("picks images from the site's Media library, scores them, publishes with featured image + inline images", async () => {
    const wp = fakeWp();
    const { app, cookie, writer } = await makeLoggedInApp({ fetchImpl: wp.f, claude });
    const h = { cookie };
    const site = (await app.inject({ method: "POST", url: "/api/websites", headers: h, payload: { name: "N", url: "https://nhadat.vn" } })).json();
    await app.inject({ method: "POST", url: `/api/websites/${site.id}/wp/connect`, headers: h, payload: { username: "admin", appPassword: PW } });
    await app.inject({ method: "PUT", url: "/api/claude/token", headers: h, payload: { token: TOKEN } });
    const r = (await app.inject({ method: "POST", url: `/api/websites/${site.id}/articles`, headers: h, payload: { keyword: "căn hộ vinhomes grand park 2026" } })).json();
    await writer.idle();
    const a = (await app.inject({ method: "GET", url: `/api/websites/${site.id}/articles/${r.id}`, headers: h })).json();
    expect(a.images.map((i: { wpId: number }) => i.wpId)).toEqual([11, 12, 13]);
    expect(a.images[0].alt).toBe(ARTICLE.title);
    expect(a.preview.match(/<img/g)).toHaveLength(3);
    expect(a.issues.map((i: { code: string }) => i.code)).not.toContain("no_image");

    // Upload own image, make it the featured one.
    const up = await app.inject({ method: "POST", url: `/api/websites/${site.id}/media`, headers: h, payload: { filename: "Ảnh dự án.jpg", mime: "image/jpeg", dataBase64: Buffer.from("fakejpegdata").toString("base64"), alt: "phối cảnh" } });
    expect(up.statusCode).toBe(201);
    expect(wp.uploads[0]).toMatchObject({ type: "image/jpeg", disp: 'attachment; filename="Anh-du-an.jpg"', size: 12 });
    const bad = await app.inject({ method: "POST", url: `/api/websites/${site.id}/media`, headers: h, payload: { filename: "x.pdf", mime: "application/pdf", dataBase64: "AAAAAAAAAAAA" } });
    expect(bad.json().error).toBe("bad_image");
    const m = up.json();
    const imgs = [{ wpId: m.id, url: m.url, thumb: m.thumb, alt: "phối cảnh" }, ...a.images.slice(1)];
    await app.inject({ method: "PATCH", url: `/api/websites/${site.id}/articles/${r.id}`, headers: h, payload: { images: imgs } });

    await app.inject({ method: "POST", url: `/api/websites/${site.id}/articles/${r.id}/publish`, headers: h, payload: { status: "draft" } });
    expect(wp.created[0]!.featured_media).toBe(99);
    const content = String(wp.created[0]!.content);
    expect(content.match(/<img/g)).toHaveLength(2); // featured image is shown by the theme, not repeated
    expect(content).toContain('alt="căn hộ vinhomes grand park 2026 - ảnh 2"');
  });

  it("composes and builds search terms", () => {
    const im = (n: number) => ({ wpId: n, url: `u${n}`, thumb: "", alt: `a${n}` });
    const html = "<p>intro</p><h2>A</h2><p>a</p><h2>B</h2><p>b</p><h2>C</h2>";
    expect(composeHtml(html, [im(1), im(2)], false)).toBe('<p>intro</p><figure class="wp-block-image size-large"><img src="u2" alt="a2" class="wp-image-2"/></figure><h2>A</h2><p>a</p><h2>B</h2><p>b</p><h2>C</h2>');
    expect(composeHtml(html, [], true)).toBe(html);
    expect(mediaQueries("căn hộ vinhomes grand park 2026")).toEqual(["căn hộ vinhomes grand park", "căn hộ vinhomes grand", "hộ vinhomes grand park", "căn hộ vinhomes", "vinhomes grand park", "căn hộ", "grand park"]);
  });
});
