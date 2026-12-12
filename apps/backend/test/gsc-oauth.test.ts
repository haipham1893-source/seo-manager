import { describe, expect, it } from "vitest";
import { makeLoggedInApp } from "./helpers.js";

const CLIENT_ID = "1234-abc.apps.googleusercontent.com";
const idToken = `x.${Buffer.from(JSON.stringify({ email: "sep@gmail.com" })).toString("base64url")}.y`;

function fakeGoogle() {
  const f = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "https://oauth2.googleapis.com/token") {
      const b = new URLSearchParams(String(init?.body));
      if (b.get("client_secret") !== "secret-ok") return Response.json({ error: "invalid_client" }, { status: 401 });
      if (b.get("grant_type") === "authorization_code") {
        expect(b.get("redirect_uri")).toBe("http://localhost:80/api/gsc/oauth/callback");
        return b.get("code") === "good-code" ? Response.json({ refresh_token: "rt-1", access_token: "a", id_token: idToken }) : Response.json({ error: "invalid_grant" }, { status: 400 });
      }
      if (b.get("grant_type") === "refresh_token" && b.get("refresh_token") === "rt-1") return Response.json({ access_token: "tok", expires_in: 3600 });
      return Response.json({ error: "invalid_grant" }, { status: 400 });
    }
    if (url.endsWith("/webmasters/v3/sites")) return Response.json({ siteEntry: [{ siteUrl: "sc-domain:nhadat.vn", permissionLevel: "siteOwner" }] });
    return new Response("nope", { status: 404 });
  }) as unknown as typeof fetch;
  return f;
}

describe("Search Console Google sign-in (D14)", () => {
  it("client → consent URL → callback stores refresh token → status uses it", async () => {
    const { app, cookie, opened } = await makeLoggedInApp({ fetchImpl: fakeGoogle() });
    const h = { cookie, host: "localhost:80" };
    await app.inject({ method: "POST", url: "/api/websites", headers: h, payload: { name: "Nhà đất", url: "https://nhadat.vn" } });
    expect((await app.inject({ method: "PUT", url: "/api/gsc/oauth/client", headers: h, payload: { clientId: "not-a-client", clientSecret: "x123456" } })).json().error).toBe("gsc_bad_client");
    expect((await app.inject({ method: "PUT", url: "/api/gsc/oauth/client", headers: h, payload: { clientId: CLIENT_ID, clientSecret: "secret-ok" } })).statusCode).toBe(204);

    const start = (await app.inject({ method: "POST", url: "/api/gsc/oauth/start", headers: h })).json() as { url: string };
    const u = new URL(start.url);
    expect(u.host).toBe("accounts.google.com");
    expect(u.searchParams.get("access_type")).toBe("offline");
    expect(u.searchParams.get("scope")).toContain("webmasters.readonly");
    const state = u.searchParams.get("state")!;

    // Callback works without the session cookie (SameSite=Strict is not sent on Google's redirect).
    const bad = await app.inject({ method: "GET", url: `/api/gsc/oauth/callback?code=good-code&state=forged`, headers: { host: "localhost:80" } });
    expect(bad.headers.location).toBe("/settings?gsc=auth");
    const ok = await app.inject({ method: "GET", url: `/api/gsc/oauth/callback?code=good-code&state=${state}`, headers: { host: "localhost:80" } });
    expect(ok.headers.location).toBe("/settings?gsc=ok");
    // State is single use.
    const again = await app.inject({ method: "GET", url: `/api/gsc/oauth/callback?code=good-code&state=${state}`, headers: { host: "localhost:80" } });
    expect(again.headers.location).toBe("/settings?gsc=auth");

    const st = (await app.inject({ method: "GET", url: "/api/gsc/status", headers: h })).json();
    expect(st).toMatchObject({ configured: true, mode: "oauth", clientEmail: "sep@gmail.com", properties: ["sc-domain:nhadat.vn"], error: null });
    expect(st.sites[0].property).toBe("sc-domain:nhadat.vn");
    const dump = JSON.stringify(opened.sqlite.prepare("SELECT * FROM secrets").all());
    expect(dump).not.toContain("rt-1");
    expect(dump).not.toContain("secret-ok");
  });

  it("Google cancel comes back to settings with the reason", async () => {
    const { app } = await makeLoggedInApp({ fetchImpl: fakeGoogle() });
    const r = await app.inject({ method: "GET", url: "/api/gsc/oauth/callback?error=access_denied", headers: { host: "localhost:80" } });
    expect(r.headers.location).toBe("/settings?gsc=access_denied");
  });
});
