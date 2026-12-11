import { beforeAll, describe, expect, it } from "vitest";
import {
  cryptoReady, deriveSyncKey, fromRecoveryCode, open, openString, randomKey, randomSalt, seal, sealString,
  testKdfParams, toRecoveryCode,
} from "../src/crypto.js";

beforeAll(async () => {
  await cryptoReady();
});

describe("crypto", () => {
  it("derives the same sync key on both machines from passphrase + salt", () => {
    const salt = randomSalt();
    const a = deriveSyncKey("mot cum mat khau dai", salt, testKdfParams());
    const b = deriveSyncKey("mot cum mat khau dai", salt, testKdfParams());
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    const c = deriveSyncKey("mot cum mat khau khac", salt, testKdfParams());
    expect(Buffer.from(a).equals(Buffer.from(c))).toBe(false);
  });

  it("rejects short passphrases", () => {
    expect(() => deriveSyncKey("short", randomSalt(), testKdfParams())).toThrow();
  });

  it("round-trips and rejects any modified byte or wrong context", () => {
    const key = randomKey();
    const sealed = seal(key, new TextEncoder().encode("xin chào"), new TextEncoder().encode("A:1"));
    expect(new TextDecoder().decode(open(key, sealed, new TextEncoder().encode("A:1")))).toBe("xin chào");
    const tampered = sealed.slice();
    tampered[tampered.length - 1] ^= 1;
    expect(() => open(key, tampered, new TextEncoder().encode("A:1"))).toThrow(/modified/);
    expect(() => open(key, sealed, new TextEncoder().encode("A:2"))).toThrow();
    expect(() => open(randomKey(), sealed, new TextEncoder().encode("A:1"))).toThrow();
  });

  it("string helpers and recovery code round-trip", () => {
    const key = randomKey();
    expect(openString(key, sealString(key, "mật khẩu ứng dụng", "site-1"), "site-1")).toBe("mật khẩu ứng dụng");
    const code = toRecoveryCode(key);
    expect(code).toMatch(/^([0-9A-F]{8}-){7}[0-9A-F]{8}$/);
    expect(Buffer.from(fromRecoveryCode(code)).equals(Buffer.from(key))).toBe(true);
  });
});

describe("password hashing", () => {
  it("verifies the right password only", async () => {
    const { cryptoReady, hashPassword, verifyPassword } = await import("../src/crypto.js");
    await cryptoReady();
    const h = hashPassword("mat khau dai du", true);
    expect(h.startsWith("$argon2id$")).toBe(true);
    expect(verifyPassword(h, "mat khau dai du")).toBe(true);
    expect(verifyPassword(h, "sai")).toBe(false);
    expect(verifyPassword("garbage", "x")).toBe(false);
  });
});
