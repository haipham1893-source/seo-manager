import { describe, expect, it } from "vitest";
import { Hlc, compareHlc, decodeHlc } from "../src/hlc.js";

function clock(start: number) {
  let t = start;
  return { now: () => t, set: (v: number) => (t = v) };
}

describe("Hlc", () => {
  it("is strictly increasing even when the wall clock stands still or goes back", () => {
    const c = clock(1000);
    const h = new Hlc({ deviceId: "A", now: c.now });
    const a = h.tick();
    const b = h.tick();
    c.set(500); // clock moved backwards
    const d = h.tick();
    expect(compareHlc(a, b)).toBe(-1);
    expect(compareHlc(b, d)).toBe(-1);
  });

  it("orders events after a remote event even if the local clock is behind", () => {
    const ca = clock(10_000);
    const cb = clock(10_000 - 2 * 3600_000); // B is two hours behind
    const a = new Hlc({ deviceId: "A", now: ca.now });
    const b = new Hlc({ deviceId: "B", now: cb.now, maxDriftMs: 3 * 3600_000 });
    const ea = a.tick();
    const eb = b.receive(ea);
    expect(compareHlc(ea, eb)).toBe(-1);
    expect(compareHlc(eb, b.tick())).toBe(-1);
  });

  it("reports drift and refuses absurd remote clocks", () => {
    const drifts: number[] = [];
    const a = new Hlc({ deviceId: "A", now: () => 0 + 24 * 3600_000 * 2 });
    const b = new Hlc({ deviceId: "B", now: () => 10 * 60_000, onDrift: (d) => drifts.push(d) });
    expect(() => b.receive(a.tick())).toThrow(/ahead/);
    const c = new Hlc({ deviceId: "C", now: () => 20 * 60_000 });
    b.receive(c.tick());
    expect(drifts.length).toBe(1);
  });

  it("resumes from the persisted value after a restart", () => {
    const h1 = new Hlc({ deviceId: "A", now: () => 5000 });
    h1.tick();
    const last = h1.tick();
    const h2 = new Hlc({ deviceId: "A", now: () => 4000, last });
    expect(compareHlc(last, h2.tick())).toBe(-1);
  });

  it("encodes so that string order equals clock order", () => {
    const h = new Hlc({ deviceId: "A", now: () => 99 });
    const x = h.tick();
    expect(decodeHlc(x)).toEqual({ physical: 99, counter: 0, deviceId: "A" });
    expect(compareHlc("000000000000099-000000-A", "000000000000100-000000-A")).toBe(-1);
    expect(compareHlc("000000000000099-000001-A", "000000000000099-000001-B")).toBe(-1);
  });
});
