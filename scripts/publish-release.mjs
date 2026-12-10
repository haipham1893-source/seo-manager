// CI only (push to main): publish the signed NSIS installer + latest.json to GitHub Releases.
// The app's updater reads latest.json of the newest release (see apps/desktop/src-tauri/src/updater.rs).
// Release is created as a draft and published only after every asset is uploaded, so a half-done
// release is never seen as "latest".
import fs from "node:fs";
import path from "node:path";

// One release per version: bump tauri.conf.json (scripts/set-version.mjs) and push to main; the tag
// vX.Y.Z is created here through the API. Pushes that keep the version publish nothing.
const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo, GITHUB_SHA: sha } = process.env;
if (!token || !repo || !sha) throw new Error("needs GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_SHA");
const conf = JSON.parse(fs.readFileSync("apps/desktop/src-tauri/tauri.conf.json", "utf8"));
const version = conf.version;
const tag = `v${version}`;

const dir = "apps/desktop/src-tauri/target/release/bundle/nsis";
const exe = fs.readdirSync(dir).find((f) => f.endsWith("-setup.exe") && f.includes(version));
if (!exe || !fs.existsSync(path.join(dir, `${exe}.sig`))) throw new Error(`installer or .sig for ${version} not found in ${dir}`);
const signature = fs.readFileSync(path.join(dir, `${exe}.sig`), "utf8").trim();
const notesFile = `docs/release-notes/${tag}.md`;
const notes = fs.existsSync(notesFile) ? fs.readFileSync(notesFile, "utf8").trim() : "";

const H = { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" };
async function gh(url, init = {}) {
  const res = await fetch(url, { ...init, headers: { ...H, ...(init.headers ?? {}) } });
  if (!res.ok) throw new Error(`${init.method ?? "GET"} ${url} → ${res.status} ${await res.text()}`);
  return res.json();
}

const existing = await fetch(`https://api.github.com/repos/${repo}/releases/tags/${tag}`, { headers: H });
if (existing.ok) {
  console.log(`release ${tag} already exists, nothing to publish`);
  process.exit(0);
}
const rel = await gh(`https://api.github.com/repos/${repo}/releases`, {
  method: "POST",
  body: JSON.stringify({ tag_name: tag, target_commitish: sha, name: `SEO Manager ${version}`, body: notes, draft: true }),
});
async function upload(name, data, type) {
  return gh(`https://uploads.github.com/repos/${repo}/releases/${rel.id}/assets?name=${encodeURIComponent(name)}`, {
    method: "POST",
    headers: { "content-type": type },
    body: data,
  });
}
const exeName = `SEO-Manager_${version}_x64-setup.exe`;
const exeAsset = await upload(exeName, fs.readFileSync(path.join(dir, exe)), "application/octet-stream");
const manifest = {
  version,
  notes,
  pub_date: new Date().toISOString(),
  // url = asset API URL: works for private repos with a token and Accept: application/octet-stream.
  platforms: { "windows-x86_64": { signature, url: exeAsset.url } },
};
await upload("latest.json", JSON.stringify(manifest, null, 2), "application/json");
await gh(`https://api.github.com/repos/${repo}/releases/${rel.id}`, { method: "PATCH", body: JSON.stringify({ draft: false, make_latest: "true" }) });
console.log(`published ${tag}: ${exeName} + latest.json`);
