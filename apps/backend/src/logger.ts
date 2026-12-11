import fs from "node:fs";
import path from "node:path";
import pino, { type Logger } from "pino";

/** Fields that must never reach a log line, wherever they appear. */
export const REDACT_PATHS = [
  "password", "*.password", "passphrase", "*.passphrase", "token", "*.token", "secret", "*.secret",
  "appPassword", "*.appPassword", "recoveryCode", "*.recoveryCode",
  'req.headers["x-app-token"]', "req.headers.authorization", "req.headers.cookie", "authorization", "*.authorization", 'res.headers["set-cookie"]', "code", "*.code",
];

export function createLogger(opts: { logDir?: string; level: string; toStdout?: boolean }): Logger {
  const streams: pino.StreamEntry[] = [];
  if (opts.logDir) {
    fs.mkdirSync(opts.logDir, { recursive: true });
    streams.push({ stream: pino.destination({ dest: path.join(opts.logDir, "backend.log"), mkdir: true, sync: false }) });
  }
  // stdout is reserved for the ready line the desktop shell reads; logs go to stderr when asked.
  if (opts.toStdout) streams.push({ stream: process.stderr });
  return pino(
    { level: opts.level, redact: { paths: REDACT_PATHS, censor: "[redacted]" } },
    streams.length ? pino.multistream(streams) : undefined,
  );
}
