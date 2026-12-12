import { useEffect, useState } from "react";
import { api, type SystemInfo } from "../api";
import { Settings } from "./Settings";
import { Websites } from "./Websites";
import { OverviewPage } from "./Overview";

type Page = "overview" | "websites" | "settings";
const NAV: { id: Page; label: string; icon: string }[] = [
  { id: "overview", label: "Tổng quan", icon: "📊" },
  { id: "websites", label: "Website", icon: "🌐" },
  { id: "settings", label: "Cài đặt", icon: "⚙️" },
];
const SOON: string[] = [];

export function Shell({ username, onLogout }: { username: string; onLogout: () => void }) {
  const [page, setPage] = useState<Page>(window.location.pathname.startsWith("/settings") ? "settings" : "overview");
  const [openSite, setOpenSite] = useState<string | null>(null);
  const [sys, setSys] = useState<SystemInfo | null>(null);
  useEffect(() => {
    void api<SystemInfo>("/system").then(setSys).catch(() => undefined);
  }, []);
  const logout = async () => {
    await api("/auth/logout", { method: "POST" });
    onLogout();
  };
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">SEO Manager</div>
        <nav>
          {NAV.map((n) => (
            <button key={n.id} className={`nav ${page === n.id ? "active" : ""}`} onClick={() => { setPage(n.id); setOpenSite(null); }}>
              <span>{n.icon}</span> {n.label}
            </button>
          ))}
          {SOON.length > 0 && <div className="nav-group">Sắp có</div>}
          {SOON.map((s) => (
            <div key={s} className="nav disabled">{s}</div>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div>{username}</div>
          <div className="muted small">v{sys?.version ?? "…"}</div>
          <button className="btn ghost small" onClick={() => void logout()}>Đăng xuất</button>
        </div>
      </aside>
      <main className="content">{page === "overview" ? <OverviewPage onOpenSite={(id) => { setOpenSite(id); setPage("websites"); }} /> : page === "websites" ? <Websites key={openSite ?? "list"} initialOpen={openSite} /> : <Settings sys={sys} onLoggedOut={onLogout} />}</main>
    </div>
  );
}
