import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import pino from "pino";
import { cryptoReady } from "@seo/core";
import { buildApp } from "../src/app.js";
import { openDatabase } from "../src/db/client.js";
import { MemorySecretStore } from "../src/security/secret-store.js";
import { Vault } from "../src/security/vault.js";
import { ensureDevice } from "../src/sync/device.js";

export function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "seo-test-"));
}

export const TEST_CONFIG = {
  appVersion: "9.9.9-test",
  publicDir: "",
  cookieSecure: true,
  sessionDays: 30,
  loginMaxFails: 5,
  loginWindowMinutes: 15,
  fastKdf: true,
  fbGraphVersion: "v25.0",
  driveFolderName: "SEO Manager Anh",
};

export async function makeApp(opts: { dir?: string; now?: () => number; publicDir?: string; fetchImpl?: typeof fetch; ssl?: (h: string) => Promise<number | null>; claude?: import("../src/claude/runner.js").ClaudeRunner } = {}) {
  await cryptoReady();
  const dir = opts.dir ?? tmpDir();
  const opened = openDatabase(path.join(dir, "app.db"));
  const device = ensureDevice(opened.db, "test-machine");
  const store = new MemorySecretStore();
  const vault = new Vault(opened.db, store, true);
  await vault.init();
  const { app, auth, wp, writer, agents } = buildApp({
    config: { ...TEST_CONFIG, publicDir: opts.publicDir ?? "", thumbDir: path.join(dir, "thumbs") },
    opened,
    device,
    vault,
    logger: pino({ level: "silent" }),
    now: opts.now,
    fetchImpl: opts.fetchImpl,
    ssl: opts.ssl,
    claude: opts.claude,
  });
  return { app, auth, wp, writer, agents, opened, device, vault, store, dir };
}

export const ADMIN = { username: "sep", password: "mat-khau-dai-du-10" };

/** App with the admin account created; `cookie` is a logged-in session header. */
export async function makeLoggedInApp(opts: Parameters<typeof makeApp>[0] = {}) {
  const ctx = await makeApp(opts);
  const r = await ctx.app.inject({ method: "POST", url: "/api/auth/setup", payload: { ...ADMIN, code: ctx.auth.setupCode } });
  if (r.statusCode !== 200) throw new Error(`setup failed: ${r.body}`);
  const cookie = sessionCookie(r.headers["set-cookie"]);
  return { ...ctx, cookie };
}

export function sessionCookie(setCookie: string | string[] | undefined): string {
  const first = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  if (!first) throw new Error("no set-cookie");
  return first.split(";")[0]!;
}
