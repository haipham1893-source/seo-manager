import os from "node:os";
import path from "node:path";

/**
 * Every value that can change lives here. Nothing else reads process.env.
 * The desktop shell passes these as environment variables when it starts the sidecar.
 */
export interface AppConfig {
  dataDir: string;
  dbFile: string;
  logDir: string;
  host: string;
  /** 0 = pick a free port; the chosen port is printed on stdout as {"event":"ready","port":N}. */
  port: number;
  /** Shared secret the desktop shell sends in the x-app-token header. Empty = no check (tests only). */
  appToken: string;
  logLevel: string;
  deviceName: string;
  /** "keyring" = Windows Credential Manager (DPAPI-backed). "memory" = tests and CI only. */
  secretStore: "keyring" | "memory";
  /** Use cheap Argon2id parameters. Tests only. */
  fastKdf: boolean;
  /** Exit when stdin closes, so the sidecar never outlives the desktop shell. */
  exitOnStdinClose: boolean;
  /** App version, passed by the desktop shell (single source: tauri.conf.json). */
  appVersion: string;
  /** Second secret known only to the Rust shell; guards /internal/* routes (the webview never sees it). Empty = /internal disabled. */
  supervisorToken: string;
  /** GitHub "owner/name" whose Releases hold the installer and latest.json. */
  updateRepo: string;
  githubApiBase: string;
  /**
   * Web origins allowed to call the API from the app's webview (CORS). Tauri 2 serves the UI from
   * http://tauri.localhost on Windows (tauri://localhost elsewhere); Vite dev server is localhost:1420.
   */
  allowedOrigins: string[];
}

export function defaultDataDir(): string {
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming"), "SeoManager");
  }
  return path.join(os.homedir(), ".seo-manager");
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const dataDir = env.SEO_DATA_DIR ?? defaultDataDir();
  return {
    dataDir,
    dbFile: path.join(dataDir, "app.db"),
    logDir: path.join(dataDir, "logs"),
    host: "127.0.0.1",
    port: Number(env.SEO_PORT ?? 0),
    appToken: env.SEO_APP_TOKEN ?? "",
    logLevel: env.SEO_LOG_LEVEL ?? "info",
    deviceName: env.SEO_DEVICE_NAME ?? os.hostname(),
    secretStore: env.SEO_SECRET_STORE === "memory" ? "memory" : "keyring",
    fastKdf: env.SEO_FAST_KDF === "1",
    exitOnStdinClose: env.SEO_EXIT_ON_STDIN_CLOSE === "1",
    appVersion: env.SEO_APP_VERSION ?? "0.0.0-dev",
    supervisorToken: env.SEO_SUPERVISOR_TOKEN ?? "",
    updateRepo: env.SEO_UPDATE_REPO ?? "haipham1893-source/seo-manager",
    githubApiBase: env.SEO_GITHUB_API ?? "https://api.github.com",
    allowedOrigins: ["http://tauri.localhost", "https://tauri.localhost", "tauri://localhost", "http://localhost:1420"],
  };
}
