import React, { useEffect, useRef, useState } from "react";
import {
  createChart,
  AreaSeries,
  ColorType,
  type UTCTimestamp,
} from "lightweight-charts";
import { Image as ImageIcon, X } from "lucide-react";
import { api } from "../lib/api";
import type { SessionInfo, SessionStats, TradeRecord } from "../types";

interface Props {
  session: SessionInfo | null;
}

export const JournalView: React.FC<Props> = ({ session }) => {
  const [stats, setStats] = useState<SessionStats | null>(null);
  const [trades, setTrades] = useState<TradeRecord[]>([]);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const equityRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!session) return;
    Promise.all([
      api.getSessionStats(session.id),
      api.listTrades(session.id),
    ]).then(([st, tr]) => {
      setStats(st);
      setTrades(tr);
    });
  }, [session]);

  useEffect(() => {
    if (!equityRef.current || !stats || stats.equity_curve.length < 2) return;
    const chart = createChart(equityRef.current, {
      height: 180,
      layout: {
        background: { type: ColorType.Solid, color: "#131722" },
        textColor: "#848e9c",
        fontSize: 10,
      },
      grid: {
        vertLines: { visible: false },
        horzLines: { color: "#1c212e" },
      },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, timeVisible: true },
    });
    const isUp = stats.net_pnl >= 0;
    const area = chart.addSeries(AreaSeries, {
      lineColor: isUp ? "#26a69a" : "#ef5350",
      topColor: isUp ? "rgba(38,166,154,0.35)" : "rgba(239,83,80,0.35)",
      bottomColor: "rgba(19,23,34,0.0)",
      lineWidth: 2,
    });
    area.setData(
      stats.equity_curve.map((p) => ({
        time: p.time as UTCTimestamp,
        value: p.value,
      }))
    );
    chart.timeScale().fitContent();

    return () => chart.remove();
  }, [stats]);

  const openImg = async (fileName: string) => {
    if (!fileName) return;
    const url = await api.getScreenshotDataUrl(fileName);
    if (url) setPreviewUrl(url);
  };

  if (!session) {
    return (
      <div className="page">
        <div className="card">
          <div className="muted">
            Select or create a Replay Session to view your Trade Journal,
            Screenshots, Profit Factor, and Equity Curve.
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page-header">
        <span className="page-title">Journal • {session.name}</span>
        <span className="pill gold">{session.symbol}</span>
      </div>

      {stats && (
        <>
          <div className="kpi-grid">
            <div className="kpi-box">
              <div className="label">Profit Factor</div>
              <div
                className="kpi-val"
                style={{
                  color:
                    stats.profit_factor >= 1.5 ? "var(--bull)" : "var(--gold)",
                }}
              >
                {stats.profit_factor.toFixed(2)}
              </div>
            </div>
            <div className="kpi-box">
              <div className="label">Win Rate</div>
              <div className="kpi-val">
                {stats.win_rate.toFixed(1)}%{" "}
                <span className="muted">
                  ({stats.wins}W / {stats.losses}L)
                </span>
              </div>
            </div>
            <div className="kpi-box">
              <div className="label">Net PnL</div>
              <div
                className="kpi-val"
                style={{
                  color: stats.net_pnl >= 0 ? "var(--bull)" : "var(--bear)",
                }}
              >
                {stats.net_pnl >= 0 ? "+" : ""}${stats.net_pnl.toFixed(2)} (
                {stats.return_pct.toFixed(1)}%)
              </div>
            </div>
            <div className="kpi-box">
              <div className="label">Max Drawdown</div>
              <div className="kpi-val" style={{ color: "var(--bear)" }}>
                -{stats.max_drawdown_pct.toFixed(2)}%
              </div>
            </div>
            <div className="kpi-box">
              <div className="label">Avg R-Multiple</div>
              <div className="kpi-val">{stats.avg_r.toFixed(2)}R</div>
            </div>
            <div className="kpi-box">
              <div className="label">Expectancy / Trade</div>
              <div className="kpi-val">${stats.expectancy.toFixed(2)}</div>
            </div>
          </div>

          <div className="card">
            <span className="label">Equity Curve</span>
            {stats.equity_curve.length < 2 ? (
              <div className="muted">
                Close at least 1 trade to plot the equity curve.
              </div>
            ) : (
              <div ref={equityRef} style={{ width: "100%", height: 180 }} />
            )}
          </div>
        </>
      )}

      <span className="label">Trade Log ({trades.length})</span>
      {trades.map((t) => (
        <div className="card" key={t.id}>
          <div className="row-between">
            <div className="row">
              <span className={`pill ${t.side === "buy" ? "bull" : "bear"}`}>
                {t.side.toUpperCase()} {t.lots}
              </span>
              <span className="pill">{t.market_session}</span>
              {t.setup_tags && <span className="pill gold">{t.setup_tags}</span>}
            </div>
            <strong
              style={{
                color:
                  t.status === "open"
                    ? "var(--gold)"
                    : t.pnl >= 0
                    ? "var(--bull)"
                    : "var(--bear)",
              }}
            >
              {t.status === "open"
                ? "OPEN"
                : `${t.pnl >= 0 ? "+" : ""}$${t.pnl.toFixed(2)} (${t.r_multiple.toFixed(1)}R)`}
            </strong>
          </div>

          <div className="muted">
            Entry: {t.entry_price.toFixed(2)}
            {t.exit_price ? ` → Exit: ${t.exit_price.toFixed(2)}` : ""} •{" "}
            {new Date(t.open_ts * 1000).toISOString().slice(0, 16).replace("T", " ")}
          </div>

          {t.notes && <div style={{ fontSize: 12 }}>{t.notes}</div>}

          <div className="row">
            {t.entry_img && (
              <button
                className="btn btn-sm"
                onClick={() => openImg(t.entry_img)}
              >
                <ImageIcon size={13} /> Entry Shot
              </button>
            )}
            {t.exit_img && (
              <button
                className="btn btn-sm"
                onClick={() => openImg(t.exit_img)}
              >
                <ImageIcon size={13} /> Exit Shot
              </button>
            )}
          </div>
        </div>
      ))}

      {previewUrl && (
        <div
          className="sheet-backdrop"
          style={{ alignItems: "center", justifyContent: "center", padding: 12 }}
          onClick={() => setPreviewUrl(null)}
        >
          <div
            className="card"
            style={{ maxWidth: "100%", maxHeight: "90vh" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="row-between">
              <strong>Trade Screenshot</strong>
              <button
                className="btn btn-sm"
                onClick={() => setPreviewUrl(null)}
              >
                <X size={14} />
              </button>
            </div>
            <img
              src={previewUrl}
              alt="Trade chart screenshot"
              style={{ width: "100%", borderRadius: 8 }}
            />
          </div>
        </div>
      )}
    </div>
  );
};
