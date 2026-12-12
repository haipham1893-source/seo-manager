import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { makeLoggedInApp, tmpDir } from "./helpers.js";
import { JPEG_B64, PNG_B64 } from "./fixtures-images.js";

/** Runs the real agent.ps1 (Windows PowerShell 5.1) against a real server. CI job "agent-windows". */
describe.runIf(process.platform === "win32")("agent.ps1 on Windows (W23)", () => {
  it("sends thumbnails with Vietnamese names and pushes the original when asked", async () => {
    const ctx = await makeLoggedInApp();
    await ctx.app.listen({ host: "127.0.0.1", port: 0 });
    const port = (ctx.app.server.address() as { port: number }).port;
    const server = `http://127.0.0.1:${port}`;
    const cmd = (await ctx.app.inject({ method: "POST", url: "/api/agents/installer", headers: { cookie: ctx.cookie }, payload: { name: "CI" } })).body;
    const token = /-Token "([^"]+)"/.exec(cmd)![1]!;

    const folder = path.join(tmpDir(), "Ảnh dự án");
    fs.mkdirSync(path.join(folder, "Vinhomes Ocean Park"), { recursive: true });
    fs.writeFileSync(path.join(folder, "Vinhomes Ocean Park", "phối cảnh tổng thể.jpg"), Buffer.from(JPEG_B64, "base64"));
    fs.writeFileSync(path.join(folder, "căn hộ mẫu.png"), Buffer.from(PNG_B64, "base64"));
    fs.writeFileSync(path.join(folder, "ghi chu.txt"), "x");
    const agentDir = tmpDir();
    const script = path.resolve(__dirname, "../../web/public/agent.ps1");

    let out = "";
    const ps = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-Once", "-NoUpdate", "-Server", server, "-Token", token, "-Folder", folder, "-AgentDir", agentDir], {
      // Like a normal computer: the runner's PSModulePath points at PowerShell 7 modules.
      env: { ...process.env, PSModulePath: "" },
    });
    ps.stdout.on("data", (d) => (out += d));
    ps.stderr.on("data", (d) => (out += d));
    const exited = new Promise<number>((r) => ps.on("exit", (c) => r(c ?? -1)));

    const deadline = Date.now() + 90_000;
    let hits = ctx.agents.search("ocean park");
    while (!hits.length && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
      hits = ctx.agents.search("ocean park");
    }
    expect(hits, out).toHaveLength(1);
    expect(ctx.agents.search("can ho mau")).toHaveLength(1);
    expect(fs.readFileSync(ctx.agents.thumbPath(hits[0]!.id)).subarray(0, 2).toString("hex")).toBe("ffd8");
    const list = ctx.agents.list();
    expect(list[0]).toMatchObject({ images: 2, thumbs: 2, folder });

    const got = await ctx.agents.requestOriginal(hits[0]!.id);
    expect(got.mime).toBe("image/jpeg");
    expect(got.data.equals(Buffer.from(JPEG_B64, "base64"))).toBe(true);
    expect(await exited, out).toBe(0);
    await ctx.app.close();
  }, 150_000);
});
