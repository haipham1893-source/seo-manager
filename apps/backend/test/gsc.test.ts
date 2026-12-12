import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { matchProperty } from "../src/gsc/google.js";
import { makeLoggedInApp } from "./helpers.js";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const KEY = JSON.stringify({
  type: "service_account",
  client_email: "seo@proj.iam.gserviceaccount.com",
  private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
});
const NOW = Date.parse("2026-12-11T12:00:00Z");

function fakeGoogle() {
  const queries: { property: string; body: { dimensions: string[]; startDate: string } }[] = [];
  const f = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "https://oauth2.googleapis.com/token") {
      const assertion = new URLSearchParams(String(init?.body)).get("assertion")!;
      expect(assertion.split(".")).toHaveLength(3);
      return Response.json({ access_token: "tok", expires_in: 3600 });
    }
    expect((init?.headers as Record<string, string>).authorization).toBe("Bearer tok");
    if (url.endsWith("/webmasters/v3/sites")) return Response.json({ siteEntry: [{ siteUrl: "sc-domain:nhadat.vn", permissionLevel: "siteRestrictedUser" }] });
    const m = /sites\/(.+)\/searchAnalytics\/query$/.exec(url);
    if (m) {
      const body = JSON.parse(String(init?.body)) as { dimensions: string[]; startDate: string };
      queries.push({ property: decodeURIComponent(m[1]!), body });
      const dims = body.dimensions.join(",");
      if (dims === "date") return Response.json({ rows: [{ keys: ["2026-12-09"], clicks: 10, impressions: 300, ctr: 0.033, position: 12.3 }, { keys: ["2026-12-10"], clicks: 12, impressions: 320, ctr: 0.037, position: 11.8 }] });
      if (dims === "query") return Response.json({ rows: [{ keys: ["nhà đất quận 7"], clicks: 20, impressions: 500, ctr: 0.04, position: 6.2 }] });
      if (dims === "date,query") {
        return Response.json({ rows: [
          { keys: ["2026-12-03", "nhà đất quận 7"], clicks: 1, impressions: 40, ctr: 0.02, position: 9.4 },
          { keys: ["2026-12-10", "nhà đất quận 7"], clicks: 3, impressions: 60, ctr: 0.05, position: 5.6 },
          { keys: ["2026-12-10", "khác"], clicks: 1, impressions: 5, ctr: 0.2, position: 30 },
        ] });
      }
    }
    return new Response("nope", { status: 404 });
  }) as unknown as typeof fetch;
  return { f, queries };
}

async function setup() {
  const g = fakeGoogle();
  const ctx = await makeLoggedInApp({ fetchImpl: g.f, now: () => NOW });
  const h = { cookie: ctx.cookie };
  const site = (await ctx.app.inject({ method: "POST", url: "/api/websites", headers: h, payload: { name: "Nhà đất", url: "https://www.nhadat.vn" } })).json() as { id: string };
  return { ...ctx, h, id: site.id, g };
}

describe("Search Console + keywords (T11, T12)", () => {
  it("matches properties: domain property first, then URL prefix", () => {
    expect(matchProperty("https://www.nhadat.vn/", ["https://www.nhadat.vn/", "sc-domain:nhadat.vn"])).toBe("sc-domain:nhadat.vn");
    expect(matchProperty("https://nhadat.vn/", ["https://www.nhadat.vn/"])).toBe("https://www.nhadat.vn/");
    expect(matchProperty("https://other.vn/", ["sc-domain:nhadat.vn"])).toBeNull();
  });

  it("rejects a file that is not a service account key", async () => {
    const { app, h } = await setup();
    const r = await app.inject({ method: "PUT", url: "/api/gsc/key", headers: h, payload: { json: JSON.stringify({ type: "authorized_user", foo: "x".repeat(60) }) } });
    expect(r.json().error).toBe("gsc_bad_key");
  });

  it("stores the key encrypted, syncs data and keyword positions", async () => {
    const { app, h, id, opened } = await setup();
    const st = await app.inject({ method: "PUT", url: "/api/gsc/key", headers: h, payload: { json: KEY } });
    expect(st.statusCode).toBe(200);
    expect(st.json()).toMatchObject({ configured: true, clientEmail: "seo@proj.iam.gserviceaccount.com", sites: [{ websiteId: id, property: "sc-domain:nhadat.vn" }] });
    expect(st.body).not.toContain("PRIVATE KEY");
    const dump = (opened.sqlite.prepare("SELECT ciphertext FROM secrets").all() as { ciphertext: string }[]).map((r) => r.ciphertext).join();
    expect(dump).not.toContain("PRIVATE KEY");

    expect((await app.inject({ method: "POST", url: `/api/websites/${id}/keywords`, headers: h, payload: { keywords: ["Nhà đất  Quận 7", "đất nền"] } })).json()).toEqual({ added: 2 });
    expect((await app.inject({ method: "POST", url: `/api/websites/${id}/keywords`, headers: h, payload: { keywords: ["nhà đất quận 7"] } })).statusCode).toBe(409);

    expect((await app.inject({ method: "POST", url: "/api/gsc/sync", headers: h })).json()).toEqual({ synced: 1, missing: [] });
    const data = (await app.inject({ method: "GET", url: `/api/websites/${id}/gsc`, headers: h })).json();
    expect(data).toMatchObject({ property: "sc-domain:nhadat.vn", last28: { clicks: 22, impressions: 620 } });
    expect(data.daily).toHaveLength(2);
    expect(data.topQueries[0]).toMatchObject({ query: "nhà đất quận 7", clicks: 20 });

    const kws = (await app.inject({ method: "GET", url: `/api/websites/${id}/keywords`, headers: h })).json() as { keyword: string; position: number | null; change7d: number | null; clicks28d: number }[];
    const q7 = kws.find((k) => k.keyword === "nhà đất quận 7")!;
    expect(q7).toMatchObject({ position: 5.6, change7d: 3.8, clicks28d: 4 });
    expect(kws.find((k) => k.keyword === "đất nền")!.position).toBeNull();
  });
});

describe("matchProperty variants", () => {
  it("site saved as http matches an https property, www or not, case-insensitive, sub-path last", () => {
    expect(matchProperty("http://duan-batdongsan.com/", ["https://duan-batdongsan.com/"])).toBe("https://duan-batdongsan.com/");
    expect(matchProperty("http://duan-batdongsan.com/", ["https://www.duan-batdongsan.com/"])).toBe("https://www.duan-batdongsan.com/");
    expect(matchProperty("https://www.x.vn/", ["sc-domain:x.vn", "https://www.x.vn/"])).toBe("sc-domain:x.vn");
    expect(matchProperty("https://x.vn/", ["https://X.vn/"])).toBe("https://X.vn/");
    expect(matchProperty("https://x.vn/", ["https://x.vn/blog/"])).toBe("https://x.vn/blog/");
    expect(matchProperty("https://x.vn/", ["https://y.vn/"])).toBeNull();
  });
});
