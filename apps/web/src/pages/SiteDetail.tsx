import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, errText, type PostRow, type Website, type WpSummary } from "../api";
import { fmtTime, ScoreBadge, StatusDot } from "./ui";
import { KeywordsTab, SearchConsoleTab } from "./SiteSearch";
import { WriterTab } from "./Writer";

export function SiteDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const [site, setSite] = useState<Website | null>(null);
  const [wp, setWp] = useState<WpSummary | null>(null);
  const [posts, setPosts] = useState<PostRow[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [filter, setFilter] = useState<"all" | "bad">("bad");
  const [tab, setTab] = useState<"posts" | "gsc" | "keywords" | "write">("posts");

  const load = useCallback(async () => {
    setSite(await api<Website>(`/websites/${id}`));
    setWp(await api<WpSummary>(`/websites/${id}/wp`));
    setPosts(await api<PostRow[]>(`/websites/${id}/posts`));
  }, [id]);
  useEffect(() => void load().catch((e) => setErr(errText(e))), [load]);

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    setErr(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(null);
    }
  };

  if (!site || !wp) return <div className="muted">Đang tải…</div>;
  const c = wp.lastCheck;
  const shown = posts.filter((p) => p.status === "publish" && (filter === "all" || p.score < 70));

  return (
    <>
      <header className="page-head">
        <div>
          <button className="link" onClick={onBack}>← Tất cả website</button>
          <h1>{site.name}</h1>
          <p className="muted"><a href={site.url} target="_blank" rel="noreferrer">{site.url}</a></p>
        </div>
        <div className="row">
          <button className="btn" disabled={!!busy} onClick={() => void run("check", () => api(`/websites/${id}/check`, { method: "POST" }))}>
            {busy === "check" ? "Đang kiểm…" : "Kiểm tra ngay"}
          </button>
          {wp.connected && (
            <button className="btn primary" disabled={!!busy} onClick={() => void run("sync", () => api(`/websites/${id}/wp/sync`, { method: "POST" }))}>
              {busy === "sync" ? "Đang tải bài…" : "Tải lại bài viết"}
            </button>
          )}
        </div>
      </header>
      {err && <div className="error">{err}</div>}

      <div className="stats">
        <Stat label="Trạng thái" value={<StatusDot check={c} />} />
        <Stat label="Uptime 7 ngày" value={wp.uptime7d != null ? `${wp.uptime7d}%` : "—"} />
        <Stat label="Thời gian phản hồi" value={c?.responseMs != null ? `${(c.responseMs / 1000).toFixed(2)} s` : "—"} />
        <Stat label="SSL còn" value={c?.sslDaysLeft != null ? `${c.sslDaysLeft} ngày` : "—"} />
        <Stat label="Điểm SEO TB" value={<ScoreBadge score={wp.posts.avgScore} />} />
        <Stat label="Bài cần sửa" value={wp.posts.total ? `${wp.posts.needWork}/${wp.posts.total}` : "—"} />
      </div>

      <div className="tabs">
        <button className={tab === "posts" ? "on" : ""} onClick={() => setTab("posts")}>Bài viết & SEO</button>
        <button className={tab === "keywords" ? "on" : ""} onClick={() => setTab("keywords")}>Từ khóa & thứ hạng</button>
        <button className={tab === "gsc" ? "on" : ""} onClick={() => setTab("gsc")}>Search Console</button>
        <button className={tab === "write" ? "on" : ""} onClick={() => setTab("write")}>Viết bài bằng Claude</button>
      </div>

      {tab === "write" ? <WriterTab id={id} wpConnected={wp.connected} /> : tab === "keywords" ? <KeywordsTab id={id} /> : tab === "gsc" ? <SearchConsoleTab id={id} /> : !wp.connected ? (
        <ConnectCard id={id} url={site.url} onDone={() => void run("sync", () => api(`/websites/${id}/wp/sync`, { method: "POST" }))} />
      ) : (
        <div className="card">
          <div className="row between">
            <div>
              <h2>Bài viết</h2>
              <p className="muted small">
                WordPress “{wp.siteName}” · tài khoản {wp.username} · plugin SEO: {wp.seoPlugin || "không thấy"} · tải lần cuối {fmtTime(wp.posts.lastSync)}
              </p>
              {wp.lastError && <p className="text-danger small">Lần tải gần nhất lỗi: {wp.lastError}</p>}
            </div>
            <div className="seg">
              <button className={filter === "bad" ? "on" : ""} onClick={() => setFilter("bad")}>Cần sửa</button>
              <button className={filter === "all" ? "on" : ""} onClick={() => setFilter("all")}>Tất cả</button>
            </div>
          </div>
          {posts.length === 0 ? (
            <div className="empty">Chưa tải bài viết. Bấm “Tải lại bài viết”.</div>
          ) : shown.length === 0 ? (
            <div className="empty">Không có bài nào dưới 70 điểm. 👍</div>
          ) : (
            <table className="table">
              <thead><tr><th>Điểm</th><th>Bài viết</th><th>Số từ</th><th>Việc cần sửa</th></tr></thead>
              <tbody>
                {shown.map((p) => (
                  <tr key={`${p.type}-${p.wpId}`}>
                    <td><ScoreBadge score={p.score} /></td>
                    <td className="post-title">
                      <a href={p.link} target="_blank" rel="noreferrer">{p.title || "(không tiêu đề)"}</a>
                      <div className="muted small">{p.type === "page" ? "Trang" : "Bài"} · sửa {fmtTime(p.modifiedAt)}</div>
                    </td>
                    <td>{p.wordCount}</td>
                    <td>
                      <ul className="issues">
                        {p.issues.map((i) => <li key={i.code} className={i.severity}>{i.message}</li>)}
                        {p.issues.length === 0 && <li className="ok">Tốt</li>}
                      </ul>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="row end" style={{ marginTop: 12 }}>
            <button className="btn ghost small danger" onClick={() => void run("disc", () => api(`/websites/${id}/wp`, { method: "DELETE" }))}>Ngắt kết nối WordPress</button>
          </div>
        </div>
      )}

      <div className="row end">
        <button className="btn ghost small danger" onClick={() => setDeleting(true)}>Gỡ website khỏi danh sách</button>
      </div>
      {deleting && <ConfirmDelete site={site} onClose={() => setDeleting(false)} onDone={onBack} />}
    </>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="card stat">
      <div className="muted small">{label}</div>
      <div className="stat-v">{value}</div>
    </div>
  );
}

function ConnectCard({ id, url, onDone }: { id: string; url: string; onDone: () => void }) {
  const [username, setUsername] = useState("");
  const [appPassword, setAppPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api(`/websites/${id}/wp/connect`, { method: "POST", body: JSON.stringify({ username, appPassword }) });
      onDone();
    } catch (x) {
      setErr(errText(x));
    } finally {
      setBusy(false);
    }
  };
  const profile = new URL("wp-admin/profile.php#application-passwords-section", url).toString();
  return (
    <div className="card grid2">
      <form className="stack" onSubmit={(e) => void submit(e)}>
        <h2>Kết nối WordPress</h2>
        <label>Tên đăng nhập WordPress<input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" /></label>
        <label>Mật khẩu ứng dụng<input value={appPassword} onChange={(e) => setAppPassword(e.target.value)} placeholder="xxxx xxxx xxxx xxxx xxxx xxxx" autoComplete="off" /></label>
        {err && <div className="error">{err}</div>}
        <div><button className="btn primary" disabled={busy || !username || appPassword.length < 8}>{busy ? "Đang kiểm tra…" : "Kết nối"}</button></div>
      </form>
      <div className="help">
        <h3>Lấy mật khẩu ứng dụng (1 phút)</h3>
        <ol>
          <li>Mở <a href={profile} target="_blank" rel="noreferrer">trang Hồ sơ trong WordPress</a> (đăng nhập bằng tài khoản quản trị).</li>
          <li>Kéo xuống mục <b>Application Passwords / Mật khẩu ứng dụng</b>.</li>
          <li>Gõ tên “SEO Manager”, bấm <b>Thêm mật khẩu ứng dụng mới</b>.</li>
          <li>Chép dãy 24 ký tự hiện ra, dán vào ô bên cạnh.</li>
        </ol>
        <p className="muted small">Đây không phải mật khẩu đăng nhập, có thể thu hồi bất cứ lúc nào. Mật khẩu được mã hóa trên máy chủ.</p>
      </div>
    </div>
  );
}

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
        <h2>Gỡ website?</h2>
        <p>Website <b>{site.name}</b> sẽ bị gỡ khỏi danh sách quản lý (website thật không bị ảnh hưởng). Gõ tên website để xác nhận.</p>
        <input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={site.name} />
        {err && <div className="error">{err}</div>}
        <div className="row end">
          <button className="btn ghost" onClick={onClose}>Hủy</button>
          <button className="btn danger-fill" disabled={typed.trim() !== site.name} onClick={() => void go()}>Gỡ</button>
        </div>
      </div>
    </div>
  );
}
