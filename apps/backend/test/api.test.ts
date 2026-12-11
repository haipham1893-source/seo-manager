import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { makeLoggedInApp, tmpDir } from "./helpers.js";

describe("HTTP API", () => {
  it("website CRUD and change log", async () => {
    const { app, cookie } = await makeLoggedInApp();
    const h = { cookie };
    const c = await app.inject({ method: "POST", url: "/api/websites", headers: h, payload: { name: "Nhà đất A", url: "https://nhadat-a.vn" } });
    expect(c.statusCode).toBe(201);
    const id = c.json().id as string;
    expect((await app.inject({ method: "POST", url: "/api/websites", headers: h, payload: { name: "Dup", url: "https://nhadat-a.vn/" } })).statusCode).toBe(409);
    expect((await app.inject({ method: "POST", url: "/api/websites", headers: h, payload: { name: "", url: "x" } })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/api/websites", headers: h, payload: { name: "Bad", url: "ftp://x.vn" } })).statusCode).toBe(400);
    const p = await app.inject({ method: "PATCH", url: `/api/websites/${id}`, headers: h, payload: { priority: 1 } });
    expect(p.json().priority).toBe(1);
    expect((await app.inject({ method: "GET", url: "/api/websites", headers: h })).json()).toHaveLength(1);
    expect((await app.inject({ method: "DELETE", url: `/api/websites/${id}`, headers: h })).statusCode).toBe(204);
    expect((await app.inject({ method: "GET", url: `/api/websites/${id}`, headers: h })).statusCode).toBe(404);
    const sys = (await app.inject({ method: "GET", url: "/api/system", headers: h })).json();
    expect(sys).toMatchObject({ version: "9.9.9-test", changeLog: { total: 3 } });
  });

  it("health is public, unknown API paths are 404", async () => {
    const { app, cookie } = await makeLoggedInApp();
    expect((await app.inject({ method: "GET", url: "/api/health" })).json()).toMatchObject({ ok: true, version: "9.9.9-test", schemaVersion: 4 });
    expect((await app.inject({ method: "GET", url: "/api/nope", headers: { cookie } })).statusCode).toBe(404);
  });

  it("serves the web UI and falls back to index.html for app routes", async () => {
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, "index.html"), "<!doctype html><title>SEO</title>");
    fs.mkdirSync(path.join(dir, "assets"));
    fs.writeFileSync(path.join(dir, "assets", "a.js"), "console.log(1)");
    const { app } = await makeLoggedInApp({ publicDir: dir });
    expect((await app.inject({ method: "GET", url: "/" })).body).toContain("<title>SEO</title>");
    expect((await app.inject({ method: "GET", url: "/websites/abc" })).body).toContain("<title>SEO</title>");
    expect((await app.inject({ method: "GET", url: "/assets/a.js" })).body).toBe("console.log(1)");
    expect((await app.inject({ method: "GET", url: "/api/websites" })).statusCode).toBe(401);
  });
});
