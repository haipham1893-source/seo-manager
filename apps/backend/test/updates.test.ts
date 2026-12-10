import { describe, expect, it } from "vitest";
import { makeApp } from "./helpers.js";

const SUP = "supervisor-secret";

function fakeGithub(handler: (url: string, headers: Record<string, string>) => Response) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url, headers });
    return handler(url, headers);
  }) as unknown as typeof fetch;
  return { f, calls };
}

const release = {
  tag_name: "v0.1.1",
  assets: [
    { name: "SEO.Manager_0.1.1_x64-setup.exe", url: "https://gh.test/repos/acme/app/releases/assets/11" },
    { name: "latest.json", url: "https://gh.test/repos/acme/app/releases/assets/12" },
  ],
};

describe("updates (R13)", () => {
  it("stores the GitHub token in the vault and never returns it on public routes", async () => {
    const { app, opened } = await makeApp();
    expect((await app.inject({ method: "GET", url: "/updates/settings" })).json()).toEqual({ repo: "acme/app", tokenSet: false });
    const put = await app.inject({ method: "PUT", url: "/updates/token", payload: { token: "github_pat_ABCDEF123456" } });
    expect(put.json()).toEqual({ tokenSet: true });
    const s = await app.inject({ method: "GET", url: "/updates/settings" });
    expect(s.json()).toEqual({ repo: "acme/app", tokenSet: true });
    expect(s.body).not.toContain("github_pat");
    const raw = opened.sqlite.prepare("SELECT ciphertext FROM secrets").all() as { ciphertext: Buffer }[];
    expect(Buffer.concat(raw.map((r) => Buffer.from(r.ciphertext))).toString("latin1")).not.toContain("github_pat");
    // Empty token clears it.
    await app.inject({ method: "PUT", url: "/updates/token", payload: { token: "" } });
    expect((await app.inject({ method: "GET", url: "/updates/settings" })).json().tokenSet).toBe(false);
  });

  it("internal route needs the supervisor token", async () => {
    const { f } = fakeGithub(() => Response.json(release));
    const { app } = await makeApp({ supervisorToken: SUP, fetchImpl: f });
    expect((await app.inject({ method: "GET", url: "/internal/update-source" })).statusCode).toBe(403);
    expect((await app.inject({ method: "GET", url: "/internal/update-source", headers: { "x-supervisor-token": "nope" } })).statusCode).toBe(403);
    const { app: off } = await makeApp({ fetchImpl: f });
    expect((await off.inject({ method: "GET", url: "/internal/update-source", headers: { "x-supervisor-token": "" } })).statusCode).toBe(403);
  });

  it("finds latest.json of the newest release and sends the token to GitHub", async () => {
    const { f, calls } = fakeGithub(() => Response.json(release));
    const { app } = await makeApp({ supervisorToken: SUP, fetchImpl: f });
    await app.inject({ method: "PUT", url: "/updates/token", payload: { token: "tok123" } });
    const r = await app.inject({ method: "GET", url: "/internal/update-source", headers: { "x-supervisor-token": SUP } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({
      source: { tag: "v0.1.1", endpoint: "https://gh.test/repos/acme/app/releases/assets/12" },
      authorization: "Bearer tok123",
    });
    expect(calls[0]!.url).toBe("https://gh.test/repos/acme/app/releases/latest");
    expect(calls[0]!.headers.authorization).toBe("Bearer tok123");
  });

  it("public repo works without a token", async () => {
    const { f, calls } = fakeGithub(() => Response.json(release));
    const { app } = await makeApp({ supervisorToken: SUP, fetchImpl: f });
    const r = await app.inject({ method: "GET", url: "/internal/update-source", headers: { "x-supervisor-token": SUP } });
    expect(r.json().authorization).toBeNull();
    expect(r.json().source.tag).toBe("v0.1.1");
    expect(calls[0]!.headers.authorization).toBeUndefined();
  });

  it("maps GitHub failures to clear errors", async () => {
    const cases: [() => Response, string | null, number, unknown][] = [
      [() => new Response("", { status: 404 }), null, 502, { error: "github_auth" }], // private repo, no token
      [() => new Response("", { status: 401 }), "bad", 502, { error: "github_auth" }],
      [() => new Response("", { status: 404 }), "tok", 200, { source: null, authorization: null }], // no release yet
      [() => Response.json({ tag_name: "v1", assets: [] }), "tok", 200, { source: null, authorization: null }],
      [() => { throw new Error("ENOTFOUND"); }, "tok", 502, { error: "github_unreachable" }],
    ];
    for (const [h, token, code, body] of cases) {
      const { f } = fakeGithub(h);
      const { app } = await makeApp({ supervisorToken: SUP, fetchImpl: f });
      if (token) await app.inject({ method: "PUT", url: "/updates/token", payload: { token } });
      const r = await app.inject({ method: "GET", url: "/internal/update-source", headers: { "x-supervisor-token": SUP } });
      expect(r.statusCode).toBe(code);
      expect(r.json()).toEqual(body);
    }
  });
});
