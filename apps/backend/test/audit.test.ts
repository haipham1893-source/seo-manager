import { describe, expect, it } from "vitest";
import { auditPost, countWords, stripHtml } from "../src/wordpress/audit.js";

const words = (n: number) => Array.from({ length: n }, (_, i) => `từ${i}`).join(" ");
const good = {
  title: "Bán nhà mặt phố Quận 7 giá tốt, sổ hồng chính chủ 2026",
  seoTitle: null,
  seoDesc: "Danh sách nhà mặt phố Quận 7 đang bán, giá từ 8 tỷ, sổ hồng riêng, pháp lý rõ ràng, hỗ trợ vay ngân hàng.",
  html: `<h2>Tổng quan</h2><p>${words(700)}</p><img src="a.jpg" alt="Nhà mặt phố"><a href="https://nhadat.vn/quan-7">Quận 7</a>`,
  slug: "ban-nha-mat-pho-quan-7",
  siteHost: "nhadat.vn",
};

describe("SEO audit", () => {
  it("a well-formed post scores 100", () => {
    const r = auditPost(good);
    expect(r.issues).toEqual([]);
    expect(r.score).toBe(100);
    expect(r.wordCount).toBeGreaterThan(700);
  });

  it("flags the usual problems with Vietnamese hints", () => {
    const r = auditPost({ ...good, title: "Nhà đẹp", seoDesc: "", html: `<p>${words(120)}</p><img src="x.jpg"><img src="y.jpg" alt="">`, slug: "nh%c3%a0-%c4%91%e1%ba%b9p" });
    const codes = r.issues.map((i) => i.code).sort();
    expect(codes).toEqual(["desc_missing", "img_alt", "no_h2", "no_internal_link", "slug_encoded", "thin", "title_short"].sort());
    expect(r.issues.find((i) => i.code === "img_alt")!.message).toBe("2/2 ảnh thiếu alt.");
    expect(r.score).toBeLessThan(30);
  });

  it("unknown meta description (no Yoast) is a small note, not a failure", () => {
    const r = auditPost({ ...good, seoDesc: null });
    expect(r.issues.map((i) => i.code)).toEqual(["desc_unknown"]);
    expect(r.score).toBe(95);
  });

  it("counts Vietnamese words and strips markup", () => {
    expect(stripHtml("<p>Xin&nbsp;chào <b>bạn</b></p><script>x()</script>")).toBe("Xin chào bạn");
    expect(countWords("Xin chào bạn — 2026")).toBe(4);
  });
});
