/**
 * Hybrid Logical Clock (HLC).
 *
 * Encoded as a fixed-width string so that plain string comparison gives the
 * same order as the clock: `<physical ms, 15 digits>-<counter, 6 digits>-<deviceId>`.
 * The device id breaks ties between two machines, so two HLC values are never equal.
 */
export interface HlcTimestamp {
  physical: number;
  counter: number;
  deviceId: string;
}

const MAX_COUNTER = 999_999;

export function encodeHlc(t: HlcTimestamp): string {
  return `${String(t.physical).padStart(15, "0")}-${String(t.counter).padStart(6, "0")}-${t.deviceId}`;
}

export function decodeHlc(s: string): HlcTimestamp {
  const m = /^(\d{15})-(\d{6})-(.+)$/.exec(s);
  if (!m) throw new Error(`Invalid HLC: ${s}`);
  return { physical: Number(m[1]), counter: Number(m[2]), deviceId: m[3]! };
}

export function compareHlc(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export interface HlcOptions {
  deviceId: string;
  /** Clock source, injectable for tests. */
  now?: () => number;
  /** Last value persisted before a restart, so the clock never goes backwards. */
  last?: string | null;
  /** Remote timestamps further ahead than this are rejected (ms). Default 24 h. */
  maxDriftMs?: number;
  /** Called when a remote clock is ahead of ours by more than `warnDriftMs`. */
  onDrift?: (driftMs: number) => void;
  warnDriftMs?: number;
}

export class Hlc {
  private physical = 0;
  private counter = 0;
  readonly deviceId: string;
  private readonly now: () => number;
  private readonly maxDriftMs: number;
  private readonly warnDriftMs: number;
  private readonly onDrift?: (driftMs: number) => void;

  constructor(opts: HlcOptions) {
    this.deviceId = opts.deviceId;
    this.now = opts.now ?? Date.now;
    this.maxDriftMs = opts.maxDriftMs ?? 24 * 3600_000;
    this.warnDriftMs = opts.warnDriftMs ?? 5 * 60_000;
    this.onDrift = opts.onDrift;
    if (opts.last) {
      const l = decodeHlc(opts.last);
      this.physical = l.physical;
      this.counter = l.counter;
    }
  }

  /** Timestamp for a local event. */
  tick(): string {
    const wall = this.now();
    if (wall > this.physical) {
      this.physical = wall;
      this.counter = 0;
    } else {
      this.bump();
    }
    return this.current();
  }

  /** Merge a timestamp received from the other machine, then return a new local timestamp. */
  receive(remote: string): string {
    const r = decodeHlc(remote);
    const wall = this.now();
    if (r.physical - wall > this.maxDriftMs) {
      throw new Error(`Remote clock ahead by ${r.physical - wall} ms, refusing`);
    }
    if (r.physical - wall > this.warnDriftMs) this.onDrift?.(r.physical - wall);
    const maxP = Math.max(wall, this.physical, r.physical);
    if (maxP === this.physical && maxP === r.physical) {
      this.counter = Math.max(this.counter, r.counter);
      this.bump();
    } else if (maxP === this.physical) {
      this.bump();
    } else if (maxP === r.physical) {
      this.physical = r.physical;
      this.counter = r.counter;
      this.bump();
    } else {
      this.physical = wall;
      this.counter = 0;
    }
    return this.current();
  }

  current(): string {
    return encodeHlc({ physical: this.physical, counter: this.counter, deviceId: this.deviceId });
  }

  private bump(): void {
    if (this.counter >= MAX_COUNTER) {
      // Counter exhausted within one millisecond: borrow the next millisecond.
      this.physical += 1;
      this.counter = 0;
    } else {
      this.counter += 1;
    }
  }
}
