import { buildApp } from "./app.js";

type App = ReturnType<typeof buildApp>;
import type { AppConfig } from "./config.js";
import { openDatabase, type OpenedDb } from "./db/client.js";
import { createLogger } from "./logger.js";
import { KeyringSecretStore, MemorySecretStore } from "./security/secret-store.js";
import { Vault } from "./security/vault.js";
import { ensureDevice, type DeviceInfo } from "./sync/device.js";

export interface Running {
  app: App;
  opened: OpenedDb;
  port: number;
  device: DeviceInfo;
  stop(): Promise<void>;
}

/** Start the backend: open DB (runs migrations), load device identity and vault, listen on 127.0.0.1. */
export async function start(config: AppConfig, opts: { logToStdout?: boolean } = {}): Promise<Running> {
  const logger = createLogger({ logDir: config.logDir, level: config.logLevel, toStdout: opts.logToStdout });
  const opened = openDatabase(config.dbFile);
  const device = ensureDevice(opened.db, config.deviceName);
  const store = config.secretStore === "memory" ? new MemorySecretStore() : new KeyringSecretStore();
  const vault = new Vault(opened.db, store, config.fastKdf);
  await vault.init();
  const app = buildApp({ config, opened, device, vault, logger });
  await app.listen({ host: config.host, port: config.port });
  const addr = app.server.address();
  const port = typeof addr === "object" && addr ? addr.port : config.port;
  logger.info({ port, deviceId: device.deviceId, dataDir: config.dataDir }, "backend started");
  let stopped = false;
  return {
    app,
    opened,
    port,
    device,
    async stop() {
      if (stopped) return;
      stopped = true;
      await app.close();
      opened.close();
      logger.info("backend stopped");
      logger.flush?.();
    },
  };
}
