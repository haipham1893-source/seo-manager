import { describe, expect, it } from "vitest";
import { deterministicId, newId } from "../src/ids.js";

describe("ids", () => {
  it("newId is a time-ordered UUIDv7", () => {
    const a = newId();
    const b = newId();
    expect(a).toMatch(/^[0-9a-f-]{8}-[0-9a-f]{4}-7/);
    expect(a < b).toBe(true);
  });

  it("deterministicId gives the same id for the same business key on any machine", () => {
    const a = deterministicId("keyword", "site-1", "  Mua Nhà Hà Nội ");
    const b = deterministicId("keyword", "site-1", "mua nhà hà nội");
    expect(a).toBe(b);
    expect(deterministicId("keyword", "site-2", "mua nhà hà nội")).not.toBe(a);
  });

  it("does not let parts run together", () => {
    expect(deterministicId("k", "ab", "c")).not.toBe(deterministicId("k", "a", "bc"));
  });
});
