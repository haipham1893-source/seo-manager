import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MemorySecretStore } from "../src/security/secret-store.js";
import { Vault } from "../src/security/vault.js";
import { makeApp } from "./helpers.js";

describe("vault", () => {
  it("stores secrets encrypted: the plaintext is nowhere in the database file", async () => {
    const { vault, opened, dir } = await makeApp();
    vault.putSecret("websites", "site-1", "wp_app_password", "abcd EFGH 1234 ijkl");
    expect(vault.getSecret("websites", "site-1", "wp_app_password")).toBe("abcd EFGH 1234 ijkl");
    opened.close();
    const bytes = ["app.db", "app.db-wal"].filter((f) => fs.existsSync(path.join(dir, f))).map((f) => fs.readFileSync(path.join(dir, f)).toString("latin1")).join("");
    expect(bytes).not.toContain("abcd EFGH 1234 ijkl");
  });

  it("a secret cannot be moved to another record (bound to owner)", async () => {
    const { vault, opened } = await makeApp();
    vault.putSecret("websites", "site-1", "pw", "one");
    opened.sqlite.prepare("UPDATE secrets SET owner_id='site-2'").run();
    expect(() => vault.getSecret("websites", "site-2", "pw")).toThrow();
  });

  it("a different machine key cannot read the secrets", async () => {
    const { vault, opened } = await makeApp();
    vault.putSecret("websites", "s", "pw", "bí mật");
    const other = new Vault(opened.db, new MemorySecretStore(), true);
    await other.init();
    expect(() => other.getSecret("websites", "s", "pw")).toThrow();
  });

  it("the same passphrase and salt give the same recovery code on both machines", async () => {
    const a = await makeApp();
    const b = await makeApp();
    const ra = await a.vault.setSyncPassphrase("mat khau dong bo chung");
    const rb = await b.vault.setSyncPassphrase("mat khau dong bo chung", ra.saltB64);
    expect(rb.recoveryCode).toBe(ra.recoveryCode);
  });
});
