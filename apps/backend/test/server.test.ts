import { spawn } from "node:child_process";
import { describe, expect, it } from "vitest";
import { tmpDir } from "./helpers.js";

/** The sidecar protocol the desktop shell relies on: ready line on stdout, clean exit when stdin closes. */
describe("sidecar process", () => {
  it("prints a ready line, serves with the token, and exits cleanly when stdin closes", { timeout: 30_000 }, async () => {
    const dir = tmpDir();
    const child = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
      env: { ...process.env, SEO_DATA_DIR: dir, SEO_APP_TOKEN: "tok-123456", SEO_SECRET_STORE: "memory", SEO_EXIT_ON_STDIN_CLOSE: "1" },
      stdio: ["pipe", "pipe", "inherit"],
    });
    const line = await new Promise<string>((resolve) => child.stdout.once("data", (d: Buffer) => resolve(d.toString())));
    const ready = JSON.parse(line) as { event: string; port: number; deviceId: string };
    expect(ready.event).toBe("ready");
    expect(ready.deviceId).toMatch(/^[0-9a-f-]{36}$/);
    const res = await fetch(`http://127.0.0.1:${ready.port}/health`, { headers: { "x-app-token": "tok-123456" } });
    expect(res.status).toBe(200);
    const exit = new Promise<number | null>((r) => child.once("exit", (code) => r(code)));
    child.stdin.end();
    expect(await exit).toBe(0);
  });
});
