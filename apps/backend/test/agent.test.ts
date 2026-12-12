import { describe, expect, it } from "vitest";
import { makeLoggedInApp } from "./helpers.js";
import { JPEG_B64 } from "./fixtures-images.js";

async function setup() {
  let t = Date.parse("2026-12-12T10:00:00Z");
  const ctx = await makeLoggedInApp({ now: () => t });
  const r = await ctx.app.inject({ method: "POST", url: "/api/agents/installer", headers: { cookie: ctx.cookie }, payload: { name: "Máy nhà" } });
  expect(r.statusCode).toBe(200);
  expect(r.headers["content-disposition"]).toContain("SeoManagerAnh.cmd");
  const token = /-Token "([^"]+)"/.exec(r.body)![1]!;
  expect(r.body).toContain('-Server "http://localhost:80"');
  expect(r.body).toContain("\r\n");
  const h = { "x-agent-token": token };
  return { ...ctx, token, h, advance: (ms: number) => (t += ms) };
}

describe("local image agent (W23)", () => {
  it("authenticates by token only, never by session", async () => {
    const { app, cookie, h } = await setup();
    expect((await app.inject({ method: "POST", url: "/api/agent/hello", payload: { folder: "D:\\Anh" } })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/api/agent/hello", headers: { cookie }, payload: { folder: "D:\\Anh" } })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/api/agent/hello", headers: { "x-agent-token": "sma_wrong" }, payload: { folder: "x" } })).statusCode).toBe(401);
    const ok = await app.inject({ method: "POST", url: "/api/agent/hello", headers: h, payload: { folder: "D:\\Anh", computer: "PC-NHA" } });
    expect(ok.json()).toMatchObject({ ok: true, name: "Máy nhà", rescanMinutes: 5 });
    // the agent token does not open the admin API
    expect((await app.inject({ method: "GET", url: "/api/agents", headers: h })).statusCode).toBe(401);
    const list = (await app.inject({ method: "GET", url: "/api/agents", headers: { cookie } })).json();
    expect(list).toMatchObject([{ name: "Máy nhà", computer: "PC-NHA", folder: "D:\\Anh", online: true, images: 0 }]);
  });

  it("syncs file list, stores thumbnails, finds images by folder/file name without accents", async () => {
    const { app, cookie, h, advance } = await setup();
    const files = [
      { path: "Dự án/Vinhomes Ocean Park/phối cảnh tổng thể.jpg", size: 100, mtime: "2026-12-01T00:00:00Z" },
      { path: "Dự án/Vinhomes Ocean Park/căn hộ mẫu.png", size: 200, mtime: "2026-12-01T00:00:00Z" },
      { path: "khac/hoa-don.pdf", size: 5, mtime: "2026-12-01T00:00:00Z" },
    ];
    let r = (await app.inject({ method: "POST", url: "/api/agent/sync", headers: h, payload: { files } })).json();
    expect(r.needThumbs).toHaveLength(2);
    const items = r.needThumbs.map((p: string) => ({ path: p, dataBase64: JPEG_B64 }));
    expect((await app.inject({ method: "POST", url: "/api/agent/thumbs", headers: h, payload: { items } })).json()).toEqual({ saved: 2 });
    // unchanged files need no thumbnail again; a changed one does
    files[1]!.size = 201;
    r = (await app.inject({ method: "POST", url: "/api/agent/sync", headers: h, payload: { files } })).json();
    expect(r.needThumbs).toEqual(["Dự án/Vinhomes Ocean Park/căn hộ mẫu.png"]);
    await app.inject({ method: "POST", url: "/api/agent/thumbs", headers: h, payload: { items: [{ path: r.needThumbs[0], dataBase64: JPEG_B64 }] } });

    const site = (await app.inject({ method: "POST", url: "/api/websites", headers: { cookie }, payload: { name: "A", url: "https://a.vn" } })).json();
    const found = (await app.inject({ method: "GET", url: `/api/websites/${site.id}/images?source=local&q=${encodeURIComponent("phoi canh ocean park")}`, headers: { cookie } })).json();
    // best match first; the other image in the same project folder also matches "ocean park"
    expect(found.map((x: { title: string }) => x.title)).toEqual(["phối cảnh tổng thể", "căn hộ mẫu"]);
    expect(found[0]).toMatchObject({ source: "local", wpId: null });
    expect(found[0].url).toMatch(/^local:/);
    // whole words: "ho" does not match "vinhomes", "can" does not match "canh"
    const can = (await app.inject({ method: "GET", url: `/api/websites/${site.id}/images?source=local&q=${encodeURIComponent("căn hộ mẫu")}`, headers: { cookie } })).json();
    expect(can.map((x: { title: string }) => x.title)).toEqual(["căn hộ mẫu"]);
    const thumb = await app.inject({ method: "GET", url: found[0].thumb, headers: { cookie } });
    expect(thumb.statusCode).toBe(200);
    expect(thumb.headers["content-type"]).toBe("image/jpeg");
    expect((await app.inject({ method: "GET", url: found[0].thumb })).statusCode).toBe(401);

    // computer off → its images are not offered
    advance(10 * 60_000);
    expect((await app.inject({ method: "GET", url: `/api/websites/${site.id}/images?source=local&q=ocean`, headers: { cookie } })).json()).toEqual([]);

    // a file deleted on the computer disappears
    await app.inject({ method: "POST", url: "/api/agent/sync", headers: h, payload: { files: [files[0]] } });
    expect((await app.inject({ method: "GET", url: "/api/agents", headers: { cookie } })).json()[0].images).toBe(1);
  });

  it("asks the computer for the original and gets it back through the long poll", async () => {
    const { app, h, agents } = await setup();
    await app.inject({ method: "POST", url: "/api/agent/sync", headers: h, payload: { files: [{ path: "a/nha mau.jpg", size: 1, mtime: "x" }] } });
    await app.inject({ method: "POST", url: "/api/agent/thumbs", headers: h, payload: { items: [{ path: "a/nha mau.jpg", dataBase64: JPEG_B64 }] } });
    const id = agents.search("nha mau")[0]!.id;
    const poll = app.inject({ method: "GET", url: "/api/agent/requests?wait=5", headers: h });
    await new Promise((r) => setTimeout(r, 50));
    const original = agents.requestOriginal(id);
    const reqs = (await poll).json().requests;
    expect(reqs).toEqual([{ id: expect.any(String), path: "a/nha mau.jpg" }]);
    const done = await app.inject({ method: "POST", url: `/api/agent/requests/${reqs[0].id}`, headers: h, payload: { mime: "image/jpeg", dataBase64: JPEG_B64 } });
    expect(done.json()).toEqual({ ok: true });
    const got = await original;
    expect(got.mime).toBe("image/jpeg");
    expect(got.data.equals(Buffer.from(JPEG_B64, "base64"))).toBe(true);

    // error from the computer is passed on
    const p2 = agents.requestOriginal(id);
    const r2 = (await app.inject({ method: "GET", url: "/api/agent/requests?wait=0", headers: h })).json().requests;
    await app.inject({ method: "POST", url: `/api/agent/requests/${r2[0].id}`, headers: h, payload: { error: "khong con file" } });
    await expect(p2).rejects.toThrow(/khong con file/);
  });

  it("offline computer fails at once; removing a computer revokes its token", async () => {
    const { app, cookie, h, agents, advance } = await setup();
    await app.inject({ method: "POST", url: "/api/agent/sync", headers: h, payload: { files: [{ path: "x.jpg", size: 1, mtime: "x" }] } });
    await app.inject({ method: "POST", url: "/api/agent/thumbs", headers: h, payload: { items: [{ path: "x.jpg", dataBase64: JPEG_B64 }] } });
    const id = agents.search("")[0]!.id;
    advance(5 * 60_000);
    await expect(agents.requestOriginal(id)).rejects.toThrow(/offline/);
    const site = (await app.inject({ method: "POST", url: "/api/websites", headers: { cookie }, payload: { name: "A", url: "https://a.vn" } })).json();
    const imp = await app.inject({ method: "POST", url: `/api/websites/${site.id}/images/import`, headers: { cookie }, payload: { source: "local", url: `local:${id}`, thumb: "", title: "x", credit: null, alt: "x" } });
    expect(imp.statusCode).toBe(422);
    expect(imp.json().error).toBe("agent_offline");

    const aid = (await app.inject({ method: "GET", url: "/api/agents", headers: { cookie } })).json()[0].id;
    expect((await app.inject({ method: "DELETE", url: `/api/agents/${aid}`, headers: { cookie } })).statusCode).toBe(204);
    expect((await app.inject({ method: "POST", url: "/api/agent/hello", headers: h, payload: { folder: "x" } })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/api/agents", headers: { cookie } })).json()).toEqual([]);
  });

  it("rejects a thumbnail that is not a JPEG", async () => {
    const { app, h } = await setup();
    await app.inject({ method: "POST", url: "/api/agent/sync", headers: h, payload: { files: [{ path: "x.jpg", size: 1, mtime: "x" }] } });
    const r = await app.inject({ method: "POST", url: "/api/agent/thumbs", headers: h, payload: { items: [{ path: "x.jpg", dataBase64: Buffer.from("<svg>hello</svg>").toString("base64") }] } });
    expect(r.statusCode).toBe(500);
  });
});
