export class ApiError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message);
  }
}

const MESSAGES: Record<string, string> = {
  bad_credentials: "Sai tên đăng nhập hoặc mật khẩu.",
  locked: "Sai quá nhiều lần. Thử lại sau 15 phút.",
  bad_setup_code: "Mã thiết lập không đúng.",
  already_set_up: "Tài khoản quản trị đã được tạo.",
  weak_password: "Mật khẩu cần ít nhất 10 ký tự.",
  conflict: "Website này đã có trong danh sách.",
  invalid_url: "Địa chỉ website không hợp lệ (cần bắt đầu bằng https:// hoặc http://).",
  invalid_input: "Dữ liệu chưa hợp lệ.",
  unauthorized: "Phiên đăng nhập đã hết, hãy đăng nhập lại.",
};

/** Same-origin API call; the session cookie is sent automatically. */
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...(init.headers ?? {}) },
  });
  if (res.status === 204) return undefined as T;
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    const code = body.error ?? `http_${res.status}`;
    if (res.status === 401 && code === "unauthorized") window.dispatchEvent(new Event("seo:logged-out"));
    throw new ApiError(res.status, code, MESSAGES[code] ?? `Lỗi ${res.status}`);
  }
  return body;
}

export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface Website { id: string; name: string; url: string; notes: string; priority: number; createdAt: string; updatedAt: string }
export interface SystemInfo { version: string; schemaVersion: number; changeLog: { total: number } }
export interface AuthState { setUp: boolean; user: { username: string } | null }
