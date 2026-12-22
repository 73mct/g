import React, { useEffect, useMemo, useRef, useState } from "react";
import { createChart, AreaSeries, ColorType, type UTCTimestamp } from "lightweight-charts";
import { ChevronLeft, ChevronRight, Image as ImageIcon, X } from "lucide-react";
import { api } from "../lib/api";
import type { SessionInfo, SessionStats, TradeRecord } from "../types";

interface Props { session: SessionInfo | null; }

export const JournalView: React.FC<Props> = ({ session }) => {
  const [stats, setStats] = useState<SessionStats | null>(null);
  const [trades, setTrades] = useState<TradeRecord[]>([]);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [calMonth, setCalMonth] = useState<Date>(() => new Date());
  const equityRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!session) return;
    Promise.all([api.getSessionStats(session.id), api.listTrades(session.id)]).then(([st, tr]) => {
      setStats(st); setTrades(tr);
      setCalMonth(new Date((tr.length > 0 ? tr[0].open_ts : session.cursor_ts) * 1000));
    });
  }, [session]);

  useEffect(() => {
    if (!equityRef.current || !stats || stats.equity_curve.length < 2) return;
    const chart = createChart(equityRef.current, {
      height: 170,
      layout: { background: { type: ColorType.Solid, color: "#131722" }, textColor: "#787b86", fontSize: 10 },
      grid: { vertLines: { visible: false }, horzLines: { color: "rgba(255,255,255,0.04)" } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, timeVisible: true },
    });
    const isUp = stats.net_pnl >= 0;
    const area = chart.addSeries(AreaSeries, {
      lineColor: isUp ? "#089981" : "#f23645",
      topColor: isUp ? "rgba(8,153,129,0.35)" : "rgba(242,54,69,0.35)",
      bottomColor: "rgba(19,23,34,0.0)", lineWidth: 2,
    });
    area.setData(stats.equity_curve.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [stats]);

  const dailyMap = useMemo(() => {
    const map = new Map<string, { pnl: number; count: number }>();
    for (const t of trades) {
      if (t.status !== "closed") continue;
      const key = new Date((t.close_ts ?? t.open_ts) * 1000).toISOString().slice(0, 10);
      const cur = map.get(key) ?? { pnl: 0, count: 0 };
      cur.pnl += t.pnl; cur.count += 1; map.set(key, cur);
    }
    return map;
  }, [trades]);

  const calendarCells = useMemo(() => {
    const year = calMonth.getUTCFullYear();
    const month = calMonth.getUTCMonth();
    const firstDay = new Date(Date.UTC(year, month, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const cells: { key: string; day: number | null }[] = [];
    for (let i = 0; i < firstDay; i++) cells.push({ key: `e_${i}`, day: null });
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({ key: `${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`, day: d });
    }
    return cells;
  }, [calMonth]);

  const filteredTrades = selectedDay
    ? trades.filter((t) => new Date((t.close_ts ?? t.open_ts) * 1000).toISOString().slice(0, 10) === selectedDay)
    : trades;

  const openImg = async (fileName: string) => {
    if (!fileName) return;
    const url = await api.getScreenshotDataUrl(fileName);
    if (url) setPreviewUrl(url);
  };

  if (!session) {
    return (
      <div className="page"><div className="card"><div className="muted">Select or create a Replay Session to open your TradeZella-style Journal.</div></div></div>
    );
  }

  return (
    <div className="page">
      <div className="page-header">
        <span className="page-title">Journal • {session.name}</span>
        <span className="pill gold">{session.symbol}</span>
      </div>

      {stats && (
        <div className="zella-kpi-grid">
          <div className="zella-card">
            <span className="label">Net P&L</span>
            <div className="zella-val" style={{ color: stats.net_pnl >= 0 ? "var(--bull)" : "var(--bear)" }}>
              {stats.net_pnl >= 0 ? "+" : ""}${stats.net_pnl.toFixed(2)}
            </div>
            <span className="muted">{stats.return_pct.toFixed(2)}% return</span>
          </div>
          <div className="zella-card">
            <span className="label">Trade Win %</span>
            <div className="zella-val">{stats.win_rate.toFixed(1)}%</div>
            <div className="zella-bar-track">
              <div style={{ width: `${stats.win_rate}%`, background: "var(--bull)" }} />
              <div style={{ width: `${100 - stats.win_rate}%`, background: "var(--bear)" }} />
            </div>
            <span className="muted">{stats.wins}W / {stats.losses}L</span>
          </div>
          <div className="zella-card">
            <span className="label">Profit Factor</span>
            <div className="zella-val" style={{ color: stats.profit_factor >= 1.5 ? "var(--bull)" : "#fff" }}>{stats.profit_factor.toFixed(2)}</div>
            <span className="muted">Avg R: {stats.avg_r.toFixed(2)}R</span>
          </div>
          <div className="zella-card">
            <span className="label">Max Drawdown</span>
            <div className="zella-val" style={{ color: "var(--bear)" }}>-{stats.max_drawdown_pct.toFixed(2)}%</div>
            <span className="muted">Expectancy: ${stats.expectancy.toFixed(2)}</span>
          </div>
        </div>
      )}

      <div className="card">
        <div className="row-between">
          <strong style={{ fontSize: 13 }}>{calMonth.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })}</strong>
          <div className="row">
            {selectedDay && <button className="btn btn-sm" onClick={() => setSelectedDay(null)}>All Days</button>}
            <button className="btn btn-icon" onClick={() => setCalMonth(new Date(Date.UTC(calMonth.getUTCFullYear(), calMonth.getUTCMonth() - 1, 1)))}><ChevronLeft size={14} /></button>
            <button className="btn btn-icon" onClick={() => setCalMonth(new Date(Date.UTC(calMonth.getUTCFullYear(), calMonth.getUTCMonth() + 1, 1)))}><ChevronRight size={14} /></button>
          </div>
        </div>
        <div className="cal-grid">
          {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((d) => <div className="cal-head" key={d}>{d}</div>)}
          {calendarCells.map((c) => {
            if (!c.day) return <div key={c.key} />;
            const info = dailyMap.get(c.key);
            return (
              <div key={c.key} className={`cal-day ${info ? (info.pnl >= 0 ? "win" : "loss") : ""} ${selectedDay === c.key ? "selected" : ""}`} onClick={() => setSelectedDay(selectedDay === c.key ? null : c.key)}>
                <span style={{ color: "var(--muted)", fontWeight: 600 }}>{c.day}</span>
                {info && (
                  <>
                    <div className="cal-pnl" style={{ color: info.pnl >= 0 ? "var(--bull)" : "var(--bear)" }}>{info.pnl >= 0 ? "+" : ""}${Math.round(info.pnl)}</div>
                    <span style={{ fontSize: 8, textAlign: "center", color: "var(--muted)" }}>{info.count}t</span>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {stats && stats.equity_curve.length >= 2 && (
        <div className="card"><span className="label">Cumulative Equity Curve</span><div ref={equityRef} style={{ width: "100%", height: 170 }} /></div>
      )}

      <span className="label">{selectedDay ? `Trades on ${selectedDay}` : "All Trades"} ({filteredTrades.length})</span>
      {filteredTrades.map((t) => (
        <div className="card" key={t.id}>
          <div className="row-between">
            <div className="row">
              <span className={`pill ${t.side === "buy" ? "bull" : "bear"}`}>{t.side.toUpperCase()} {t.lots}</span>
              <span className="pill">{t.market_session}</span>
              {t.setup_tags && <span className="pill gold">{t.setup_tags}</span>}
            </div>
            <strong style={{ color: t.status === "open" ? "#60a5fa" : t.pnl >= 0 ? "var(--bull)" : "var(--bear)" }}>
              {t.status === "open" ? "OPEN" : `${t.pnl >= 0 ? "+" : ""}$${t.pnl.toFixed(2)} (${t.r_multiple.toFixed(1)}R)`}
            </strong>
          </div>
          <div className="muted">
            Entry: {t.entry_price.toFixed(2)}{t.exit_price ? ` → Exit: ${t.exit_price.toFixed(2)}` : ""} • {new Date(t.open_ts * 1000).toISOString().slice(0, 16).replace("T", " ")}
          </div>
          <div className="row">
            {t.entry_img && <button className="btn btn-sm" onClick={() => openImg(t.entry_img)}><ImageIcon size={13} /> Entry Shot</button>}
            {t.exit_img && <button className="btn btn-sm" onClick={() => openImg(t.exit_img)}><ImageIcon size={13} /> Exit Shot</button>}
          </div>
        </div>
      ))}

      {previewUrl && (
        <div className="sheet-backdrop" style={{ alignItems: "center", justifyContent: "center", padding: 12 }} onClick={() => setPreviewUrl(null)}>
          <div className="card" style={{ maxWidth: "100%", maxHeight: "90vh" }} onClick={(e) => e.stopPropagation()}>
            <div className="row-between"><strong>Trade Screenshot</strong><button className="btn btn-sm" onClick={() => setPreviewUrl(null)}><X size={14} /></button></div>
            <img src={previewUrl} alt="Trade chart" style={{ width: "100%", borderRadius: 8 }} />
          </div>
        </div>
      )}
    </div>
  );
};
