import { invoke } from "@tauri-apps/api/core";

export interface BackendInfo {
  port: number;
  token: string;
  deviceId: string;
  restarts: number;
}

let cached: BackendInfo | null = null;

/** Ask the Rust shell where the sidecar listens. Retries while the sidecar is (re)starting. */
export async function backendInfo(force = false): Promise<BackendInfo> {
  if (cached && !force) return cached;
  for (let i = 0; i < 50; i++) {
    const info = await invoke<BackendInfo | null>("backend_info");
    if (info) return (cached = info);
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("Backend chưa khởi động được");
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
