import { useEffect, useState } from "react";
import { api, errText, type Opportunity, type Overview } from "../api";
import { ScoreBadge } from "./ui";

const nf = new Intl.NumberFormat("vi-VN");

function Delta({ cur, prev }: { cur: number; prev: number }) {
  if (!prev) return null;
  const pct = Math.round(((cur - prev) / prev) * 100);
  if (pct === 0) return <span className="small muted"> 0%</span>;
  return <span className={pct > 0 ? "up-txt" : "down-txt"}> {pct > 0 ? "▲" : "▼"} {Math.abs(pct)}%</span>;
}

/** Cross-site report + keyword opportunities (W18). */
export function OverviewPage({ onOpenSite }: { onOpenSite: (id: string) => void }) {
  const [d, setD] = useState<Overview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<Record<string, string>>({});
  const load = () => api<Overview>("/overview").then(setD).catch((e) => setErr(errText(e)));
  useEffect(() => void load(), []);

  const key = (o: Opportunity) => `${o.websiteId}|${o.query}`;
  const write = async (o: Opportunity) => {
    try {
      await api(`/websites/${o.websiteId}/articles`, { method: "POST", body: JSON.stringify({ keyword: o.query }) });
      setDone((m) => ({ ...m, [key(o)]: "Claude đang viết, xem ở tab Viết bài của web" }));
    } catch (e) {
      setDone((m) => ({ ...m, [key(o)]: errText(e) }));
    }
  };
  const track = async (o: Opportunity) => {
    try {
      await api(`/websites/${o.websiteId}/keywords`, { method: "POST", body: JSON.stringify({ keywords: [o.query] }) });
      setD((x) => x && { ...x, opportunities: x.opportunities.map((y) => (key(y) === key(o) ? { ...y, tracked: true } : y)) });
    } catch (e) {
      setDone((m) => ({ ...m, [key(o)]: errText(e) }));
    }
  };

  if (err) return <div className="error">{err}</div>;
  if (!d) return <p className="muted">Đang tải…</p>;
  const t = d.totals;
  return (
    <>
      <header className="page-head">
        <div>
          <h1>Tổng quan</h1>
          <p className="muted">{d.sites.length} website · Search Console 28 ngày gần nhất so với 28 ngày trước{t.down > 0 && <span className="text-danger"> · {t.down} web đang lỗi</span>}</p>
        </div>
      </header>
      <div className="stats">
        <div className="card stat"><div className="small muted">Click từ Google</div><div className="stat-v">{nf.format(t.clicks28)}<Delta cur={t.clicks28} prev={t.clicksPrev28} /></div></div>
        <div className="card stat"><div className="small muted">Lượt hiển thị</div><div className="stat-v">{nf.format(t.impressions28)}<Delta cur={t.impressions28} prev={t.impressionsPrev28} /></div></div>
        <div className="card stat"><div className="small muted">Điểm SEO trung bình</div><div className="stat-v"><ScoreBadge score={t.avgScore} /></div></div>
        <div className="card stat"><div className="small muted">Bài cần sửa</div><div className="stat-v">{nf.format(t.needWork)} <span className="small muted">/ {nf.format(t.posts)}</span></div></div>
        <div className="card stat"><div className="small muted">Claude đã đăng (30 ngày)</div><div className="stat-v">{t.published30d}{t.articlesReady > 0 && <span className="small muted"> · {t.articlesReady} chờ đăng</span>}</div></div>
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Từng website</h2>
        <table className="table clickable">
          <thead><tr><th>Website</th><th>Trạng thái</th><th className="right">Click 28 ngày</th><th className="right">Hiển thị</th><th className="right">Vị trí TB</th><th className="right">Điểm SEO</th><th className="right">Cần sửa</th><th className="right">Claude đăng</th></tr></thead>
          <tbody>
            {d.sites.map((s) => (
              <tr key={s.id} onClick={() => onOpenSite(s.id)}>
                <td><div className="strong">{s.name}</div><div className="small muted">{s.url.replace(/^https?:\/\//, "").replace(/\/$/, "")}</div></td>
                <td>{s.up === null ? <span className="muted small">Chưa kiểm</span> : s.up ? <span className="status"><span className="dot up" /> Hoạt động</span> : <span className="status text-danger"><span className="dot down" /> {s.error}</span>}{!s.wpConnected && <div className="small muted">Chưa nối WordPress</div>}</td>
                <td className="right">{s.hasGsc ? <>{nf.format(s.clicks28)}<Delta cur={s.clicks28} prev={s.clicksPrev28} /></> : <span className="muted small">Chưa có GSC</span>}</td>
                <td className="right">{s.hasGsc ? nf.format(s.impressions28) : "—"}</td>
                <td className="right">{s.position28 ?? "—"}</td>
                <td className="right"><ScoreBadge score={s.avgScore} /></td>
                <td className="right">{s.needWork}</td>
                <td className="right">{s.published30d}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Cơ hội từ khóa</h2>
        <p className="small muted" style={{ marginTop: -6 }}>Truy vấn Google đã cho web hiện ở vị trí 4–20 (trang 1 cuối hoặc trang 2). Viết thêm một bài nhắm đúng từ khóa thường đẩy lên top nhanh nhất.</p>
        {d.opportunities.length === 0 ? <p className="empty">Chưa có cơ hội nào (cần dữ liệu Search Console).</p> : (
          <table className="table">
            <thead><tr><th>Từ khóa</th><th>Website</th><th className="right">Hiển thị</th><th className="right">Click</th><th className="right">Vị trí</th><th></th></tr></thead>
            <tbody>
              {d.opportunities.map((o) => (
                <tr key={key(o)}>
                  <td className="strong">{o.query}</td>
                  <td className="small">{o.site}</td>
                  <td className="right">{nf.format(o.impressions)}</td>
                  <td className="right">{o.clicks}</td>
                  <td className="right"><span className={`pos ${o.position <= 10 ? "top10" : ""}`}>{o.position}</span></td>
                  <td className="right">
                    {done[key(o)] ? <span className="small muted">{done[key(o)]}</span> : (
                      <div className="row end">
                        <button className="btn small primary" onClick={() => void write(o)}>Viết bài</button>
                        {!o.tracked ? <button className="btn small" onClick={() => void track(o)}>Theo dõi</button> : <span className="small muted" style={{ alignSelf: "center" }}>Đang theo dõi</span>}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
