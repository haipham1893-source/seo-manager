import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { backupDb, pruneBackups } from "../src/db/backup.js";
import { makeLoggedInApp, tmpDir } from "./helpers.js";

describe("backup (W8)", () => {
  it("writes a readable copy and keeps the newest N", async () => {
    const { app, cookie, opened } = await makeLoggedInApp();
    await app.inject({ method: "POST", url: "/api/websites", headers: { cookie }, payload: { name: "A", url: "https://a.vn" } });
    const dir = tmpDir();
    for (let d = 1; d <= 16; d++) backupDb(opened.sqlite, dir, new Date(Date.UTC(2026, 11, d)));
    expect(pruneBackups(dir, 14)).toEqual(["app-2026-12-01.db", "app-2026-12-02.db"]);
    expect(fs.readdirSync(dir)).toHaveLength(14);
    const Database = (await import("better-sqlite3")).default;
    const copy = new Database(path.join(dir, "app-2026-12-16.db"), { readonly: true });
    expect((copy.prepare("SELECT count(*) n FROM websites").get() as { n: number }).n).toBe(1);
    copy.close();
  });
});
