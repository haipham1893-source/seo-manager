import { invoke } from "@tauri-apps/api/core";

export interface BackendInfo {
  port: number;
  token: string;
  deviceId: string;
  restarts: number;
}

let cached: BackendInfo | null = null;

interface BackendStatus {
  info: BackendInfo | null;
  lastError: string | null;
  restarts: number;
  gaveUp: boolean;
  stderrLog: string | null;
}

/**
 * Ask the Rust shell where the sidecar listens. Waits while it (re)starts: the first start after
 * install can be slow while Windows scans node.exe. Fails fast with the real reason if the shell gave up.
 */
export async function backendInfo(force = false): Promise<BackendInfo> {
  if (cached && !force) return cached;
  let last: BackendStatus | null = null;
  for (let i = 0; i < 120; i++) {
    last = await invoke<BackendStatus>("backend_status");
    if (last.info) return (cached = { ...last.info, restarts: last.restarts });
    if (last.gaveUp) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  const why = last?.lastError ? ` Lý do: ${last.lastError}.` : "";
  const where = last?.stderrLog ? ` Nhật ký: ${last.stderrLog} và %APPDATA%\\SeoManager\\logs\\backend.log` : "";
  throw new Error(`Backend chưa khởi động được (đã thử ${last?.restarts ?? 0} lần).${why}${where}`);
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const call = async (info: BackendInfo) =>
    fetch(`http://127.0.0.1:${info.port}${path}`, {
      ...init,
      headers: { "content-type": "application/json", "x-app-token": info.token, ...(init.headers ?? {}) },
    });
  let res: Response;
  try {
    res = await call(await backendInfo());
  } catch {
    // Sidecar may have restarted on a new port.
    res = await call(await backendInfo(true));
  }
  if (res.status === 204) return undefined as T;
  const body = (await res.json()) as T & { error?: string; message?: string };
  if (!res.ok) throw new Error(body.message ?? body.error ?? `HTTP ${res.status}`);
  return body;
}
