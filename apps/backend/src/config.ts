import os from "node:os";
import path from "node:path";

/**
 * Every value that can change lives here. Nothing else reads process.env.
 * In production these come from docker-compose.yml (see deploy/).
 */
export interface AppConfig {
  dataDir: string;
  dbFile: string;
  logDir: string;
  backupDir: string;
  /** Thumbnails sent by the image agent on the boss's computers (W23). */
  thumbDir: string;
  /** 127.0.0.1 by default; the container sets 0.0.0.0 and Docker publishes it on 127.0.0.1 of the VPS only. */
  host: string;
  /** 0 = pick a free port (tests). */
  port: number;
  logLevel: string;
  /** "file" = <dataDir>/secrets.json (mode 600). "memory" = tests only. */
  secretStore: "file" | "memory";
  /** Cheap Argon2id parameters. Tests only. */
  fastKdf: boolean;
  /** Exit when stdin closes (tests that spawn the server). */
  exitOnStdinClose: boolean;
  appVersion: string;
  /** Built web UI (apps/web/dist). Empty = API only. */
  publicDir: string;
  /** Session cookie gets the Secure flag (HTTPS via the reverse proxy). Off only for local dev/tests. */
  cookieSecure: boolean;
  sessionDays: number;
  loginMaxFails: number;
  loginWindowMinutes: number;
  backupKeep: number;
  /** Hours between DB backups; 0 = off. */
  backupEveryHours: number;
  /** Hours between website health checks (post sync runs every 4th time). 0 = off. */
  siteJobEveryHours: number;
  /** Meta Graph API version for Facebook Pages (W20). */
  fbGraphVersion: string;
  /** Google Drive folder the boss syncs images into from his computers (W22). */
  driveFolderName: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const dataDir = env.SEO_DATA_DIR ?? path.join(os.homedir(), ".seo-manager");
  return {
    dataDir,
    dbFile: path.join(dataDir, "app.db"),
    logDir: path.join(dataDir, "logs"),
    backupDir: path.join(dataDir, "backups"),
    thumbDir: path.join(dataDir, "thumbs"),
    host: env.SEO_HOST ?? "127.0.0.1",
    port: Number(env.SEO_PORT ?? 0),
    logLevel: env.SEO_LOG_LEVEL ?? "info",
    secretStore: env.SEO_SECRET_STORE === "memory" ? "memory" : "file",
    fastKdf: env.SEO_FAST_KDF === "1",
    exitOnStdinClose: env.SEO_EXIT_ON_STDIN_CLOSE === "1",
    appVersion: env.SEO_APP_VERSION ?? "0.0.0-dev",
    publicDir: env.SEO_PUBLIC_DIR ?? "",
    cookieSecure: env.SEO_COOKIE_SECURE !== "0",
    sessionDays: 30,
    loginMaxFails: 5,
    loginWindowMinutes: 15,
    backupKeep: 14,
    backupEveryHours: Number(env.SEO_BACKUP_EVERY_HOURS ?? 24),
    siteJobEveryHours: Number(env.SEO_SITE_JOB_EVERY_HOURS ?? 6),
    fbGraphVersion: env.SEO_FB_GRAPH_VERSION ?? "v25.0",
    driveFolderName: env.SEO_DRIVE_FOLDER ?? "SEO Manager Anh",
  };
}
