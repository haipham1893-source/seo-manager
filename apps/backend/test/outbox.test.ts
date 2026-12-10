import { compareHlc } from "@seo/core";
import { describe, expect, it } from "vitest";
import { syncFieldClock, syncOutbox } from "../src/db/schema.js";
import { WebsitesRepo } from "../src/repos/websites.js";
import { SyncWriter } from "../src/sync/outbox.js";
import { makeApp } from "./helpers.js";

async function setup() {
  const ctx = await makeApp();
  const writer = new SyncWriter(ctx.opened.db, ctx.device.deviceId);
  return { ...ctx, writer, repo: new WebsitesRepo(ctx.opened.db, writer) };
}

describe("outbox: every write produces exactly one event in the same transaction", () => {
  it("insert, update, delete each append one event with the changed fields only", async () => {
    const { repo, opened, device } = await setup();
    const w = repo.create({ name: "Site A", url: "https://a.example.com/path?x=1" });
    expect(w.url).toBe("https://a.example.com/path/");
    repo.update(w.id, { notes: "ghi chú", name: "Site A" }); // name unchanged
    repo.remove(w.id);
    const events = opened.db.select().from(syncOutbox).all();
    expect(events.map((e) => [e.seq, e.op])).toEqual([[1, "insert"], [2, "update"], [3, "delete"]]);
    expect(JSON.parse(events[1]!.fields)).toEqual({ notes: "ghi chú" });
    expect(events.every((e) => e.deviceId === device.deviceId && e.entityId === w.id)).toBe(true);
    for (let i = 1; i < events.length; i++) expect(compareHlc(events[i - 1]!.hlc, events[i]!.hlc)).toBe(-1);
    expect(repo.list()).toHaveLength(0); // tombstoned, hidden
  });

  it("an update that changes nothing writes no event", async () => {
    const { repo, opened } = await setup();
    const w = repo.create({ name: "X", url: "https://x.example.com" });
    repo.update(w.id, { name: "X" });
    expect(opened.db.select().from(syncOutbox).all()).toHaveLength(1);
  });

  it("a failed write leaves neither the row nor the event", async () => {
    const { repo, opened } = await setup();
    repo.create({ name: "A", url: "https://dup.example.com" });
    expect(() => repo.create({ name: "B", url: "https://dup.example.com/" })).toThrow(/already exists/);
    expect(repo.list()).toHaveLength(1);
    expect(opened.db.select().from(syncOutbox).all()).toHaveLength(1);
  });

  it("an exception thrown after the row is written rolls everything back", async () => {
    const { writer, opened } = await setup();
    expect(() =>
      writer.write((tx) => {
        tx.run(
          // raw insert to prove rollback of the row itself
          ({ sql: "INSERT INTO local_meta(key,value) VALUES ('probe','1')", params: [] } as never),
        );
        throw new Error("boom");
      }),
    ).toThrow();
    expect(opened.sqlite.prepare("SELECT count(*) n FROM local_meta WHERE key='probe'").get()).toEqual({ n: 0 });
    expect(opened.db.select().from(syncOutbox).all()).toHaveLength(0);
  });

  it("records a field clock per changed field", async () => {
    const { repo, opened } = await setup();
    const w = repo.create({ name: "A", url: "https://f.example.com" });
    repo.update(w.id, { priority: 1 });
    const clocks = opened.db.select().from(syncFieldClock).all();
    const prio = clocks.find((c) => c.field === "priority")!;
    const name = clocks.find((c) => c.field === "name")!;
    expect(compareHlc(name.hlc, prio.hlc)).toBe(-1);
  });

  it("the HLC survives a restart and keeps increasing", async () => {
    const ctx = await setup();
    ctx.repo.create({ name: "A", url: "https://r.example.com" });
    const before = ctx.opened.db.select().from(syncOutbox).all()[0]!.hlc;
    const writer2 = new SyncWriter(ctx.opened.db, ctx.device.deviceId, () => 0); // clock reset to 1970
    const repo2 = new WebsitesRepo(ctx.opened.db, writer2);
    repo2.create({ name: "B", url: "https://r2.example.com" });
    const after = ctx.opened.db.select().from(syncOutbox).all()[1]!.hlc;
    expect(compareHlc(before, after)).toBe(-1);
  });
});
