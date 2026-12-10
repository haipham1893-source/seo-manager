// Prepare the files the installer ships next to the app:
//   src-tauri/resources/node/node(.exe)   the Node runtime running this script (same ABI as the native modules)
//   src-tauri/resources/backend/server.cjs + node_modules with the native modules for this platform
// Run on the target OS (Windows for the real installer). CI does this on windows-latest.
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(here, "../../backend");
const res = path.resolve(here, "../src-tauri/resources");
const nodeOut = path.join(res, "node");
const backendOut = path.join(res, "backend");

fs.rmSync(res, { recursive: true, force: true });
fs.mkdirSync(nodeOut, { recursive: true });
fs.mkdirSync(backendOut, { recursive: true });

execSync("pnpm build", { cwd: backendDir, stdio: "inherit" });
fs.copyFileSync(path.join(backendDir, "dist/server.cjs"), path.join(backendOut, "server.cjs"));

const pkg = JSON.parse(fs.readFileSync(path.join(backendDir, "package.json"), "utf8"));
const natives = ["better-sqlite3", "@napi-rs/keyring"];
fs.writeFileSync(
  path.join(backendOut, "package.json"),
  JSON.stringify({ name: "seo-backend-runtime", private: true, dependencies: Object.fromEntries(natives.map((n) => [n, pkg.dependencies[n]])) }, null, 2),
);
execSync("npm install --omit=dev --no-audit --no-fund --ignore-scripts", { cwd: backendOut, stdio: "inherit" });

const nodeName = process.platform === "win32" ? "node.exe" : "node";
fs.copyFileSync(process.execPath, path.join(nodeOut, nodeName));
console.log(`staged sidecar with Node ${process.version} for ${process.platform}-${process.arch}`);
