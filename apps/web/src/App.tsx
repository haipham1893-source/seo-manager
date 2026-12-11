import { useCallback, useEffect, useState } from "react";
import { api, type AuthState } from "./api";
import { Login, Setup } from "./pages/Auth";
import { Shell } from "./pages/Shell";

export function App() {
  const [state, setState] = useState<AuthState | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      setState(await api<AuthState>("/auth/state"));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
    const out = () => void load();
    window.addEventListener("seo:logged-out", out);
    return () => window.removeEventListener("seo:logged-out", out);
  }, [load]);

  if (failed) return <div className="center"><div className="card narrow">Không kết nối được máy chủ. <button className="btn" onClick={() => void load()}>Thử lại</button></div></div>;
  if (!state) return <div className="center muted">Đang tải…</div>;
  if (!state.setUp) return <Setup onDone={load} />;
  if (!state.user) return <Login onDone={load} />;
  return <Shell username={state.user.username} onLogout={load} />;
}
