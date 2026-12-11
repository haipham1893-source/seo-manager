import { hashPassword, newId, randomToken, sha256Hex, verifyPassword } from "@seo/core";
import { and, count, eq, gt, lt } from "drizzle-orm";
import type { Db } from "./db/client.js";
import { sessions, users } from "./db/schema.js";

export interface AuthOptions {
  sessionDays: number;
  maxFails: number;
  windowMinutes: number;
  fastKdf: boolean;
  now?: () => number;
}

export class AuthError extends Error {
  constructor(public readonly code: "bad_credentials" | "locked" | "bad_setup_code" | "already_set_up" | "weak_password") {
    super(code);
  }
}

export const MIN_PASSWORD = 10;

/**
 * One admin account (W3). First start: no user yet, a random setup code is printed to the log; whoever
 * holds it sets the admin password once. Sessions: random token in a cookie, only its SHA-256 in the DB.
 * Login failures are counted per IP in memory; too many in the window locks that IP for the window.
 */
export class Auth {
  readonly setupCode: string | null;
  private readonly fails = new Map<string, number[]>();
  private readonly now: () => number;

  /** `persistedCode`: a setup code kept across restarts (so a redeploy does not change it). */
  constructor(private readonly db: Db, private readonly opts: AuthOptions, persistedCode?: string | null) {
    this.now = opts.now ?? Date.now;
    this.setupCode = this.hasAdmin() ? null : (persistedCode ?? randomToken(9));
  }

  hasAdmin(): boolean {
    return (this.db.select({ n: count() }).from(users).get()?.n ?? 0) > 0;
  }

  setup(code: string, username: string, password: string): void {
    if (this.hasAdmin()) throw new AuthError("already_set_up");
    if (!this.setupCode || code.trim() !== this.setupCode) throw new AuthError("bad_setup_code");
    if (password.length < MIN_PASSWORD) throw new AuthError("weak_password");
    this.db
      .insert(users)
      .values({ id: newId(), username: username.trim(), passwordHash: hashPassword(password, this.opts.fastKdf), createdAt: this.iso() })
      .run();
  }

  /** Returns the raw session token to put in the cookie. */
  login(username: string, password: string, ip: string, userAgent = ""): string {
    this.checkLock(ip);
    const u = this.db.select().from(users).where(eq(users.username, username.trim())).get();
    if (!u || !verifyPassword(u.passwordHash, password)) {
      this.recordFail(ip);
      throw new AuthError("bad_credentials");
    }
    this.fails.delete(ip);
    const token = randomToken();
    const now = this.now();
    this.db
      .insert(sessions)
      .values({
        tokenHash: sha256Hex(token),
        userId: u.id,
        createdAt: this.iso(now),
        expiresAt: this.iso(now + this.opts.sessionDays * 86_400_000),
        lastSeenAt: this.iso(now),
        ip,
        userAgent: userAgent.slice(0, 300),
      })
      .run();
    this.db.delete(sessions).where(lt(sessions.expiresAt, this.iso(now))).run();
    return token;
  }

  /** The user for a session token, or null if missing/expired. */
  verify(token: string | undefined): { userId: string; username: string } | null {
    if (!token) return null;
    const row = this.db
      .select({ userId: sessions.userId, username: users.username })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.tokenHash, sha256Hex(token)), gt(sessions.expiresAt, this.iso())))
      .get();
    return row ?? null;
  }

  logout(token: string | undefined): void {
    if (token) this.db.delete(sessions).where(eq(sessions.tokenHash, sha256Hex(token))).run();
  }

  changePassword(userId: string, oldPassword: string, newPassword: string): void {
    const u = this.db.select().from(users).where(eq(users.id, userId)).get();
    if (!u || !verifyPassword(u.passwordHash, oldPassword)) throw new AuthError("bad_credentials");
    if (newPassword.length < MIN_PASSWORD) throw new AuthError("weak_password");
    this.db.update(users).set({ passwordHash: hashPassword(newPassword, this.opts.fastKdf) }).where(eq(users.id, userId)).run();
    // Sign out everywhere else too.
    this.db.delete(sessions).where(eq(sessions.userId, userId)).run();
  }

  private recent(ip: string): number[] {
    const since = this.now() - this.opts.windowMinutes * 60_000;
    const list = (this.fails.get(ip) ?? []).filter((t) => t > since);
    this.fails.set(ip, list);
    return list;
  }

  private checkLock(ip: string): void {
    if (this.recent(ip).length >= this.opts.maxFails) throw new AuthError("locked");
  }

  private recordFail(ip: string): void {
    this.recent(ip).push(this.now());
  }

  private iso(ms = this.now()): string {
    return new Date(ms).toISOString();
  }
}
