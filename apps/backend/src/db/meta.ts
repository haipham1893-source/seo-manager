import { eq } from "drizzle-orm";
import type { Db } from "./client.js";
import { localMeta } from "./schema.js";

type Tx = Pick<Db, "select" | "insert" | "update">;

export function getMeta(db: Tx, key: string): string | null {
  const row = db.select().from(localMeta).where(eq(localMeta.key, key)).get();
  return row?.value ?? null;
}

export function setMeta(db: Tx, key: string, value: string): void {
  db.insert(localMeta).values({ key, value }).onConflictDoUpdate({ target: localMeta.key, set: { value } }).run();
}
