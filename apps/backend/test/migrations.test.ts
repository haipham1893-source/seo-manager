import path from "node:path";
import { describe, expect, it } from "vitest";
import { migrate, openDatabase } from "../src/db/client.js";
import { MIGRATIONS } from "../src/db/migrations.js";
import { ensureDevice } from "../src/sync/device.js";
import { tmpDir } from "./helpers.js";

describe("migrations and device identity", () => {
  it("apply once, and re-opening applies nothing", () => {
    const file = path.join(tmpDir(), "app.db");
    const a = openDatabase(file);
    expect(a.sqlite.pragma("journal_mode", { simple: true })).toBe("wal");
    a.close();
    const b = openDatabase(file);
    expect(migrate(b.sqlite)).toEqual([]);
    expect(b.sqlite.prepare("SELECT count(*) n FROM schema_migrations").get()).toEqual({ n: MIGRATIONS.length });
    b.close();
  });

  it("device id is created once and kept across restarts", () => {
    const file = path.join(tmpDir(), "app.db");
    const a = openDatabase(file);
    const d1 = ensureDevice(a.db, "PC-1");
    a.close();
    const b = openDatabase(file);
    const d2 = ensureDevice(b.db, "PC-1-renamed");
    expect(d2.deviceId).toBe(d1.deviceId);
    expect(d2.deviceName).toBe("PC-1-renamed");
    b.close();
  });
});
