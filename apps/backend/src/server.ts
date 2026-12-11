import { loadConfig } from "./config.js";
import { start } from "./main.js";

/**
 * Sidecar entry point. Protocol with the desktop shell:
 * - stdout: exactly one JSON line {"event":"ready","port":N,"deviceId":"…"} when ready to serve.
 * - stdin closed, SIGTERM or SIGINT: close the server and the DB cleanly, then exit 0.
 * - startup failure: one JSON line {"event":"fatal","message":"…"} and exit 1.
 */
async function main(): Promise<void> {
  const config = loadConfig();
  const running = await start(config, { logToStdout: process.env.SEO_LOG_STDERR === "1" });
  process.stdout.write(JSON.stringify({ event: "ready", port: running.port, deviceId: running.device.deviceId }) + "\n");
  const shutdown = async (reason: string) => {
    running.app.log.info({ reason }, "shutting down");
    await running.stop();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
  if (config.exitOnStdinClose) {
    process.stdin.resume();
    process.stdin.on("end", () => void shutdown("stdin closed"));
  }
}

main().catch((err: unknown) => {
  // stderr goes to sidecar-stderr.log (written by the shell): keep the full trace there.
  process.stderr.write(`[fatal] ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.stdout.write(JSON.stringify({ event: "fatal", message: err instanceof Error ? err.message : String(err) }) + "\n");
  process.exit(1);
});
