import fs from "node:fs";
import path from "node:path";
import { randomToken } from "@seo/core";
import { buildApp } from "./app.js";
import type { AppConfig } from "./config.js";
import { openDatabase, type OpenedDb } from "./db/client.js";
import { backupDb, pruneBackups } from "./db/backup.js";
import { createLogger } from "./logger.js";
import { FileSecretStore, MemorySecretStore } from "./security/secret-store.js";
import { Vault } from "./security/vault.js";
import { ensureDevice, type DeviceInfo } from "./sync/device.js";

type App = ReturnType<typeof buildApp>["app"];

export interface Running {
  app: App;
  opened: OpenedDb;
  port: number;
  device: DeviceInfo;
  setupCode: string | null;
  stop(): Promise<void>;
}

/** Start the server: open DB (runs migrations), vault, auth, HTTP. */
export async function start(config: AppConfig, opts: { logToStdout?: boolean } = {}): Promise<Running> {
  const logger = createLogger({ logDir: config.logDir, level: config.logLevel, toStdout: opts.logToStdout });
  fs.mkdirSync(config.dataDir, { recursive: true });
  const opened = openDatabase(config.dbFile);
  const device = ensureDevice(opened.db, "server");
  const store = config.secretStore === "memory" ? new MemorySecretStore() : new FileSecretStore(path.join(config.dataDir, "secrets.json"));
  const vault = new Vault(opened.db, store, config.fastKdf);
  await vault.init();
  // Keep the first-run setup code stable across restarts/redeploys until the admin account exists.
  const hasAdmin = (opened.sqlite.prepare("SELECT count(*) AS n FROM users").get() as { n: number }).n > 0;
  let setupCode: string | null = null;
  if (hasAdmin) {
    await store.delete("setup-code");
  } else {
    setupCode = (await store.get("setup-code")) ?? randomToken(9);
    await store.set("setup-code", setupCode);
  }
  const { app, auth, wp, gsc } = buildApp({ config, opened, device, vault, logger, setupCode });
  await app.listen({ host: config.host, port: config.port });
  const addr = app.server.address();
  const port = typeof addr === "object" && addr ? addr.port : config.port;
  logger.info({ port, version: config.appVersion, dataDir: config.dataDir }, "backend started");
  if (auth.setupCode) {
    // Printed on stderr so `docker logs` shows it. Only valid until the admin account exists.
    logger.warn("no admin account yet: open the site and use the setup code from the container log");
    process.stderr.write(`SETUP CODE: ${auth.setupCode}\n`);
  }

  // Website jobs: health every 6 hours, post sync once a day (first run 2 minutes after start).
  let runs = 0;
  const siteJob = () => {
    const daily = runs++ % 4 === 0;
    void wp
      .runScheduled({ syncPosts: daily })
      .then(async () => {
        if (daily && (await gsc.status()).configured) await gsc.syncAll();
      })
      .catch((err: unknown) => logger.error({ err }, "website job failed"));
  };
  const siteTimer = config.siteJobEveryHours > 0 ? setInterval(siteJob, config.siteJobEveryHours * 3_600_000) : null;
  siteTimer?.unref();
  if (config.siteJobEveryHours > 0) setTimeout(siteJob, 120_000).unref();

  let timer: NodeJS.Timeout | null = null;
  if (config.backupEveryHours > 0) {
    const run = () => {
      try {
        const file = backupDb(opened.sqlite, config.backupDir);
        pruneBackups(config.backupDir, config.backupKeep);
        logger.info({ file }, "database backup written");
      } catch (err) {
        logger.error({ err }, "database backup failed");
      }
    };
    timer = setInterval(run, config.backupEveryHours * 3_600_000);
    timer.unref();
    setTimeout(run, 60_000).unref();
  }

  let stopped = false;
  return {
    app,
    opened,
    port,
    device,
    setupCode: auth.setupCode,
    async stop() {
      if (stopped) return;
      stopped = true;
      if (timer) clearInterval(timer);
      if (siteTimer) clearInterval(siteTimer);
      await app.close();
      opened.close();
      logger.info("backend stopped");
      logger.flush?.();
    },
  };
}
