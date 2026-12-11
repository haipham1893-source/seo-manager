import { useEffect, useState, type FormEvent } from "react";
import { ClaudeCard } from "./Writer";
import { api, errText, type GscStatus, type SystemInfo } from "../api";

export function Settings({ sys, onLoggedOut }: { sys: SystemInfo | null; onLoggedOut: () => void }) {
  return (
    <>
      <header className="page-head"><div><h1>Cài đặt</h1></div></header>
      <ClaudeCard />
      <GscCard />
      <div className="grid2">
        <PasswordCard onLoggedOut={onLoggedOut} />
        <div className="card stack">
          <h2>Hệ thống</h2>
          <dl className="kv">
            <dt>Phiên bản</dt><dd>{sys?.version ?? "…"}</dd>
            <dt>Cấu trúc dữ liệu</dt><dd>{sys?.schemaVersion ?? "…"}</dd>
            <dt>Sao lưu</dt><dd>Tự động mỗi ngày, giữ 14 bản</dd>
            <dt>Tự động</dt><dd>Kiểm tra web 6 giờ/lần; tải bài và Search Console mỗi ngày; Claude viết từng bài một</dd>
          </dl>
        </div>
      </div>
    </>
  );
}

function GscCard() {
  const [st, setSt] = useState<GscStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => api<GscStatus>("/gsc/status").then(setSt).catch((e) => setErr(errText(e)));
  useEffect(() => void load(), []);

  const upload = async (file: File) => {
    setBusy("key"); setErr(null);
    try {
      setSt(await api<GscStatus>("/gsc/key", { method: "PUT", body: JSON.stringify({ json: await file.text() }) }));
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(null);
    }
  };
  const sync = async () => {
    setBusy("sync"); setErr(null); setMsg(null);
    try {
      const r = await api<{ synced: number; missing: string[] }>("/gsc/sync", { method: "POST" });
      setMsg(`Đã cập nhật ${r.synced} website.${r.missing.length ? ` Chưa có quyền xem: ${r.missing.join(", ")}.` : ""}`);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="card grid2">
      <div className="stack">
        <h2>Google Search Console</h2>
        {!st ? <p className="muted">Đang tải…</p> : st.configured ? (
          <>
            <p>Đã kết nối bằng <code>{st.clientEmail}</code></p>
            <table className="table">
              <thead><tr><th>Website</th><th>Thuộc tính Search Console</th></tr></thead>
              <tbody>
                {st.sites.map((s) => (
                  <tr key={s.websiteId}><td>{s.name}</td><td>{s.property ?? <span className="text-danger small">Chưa có quyền: thêm email trên làm người dùng</span>}</td></tr>
                ))}
              </tbody>
            </table>
            <div className="row">
              <button className="btn primary" disabled={!!busy} onClick={() => void sync()}>{busy === "sync" ? "Đang tải dữ liệu…" : "Tải dữ liệu ngay"}</button>
              <button className="btn ghost" onClick={() => void load()}>Kiểm tra lại quyền</button>
            </div>
            {msg && <p className="muted">{msg}</p>}
          </>
        ) : (
          <>
            <p className="muted">Tải lên file khóa JSON của service account (bước 1–4 bên cạnh).</p>
            <label className="btn primary file">
              {busy === "key" ? "Đang kiểm tra…" : "Chọn file khóa JSON"}
              <input type="file" accept=".json,application/json" hidden onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} />
            </label>
          </>
        )}
        {err && <div className="error">{err}</div>}
      </div>
      <div className="help">
        <h3>Thiết lập một lần (khoảng 5 phút, miễn phí)</h3>
        <ol>
          <li>Mở <a href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noreferrer">Google Cloud</a> bằng tài khoản Google đang dùng Search Console, tạo dự án tên “seo-manager”.</li>
          <li>Bật <a href="https://console.cloud.google.com/apis/library/searchconsole.googleapis.com" target="_blank" rel="noreferrer">Google Search Console API</a> cho dự án đó.</li>
          <li>Vào <a href="https://console.cloud.google.com/iam-admin/serviceaccounts/create" target="_blank" rel="noreferrer">Service accounts → Create</a>, đặt tên “seo-manager”, bấm Done (không cần cấp vai trò).</li>
          <li>Bấm vào service account vừa tạo → tab <b>Keys</b> → <b>Add key → Create new key → JSON</b>. File JSON tự tải về, tải nó lên ô bên cạnh.</li>
          <li>Trong <a href="https://search.google.com/search-console/users" target="_blank" rel="noreferrer">Search Console</a>, mỗi website: <b>Cài đặt → Người dùng và quyền → Thêm người dùng</b>, dán email service account (dạng …@…iam.gserviceaccount.com), quyền <b>Hạn chế</b>.</li>
        </ol>
        <p className="muted small">Chỉ có quyền đọc. Khóa được mã hóa trên máy chủ.</p>
      </div>
    </div>
  );
}

function PasswordCard({ onLoggedOut }: { onLoggedOut: () => void }) {
  const [oldPassword, setOld] = useState("");
  const [newPassword, setNew] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api("/auth/password", { method: "POST", body: JSON.stringify({ oldPassword, newPassword }) });
      onLoggedOut();
    } catch (x) {
      setErr(errText(x));
    }
  };
  return (
    <form className="card stack" onSubmit={(e) => void submit(e)}>
      <h2>Đổi mật khẩu</h2>
      <label>Mật khẩu hiện tại<input type="password" value={oldPassword} onChange={(e) => setOld(e.target.value)} autoComplete="current-password" /></label>
      <label>Mật khẩu mới (ít nhất 10 ký tự)<input type="password" value={newPassword} onChange={(e) => setNew(e.target.value)} autoComplete="new-password" /></label>
      {err && <div className="error">{err}</div>}
      <p className="muted small">Đổi xong, mọi máy đang đăng nhập sẽ phải đăng nhập lại.</p>
      <div><button className="btn primary" disabled={!oldPassword || newPassword.length < 10}>Đổi mật khẩu</button></div>
    </form>
  );
}
