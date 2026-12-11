import type { WpSummary } from "../api";

export function ScoreBadge({ score }: { score: number | null }) {
  if (score === null) return <span className="muted">—</span>;
  const cls = score >= 85 ? "good" : score >= 70 ? "mid" : "bad";
  return <span className={`score ${cls}`}>{score}</span>;
}

export function StatusDot({ check }: { check: WpSummary["lastCheck"] }) {
  if (!check) return <span className="muted small">Chưa kiểm</span>;
  const ok = !check.error;
  return (
    <span className="status" title={`Kiểm lúc ${new Date(check.checkedAt).toLocaleString("vi-VN")}`}>
      <span className={`dot ${ok ? "up" : "down"}`} /> {ok ? "Hoạt động" : check.error}
    </span>
  );
}

export const fmtTime = (iso: string | null) => (iso ? new Date(iso).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" }) : "—");
