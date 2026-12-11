import { describe, expect, it } from "vitest";
import { makeApp } from "./helpers.js";

describe("HTTP API", () => {
  it("rejects requests without the app token", async () => {
    const { app } = await makeApp({ token: "s3cret-token" });
    expect((await app.inject({ method: "GET", url: "/health" })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/health", headers: { "x-app-token": "wrong-token!" } })).statusCode).toBe(401);
    const ok = await app.inject({ method: "GET", url: "/health", headers: { "x-app-token": "s3cret-token" } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ ok: true, schemaVersion: 1 });
  });

  it("website CRUD and outbox stats", async () => {
    const { app } = await makeApp();
    const c = await app.inject({ method: "POST", url: "/websites", payload: { name: "Nhà đất A", url: "https://nhadat-a.vn" } });
    expect(c.statusCode).toBe(201);
    const id = c.json().id as string;
    expect((await app.inject({ method: "POST", url: "/websites", payload: { name: "Dup", url: "https://nhadat-a.vn/" } })).statusCode).toBe(409);
    expect((await app.inject({ method: "POST", url: "/websites", payload: { name: "", url: "x" } })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/websites", payload: { name: "Bad", url: "ftp://x.vn" } })).statusCode).toBe(400);
    const p = await app.inject({ method: "PATCH", url: `/websites/${id}`, payload: { priority: 1 } });
    expect(p.json().priority).toBe(1);
    expect((await app.inject({ method: "GET", url: "/websites" })).json()).toHaveLength(1);
    expect((await app.inject({ method: "DELETE", url: `/websites/${id}` })).statusCode).toBe(204);
    expect((await app.inject({ method: "GET", url: `/websites/${id}` })).statusCode).toBe(404);
    expect((await app.inject({ method: "PATCH", url: `/websites/${id}`, payload: { notes: "x" } })).statusCode).toBe(404);
    const stats = (await app.inject({ method: "GET", url: "/sync/outbox/stats" })).json();
    expect(stats).toMatchObject({ total: 3, unsent: 3, lastSeq: 3 });
  });

  it("sync passphrase returns a recovery code once and never echoes the passphrase", async () => {
    const { app } = await makeApp();
    expect((await app.inject({ method: "GET", url: "/security/status" })).json()).toEqual({ syncKeySet: false });
    const r = await app.inject({ method: "POST", url: "/security/sync-passphrase", payload: { passphrase: "cum mat khau dai du" } });
    expect(r.statusCode).toBe(200);
    expect(r.body).not.toContain("cum mat khau");
    expect(r.json().recoveryCode).toMatch(/^([0-9A-F]{8}-){7}[0-9A-F]{8}$/);
    expect((await app.inject({ method: "GET", url: "/security/status" })).json()).toEqual({ syncKeySet: true });
  });

  it("answers the webview's CORS preflight without the token, and only for app origins", async () => {
    const { app } = await makeApp({ token: "s3cret-token" });
    const pre = await app.inject({
      method: "OPTIONS",
      url: "/websites",
      headers: { origin: "http://tauri.localhost", "access-control-request-method": "POST", "access-control-request-headers": "content-type,x-app-token" },
    });
    expect(pre.statusCode).toBe(204);
    expect(pre.headers["access-control-allow-origin"]).toBe("http://tauri.localhost");
    expect(String(pre.headers["access-control-allow-headers"])).toContain("x-app-token");
    expect(pre.headers["access-control-allow-private-network"]).toBe("true");
    const real = await app.inject({ method: "GET", url: "/health", headers: { origin: "http://tauri.localhost", "x-app-token": "s3cret-token" } });
    expect(real.statusCode).toBe(200);
    expect(real.headers["access-control-allow-origin"]).toBe("http://tauri.localhost");
    const evil = await app.inject({ method: "OPTIONS", url: "/websites", headers: { origin: "https://evil.example" } });
    expect(evil.statusCode).toBe(403);
    expect(evil.headers["access-control-allow-origin"]).toBeUndefined();
    const noTok = await app.inject({ method: "GET", url: "/health", headers: { origin: "http://tauri.localhost" } });
    expect(noTok.statusCode).toBe(401);
  });
});
