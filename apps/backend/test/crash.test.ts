import { spawn } from "node:child_process";
import path from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { tmpDir } from "./helpers.js";

/**
 * Acceptance criterion of phase 1: killing the process at a random moment never corrupts the DB,
 * and data and outbox always agree (no change without its event, no event without its change).
 */
async function runAndKill(file: string, ms: number): Promise<void> {
  const child = spawn(process.execPath, ["--import", "tsx", "test/fixtures/writer.ts", file], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise<void>((resolve, reject) => {
    child.stdout.once("data", () => resolve());
    child.once("error", reject);
  });
  await new Promise((r) => setTimeout(r, ms));
  child.kill("SIGKILL");
  await new Promise((r) => child.once("exit", r));
}

function check(file: string) {
  const db = new Database(file);
  try {
    expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
    const sites = db.prepare("SELECT count(*) n FROM websites").get() as { n: number };
    const inserts = db.prepare("SELECT count(*) n FROM sync_outbox WHERE op='insert'").get() as { n: number };
    const tombs = db.prepare("SELECT count(*) n FROM websites WHERE deleted_at IS NOT NULL").get() as { n: number };
    const deletes = db.prepare("SELECT count(*) n FROM sync_outbox WHERE op='delete'").get() as { n: number };
    const versions = db.prepare("SELECT coalesce(sum(version),0) v FROM websites").get() as { v: number };
    const events = db.prepare("SELECT count(*) n, max(seq) m FROM sync_outbox").get() as { n: number; m: number };
    expect(inserts.n).toBe(sites.n);
    expect(deletes.n).toBe(tombs.n);
    expect(events.n).toBe(versions.v); // every version bump has exactly one event
    expect(events.m).toBe(events.n); // seq has no gaps
    return events.n;
  } finally {
    db.close();
  }
}

describe("crash safety", () => {
  it("survives repeated SIGKILL during writes", { timeout: 60_000 }, async () => {
    const file = path.join(tmpDir(), "app.db");
    let last = 0;
    for (const ms of [150, 400, 90, 700, 250]) {
      await runAndKill(file, ms);
      const n = check(file);
      // A very early kill may land before the writer's first commit on a slow machine; never lose data though.
      expect(n).toBeGreaterThanOrEqual(last);
      last = n;
    }
    expect(last).toBeGreaterThan(0);
  });
});
