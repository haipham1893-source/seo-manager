import { useEffect, useState, type FormEvent } from "react";
import { api, errText, type Article, type FbStatus, type Website } from "../api";

/** Settings card: connect Facebook Pages (W20). */
export function FacebookCard() {
  const [st, setSt] = useState<FbStatus | null>(null);
  const [sites, setSites] = useState<Website[]>([]);
  const [appId, setAppId] = useState("");
  const [appSecret, setAppSecret] = useState("");
  const [userToken, setUserToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [form, setForm] = useState(false);
  const load = () => api<FbStatus>("/fb/status").then((s) => { setSt(s); if (s.appId) setAppId(s.appId); }).catch((e) => setErr(errText(e)));
  useEffect(() => { void load(); void api<Website[]>("/websites").then(setSites).catch(() => undefined); }, []);

  const connect = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null); setMsg(null);
    try {
      const s = await api<FbStatus>("/fb/connect", { method: "PUT", body: JSON.stringify({ appId, appSecret, userToken }) });
      setSt(s); setAppSecret(""); setUserToken(""); setForm(false);
      setMsg(`Đã kết nối ${s.pages.length} Fanpage. Gắn từng Fanpage với website bên dưới.`);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const setPage = async (pid: string, body: { websiteId?: string | null; autoPost?: boolean }) => {
    try { setSt(await api<FbStatus>(`/fb/pages/${pid}`, { method: "PATCH", body: JSON.stringify(body) })); } catch (e) { setErr(errText(e)); }
  };
  const disconnect = async () => {
    if (!window.confirm("Ngắt kết nối Facebook? Mã truy cập các Fanpage sẽ bị xóa khỏi máy chủ.")) return;
    await api("/fb", { method: "DELETE" });
    await load();
  };
  const origin = window.location.origin;
  const connected = !!st && st.pages.length > 0;

  return (
    <div className="card grid2">
      <div className="stack">
        <h2>Fanpage Facebook</h2>
        {!st ? <p className="muted">Đang tải…</p> : connected && !form ? (
          <>
            <table className="table">
              <thead><tr><th>Fanpage</th><th>Gắn với website</th><th>Tự đăng</th></tr></thead>
              <tbody>
                {st.pages.map((p) => (
                  <tr key={p.pageId}>
                    <td><div className="row" style={{ alignItems: "center" }}>{p.picture && <img src={p.picture} alt="" width={28} height={28} style={{ borderRadius: 99 }} />}<div><div className="strong">{p.name}</div>{!p.canPost && <div className="small text-danger">Không có quyền đăng</div>}</div></div></td>
                    <td>
                      <select value={p.websiteId ?? ""} onChange={(e) => void setPage(p.pageId, { websiteId: e.target.value || null })}>
                        <option value="">— Không gắn —</option>
                        {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </select>
                    </td>
                    <td><input type="checkbox" checked={p.autoPost} disabled={!p.websiteId} onChange={(e) => void setPage(p.pageId, { autoPost: e.target.checked })} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="small muted" style={{ margin: 0 }}>Khi bấm <b>Đăng ngay</b> một bài Claude viết, bài tự đăng lên các Fanpage gắn với web đó (có tích Tự đăng).</p>
            <div className="row">
              <button className="btn ghost" onClick={() => setForm(true)}>Kết nối lại / thêm Fanpage</button>
              <button className="btn ghost danger" onClick={() => void disconnect()}>Ngắt kết nối</button>
            </div>
          </>
        ) : (
          <form className="stack" onSubmit={(e) => void connect(e)}>
            <p className="muted" style={{ margin: 0 }}>Làm bước 1–4 bên cạnh, rồi dán 3 mã vào đây.</p>
            <label>App ID<input value={appId} onChange={(e) => setAppId(e.target.value)} placeholder="vd: 1234567890123456" autoComplete="off" /></label>
            <label>App Secret<input type="password" value={appSecret} onChange={(e) => setAppSecret(e.target.value)} autoComplete="off" /></label>
            <label>Token người dùng (từ Graph API Explorer)<input type="password" value={userToken} onChange={(e) => setUserToken(e.target.value)} placeholder="EAA…" autoComplete="off" /></label>
            <div className="row">
              <button className="btn primary" disabled={busy || !appId || !appSecret || !userToken}>{busy ? "Đang kết nối…" : "Kết nối Fanpage"}</button>
              {connected && <button type="button" className="btn ghost" onClick={() => setForm(false)}>Hủy</button>}
            </div>
          </form>
        )}
        {msg && <p className="note">{msg}</p>}
        {err && <div className="error">{err}</div>}
      </div>
      <div className="help">
        <h3>Thiết lập một lần (khoảng 10 phút, miễn phí)</h3>
        <ol>
          <li>Mở <a href="https://developers.facebook.com/apps/creation/" target="_blank" rel="noreferrer">Meta for Developers → Create app</a> bằng Facebook đang quản trị Fanpage. Đặt tên “SEO Manager”, ở bước Use case chọn <b>Manage everything on your Page</b> (Quản lý mọi thứ trên Trang), bấm tạo.</li>
          <li>Trong app: <b>Use cases → Customize</b>, bấm <b>Add</b> cho quyền <b>pages_manage_posts</b> và <b>pages_read_engagement</b>.</li>
          <li><b>App settings → Basic</b>: chép <b>App ID</b> và <b>App Secret</b>. Điền Privacy Policy URL <code>{origin}/privacy.html</code>, User data deletion URL <code>{origin}/data-deletion.html</code>, chọn Category, thêm icon, Save. Rồi bấm <b>Publish</b> (chuyển app sang <b>Live</b>) — nếu không, bài đăng chỉ mình sếp nhìn thấy.</li>
          <li>Mở <a href="https://developers.facebook.com/tools/explorer/" target="_blank" rel="noreferrer">Graph API Explorer</a>: chọn app “SEO Manager”, User or Page = <b>Get User Access Token</b>, thêm quyền <b>pages_show_list, pages_manage_posts, pages_read_engagement</b>, bấm <b>Generate Access Token</b>, chọn tất cả Fanpage, rồi chép token (bắt đầu bằng EAA).</li>
        </ol>
        <p className="muted small">App tự đổi sang mã Trang không hết hạn, mã hóa trên máy chủ. Mã chỉ mất hiệu lực khi sếp đổi mật khẩu Facebook hoặc gỡ app; khi đó làm lại bước 4.</p>
      </div>
    </div>
  );
}

/** Article panel: Facebook text + results + manual post (W20). */
export function FacebookPanel({ a, siteId, onChange }: { a: Article; siteId: string; onChange: (a: Article) => void }) {
  const [text, setText] = useState(a.fbText);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => setText(a.fbText), [a.id, a.fbText]);
  const base = `/websites/${siteId}/articles/${a.id}`;
  const saveText = async () => {
    if (text === a.fbText) return;
    try { onChange(await api<Article>(base, { method: "PATCH", body: JSON.stringify({ fbText: text }) })); } catch (e) { setErr(errText(e)); }
  };
  const post = async () => {
    setBusy(true); setErr(null);
    try {
      await saveText();
      onChange(await api<Article>(`${base}/facebook`, { method: "POST" }));
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const live = a.status === "published" && a.wpStatus === "publish";
  const [writing, setWriting] = useState(false);
  const writeCaption = async () => {
    setWriting(true); setErr(null);
    try { onChange(await api<Article>(`${base}/fb-text`, { method: "POST" })); } catch (e) { setErr(errText(e)); } finally { setWriting(false); }
  };
  return (
    <div className="card stack">
      <h3 style={{ margin: 0 }}>Đăng Fanpage</h3>
      <button className="btn small" onClick={() => void writeCaption()} disabled={writing}>{writing ? "Claude đang viết…" : text ? "Claude viết lại caption" : "Claude viết caption"}</button>
      <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => void saveText()} placeholder="Đoạn đăng Facebook (link bài tự gắn kèm)" />
      {a.fbPosts.map((p, i) => (
        <div key={i} className="small">
          {p.postId ? <span className="up-txt">✓ {p.pageName}: <a href={`https://www.facebook.com/${p.postId}`} target="_blank" rel="noreferrer">xem bài</a></span> : <span className="text-danger">✗ {p.pageName}: {p.error}</span>}
        </div>
      ))}
      {live ? <button className="btn small" onClick={() => void post()} disabled={busy}>{busy ? "Đang đăng…" : a.fbPosts.length ? "Đăng lại lên Fanpage" : "Đăng lên Fanpage"}</button>
        : <p className="small muted" style={{ margin: 0 }}>Bấm <b>Đăng ngay</b> là bài tự lên các Fanpage gắn với web này.</p>}
      {err && <p className="error">{err}</p>}
    </div>
  );
}
