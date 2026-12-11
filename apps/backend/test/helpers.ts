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

export async function makeApp(opts: { token?: string; dir?: string; supervisorToken?: string; fetchImpl?: typeof fetch } = {}) {
  await cryptoReady();
  const dir = opts.dir ?? tmpDir();
  const opened = openDatabase(path.join(dir, "app.db"));
  const device = ensureDevice(opened.db, "test-machine");
  const store = new MemorySecretStore();
  const vault = new Vault(opened.db, store, true);
  await vault.init();
  const app = buildApp({ config: { appToken: opts.token ?? "", supervisorToken: opts.supervisorToken ?? "", updateRepo: "acme/app", githubApiBase: "https://gh.test", allowedOrigins: ["http://tauri.localhost"] }, fetchImpl: opts.fetchImpl, opened, device, vault, logger: pino({ level: "silent" }) });
  return { app, opened, device, vault, store, dir };
}
