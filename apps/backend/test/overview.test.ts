import { describe, expect, it } from "vitest";
import { makeLoggedInApp } from "./helpers.js";

describe("Overview report (W18)", () => {
  it("sums Search Console windows per site and lists keyword opportunities", async () => {
    const { app, cookie, opened } = await makeLoggedInApp({ now: () => Date.parse("2026-12-12T12:00:00Z") });
    const h = { cookie };
    const a = (await app.inject({ method: "POST", url: "/api/websites", headers: h, payload: { name: "A", url: "https://a.vn" } })).json();
    await app.inject({ method: "POST", url: "/api/websites", headers: h, payload: { name: "B", url: "https://b.vn" } });
    const ins = opened.sqlite.prepare("INSERT INTO gsc_daily (website_id, date, clicks, impressions, ctr, position) VALUES (?, ?, ?, ?, 0, ?)");
    for (let i = 0; i < 56; i++) {
      const d = new Date(Date.parse("2026-12-10T00:00:00Z") - i * 86_400_000).toISOString().slice(0, 10);
      ins.run(a.id, d, i < 28 ? 2 : 1, 100, i < 28 ? 8 : 12);
    }
    const q = opened.sqlite.prepare("INSERT INTO gsc_top_queries (website_id, query, clicks, impressions, ctr, position) VALUES (?, ?, ?, ?, 0, ?)");
    q.run(a.id, "mua nhà a", 3, 400, 7.2);
    q.run(a.id, "top 1 rồi", 50, 900, 1.5);
    q.run(a.id, "quá xa", 0, 300, 45);
    q.run(a.id, "đã viết", 1, 500, 9);
    opened.sqlite.prepare("INSERT INTO articles (id, website_id, keyword, status, created_at, updated_at, published_at) VALUES ('x', ?, 'đã viết', 'published', '2026-12-11', '2026-12-11', '2026-12-11T00:00:00Z')").run(a.id);
    await app.inject({ method: "POST", url: `/api/websites/${a.id}/keywords`, headers: h, payload: { keywords: ["mua nhà a"] } });

    const r = (await app.inject({ method: "GET", url: "/api/overview", headers: h })).json();
    const sa = r.sites.find((s: { name: string }) => s.name === "A");
    expect(sa).toMatchObject({ clicks28: 56, clicksPrev28: 28, impressions28: 2800, position28: 8, published30d: 1, keywords: 1, hasGsc: false });
    expect(r.totals).toMatchObject({ clicks28: 56, published30d: 1 });
    expect(r.opportunities.map((o: { query: string }) => o.query)).toEqual(["mua nhà a"]);
    expect(r.opportunities[0]).toMatchObject({ site: "A", tracked: true, position: 7.2 });
  });
});
