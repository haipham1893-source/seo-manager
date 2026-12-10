// End-to-end check of the STAGED sidecar exactly as the installer ships it:
// bundled node + server.cjs + native modules, real secret store (Windows Credential Manager on CI).
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const res = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src-tauri/resources");
const node = path.join(res, "node", process.platform === "win32" ? "node.exe" : "node");
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "seo-smoke-"));
const token = "smoke-token-123456";
const store = process.env.SMOKE_SECRET_STORE ?? "keyring";

const child = spawn(node, [path.join(res, "backend", "server.cjs")], {
  env: { ...process.env, SEO_DATA_DIR: dataDir, SEO_APP_TOKEN: token, SEO_EXIT_ON_STDIN_CLOSE: "1", SEO_SECRET_STORE: store, SEO_FAST_KDF: "1" },
  stdio: ["pipe", "pipe", "inherit"],
});
const fail = (m) => { console.error("SMOKE FAIL:", m); child.kill(); process.exit(1); };
setTimeout(() => fail("timeout"), 30_000).unref();

const line = await new Promise((r) => child.stdout.once("data", (d) => r(d.toString())));
const ready = JSON.parse(line);
if (ready.event !== "ready") fail(line);
const base = `http://127.0.0.1:${ready.port}`;
const call = async (p, init = {}) => {
  const r = await fetch(base + p, { ...init, headers: { "content-type": "application/json", "x-app-token": token } });
  return { status: r.status, body: r.status === 204 ? null : await r.json() };
};
if ((await fetch(base + "/health")).status !== 401) fail("token not enforced");
const h = await call("/health");
if (!h.body.ok) fail("health");
const site = await call("/websites", { method: "POST", body: JSON.stringify({ name: "Smoke", url: "https://smoke.example.com" }) });
if (site.status !== 201) fail("create website");
const pass = await call("/security/sync-passphrase", { method: "POST", body: JSON.stringify({ passphrase: "smoke test passphrase" }) });
if (!/^([0-9A-F]{8}-){7}[0-9A-F]{8}$/.test(pass.body.recoveryCode)) fail("passphrase");
const st = await call("/security/status");
if (!st.body.syncKeySet) fail("sync key not stored in " + store);
const stats = await call("/sync/outbox/stats");
if (stats.body.total !== 1) fail("outbox");
const exited = new Promise((r) => child.once("exit", r));
child.stdin.end();
const code = await exited;
if (code !== 0) fail("exit code " + code);
console.log(`SMOKE OK: node ${process.version}, store=${store}, device ${ready.deviceId}`);
