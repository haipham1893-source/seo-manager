import { newId } from "@seo/core";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { websites, type Website } from "../db/schema.js";
import type { SyncWriter } from "../sync/outbox.js";

export interface WebsiteInput {
  name: string;
  url: string;
  notes?: string;
  priority?: number;
}

export class NotFoundError extends Error {}
export class ConflictError extends Error {}

/** Synced fields of a website. Bookkeeping columns (hlc, version…) are not part of change events. */
const FIELDS = ["name", "url", "notes", "priority"] as const;
type Field = (typeof FIELDS)[number];

export function normalizeUrl(raw: string): string {
  const u = new URL(raw.trim());
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("URL must start with http:// or https://");
  u.hash = "";
  u.search = "";
  return u.toString().replace(/\/+$/, "") + "/";
}

export class WebsitesRepo {
  constructor(
    private readonly db: Db,
    private readonly writer: SyncWriter,
  ) {}

  list(): Website[] {
    return this.db.select().from(websites).where(isNull(websites.deletedAt)).orderBy(asc(websites.name)).all();
  }

  get(id: string): Website | undefined {
    return this.db.select().from(websites).where(and(eq(websites.id, id), isNull(websites.deletedAt))).get();
  }

  create(input: WebsiteInput): Website {
    const url = normalizeUrl(input.url);
    return this.writer.write((tx, hlc) => {
      const dup = tx.select().from(websites).where(and(eq(websites.url, url), isNull(websites.deletedAt))).get();
      if (dup) throw new ConflictError(`Website ${url} already exists`);
      const now = new Date().toISOString();
      const row: Website = {
        id: newId(),
        name: input.name.trim(),
        url,
        notes: input.notes ?? "",
        priority: input.priority ?? 2,
        createdAt: now,
        updatedAt: now,
        updatedByDevice: this.writer.deviceId,
        hlc,
        deletedAt: null,
        version: 1,
      };
      tx.insert(websites).values(row).run();
      const fields = Object.fromEntries(FIELDS.map((f) => [f, row[f]]));
      return { result: row, events: [{ entity: "websites", entityId: row.id, op: "insert", fields: { ...fields, created_at: now } }] };
    });
  }

  update(id: string, patch: Partial<WebsiteInput>): Website {
    return this.writer.write((tx, hlc) => {
      const cur = tx.select().from(websites).where(and(eq(websites.id, id), isNull(websites.deletedAt))).get();
      if (!cur) throw new NotFoundError(`Website ${id} not found`);
      const next: Partial<Record<Field, unknown>> = {};
      if (patch.name !== undefined) next.name = patch.name.trim();
      if (patch.url !== undefined) next.url = normalizeUrl(patch.url);
      if (patch.notes !== undefined) next.notes = patch.notes;
      if (patch.priority !== undefined) next.priority = patch.priority;
      const changed = Object.fromEntries(Object.entries(next).filter(([k, v]) => cur[k as Field] !== v));
      if (Object.keys(changed).length === 0) return { result: cur, events: [] };
      if (changed.url) {
        const dup = tx.select().from(websites).where(and(eq(websites.url, changed.url as string), isNull(websites.deletedAt))).get();
        if (dup && dup.id !== id) throw new ConflictError(`Website ${String(changed.url)} already exists`);
      }
      const now = new Date().toISOString();
      tx.update(websites)
        .set({ ...changed, updatedAt: now, updatedByDevice: this.writer.deviceId, hlc, version: cur.version + 1 })
        .where(eq(websites.id, id))
        .run();
      const row = tx.select().from(websites).where(eq(websites.id, id)).get()!;
      return { result: row, events: [{ entity: "websites", entityId: id, op: "update", fields: changed }] };
    });
  }

  /** Tombstone: the row stays (hidden) so a delete can be synced and undone. */
  remove(id: string): void {
    this.writer.write((tx, hlc) => {
      const cur = tx.select().from(websites).where(and(eq(websites.id, id), isNull(websites.deletedAt))).get();
      if (!cur) throw new NotFoundError(`Website ${id} not found`);
      const now = new Date().toISOString();
      tx.update(websites)
        .set({ deletedAt: now, updatedAt: now, updatedByDevice: this.writer.deviceId, hlc, version: cur.version + 1 })
        .where(eq(websites.id, id))
        .run();
      return { result: undefined, events: [{ entity: "websites", entityId: id, op: "delete", fields: { deleted_at: now } }] };
    });
  }
}
