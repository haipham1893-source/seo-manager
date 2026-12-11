import sodium from "libsodium-wrappers-sumo";

/**
 * Crypto used by the sync layer and the local secret vault.
 * - Sync key: Argon2id(passphrase, salt). The same passphrase + salt gives the same key on both machines,
 *   which is why it is used instead of Windows DPAPI (DPAPI keys are bound to one machine).
 * - Sealing: XChaCha20-Poly1305 with a random 24-byte nonce. Any modified byte makes `open` throw.
 */

let ready: Promise<void> | null = null;
export function cryptoReady(): Promise<void> {
  ready ??= sodium.ready;
  return ready;
}

export const KEY_BYTES = 32;
export const SALT_BYTES = 16;

export interface KdfParams {
  opsLimit: number;
  memLimit: number;
}

/** Defaults: libsodium "moderate" (about 256 MiB, under a second on a desktop). */
export function defaultKdfParams(): KdfParams {
  return {
    opsLimit: sodium.crypto_pwhash_OPSLIMIT_MODERATE,
    memLimit: sodium.crypto_pwhash_MEMLIMIT_MODERATE,
  };
}

/** Cheap parameters for tests only. */
export function testKdfParams(): KdfParams {
  return { opsLimit: sodium.crypto_pwhash_OPSLIMIT_MIN, memLimit: sodium.crypto_pwhash_MEMLIMIT_MIN };
}

export function randomSalt(): Uint8Array {
  return sodium.randombytes_buf(SALT_BYTES);
}

export function randomKey(): Uint8Array {
  return sodium.randombytes_buf(KEY_BYTES);
}

export function deriveSyncKey(passphrase: string, salt: Uint8Array, params: KdfParams = defaultKdfParams()): Uint8Array {
  if (passphrase.length < 12) throw new Error("Passphrase must be at least 12 characters");
  if (salt.length !== SALT_BYTES) throw new Error(`Salt must be ${SALT_BYTES} bytes`);
  return sodium.crypto_pwhash(
    KEY_BYTES,
    passphrase.normalize("NFC"),
    salt,
    params.opsLimit,
    params.memLimit,
    sodium.crypto_pwhash_ALG_ARGON2ID13,
  );
}

/** Output layout: version byte (1) | nonce (24) | ciphertext+tag. `aad` binds context (e.g. device id + seq). */
export function seal(key: Uint8Array, plaintext: Uint8Array, aad?: Uint8Array): Uint8Array {
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  const ct = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(plaintext, aad ?? null, null, nonce, key);
  const out = new Uint8Array(1 + nonce.length + ct.length);
  out[0] = 1;
  out.set(nonce, 1);
  out.set(ct, 1 + nonce.length);
  return out;
}

export function open(key: Uint8Array, sealed: Uint8Array, aad?: Uint8Array): Uint8Array {
  const nlen = sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES;
  if (sealed.length < 1 + nlen + 16 || sealed[0] !== 1) throw new Error("Sealed data has an unknown format");
  const nonce = sealed.subarray(1, 1 + nlen);
  const ct = sealed.subarray(1 + nlen);
  try {
    return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, ct, aad ?? null, nonce, key);
  } catch {
    throw new Error("Decryption failed: wrong key or data was modified");
  }
}

export function sealString(key: Uint8Array, text: string, aad?: string): string {
  return sodium.to_base64(
    seal(key, sodium.from_string(text), aad ? sodium.from_string(aad) : undefined),
    sodium.base64_variants.ORIGINAL,
  );
}

export function openString(key: Uint8Array, b64: string, aad?: string): string {
  return sodium.to_string(
    open(key, sodium.from_base64(b64, sodium.base64_variants.ORIGINAL), aad ? sodium.from_string(aad) : undefined),
  );
}

export function toBase64(b: Uint8Array): string {
  return sodium.to_base64(b, sodium.base64_variants.ORIGINAL);
}

export function fromBase64(s: string): Uint8Array {
  return sodium.from_base64(s, sodium.base64_variants.ORIGINAL);
}

/** Recovery code shown once at setup: the sync key itself, grouped for writing on paper. */
export function toRecoveryCode(key: Uint8Array): string {
  const hex = sodium.to_hex(key).toUpperCase();
  return hex.match(/.{1,8}/g)!.join("-");
}

export function fromRecoveryCode(code: string): Uint8Array {
  const hex = code.replace(/[^0-9a-fA-F]/g, "");
  if (hex.length !== KEY_BYTES * 2) throw new Error("Recovery code has the wrong length");
  return sodium.from_hex(hex.toLowerCase());
}

/** Password hash for login (Argon2id, self-describing string with salt and parameters). */
export function hashPassword(password: string, fast = false): string {
  const ops = fast ? sodium.crypto_pwhash_OPSLIMIT_MIN : sodium.crypto_pwhash_OPSLIMIT_INTERACTIVE;
  const mem = fast ? sodium.crypto_pwhash_MEMLIMIT_MIN : sodium.crypto_pwhash_MEMLIMIT_INTERACTIVE;
  return sodium.crypto_pwhash_str(password, ops, mem);
}

export function verifyPassword(hash: string, password: string): boolean {
  try {
    return sodium.crypto_pwhash_str_verify(hash, password);
  } catch {
    return false;
  }
}

/** Random URL-safe token (sessions, setup code). */
export function randomToken(bytes = 32): string {
  return sodium.to_base64(sodium.randombytes_buf(bytes), sodium.base64_variants.URLSAFE_NO_PADDING);
}

export function sha256Hex(text: string): string {
  return sodium.to_hex(sodium.crypto_hash_sha256(sodium.from_string(text)));
}
