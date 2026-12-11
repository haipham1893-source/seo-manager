import { describe, expect, it } from "vitest";
import { ClaudeError, parseCliOutput, type ClaudeRunner } from "../src/claude/runner.js";
import { parseDraft, sanitizeHtml, slugify } from "../src/writer/prompt.js";
import { makeLoggedInApp } from "./helpers.js";

const TOKEN = "sk-ant-oat01-FAKE-TOKEN-1234567890abcdef";
const PASSWORD = "abcd EFGH ijkl MNOP qrst UVWX";

const ARTICLE = {
  title: "Mua nhà Quận 7: kinh nghiệm chọn nhà đẹp, giá tốt 2026",
  slug: "mua-nhà-quận-7",
  metaDescription: "Kinh nghiệm mua nhà Quận 7 năm 2026: chọn khu vực, kiểm tra pháp lý, so sánh giá và mẹo đàm phán để mua được nhà đẹp với giá tốt nhất.",
  html: `<h1>Tiêu đề</h1><script>alert(1)</script><h2>Khu vực</h2><p onclick="x()">${"nội dung ".repeat(500)}</p><h2>Pháp lý</h2><p>${"chữ ".repeat(300)}</p><a href="https://nhadat.vn/a">bài cũ</a>`,
};

function fakeClaude(answer: () => string) {
  const calls: { prompt: string; token: string }[] = [];
  const runner: ClaudeRunner = {
    async run(i) {
      calls.push({ prompt: i.prompt, token: i.token });
      if (i.token !== TOKEN) throw new ClaudeError("auth", "bad token");
      if (i.prompt.includes("OK")) return "OK";
      return answer();
    },
  };
  return { runner, calls };
}

function fakeWp() {
  const created: Record<string, unknown>[] = [];
  const okAuth = "Basic " + Buffer.from(`admin:${PASSWORD.replace(/\s+/g, "")}`).toString("base64");
  const f = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const auth = (init?.headers as Record<string, string> | undefined)?.authorization;
    if (url === "https://nhadat.vn/wp-json/") return Response.json({ name: "Nhà Đất", namespaces: ["wp/v2"] });
    if (auth !== okAuth) return Response.json({}, { status: 401 });
    if (url.includes("/users/me")) return Response.json({ name: "Admin", capabilities: { edit_posts: true } });
    if (url.endsWith("/wp-json/wp/v2/posts") && init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      if (body.meta) return Response.json({ code: "rest_invalid_param" }, { status: 400 });
      created.push(body);
      return Response.json({ id: 77, link: "https://nhadat.vn/?p=77", status: body.status }, { status: 201 });
    }
    return Response.json([], { headers: { "x-wp-totalpages": "1" } });
  }) as unknown as typeof fetch;
  return { f, created };
}

async function setup(answer: () => string = () => JSON.stringify(ARTICLE)) {
  const claude = fakeClaude(answer);
  const wp = fakeWp();
  const ctx = await makeLoggedInApp({ fetchImpl: wp.f, claude: claude.runner });
  const h = { cookie: ctx.cookie };
  const site = (await ctx.app.inject({ method: "POST", url: "/api/websites", headers: h, payload: { name: "Nhà đất", url: "https://nhadat.vn" } })).json() as { id: string };
  return { ...ctx, h, id: site.id, claude, wpFake: wp };
}

describe("Claude writer (T13)", () => {
  it("stores the Claude token encrypted after a test call, never returns it", async () => {
    const { app, h, opened } = await setup();
    expect((await app.inject({ method: "GET", url: "/api/claude/status", headers: h })).json()).toEqual({ configured: false });
    const bad = await app.inject({ method: "PUT", url: "/api/claude/token", headers: h, payload: { token: "sk-ant-oat01-WRONG-wrong-wrong-wrong" } });
    expect(bad.json().error).toBe("claude_auth");
    const ok = await app.inject({ method: "PUT", url: "/api/claude/token", headers: h, payload: { token: TOKEN } });
    expect(ok.json()).toEqual({ configured: true });
    expect(ok.body).not.toContain("FAKE-TOKEN");
    const dump = JSON.stringify(opened.sqlite.prepare("SELECT * FROM secrets").all());
    expect(dump).not.toContain("FAKE-TOKEN");
  });

  it("writing needs a token", async () => {
    const { app, h, id } = await setup();
    const r = await app.inject({ method: "POST", url: `/api/websites/${id}/articles`, headers: h, payload: { keyword: "mua nhà quận 7" } });
    expect(r.json().error).toBe("claude_not_configured");
  });

  it("writes an article in the background, cleans and scores it, then publishes a new WordPress post", async () => {
    const { app, h, id, writer, claude, wpFake } = await setup();
    await app.inject({ method: "PUT", url: "/api/claude/token", headers: h, payload: { token: TOKEN } });
    const r = await app.inject({ method: "POST", url: `/api/websites/${id}/articles`, headers: h, payload: { keyword: "mua nhà quận 7", notes: "giọng thân thiện" } });
    expect(r.statusCode).toBe(202);
    expect(r.json().status).toBe("writing");
    await writer.idle();
    const a = (await app.inject({ method: "GET", url: `/api/websites/${id}/articles/${r.json().id}`, headers: h })).json();
    expect(a.status).toBe("ready");
    expect(a.slug).toBe("mua-nha-quan-7");
    expect(a.html).not.toMatch(/<script|onclick|<h1/i);
    expect(a.score).toBeGreaterThan(0);
    expect(claude.calls.at(-1)!.prompt).toContain("mua nhà quận 7");
    expect(claude.calls.at(-1)!.prompt).toContain("giọng thân thiện");

    // Not connected to WordPress yet.
    const nc = await app.inject({ method: "POST", url: `/api/websites/${id}/articles/${a.id}/publish`, headers: h, payload: { status: "draft" } });
    expect(nc.json().error).toBe("wp_auth");
    await app.inject({ method: "POST", url: `/api/websites/${id}/wp/connect`, headers: h, payload: { username: "admin", appPassword: PASSWORD } });

    const ed = await app.inject({ method: "PATCH", url: `/api/websites/${id}/articles/${a.id}`, headers: h, payload: { title: "Tiêu đề mới cho bài mua nhà Quận 7 năm 2026" } });
    expect(ed.json().title).toBe("Tiêu đề mới cho bài mua nhà Quận 7 năm 2026");

    const p = await app.inject({ method: "POST", url: `/api/websites/${id}/articles/${a.id}/publish`, headers: h, payload: { status: "draft" } });
    expect(p.json()).toMatchObject({ status: "published", wpId: 77, wpStatus: "draft", wpLink: "https://nhadat.vn/?p=77" });
    expect(wpFake.created).toHaveLength(1);
    expect(wpFake.created[0]).toMatchObject({ title: "Tiêu đề mới cho bài mua nhà Quận 7 năm 2026", slug: "mua-nha-quan-7", status: "draft" });
    // Cannot publish twice.
    const again = await app.inject({ method: "POST", url: `/api/websites/${id}/articles/${a.id}/publish`, headers: h, payload: { status: "publish" } });
    expect(again.statusCode).toBe(409);
  });

  it("a bad Claude answer marks the article failed, rewrite tries again, delete is local", async () => {
    let n = 0;
    const { app, h, id, writer } = await setup(() => (n++ === 0 ? "xin lỗi, tôi không thể" : JSON.stringify(ARTICLE)));
    await app.inject({ method: "PUT", url: "/api/claude/token", headers: h, payload: { token: TOKEN } });
    const r = (await app.inject({ method: "POST", url: `/api/websites/${id}/articles`, headers: h, payload: { keyword: "nhà phố" } })).json();
    await writer.idle();
    let a = (await app.inject({ method: "GET", url: `/api/websites/${id}/articles/${r.id}`, headers: h })).json();
    expect(a.status).toBe("failed");
    expect(a.error).toContain("định dạng");
    await app.inject({ method: "POST", url: `/api/websites/${id}/articles/${r.id}/rewrite`, headers: h });
    await writer.idle();
    a = (await app.inject({ method: "GET", url: `/api/websites/${id}/articles/${r.id}`, headers: h })).json();
    expect(a.status).toBe("ready");
    expect((await app.inject({ method: "DELETE", url: `/api/websites/${id}/articles/${r.id}`, headers: h })).statusCode).toBe(204);
    expect((await app.inject({ method: "GET", url: `/api/websites/${id}/articles`, headers: h })).json()).toEqual([]);
  });

  it("parses CLI output and Claude answers", () => {
    expect(parseCliOutput(JSON.stringify({ type: "result", is_error: false, result: "hi" }), "", 0)).toBe("hi");
    expect(() => parseCliOutput(JSON.stringify({ is_error: true, result: "Invalid API key · Please run /login" }), "", 1)).toThrow(ClaudeError);
    try {
      parseCliOutput("", "OAuth token has expired", 1);
    } catch (e) {
      expect((e as ClaudeError).code).toBe("auth");
    }
    expect(parseDraft("```json\n" + JSON.stringify(ARTICLE) + "\n```").title).toBe(ARTICLE.title);
    expect(slugify("Đất nền Bình Dương 2026!")).toBe("dat-nen-binh-duong-2026");
    expect(sanitizeHtml('<p onload="x">a</p><iframe src="x"></iframe>')).toBe("<p>a</p>");
  });
});
