import { newId, Hlc } from "@seo/core";
import { count, desc, isNull } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { getMeta, setMeta } from "../db/meta.js";
import { SCHEMA_VERSION } from "../db/migrations.js";
import { syncFieldClock, syncOutbox } from "../db/schema.js";

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type Op = "insert" | "update" | "delete";

export interface ChangeEvent {
  entity: string;
  entityId: string;
  op: Op;
  /** Changed fields only (for insert: all fields). */
  fields: Record<string, unknown>;
}

/**
 * The single write path for synced data. A repository calls `write` and does its own row change
 * inside the callback; the outbox event, the field clocks and the persisted HLC are written in the
 * SAME transaction. Either everything commits or nothing does.
 */
export class SyncWriter {
  readonly hlc: Hlc;

  constructor(
    private readonly db: Db,
    readonly deviceId: string,
    now: () => number = Date.now,
  ) {
    this.hlc = new Hlc({ deviceId, now, last: getMeta(db, "last_hlc") });
  }

  write<T>(fn: (tx: Tx, hlc: string) => { result: T; events: ChangeEvent[] }): T {
    return this.db.transaction((tx) => {
      const hlc = this.hlc.tick();
      const { result, events } = fn(tx, hlc);
      const createdAt = new Date().toISOString();
      for (const e of events) {
        tx.insert(syncOutbox)
          .values({
            eventId: newId(),
            deviceId: this.deviceId,
            hlc,
            entity: e.entity,
            entityId: e.entityId,
            op: e.op,
            fields: JSON.stringify(e.fields),
            schemaVersion: SCHEMA_VERSION,
            createdAt,
          })
          .run();
        const names = e.op === "delete" ? ["deleted_at"] : Object.keys(e.fields);
        for (const field of names) {
          tx.insert(syncFieldClock)
            .values({ entity: e.entity, entityId: e.entityId, field, hlc })
            .onConflictDoUpdate({ target: [syncFieldClock.entity, syncFieldClock.entityId, syncFieldClock.field], set: { hlc } })
            .run();
        }
      }
      setMeta(tx, "last_hlc", hlc);
      return result;
    });
  }
}

export function outboxStats(db: Db): { total: number; unsent: number; lastSeq: number | null; lastHlc: string | null } {
  const total = db.select({ n: count() }).from(syncOutbox).get()?.n ?? 0;
  const unsent = db.select({ n: count() }).from(syncOutbox).where(isNull(syncOutbox.sentAt)).get()?.n ?? 0;
  const last = db.select().from(syncOutbox).orderBy(desc(syncOutbox.seq)).limit(1).get();
  return { total, unsent, lastSeq: last?.seq ?? null, lastHlc: last?.hlc ?? null };
}
