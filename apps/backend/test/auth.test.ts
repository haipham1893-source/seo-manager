import { describe, expect, it } from "vitest";
import { ADMIN, makeApp, makeLoggedInApp, sessionCookie } from "./helpers.js";

describe("auth (W3, W4)", () => {
  it("first start: setup only with the setup code, then never again", async () => {
    const { app, auth } = await makeApp();
    expect(auth.setupCode).toMatch(/^[A-Za-z0-9_-]{12}$/);
    expect((await app.inject({ method: "GET", url: "/api/auth/state" })).json()).toEqual({ setUp: false, user: null });
    expect((await app.inject({ method: "POST", url: "/api/auth/setup", payload: { ...ADMIN, code: "wrong" } })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/api/auth/setup", payload: { ...ADMIN, password: "short", code: auth.setupCode } })).statusCode).toBe(400);
    const ok = await app.inject({ method: "POST", url: "/api/auth/setup", payload: { ...ADMIN, code: auth.setupCode } });
    expect(ok.statusCode).toBe(200);
    const sc = String(ok.headers["set-cookie"]);
    expect(sc).toMatch(/HttpOnly/);
    expect(sc).toMatch(/Secure/);
    expect(sc).toMatch(/SameSite=Strict/);
    expect((await app.inject({ method: "POST", url: "/api/auth/setup", payload: { ...ADMIN, code: auth.setupCode } })).statusCode).toBe(409);
  });

  it("API needs a session; login, logout", async () => {
    const { app, cookie, opened } = await makeLoggedInApp();
    expect((await app.inject({ method: "GET", url: "/api/websites" })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/api/websites", headers: { cookie: "seo_session=forged" } })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/api/websites", headers: { cookie } })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/auth/state", headers: { cookie } })).json()).toEqual({ setUp: true, user: { username: "sep" } });
    // The raw token is never stored.
    const token = cookie.split("=")[1]!;
    const rows = opened.sqlite.prepare("SELECT token_hash FROM sessions").all() as { token_hash: string }[];
    expect(rows.some((r) => r.token_hash === token)).toBe(false);
    await app.inject({ method: "POST", url: "/api/auth/logout", headers: { cookie } });
    expect((await app.inject({ method: "GET", url: "/api/websites", headers: { cookie } })).statusCode).toBe(401);
    const again = await app.inject({ method: "POST", url: "/api/auth/login", payload: ADMIN });
    expect(again.statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/websites", headers: { cookie: sessionCookie(again.headers["set-cookie"]) } })).statusCode).toBe(200);
  });

  it("locks an IP after 5 wrong passwords for 15 minutes", async () => {
    let t = 1_800_000_000_000;
    const { app } = await makeLoggedInApp({ now: () => t });
    const bad = { username: ADMIN.username, password: "sai-mat-khau" };
    for (let i = 0; i < 5; i++) expect((await app.inject({ method: "POST", url: "/api/auth/login", payload: bad })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/api/auth/login", payload: ADMIN })).statusCode).toBe(429);
    t += 16 * 60_000;
    expect((await app.inject({ method: "POST", url: "/api/auth/login", payload: ADMIN })).statusCode).toBe(200);
  });

  it("sessions expire after 30 days", async () => {
    let t = 1_800_000_000_000;
    const { app, cookie } = await makeLoggedInApp({ now: () => t });
    t += 29 * 86_400_000;
    expect((await app.inject({ method: "GET", url: "/api/websites", headers: { cookie } })).statusCode).toBe(200);
    t += 2 * 86_400_000;
    expect((await app.inject({ method: "GET", url: "/api/websites", headers: { cookie } })).statusCode).toBe(401);
  });

  it("changing the password signs out all sessions", async () => {
    const { app, cookie } = await makeLoggedInApp();
    const r = await app.inject({ method: "POST", url: "/api/auth/password", headers: { cookie }, payload: { oldPassword: ADMIN.password, newPassword: "mat-khau-moi-12345" } });
    expect(r.statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/websites", headers: { cookie } })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/api/auth/login", payload: { username: "sep", password: "mat-khau-moi-12345" } })).statusCode).toBe(200);
  });
});
