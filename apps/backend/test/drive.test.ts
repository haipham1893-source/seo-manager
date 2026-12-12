import { describe, expect, it } from "vitest";
import { makeLoggedInApp } from "./helpers.js";

const PW = "abcd EFGH ijkl MNOP qrst UVWX";
const DRIVE = "https://www.googleapis.com/auth/drive.readonly";

function fake(scope: string) {
  const uploads: string[] = [];
  const okAuth = "Basic " + Buffer.from(`admin:${PW.replace(/\s+/g, "")}`).toString("base64");
  const f = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const h = (init?.headers ?? {}) as Record<string, string>;
    if (url === "https://oauth2.googleapis.com/token") {
      const b = new URLSearchParams(String(init?.body));
      if (b.get("grant_type") === "authorization_code") return Response.json({ refresh_token: "rt", id_token: "x.e30.y", scope });
      return Response.json({ access_token: "gtok", expires_in: 3600 });
    }
    if (url.startsWith("https://www.googleapis.com/drive/v3/")) {
      expect(h.authorization).toBe("Bearer gtok");
      const q = new URL(url).searchParams.get("q") ?? "";
      if (q.startsWith("name = 'SEO Manager Anh'")) return Response.json({ files: [{ id: "root1234567", name: "SEO Manager Anh", mimeType: "application/vnd.google-apps.folder" }] });
      if (q.startsWith("'root1234567' in parents")) return Response.json({ files: [
        { id: "folderVTX123", name: "Vinhomes Tâm Xá", mimeType: "application/vnd.google-apps.folder" },
        { id: "fileOther123", name: "van-phong.jpg", mimeType: "image/jpeg" },
      ] });
      if (q.startsWith("'folderVTX123' in parents")) return Response.json({ files: [
        { id: "fileVTX00001", name: "phoi-canh-1.jpg", mimeType: "image/jpeg" },
        { id: "fileDoc00001", name: "bang-gia.pdf", mimeType: "application/pdf" },
      ] });
      if (url.includes("/files/fileVTX00001?alt=media")) return new Response(new Uint8Array([9, 9, 9]), { headers: { "content-type": "image/jpeg" } });
      if (url.includes("/files/fileVTX00001?fields=thumbnailLink")) return Response.json({ thumbnailLink: "https://lh3.googleusercontent.com/t=s220" });
      return Response.json({ files: [] });
    }
    if (url === "https://lh3.googleusercontent.com/t=s320") return new Response(new Uint8Array([1]), { headers: { "content-type": "image/png" } });
    if (url.endsWith("/webmasters/v3/sites")) return Response.json({ siteEntry: [] });
    if (url === "https://nhadat.vn/wp-json/") return Response.json({ name: "N", namespaces: ["wp/v2"] });
    if (h.authorization !== okAuth) return Response.json({ code: "incorrect_password" }, { status: 401 });
    if (url.includes("/users/me")) return Response.json({ name: "A", capabilities: { edit_posts: true } });
    if (url.endsWith("/wp/v2/media") && init?.method === "POST") {
      uploads.push(h["content-type"]!);
      return Response.json({ id: 77, source_url: "https://nhadat.vn/u/77.jpg", media_details: { sizes: {} } }, { status: 201 });
    }
    if (/\/wp\/v2\/media\/\d+$/.test(url)) return Response.json({});
    return Response.json([]);
  }) as unknown as typeof fetch;
  return { f, uploads };
}

async function signedIn(scope: string) {
  const fk = fake(scope);
  const ctx = await makeLoggedInApp({ fetchImpl: fk.f });
  const h = { cookie: ctx.cookie, host: "localhost:80" };
  await ctx.app.inject({ method: "PUT", url: "/api/gsc/oauth/client", headers: h, payload: { clientId: "1-a.apps.googleusercontent.com", clientSecret: "s123456" } });
  const state = new URL((await ctx.app.inject({ method: "POST", url: "/api/gsc/oauth/start", headers: h })).json().url).searchParams.get("state");
  await ctx.app.inject({ method: "GET", url: `/api/gsc/oauth/callback?code=c&state=${state}`, headers: { host: "localhost:80" } });
  return { ...ctx, h, fk };
}

describe("Google Drive image folder (W22)", () => {
  it("finds images by folder + file name, shows thumbnails, imports into Media", async () => {
    const { app, h, fk } = await signedIn(`openid email ${DRIVE}`);
    expect((await app.inject({ method: "GET", url: "/api/drive/status", headers: h })).json()).toEqual({ ready: true, folder: "SEO Manager Anh", files: 2 });
    const site = (await app.inject({ method: "POST", url: "/api/websites", headers: h, payload: { name: "N", url: "https://nhadat.vn" } })).json();
    const res = (await app.inject({ method: "GET", url: `/api/websites/${site.id}/images?source=drive&q=${encodeURIComponent("vinhomes tâm xá")}`, headers: h })).json();
    expect(res).toEqual([{ source: "drive", wpId: null, url: "drive:fileVTX00001", thumb: "/api/drive/thumb/fileVTX00001", title: "phoi-canh-1", credit: null }]);
    const th = await app.inject({ method: "GET", url: "/api/drive/thumb/fileVTX00001", headers: h });
    expect(th.statusCode).toBe(200);
    expect(th.headers["content-type"]).toBe("image/png");
    await app.inject({ method: "POST", url: `/api/websites/${site.id}/wp/connect`, headers: h, payload: { username: "admin", appPassword: PW } });
    const imp = await app.inject({ method: "POST", url: `/api/websites/${site.id}/images/import`, headers: h, payload: { source: "drive", url: "drive:fileVTX00001", thumb: "", title: "phoi-canh-1", credit: null, alt: "vinhomes tâm xá" } });
    expect(imp.json()).toMatchObject({ wpId: 77, alt: "vinhomes tâm xá" });
    expect(fk.uploads).toEqual(["image/jpeg"]);
  });

  it("an older sign-in without Drive access reports not ready", async () => {
    const { app, h } = await signedIn("openid email https://www.googleapis.com/auth/webmasters.readonly");
    expect((await app.inject({ method: "GET", url: "/api/drive/status", headers: h })).json()).toMatchObject({ ready: false, files: 0 });
  });
});
