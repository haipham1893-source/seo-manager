import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, errText, type WebsiteWithWp } from "../api";
import { SiteDetail } from "./SiteDetail";
import { ScoreBadge, StatusDot } from "./ui";

export function Websites({ initialOpen = null }: { initialOpen?: string | null } = {}) {
  const [list, setList] = useState<WebsiteWithWp[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(initialOpen);
  const [q, setQ] = useState("");

  const load = useCallback(async () => {
    try {
      setList(await api<WebsiteWithWp[]>("/websites-summary"));
    } catch (e) {
      setErr(errText(e));
    }
  }, []);
  useEffect(() => void load(), [load]);

  if (open) return <SiteDetail id={open} onBack={() => { setOpen(null); void load(); }} />;

  const shown = (list ?? []).filter((w) => `${w.name} ${w.url}`.toLowerCase().includes(q.toLowerCase()));
  const down = (list ?? []).filter((w) => w.wp.lastCheck?.error).length;
  const notConnected = (list ?? []).filter((w) => !w.wp.connected).length;

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Website</h1>
          <p className="muted">
            {list ? `${list.length} website` : "Đang tải…"}
            {down > 0 && <span className="text-danger"> · {down} đang lỗi</span>}
            {notConnected > 0 && <span> · {notConnected} chưa kết nối WordPress</span>}
          </p>
        </div>
        <button className="btn primary" onClick={() => setAdding(true)}>+ Thêm website</button>
      </header>
      {err && <div className="error">{err}</div>}
      <div className="card">
        <input className="search" placeholder="Tìm theo tên hoặc địa chỉ…" value={q} onChange={(e) => setQ(e.target.value)} />
        {list && list.length === 0 ? (
          <div className="empty">
            <p>Chưa có website nào.</p>
            <button className="btn primary" onClick={() => setAdding(true)}>Thêm website đầu tiên</button>
          </div>
        ) : (
          <table className="table clickable">
            <thead>
              <tr><th>Website</th><th>Trạng thái</th><th>Tốc độ</th><th>SSL</th><th>WordPress</th><th>Điểm SEO TB</th><th>Bài cần sửa</th></tr>
            </thead>
            <tbody>
              {shown.map((w) => {
                const c = w.wp.lastCheck;
                return (
                  <tr key={w.id} onClick={() => setOpen(w.id)}>
                    <td><div className="strong">{w.name}</div><div className="muted small">{w.url.replace(/^https?:\/\//, "").replace(/\/$/, "")}</div></td>
                    <td><StatusDot check={c} /></td>
                    <td>{c?.responseMs != null ? `${(c.responseMs / 1000).toFixed(1)} s` : "—"}</td>
                    <td>{c?.sslDaysLeft != null ? <span className={c.sslDaysLeft < 14 ? "text-danger strong" : ""}>{c.sslDaysLeft} ngày</span> : "—"}</td>
                    <td>{w.wp.connected ? <span className="badge ok">Đã kết nối</span> : <span className="badge">Chưa</span>}</td>
                    <td><ScoreBadge score={w.wp.posts.avgScore} /></td>
                    <td>{w.wp.posts.total ? `${w.wp.posts.needWork}/${w.wp.posts.total}` : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {adding && <AddDialog onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); setOpen(id); }} />}
    </>
  );
}

function AddDialog({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("https://");
  const [priority, setPriority] = useState(2);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const w = await api<{ id: string }>("/websites", { method: "POST", body: JSON.stringify({ name, url, priority }) });
      void api(`/websites/${w.id}/check`, { method: "POST" }).catch(() => undefined);
      onSaved(w.id);
    } catch (x) {
      setErr(errText(x));
    }
  };
  return (
    <div className="overlay" onClick={onClose}>
      <form className="card dialog stack" onClick={(e) => e.stopPropagation()} onSubmit={(e) => void submit(e)}>
        <h2>Thêm website</h2>
        <label>Tên gợi nhớ<input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Ví dụ: Nhà đất Quận 7" /></label>
        <label>Địa chỉ<input value={url} onChange={(e) => setUrl(e.target.value)} /></label>
        <label>Ưu tiên
          <select value={priority} onChange={(e) => setPriority(Number(e.target.value))}>
            <option value={1}>Cao</option><option value={2}>Thường</option><option value={3}>Thấp</option>
          </select>
        </label>
        {err && <div className="error">{err}</div>}
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>Hủy</button>
          <button className="btn primary" disabled={!name || url.length < 10}>Thêm</button>
        </div>
      </form>
    </div>
  );
}
