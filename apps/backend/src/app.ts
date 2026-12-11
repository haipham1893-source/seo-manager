import { timingSafeEqual } from "node:crypto";
import Fastify from "fastify";
import type { Logger } from "pino";
import { z } from "zod";
import type { AppConfig } from "./config.js";
import type { OpenedDb } from "./db/client.js";
import { SCHEMA_VERSION } from "./db/migrations.js";
import { ConflictError, NotFoundError, WebsitesRepo } from "./repos/websites.js";
import type { Vault } from "./security/vault.js";
import type { DeviceInfo } from "./sync/device.js";
import { outboxStats, SyncWriter } from "./sync/outbox.js";
import { findUpdateSource, GithubError } from "./updates/github.js";

export interface AppDeps {
  config: Pick<AppConfig, "appToken"> &
    Partial<Pick<AppConfig, "appVersion" | "supervisorToken" | "updateRepo" | "githubApiBase" | "allowedOrigins">>;
  fetchImpl?: typeof fetch;
  opened: OpenedDb;
  device: DeviceInfo;
  vault: Vault;
  logger: Logger;
  now?: () => number;
}

const websiteCreate = z.object({
  name: z.string().trim().min(1).max(200),
  url: z.string().trim().min(1).max(500),
  notes: z.string().max(5000).optional(),
  priority: z.number().int().min(1).max(3).optional(),
});
const websitePatch = websiteCreate.partial();
const updateTokenBody = z.object({ token: z.string().trim().max(500) });
const passphraseBody = z.object({ passphrase: z.string().min(12).max(500), salt: z.string().optional() });

function tokenOk(expected: string, got: unknown): boolean {
  if (!expected) return true;
  if (typeof got !== "string") return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(got);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function buildApp(deps: AppDeps) {
  const app = Fastify({ loggerInstance: deps.logger, bodyLimit: 1024 * 1024 });
  const writer = new SyncWriter(deps.opened.db, deps.device.deviceId, deps.now);
  const sites = new WebsitesRepo(deps.opened.db, writer);

  // CORS for the webview. The UI is served from another origin (http://tauri.localhost), so the browser
  // sends a preflight OPTIONS without our token first; answer it before the token check. The token is
  // still required on every real request. Allow-Private-Network: Chromium/WebView2 asks for it when a
  // page calls a loopback address.
  const origins = new Set(deps.config.allowedOrigins ?? []);
  app.addHook("onRequest", async (req, reply) => {
    const origin = req.headers.origin;
    if (origin && origins.has(origin)) {
      reply.header("access-control-allow-origin", origin);
      reply.header("vary", "Origin");
    }
    if (req.method === "OPTIONS") {
      if (!origin || !origins.has(origin)) return reply.code(403).send();
      return reply
        .code(204)
        .header("access-control-allow-methods", "GET, POST, PUT, PATCH, DELETE")
        .header("access-control-allow-headers", "content-type, x-app-token")
        .header("access-control-allow-private-network", "true")
        .header("access-control-max-age", "600")
        .send();
    }
  });

  app.addHook("onRequest", async (req, reply) => {
    if (!tokenOk(deps.config.appToken, req.headers["x-app-token"])) {
      return reply.code(401).send({ error: "unauthorized" });
    }
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof z.ZodError) return reply.code(400).send({ error: "invalid_input", issues: err.issues });
    if (err instanceof NotFoundError) return reply.code(404).send({ error: "not_found", message: err.message });
    if (err instanceof ConflictError) return reply.code(409).send({ error: "conflict", message: err.message });
    if (err instanceof TypeError && /URL/i.test(err.message)) return reply.code(400).send({ error: "invalid_url" });
    if (err instanceof Error && /URL must/.test(err.message)) return reply.code(400).send({ error: "invalid_url", message: err.message });
    deps.logger.error({ err }, "request failed");
    return reply.code(500).send({ error: "internal" });
  });

  app.get("/health", async () => ({
    ok: true,
    version: deps.config.appVersion ?? "0.0.0-dev",
    schemaVersion: SCHEMA_VERSION,
    deviceId: deps.device.deviceId,
  }));

  app.get("/device", async () => deps.device);

  app.get("/sync/outbox/stats", async () => outboxStats(deps.opened.db));

  app.get("/websites", async () => sites.list());
  app.get<{ Params: { id: string } }>("/websites/:id", async (req, reply) => {
    const w = sites.get(req.params.id);
    return w ?? reply.code(404).send({ error: "not_found" });
  });
  app.post("/websites", async (req, reply) => reply.code(201).send(sites.create(websiteCreate.parse(req.body))));
  app.patch<{ Params: { id: string } }>("/websites/:id", async (req) => sites.update(req.params.id, websitePatch.parse(req.body)));
  app.delete<{ Params: { id: string } }>("/websites/:id", async (req, reply) => {
    sites.remove(req.params.id);
    return reply.code(204).send();
  });

  app.get("/security/status", async () => ({ syncKeySet: await deps.vault.hasSyncKey() }));
  app.post("/security/sync-passphrase", async (req) => {
    const body = passphraseBody.parse(req.body);
    const r = await deps.vault.setSyncPassphrase(body.passphrase, body.salt);
    return { recoveryCode: r.recoveryCode, salt: r.saltB64 };
  });

  // --- Updates (R13). The GitHub token lives in the Vault; only the Rust shell can read it back.
  const UPDATE_SECRET = ["app", "updates", "github_token"] as const;
  const updateToken = () => deps.vault.getSecret(...UPDATE_SECRET) || null;
  app.get("/updates/settings", async () => ({ repo: deps.config.updateRepo ?? "", tokenSet: updateToken() !== null }));
  app.put("/updates/token", async (req) => {
    const { token } = updateTokenBody.parse(req.body);
    deps.vault.putSecret(...UPDATE_SECRET, token);
    return { tokenSet: token.length > 0 };
  });
  app.get("/internal/update-source", async (req, reply) => {
    if (!deps.config.supervisorToken || !tokenOk(deps.config.supervisorToken, req.headers["x-supervisor-token"])) {
      return reply.code(403).send({ error: "forbidden" });
    }
    const token = updateToken();
    try {
      const src = await findUpdateSource({
        apiBase: deps.config.githubApiBase ?? "https://api.github.com",
        repo: deps.config.updateRepo ?? "",
        token,
        fetchImpl: deps.fetchImpl,
      });
      return { source: src, authorization: src && token ? `Bearer ${token}` : null };
    } catch (e) {
      if (e instanceof GithubError) {
        deps.logger.warn({ kind: e.kind, msg: e.message }, "update lookup failed");
        return reply.code(502).send({ error: `github_${e.kind}` });
      }
      throw e;
    }
  });

  return app;
}
