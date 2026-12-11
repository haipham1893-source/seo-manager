import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { tmpDir } from "./helpers.js";

describe("server process", () => {
  it("prints a ready line and the setup code, keeps the master key in a 600 file, exits on stdin close", { timeout: 30_000 }, async () => {
    const dir = tmpDir();
    let stderr = "";
    const child = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
      env: { ...process.env, SEO_DATA_DIR: dir, SEO_EXIT_ON_STDIN_CLOSE: "1", SEO_FAST_KDF: "1", SEO_BACKUP_EVERY_HOURS: "0", SEO_APP_VERSION: "1.2.3" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    const line = await new Promise<string>((resolve) => child.stdout.once("data", (d: Buffer) => resolve(d.toString())));
    const ready = JSON.parse(line) as { event: string; port: number };
    expect(ready.event).toBe("ready");
    const res = await fetch(`http://127.0.0.1:${ready.port}/api/health`);
    expect(await res.json()).toMatchObject({ ok: true, version: "1.2.3" });
    expect((await fetch(`http://127.0.0.1:${ready.port}/api/websites`)).status).toBe(401);
    await new Promise((r) => setTimeout(r, 200));
    expect(stderr).toMatch(/SETUP CODE: [A-Za-z0-9_-]{12}/);
    const keyFile = path.join(dir, "secrets.json");
    expect(fs.existsSync(keyFile)).toBe(true);
    if (process.platform !== "win32") expect(fs.statSync(keyFile).mode & 0o777).toBe(0o600);
    const exit = new Promise<number | null>((r) => child.once("exit", (code) => r(code)));
    child.stdin.end();
    expect(await exit).toBe(0);
    // Same code after a restart (a redeploy must not invalidate the code sếp was given).
    const first = /SETUP CODE: (\S+)/.exec(stderr)![1];
    let stderr2 = "";
    const again = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
      env: { ...process.env, SEO_DATA_DIR: dir, SEO_EXIT_ON_STDIN_CLOSE: "1", SEO_FAST_KDF: "1", SEO_BACKUP_EVERY_HOURS: "0" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    again.stderr.on("data", (d: Buffer) => (stderr2 += d.toString()));
    await new Promise<void>((resolve) => again.stdout.once("data", () => resolve()));
    await new Promise((r) => setTimeout(r, 200));
    expect(/SETUP CODE: (\S+)/.exec(stderr2)?.[1]).toBe(first);
    const exit2 = new Promise<number | null>((r) => again.once("exit", (code) => r(code)));
    again.stdin.end();
    expect(await exit2).toBe(0);
  });
});
