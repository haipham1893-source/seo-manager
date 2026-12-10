// Usage: node scripts/set-version.mjs 0.1.1
// Single source of the app version is tauri.conf.json; this keeps Cargo.toml and package.json in step.
// The backend receives the version from the shell at runtime (SEO_APP_VERSION).
import fs from "node:fs";

const v = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(v ?? "")) {
  console.error("usage: node scripts/set-version.mjs X.Y.Z");
  process.exit(1);
}
const conf = "apps/desktop/src-tauri/tauri.conf.json";
const c = JSON.parse(fs.readFileSync(conf, "utf8"));
c.version = v;
fs.writeFileSync(conf, JSON.stringify(c, null, 2) + "\n");

const cargo = "apps/desktop/src-tauri/Cargo.toml";
fs.writeFileSync(cargo, fs.readFileSync(cargo, "utf8").replace(/^version = ".*"$/m, `version = "${v}"`));
const lock = "apps/desktop/src-tauri/Cargo.lock";
if (fs.existsSync(lock)) {
  fs.writeFileSync(lock, fs.readFileSync(lock, "utf8").replace(/(name = "seo-manager"\nversion = )".*"/, `$1"${v}"`));
}
for (const p of ["apps/desktop/package.json", "apps/backend/package.json", "packages/core/package.json", "package.json"]) {
  const j = JSON.parse(fs.readFileSync(p, "utf8"));
  if (j.version) {
    j.version = v;
    fs.writeFileSync(p, JSON.stringify(j, null, 2) + "\n");
  }
}
console.log(`version set to ${v}. Next: add docs/release-notes/v${v}.md, commit, then: git tag v${v} && git push origin main v${v}`);
