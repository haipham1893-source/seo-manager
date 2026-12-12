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
  conflict: "Mục này đã có trong danh sách.",
  invalid_url: "Địa chỉ website không hợp lệ (cần bắt đầu bằng https:// hoặc http://).",
  invalid_input: "Dữ liệu chưa hợp lệ.",
  unauthorized: "Phiên đăng nhập đã hết, hãy đăng nhập lại.",
  image_import: "Không tải được ảnh này về (nguồn chặn hoặc không phải ảnh). Chọn ảnh khác.",
  bad_image: "Chỉ nhận ảnh jpg, png, webp, gif và tối đa 8 MB.",
  agent_offline: "Máy tính có ảnh này đang tắt hoặc mất mạng, nên không lấy được ảnh gốc. Bật máy lên rồi chọn lại.",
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
    const serverMsg = (body as { message?: string }).message;
    throw new ApiError(res.status, code, MESSAGES[code] ?? ((code.startsWith("wp_") || code.startsWith("gsc_") || code.startsWith("claude_") || code.startsWith("fb_")) && serverMsg ? serverMsg : `Lỗi ${res.status}`));
  }
  return body;
}

export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface Website { id: string; name: string; url: string; notes: string; priority: number; createdAt: string; updatedAt: string }
export interface Issue { code: string; severity: "high" | "medium" | "low"; message: string }
export interface WpSummary {
  websiteId: string; connected: boolean; username: string | null; siteName: string | null; seoPlugin: string | null; lastError: string | null;
  lastCheck: { checkedAt: string; httpStatus: number | null; responseMs: number | null; sslDaysLeft: number | null; error: string | null } | null;
  uptime7d: number | null;
  posts: { total: number; avgScore: number | null; needWork: number; lastSync: string | null };
}
export type WebsiteWithWp = Website & { wp: WpSummary };
export interface PostRow {
  wpId: number; type: string; status: string; title: string; link: string; slug: string; modifiedAt: string;
  wordCount: number; seoTitle: string | null; seoDesc: string | null; score: number; issues: Issue[];
}
export interface GscStatus { configured: boolean; mode: "oauth" | "service_account" | null; oauthClientSet: boolean; oauthClientId: string | null; error: string | null; clientEmail: string | null; properties: string[]; sites: { websiteId: string; name: string; property: string | null }[] }
export interface GscDay { date: string; clicks: number; impressions: number; ctr: number; position: number }
export interface GscSite {
  property: string | null; syncedAt: string | null; daily: GscDay[];
  last28: { clicks: number; impressions: number }; prev28: { clicks: number; impressions: number };
  topQueries: { query: string; clicks: number; impressions: number; ctr: number; position: number }[];
}
export interface KeywordRow { id: string; keyword: string; position: number | null; positionDate: string | null; change7d: number | null; clicks28d: number; impressions28d: number; history: { date: string; position: number }[] }
export interface ArticleImage { wpId: number; url: string; thumb: string; alt: string; credit?: string | null }
export interface LibImage { source: "wp" | "local" | "drive" | "fanpage" | "openverse"; wpId: number | null; url: string; thumb: string; title: string; credit: string | null }
export interface WpMedia { id: number; url: string; thumb: string; alt: string; title: string }
export interface FbPostResult { pageId: string; pageName: string; postId: string | null; error: string | null }
export interface FbPage { pageId: string; name: string; picture: string | null; websiteId: string | null; autoPost: boolean; canPost: boolean }
export interface FbStatus { appSet: boolean; appId: string | null; pages: FbPage[] }
export interface Article {
  id: string; websiteId: string; keyword: string; notes: string; status: "writing" | "ready" | "failed" | "published";
  title: string; slug: string; metaDesc: string; html: string; images: ArticleImage[]; fbText: string; fbPosts: FbPostResult[]; preview: string; score: number | null; issues: Issue[]; error: string | null;
  wpId: number | null; wpStatus: string | null; wpLink: string | null; createdAt: string; updatedAt: string; publishedAt: string | null;
}
export interface SiteOverview {
  id: string; name: string; url: string; up: boolean | null; error: string | null; uptime7d: number | null; wpConnected: boolean;
  posts: number; avgScore: number | null; needWork: number; clicks28: number; clicksPrev28: number; impressions28: number; impressionsPrev28: number;
  position28: number | null; hasGsc: boolean; articlesReady: number; published30d: number; keywords: number;
}
export interface Opportunity { websiteId: string; site: string; query: string; impressions: number; clicks: number; position: number; tracked: boolean }
export interface Overview {
  sites: SiteOverview[];
  totals: { posts: number; needWork: number; clicks28: number; clicksPrev28: number; impressions28: number; impressionsPrev28: number; articlesReady: number; published30d: number; keywords: number; avgScore: number | null; down: number };
  opportunities: Opportunity[];
}
export interface SystemInfo { version: string; schemaVersion: number; changeLog: { total: number } }
export interface AuthState { setUp: boolean; user: { username: string } | null }

export interface LocalAgent { id: string; name: string; computer: string; folder: string; lastSeen: string | null; createdAt: string; images: number; thumbs: number; online: boolean }
