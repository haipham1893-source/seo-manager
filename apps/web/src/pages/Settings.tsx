import { useState, type FormEvent } from "react";
import { api, errText, type SystemInfo } from "../api";

export function Settings({ sys, onLoggedOut }: { sys: SystemInfo | null; onLoggedOut: () => void }) {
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
    <>
      <header className="page-head"><div><h1>Cài đặt</h1></div></header>
      <div className="grid2">
        <form className="card stack" onSubmit={(e) => void submit(e)}>
          <h2>Đổi mật khẩu</h2>
          <label>Mật khẩu hiện tại<input type="password" value={oldPassword} onChange={(e) => setOld(e.target.value)} autoComplete="current-password" /></label>
          <label>Mật khẩu mới (ít nhất 10 ký tự)<input type="password" value={newPassword} onChange={(e) => setNew(e.target.value)} autoComplete="new-password" /></label>
          {err && <div className="error">{err}</div>}
          <p className="muted small">Đổi xong, mọi máy đang đăng nhập sẽ phải đăng nhập lại.</p>
          <div><button className="btn primary" disabled={!oldPassword || newPassword.length < 10}>Đổi mật khẩu</button></div>
        </form>
        <div className="card stack">
          <h2>Hệ thống</h2>
          <dl className="kv">
            <dt>Phiên bản</dt><dd>{sys?.version ?? "…"}</dd>
            <dt>Cấu trúc dữ liệu</dt><dd>{sys?.schemaVersion ?? "…"}</dd>
            <dt>Thay đổi đã ghi</dt><dd>{sys?.changeLog.total ?? "…"}</dd>
            <dt>Sao lưu</dt><dd>Tự động mỗi ngày, giữ 14 bản</dd>
          </dl>
        </div>
      </div>
    </>
  );
}
