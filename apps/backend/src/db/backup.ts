import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";

/** Consistent copy of the live DB (W8). Also copy secrets.json off the server: it holds the master key. */
export function backupDb(sqlite: Database.Database, dir: string, now = new Date()): string {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `app-${now.toISOString().slice(0, 10)}.db`);
  if (fs.existsSync(file)) fs.rmSync(file);
  sqlite.prepare("VACUUM INTO ?").run(file);
  return file;
}

export function pruneBackups(dir: string, keep: number): string[] {
  const files = fs.readdirSync(dir).filter((f) => /^app-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();
  const old = files.slice(0, Math.max(0, files.length - keep));
  for (const f of old) fs.rmSync(path.join(dir, f));
  return old;
}
