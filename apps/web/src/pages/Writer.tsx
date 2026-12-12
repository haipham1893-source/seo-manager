import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, errText, type Article, type ArticleImage, type LibImage, type WpMedia } from "../api";
import { ScoreBadge, fmtTime } from "./ui";
import { FacebookPanel } from "./Facebook";

const STATUS: Record<Article["status"], string> = { writing: "Claude đang viết…", ready: "Đã viết, chưa đăng", failed: "Lỗi", published: "Đã gửi lên WordPress" };

/** Settings card: connect Claude with the boss's Max plan (W15). */
export function ClaudeCard() {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => void api<{ configured: boolean }>("/claude/status").then((s) => setConfigured(s.configured)).catch((e) => setErr(errText(e))), []);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null); setMsg(null);
    try {
      const s = await api<{ configured: boolean }>("/claude/token", { method: "PUT", body: JSON.stringify({ token }) });
      setConfigured(s.configured); setToken(""); setMsg("Đã kết nối Claude.");
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const test = async () => {
    setBusy(true); setErr(null); setMsg(null);
    try {
      await api("/claude/test", { method: "POST" });
      setMsg("Claude trả lời bình thường.");
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!window.confirm("Gỡ kết nối Claude? Bài đang viết sẽ lỗi.")) return;
    await api("/claude/token", { method: "DELETE" });
    setConfigured(false);
  };

  return (
    <div className="card grid2">
      <div className="stack">
        <h2>Claude (viết bài)</h2>
        {configured === null ? <p className="muted">Đang tải…</p> : configured ? (
          <>
            <p><span className="badge ok">Đã kết nối</span> dùng gói Claude Max của sếp.</p>
            <div className="row">
              <button className="btn" onClick={test} disabled={busy}>{busy ? "Đang thử…" : "Thử kết nối"}</button>
              <button className="btn ghost danger" onClick={remove} disabled={busy}>Gỡ</button>
            </div>
          </>
        ) : (
          <form className="stack" onSubmit={save}>
            <label>Token Claude<input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="sk-ant-oat01-…" autoComplete="off" /></label>
            <button className="btn primary" disabled={busy || token.trim().length < 20}>{busy ? "Đang kiểm tra…" : "Lưu và kiểm tra"}</button>
          </form>
        )}
        {msg && <p className="note">{msg}</p>}
        {err && <p className="error">{err}</p>}
      </div>
      <div className="help">
        <h3>Lấy token (làm một lần, khoảng 1 phút)</h3>
        <ol>
          <li>Trên máy đã cài Claude Code, mở Terminal/PowerShell.</li>
          <li>Gõ <code>claude setup-token</code>, trình duyệt mở ra, đăng nhập tài khoản Claude Max.</li>
          <li>Chép chuỗi bắt đầu bằng <code>sk-ant-oat01-</code> dán vào ô bên trái.</li>
        </ol>
        <p className="small muted">Token được mã hóa trên máy chủ, không hiện lại. Bài viết tính vào hạn mức gói Max, không tốn thêm tiền.</p>
      </div>
    </div>
  );
}

/** Site tab: write with Claude (W16) and publish as a new WordPress post (W17). */
export function WriterTab({ id, wpConnected }: { id: string; wpConnected: boolean }) {
  const [list, setList] = useState<Article[] | null>(null);
  const [keyword, setKeyword] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const load = () => api<Article[]>(`/websites/${id}/articles`).then(setList).catch((e) => setErr(errText(e)));
  useEffect(() => void load(), [id]);
  // Poll while something is being written.
  useEffect(() => {
    window.clearTimeout(timer.current);
    if (list?.some((a) => a.status === "writing")) timer.current = window.setTimeout(load, 5000);
    return () => window.clearTimeout(timer.current);
  }, [list]);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      const a = await api<Article>(`/websites/${id}/articles`, { method: "POST", body: JSON.stringify({ keyword, notes }) });
      setKeyword(""); setNotes("");
      setList((l) => [a, ...(l ?? [])]);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const current = list?.find((a) => a.id === open) ?? null;
  if (current) return <ArticleView a={current} siteId={id} wpConnected={wpConnected} onBack={() => setOpen(null)} onChange={(a) => setList((l) => (l ?? []).map((x) => (x.id === a.id ? a : x)))} onRemoved={() => { setOpen(null); void load(); }} />;

  return (
    <div className="stack">
      <form className="card stack" onSubmit={create}>
        <h2>Viết bài mới</h2>
        <div className="grid2">
          <label>Từ khóa chính<input value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="vd: mua nhà quận 7" required minLength={2} /></label>
          <label>Ghi chú cho Claude (không bắt buộc)<input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="vd: giọng thân thiện, nhắc dự án ABC" /></label>
        </div>
        <div className="row between">
          <p className="small muted">Claude viết khoảng 1.200–1.800 từ, có tiêu đề, mô tả, H2 và liên kết tới bài sẵn có. Mất 1–3 phút, sếp có thể làm việc khác.</p>
          <button className="btn primary" disabled={busy || keyword.trim().length < 2}>{busy ? "Đang gửi…" : "Viết bài"}</button>
        </div>
        {err && <p className="error">{err}</p>}
      </form>
      <div className="card">
        {!list ? <p className="muted">Đang tải…</p> : list.length === 0 ? <p className="empty">Chưa có bài nào. Nhập từ khóa ở trên để Claude viết.</p> : (
          <table className="table clickable">
            <thead><tr><th>Bài</th><th>Trạng thái</th><th className="right">Điểm SEO</th><th>Tạo lúc</th></tr></thead>
            <tbody>
              {list.map((a) => (
                <tr key={a.id} onClick={() => setOpen(a.id)}>
                  <td className="post-title"><div className="strong">{a.title || a.keyword}</div><div className="small muted">Từ khóa: {a.keyword}</div></td>
                  <td>{a.status === "published" ? <span className="badge ok">{a.wpStatus === "publish" ? "Đã đăng" : "Nháp trên WordPress"}</span> : a.status === "failed" ? <span className="text-danger">Lỗi</span> : STATUS[a.status]}</td>
                  <td className="right"><ScoreBadge score={a.score} /></td>
                  <td className="small muted">{fmtTime(a.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function ArticleView({ a, siteId, wpConnected, onBack, onChange, onRemoved }: {
  a: Article; siteId: string; wpConnected: boolean; onBack: () => void; onChange: (a: Article) => void; onRemoved: () => void;
}) {
  const [edit, setEdit] = useState(false);
  const [title, setTitle] = useState(a.title);
  const [metaDesc, setMetaDesc] = useState(a.metaDesc);
  const [slug, setSlug] = useState(a.slug);
  const [html, setHtml] = useState(a.html);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const base = `/websites/${siteId}/articles/${a.id}`;
  useEffect(() => { setTitle(a.title); setMetaDesc(a.metaDesc); setSlug(a.slug); setHtml(a.html); }, [a.updatedAt]);

  const run = async (name: string, fn: () => Promise<Article | void>) => {
    setBusy(name); setErr(null);
    try {
      const r = await fn();
      if (r) onChange(r);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(null);
    }
  };
  const save = () => run("save", async () => { const r = await api<Article>(base, { method: "PATCH", body: JSON.stringify({ title, metaDesc, slug, html }) }); setEdit(false); return r; });
  const publish = (status: "draft" | "publish") => run(status, () => api<Article>(`${base}/publish`, { method: "POST", body: JSON.stringify({ status }) }));
  const rewrite = () => run("rewrite", () => api<Article>(`${base}/rewrite`, { method: "POST" }));
  const remove = () => {
    if (!window.confirm(`Xóa bài "${a.title || a.keyword}" khỏi danh sách? Bài trên WordPress (nếu có) vẫn giữ nguyên.`)) return;
    void run("remove", async () => { await api(base, { method: "DELETE" }); onRemoved(); });
  };

  return (
    <div className="stack">
      <button className="link" onClick={onBack}>← Danh sách bài</button>
      <div className="card stack">
        <div className="row between">
          <div>
            <div className="small muted">Từ khóa: {a.keyword} · {STATUS[a.status]}</div>
            <h2 style={{ margin: "4px 0" }}>{a.title || a.keyword}</h2>
            {a.wpLink && <a href={a.wpLink} target="_blank" rel="noreferrer">{a.wpStatus === "publish" ? "Xem bài trên web" : "Mở bản nháp trên WordPress"} ↗</a>}
          </div>
          <ScoreBadge score={a.score} />
        </div>
        {a.status === "writing" && <p className="note">Claude đang viết, trang tự cập nhật khi xong.</p>}
        {a.error && <p className="error">{a.error}</p>}
        {err && <p className="error">{err}</p>}
        <div className="row">
          {a.status === "ready" && !edit && <>
            <button className="btn primary" onClick={() => publish("publish")} disabled={!!busy || !wpConnected}>{busy === "publish" ? "Đang đăng…" : "Đăng ngay"}</button>
            <button className="btn" onClick={() => publish("draft")} disabled={!!busy || !wpConnected}>{busy === "draft" ? "Đang gửi…" : "Lưu nháp trên WordPress"}</button>
            <button className="btn" onClick={() => setEdit(true)} disabled={!!busy}>Sửa</button>
          </>}
          {(a.status === "ready" || a.status === "failed") && !edit && <button className="btn" onClick={rewrite} disabled={!!busy}>Viết lại</button>}
          {edit && <>
            <button className="btn primary" onClick={save} disabled={!!busy}>{busy === "save" ? "Đang lưu…" : "Lưu"}</button>
            <button className="btn ghost" onClick={() => setEdit(false)}>Hủy</button>
          </>}
          {a.status !== "writing" && !edit && <button className="btn ghost danger" onClick={remove} disabled={!!busy}>Xóa khỏi danh sách</button>}
        </div>
        {a.status === "ready" && !wpConnected && <p className="note">Kết nối WordPress ở tab "Bài viết & SEO" để đăng bài.</p>}
      </div>
      {(a.status === "ready" || a.status === "published") && (
        <div className="grid2" style={{ gridTemplateColumns: "2fr 1fr" }}>
          <div className="card stack">
            {edit ? <>
              <label>Tiêu đề ({title.length} ký tự)<input value={title} onChange={(e) => setTitle(e.target.value)} /></label>
              <label>Mô tả meta ({metaDesc.length} ký tự)<textarea rows={3} value={metaDesc} onChange={(e) => setMetaDesc(e.target.value)} /></label>
              <label>Đường dẫn<input value={slug} onChange={(e) => setSlug(e.target.value)} /></label>
              <label>Nội dung (HTML)<textarea rows={24} value={html} onChange={(e) => setHtml(e.target.value)} style={{ fontFamily: "monospace", fontSize: 13 }} /></label>
            </> : <>
              <div className="small muted">/{a.slug}</div>
              <p className="muted" style={{ margin: 0 }}>{a.metaDesc}</p>
              <article className="article" dangerouslySetInnerHTML={{ __html: a.preview }} />
            </>}
          </div>
          <div className="stack">
          <ImagesPanel a={a} siteId={siteId} onChange={onChange} />
          <FacebookPanel a={a} siteId={siteId} onChange={onChange} />
          <div className="card stack">
            <h3 style={{ margin: 0 }}>Chấm điểm SEO</h3>
            <ul className="issues">
              {a.issues.length === 0 ? <li className="ok">Đạt hết các tiêu chí</li> : a.issues.map((i) => <li key={i.code} className={i.severity}>{i.message}</li>)}
            </ul>
          </div>
          </div>
        </div>
      )}
    </div>
  );
}

const toBase64 = (f: File) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(",")[1] ?? "");
    r.onerror = () => rej(r.error);
    r.readAsDataURL(f);
  });

/** Images of an article (W19): first = featured image; pick from the site's Media library or upload. */
function ImagesPanel({ a, siteId, onChange }: { a: Article; siteId: string; onChange: (a: Article) => void }) {
  const editable = a.status === "ready";
  const [q, setQ] = useState(a.keyword);
  const [results, setResults] = useState<LibImage[] | null>(null);
  const [source, setSource] = useState<LibImage["source"]>("wp");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [alts, setAlts] = useState<Record<number, string>>({});

  const save = async (images: ArticleImage[]) => {
    setErr(null);
    try {
      onChange(await api<Article>(`/websites/${siteId}/articles/${a.id}`, { method: "PATCH", body: JSON.stringify({ images }) }));
    } catch (e) {
      setErr(errText(e));
    }
  };
  const search = async (src = source) => {
    setBusy("search"); setErr(null);
    try { setResults(await api<LibImage[]>(`/websites/${siteId}/images?source=${src}&q=${encodeURIComponent(q)}`)); } catch (e) { setErr(errText(e)); } finally { setBusy(null); }
  };
  const nextAlt = () => (a.images.length === 0 ? a.title : `${a.keyword} - ảnh ${a.images.length + 1}`);
  const add = (m: WpMedia) => {
    if (a.images.some((i) => i.wpId === m.id) || a.images.length >= 6) return;
    void save([...a.images, { wpId: m.id, url: m.url, thumb: m.thumb, alt: m.alt || nextAlt() }]);
  };
  /** Outside images (Fanpage, Openverse) are copied into the site's Media library first. */
  const pick = async (im: LibImage) => {
    if (a.images.length >= 6 || a.images.some((i) => i.url === im.url)) return;
    if (im.wpId) return add({ id: im.wpId, url: im.url, thumb: im.thumb, alt: "", title: im.title });
    setBusy("import"); setErr(null);
    try {
      const r = await api<ArticleImage>(`/websites/${siteId}/images/import`, { method: "POST", body: JSON.stringify({ source: im.source, url: im.url, thumb: im.thumb, title: im.title, credit: im.credit, alt: nextAlt() }) });
      await save([...a.images, r]);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(null);
    }
  };
  const upload = async (f: File) => {
    setBusy("upload"); setErr(null);
    try {
      const alt = a.images.length === 0 ? a.title : `${a.keyword} - ảnh ${a.images.length + 1}`;
      const m = await api<WpMedia>(`/websites/${siteId}/media`, { method: "POST", body: JSON.stringify({ filename: f.name, mime: f.type, dataBase64: await toBase64(f), alt }) });
      add({ ...m, alt });
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(null);
    }
  };
  const move = (i: number) => void save([a.images[i]!, ...a.images.filter((_, k) => k !== i)]);
  const remove = (i: number) => void save(a.images.filter((_, k) => k !== i));
  const saveAlt = (i: number) => {
    const v = alts[a.images[i]!.wpId];
    if (v === undefined || v === a.images[i]!.alt) return;
    void save(a.images.map((im, k) => (k === i ? { ...im, alt: v } : im)));
  };

  return (
    <div className="card stack">
      <h3 style={{ margin: 0 }}>Ảnh ({a.images.length})</h3>
      {a.images.length === 0 && <p className="small muted" style={{ margin: 0 }}>Chưa có ảnh. Tìm trong thư viện ảnh của web hoặc tải ảnh lên.</p>}
      {a.images.map((im, i) => (
        <div key={im.wpId} className="img-row">
          <img src={im.thumb || im.url} alt="" />
          <div className="stack" style={{ gap: 4, flex: 1 }}>
            <span className="small strong">{i === 0 ? "Ảnh đại diện" : `Ảnh trong bài ${i}`}</span>
            {im.credit && <span className="small muted">{im.credit}</span>}
            <input className="small" value={alts[im.wpId] ?? im.alt} disabled={!editable} onChange={(e) => setAlts((m) => ({ ...m, [im.wpId]: e.target.value }))} onBlur={() => saveAlt(i)} title="Mô tả ảnh (alt)" />
            {editable && <div className="row">
              {i > 0 && <button className="btn small" onClick={() => move(i)}>Làm ảnh đại diện</button>}
              <button className="btn small ghost danger" onClick={() => remove(i)}>Bỏ</button>
            </div>}
          </div>
        </div>
      ))}
      {editable && <>
        <div className="seg">
          {([["wp", "Media web"], ["local", "Máy tính"], ["fanpage", "Fanpage"], ["openverse", "Bản quyền mở"]] as const).map(([k, l]) => (
            <button key={k} className={source === k ? "on" : ""} onClick={() => { setSource(k); setResults(null); void search(k); }}>{l}</button>
          ))}
        </div>
        <div className="row">
          <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void search()} placeholder="Từ khóa tìm ảnh" />
          <button className="btn small" onClick={() => void search()} disabled={!!busy}>{busy === "search" ? "…" : "Tìm"}</button>
        </div>
        {busy === "import" && <p className="small muted" style={{ margin: 0 }}>{source === "local" ? "Đang lấy ảnh gốc từ máy tính rồi đưa vào Media của web…" : "Đang đưa ảnh vào Media của web…"}</p>}
        {source === "openverse" && <p className="small muted" style={{ margin: 0 }}>Chỉ ảnh giấy phép mở cho dùng thương mại; tên tác giả tự ghi dưới ảnh.</p>}
        {results && (results.length === 0 ? <p className="small muted" style={{ margin: 0 }}>{source === "fanpage" ? "Không có ảnh Fanpage nào có chú thích khớp (hoặc web chưa gắn Fanpage)." : source === "local" ? "Không thấy ảnh khớp trên máy tính đang bật (hoặc chưa cài phần mềm lấy ảnh, xem Cài đặt). Ảnh tìm theo tên thư mục và tên file." : "Không thấy ảnh nào. Thử từ ngắn hơn (vd: tên dự án)."}</p> : (
          <div className="img-grid">
            {results.map((m) => {
              const used = a.images.some((i) => i.url === m.url || (m.wpId !== null && i.wpId === m.wpId));
              return <button key={m.url} className={`img-pick ${used ? "used" : ""}`} onClick={() => void pick(m)} title={m.credit ?? m.title} disabled={!!busy}><img src={m.thumb} alt="" /></button>;
            })}
          </div>
        ))}
        <label className="btn small file">{busy === "upload" ? "Đang tải lên…" : "Tải ảnh từ máy lên"}<input type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} /></label>
      </>}
      {err && <p className="error">{err}</p>}
    </div>
  );
}
