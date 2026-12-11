import tls from "node:tls";

export interface HealthResult {
  httpStatus: number | null;
  responseMs: number | null;
  sslDaysLeft: number | null;
  error: string | null;
}

export type SslChecker = (host: string) => Promise<number | null>;

/** Days until the TLS certificate of host:443 expires (null if not HTTPS or unreachable). */
export const sslDaysLeft: SslChecker = (host) =>
  new Promise((resolve) => {
    const s = tls.connect({ host, port: 443, servername: host, timeout: 10000 }, () => {
      const cert = s.getPeerCertificate();
      s.end();
      resolve(cert?.valid_to ? Math.floor((Date.parse(cert.valid_to) - Date.now()) / 86_400_000) : null);
    });
    s.on("error", () => resolve(null));
    s.on("timeout", () => {
      s.destroy();
      resolve(null);
    });
  });

export async function checkHealth(url: string, opts: { fetchImpl?: typeof fetch; ssl?: SslChecker } = {}): Promise<HealthResult> {
  const f = opts.fetchImpl ?? fetch;
  const u = new URL(url);
  const started = performance.now();
  let httpStatus: number | null = null;
  let error: string | null = null;
  try {
    const r = await f(u.toString(), { redirect: "follow", signal: AbortSignal.timeout(20000), headers: { "user-agent": "SEO-Manager/1.0 (uptime)" } });
    httpStatus = r.status;
    await r.arrayBuffer().catch(() => undefined);
    if (r.status >= 400) error = `HTTP ${r.status}`;
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const responseMs = httpStatus === null ? null : Math.round(performance.now() - started);
  const ssl = u.protocol === "https:" ? await (opts.ssl ?? sslDaysLeft)(u.hostname) : null;
  return { httpStatus, responseMs, sslDaysLeft: ssl, error };
}
