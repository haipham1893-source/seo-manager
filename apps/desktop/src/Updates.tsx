import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useState } from "react";
import { api } from "./api";

interface UpdateInfo { current: string; available: string | null; notes: string | null }
interface Settings { repo: string; tokenSet: boolean }

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

function explain(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  if (m.includes("github_auth")) return "GitHub từ chối: chưa dán mã truy cập, hoặc mã sai/hết hạn. Dán lại mã ở ô bên dưới.";
  if (m.includes("github_unreachable")) return "Không kết nối được GitHub. Kiểm tra mạng rồi thử lại.";
  if (m.includes("backend_not_ready")) return "Backend đang khởi động, thử lại sau vài giây.";
  if (m.includes("no_update")) return "Không còn bản mới để cài.";
  return m;
}

/** R13: shows a banner when a newer version exists; one click downloads, installs and relaunches. */
export function Updates() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [token, setToken] = useState("");

  const check = useCallback(async (manual: boolean) => {
    setChecking(true);
    try {
      setSettings(await api<Settings>("/updates/settings"));
      const r = await invoke<UpdateInfo>("check_update");
      setInfo(r);
      setMsg(manual && !r.available ? `Đang dùng bản mới nhất (v${r.current}).` : null);
    } catch (e) {
      // Background checks stay quiet unless the token is the problem.
      if (manual || String(e).includes("github_auth")) setMsg(explain(e));
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(() => void check(false), 3000);
    const t = setInterval(() => void check(false), CHECK_EVERY_MS);
    const un = listen<{ downloaded: number; total: number | null }>("update-progress", (e) => {
      const { downloaded, total } = e.payload;
      setProgress(total ? Math.round((downloaded / total) * 100) : null);
    });
    return () => {
      clearTimeout(first);
      clearInterval(t);
      void un.then((f) => f());
    };
  }, [check]);

  const install = async () => {
    setInstalling(true);
    setMsg("Đang tải bản cập nhật…");
    try {
      await invoke("install_update"); // the app closes and reopens on success
    } catch (e) {
      setMsg(explain(e));
      setInstalling(false);
      setProgress(null);
    }
  };

  const saveToken = async () => {
    try {
      const r = await api<{ tokenSet: boolean }>("/updates/token", { method: "PUT", body: JSON.stringify({ token }) });
      setToken("");
      setSettings((s) => (s ? { ...s, tokenSet: r.tokenSet } : s));
      await check(true);
    } catch (e) {
      setMsg(explain(e));
    }
  };

  return (
    <section>
      {info?.available && (
        <div style={{ background: "#ecfdf3", border: "1px solid #12b76a", padding: 12, borderRadius: 6, marginBottom: 12 }}>
          <strong>Có bản mới v{info.available}</strong> (đang dùng v{info.current}).{" "}
          <button onClick={() => void install()} disabled={installing}>
            {installing ? (progress !== null ? `Đang tải ${progress}%` : "Đang cài…") : "Cập nhật ngay"}
          </button>
          {info.notes && <p style={{ whiteSpace: "pre-wrap", margin: "8px 0 0" }}>{info.notes}</p>}
          <p style={{ margin: "8px 0 0", fontSize: 13 }}>App sẽ tự đóng, cài bản mới và mở lại. Dữ liệu giữ nguyên.</p>
        </div>
      )}
      <h2 style={{ fontSize: 16 }}>Cập nhật</h2>
      <p>
        Phiên bản: v{info?.current ?? "…"}{" "}
        <button onClick={() => void check(true)} disabled={checking || installing}>
          {checking ? "Đang kiểm…" : "Kiểm tra cập nhật"}
        </button>
      </p>
      {msg && <p>{msg}</p>}
      <p style={{ fontSize: 13 }}>
        Mã truy cập GitHub (chỉ đọc) cho repo {settings?.repo ?? "…"}: {settings?.tokenSet ? "đã lưu" : "chưa có"}. Mã được mã hóa
        trong máy, chỉ dùng để tải bản cập nhật.
      </p>
      <div style={{ display: "flex", gap: 8 }}>
        <input type="password" placeholder="github_pat_…" value={token} onChange={(e) => setToken(e.target.value)} style={{ flex: 1 }} />
        <button onClick={() => void saveToken()} disabled={!token.trim()}>Lưu mã</button>
      </div>
    </section>
  );
}
