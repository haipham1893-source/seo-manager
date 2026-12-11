import { useState, type FormEvent } from "react";
import { api, errText } from "../api";

function Frame({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  return (
    <div className="center">
      <div className="card narrow">
        <div className="brand big">SEO Manager</div>
        <h1>{title}</h1>
        <p className="muted">{sub}</p>
        {children}
      </div>
    </div>
  );
}

export function Login({ onDone }: { onDone: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/auth/login", { method: "POST", body: JSON.stringify({ username, password }) });
      onDone();
    } catch (x) {
      setErr(errText(x));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Frame title="Đăng nhập" sub="Quản trị nhiều website ở một nơi.">
      <form onSubmit={(e) => void submit(e)} className="stack">
        <label>Tên đăng nhập<input autoFocus value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" /></label>
        <label>Mật khẩu<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label>
        {err && <div className="error">{err}</div>}
        <button className="btn primary" disabled={busy || !username || !password}>{busy ? "Đang vào…" : "Đăng nhập"}</button>
      </form>
    </Frame>
  );
}

export function Setup({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState("");
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== again) return setErr("Hai lần nhập mật khẩu không khớp.");
    try {
      await api("/auth/setup", { method: "POST", body: JSON.stringify({ code, username, password }) });
      onDone();
    } catch (x) {
      setErr(errText(x));
    }
  };
  return (
    <Frame title="Tạo tài khoản quản trị" sub="Chỉ làm một lần. Mã thiết lập do Claude gửi cho sếp.">
      <form onSubmit={(e) => void submit(e)} className="stack">
        <label>Mã thiết lập<input autoFocus value={code} onChange={(e) => setCode(e.target.value)} /></label>
        <label>Tên đăng nhập<input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" /></label>
        <label>Mật khẩu (ít nhất 10 ký tự)<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" /></label>
        <label>Nhập lại mật khẩu<input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" /></label>
        {err && <div className="error">{err}</div>}
        <button className="btn primary" disabled={!code || !username || password.length < 10}>Tạo tài khoản</button>
      </form>
    </Frame>
  );
}
