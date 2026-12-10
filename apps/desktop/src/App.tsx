import { useCallback, useEffect, useState } from "react";
import { api, backendInfo, type BackendInfo } from "./api";
import { Updates } from "./Updates";

interface Health { ok: boolean; version: string; schemaVersion: number; deviceId: string }
interface Stats { total: number; unsent: number; lastSeq: number | null; lastHlc: string | null }
interface Website { id: string; name: string; url: string; priority: number; updatedAt: string }

export function App() {
  const [info, setInfo] = useState<BackendInfo | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [sites, setSites] = useState<Website[]>([]);
  const [syncKeySet, setSyncKeySet] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [pass, setPass] = useState("");
  const [recovery, setRecovery] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setInfo(await backendInfo(true));
      setHealth(await api<Health>("/health"));
      setStats(await api<Stats>("/sync/outbox/stats"));
      setSites(await api<Website[]>("/websites"));
      setSyncKeySet((await api<{ syncKeySet: boolean }>("/security/status")).syncKeySet);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 5000);
    return () => clearInterval(t);
  }, [refresh]);

  const addSite = async () => {
    try {
      await api("/websites", { method: "POST", body: JSON.stringify({ name, url }) });
      setName("");
      setUrl("");
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const removeSite = async (id: string) => {
    await api(`/websites/${id}`, { method: "DELETE" });
    await refresh();
  };

  const savePass = async () => {
    try {
      const r = await api<{ recoveryCode: string }>("/security/sync-passphrase", { method: "POST", body: JSON.stringify({ passphrase: pass }) });
      setPass("");
      setRecovery(r.recoveryCode);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <main style={{ fontFamily: "Segoe UI, system-ui, sans-serif", padding: 24, maxWidth: 900 }}>
      <h1 style={{ fontSize: 22 }}>SEO Manager · giai đoạn 1</h1>
      {error && <p style={{ color: "#b42318" }}>Lỗi: {error}</p>}

      <Updates />

      <section>
        <h2 style={{ fontSize: 16 }}>Trạng thái hệ thống</h2>
        <ul>
          <li>Backend: {health?.ok ? `đang chạy (v${health.version}, schema ${health.schemaVersion})` : "đang khởi động…"}</li>
          <li>Mã máy: {health?.deviceId ?? "…"}</li>
          <li>Số lần backend tự khởi động lại: {info?.restarts ?? 0}</li>
          <li>Nhật ký thay đổi: {stats ? `${stats.total} sự kiện, ${stats.unsent} chưa gửi` : "…"}</li>
          <li>Khóa đồng bộ: {syncKeySet === null ? "…" : syncKeySet ? "đã đặt" : "chưa đặt"}</li>
        </ul>
      </section>

      <section>
        <h2 style={{ fontSize: 16 }}>Website (thử ghi dữ liệu)</h2>
        <div style={{ display: "flex", gap: 8 }}>
          <input placeholder="Tên site" value={name} onChange={(e) => setName(e.target.value)} />
          <input placeholder="https://..." value={url} onChange={(e) => setUrl(e.target.value)} style={{ flex: 1 }} />
          <button onClick={() => void addSite()} disabled={!name || !url}>Thêm</button>
        </div>
        <table style={{ marginTop: 12, width: "100%", borderCollapse: "collapse" }}>
          <tbody>
            {sites.map((s) => (
              <tr key={s.id} style={{ borderTop: "1px solid #ddd" }}>
                <td>{s.name}</td>
                <td>{s.url}</td>
                <td><button onClick={() => void removeSite(s.id)}>Xóa</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h2 style={{ fontSize: 16 }}>Cụm mật khẩu đồng bộ</h2>
        <p>Nhập giống nhau trên cả hai máy (ít nhất 12 ký tự). Mã khôi phục chỉ hiện một lần, hãy chép ra giấy.</p>
        <div style={{ display: "flex", gap: 8 }}>
          <input type="password" value={pass} onChange={(e) => setPass(e.target.value)} style={{ flex: 1 }} />
          <button onClick={() => void savePass()} disabled={pass.length < 12}>Lưu</button>
        </div>
        {recovery && (
          <p>
            Mã khôi phục: <code>{recovery}</code> <button onClick={() => setRecovery(null)}>Đã chép, ẩn đi</button>
          </p>
        )}
      </section>
    </main>
  );
}
