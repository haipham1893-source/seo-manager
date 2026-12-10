import { v5 as uuidv5, v7 as uuidv7 } from "uuid";

/** Fixed namespace for deterministic ids. Never change it: ids already stored depend on it. */
export const SEO_MANAGER_NAMESPACE = "4f7b2a8e-3c1d-5e9f-8a6b-0d2c4e6f8a10";

/** Time-ordered id for ordinary records and events. */
export function newId(): string {
  return uuidv7();
}

/**
 * Deterministic id from a business key, so both machines create the same id
 * for the same thing (for example a keyword on a site, or a scheduled job on a day).
 * Parts are normalised (trimmed, lower-cased, NFC) and joined with a separator
 * that cannot appear inside them.
 */
export function deterministicId(kind: string, ...parts: string[]): string {
  const key = [kind, ...parts].map((p) => p.normalize("NFC").trim().toLowerCase()).join("\u001f");
  return uuidv5(key, SEO_MANAGER_NAMESPACE);
}
