import React, { useEffect, useRef, useState, useCallback } from "react";
import {
  createChart,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
  type IPriceLine,
} from "lightweight-charts";
import {
  Play,
  Pause,
  SkipForward,
  PenTool,
  Magnet,
  Camera,
  Trash2,
  X,
  TrendingUp,
  TrendingDown,
} from "lucide-react";
import { api } from "../lib/api";
import type {
  Candle,
  DrawingItem,
  DrawingPoint,
  DrawingTool,
  SessionInfo,
  TradeRecord,
} from "../types";

const TIMEFRAMES = [
  { label: "1m", mins: 1 },
  { label: "5m", mins: 5 },
  { label: "15m", mins: 15 },
  { label: "30m", mins: 30 },
  { label: "1H", mins: 60 },
  { label: "4H", mins: 240 },
  { label: "1D", mins: 1440 },
];

const FIB_LEVELS = [0, 0.382, 0.5, 0.618, 0.786, 1];

interface Props {
  session: SessionInfo;
  onSessionUpdate: (s: SessionInfo) => void;
}

export const ChartWorkspace: React.FC<Props> = ({ session, onSessionUpdate }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const candlesRef = useRef<Candle[]>([]);

  const [tfMins, setTfMins] = useState<number>(15);
  const [playing, setPlaying] = useState<boolean>(false);
  const [speedMs, setSpeedMs] = useState<number>(600);
  const [cursorTs, setCursorTs] = useState<number>(session.cursor_ts);
  const [balance, setBalance] = useState<number>(session.balance);
  const [lastCandle, setLastCandle] = useState<Candle | null>(null);
  const [openTrades, setOpenTrades] = useState<TradeRecord[]>([]);

  // Touch Drawing Engine State
  const [activeTool, setActiveTool] = useState<DrawingTool>("cursor");
  const [magnetOn, setMagnetOn] = useState<boolean>(true);
  const [drawings, setDrawings] = useState<DrawingItem[]>([]);
  const [draftPoints, setDraftPoints] = useState<DrawingPoint[]>([]);
  const [showToolSheet, setShowToolSheet] = useState<boolean>(false);
  const [drawColor, setDrawColor] = useState<string>("#f0b90b");

  // Order Sheet State
  const [orderSide, setOrderSide] = useState<"buy" | "sell" | null>(null);
  const [sizingMode, setSizingMode] = useState<"risk" | "lots">("risk");
  const [riskPct, setRiskPct] = useState<string>("1.0");
  const [manualLots, setManualLots] = useState<string>("0.10");
  const [slInput, setSlInput] = useState<string>("");
  const [tpInput, setTpInput] = useState<string>("");
  const [setupTags, setSetupTags] = useState<string>("LIT Sweep");
  const [tradeNotes, setTradeNotes] = useState<string>("");
  const [toast, setToast] = useState<string | null>(null);

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2200);
  };

  // 1. Initialize lightweight-charts v5 once
  useEffect(() => {
    if (!containerRef.current) return;
    const chart = createChart(containerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: "#0b0e11" },
        textColor: "#848e9c",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: "#151a24" },
        horzLines: { color: "#151a24" },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: "#475063", labelBackgroundColor: "#1c212e" },
        horzLine: { color: "#475063", labelBackgroundColor: "#1c212e" },
      },
      rightPriceScale: {
        borderColor: "#252b3b",
        scaleMargins: { top: 0.1, bottom: 0.12 },
      },
      timeScale: {
        borderColor: "#252b3b",
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 8,
      },
      handleScroll: { vertTouchDrag: true, horzTouchDrag: true },
      handleScale: { pinch: true, axisPressedMouseMove: true },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: "#26a69a",
      downColor: "#ef5350",
      borderUpColor: "#26a69a",
      borderDownColor: "#ef5350",
      wickUpColor: "#26a69a",
      wickDownColor: "#ef5350",
    });

    chartRef.current = chart;
    seriesRef.current = candleSeries;

    const resize = () => {
      if (!containerRef.current) return;
      const { clientWidth, clientHeight } = containerRef.current;
      chart.applyOptions({ width: clientWidth, height: clientHeight });
      if (overlayCanvasRef.current) {
        const dpr = window.devicePixelRatio || 1;
        overlayCanvasRef.current.width = clientWidth * dpr;
        overlayCanvasRef.current.height = clientHeight * dpr;
        overlayCanvasRef.current.style.width = `${clientWidth}px`;
        overlayCanvasRef.current.style.height = `${clientHeight}px`;
      }
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(containerRef.current);

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, []);

  // 2. Render Drawing Overlay on Canvas (60fps synced to chart pan/zoom)
  const redrawOverlay = useCallback(() => {
    const canvas = overlayCanvasRef.current;
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!canvas || !chart || !series) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);

    const toXY = (pt: DrawingPoint) => {
      const x = chart.timeScale().timeToCoordinate(pt.time as UTCTimestamp);
      const y = series.priceToCoordinate(pt.price);
      if (x === null || y === null) return null;
      return { x, y };
    };

    const allItems: DrawingItem[] = [...drawings];
    if (draftPoints.length > 0 && activeTool !== "cursor") {
      allItems.push({
        id: "__draft__",
        tool: activeTool,
        points: draftPoints,
        color: drawColor,
      });
    }

    for (const item of allItems) {
      ctx.strokeStyle = item.color;
      ctx.fillStyle = item.color;
      ctx.lineWidth = 2;

      if (item.tool === "hline" && item.points[0]) {
        const y = series.priceToCoordinate(item.points[0].price);
        if (y !== null) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(canvas.width / dpr, y);
          ctx.stroke();
          ctx.font = "600 10px sans-serif";
          ctx.fillText(item.points[0].price.toFixed(2), 8, y - 4);
        }
      } else if (item.points.length >= 2) {
        const p1 = toXY(item.points[0]);
        const p2 = toXY(item.points[1]);
        if (!p1 || !p2) continue;

        if (item.tool === "trendline") {
          ctx.beginPath();
          ctx.moveTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.stroke();
        } else if (item.tool === "rect") {
          ctx.fillStyle = `${item.color}28`;
          ctx.fillRect(p1.x, p1.y, p2.x - p1.x, p2.y - p1.y);
          ctx.strokeRect(p1.x, p1.y, p2.x - p1.x, p2.y - p1.y);
        } else if (item.tool === "fib") {
          const minX = Math.min(p1.x, p2.x);
          const maxX = Math.max(p1.x, p2.x);
          const pHigh = item.points[0].price;
          const pLow = item.points[1].price;
          for (const lvl of FIB_LEVELS) {
            const price = pLow + (pHigh - pLow) * lvl;
            const y = series.priceToCoordinate(price);
            if (y === null) continue;
            ctx.beginPath();
            ctx.moveTo(minX, y);
            ctx.lineTo(maxX, y);
            ctx.stroke();
            ctx.font = "600 10px sans-serif";
            ctx.fillText(`${lvl.toFixed(3)} (${price.toFixed(2)})`, minX + 4, y - 3);
          }
        } else if (item.tool === "long_pos" || item.tool === "short_pos") {
          const entryY = p1.y;
          const targetY = p2.y;
          const dist = Math.abs(targetY - entryY);
          const stopY = item.tool === "long_pos" ? entryY + dist * 0.5 : entryY - dist * 0.5;
          const w = Math.max(50, Math.abs(p2.x - p1.x));
          const left = Math.min(p1.x, p2.x);

          // Profit zone
          ctx.fillStyle = "rgba(38,166,154,0.22)";
          ctx.fillRect(left, Math.min(entryY, targetY), w, Math.abs(targetY - entryY));
          // Stop zone
          ctx.fillStyle = "rgba(239,83,80,0.22)";
          ctx.fillRect(left, Math.min(entryY, stopY), w, Math.abs(stopY - entryY));
          ctx.strokeStyle = "#eaecef";
          ctx.beginPath();
          ctx.moveTo(left, entryY);
          ctx.lineTo(left + w, entryY);
          ctx.stroke();
        }

        // Touch anchor dots
        for (const pt of [p1, p2]) {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 4, 0, Math.PI * 2);
          ctx.fillStyle = item.color;
          ctx.fill();
        }
      }
    }
  }, [drawings, draftPoints, activeTool, drawColor]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const unsub = () => redrawOverlay();
    chart.timeScale().subscribeVisibleLogicalRangeChange(unsub);
    redrawOverlay();
    return () => {
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(unsub);
    };
  }, [redrawOverlay]);

  // 3. Load Saved Drawings + Open Trades + Windowed Candles
  const refreshCandles = useCallback(
    async (ts: number, tf: number) => {
      const bars = await api.getCandlesWindow(session.symbol, tf, ts, 600);
      candlesRef.current = bars;
      if (seriesRef.current) {
        seriesRef.current.setData(
          bars.map((b) => ({
            time: b.time as UTCTimestamp,
            open: b.open,
            high: b.high,
            low: b.low,
            close: b.close,
          }))
        );
      }
      if (bars.length > 0) {
        setLastCandle(bars[bars.length - 1]);
      }
      requestAnimationFrame(redrawOverlay);
    },
    [session.symbol, redrawOverlay]
  );

  const refreshTrades = useCallback(async () => {
    const all = await api.listTrades(session.id);
    const open = all.filter((t) => t.status === "open");
    setOpenTrades(open);

    // Sync SL / TP / Entry horizontal lines on chart
    const series = seriesRef.current;
    if (series) {
      for (const pl of priceLinesRef.current) {
        series.removePriceLine(pl);
      }
      priceLinesRef.current = [];
      for (const t of open) {
        priceLinesRef.current.push(
          series.createPriceLine({
            price: t.entry_price,
            color: t.side === "buy" ? "#26a69a" : "#ef5350",
            lineWidth: 2,
            lineStyle: 0,
            title: `${t.side.toUpperCase()} ${t.lots}`,
          })
        );
        if (t.sl) {
          priceLinesRef.current.push(
            series.createPriceLine({
              price: t.sl,
              color: "#ef5350",
              lineWidth: 1,
              lineStyle: 2,
              title: "SL",
            })
          );
        }
        if (t.tp) {
          priceLinesRef.current.push(
            series.createPriceLine({
              price: t.tp,
              color: "#26a69a",
              lineWidth: 1,
              lineStyle: 2,
              title: "TP",
            })
          );
        }
      }
    }
  }, [session.id]);

  useEffect(() => {
    setCursorTs(session.cursor_ts);
    setBalance(session.balance);
    refreshCandles(session.cursor_ts, tfMins);
    refreshTrades();
    api.loadDrawings(session.id).then((raw) => {
      try {
        setDrawings(JSON.parse(raw));
      } catch {
        setDrawings([]);
      }
    });
  }, [session.id, tfMins, refreshCandles, refreshTrades]);

  // 4. Composite Screenshot (Chart Canvas + Drawings Overlay)
  const captureChartBase64 = (): string | null => {
    const chart = chartRef.current;
    if (!chart) return null;
    const baseCanvas = chart.takeScreenshot();
    const out = document.createElement("canvas");
    out.width = baseCanvas.width;
    out.height = baseCanvas.height;
    const ctx = out.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(baseCanvas, 0, 0);
    if (overlayCanvasRef.current) {
      ctx.drawImage(overlayCanvasRef.current, 0, 0, out.width, out.height);
    }
    return out.toDataURL("image/png");
  };

  // 5. Step Replay Forward
  const handleStep = useCallback(async () => {
    const res = await api.stepReplay(session.id, tfMins);
    setCursorTs(res.new_cursor_ts);
    setBalance(res.new_balance);
    onSessionUpdate({
      ...session,
      cursor_ts: res.new_cursor_ts,
      balance: res.new_balance,
    });

    await refreshCandles(res.new_cursor_ts, tfMins);

    if (res.closed_trade_ids.length > 0) {
      const snap = captureChartBase64();
      if (snap) {
        for (const tid of res.closed_trade_ids) {
          await api.attachTradeScreenshot(tid, "exit", snap);
        }
      }
      await refreshTrades();
      flash(`Trade hit SL/TP & logged (${res.closed_trade_ids.length})`);
    }
    if (res.reached_end) {
      setPlaying(false);
      flash("Reached end of session range");
    }
  }, [session, tfMins, onSessionUpdate, refreshCandles, refreshTrades]);

  // Auto-play loop
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      handleStep();
    }, speedMs);
    return () => clearInterval(id);
  }, [playing, speedMs, handleStep]);

  // 6. Touch Tap to Place Drawings (with OHLC Magnet Snapping)
  const handleOverlayPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activeTool === "cursor") return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!chart || !series) return;

    const rawPrice = series.coordinateToPrice(y);
    const rawTime = chart.timeScale().coordinateToTime(x);
    if (rawPrice === null || rawTime === null) return;

    let snappedPrice = rawPrice as number;
    const timeNum = rawTime as number;

    if (magnetOn) {
      const bar = candlesRef.current.find((c) => c.time === timeNum);
      if (bar) {
        const candidates = [bar.open, bar.high, bar.low, bar.close];
        snappedPrice = candidates.reduce((best, p) =>
          Math.abs(p - snappedPrice) < Math.abs(best - snappedPrice) ? p : best
        );
      }
    }

    const pt: DrawingPoint = { time: timeNum, price: snappedPrice };

    if (activeTool === "hline") {
      const next: DrawingItem[] = [
        ...drawings,
        { id: `${Date.now()}`, tool: "hline", points: [pt], color: drawColor },
      ];
      setDrawings(next);
      api.saveDrawings(session.id, JSON.stringify(next));
      setActiveTool("cursor");
      return;
    }

    if (draftPoints.length === 0) {
      setDraftPoints([pt]);
      flash("Tap second point to finish drawing");
    } else {
      const next: DrawingItem[] = [
        ...drawings,
        {
          id: `${Date.now()}`,
          tool: activeTool,
          points: [draftPoints[0], pt],
          color: drawColor,
        },
      ];
      setDrawings(next);
      setDraftPoints([]);
      api.saveDrawings(session.id, JSON.stringify(next));
      setActiveTool("cursor");
    }
  };

  // 7. Open Order with % Risk Auto-Lot Sizing + Auto Entry Screenshot
  const handlePlaceOrder = async () => {
    if (!orderSide || !lastCandle) return;
    const spread =
      session.spread_mode === "real" ? lastCandle.avg_spread : session.fixed_spread;
    const entry = orderSide === "buy" ? lastCandle.close + spread : lastCandle.close;
    const sl = slInput ? parseFloat(slInput) : null;
    const tp = tpInput ? parseFloat(tpInput) : null;

    let lots = parseFloat(manualLots) || 0.1;
    if (sizingMode === "risk" && sl) {
      const riskUsd = balance * ((parseFloat(riskPct) || 1) / 100);
      const slDist = Math.abs(entry - sl);
      const contractSize = session.symbol.toUpperCase().includes("XAU") ? 100 : 100000;
      if (slDist > 0) {
        lots = Math.max(0.01, Math.round((riskUsd / (slDist * contractSize)) * 100) / 100);
      }
    }

    const entrySnap = captureChartBase64();
    await api.openTrade({
      session_id: session.id,
      symbol: session.symbol,
      side: orderSide,
      lots,
      entry_price: entry,
      sl,
      tp,
      spread_paid: spread,
      open_ts: cursorTs,
      setup_tags: setupTags,
      notes: tradeNotes,
      entry_img_base64: entrySnap,
    });

    setOrderSide(null);
    setSlInput("");
    setTpInput("");
    setTradeNotes("");
    await refreshTrades();
    flash(`${orderSide.toUpperCase()} ${lots} lots opened + screenshot saved`);
  };

  const handleCloseManual = async (t: TradeRecord) => {
    if (!lastCandle) return;
    const spread =
      session.spread_mode === "real" ? lastCandle.avg_spread : session.fixed_spread;
    const exitPrice = t.side === "buy" ? lastCandle.close : lastCandle.close + spread;
    const snap = captureChartBase64();
    const pnl = await api.closeTradeManual(t.id, exitPrice, cursorTs, snap);
    const updatedBalance = balance + pnl;
    setBalance(updatedBalance);
    onSessionUpdate({ ...session, balance: updatedBalance });
    await refreshTrades();
    flash(`Closed ${pnl >= 0 ? "+" : ""}$${pnl.toFixed(2)}`);
  };

  // Live floating PnL
  const floatingPnl = openTrades.reduce((acc, t) => {
    if (!lastCandle) return acc;
    const contract = session.symbol.toUpperCase().includes("XAU") ? 100 : 100000;
    const diff =
      t.side === "buy"
        ? lastCandle.close - t.entry_price
        : t.entry_price - (lastCandle.close + lastCandle.avg_spread);
    return acc + diff * t.lots * contract;
  }, 0);

  return (
    <div className="main-area chart-mode">
      {/* Slim OpenMarket-Style Top Bar */}
      <div className="chart-topbar">
        <div className="row" style={{ gap: 6 }}>
          <span className="pill gold">{session.symbol}</span>
          <div className="tf-strip">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf.label}
                className={`tf-pill ${tfMins === tf.mins ? "active" : ""}`}
                onClick={() => setTfMins(tf.mins)}
              >
                {tf.label}
              </button>
            ))}
          </div>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <button
            className="btn btn-sm"
            style={{ color: magnetOn ? "var(--gold)" : "var(--muted)" }}
            onClick={() => setMagnetOn((v) => !v)}
            title="OHLC Magnet"
          >
            <Magnet size={14} />
          </button>
          <button
            className="btn btn-sm"
            style={{ color: activeTool !== "cursor" ? "var(--gold)" : "var(--text)" }}
            onClick={() => setShowToolSheet(true)}
            title="Drawing Tools"
          >
            <PenTool size={14} />
          </button>
          <button
            className="btn btn-sm"
            onClick={() => {
              const snap = captureChartBase64();
              if (snap) flash("Chart snapshot ready (auto-saved on trades)");
            }}
            title="Screenshot"
          >
            <Camera size={14} />
          </button>
        </div>
      </div>

      {/* Live Equity & Active Positions Ribbon */}
      <div
        className="row-between"
        style={{
          padding: "4px 10px",
          background: "#0f131a",
          borderBottom: "1px solid var(--border)",
          fontSize: 11,
        }}
      >
        <span>
          Equity:{" "}
          <strong style={{ color: "var(--text)" }}>
            ${(balance + floatingPnl).toFixed(2)}
          </strong>
          {floatingPnl !== 0 && (
            <span
              style={{
                marginLeft: 6,
                color: floatingPnl >= 0 ? "var(--bull)" : "var(--bear)",
                fontWeight: 700,
              }}
            >
              ({floatingPnl >= 0 ? "+" : ""}
              ${floatingPnl.toFixed(2)})
            </span>
          )}
        </span>
        <span className="muted">
          {lastCandle
            ? `Spread: ${lastCandle.avg_spread.toFixed(2)} | ${new Date(
                cursorTs * 1000
              )
                .toISOString()
                .slice(5, 16)
                .replace("T", " ")}`
            : "Loading..."}
        </span>
      </div>

      {/* Full-Bleed Chart Canvas + Touch Drawing Overlay */}
      <div className="chart-stage">
        <div ref={containerRef} style={{ width: "100%", height: "100%" }} />
        <canvas
          ref={overlayCanvasRef}
          className={`drawing-overlay ${activeTool !== "cursor" ? "interactive" : ""}`}
          onPointerDown={handleOverlayPointerDown}
        />

        {/* Open Position Quick-Close Chips */}
        {openTrades.length > 0 && (
          <div
            style={{
              position: "absolute",
              top: 8,
              left: 8,
              zIndex: 10,
              display: "flex",
              flexDirection: "column",
              gap: 4,
            }}
          >
            {openTrades.map((t) => (
              <button
                key={t.id}
                className="btn btn-sm"
                style={{
                  background: "rgba(19, 23, 34, 0.9)",
                  borderColor: t.side === "buy" ? "var(--bull)" : "var(--bear)",
                }}
                onClick={() => handleCloseManual(t)}
              >
                <span>
                  {t.side.toUpperCase()} {t.lots} @ {t.entry_price.toFixed(2)}
                </span>
                <X size={12} />
              </button>
            ))}
          </div>
        )}

        {toast && (
          <div
            style={{
              position: "absolute",
              bottom: 12,
              left: "50%",
              transform: "translateX(-50%)",
              background: "rgba(28, 33, 46, 0.95)",
              border: "1px solid var(--gold)",
              padding: "6px 12px",
              borderRadius: 99,
              fontSize: 12,
              fontWeight: 600,
              zIndex: 20,
              whiteSpace: "nowrap",
            }}
          >
            {toast}
          </div>
        )}
      </div>

      {/* FX Replay Floating Bottom Dock */}
      <div className="replay-dock">
        <div className="row" style={{ gap: 6 }}>
          <button
            className="btn btn-sm btn-gold"
            onClick={() => setPlaying((p) => !p)}
          >
            {playing ? <Pause size={15} /> : <Play size={15} />}
          </button>
          <button className="btn btn-sm" onClick={handleStep}>
            <SkipForward size={15} /> +1
          </button>
          <button
            className="btn btn-sm"
            onClick={() =>
              setSpeedMs((s) => (s === 800 ? 400 : s === 400 ? 150 : 800))
            }
          >
            {speedMs === 800 ? "1x" : speedMs === 400 ? "2x" : "5x"}
          </button>
        </div>

        <div className="row" style={{ gap: 6 }}>
          <button
            className="btn btn-sm btn-bull"
            onClick={() => setOrderSide("buy")}
          >
            <TrendingUp size={14} /> BUY
          </button>
          <button
            className="btn btn-sm btn-bear"
            onClick={() => setOrderSide("sell")}
          >
            <TrendingDown size={14} /> SELL
          </button>
        </div>
      </div>

      {/* Drawing Tools Slide-Up Sheet */}
      {showToolSheet && (
        <div className="sheet-backdrop" onClick={() => setShowToolSheet(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="row-between">
              <strong>Drawing Tools (Touch + Magnet)</strong>
              <button
                className="btn btn-sm"
                onClick={() => {
                  setDrawings([]);
                  setDraftPoints([]);
                  api.saveDrawings(session.id, "[]");
                  setShowToolSheet(false);
                }}
              >
                <Trash2 size={13} /> Clear All
              </button>
            </div>

            <div className="tool-grid">
              {(
                [
                  ["cursor", "Cursor"],
                  ["trendline", "Trendline"],
                  ["hline", "Horiz Line"],
                  ["rect", "OB / Zone"],
                  ["fib", "Fibonacci"],
                  ["long_pos", "Long RR"],
                  ["short_pos", "Short RR"],
                ] as [DrawingTool, string][]
              ).map(([tool, label]) => (
                <button
                  key={tool}
                  className={`btn ${activeTool === tool ? "btn-gold" : ""}`}
                  onClick={() => {
                    setActiveTool(tool);
                    setDraftPoints([]);
                    setShowToolSheet(false);
                    if (tool !== "cursor") flash(`Tap chart to place ${label}`);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="row" style={{ gap: 10 }}>
              <span className="muted">Color:</span>
              {["#f0b90b", "#2962ff", "#26a69a", "#ef5350", "#eaecef"].map((c) => (
                <button
                  key={c}
                  onClick={() => setDrawColor(c)}
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: 99,
                    background: c,
                    border: drawColor === c ? "2px solid #fff" : "none",
                  }}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Order Execution Slide-Up Sheet */}
      {orderSide && lastCandle && (
        <div className="sheet-backdrop" onClick={() => setOrderSide(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="row-between">
              <strong>
                {orderSide === "buy" ? "Buy Market" : "Sell Market"} @{" "}
                {(orderSide === "buy"
                  ? lastCandle.close + lastCandle.avg_spread
                  : lastCandle.close
                ).toFixed(2)}
              </strong>
              <button className="btn btn-sm" onClick={() => setOrderSide(null)}>
                <X size={14} />
              </button>
            </div>

            <div className="row">
              <button
                className={`btn btn-sm ${sizingMode === "risk" ? "btn-gold" : ""}`}
                style={{ flex: 1 }}
                onClick={() => setSizingMode("risk")}
              >
                % Risk Auto-Lot
              </button>
              <button
                className={`btn btn-sm ${sizingMode === "lots" ? "btn-gold" : ""}`}
                style={{ flex: 1 }}
                onClick={() => setSizingMode("lots")}
              >
                Manual Lots
              </button>
            </div>

            <div className="row">
              {sizingMode === "risk" ? (
                <div style={{ flex: 1 }}>
                  <label className="label">Risk % of Equity</label>
                  <input
                    className="input"
                    type="number"
                    step="0.25"
                    value={riskPct}
                    onChange={(e) => setRiskPct(e.target.value)}
                  />
                </div>
              ) : (
                <div style={{ flex: 1 }}>
                  <label className="label">Lot Size</label>
                  <input
                    className="input"
                    type="number"
                    step="0.01"
                    value={manualLots}
                    onChange={(e) => setManualLots(e.target.value)}
                  />
                </div>
              )}
              <div style={{ flex: 1 }}>
                <label className="label">Stop Loss</label>
                <input
                  className="input"
                  type="number"
                  step="0.1"
                  placeholder={(
                    lastCandle.close + (orderSide === "buy" ? -5 : 5)
                  ).toFixed(2)}
                  value={slInput}
                  onChange={(e) => setSlInput(e.target.value)}
                />
              </div>
              <div style={{ flex: 1 }}>
                <label className="label">Take Profit</label>
                <input
                  className="input"
                  type="number"
                  step="0.1"
                  placeholder={(
                    lastCandle.close + (orderSide === "buy" ? 10 : -10)
                  ).toFixed(2)}
                  value={tpInput}
                  onChange={(e) => setTpInput(e.target.value)}
                />
              </div>
            </div>

            <div>
              <label className="label">Setup Tag</label>
              <input
                className="input"
                value={setupTags}
                onChange={(e) => setSetupTags(e.target.value)}
                placeholder="LIT Sweep, AMD, OB, FVG..."
              />
            </div>

            <div>
              <label className="label">Trade Note (Auto-Screenshots Entry)</label>
              <textarea
                className="textarea"
                rows={2}
                value={tradeNotes}
                onChange={(e) => setTradeNotes(e.target.value)}
                placeholder="Reason for entry..."
              />
            </div>

            <button
              className={`btn ${orderSide === "buy" ? "btn-bull" : "btn-bear"}`}
              onClick={handlePlaceOrder}
            >
              Confirm {orderSide.toUpperCase()} & Capture Chart
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
