import { useEffect, useState, type FormEvent } from "react";
import { ClaudeCard } from "./Writer";
import { FacebookCard } from "./Facebook";
import { api, errText, type GscStatus, type LocalAgent, type SystemInfo } from "../api";

export function Settings({ sys, onLoggedOut }: { sys: SystemInfo | null; onLoggedOut: () => void }) {
  return (
    <>
      <header className="page-head"><div><h1>Cài đặt</h1></div></header>
      <ClaudeCard />
      <GscCard />
      <FacebookCard />
      <AgentCard />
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

const GSC_RETURN: Record<string, string> = {
  ok: "Đã đăng nhập Google. Search Console đã kết nối.",
  access_denied: "Sếp đã bấm hủy trên trang Google.",
  cancelled: "Đăng nhập Google bị hủy.",
  auth: "Lượt đăng nhập đã hết hạn hoặc không hợp lệ. Bấm Đăng nhập Google lại.",
  bad_client: "Client ID hoặc Client secret sai. Kiểm tra lại bước 3.",
  redirect_uri_mismatch: "Địa chỉ chuyển hướng chưa khớp. Kiểm tra lại bước 3.",
};

function GscCard() {
  const [st, setSt] = useState<GscStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [editClient, setEditClient] = useState(false);
  const [showSa, setShowSa] = useState(false);
  const redirectUri = `${window.location.origin}/api/gsc/oauth/callback`;
  const load = () => api<GscStatus>("/gsc/status").then(setSt).catch((e) => setErr(errText(e)));
  useEffect(() => {
    void load();
    const q = new URLSearchParams(window.location.search).get("gsc");
    if (q) {
      (q === "ok" ? setMsg : setErr)(GSC_RETURN[q] ?? `Google báo lỗi: ${q}`);
      window.history.replaceState(null, "", "/settings");
    }
  }, []);

  const act = async (name: string, fn: () => Promise<void>) => {
    setBusy(name); setErr(null); setMsg(null);
    try { await fn(); } catch (e) { setErr(errText(e)); } finally { setBusy(null); }
  };
  const saveClient = (e: FormEvent) => {
    e.preventDefault();
    void act("client", async () => {
      await api("/gsc/oauth/client", { method: "PUT", body: JSON.stringify({ clientId, clientSecret }) });
      setClientId(""); setClientSecret(""); setEditClient(false);
      await load();
    });
  };
  const signIn = () => act("signin", async () => {
    const r = await api<{ url: string }>("/gsc/oauth/start", { method: "POST" });
    window.location.href = r.url;
  });
  const signOut = () => {
    if (!window.confirm("Ngắt kết nối Google Search Console?")) return;
    void act("out", async () => { await api("/gsc/oauth", { method: "DELETE" }); await load(); });
  };
  const upload = (file: File) => act("key", async () => {
    setSt(await api<GscStatus>("/gsc/key", { method: "PUT", body: JSON.stringify({ json: await file.text() }) }));
  });
  const sync = () => act("sync", async () => {
    const r = await api<{ synced: number; missing: string[] }>("/gsc/sync", { method: "POST" });
    setMsg(`Đã cập nhật ${r.synced} website.${r.missing.length ? ` Chưa có quyền xem: ${r.missing.join(", ")}.` : ""}`);
  });
  const copy = (t: string) => void navigator.clipboard?.writeText(t);

  return (
    <div className="card grid2">
      <div className="stack">
        <h2>Google Search Console</h2>
        {st?.mode === "service_account" && (
          <div className="note">Đang dùng service account <code>{st.clientEmail}</code> nhưng Search Console chưa cho quyền. Chuyển sang <b>Đăng nhập Google</b> bên dưới (dễ hơn, không cần thêm email nào).</div>
        )}
        {!st ? <p className="muted">Đang tải…</p> : st.mode === "oauth" ? (
          <>
            <p>Đã kết nối {st.mode === "oauth" ? "bằng tài khoản Google" : "bằng service account"} <code>{st.clientEmail ?? ""}</code></p>
            {st.error && <div className="error">Google báo lỗi khi đọc dữ liệu ({st.error}). {st.mode === "oauth" ? "Bấm Đăng nhập Google lại." : ""}</div>}
            <table className="table">
              <thead><tr><th>Website</th><th>Thuộc tính Search Console</th></tr></thead>
              <tbody>
                {st.sites.map((s) => (
                  <tr key={s.websiteId}><td>{s.name}</td><td>{s.property ?? <span className="text-danger small">Tài khoản này chưa có quyền xem web này trong Search Console</span>}</td></tr>
                ))}
              </tbody>
            </table>
            {st.sites.some((x) => !x.property) && (
              <div className="note small">
                {st.properties.length === 0
                  ? <>Tài khoản <b>{st.clientEmail}</b> không thấy thuộc tính Search Console nào. Có thể web được xác minh bằng tài khoản Google khác: bấm <b>Đăng nhập lại</b> và chọn đúng tài khoản đó, hoặc vào Search Console thêm {st.clientEmail} làm Chủ sở hữu.</>
                  : <>Tài khoản này thấy các thuộc tính: {st.properties.map((p) => <code key={p} style={{ marginRight: 6 }}>{p}</code>)}. Web chưa khớp thì kiểm tra địa chỉ web trong app có cùng tên miền không.</>}
              </div>
            )}
            <div className="row">
              <button className="btn primary" disabled={!!busy} onClick={() => void sync()}>{busy === "sync" ? "Đang tải dữ liệu…" : "Tải dữ liệu ngay"}</button>
              <button className="btn ghost" onClick={() => void load()}>Kiểm tra lại quyền</button>
              {st.mode === "oauth" && <button className="btn ghost" onClick={() => void signIn()} disabled={!!busy}>Đăng nhập lại</button>}
              {st.mode === "oauth" && <button className="btn ghost danger" onClick={signOut} disabled={!!busy}>Ngắt kết nối</button>}
            </div>
          </>
        ) : st.oauthClientSet && !editClient ? (
          <>
            <p>Bước cuối: bấm nút dưới, chọn tài khoản Google <b>chủ sở hữu</b> Search Console.</p>
            <div className="row">
              <button className="btn primary" onClick={() => void signIn()} disabled={!!busy}>{busy === "signin" ? "Đang mở Google…" : "Đăng nhập Google"}</button>
              <button className="btn ghost" onClick={() => setEditClient(true)}>Nhập lại Client ID</button>
            </div>
            <p className="small muted">Nếu Google hiện “Google chưa xác minh ứng dụng này”: bấm <b>Nâng cao</b> → <b>Đi tới SEO Manager</b>, rồi tích quyền Search Console và bấm Tiếp tục. Đây là app riêng của sếp nên Google hiện cảnh báo đó.</p>
          </>
        ) : (
          <form className="stack" onSubmit={saveClient}>
            <p className="muted">Làm bước 1–3 bên cạnh, rồi dán Client ID và Client secret vào đây.</p>
            <label>Client ID<input value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="…apps.googleusercontent.com" autoComplete="off" /></label>
            <label>Client secret<input type="password" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} placeholder="GOCSPX-…" autoComplete="off" /></label>
            <div className="row">
              <button className="btn primary" disabled={!!busy || !clientId.trim() || !clientSecret.trim()}>{busy === "client" ? "Đang lưu…" : "Lưu"}</button>
              {editClient && <button type="button" className="btn ghost" onClick={() => setEditClient(false)}>Hủy</button>}
            </div>
          </form>
        )}
        {msg && <p className="note">{msg}</p>}
        {err && <div className="error">{err}</div>}
        {st && st.mode !== "oauth" && (
          <details open={showSa} onToggle={(e) => setShowSa((e.target as HTMLDetailsElement).open)}>
            <summary className="small muted">Cách khác: file khóa service account</summary>
            {st.mode === "service_account" && <button type="button" className="btn small ghost danger" onClick={() => { if (window.confirm("Gỡ file khóa service account?")) void act("rmkey", async () => { await api("/gsc/key", { method: "DELETE" }); await load(); }); }}>Gỡ service account</button>}
            <p className="small muted">Chỉ dùng khi Search Console thêm được email service account (Google đang lỗi “không tìm thấy email” với service account mới).</p>
            <label className="btn file">
              {busy === "key" ? "Đang kiểm tra…" : "Chọn file khóa JSON"}
              <input type="file" accept=".json,application/json" hidden onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} />
            </label>
          </details>
        )}
      </div>
      <div className="help">
        <h3>Thiết lập một lần (khoảng 5 phút, miễn phí)</h3>
        <p className="small muted">Dùng luôn dự án Google Cloud sếp đã tạo (đã bật Search Console API). Đăng nhập Google Cloud bằng tài khoản chủ sở hữu Search Console.</p>
        <ol>
          <li>Mở <a href="https://console.cloud.google.com/auth/overview" target="_blank" rel="noreferrer">Google Auth Platform</a> (chọn đúng dự án ở thanh trên) → <b>Get started</b>: App name “SEO Manager”, email hỗ trợ là email của sếp → <b>Audience: External</b> → email liên hệ → đồng ý → <b>Create</b>.</li>
          <li>Vào <a href="https://console.cloud.google.com/auth/audience" target="_blank" rel="noreferrer">Audience</a> → bấm <b>Publish app</b> → Confirm (trạng thái “In production”, để không phải đăng nhập lại mỗi 7 ngày).</li>
          <li>Vào <a href="https://console.cloud.google.com/auth/clients/create" target="_blank" rel="noreferrer">Clients → Create client</a>: Application type <b>Web application</b>, mục <b>Authorized redirect URIs</b> bấm Add URI và dán:
            <div className="row" style={{ margin: "6px 0" }}><code style={{ wordBreak: "break-all" }}>{redirectUri}</code><button type="button" className="btn small" onClick={() => copy(redirectUri)}>Chép</button></div>
            Bấm <b>Create</b>, chép ngay <b>Client ID</b> và <b>Client secret</b> (secret chỉ hiện một lần).</li>
          <li>Dán vào ô bên cạnh, bấm Lưu, rồi bấm <b>Đăng nhập Google</b>.</li>
        </ol>
        <p className="muted small">Chỉ xin quyền đọc Search Console. Mã truy cập được mã hóa trên máy chủ.</p>
      </div>
    </div>
  );
}

function AgentCard() {
  const [list, setList] = useState<LocalAgent[] | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const load = () => void api<LocalAgent[]>("/agents").then(setList).catch((e) => setErr(errText(e)));
  useEffect(() => {
    load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, []);
  const download = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch("/api/agents/installer", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: name.trim() || "Máy tính" }) });
      if (!r.ok) throw new Error(`Lỗi ${r.status}`);
      const url = URL.createObjectURL(await r.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = "SeoManagerAnh.cmd";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      setName("");
      load();
    } catch (e2) {
      setErr(errText(e2));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (a: LocalAgent) => {
    if (!confirm(`Gỡ "${a.name}"? Phần mềm trên máy đó sẽ ngừng gửi ảnh, ảnh xem trước của máy đó bị xóa khỏi app.`)) return;
    await api(`/agents/${a.id}`, { method: "DELETE" }).catch((e) => setErr(errText(e)));
    load();
  };
  return (
    <div className="card grid2">
      <div className="stack">
        <h2>Ảnh từ máy tính</h2>
        <p className="small muted" style={{ margin: 0 }}>Phần mềm nhỏ chạy ngầm trên máy nhà / máy công ty: gửi ảnh xem trước và tên file lên đây. Khi chọn ảnh cho bài, máy mới gửi ảnh gốc lên rồi app đưa vào Media của web. Không tốn chỗ Google Drive.</p>
        {list === null ? <p className="muted">Đang tải…</p> : list.length === 0 ? <p className="note">Chưa có máy nào. Đặt tên máy rồi bấm tải phần mềm.</p> : (
          <table className="table small">
            <thead><tr><th>Máy</th><th>Thư mục</th><th>Ảnh</th><th>Trạng thái</th><th></th></tr></thead>
            <tbody>{list.map((a) => (
              <tr key={a.id}>
                <td>{a.name}{a.computer && <div className="muted">{a.computer}</div>}</td>
                <td style={{ wordBreak: "break-all" }}>{a.folder || <span className="muted">chưa chọn</span>}</td>
                <td>{a.thumbs < a.images ? `${a.thumbs}/${a.images}` : a.images}</td>
                <td>{a.online ? <span className="badge ok">Đang bật</span> : <span className="badge">{a.lastSeen ? `Tắt (${new Date(a.lastSeen).toLocaleString("vi-VN")})` : "Chưa cài"}</span>}</td>
                <td><button className="btn small ghost danger" onClick={() => void remove(a)}>Gỡ</button></td>
              </tr>
            ))}</tbody>
          </table>
        )}
        <form className="row" onSubmit={download}>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Tên máy, vd: Máy nhà" maxLength={60} />
          <button className="btn primary" disabled={busy}>{busy ? "…" : "Tải phần mềm cho máy này"}</button>
        </form>
        {err && <p className="error">{err}</p>}
      </div>
      <div className="help">
        <h3>Cài trên mỗi máy (Windows 10/11)</h3>
        <ol>
          <li>Mở trang này trên máy cần cài, đặt tên máy, bấm <b>Tải phần mềm cho máy này</b>. Mỗi file chỉ dùng cho một máy.</li>
          <li>Mở file <code>SeoManagerAnh.cmd</code> vừa tải. Nếu Windows hiện cảnh báo xanh, bấm <b>More info</b> → <b>Run anyway</b>.</li>
          <li>Chọn thư mục ảnh. Nên chia thư mục con theo dự án và đặt tên file mô tả ảnh (vd: <code>Vinhomes Ocean Park/phối cảnh tổng thể.jpg</code>), vì app tìm ảnh theo tên.</li>
        </ol>
        <p className="muted small">Không cần quyền quản trị. Phần mềm tự chạy khi bật máy, tự cập nhật, chỉ đọc ảnh trong thư mục đã chọn. Máy tắt thì vẫn xem được ảnh đã có trong Media web, chỉ không lấy được ảnh gốc mới.</p>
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
