import { ClaudeError } from "../claude/runner.js";

export const SYSTEM_PROMPT = `Bạn là biên tập viên SEO tiếng Việt cho website WordPress. Viết bài gốc, chính xác, hữu ích cho người đọc thật, không nhồi từ khóa, không bịa số liệu, không nhắc mình là AI.
Chỉ trả về MỘT đối tượng JSON hợp lệ, không markdown, không giải thích, đúng các trường:
{"title": string (50-60 ký tự, có từ khóa chính), "slug": string (không dấu, gạch ngang, có từ khóa), "metaDescription": string (140-160 ký tự, có từ khóa), "html": string (nội dung bài bằng HTML: đoạn <p>, ít nhất 4 <h2>, có thể <h3>, <ul>; KHÔNG có <h1>, <html>, <body>, <script>, ảnh), "facebookPost": string (bài đăng Fanpage 3-5 câu, mở đầu gây tò mò, 1-3 emoji vừa phải, kết bằng lời mời đọc tiếp, 2-4 hashtag tiếng Việt; KHÔNG chèn link, link sẽ được gắn tự động)}`;

export interface ArticleDraft {
  title: string;
  slug: string;
  metaDescription: string;
  html: string;
  facebookPost: string;
}

export function buildPrompt(p: { siteName: string; siteUrl: string; keyword: string; notes: string; existing: { title: string; link: string }[]; minWords: number }): string {
  const links = p.existing.length
    ? `Các bài sẵn có trên web (chèn 2-4 liên kết nội bộ <a href> tới bài liên quan nhất, dùng đúng URL):\n${p.existing.map((e) => `- ${e.title}: ${e.link}`).join("\n")}`
    : "Web chưa có bài nào để liên kết nội bộ.";
  return [
    `Website: ${p.siteName || p.siteUrl} (${p.siteUrl})`,
    `Từ khóa chính: ${p.keyword}`,
    p.notes ? `Yêu cầu thêm của chủ web: ${p.notes}` : "",
    `Độ dài: khoảng ${p.minWords}-${p.minWords + 600} từ.`,
    links,
    "Trả về JSON như đã dặn.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Accepts the JSON even when wrapped in a code fence or surrounded by text. */
export function parseDraft(text: string): ArticleDraft {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new ClaudeError("bad_output", "no JSON object in Claude's answer");
  let j: Partial<ArticleDraft>;
  try {
    j = JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new ClaudeError("bad_output", "Claude's answer is not valid JSON");
  }
  if (!j.title || !j.html) throw new ClaudeError("bad_output", "Claude's answer misses title or html");
  return {
    title: String(j.title).trim(),
    slug: slugify(String(j.slug || j.title)),
    metaDescription: String(j.metaDescription ?? "").trim(),
    html: sanitizeHtml(String(j.html)),
    facebookPost: String(j.facebookPost ?? "").replace(/https?:\/\/\S+/g, "").trim().slice(0, 2000),
  };
}

export function slugify(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

/** Drops script/style/iframe and inline event handlers; WordPress also filters on save. */
export function sanitizeHtml(html: string): string {
  return html
    .replace(/<(script|style|iframe|object|embed)[\s\S]*?<\/\1>/gi, "")
    .replace(/<(script|style|iframe|object|embed)[^>]*\/?>/gi, "")
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/<\/?h1[^>]*>/gi, (t) => t.replace(/h1/i, "h2"))
    .trim();
}

export interface ArticleImage {
  wpId: number;
  url: string;
  thumb: string;
  alt: string;
  /** Licence credit shown under the image (W21). */
  credit?: string | null;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const figure = (im: ArticleImage) =>
  `<figure class="wp-block-image size-large"><img src="${esc(im.url)}" alt="${esc(im.alt)}" class="wp-image-${im.wpId}"/>${im.credit ? `<figcaption>${esc(im.credit)}</figcaption>` : ""}</figure>`;

/**
 * Puts images into the article body: one before the 1st, 3rd, 5th… <h2> (after the intro, then every other section).
 * withFeatured=false when publishing (the theme shows the featured image itself).
 */
export function composeHtml(html: string, images: ArticleImage[], withFeatured: boolean): string {
  const inline = withFeatured ? images : images.slice(1);
  if (!inline.length) return html;
  const parts = html.split(/(?=<h2[\s>])/i);
  let n = 0;
  const out = parts.map((part, i) => (i > 0 && i % 2 === 1 && n < inline.length ? figure(inline[n++]!) + part : part));
  let res = out.join("");
  while (n < inline.length) res += figure(inline[n++]!);
  return res;
}

/** Search terms from a keyword, most specific first: full phrase, then shorter prefixes and suffixes (≥ 2 words). */
export function mediaQueries(keyword: string): string[] {
  const w = keyword.trim().split(/\s+/).filter((x) => !/^\d{4}$/.test(x));
  const out = new Set<string>([w.join(" ")]);
  for (let n = w.length - 1; n >= 2; n--) {
    out.add(w.slice(0, n).join(" "));
    out.add(w.slice(w.length - n).join(" "));
  }
  return [...out].filter(Boolean);
}

export const FB_SYSTEM = "Bạn viết bài đăng Fanpage Facebook tiếng Việt cho website bất động sản. Chỉ trả về đúng nội dung bài đăng, không giải thích, không markdown, không link.";

export function buildFbPrompt(p: { title: string; metaDesc: string; text: string }): string {
  return [
    `Tiêu đề bài: ${p.title}`,
    p.metaDesc ? `Tóm tắt: ${p.metaDesc}` : "",
    `Trích nội dung:\n${p.text.slice(0, 1500)}`,
    "Viết bài đăng Fanpage 3-5 câu: mở đầu gây tò mò, nêu 1-2 ý giá trị nhất, 1-3 emoji vừa phải, kết bằng lời mời đọc tiếp, thêm 2-4 hashtag tiếng Việt. KHÔNG chèn link (link tự gắn).",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function cleanFbText(t: string): string {
  return t.replace(/https?:\/\/\S+/g, "").replace(/^["'`]+|["'`]+$/g, "").trim().slice(0, 2000);
}
