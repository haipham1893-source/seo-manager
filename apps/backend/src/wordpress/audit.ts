/**
 * On-page SEO audit of one WordPress post (pure function, no network).
 * Rules are deliberately simple and explainable; each failed rule costs points and adds a Vietnamese hint.
 */
export interface AuditInput {
  title: string;
  seoTitle: string | null;
  seoDesc: string | null;
  html: string;
  slug: string;
  siteHost: string;
}

export interface Issue {
  code: string;
  severity: "high" | "medium" | "low";
  message: string;
}

export interface AuditResult {
  score: number;
  wordCount: number;
  issues: Issue[];
}

const PENALTY = { high: 20, medium: 10, low: 5 } as const;

export function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function countWords(text: string): number {
  return text ? text.split(" ").filter((w) => /[\p{L}\p{N}]/u.test(w)).length : 0;
}

export function auditPost(p: AuditInput): AuditResult {
  const issues: Issue[] = [];
  const add = (code: string, severity: Issue["severity"], message: string) => issues.push({ code, severity, message });

  const title = (p.seoTitle ?? p.title).trim();
  if (!title) add("title_missing", "high", "Thiếu tiêu đề.");
  else if (title.length < 30) add("title_short", "medium", `Tiêu đề SEO ngắn (${title.length} ký tự, nên 30–65).`);
  else if (title.length > 65) add("title_long", "medium", `Tiêu đề SEO dài (${title.length} ký tự, nên 30–65), Google sẽ cắt bớt.`);

  if (p.seoDesc === null) add("desc_unknown", "low", "Không đọc được mô tả meta (web chưa có Yoast SEO hoặc chưa mở REST).");
  else if (!p.seoDesc.trim()) add("desc_missing", "high", "Thiếu mô tả meta.");
  else if (p.seoDesc.length < 70) add("desc_short", "medium", `Mô tả meta ngắn (${p.seoDesc.length} ký tự, nên 70–160).`);
  else if (p.seoDesc.length > 160) add("desc_long", "low", `Mô tả meta dài (${p.seoDesc.length} ký tự, nên 70–160).`);

  const wordCount = countWords(stripHtml(p.html));
  if (wordCount < 300) add("thin", "high", `Nội dung mỏng (${wordCount} từ, nên từ 600).`);
  else if (wordCount < 600) add("short", "medium", `Nội dung hơi ngắn (${wordCount} từ, nên từ 600).`);

  if (!/<h2[\s>]/i.test(p.html)) add("no_h2", "medium", "Không có tiêu đề phụ H2.");

  const imgs = p.html.match(/<img\b[^>]*>/gi) ?? [];
  const noAlt = imgs.filter((t) => !/\balt\s*=\s*"[^"]+"/i.test(t) && !/\balt\s*=\s*'[^']+'/i.test(t)).length;
  if (noAlt > 0) add("img_alt", "medium", `${noAlt}/${imgs.length} ảnh thiếu alt.`);
  if (imgs.length === 0 && wordCount >= 300) add("no_image", "low", "Bài không có ảnh.");

  const links = [...p.html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]!);
  const internal = links.filter((h) => h.startsWith("/") || hostOf(h) === p.siteHost).length;
  if (internal === 0) add("no_internal_link", "medium", "Không có liên kết nội bộ tới bài khác trên web.");

  if (p.slug.length > 75) add("slug_long", "low", `Đường dẫn dài (${p.slug.length} ký tự).`);
  if (/%[0-9a-f]{2}/i.test(p.slug)) add("slug_encoded", "low", "Đường dẫn có ký tự có dấu (bị mã hóa %xx), nên dùng không dấu.");

  const score = Math.max(0, 100 - issues.reduce((s, i) => s + PENALTY[i.severity], 0));
  return { score, wordCount, issues };
}

function hostOf(u: string): string {
  try {
    return new URL(u).host.replace(/^www\./, "");
  } catch {
    return "";
  }
}
