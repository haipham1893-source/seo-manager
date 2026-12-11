import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, errText, type Website } from "../api";

const PRIORITY: Record<number, string> = { 1: "Cao", 2: "Thường", 3: "Thấp" };

export function Websites() {
  const [list, setList] = useState<Website[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<Website | null>(null);
  const [q, setQ] = useState("");

  const load = useCallback(async () => {
    try {
      setList(await api<Website[]>("/websites"));
    } catch (e) {
      setErr(errText(e));
    }
  }, []);
  useEffect(() => void load(), [load]);

  const shown = (list ?? []).filter((w) => `${w.name} ${w.url}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Website</h1>
          <p className="muted">{list ? `${list.length} website đang quản lý` : "Đang tải…"}</p>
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
          <table className="table">
            <thead>
              <tr><th>Tên</th><th>Địa chỉ</th><th>Ưu tiên</th><th>Ngày thêm</th><th /></tr>
            </thead>
            <tbody>
              {shown.map((w) => (
                <tr key={w.id}>
                  <td className="strong">{w.name}</td>
                  <td><a href={w.url} target="_blank" rel="noreferrer">{w.url.replace(/^https?:\/\//, "")}</a></td>
                  <td><span className={`badge p${w.priority}`}>{PRIORITY[w.priority]}</span></td>
                  <td className="muted">{new Date(w.createdAt).toLocaleDateString("vi-VN")}</td>
                  <td className="right"><button className="btn ghost small danger" onClick={() => setDeleting(w)}>Xóa</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {adding && <AddDialog onClose={() => setAdding(false)} onSaved={() => { setAdding(false); void load(); }} />}
      {deleting && (
        <ConfirmDelete site={deleting} onClose={() => setDeleting(null)} onDone={() => { setDeleting(null); void load(); }} />
      )}
    </>
  );
}

function AddDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("https://");
  const [priority, setPriority] = useState(2);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api("/websites", { method: "POST", body: JSON.stringify({ name, url, priority }) });
      onSaved();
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

/** High-risk action: the name must be typed to confirm. */
function ConfirmDelete({ site, onClose, onDone }: { site: Website; onClose: () => void; onDone: () => void }) {
  const [typed, setTyped] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const go = async () => {
    try {
      await api(`/websites/${site.id}`, { method: "DELETE" });
      onDone();
    } catch (x) {
      setErr(errText(x));
    }
  };
  return (
    <div className="overlay" onClick={onClose}>
      <div className="card dialog stack" onClick={(e) => e.stopPropagation()}>
        <h2>Xóa website?</h2>
        <p>Website <b>{site.name}</b> sẽ bị gỡ khỏi danh sách quản lý (website thật không bị ảnh hưởng). Gõ tên website để xác nhận.</p>
        <input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={site.name} />
        {err && <div className="error">{err}</div>}
        <div className="row end">
          <button className="btn ghost" onClick={onClose}>Hủy</button>
          <button className="btn danger-fill" disabled={typed.trim() !== site.name} onClick={() => void go()}>Xóa</button>
        </div>
      </div>
    </div>
  );
}
