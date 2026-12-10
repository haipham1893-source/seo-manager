import {
  cryptoReady, defaultKdfParams, deriveSyncKey, fromBase64, newId, openString, randomKey, randomSalt, sealString,
  testKdfParams, toBase64, toRecoveryCode,
} from "@seo/core";
import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { getMeta, setMeta } from "../db/meta.js";
import { secrets } from "../db/schema.js";
import type { SecretStore } from "./secret-store.js";

const LOCAL_KEY = "local-master-key";
const SYNC_KEY = "sync-key";

/**
 * Two keys:
 * - local master key: random, per machine, kept in the SecretStore. Encrypts secrets at rest in app.db.
 * - sync key: from the passphrase sếp types on both machines (Argon2id). Encrypts secrets and change
 *   packages that travel between machines (phase 3). Same passphrase + same salt = same key on A and B.
 * Plain secrets never touch the database or the logs, and AI code never gets this object.
 */
export class Vault {
  private localKey: Uint8Array | null = null;

  constructor(
    private readonly db: Db,
    private readonly store: SecretStore,
    private readonly fastKdf = false,
  ) {}

  async init(): Promise<void> {
    await cryptoReady();
    const existing = await this.store.get(LOCAL_KEY);
    if (existing) {
      this.localKey = fromBase64(existing);
    } else {
      this.localKey = randomKey();
      await this.store.set(LOCAL_KEY, toBase64(this.localKey));
    }
  }

  private key(): Uint8Array {
    if (!this.localKey) throw new Error("Vault not initialised");
    return this.localKey;
  }

  /** Store a secret for a record, e.g. ("websites", siteId, "wp_app_password"). */
  putSecret(ownerEntity: string, ownerId: string, name: string, plaintext: string): void {
    const aad = `${ownerEntity}/${ownerId}/${name}`;
    const ciphertext = sealString(this.key(), plaintext, aad);
    const now = new Date().toISOString();
    this.db
      .insert(secrets)
      .values({ id: newId(), ownerEntity, ownerId, name, ciphertext, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({ target: [secrets.ownerEntity, secrets.ownerId, secrets.name], set: { ciphertext, updatedAt: now } })
      .run();
  }

  getSecret(ownerEntity: string, ownerId: string, name: string): string | null {
    const row = this.db
      .select()
      .from(secrets)
      .where(and(eq(secrets.ownerEntity, ownerEntity), eq(secrets.ownerId, ownerId), eq(secrets.name, name)))
      .get();
    if (!row) return null;
    return openString(this.key(), row.ciphertext, `${ownerEntity}/${ownerId}/${name}`);
  }

  /**
   * Set the sync passphrase. The first machine creates the salt; the second machine receives it with the
   * pairing link (phase 3) and passes it here. Returns the recovery code, shown once.
   */
  async setSyncPassphrase(passphrase: string, saltB64?: string): Promise<{ recoveryCode: string; saltB64: string }> {
    await cryptoReady();
    const salt = saltB64 ? fromBase64(saltB64) : (getMeta(this.db, "sync_salt") ? fromBase64(getMeta(this.db, "sync_salt")!) : randomSalt());
    const key = deriveSyncKey(passphrase, salt, this.fastKdf ? testKdfParams() : defaultKdfParams());
    await this.store.set(SYNC_KEY, toBase64(key));
    setMeta(this.db, "sync_salt", toBase64(salt));
    return { recoveryCode: toRecoveryCode(key), saltB64: toBase64(salt) };
  }

  async hasSyncKey(): Promise<boolean> {
    return (await this.store.get(SYNC_KEY)) !== null;
  }
}
