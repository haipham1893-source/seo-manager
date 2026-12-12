import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import type { Logger } from "pino";
import { newId, randomToken } from "@seo/core";
import { norm } from "../images/drive.js";

/**
 * Local image agent (W23, D16): a small PowerShell program on the boss's computers sends thumbnails
 * and file paths of one folder; the original is pushed only when an image is picked.
 */
export interface LocalFile {
  path: string;
  size: number;
  mtime: string;
}
export interface AgentRow {
  id: string;
  name: string;
  folder: string;
  last_seen: string | null;
  created_at: string;
}
export interface LocalHit {
  id: string;
  agentId: string;
  path: string;
  title: string;
}

export class AgentOfflineError extends Error {
  constructor() {
    super("agent offline");
  }
}

export const ONLINE_MS = 75_000;
const WAIT_ORIGINAL_MS = 90_000;
const POLL_HOLD_MS = 25_000;
const IMAGE_EXT = /\.(jpe?g|png|gif|webp)$/i;

interface Pending {
  rid: string;
  agentId: string;
  imageId: string;
  path: string;
  sent: boolean;
  resolve: (v: { mime: string; data: Buffer }) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

const sha = (t: string) => crypto.createHash("sha256").update(t).digest("hex");

export class LocalAgents {
  private readonly pending = new Map<string, Pending>();
  private readonly waiters = new Map<string, () => void>();

  constructor(
    private readonly sqlite: Database.Database,
    private readonly thumbDir: string,
    private readonly logger: Logger,
    private readonly now: () => number = Date.now,
  ) {}

  private iso() {
    return new Date(this.now()).toISOString();
  }

  /** New computer; the token is shown once (embedded in the downloaded installer) and stored hashed. */
  create(name: string): { id: string; token: string } {
    const id = newId();
    const token = `sma_${randomToken(24)}`;
    this.sqlite.prepare("INSERT INTO agents (id, name, token_hash, folder, created_at) VALUES (?, ?, ?, '', ?)").run(id, name, sha(token), this.iso());
    return { id, token };
  }

  auth(token: string | undefined): AgentRow | null {
    if (!token || token.length > 200) return null;
    const row = this.sqlite.prepare("SELECT id, name, folder, last_seen, created_at FROM agents WHERE token_hash = ? AND revoked = 0").get(sha(token)) as AgentRow | undefined;
    if (!row) return null;
    this.sqlite.prepare("UPDATE agents SET last_seen = ? WHERE id = ?").run(this.iso(), row.id);
    return row;
  }

  hello(agentId: string, info: { folder: string; computer: string }) {
    this.sqlite.prepare("UPDATE agents SET folder = ?, computer = ? WHERE id = ?").run(info.folder.slice(0, 500), info.computer.slice(0, 100), agentId);
  }

  /** Full list of image files in the folder; returns the paths whose thumbnail the agent must send. */
  sync(agentId: string, files: LocalFile[]): { needThumbs: string[] } {
    const existing = new Map(
      (this.sqlite.prepare("SELECT id, path, size, mtime, has_thumb FROM local_images WHERE agent_id = ?").all(agentId) as { id: string; path: string; size: number; mtime: string; has_thumb: number }[]).map((r) => [r.path, r]),
    );
    const need: string[] = [];
    const seen = new Set<string>();
    const ins = this.sqlite.prepare("INSERT INTO local_images (id, agent_id, path, search, size, mtime, has_thumb, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)");
    const upd = this.sqlite.prepare("UPDATE local_images SET size = ?, mtime = ?, has_thumb = 0, updated_at = ? WHERE id = ?");
    const del = this.sqlite.prepare("DELETE FROM local_images WHERE id = ?");
    const now = this.iso();
    this.sqlite.transaction(() => {
      for (const f of files) {
        const p = f.path.replace(/\\/g, "/").replace(/^\/+/, "");
        if (!IMAGE_EXT.test(p) || seen.has(p)) continue;
        seen.add(p);
        const old = existing.get(p);
        if (!old) {
          ins.run(newId(), agentId, p, norm(p.replace(IMAGE_EXT, "").replace(/[_\-./]+/g, " ")), f.size, f.mtime, now);
          need.push(p);
        } else if (old.size !== f.size || old.mtime !== f.mtime) {
          upd.run(f.size, f.mtime, now, old.id);
          need.push(p);
        } else if (!old.has_thumb) need.push(p);
      }
      for (const [p, r] of existing) {
        if (!seen.has(p)) {
          del.run(r.id);
          fs.rmSync(this.thumbPath(r.id), { force: true });
        }
      }
    })();
    return { needThumbs: need };
  }

  putThumb(agentId: string, p: string, jpeg: Buffer): boolean {
    const row = this.sqlite.prepare("SELECT id FROM local_images WHERE agent_id = ? AND path = ?").get(agentId, p.replace(/\\/g, "/")) as { id: string } | undefined;
    if (!row) return false;
    if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error("thumbnail must be a JPEG");
    fs.mkdirSync(this.thumbDir, { recursive: true });
    fs.writeFileSync(this.thumbPath(row.id), jpeg);
    this.sqlite.prepare("UPDATE local_images SET has_thumb = 1 WHERE id = ?").run(row.id);
    return true;
  }

  thumbPath(id: string) {
    return path.join(this.thumbDir, `${id.replace(/[^A-Za-z0-9_-]/g, "")}.jpg`);
  }

  isOnline(row: { last_seen: string | null }) {
    return !!row.last_seen && this.now() - Date.parse(row.last_seen) < ONLINE_MS;
  }

  anyOnline() {
    return this.list().some((a) => a.online);
  }

  /** Images whose folder/file name contains every word of the query (accents ignored); online computers only. */
  search(q: string, limit = 30): LocalHit[] {
    const words = norm(q).split(/[^a-z0-9]+/).filter((w) => w.length > 1);
    const online = this.list().filter((a) => a.online).map((a) => a.id);
    if (!online.length) return [];
    const rows = this.sqlite
      .prepare(`SELECT id, agent_id, path, search FROM local_images WHERE has_thumb = 1 AND agent_id IN (${online.map(() => "?").join(",")}) ORDER BY updated_at DESC LIMIT 5000`)
      .all(...online) as { id: string; agent_id: string; path: string; search: string }[];
    if (!words.length) return rows.slice(0, limit).map((r) => this.hit(r));
    // Whole words only ("ho" must not match "vinhomes"); short queries need every word, long ones half.
    const need = words.length <= 2 ? words.length : Math.max(2, Math.ceil(words.length / 2));
    return rows
      .map((r) => {
        const tokens = new Set(r.search.split(/[^a-z0-9]+/));
        return { r, s: words.filter((w) => tokens.has(w)).length };
      })
      .filter((x) => x.s >= need)
      .sort((a, b) => b.s - a.s)
      .slice(0, limit)
      .map(({ r }) => this.hit(r));
  }

  private hit(r: { id: string; agent_id: string; path: string }): LocalHit {
    return { id: r.id, agentId: r.agent_id, path: r.path, title: r.path.split("/").pop()!.replace(IMAGE_EXT, "") };
  }

  /** Asks the computer that has the image for the original; resolves when it uploads it. */
  requestOriginal(imageId: string): Promise<{ mime: string; data: Buffer }> {
    const row = this.sqlite.prepare("SELECT i.agent_id, i.path, a.last_seen FROM local_images i JOIN agents a ON a.id = i.agent_id WHERE i.id = ? AND a.revoked = 0").get(imageId) as
      | { agent_id: string; path: string; last_seen: string | null }
      | undefined;
    if (!row) return Promise.reject(new Error("local image not found"));
    if (!this.isOnline(row)) return Promise.reject(new AgentOfflineError());
    return new Promise((resolve, reject) => {
      const rid = newId();
      const timer = setTimeout(() => {
        this.pending.delete(rid);
        reject(new AgentOfflineError());
      }, WAIT_ORIGINAL_MS);
      this.pending.set(rid, { rid, agentId: row.agent_id, imageId, path: row.path, sent: false, resolve, reject, timer });
      this.waiters.get(row.agent_id)?.();
    });
  }

  /** Long poll: returns requests for this computer, waiting up to holdMs for one to arrive. */
  async poll(agentId: string, holdMs = POLL_HOLD_MS): Promise<{ id: string; path: string }[]> {
    const take = () => [...this.pending.values()].filter((p) => p.agentId === agentId && !p.sent);
    let list = take();
    if (!list.length && holdMs > 0) {
      let done = () => {};
      await new Promise<void>((res) => {
        const t = setTimeout(() => done(), holdMs);
        done = () => {
          clearTimeout(t);
          res();
        };
        this.waiters.get(agentId)?.();
        this.waiters.set(agentId, done);
      });
      if (this.waiters.get(agentId) === done) this.waiters.delete(agentId);
      this.sqlite.prepare("UPDATE agents SET last_seen = ? WHERE id = ?").run(this.iso(), agentId);
      list = take();
    }
    for (const p of list) p.sent = true;
    return list.map((p) => ({ id: p.rid, path: p.path }));
  }

  complete(agentId: string, rid: string, r: { mime: string; data: Buffer } | { error: string }): boolean {
    const p = this.pending.get(rid);
    if (!p || p.agentId !== agentId) return false;
    this.pending.delete(rid);
    clearTimeout(p.timer);
    if ("error" in r) {
      this.logger.warn({ agentId, error: r.error.slice(0, 200) }, "local agent could not send image");
      p.reject(new Error(`computer: ${r.error.slice(0, 200)}`));
    } else p.resolve(r);
    return true;
  }

  list() {
    const rows = this.sqlite
      .prepare("SELECT a.id, a.name, a.folder, a.computer, a.last_seen, a.created_at, (SELECT count(*) FROM local_images i WHERE i.agent_id = a.id) AS images, (SELECT count(*) FROM local_images i WHERE i.agent_id = a.id AND has_thumb = 1) AS thumbs FROM agents a WHERE revoked = 0 ORDER BY created_at")
      .all() as (AgentRow & { computer: string; images: number; thumbs: number })[];
    return rows.map((r) => ({ id: r.id, name: r.name, computer: r.computer, folder: r.folder, lastSeen: r.last_seen, createdAt: r.created_at, images: r.images, thumbs: r.thumbs, online: this.isOnline(r) }));
  }

  /** Removes a computer: its token stops working and its thumbnails are deleted. */
  revoke(id: string) {
    const ids = this.sqlite.prepare("SELECT id FROM local_images WHERE agent_id = ?").all(id) as { id: string }[];
    for (const r of ids) fs.rmSync(this.thumbPath(r.id), { force: true });
    this.sqlite.transaction(() => {
      this.sqlite.prepare("DELETE FROM local_images WHERE agent_id = ?").run(id);
      this.sqlite.prepare("UPDATE agents SET revoked = 1 WHERE id = ?").run(id);
    })();
    for (const p of this.pending.values()) if (p.agentId === id) this.complete(id, p.rid, { error: "removed" });
  }
}
