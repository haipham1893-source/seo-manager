import fs from "node:fs";
import path from "node:path";
import cookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyRequest } from "fastify";
import type { Logger } from "pino";
import { z } from "zod";
import { Auth, AuthError } from "./auth.js";
import type { AppConfig } from "./config.js";
import type { OpenedDb } from "./db/client.js";
import { SCHEMA_VERSION } from "./db/migrations.js";
import { ConflictError, NotFoundError, WebsitesRepo } from "./repos/websites.js";
import type { Vault } from "./security/vault.js";
import type { DeviceInfo } from "./sync/device.js";
import { outboxStats, SyncWriter } from "./sync/outbox.js";
import { WpError } from "./wordpress/client.js";
import type { SslChecker } from "./wordpress/health.js";
import { WordPressService } from "./wordpress/service.js";
import { GscError } from "./gsc/google.js";
import { GscService } from "./gsc/service.js";
import { ClaudeError, CliClaudeRunner, type ClaudeRunner } from "./claude/runner.js";
import { BadImageError, CLAUDE_MESSAGES, WriterService } from "./writer/service.js";
import { OverviewService } from "./reports/overview.js";
import { FB_MESSAGES, FacebookService } from "./facebook/service.js";
import { FbError } from "./facebook/graph.js";
import { ImageLibrary, SOURCE_IDS, type SourceId } from "./images/library.js";
import { DriveImages } from "./images/drive.js";
import { AgentOfflineError, LocalAgents, type AgentRow } from "./agent/service.js";
import { agentInstaller, scriptSha } from "./agent/installer.js";

export interface AppDeps {
  config: Pick<AppConfig, "appVersion" | "publicDir" | "cookieSecure" | "sessionDays" | "loginMaxFails" | "loginWindowMinutes" | "fastKdf" | "fbGraphVersion" | "driveFolderName" | "thumbDir">;
  opened: OpenedDb;
  device: DeviceInfo;
  vault: Vault;
  logger: Logger;
  now?: () => number;
  /** Setup code kept in the secret store until the admin exists (see main.ts). */
  setupCode?: string | null;
  /** Injected in tests to fake WordPress and TLS. */
  fetchImpl?: typeof fetch;
  ssl?: SslChecker;
  /** Injected in tests to fake Claude. */
  claude?: ClaudeRunner;
}

const websiteCreate = z.object({
  name: z.string().trim().min(1).max(200),
  url: z.string().trim().min(1).max(500),
  notes: z.string().max(5000).optional(),
  priority: z.number().int().min(1).max(3).optional(),
});
const websitePatch = websiteCreate.partial();
const loginBody = z.object({ username: z.string().trim().min(1).max(100), password: z.string().min(1).max(500) });
const setupBody = loginBody.extend({ code: z.string().trim().min(1).max(100) });
const wpConnectBody = z.object({ username: z.string().trim().min(1).max(200), appPassword: z.string().trim().min(8).max(200) });
const gscKeyBody = z.object({ json: z.string().min(50).max(20000) });
const oauthClientBody = z.object({ clientId: z.string().trim().min(10).max(300), clientSecret: z.string().trim().min(5).max(300) });
const keywordsBody = z.object({ keywords: z.array(z.string().trim().min(1).max(200)).min(1).max(500) });
const claudeTokenBody = z.object({ token: z.string().trim().min(20).max(2000) });
const articleBody = z.object({ keyword: z.string().trim().min(2).max(200), notes: z.string().max(2000).optional() });
const articleImage = z.object({ wpId: z.number().int().positive(), url: z.string().url().max(2000), thumb: z.string().max(2000), alt: z.string().max(300), credit: z.string().max(300).nullable().optional() });
const importBody = z.object({ source: z.enum(["wp", "local", "drive", "fanpage", "openverse"]), url: z.string().max(2000).refine((u) => /^(https:\/\/|drive:|local:)/.test(u)), thumb: z.string().max(2000), title: z.string().max(300).default(""), credit: z.string().max(300).nullable(), alt: z.string().max(300) });
const articlePatch = z.object({ title: z.string().max(300).optional(), slug: z.string().max(200).optional(), metaDesc: z.string().max(500).optional(), html: z.string().max(400_000).optional(), images: z.array(articleImage).max(10).optional(), fbText: z.string().max(2000).optional() });
const fbConnectBody = z.object({ appId: z.string().trim().min(5).max(30), appSecret: z.string().trim().min(10).max(100), userToken: z.string().trim().min(20).max(1000) });
const fbPageBody = z.object({ websiteId: z.string().nullable().optional(), autoPost: z.boolean().optional() });
const uploadBody = z.object({ filename: z.string().min(1).max(200), mime: z.string().max(50), dataBase64: z.string().min(10), alt: z.string().max(300).default("") });
const publishBody = z.object({ status: z.enum(["draft", "publish"]) });
const agentNameBody = z.object({ name: z.string().trim().min(1).max(60) });
const agentHelloBody = z.object({ folder: z.string().max(500), computer: z.string().max(100).default(""), scriptSha: z.string().max(100).optional() });
const agentSyncBody = z.object({ files: z.array(z.object({ path: z.string().min(1).max(500), size: z.number().int().nonnegative(), mtime: z.string().max(40) })).max(50_000) });
const agentThumbsBody = z.object({ items: z.array(z.object({ path: z.string().min(1).max(500), dataBase64: z.string().min(10).max(400_000) })).max(50) });
const agentResultBody = z.union([z.object({ mime: z.string().max(50), dataBase64: z.string().min(10) }), z.object({ error: z.string().max(500) })]);
const passwordBody = z.object({ oldPassword: z.string().min(1).max(500), newPassword: z.string().min(1).max(500) });

export const SESSION_COOKIE = "seo_session";
// /api/gsc/oauth/callback is a top-level redirect from Google: the SameSite=Strict cookie is not sent, the single-use state protects it.
const PUBLIC_API = new Set(["/api/health", "/api/auth/state", "/api/auth/login", "/api/auth/setup", "/api/gsc/oauth/callback"]);

const AUTH_STATUS: Record<AuthError["code"], number> = {
  bad_credentials: 401,
  locked: 429,
  bad_setup_code: 403,
  already_set_up: 409,
  weak_password: 400,
};

const GSC_MESSAGES: Record<GscError["code"], string> = {
  bad_key: "File khóa không đúng. Cần file JSON của service account tải từ Google Cloud.",
  auth: "Google từ chối, hoặc Search Console chưa được thiết lập.",
  bad_client: "Client ID / Client secret không đúng. Cần OAuth client loại \"Web application\" (Client ID kết thúc bằng .apps.googleusercontent.com).",
  revoked: "Quyền truy cập Google đã bị thu hồi hoặc hết hạn. Bấm \"Đăng nhập Google\" lại.",
  forbidden: "Tài khoản này chưa có quyền xem thuộc tính Search Console này.",
  unreachable: "Không kết nối được tới Google.",
  bad_response: "Google trả về lỗi không mong đợi.",
};

const WP_MESSAGES: Record<WpError["code"], string> = {
  unreachable: "Không kết nối được tới website.",
  not_wordpress: "Không thấy WordPress REST API ở địa chỉ này (web không phải WordPress, hoặc REST bị chặn).",
  auth: "Website chưa kết nối WordPress hoặc thông tin đăng nhập không còn đúng.",
  auth_user: "WordPress báo KHÔNG CÓ tên đăng nhập này. Dùng đúng tên đăng nhập (hoặc email) của tài khoản đã tạo mật khẩu ứng dụng, không dùng tên hiển thị.",
  auth_password: "WordPress báo SAI MẬT KHẨU ỨNG DỤNG. Dán dãy 24 ký tự WordPress hiện ra lúc tạo (không phải mật khẩu đăng nhập, không phải tên \"web manager\"). Nếu không chắc, xóa và tạo mật khẩu ứng dụng mới.",
  auth_header: "Website KHÔNG NHẬN được thông tin đăng nhập: hosting đang chặn header Authorization. Cách sửa: thêm dòng  SetEnvIf Authorization \"(.*)\" HTTP_AUTHORIZATION=$1  vào đầu file .htaccess của web (hoặc nhờ bên hosting bật), rồi bấm kết nối lại.",
  app_passwords_off: "Website đang TẮT Application Passwords (thường do plugin bảo mật như Wordfence, iThemes/Solid Security, hoặc web chưa có HTTPS). Bật lại trong plugin bảo mật rồi kết nối lại.",
  blocked: "Tường lửa hoặc plugin bảo mật của website chặn REST API (lỗi 401/403 không phải của WordPress). Cho phép /wp-json/ trong plugin bảo mật hoặc Cloudflare rồi thử lại.",
  forbidden: "Tài khoản này không có quyền sửa bài viết.",
  bad_response: "WordPress trả về lỗi không mong đợi.",
};

declare module "fastify" {
  interface FastifyRequest {
    user: { userId: string; username: string } | null;
    agent: AgentRow | null;
  }
}

export function buildApp(deps: AppDeps) {
  // trustProxy: the reverse proxy on the VPS sets X-Forwarded-For; needed for per-IP login limits.
  const app = Fastify({ loggerInstance: deps.logger, bodyLimit: 1024 * 1024, trustProxy: true });
  const writer = new SyncWriter(deps.opened.db, deps.device.deviceId, deps.now);
  const sites = new WebsitesRepo(deps.opened.db, writer);
  const auth = new Auth(deps.opened.db, {
    sessionDays: deps.config.sessionDays,
    maxFails: deps.config.loginMaxFails,
    windowMinutes: deps.config.loginWindowMinutes,
    fastKdf: deps.config.fastKdf,
    now: deps.now,
  }, deps.setupCode);

  const wp = new WordPressService(deps.opened.sqlite, sites, deps.vault, deps.logger, { fetchImpl: deps.fetchImpl, ssl: deps.ssl, now: deps.now });

  const gsc = new GscService(deps.opened.sqlite, sites, deps.vault, deps.logger, { fetchImpl: deps.fetchImpl, now: deps.now });

  const fb = new FacebookService(deps.opened.sqlite, sites, deps.vault, deps.logger, { version: deps.config.fbGraphVersion, fetchImpl: deps.fetchImpl, now: deps.now });
  const drive = new DriveImages(() => gsc.googleAccessToken(), deps.config.driveFolderName, deps.logger, deps.fetchImpl);
  const agents = new LocalAgents(deps.opened.sqlite, deps.config.thumbDir, deps.logger, deps.now);
  const images = new ImageLibrary(wp, fb, drive, agents, deps.logger, deps.fetchImpl);
  const writerSvc = new WriterService(deps.opened.sqlite, sites, deps.vault, wp, deps.claude ?? new CliClaudeRunner(), deps.logger, { now: deps.now, fb, images });

  const overview = new OverviewService(deps.opened.sqlite, sites, wp, deps.now);

  void app.register(cookie);
  app.decorateRequest("user", null);
  app.decorateRequest("agent", null);

  app.addHook("onRequest", async (req: FastifyRequest, reply) => {
    if (!req.url.startsWith("/api/")) return;
    req.user = auth.verify(req.cookies[SESSION_COOKIE]);
    const pathOnly = req.url.split("?")[0]!;
    // The image agent on the boss's computers authenticates with its own token (W23, D16).
    if (pathOnly.startsWith("/api/agent/")) {
      const h = req.headers["x-agent-token"];
      req.agent = agents.auth(typeof h === "string" ? h : undefined);
      if (!req.agent) return reply.code(401).send({ error: "unauthorized" });
      return;
    }
    if (!req.user && !PUBLIC_API.has(pathOnly)) return reply.code(401).send({ error: "unauthorized" });
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof z.ZodError) return reply.code(400).send({ error: "invalid_input", issues: err.issues });
    if (err instanceof AuthError) return reply.code(AUTH_STATUS[err.code]).send({ error: err.code });
    if (err instanceof GscError) return reply.code(422).send({ error: `gsc_${err.code}`, message: GSC_MESSAGES[err.code] });
    if (err instanceof ClaudeError) return reply.code(422).send({ error: `claude_${err.code}`, message: CLAUDE_MESSAGES[err.code] });
    if (err instanceof FbError) return reply.code(422).send({ error: `fb_${err.code}`, message: FB_MESSAGES[err.code] });
    if (err instanceof AgentOfflineError) return reply.code(422).send({ error: "agent_offline" });
    if (err instanceof BadImageError) return reply.code(400).send({ error: "bad_image" });
    if (err instanceof WpError) return reply.code(422).send({ error: `wp_${err.code}`, message: WP_MESSAGES[err.code] });
    if (err instanceof NotFoundError) return reply.code(404).send({ error: "not_found", message: err.message });
    if (err instanceof ConflictError) return reply.code(409).send({ error: "conflict", message: err.message });
    if (err instanceof TypeError && /URL/i.test(err.message)) return reply.code(400).send({ error: "invalid_url" });
    if (err instanceof Error && /URL must/.test(err.message)) return reply.code(400).send({ error: "invalid_url", message: err.message });
    deps.logger.error({ err }, "request failed");
    return reply.code(500).send({ error: "internal" });
  });

  const cookieOpts = {
    path: "/",
    httpOnly: true,
    secure: deps.config.cookieSecure,
    sameSite: "strict" as const,
    maxAge: deps.config.sessionDays * 86_400,
  };

  // --- Auth (W3, W4)
  app.get("/api/auth/state", async (req) => ({ setUp: auth.hasAdmin(), user: req.user ? { username: req.user.username } : null }));
  app.post("/api/auth/setup", async (req, reply) => {
    const b = setupBody.parse(req.body);
    auth.setup(b.code, b.username, b.password);
    const token = auth.login(b.username, b.password, req.ip, req.headers["user-agent"]);
    deps.logger.info({ username: b.username }, "admin account created");
    return reply.setCookie(SESSION_COOKIE, token, cookieOpts).send({ ok: true });
  });
  app.post("/api/auth/login", async (req, reply) => {
    const b = loginBody.parse(req.body);
    try {
      const token = auth.login(b.username, b.password, req.ip, req.headers["user-agent"]);
      return reply.setCookie(SESSION_COOKIE, token, cookieOpts).send({ ok: true });
    } catch (e) {
      if (e instanceof AuthError) deps.logger.warn({ ip: req.ip, reason: e.code }, "login failed");
      throw e;
    }
  });
  app.post("/api/auth/logout", async (req, reply) => {
    auth.logout(req.cookies[SESSION_COOKIE]);
    return reply.clearCookie(SESSION_COOKIE, { path: "/" }).send({ ok: true });
  });
  app.post("/api/auth/password", async (req, reply) => {
    const b = passwordBody.parse(req.body);
    auth.changePassword(req.user!.userId, b.oldPassword, b.newPassword);
    return reply.clearCookie(SESSION_COOKIE, { path: "/" }).send({ ok: true });
  });

  // --- System
  app.get("/api/health", async () => ({ ok: true, version: deps.config.appVersion, schemaVersion: SCHEMA_VERSION }));
  app.get("/api/system", async () => ({
    version: deps.config.appVersion,
    schemaVersion: SCHEMA_VERSION,
    changeLog: outboxStats(deps.opened.db),
  }));

  // --- Websites (W5)
  app.get("/api/websites", async () => sites.list());
  app.get<{ Params: { id: string } }>("/api/websites/:id", async (req, reply) => {
    const w = sites.get(req.params.id);
    return w ?? reply.code(404).send({ error: "not_found" });
  });
  app.post("/api/websites", async (req, reply) => reply.code(201).send(sites.create(websiteCreate.parse(req.body))));
  app.patch<{ Params: { id: string } }>("/api/websites/:id", async (req) => sites.update(req.params.id, websitePatch.parse(req.body)));
  app.delete<{ Params: { id: string } }>("/api/websites/:id", async (req, reply) => {
    sites.remove(req.params.id);
    return reply.code(204).send();
  });

  // --- WordPress (phase 2W)
  app.get("/api/websites-summary", async () => sites.list().map((s) => ({ ...s, wp: wp.summary(s.id) })));
  app.get<{ Params: { id: string } }>("/api/websites/:id/wp", async (req) => wp.summary(req.params.id));
  app.post<{ Params: { id: string } }>("/api/websites/:id/wp/connect", async (req) => {
    const b = wpConnectBody.parse(req.body);
    return wp.connect(req.params.id, b.username, b.appPassword);
  });
  app.delete<{ Params: { id: string } }>("/api/websites/:id/wp", async (req, reply) => {
    wp.disconnect(req.params.id);
    return reply.code(204).send();
  });
  app.post<{ Params: { id: string } }>("/api/websites/:id/check", async (req) => wp.check(req.params.id));
  app.post<{ Params: { id: string } }>("/api/websites/:id/wp/sync", async (req) => wp.syncPosts(req.params.id));
  app.get<{ Params: { id: string } }>("/api/websites/:id/posts", async (req) => wp.posts(req.params.id));

  // --- Search Console + keywords (T11, T12)
  app.get("/api/gsc/status", async () => gsc.status());
  app.put("/api/gsc/key", async (req) => gsc.setKey(gscKeyBody.parse(req.body).json));
  app.delete("/api/gsc/key", async (_req, reply) => {
    gsc.removeKey();
    return reply.code(204).send();
  });
  app.post("/api/gsc/sync", async () => gsc.syncAll());
  // Google sign-in for Search Console (D14). Redirect URI = this site's origin, shown in Settings for Google Cloud.
  const redirectUri = (req: FastifyRequest) => `${req.protocol}://${req.host}/api/gsc/oauth/callback`;
  app.put("/api/gsc/oauth/client", async (req, reply) => {
    const b = oauthClientBody.parse(req.body);
    gsc.setOAuthClient(b.clientId, b.clientSecret);
    return reply.code(204).send();
  });
  app.post("/api/gsc/oauth/start", async (req) => gsc.oauthStart(redirectUri(req)));
  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>("/api/gsc/oauth/callback", async (req, reply) => {
    const q = req.query;
    if (q.error || !q.code || !q.state) return reply.redirect(`/settings?gsc=${encodeURIComponent(q.error ?? "cancelled")}`);
    try {
      await gsc.oauthCallback(q.code, q.state);
      return reply.redirect("/settings?gsc=ok");
    } catch (e) {
      deps.logger.warn({ err: e instanceof Error ? e.message : String(e) }, "google sign-in failed");
      return reply.redirect(`/settings?gsc=${e instanceof GscError ? e.code : "failed"}`);
    }
  });
  app.delete("/api/gsc/oauth", async (_req, reply) => {
    gsc.removeOAuth();
    return reply.code(204).send();
  });
  app.get<{ Params: { id: string } }>("/api/websites/:id/gsc", async (req) => gsc.siteData(req.params.id));
  app.get<{ Params: { id: string } }>("/api/websites/:id/keywords", async (req) => gsc.keywords(req.params.id));
  app.post<{ Params: { id: string } }>("/api/websites/:id/keywords", async (req, reply) =>
    reply.code(201).send({ added: gsc.addKeywords(req.params.id, keywordsBody.parse(req.body).keywords) }));
  app.delete<{ Params: { id: string; kid: string } }>("/api/websites/:id/keywords/:kid", async (req, reply) => {
    gsc.removeKeyword(req.params.id, req.params.kid);
    return reply.code(204).send();
  });

  // --- Facebook Pages (W20)
  app.get("/api/fb/status", async () => fb.status());
  app.put("/api/fb/connect", async (req) => {
    const b = fbConnectBody.parse(req.body);
    return fb.connect(b.appId, b.appSecret, b.userToken);
  });
  app.patch<{ Params: { pid: string } }>("/api/fb/pages/:pid", async (req) => fb.setPage(req.params.pid, fbPageBody.parse(req.body)));
  app.delete("/api/fb", async (_req, reply) => {
    fb.disconnect();
    return reply.code(204).send();
  });
  app.post<{ Params: { id: string; aid: string } }>("/api/websites/:id/articles/:aid/fb-text", async (req) => writerSvc.writeFbText(req.params.id, req.params.aid));
  app.post<{ Params: { id: string; aid: string } }>("/api/websites/:id/articles/:aid/facebook", async (req) => writerSvc.shareOnFacebook(req.params.id, req.params.aid));

  // --- Report (W18)
  app.get("/api/overview", async () => overview.overview());

  // --- Claude writes articles, published as new WordPress posts (T13, W15–W17)
  app.get("/api/claude/status", async () => writerSvc.status());
  app.put("/api/claude/token", async (req) => writerSvc.setToken(claudeTokenBody.parse(req.body).token));
  app.delete("/api/claude/token", async (_req, reply) => {
    writerSvc.removeToken();
    return reply.code(204).send();
  });
  app.post("/api/claude/test", async () => writerSvc.test());
  type AP = { Params: { id: string; aid: string } };
  app.get<{ Params: { id: string } }>("/api/websites/:id/articles", async (req) => writerSvc.list(req.params.id));
  app.post<{ Params: { id: string } }>("/api/websites/:id/articles", async (req, reply) => {
    const b = articleBody.parse(req.body);
    return reply.code(202).send(writerSvc.create(req.params.id, b.keyword, b.notes ?? ""));
  });
  app.get<AP>("/api/websites/:id/articles/:aid", async (req) => writerSvc.get(req.params.id, req.params.aid));
  app.patch<AP>("/api/websites/:id/articles/:aid", async (req) => writerSvc.update(req.params.id, req.params.aid, articlePatch.parse(req.body)));
  app.post<AP>("/api/websites/:id/articles/:aid/rewrite", async (req, reply) => reply.code(202).send(writerSvc.rewrite(req.params.id, req.params.aid)));
  app.post<AP>("/api/websites/:id/articles/:aid/publish", async (req) =>
    writerSvc.publish(req.params.id, req.params.aid, publishBody.parse(req.body).status));
  app.get<{ Params: { id: string }; Querystring: { q?: string } }>("/api/websites/:id/media", async (req) =>
    writerSvc.searchMedia(req.params.id, String(req.query.q ?? "").slice(0, 100)));
  app.post<{ Params: { id: string } }>("/api/websites/:id/media", { bodyLimit: 12 * 1024 * 1024 }, async (req, reply) =>
    reply.code(201).send(await writerSvc.uploadMedia(req.params.id, uploadBody.parse(req.body))));
  // Image library, several sources (W21)
  app.get<{ Params: { id: string }; Querystring: { q?: string; source?: string } }>("/api/websites/:id/images", async (req) => {
    if (!sites.get(req.params.id)) throw new NotFoundError("website not found");
    const source = (SOURCE_IDS as string[]).includes(String(req.query.source)) ? (req.query.source as SourceId) : "wp";
    return images.search(req.params.id, String(req.query.q ?? "").slice(0, 100), source);
  });
  app.post<{ Params: { id: string } }>("/api/websites/:id/images/import", async (req, reply) => {
    const b = importBody.parse(req.body);
    try {
      const m = await images.importImage(req.params.id, { source: b.source, wpId: null, url: b.url, thumb: b.thumb, title: b.title, credit: b.credit }, b.alt);
      return { wpId: m.wpId, url: m.url, thumb: m.thumb, alt: b.alt, credit: m.credit };
    } catch (e) {
      if (e instanceof WpError || e instanceof NotFoundError || e instanceof AgentOfflineError) throw e;
      deps.logger.warn({ err: e instanceof Error ? e.message : String(e) }, "image import failed");
      return reply.code(422).send({ error: "image_import" });
    }
  });
  app.get("/api/drive/status", async () => ({ ready: gsc.driveReady(), folder: deps.config.driveFolderName, files: gsc.driveReady() ? (await drive.files().catch(() => [])).length : 0 }));
  app.get<{ Params: { fid: string } }>("/api/drive/thumb/:fid", async (req, reply) => {
    const t = await drive.thumbnail(req.params.fid).catch(() => null);
    if (!t) return reply.code(404).send({ error: "not_found" });
    return reply.header("content-type", t.mime).header("cache-control", "private, max-age=3600").send(t.data);
  });
  // --- Image agent on the boss's computers (W23)
  const publicScript = () => (deps.config.publicDir ? path.join(deps.config.publicDir, "agent.ps1") : "");
  app.get("/api/agents", async () => agents.list());
  app.post("/api/agents/installer", async (req, reply) => {
    const { name } = agentNameBody.parse(req.body);
    const { id, token } = agents.create(name);
    deps.logger.info({ agentId: id, name }, "image agent created");
    const server = `${req.protocol}://${req.host}`;
    return reply
      .header("content-type", "application/octet-stream")
      .header("content-disposition", 'attachment; filename="SeoManagerAnh.cmd"')
      .send(agentInstaller(server, token));
  });
  app.delete<{ Params: { aid: string } }>("/api/agents/:aid", async (req, reply) => {
    agents.revoke(req.params.aid);
    return reply.code(204).send();
  });
  app.get<{ Params: { iid: string } }>("/api/local/thumb/:iid", async (req, reply) => {
    const f = agents.thumbPath(req.params.iid);
    if (!fs.existsSync(f)) return reply.code(404).send({ error: "not_found" });
    return reply.header("content-type", "image/jpeg").header("cache-control", "private, max-age=86400").send(fs.readFileSync(f));
  });
  app.post("/api/agent/hello", async (req) => {
    const b = agentHelloBody.parse(req.body);
    agents.hello(req.agent!.id, b);
    return { ok: true, name: req.agent!.name, scriptSha: scriptSha(publicScript()), rescanMinutes: 5 };
  });
  app.post("/api/agent/sync", { bodyLimit: 8 * 1024 * 1024 }, async (req) => agents.sync(req.agent!.id, agentSyncBody.parse(req.body).files));
  app.post("/api/agent/thumbs", { bodyLimit: 8 * 1024 * 1024 }, async (req) => {
    let saved = 0;
    for (const it of agentThumbsBody.parse(req.body).items) if (agents.putThumb(req.agent!.id, it.path, Buffer.from(it.dataBase64, "base64"))) saved++;
    return { saved };
  });
  app.get<{ Querystring: { wait?: string } }>("/api/agent/requests", async (req) => {
    const wait = Math.min(Math.max(Number(req.query.wait ?? 25), 0), 25);
    return { requests: await agents.poll(req.agent!.id, wait * 1000) };
  });
  app.post<{ Params: { rid: string } }>("/api/agent/requests/:rid", { bodyLimit: 12 * 1024 * 1024 }, async (req) => {
    const b = agentResultBody.parse(req.body);
    const ok = agents.complete(req.agent!.id, req.params.rid, "error" in b ? { error: b.error } : { mime: b.mime, data: Buffer.from(b.dataBase64, "base64") });
    return { ok };
  });

  app.delete<AP>("/api/websites/:id/articles/:aid", async (req, reply) => {
    writerSvc.remove(req.params.id, req.params.aid);
    return reply.code(204).send();
  });

  app.all("/api/*", async (_req, reply) => reply.code(404).send({ error: "not_found" }));

  // --- Web UI (same origin as the API: no CORS)
  const dir = deps.config.publicDir;
  if (dir && fs.existsSync(path.join(dir, "index.html"))) {
    void app.register(fastifyStatic, { root: path.resolve(dir), wildcard: false });
    // Single-page app: unknown paths serve index.html.
    app.setNotFoundHandler((req, reply) => {
      if (req.method === "GET" && !req.url.startsWith("/api/")) return reply.sendFile("index.html");
      return reply.code(404).send({ error: "not_found" });
    });
  }

  return { app, auth, wp, gsc, writer: writerSvc, agents };
}
