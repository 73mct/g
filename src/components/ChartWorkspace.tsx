import React, { useEffect, useRef, useState, useCallback } from "react";
import {
  createChart, CandlestickSeries, LineSeries, ColorType, CrosshairMode,
  type IChartApi, type ISeriesApi, type UTCTimestamp, type IPriceLine,
} from "lightweight-charts";
import { DrawingManager, type Drawing, type DrawingKind, type MagnetMode } from "../drawing-lib/index";
import {
  Play, Pause, SkipForward, SkipBack, Calendar, PenTool, Magnet,
  Settings, Activity, Trash2, X, Lock, Unlock, Check, Shield, Sliders,
} from "lucide-react";
import { api } from "../lib/api";
import { calcBollinger, calcEMA, calcSMA, calcVWAP } from "../lib/indicators";
import {
  DEFAULT_CHART_SETTINGS, type Candle, type ChartSettings,
  type IndicatorConfig, type SessionInfo, type TradeRecord,
} from "../types";

const TIMEFRAMES = [
  { label: "1m", mins: 1 }, { label: "5m", mins: 5 }, { label: "15m", mins: 15 },
  { label: "30m", mins: 30 }, { label: "1H", mins: 60 }, { label: "4H", mins: 240 }, { label: "1D", mins: 1440 },
];

const TOOL_GROUPS: { title: string; tools: { kind: DrawingKind; label: string }[] }[] = [
  {
    title: "Lines & Channels",
    tools: [
      { kind: "trend-line", label: "Trendline" }, { kind: "ray", label: "Ray" }, { kind: "extended-line", label: "Extended" },
      { kind: "info-line", label: "Info Line" }, { kind: "horizontal-line", label: "Horiz Line" }, { kind: "horizontal-ray", label: "Horiz Ray" },
      { kind: "vertical-line", label: "Vert Line" }, { kind: "parallel-channel", label: "Channel" }, { kind: "arrow", label: "Arrow" },
    ],
  },
  {
    title: "Fibonacci & Pitchfork",
    tools: [
      { kind: "fib-retracement", label: "Fib Retrace" }, { kind: "trend-based-fib-extension", label: "Fib Ext" }, { kind: "fib-channel", label: "Fib Channel" },
      { kind: "gann-box", label: "Gann Box" }, { kind: "pitchfork", label: "Pitchfork" }, { kind: "schiff-pitchfork", label: "Schiff Fork" },
    ],
  },
  {
    title: "Zones, Shapes & Brush",
    tools: [
      { kind: "rectangle", label: "OB / Box" }, { kind: "rotated-rectangle", label: "Rot. Box" }, { kind: "ellipse", label: "Ellipse" },
      { kind: "triangle", label: "Triangle" }, { kind: "path", label: "Path" }, { kind: "brush", label: "Brush" },
      { kind: "highlighter", label: "Highlight" }, { kind: "curve", label: "Curve" }, { kind: "polyline", label: "Polyline" },
    ],
  },
  {
    title: "Positions & Measure",
    tools: [
      { kind: "long-position", label: "Long Pos" }, { kind: "short-position", label: "Short Pos" }, { kind: "price-range", label: "Price Range" },
      { kind: "date-range", label: "Date Range" }, { kind: "date-and-price-range", label: "Date+Price" }, { kind: "position-forecast", label: "Forecast" },
    ],
  },
  {
    title: "Text & Labels",
    tools: [
      { kind: "text", label: "Text" }, { kind: "callout", label: "Callout" }, { kind: "price-label", label: "Price Label" },
      { kind: "note", label: "Note" }, { kind: "arrow-mark-up", label: "Arrow Up" }, { kind: "arrow-mark-down", label: "Arrow Down" },
    ],
  },
];

const PALETTE = ["#2962ff", "#f0b90b", "#089981", "#f23645", "#a855f7", "#ffffff"];

interface Props {
  session: SessionInfo;
  onSessionUpdate: (s: SessionInfo) => void;
}

export const ChartWorkspace: React.FC<Props> = ({ session, onSessionUpdate }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const managerRef = useRef<DrawingManager | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const indSeriesRef = useRef<ISeriesApi<"Line">[]>([]);
  const candlesRef = useRef<Candle[]>([]);

  const [tfMins, setTfMins] = useState<number>(15);
  const [playing, setPlaying] = useState<boolean>(false);
  const [speedMs, setSpeedMs] = useState<number>(450);
  const [cursorTs, setCursorTs] = useState<number>(session.cursor_ts);
  const [balance, setBalance] = useState<number>(session.balance);
  const [lastCandle, setLastCandle] = useState<Candle | null>(null);
  const [openTrades, setOpenTrades] = useState<TradeRecord[]>([]);
  const [riskPct, setRiskPct] = useState<number>(1.0);
  const [toast, setToast] = useState<string | null>(null);

  const [activeTool, setActiveTool] = useState<DrawingKind | null>(null);
  const [magnetMode, setMagnetMode] = useState<MagnetMode>("weak");
  const [selectedDrawing, setSelectedDrawing] = useState<Drawing | null>(null);

  const [showToolSheet, setShowToolSheet] = useState(false);
  const [showDrawingSettings, setShowDrawingSettings] = useState(false);
  const [showChartSettings, setShowChartSettings] = useState(false);
  const [showIndicators, setShowIndicators] = useState(false);
  const [showJumpSheet, setShowJumpSheet] = useState(false);
  const [jumpDate, setJumpDate] = useState("");

  const [chartSettings, setChartSettings] = useState<ChartSettings>(() => {
    try {
      const saved = localStorage.getItem("xau_chart_settings");
      return saved ? { ...DEFAULT_CHART_SETTINGS, ...JSON.parse(saved) } : DEFAULT_CHART_SETTINGS;
    } catch { return DEFAULT_CHART_SETTINGS; }
  });

  const [indicators, setIndicators] = useState<IndicatorConfig[]>(() => {
    try {
      const saved = localStorage.getItem("xau_indicators");
      return saved ? JSON.parse(saved) : [
        { id: "ema20", kind: "ema", length: 20, color: "#f0b90b", visible: true },
        { id: "ema50", kind: "ema", length: 50, color: "#2962ff", visible: false },
      ];
    } catch { return []; }
  });

  const flash = (msg: string) => { setToast(msg); setTimeout(() => setToast(null), 2000); };

  useEffect(() => {
    if (!containerRef.current) return;
    const chart = createChart(containerRef.current, {
      layout: { background: { type: ColorType.Solid, color: chartSettings.bg }, textColor: "#787b86", fontSize: 11 },
      grid: {
        vertLines: { visible: chartSettings.gridVisible, color: "rgba(255,255,255,0.04)" },
        horzLines: { visible: chartSettings.gridVisible, color: "rgba(255,255,255,0.04)" },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: "#4c525e", labelBackgroundColor: "#1e222d" },
        horzLine: { color: "#4c525e", labelBackgroundColor: "#1e222d" },
      },
      rightPriceScale: { borderColor: "rgba(255,255,255,0.08)", scaleMargins: { top: 0.14, bottom: 0.12 } },
      timeScale: { borderColor: "rgba(255,255,255,0.08)", timeVisible: true, secondsVisible: false, rightOffset: 10 },
      handleScroll: { vertTouchDrag: true, horzTouchDrag: true },
      handleScale: { pinch: true, axisPressedMouseMove: true },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: chartSettings.upColor, downColor: chartSettings.downColor,
      borderUpColor: chartSettings.borderUpColor, borderDownColor: chartSettings.borderDownColor,
      wickUpColor: chartSettings.wickUpColor, wickDownColor: chartSettings.wickDownColor,
    });

    const mgr = new DrawingManager(chart, candleSeries, {
      magnet: "weak",
      touchHitTolerance: 22,
      dragToPlace: true,
      clampToPane: true,
      secondFingerPinch: true,
      keyboard: false,
      bars: () => candlesRef.current.map((b) => ({ time: b.time as UTCTimestamp, open: b.open, high: b.high, low: b.low, close: b.close })),
    });

    mgr.on("tool", (kind) => setActiveTool(kind));
    mgr.on("selection", (ids) => {
      if (ids.length > 0) {
        const found = mgr.get(ids[0]) ?? null;
        setSelectedDrawing(found ? { ...found } : null);
      } else { setSelectedDrawing(null); }
    });
    mgr.on("change", () => {
      api.saveDrawings(session.id, mgr.exportJSON());
      const sel = mgr.selection();
      if (sel.length > 0) {
        const found = mgr.get(sel[0]) ?? null;
        setSelectedDrawing(found ? { ...found } : null);
      }
    });
    mgr.on("textEdit", (d) => { setSelectedDrawing({ ...d }); setShowDrawingSettings(true); });

    chartRef.current = chart;
    seriesRef.current = candleSeries;
    managerRef.current = mgr;

    const resize = () => {
      if (!containerRef.current) return;
      chart.applyOptions({ width: containerRef.current.clientWidth, height: containerRef.current.clientHeight });
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(containerRef.current);

    return () => {
      ro.disconnect();
      mgr.destroy();
      chart.remove();
      chartRef.current = null; seriesRef.current = null; managerRef.current = null;
    };
  }, [session.id]);

  useEffect(() => {
    localStorage.setItem("xau_chart_settings", JSON.stringify(chartSettings));
    chartRef.current?.applyOptions({
      layout: { background: { type: ColorType.Solid, color: chartSettings.bg } },
      grid: {
        vertLines: { visible: chartSettings.gridVisible, color: "rgba(255,255,255,0.04)" },
        horzLines: { visible: chartSettings.gridVisible, color: "rgba(255,255,255,0.04)" },
      },
    });
    seriesRef.current?.applyOptions({
      upColor: chartSettings.upColor, downColor: chartSettings.downColor,
      borderUpColor: chartSettings.borderUpColor, borderDownColor: chartSettings.borderDownColor,
      wickUpColor: chartSettings.wickUpColor, wickDownColor: chartSettings.wickDownColor,
    });
  }, [chartSettings]);

  const renderIndicators = useCallback((bars: Candle[]) => {
    const chart = chartRef.current;
    if (!chart) return;
    for (const s of indSeriesRef.current) { try { chart.removeSeries(s); } catch {} }
    indSeriesRef.current = [];
    if (bars.length === 0) return;

    for (const ind of indicators) {
      if (!ind.visible) continue;
      if (ind.kind === "ema" || ind.kind === "sma" || ind.kind === "vwap") {
        const pts = ind.kind === "ema" ? calcEMA(bars, ind.length) : ind.kind === "sma" ? calcSMA(bars, ind.length) : calcVWAP(bars);
        const ls = chart.addSeries(LineSeries, { color: ind.color, lineWidth: 2, priceLineVisible: false, lastValueVisible: false });
        ls.setData(pts.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
        indSeriesRef.current.push(ls);
      } else if (ind.kind === "bb") {
        const bb = calcBollinger(bars, ind.length, 2);
        for (const [pts, w] of [[bb.upper, 1], [bb.basis, 2], [bb.lower, 1]] as const) {
          const ls = chart.addSeries(LineSeries, { color: ind.color, lineWidth: w, priceLineVisible: false, lastValueVisible: false });
          ls.setData(pts.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
          indSeriesRef.current.push(ls);
        }
      }
    }
  }, [indicators]);

  useEffect(() => {
    localStorage.setItem("xau_indicators", JSON.stringify(indicators));
    renderIndicators(candlesRef.current);
  }, [indicators, renderIndicators]);

  const loadFullWindow = useCallback(async (ts: number, tf: number) => {
    const bars = await api.getCandlesWindow(session.symbol, tf, ts, 600);
    candlesRef.current = bars;
    if (seriesRef.current) {
      seriesRef.current.setData(bars.map((b) => ({ time: b.time as UTCTimestamp, open: b.open, high: b.high, low: b.low, close: b.close })));
    }
    if (bars.length > 0) setLastCandle(bars[bars.length - 1]);
    renderIndicators(bars);
  }, [session.symbol, renderIndicators]);

  const refreshTrades = useCallback(async () => {
    const all = await api.listTrades(session.id);
    const open = all.filter((t) => t.status === "open");
    setOpenTrades(open);
    const series = seriesRef.current;
    if (series) {
      for (const pl of priceLinesRef.current) series.removePriceLine(pl);
      priceLinesRef.current = [];
      for (const t of open) {
        priceLinesRef.current.push(series.createPriceLine({ price: t.entry_price, color: t.side === "buy" ? "#089981" : "#f23645", lineWidth: 2, lineStyle: 0, title: `${t.side.toUpperCase()} ${t.lots}` }));
        if (t.sl) priceLinesRef.current.push(series.createPriceLine({ price: t.sl, color: "#f23645", lineWidth: 1, lineStyle: 2, title: "SL" }));
        if (t.tp) priceLinesRef.current.push(series.createPriceLine({ price: t.tp, color: "#089981", lineWidth: 1, lineStyle: 2, title: "TP" }));
      }
    }
  }, [session.id]);

  useEffect(() => {
    setCursorTs(session.cursor_ts);
    setBalance(session.balance);
    loadFullWindow(session.cursor_ts, tfMins);
    refreshTrades();
    api.loadDrawings(session.id).then((raw) => {
      if (managerRef.current && raw && raw !== "[]") { try { managerRef.current.importJSON(raw); } catch {} }
    });
  }, [session.id, tfMins, loadFullWindow, refreshTrades]);

  const captureChartBase64 = (): string | null => chartRef.current ? chartRef.current.takeScreenshot().toDataURL("image/png") : null;

  const handleStepForward = useCallback(async () => {
    const res = await api.stepReplay(session.id, tfMins);
    setCursorTs(res.new_cursor_ts);
    setBalance(res.new_balance);
    onSessionUpdate({ ...session, cursor_ts: res.new_cursor_ts, balance: res.new_balance });

    if (res.latest_bar && seriesRef.current) {
      const tfSecs = tfMins * 60;
      const bucket = Math.floor(res.latest_bar.time / tfSecs) * tfSecs;
      const prev = candlesRef.current[candlesRef.current.length - 1];
      let nextBar: Candle;
      if (prev && prev.time === bucket) {
        nextBar = { ...prev, high: Math.max(prev.high, res.latest_bar.high), low: Math.min(prev.low, res.latest_bar.low), close: res.latest_bar.close, avg_spread: res.latest_bar.avg_spread };
        candlesRef.current[candlesRef.current.length - 1] = nextBar;
      } else {
        nextBar = { ...res.latest_bar, time: bucket };
        candlesRef.current.push(nextBar);
      }
      seriesRef.current.update({ time: nextBar.time as UTCTimestamp, open: nextBar.open, high: nextBar.high, low: nextBar.low, close: nextBar.close });
      setLastCandle(nextBar);
    }

    if (res.closed_trade_ids.length > 0) {
      const snap = captureChartBase64();
      if (snap) { for (const tid of res.closed_trade_ids) await api.attachTradeScreenshot(tid, "exit", snap); }
      await refreshTrades();
      flash(`SL/TP Hit • ${res.closed_trade_ids.length} trade logged`);
    }
    if (res.reached_end) { setPlaying(false); flash("Reached end of session"); }
  }, [session, tfMins, onSessionUpdate, refreshTrades]);

  const handleStepBack = async () => {
    setPlaying(false);
    const newTs = await api.stepReplayBack(session.id, tfMins);
    setCursorTs(newTs);
    onSessionUpdate({ ...session, cursor_ts: newTs });
    await loadFullWindow(newTs, tfMins);
  };

  const handleJumpToDate = async () => {
    if (!jumpDate) return;
    setPlaying(false);
    const ts = Math.floor(new Date(`${jumpDate}T08:00:00Z`).getTime() / 1000);
    const snapped = await api.jumpToTimestamp(session.id, ts);
    setCursorTs(snapped);
    onSessionUpdate({ ...session, cursor_ts: snapped });
    setShowJumpSheet(false);
    await loadFullWindow(snapped, tfMins);
    flash(`Jumped to ${jumpDate}`);
  };

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(handleStepForward, speedMs);
    return () => clearInterval(id);
  }, [playing, speedMs, handleStepForward]);

  const executeTrade = async (side: "buy" | "sell", sl: number | null, tp: number | null, tag = "Quick Trade") => {
    if (!lastCandle) return;
    const spread = session.spread_mode === "real" ? lastCandle.avg_spread : session.fixed_spread;
    const entry = side === "buy" ? lastCandle.close + spread : lastCandle.close;
    const contract = session.symbol.toUpperCase().includes("XAU") ? 100 : 100000;
    let lots = 0.1;
    if (sl) {
      const riskUsd = balance * (riskPct / 100);
      const dist = Math.abs(entry - sl);
      if (dist > 0) lots = Math.max(0.01, Math.round((riskUsd / (dist * contract)) * 100) / 100);
    }
    const snap = captureChartBase64();
    await api.openTrade({
      session_id: session.id, symbol: session.symbol, side, lots, entry_price: entry,
      sl, tp, spread_paid: spread, open_ts: cursorTs, setup_tags: tag, notes: "", entry_img_base64: snap,
    });
    await refreshTrades();
    flash(`${side.toUpperCase()} ${lots} lots opened`);
  };

  const updateSelectedDrawing = (patch: Partial<Drawing> & { style?: Partial<Drawing["style"]> }) => {
    if (!selectedDrawing || !managerRef.current) return;
    const updated: Drawing = { ...selectedDrawing, ...patch, style: { ...selectedDrawing.style, ...(patch.style ?? {}) } };
    managerRef.current.update(updated);
    setSelectedDrawing(updated);
  };

  const cycleMagnet = () => {
    const next: MagnetMode = magnetMode === "off" ? "weak" : magnetMode === "weak" ? "strong" : "off";
    setMagnetMode(next);
    managerRef.current?.setMagnet(next);
    flash(`Magnet: ${next.toUpperCase()}`);
  };

  const floatingPnl = openTrades.reduce((acc, t) => {
    if (!lastCandle) return acc;
    const contract = session.symbol.toUpperCase().includes("XAU") ? 100 : 100000;
    const diff = t.side === "buy" ? lastCandle.close - t.entry_price : t.entry_price - (lastCandle.close + lastCandle.avg_spread);
    return acc + diff * t.lots * contract;
  }, 0);

  const bid = lastCandle?.close ?? 0;
  const spread = lastCandle ? (session.spread_mode === "real" ? lastCandle.avg_spread : session.fixed_spread) : 0;
  const ask = bid + spread;

  return (
    <div className="main-area chart-mode">
      <div className="chart-topbar">
        <div className="row" style={{ gap: 5, minWidth: 0 }}>
          <span className="pill gold">{session.symbol}</span>
          <div className="tf-strip">
            {TIMEFRAMES.map((tf) => (
              <button key={tf.label} className={`tf-pill ${tfMins === tf.mins ? "active" : ""}`} onClick={() => setTfMins(tf.mins)}>
                {tf.label}
              </button>
            ))}
          </div>
        </div>
        <div className="row" style={{ gap: 4, flexShrink: 0 }}>
          <button className="btn btn-icon" style={{ color: magnetMode !== "off" ? "#60a5fa" : "var(--muted)" }} onClick={cycleMagnet}><Magnet size={15} /></button>
          <button className="btn btn-icon" style={{ color: activeTool ? "#60a5fa" : "var(--text)" }} onClick={() => setShowToolSheet(true)}><PenTool size={15} /></button>
          <button className="btn btn-icon" onClick={() => setShowIndicators(true)}><Activity size={15} /></button>
          <button className="btn btn-icon" onClick={() => setShowChartSettings(true)}><Settings size={15} /></button>
        </div>
      </div>

      <div className="row-between" style={{ padding: "4px 10px", background: "#0f131b", borderBottom: "1px solid var(--border)", fontSize: 11 }}>
        <span>
          Equity: <strong style={{ color: "#fff" }}>${(balance + floatingPnl).toFixed(2)}</strong>
          {floatingPnl !== 0 && (
            <span style={{ marginLeft: 6, color: floatingPnl >= 0 ? "var(--bull)" : "var(--bear)", fontWeight: 700 }}>
              ({floatingPnl >= 0 ? "+" : ""}${floatingPnl.toFixed(2)})
            </span>
          )}
        </span>
        <span className="muted">{new Date(cursorTs * 1000).toISOString().slice(0, 16).replace("T", " ")}</span>
      </div>

      <div className="chart-stage">
        <div ref={containerRef} style={{ width: "100%", height: "100%" }} />

        {lastCandle && (
          <div className="quick-trade-pill">
            <button className="qt-side sell" onClick={() => executeTrade("sell", bid + 5, bid - 10, "1-Tap Sell")}>
              <span className="qt-label">SELL</span><span className="qt-price">{bid.toFixed(2)}</span>
            </button>
            <div className="qt-spread">{spread.toFixed(2)}</div>
            <button className="qt-side buy" onClick={() => executeTrade("buy", ask - 5, ask + 10, "1-Tap Buy")}>
              <span className="qt-label">BUY</span><span className="qt-price">{ask.toFixed(2)}</span>
            </button>
          </div>
        )}

        {selectedDrawing && (
          <div className="drawing-float-bar">
            {(selectedDrawing.kind === "long-position" || selectedDrawing.kind === "short-position") && (
              <button
                className="btn btn-sm btn-gold"
                onClick={() => {
                  const side = selectedDrawing.kind === "long-position" ? "buy" : "sell";
                  const entry = selectedDrawing.points[0]?.price ?? bid;
                  const stopOff = selectedDrawing.style?.stopLevel ?? 5;
                  const profitOff = selectedDrawing.style?.profitLevel ?? 10;
                  const sl = side === "buy" ? entry - stopOff : entry + stopOff;
                  const tp = side === "buy" ? entry + profitOff : entry - profitOff;
                  executeTrade(side, sl, tp, "Position Tool");
                }}
              >
                <Check size={13} /> Execute
              </button>
            )}
            <button className="btn btn-icon" onClick={() => setShowDrawingSettings(true)}><Sliders size={14} /></button>
            <button className="btn btn-icon" onClick={() => updateSelectedDrawing({ locked: !selectedDrawing.locked })}>
              {selectedDrawing.locked ? <Lock size={14} /> : <Unlock size={14} />}
            </button>
            <button className="btn btn-icon" onClick={() => { managerRef.current?.remove(selectedDrawing.id); setSelectedDrawing(null); }}>
              <Trash2 size={14} color="var(--bear)" />
            </button>
          </div>
        )}

        {openTrades.length > 0 && (
          <div style={{ position: "absolute", top: 52, left: 8, zIndex: 10, display: "flex", flexDirection: "column", gap: 4 }}>
            {openTrades.map((t) => (
              <div key={t.id} className="row" style={{ background: "var(--surface-glass)", border: `1px solid ${t.side === "buy" ? "var(--bull)" : "var(--bear)"}`, borderRadius: 8, padding: "3px 7px", fontSize: 11 }}>
                <strong>{t.side.toUpperCase()} {t.lots}</strong>
                <button className="btn btn-sm" style={{ padding: "2px 6px", fontSize: 10 }} onClick={async () => { await api.moveSlToBreakeven(t.id); await refreshTrades(); flash("SL moved to Breakeven"); }}>
                  <Shield size={11} /> BE
                </button>
                <button className="btn btn-sm" style={{ padding: "2px 5px", fontSize: 10 }} onClick={async () => {
                  if (!lastCandle) return;
                  const exitP = t.side === "buy" ? bid : ask;
                  const snap = captureChartBase64();
                  const pnl = await api.closeTradeManual(t.id, exitP, cursorTs, snap);
                  const nextBal = balance + pnl;
                  setBalance(nextBal);
                  onSessionUpdate({ ...session, balance: nextBal });
                  await refreshTrades();
                  flash(`Closed ${pnl >= 0 ? "+" : ""}$${pnl.toFixed(2)}`);
                }}>
                  <X size={11} />
                </button>
              </div>
            ))}
          </div>
        )}

        {toast && (
          <div style={{ position: "absolute", bottom: 12, left: "50%", transform: "translateX(-50%)", background: "var(--surface-glass)", border: "1px solid var(--accent)", padding: "6px 14px", borderRadius: 99, fontSize: 12, fontWeight: 700, zIndex: 20, whiteSpace: "nowrap" }}>
            {toast}
          </div>
        )}
      </div>

      <div className="replay-dock">
        <div className="row" style={{ gap: 5 }}>
          <button className="btn btn-icon" onClick={handleStepBack}><SkipBack size={15} /></button>
          <button className="btn btn-icon btn-gold" onClick={() => setPlaying((p) => !p)}>{playing ? <Pause size={15} /> : <Play size={15} />}</button>
          <button className="btn btn-icon" onClick={handleStepForward}><SkipForward size={15} /></button>
         <button className="btn btn-sm" onClick={() => setSpeedMs((s) => (s === 600 ? 300 : s === 300 ? 120 : 600))}>{speedMs === 600 ? "1x" : speedMs === 300 ? "2x" : "5x"}</button>
          <button className="btn btn-icon" onClick={() => { setJumpDate(new Date(cursorTs * 1000).toISOString().slice(0, 10)); setShowJumpSheet(true); }}><Calendar size={15} /></button>
        </div>
        <button className="btn btn-sm" onClick={() => setRiskPct((r) => (r === 0.5 ? 1.0 : r === 1.0 ? 2.0 : 0.5))}>Risk {riskPct}%</button>
      </div>

      {showToolSheet && (
        <div className="sheet-backdrop" onClick={() => setShowToolSheet(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="row-between">
              <strong>TradingView Drawing Tools</strong>
              <div className="row">
                <button className="btn btn-sm" onClick={() => { managerRef.current?.setTool(null); setShowToolSheet(false); }}>Cursor</button>
                <button className="btn btn-sm" onClick={() => { managerRef.current?.clear(); setSelectedDrawing(null); setShowToolSheet(false); }}><Trash2 size={13} color="var(--bear)" /> Clear</button>
              </div>
            </div>
            {TOOL_GROUPS.map((g) => (
              <div key={g.title}>
                <span className="label">{g.title}</span>
                <div className="tool-grid">
                  {g.tools.map((t) => (
                    <button key={t.kind} className={`btn btn-sm ${activeTool === t.kind ? "btn-gold" : ""}`} onClick={() => { managerRef.current?.setTool(t.kind); setShowToolSheet(false); flash(`Armed: ${t.label}`); }}>
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {showDrawingSettings && selectedDrawing && (
        <div className="sheet-backdrop" onClick={() => setShowDrawingSettings(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="row-between">
              <strong>Drawing Settings ({selectedDrawing.kind})</strong>
              <button className="btn btn-sm" onClick={() => setShowDrawingSettings(false)}>Done</button>
            </div>
            <div>
              <label className="label">Text / Box Label</label>
              <input className="input" placeholder="e.g. Asian High, OB, Sweep..." value={selectedDrawing.text ?? ""} onChange={(e) => updateSelectedDrawing({ text: e.target.value })} />
            </div>
            <div>
              <label className="label">Line / Box Color</label>
              <div className="row" style={{ gap: 10 }}>
                {PALETTE.map((c) => (
                  <button key={c} onClick={() => updateSelectedDrawing({ style: { color: c, backgroundColor: c } })} style={{ width: 28, height: 28, borderRadius: 99, background: c, border: selectedDrawing.style?.color === c ? "2px solid #fff" : "none" }} />
                ))}
              </div>
            </div>
            <div className="row">
              <div style={{ flex: 1 }}>
                <label className="label">Width</label>
                <div className="row">
                  {[1, 2, 3, 4].map((w) => (
                    <button key={w} className={`btn btn-sm ${selectedDrawing.style?.width === w ? "btn-gold" : ""}`} onClick={() => updateSelectedDrawing({ style: { width: w } })}>{w}px</button>
                  ))}
                </div>
              </div>
              <div style={{ flex: 1 }}>
                <label className="label">Style</label>
                <div className="row">
                  {([["solid", "Solid"], ["dashed", "Dash"], ["dotted", "Dot"]] as const).map(([ls, lbl]) => (
                    <button key={ls} className={`btn btn-sm ${selectedDrawing.style?.lineStyle === ls ? "btn-gold" : ""}`} onClick={() => updateSelectedDrawing({ style: { lineStyle: ls } })}>{lbl}</button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {showIndicators && (
        <div className="sheet-backdrop" onClick={() => setShowIndicators(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="row-between">
              <strong>Indicators</strong>
              <button className="btn btn-sm" onClick={() => setShowIndicators(false)}>Done</button>
            </div>
            <div className="row" style={{ flexWrap: "wrap" }}>
              <button className="btn btn-sm btn-gold" onClick={() => setIndicators((p) => [...p, { id: `ema_${Date.now()}`, kind: "ema", length: 20, color: "#f0b90b", visible: true }])}>+ EMA</button>
              <button className="btn btn-sm btn-gold" onClick={() => setIndicators((p) => [...p, { id: `sma_${Date.now()}`, kind: "sma", length: 50, color: "#2962ff", visible: true }])}>+ SMA</button>
              <button className="btn btn-sm btn-gold" onClick={() => setIndicators((p) => [...p, { id: `bb_${Date.now()}`, kind: "bb", length: 20, color: "#a855f7", visible: true }])}>+ Bollinger</button>
              <button className="btn btn-sm btn-gold" onClick={() => setIndicators((p) => [...p, { id: `vwap_${Date.now()}`, kind: "vwap", length: 1, color: "#089981", visible: true }])}>+ VWAP</button>
            </div>
            {indicators.map((ind) => (
              <div className="card" key={ind.id} style={{ padding: 10 }}>
                <div className="row-between">
                  <div className="row">
                    <input type="checkbox" checked={ind.visible} onChange={(e) => setIndicators((p) => p.map((x) => (x.id === ind.id ? { ...x, visible: e.target.checked } : x)))} />
                    <strong>{ind.kind.toUpperCase()}</strong>
                    {ind.kind !== "vwap" && (
                      <input className="input" type="number" style={{ width: 64, padding: "4px 6px" }} value={ind.length} onChange={(e) => setIndicators((p) => p.map((x) => (x.id === ind.id ? { ...x, length: Math.max(2, Number(e.target.value) || 20) } : x)))} />
                    )}
                    <input type="color" value={ind.color} onChange={(e) => setIndicators((p) => p.map((x) => (x.id === ind.id ? { ...x, color: e.target.value } : x)))} style={{ width: 26, height: 26, border: "none", background: "none" }} />
                  </div>
                  <button className="btn btn-icon" onClick={() => setIndicators((p) => p.filter((x) => x.id !== ind.id))}><Trash2 size={14} color="var(--bear)" /></button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {showChartSettings && (
        <div className="sheet-backdrop" onClick={() => setShowChartSettings(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="row-between">
              <strong>Chart Settings</strong>
              <button className="btn btn-sm" onClick={() => setShowChartSettings(false)}>Done</button>
            </div>
            <div className="row" style={{ flexWrap: "wrap" }}>
              <button className="btn btn-sm" onClick={() => setChartSettings(DEFAULT_CHART_SETTINGS)}>TradingView Classic</button>
              <button className="btn btn-sm" onClick={() => setChartSettings({ bg: "#090c10", gridVisible: false, upColor: "#ffffff", borderUpColor: "#ffffff", wickUpColor: "#ffffff", downColor: "#525866", borderDownColor: "#525866", wickDownColor: "#525866" })}>ICT Clean B&W</button>
              <button className="btn btn-sm" onClick={() => setChartSettings({ bg: "#070a0f", gridVisible: true, upColor: "#00e5a0", borderUpColor: "#00e5a0", wickUpColor: "#00e5a0", downColor: "#ff3b6b", borderDownColor: "#ff3b6b", wickDownColor: "#ff3b6b" })}>OpenMarket Neon</button>
            </div>
            <div className="row-between"><span>Background</span><input type="color" value={chartSettings.bg} onChange={(e) => setChartSettings((s) => ({ ...s, bg: e.target.value }))} /></div>
            <div className="row-between"><span>Bullish Candles</span><input type="color" value={chartSettings.upColor} onChange={(e) => setChartSettings((s) => ({ ...s, upColor: e.target.value, borderUpColor: e.target.value, wickUpColor: e.target.value }))} /></div>
            <div className="row-between"><span>Bearish Candles</span><input type="color" value={chartSettings.downColor} onChange={(e) => setChartSettings((s) => ({ ...s, downColor: e.target.value, borderDownColor: e.target.value, wickDownColor: e.target.value }))} /></div>
            <div className="row-between"><span>Grid Lines</span><input type="checkbox" checked={chartSettings.gridVisible} onChange={(e) => setChartSettings((s) => ({ ...s, gridVisible: e.target.checked }))} /></div>
          </div>
        </div>
      )}

      {showJumpSheet && (
        <div className="sheet-backdrop" onClick={() => setShowJumpSheet(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <strong>Jump Replay To Date</strong>
            <input className="input" type="date" value={jumpDate} onChange={(e) => setJumpDate(e.target.value)} />
            <button className="btn btn-gold" onClick={handleJumpToDate}>Jump To Date</button>
          </div>
        </div>
      )}
    </div>
  );
};
