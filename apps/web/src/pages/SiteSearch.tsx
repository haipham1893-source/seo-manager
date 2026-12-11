import { useCallback, useEffect, useState } from "react";
import { api, errText, type GscSite, type KeywordRow } from "../api";
import { fmtTime } from "./ui";

const fmt = (n: number) => n.toLocaleString("vi-VN");

function Delta({ now, prev }: { now: number; prev: number }) {
  if (!prev) return null;
  const pct = Math.round(((now - prev) / prev) * 100);
  return <span className={pct >= 0 ? "up-txt" : "down-txt"}>{pct >= 0 ? "▲" : "▼"} {Math.abs(pct)}%</span>;
}

/** Tiny SVG line chart (no chart library). */
export function Spark({ values, invert = false, width = 120, height = 32 }: { values: number[]; invert?: boolean; width?: number; height?: number }) {
  if (values.length < 2) return <span className="muted small">—</span>;
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const pts = values.map((v, i) => {
    const y = invert ? ((v - min) / span) * (height - 4) + 2 : height - 2 - ((v - min) / span) * (height - 4);
    return `${(i / (values.length - 1)) * width},${y.toFixed(1)}`;
  });
  return <svg width={width} height={height} className="spark"><polyline points={pts.join(" ")} fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>;
}

function NotSetUp() {
  return (
    <div className="card empty">
      <p>Chưa kết nối Google Search Console.</p>
      <p className="muted small">Vào <b>Cài đặt → Google Search Console</b> để kết nối (làm một lần cho tất cả website).</p>
    </div>
  );
}

export function SearchConsoleTab({ id }: { id: string }) {
  const [d, setD] = useState<GscSite | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => void api<GscSite>(`/websites/${id}/gsc`).then(setD).catch((e) => setErr(errText(e))), [id]);
  if (err) return <div className="error">{err}</div>;
  if (!d) return <div className="muted">Đang tải…</div>;
  if (!d.property) return <NotSetUp />;
  return (
    <>
      <div className="stats">
        <div className="card stat"><div className="muted small">Lượt click 28 ngày</div><div className="stat-v">{fmt(d.last28.clicks)} <Delta now={d.last28.clicks} prev={d.prev28.clicks} /></div></div>
        <div className="card stat"><div className="muted small">Lượt hiển thị 28 ngày</div><div className="stat-v">{fmt(d.last28.impressions)} <Delta now={d.last28.impressions} prev={d.prev28.impressions} /></div></div>
        <div className="card stat"><div className="muted small">Click theo ngày (90 ngày)</div><div className="stat-v brand-c"><Spark values={d.daily.map((x) => x.clicks)} width={160} /></div></div>
        <div className="card stat"><div className="muted small">Thuộc tính</div><div className="small strong">{d.property}</div><div className="muted small">cập nhật {fmtTime(d.syncedAt)}</div></div>
      </div>
      <div className="card">
        <h2>Truy vấn hàng đầu (28 ngày)</h2>
        <table className="table">
          <thead><tr><th>Truy vấn</th><th>Click</th><th>Hiển thị</th><th>CTR</th><th>Vị trí TB</th></tr></thead>
          <tbody>
            {d.topQueries.map((q) => (
              <tr key={q.query}><td>{q.query}</td><td>{fmt(q.clicks)}</td><td>{fmt(q.impressions)}</td><td>{(q.ctr * 100).toFixed(1)}%</td><td>{q.position.toFixed(1)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function KeywordsTab({ id }: { id: string }) {
  const [rows, setRows] = useState<KeywordRow[] | null>(null);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [gscOn, setGscOn] = useState<boolean | null>(null);
  const load = useCallback(async () => {
    setRows(await api<KeywordRow[]>(`/websites/${id}/keywords`));
    setGscOn(!!(await api<GscSite>(`/websites/${id}/gsc`)).property);
  }, [id]);
  useEffect(() => void load().catch((e) => setErr(errText(e))), [load]);

  const add = async () => {
    setErr(null);
    try {
      await api(`/websites/${id}/keywords`, { method: "POST", body: JSON.stringify({ keywords: text.split(/\n|,/).map((s) => s.trim()).filter(Boolean) }) });
      setText("");
      await load();
    } catch (e) {
      setErr(errText(e));
    }
  };
  const remove = async (k: KeywordRow) => {
    if (!window.confirm(`Bỏ theo dõi “${k.keyword}”?`)) return;
    await api(`/websites/${id}/keywords/${k.id}`, { method: "DELETE" });
    await load();
  };

  return (
    <div className="card stack">
      <div className="row between">
        <div>
          <h2>Từ khóa theo dõi</h2>
          <p className="muted small">Vị trí là vị trí trung bình trên Google theo Search Console (cập nhật mỗi ngày, trễ khoảng 2 ngày). “Chưa có hiển thị” nghĩa là từ khóa chưa lọt vào kết quả Google xem được.</p>
        </div>
      </div>
      {gscOn === false && <div className="note">Website này chưa nối Search Console nên chưa có vị trí. Vào Cài đặt → Google Search Console.</div>}
      <div className="row">
        <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Nhập từ khóa, mỗi dòng một từ (hoặc cách nhau bằng dấu phẩy)" />
        <button className="btn primary" disabled={!text.trim()} onClick={() => void add()}>Thêm</button>
      </div>
      {err && <div className="error">{err}</div>}
      {rows && rows.length > 0 && (
        <table className="table">
          <thead><tr><th>Từ khóa</th><th>Vị trí</th><th>So với 7 ngày trước</th><th>Xu hướng</th><th>Click 28 ngày</th><th>Hiển thị 28 ngày</th><th /></tr></thead>
          <tbody>
            {rows.map((k) => (
              <tr key={k.id}>
                <td className="strong">{k.keyword}</td>
                <td>{k.position != null ? <span className={`pos ${k.position <= 3 ? "top3" : k.position <= 10 ? "top10" : ""}`}>{k.position}</span> : <span className="muted small">Chưa có hiển thị</span>}</td>
                <td>{k.change7d == null ? "—" : k.change7d === 0 ? "=" : <span className={k.change7d > 0 ? "up-txt" : "down-txt"}>{k.change7d > 0 ? "▲" : "▼"} {Math.abs(k.change7d)}</span>}</td>
                <td className="brand-c"><Spark values={k.history.map((h) => h.position)} invert /></td>
                <td>{k.clicks28d}</td>
                <td>{k.impressions28d}</td>
                <td className="right"><button className="btn ghost small danger" onClick={() => void remove(k)}>Bỏ</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
