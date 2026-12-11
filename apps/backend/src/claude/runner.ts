import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type ClaudeErrorCode = "not_configured" | "auth" | "limit" | "timeout" | "failed" | "bad_output" | "missing_cli";

export class ClaudeError extends Error {
  constructor(public readonly code: ClaudeErrorCode, message: string) {
    super(message);
  }
}

/** Runs one prompt and returns Claude's text answer. Gets the token as a plain argument: never the Vault (D13). */
export interface ClaudeRunner {
  run(input: { prompt: string; system: string; token: string; timeoutMs?: number }): Promise<string>;
}

/**
 * Claude Code CLI in print mode, logged in with the boss's Max plan token (`claude setup-token`).
 * Child process: empty temp dir as cwd and HOME, minimal env, no tools, no session saved.
 */
export class CliClaudeRunner implements ClaudeRunner {
  constructor(private readonly bin = "claude", private readonly model = "") {}

  run(input: { prompt: string; system: string; token: string; timeoutMs?: number }): Promise<string> {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "claude-run-"));
    const args = ["-p", "--output-format", "json", "--tools", "", "--no-session-persistence", "--strict-mcp-config", "--system-prompt", input.system];
    if (this.model) args.push("--model", this.model);
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      HOME: dir,
      LANG: "C.UTF-8",
      CLAUDE_CODE_OAUTH_TOKEN: input.token,
      DISABLE_AUTOUPDATER: "1",
      DISABLE_TELEMETRY: "1",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    };
    return new Promise<string>((resolve, reject) => {
      let out = "";
      let err = "";
      let done = false;
      const finish = (e: Error | null, v?: string) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        fs.rmSync(dir, { recursive: true, force: true });
        if (e) reject(e);
        else resolve(v!);
      };
      const child = spawn(this.bin, args, { cwd: dir, env, stdio: ["pipe", "pipe", "pipe"] });
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        finish(new ClaudeError("timeout", "Claude did not answer in time"));
      }, input.timeoutMs ?? 300_000);
      child.stdout.on("data", (d: Buffer) => (out += d.toString("utf8")));
      child.stderr.on("data", (d: Buffer) => (err += d.toString("utf8")));
      child.on("error", (e: NodeJS.ErrnoException) =>
        finish(new ClaudeError(e.code === "ENOENT" ? "missing_cli" : "failed", e.message)));
      child.on("close", (code) => {
        try {
          finish(null, parseCliOutput(out, err, code));
        } catch (e) {
          finish(e as Error);
        }
      });
      child.stdin.end(input.prompt);
    });
  }
}

/** `--output-format json` prints one object: { type:"result", is_error, result, ... }. */
export function parseCliOutput(stdout: string, stderr: string, exitCode: number | null): string {
  let j: { is_error?: boolean; result?: string; subtype?: string } | null = null;
  try {
    j = JSON.parse(stdout.trim().split("\n").pop() ?? "");
  } catch {
    j = null;
  }
  const text = `${j?.result ?? ""} ${stderr}`.toLowerCase();
  if (!j || j.is_error || exitCode !== 0) {
    if (/401|invalid.*(token|api key)|oauth|log ?in|authenticat/.test(text)) throw new ClaudeError("auth", "Claude token rejected");
    if (/limit|usage|quota|429|overloaded/.test(text)) throw new ClaudeError("limit", "Claude plan limit reached");
    throw new ClaudeError("failed", (j?.result ?? stderr).slice(0, 300) || `claude exited with ${exitCode}`);
  }
  return j.result ?? "";
}
