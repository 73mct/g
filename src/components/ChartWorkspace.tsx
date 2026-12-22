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
  SkipBack,
  Calendar,
  PenTool,
  Magnet,
  Trash2,
  X,
  Lock,
  Unlock,
  Check,
  Shield,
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

const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
const COLORS = ["#f0b90b", "#3b82f6", "#0ecb81", "#f6465d", "#a855f7", "#f1f5f9"];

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
  const rafRef = useRef<number | null>(null);

  // Drag state for TradingView-style handle & shape dragging
  const dragRef = useRef<{
    drawingId: string;
    handleIndex: number; // -1 = move entire drawing, 0/1/2 = drag specific anchor
    startPoints: DrawingPoint[];
    startX: number;
    startY: number;
  } | null>(null);

  const [tfMins, setTfMins] = useState<number>(15);
  const [playing, setPlaying] = useState<boolean>(false);
  const [speedMs, setSpeedMs] = useState<number>(450);
  const [cursorTs, setCursorTs] = useState<number>(session.cursor_ts);
  const [balance, setBalance] = useState<number>(session.balance);
  const [lastCandle, setLastCandle] = useState<Candle | null>(null);
  const [openTrades, setOpenTrades] = useState<TradeRecord[]>([]);

  // Drawing Engine State
  const [activeTool, setActiveTool] = useState<DrawingTool>("cursor");
  const [magnetOn, setMagnetOn] = useState<boolean>(true);
  const [drawings, setDrawings] = useState<DrawingItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draftPoints, setDraftPoints] = useState<DrawingPoint[]>([]);
  const [showToolSheet, setShowToolSheet] = useState<boolean>(false);
  const [showJumpSheet, setShowJumpSheet] = useState<boolean>(false);
  const [jumpDate, setJumpDate] = useState<string>("");
  const [drawColor, setDrawColor] = useState<string>("#f0b90b");
  const [riskPct, setRiskPct] = useState<number>(1.0);
  const [toast, setToast] = useState<string | null>(null);

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2000);
  };

  const persistDrawings = useCallback(
    (next: DrawingItem[]) => {
      setDrawings(next);
      api.saveDrawings(session.id, JSON.stringify(next));
    },
    [session.id]
  );

  // 1. Initialize lightweight-charts v5 once
  useEffect(() => {
    if (!containerRef.current) return;
    const chart = createChart(containerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: "#090c10" },
        textColor: "#8492a6",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: "rgba(255,255,255,0.035)" },
        horzLines: { color: "rgba(255,255,255,0.035)" },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: "#475569", labelBackgroundColor: "#18202c" },
        horzLine: { color: "#475569", labelBackgroundColor: "#18202c" },
      },
      rightPriceScale: {
        borderColor: "rgba(255,255,255,0.08)",
        scaleMargins: { top: 0.14, bottom: 0.12 },
      },
      timeScale: {
        borderColor: "rgba(255,255,255,0.08)",
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 10,
      },
      handleScroll: { vertTouchDrag: true, horzTouchDrag: true },
      handleScale: { pinch: true, axisPressedMouseMove: true },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: "#0ecb81",
      downColor: "#f6465d",
      borderUpColor: "#0ecb81",
      borderDownColor: "#f6465d",
      wickUpColor: "#0ecb81",
      wickDownColor: "#f6465d",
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

  // Coordinate helpers
  const toXY = useCallback((pt: DrawingPoint) => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!chart || !series) return null;
    const x = chart.timeScale().timeToCoordinate(pt.time as UTCTimestamp);
    const y = series.priceToCoordinate(pt.price);
    if (x === null || y === null) return null;
    return { x, y };
  }, []);

  const fromXY = useCallback(
    (x: number, y: number, snapMagnet: boolean): DrawingPoint | null => {
      const chart = chartRef.current;
      const series = seriesRef.current;
      if (!chart || !series) return null;
      const rawPrice = series.coordinateToPrice(y);
      const rawTime = chart.timeScale().coordinateToTime(x);
      if (rawPrice === null || rawTime === null) return null;

      let price = rawPrice as number;
      const time = rawTime as number;

      if (snapMagnet) {
        const bar = candlesRef.current.find((c) => c.time === time);
        if (bar) {
          const ohlc = [bar.open, bar.high, bar.low, bar.close];
          price = ohlc.reduce((best, p) =>
            Math.abs(p - price) < Math.abs(best - price) ? p : best
          );
        }
      }
      return { time, price };
    },
    []
  );

  // 2. Render TradingView-Style Drawings on 60fps RAF-throttled Overlay
  const redrawOverlay = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      const canvas = overlayCanvasRef.current;
      const chart = chartRef.current;
      const series = seriesRef.current;
      if (!canvas || !chart || !series) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const dpr = window.devicePixelRatio || 1;
      const width = canvas.width / dpr;
      const height = canvas.height / dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const allItems: DrawingItem[] = [...drawings];
      if (draftPoints.length > 0 && activeTool !== "cursor") {
        allItems.push({
          id: "__draft__",
          tool: activeTool,
          points: draftPoints,
          color: drawColor,
          lineWidth: 2,
        });
      }

      for (const item of allItems) {
        const isSel = item.id === selectedId;
        ctx.strokeStyle = item.color;
        ctx.fillStyle = item.color;
        ctx.lineWidth = item.lineWidth ?? 2;

        if (item.tool === "hline" && item.points[0]) {
          const y = series.priceToCoordinate(item.points[0].price);
          if (y !== null) {
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(width, y);
            ctx.stroke();
            ctx.fillStyle = item.color;
            ctx.fillRect(width - 58, y - 9, 56, 18);
            ctx.fillStyle = "#090c10";
            ctx.font = "700 10px sans-serif";
            ctx.fillText(item.points[0].price.toFixed(2), width - 54, y + 3);
            if (isSel) {
              ctx.beginPath();
              ctx.arc(width * 0.5, y, 7, 0, Math.PI * 2);
              ctx.fillStyle = "#fff";
              ctx.fill();
              ctx.stroke();
            }
          }
          continue;
        }

        if (item.points.length < 2) continue;
        const p1 = toXY(item.points[0]);
        const p2 = toXY(item.points[1]);
        if (!p1 || !p2) continue;

        if (item.tool === "trendline" || item.tool === "ray") {
          ctx.beginPath();
          ctx.moveTo(p1.x, p1.y);
          if (item.tool === "ray") {
            const dx = p2.x - p1.x;
            const dy = p2.y - p1.y;
            const len = Math.hypot(dx, dy) || 1;
            ctx.lineTo(p1.x + (dx / len) * 2000, p1.y + (dy / len) * 2000);
          } else {
            ctx.lineTo(p2.x, p2.y);
          }
          ctx.stroke();
        } else if (item.tool === "rect") {
          ctx.fillStyle = `${item.color}26`;
          ctx.fillRect(p1.x, p1.y, p2.x - p1.x, p2.y - p1.y);
          ctx.strokeRect(p1.x, p1.y, p2.x - p1.x, p2.y - p1.y);
        } else if (item.tool === "fib") {
          const minX = Math.min(p1.x, p2.x);
          const maxX = Math.max(p1.x, p2.x);
          const pHigh = item.points[0].price;
          const pLow = item.points[1].price;
          ctx.fillStyle = `${item.color}12`;
          ctx.fillRect(minX, Math.min(p1.y, p2.y), maxX - minX, Math.abs(p2.y - p1.y));
          for (const lvl of FIB_LEVELS) {
            const price = pLow + (pHigh - pLow) * lvl;
            const y = series.priceToCoordinate(price);
            if (y === null) continue;
            ctx.strokeStyle = lvl === 0.5 || lvl === 0.618 ? "#f0b90b" : item.color;
            ctx.lineWidth = lvl === 0.5 || lvl === 0.618 ? 1.5 : 1;
            ctx.beginPath();
            ctx.moveTo(minX, y);
            ctx.lineTo(maxX, y);
            ctx.stroke();
            ctx.fillStyle = "#cbd5e1";
            ctx.font = "600 10px sans-serif";
            ctx.fillText(`${lvl} (${price.toFixed(2)})`, minX + 4, y - 3);
          }
        } else if (item.tool === "long_pos" || item.tool === "short_pos") {
          const p3 = item.points[2] ? toXY(item.points[2]) : null;
          const entryY = p1.y;
          const tpY = p2.y;
          const slY = p3
            ? p3.y
            : item.tool === "long_pos"
            ? entryY + Math.abs(tpY - entryY) * 0.5
            : entryY - Math.abs(tpY - entryY) * 0.5;
          const left = Math.min(p1.x, p2.x);
          const w = Math.max(76, Math.abs(p2.x - p1.x));

          // Target zone (green)
          ctx.fillStyle = "rgba(14, 203, 129, 0.22)";
          ctx.fillRect(left, Math.min(entryY, tpY), w, Math.abs(tpY - entryY));
          // Stop zone (red)
          ctx.fillStyle = "rgba(246, 70, 93, 0.22)";
          ctx.fillRect(left, Math.min(entryY, slY), w, Math.abs(slY - entryY));
          // Entry line
          ctx.strokeStyle = "#f1f5f9";
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(left, entryY);
          ctx.lineTo(left + w, entryY);
          ctx.stroke();

          // Live R:R Ratio Badge
          const entryP = item.points[0].price;
          const tpP = item.points[1].price;
          const slP = item.points[2]?.price ?? entryP + (entryP - tpP) * 0.5;
          const rr = Math.abs(tpP - entryP) / Math.max(0.01, Math.abs(entryP - slP));
          ctx.fillStyle = "rgba(17, 22, 31, 0.9)";
          ctx.fillRect(left + 4, entryY - 10, 62, 18);
          ctx.fillStyle = "#f0b90b";
          ctx.font = "700 10px sans-serif";
          ctx.fillText(`R:R ${rr.toFixed(2)}`, left + 10, entryY + 2);
        }

        // Draw Touch-Friendly Selection Handles (TradingView Style)
        if (isSel) {
          const handles = [p1, p2];
          if (item.points[2]) {
            const p3 = toXY(item.points[2]);
            if (p3) handles.push(p3);
          }
          for (const h of handles) {
            ctx.beginPath();
            ctx.arc(h.x, h.y, 7, 0, Math.PI * 2);
            ctx.fillStyle = "#090c10";
            ctx.fill();
            ctx.lineWidth = 2.5;
            ctx.strokeStyle = "#ffffff";
            ctx.stroke();
          }
        }
      }
    });
  }, [drawings, draftPoints, activeTool, drawColor, selectedId, toXY]);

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

  // 3. Windowed Load + Incremental Updates (Why v2 is 10x smoother!)
  const loadFullWindow = useCallback(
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
      if (bars.length > 0) setLastCandle(bars[bars.length - 1]);
      redrawOverlay();
    },
    [session.symbol, redrawOverlay]
  );

  const refreshTrades = useCallback(async () => {
    const all = await api.listTrades(session.id);
    const open = all.filter((t) => t.status === "open");
    setOpenTrades(open);

    const series = seriesRef.current;
    if (series) {
      for (const pl of priceLinesRef.current) series.removePriceLine(pl);
      priceLinesRef.current = [];
      for (const t of open) {
        priceLinesRef.current.push(
          series.createPriceLine({
            price: t.entry_price,
            color: t.side === "buy" ? "#0ecb81" : "#f6465d",
            lineWidth: 2,
            lineStyle: 0,
            title: `${t.side.toUpperCase()} ${t.lots}`,
          })
        );
        if (t.sl) {
          priceLinesRef.current.push(
            series.createPriceLine({
              price: t.sl,
              color: "#f6465d",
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
              color: "#0ecb81",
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
    loadFullWindow(session.cursor_ts, tfMins);
    refreshTrades();
    api.loadDrawings(session.id).then((raw) => {
      try { setDrawings(JSON.parse(raw)); } catch { setDrawings([]); }
    });
  }, [session.id, tfMins, loadFullWindow, refreshTrades]);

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

  // 4. Ultra-Smooth Incremental Step Forward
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
        nextBar = {
          ...prev,
          high: Math.max(prev.high, res.latest_bar.high),
          low: Math.min(prev.low, res.latest_bar.low),
          close: res.latest_bar.close,
          avg_spread: res.latest_bar.avg_spread,
        };
        candlesRef.current[candlesRef.current.length - 1] = nextBar;
      } else {
        nextBar = { ...res.latest_bar, time: bucket };
        candlesRef.current.push(nextBar);
      }
      // Incremental single-bar GPU update (zero lag!)
      seriesRef.current.update({
        time: nextBar.time as UTCTimestamp,
        open: nextBar.open,
        high: nextBar.high,
        low: nextBar.low,
        close: nextBar.close,
      });
      setLastCandle(nextBar);
      redrawOverlay();
    }

    if (res.closed_trade_ids.length > 0) {
      const snap = captureChartBase64();
      if (snap) {
        for (const tid of res.closed_trade_ids) {
          await api.attachTradeScreenshot(tid, "exit", snap);
        }
      }
      await refreshTrades();
      flash(`SL/TP Hit • ${res.closed_trade_ids.length} trade logged`);
    }
    if (res.reached_end) {
      setPlaying(false);
      flash("Reached end of session");
    }
  }, [session, tfMins, onSessionUpdate, refreshTrades, redrawOverlay]);

  // 5. Step Backward (-1 Bar) & Jump to Date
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

  // 6. TradingView-Style Touch Hit-Testing & Dragging
  const hitTestDrawing = (x: number, y: number): { id: string; handle: number } | null => {
    const HIT_R = 22; // Generous finger-friendly hitbox
    const series = seriesRef.current;
    for (let i = drawings.length - 1; i >= 0; i--) {
      const d = drawings[i];
      if (d.tool === "hline" && d.points[0] && series) {
        const hy = series.priceToCoordinate(d.points[0].price);
        if (hy !== null && Math.abs(y - hy) <= HIT_R) return { id: d.id, handle: 0 };
        continue;
      }
      for (let h = 0; h < d.points.length; h++) {
        const pt = toXY(d.points[h]);
        if (pt && Math.hypot(x - pt.x, y - pt.y) <= HIT_R) {
          return { id: d.id, handle: h };
        }
      }
      if (d.points.length >= 2) {
        const p1 = toXY(d.points[0]);
        const p2 = toXY(d.points[1]);
        if (p1 && p2) {
          const minX = Math.min(p1.x, p2.x) - 10;
          const maxX = Math.max(p1.x, p2.x) + 10;
          const minY = Math.min(p1.y, p2.y) - 10;
          const maxY = Math.max(p1.y, p2.y) + 10;
          if (x >= minX && x <= maxX && y >= minY && y <= maxY) {
            return { id: d.id, handle: -1 };
          }
        }
      }
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    // Mode A: Creating a new drawing
    if (activeTool !== "cursor") {
      const pt = fromXY(x, y, magnetOn);
      if (!pt) return;

      if (activeTool === "hline") {
        const item: DrawingItem = { id: `${Date.now()}`, tool: "hline", points: [pt], color: drawColor };
        persistDrawings([...drawings, item]);
        setSelectedId(item.id);
        setActiveTool("cursor");
        return;
      }

      if (draftPoints.length === 0) {
        setDraftPoints([pt]);
        flash("Tap second point");
      } else {
        let pts: DrawingPoint[] = [draftPoints[0], pt];
        if (activeTool === "long_pos" || activeTool === "short_pos") {
          const entry = draftPoints[0].price;
          const tp = pt.price;
          const sl = entry - (tp - entry) * 0.5;
          pts = [draftPoints[0], pt, { time: pt.time, price: sl }];
        }
        const item: DrawingItem = {
          id: `${Date.now()}`,
          tool: activeTool,
          points: pts,
          color: drawColor,
          lineWidth: 2,
        };
        persistDrawings([...drawings, item]);
        setDraftPoints([]);
        setSelectedId(item.id);
        setActiveTool("cursor");
      }
      return;
    }

    // Mode B: Selecting or Dragging an existing drawing handle
    const hit = hitTestDrawing(x, y);
    if (hit) {
      setSelectedId(hit.id);
      const item = drawings.find((d) => d.id === hit.id);
      if (item && !item.locked) {
        e.currentTarget.setPointerCapture(e.pointerId);
        dragRef.current = {
          drawingId: item.id,
          handleIndex: hit.handle,
          startPoints: item.points.map((p) => ({ ...p })),
          startX: x,
          startY: y,
        };
      }
    } else {
      setSelectedId(null);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const currPt = fromXY(x, y, magnetOn);
    if (!currPt) return;

    setDrawings((prev) =>
      prev.map((d) => {
        if (d.id !== drag.drawingId) return d;
        const pts = d.points.map((p) => ({ ...p }));
        if (drag.handleIndex >= 0 && pts[drag.handleIndex]) {
          pts[drag.handleIndex] = currPt;
        } else {
          // Move whole drawing by delta
          const startPt = fromXY(drag.startX, drag.startY, false);
          if (startPt) {
            const dt = currPt.time - startPt.time;
            const dp = currPt.price - startPt.price;
            for (let i = 0; i < pts.length; i++) {
              pts[i] = {
                time: drag.startPoints[i].time + dt,
                price: drag.startPoints[i].price + dp,
              };
            }
          }
        }
        return { ...d, points: pts };
      })
    );
  };

  const handlePointerUp = () => {
    if (dragRef.current) {
      dragRef.current = null;
      api.saveDrawings(session.id, JSON.stringify(drawings));
    }
  };

  // 7. One-Tap Execution (Direct Market OR directly from Selected Long/Short RR Tool!)
  const executeTrade = async (
    side: "buy" | "sell",
    sl: number | null,
    tp: number | null,
    tag = "Quick Trade"
  ) => {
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
      session_id: session.id,
      symbol: session.symbol,
      side,
      lots,
      entry_price: entry,
      sl,
      tp,
      spread_paid: spread,
      open_ts: cursorTs,
      setup_tags: tag,
      notes: "",
      entry_img_base64: snap,
    });
    await refreshTrades();
    flash(`${side.toUpperCase()} ${lots} lots opened`);
  };

  const selectedDrawing = drawings.find((d) => d.id === selectedId) ?? null;

  const floatingPnl = openTrades.reduce((acc, t) => {
    if (!lastCandle) return acc;
    const contract = session.symbol.toUpperCase().includes("XAU") ? 100 : 100000;
    const diff =
      t.side === "buy"
        ? lastCandle.close - t.entry_price
        : t.entry_price - (lastCandle.close + lastCandle.avg_spread);
    return acc + diff * t.lots * contract;
  }, 0);

  const bid = lastCandle?.close ?? 0;
  const spread = lastCandle
    ? session.spread_mode === "real"
      ? lastCandle.avg_spread
      : session.fixed_spread
    : 0;
  const ask = bid + spread;

  return (
    <div className="main-area chart-mode">
      {/* Sleek Top Bar */}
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
        <div className="row" style={{ gap: 5 }}>
          <button
            className="btn btn-icon"
            style={{ color: magnetOn ? "var(--gold)" : "var(--muted)" }}
            onClick={() => setMagnetOn((v) => !v)}
          >
            <Magnet size={15} />
          </button>
          <button
            className="btn btn-icon"
            style={{ color: activeTool !== "cursor" ? "var(--gold)" : "var(--text)" }}
            onClick={() => setShowToolSheet(true)}
          >
            <PenTool size={15} />
          </button>
        </div>
      </div>

      {/* Live Equity & Session Time Ribbon */}
      <div
        className="row-between"
        style={{
          padding: "4px 10px",
          background: "#0d1118",
          borderBottom: "1px solid var(--border)",
          fontSize: 11,
        }}
      >
        <span>
          Equity:{" "}
          <strong>${(balance + floatingPnl).toFixed(2)}</strong>
          {floatingPnl !== 0 && (
            <span
              style={{
                marginLeft: 6,
                color: floatingPnl >= 0 ? "var(--bull)" : "var(--bear)",
                fontWeight: 700,
              }}
            >
              ({floatingPnl >= 0 ? "+" : ""}${floatingPnl.toFixed(2)})
            </span>
          )}
        </span>
        <span className="muted">
          Risk: {riskPct}% •{" "}
          {new Date(cursorTs * 1000).toISOString().slice(0, 16).replace("T", " ")}
        </span>
      </div>

      {/* Full-Bleed Chart Stage */}
      <div className="chart-stage">
        <div ref={containerRef} style={{ width: "100%", height: "100%" }} />

        {/* Interactive TradingView-Style Canvas Overlay */}
        <canvas
          ref={overlayCanvasRef}
          className={`drawing-overlay ${
            activeTool !== "cursor" || selectedId !== null ? "interactive" : ""
          }`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
        />

        {/* One-Tap Floating Bid/Ask Execution Pill (TradingView / OpenMarket Style) */}
        {lastCandle && (
          <div className="quick-trade-pill">
            <button
              className="qt-side sell"
              onClick={() => executeTrade("sell", bid + 5, bid - 10, "1-Tap Sell")}
            >
              <span className="qt-label">SELL</span>
              <span className="qt-price">{bid.toFixed(2)}</span>
            </button>
            <div className="qt-spread">{spread.toFixed(2)}</div>
            <button
              className="qt-side buy"
              onClick={() => executeTrade("buy", ask - 5, ask + 10, "1-Tap Buy")}
            >
              <span className="qt-label">BUY</span>
              <span className="qt-price">{ask.toFixed(2)}</span>
            </button>
          </div>
        )}

        {/* TradingView-Style Floating Toolbar for Selected Drawing */}
        {selectedDrawing && (
          <div className="drawing-float-bar">
            {(selectedDrawing.tool === "long_pos" || selectedDrawing.tool === "short_pos") && (
              <button
                className="btn btn-sm btn-gold"
                onClick={() => {
                  const side = selectedDrawing.tool === "long_pos" ? "buy" : "sell";
                  const tp = selectedDrawing.points[1]?.price ?? null;
                  const sl = selectedDrawing.points[2]?.price ?? null;
                  executeTrade(side, sl, tp, "RR Tool Setup");
                  setSelectedId(null);
                }}
              >
                <Check size={13} /> Execute
              </button>
            )}
            {COLORS.slice(0, 4).map((c) => (
              <button
                key={c}
                onClick={() =>
                  persistDrawings(
                    drawings.map((d) => (d.id === selectedDrawing.id ? { ...d, color: c } : d))
                  )
                }
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: 99,
                  background: c,
                  border: selectedDrawing.color === c ? "2px solid #fff" : "none",
                }}
              />
            ))}
            <button
              className="btn btn-icon"
              onClick={() =>
                persistDrawings(
                  drawings.map((d) =>
                    d.id === selectedDrawing.id ? { ...d, locked: !d.locked } : d
                  )
                )
              }
            >
              {selectedDrawing.locked ? <Lock size={13} /> : <Unlock size={13} />}
            </button>
            <button
              className="btn btn-icon"
              onClick={() => {
                persistDrawings(drawings.filter((d) => d.id !== selectedDrawing.id));
                setSelectedId(null);
              }}
            >
              <Trash2 size={13} color="var(--bear)" />
            </button>
          </div>
        )}

        {/* Open Positions Quick-Manage Chips (Breakeven + Close) */}
        {openTrades.length > 0 && (
          <div
            style={{
              position: "absolute",
              top: 56,
              left: 8,
              zIndex: 10,
              display: "flex",
              flexDirection: "column",
              gap: 5,
            }}
          >
            {openTrades.map((t) => (
              <div
                key={t.id}
                className="row"
                style={{
                  background: "var(--surface-glass)",
                  backdropFilter: "blur(10px)",
                  border: `1px solid ${t.side === "buy" ? "var(--bull)" : "var(--bear)"}`,
                  borderRadius: 9,
                  padding: "4px 8px",
                  fontSize: 11,
                }}
              >
                <strong>
                  {t.side.toUpperCase()} {t.lots}
                </strong>
                <button
                  className="btn btn-sm"
                  style={{ padding: "3px 6px", fontSize: 10 }}
                  onClick={async () => {
                    await api.moveSlToBreakeven(t.id);
                    await refreshTrades();
                    flash("SL moved to Breakeven");
                  }}
                >
                  <Shield size={11} /> BE
                </button>
                <button
                  className="btn btn-sm"
                  style={{ padding: "3px 6px", fontSize: 10 }}
                  onClick={async () => {
                    if (!lastCandle) return;
                    const exitP = t.side === "buy" ? bid : ask;
                    const snap = captureChartBase64();
                    const pnl = await api.closeTradeManual(t.id, exitP, cursorTs, snap);
                    const nextBal = balance + pnl;
                    setBalance(nextBal);
                    onSessionUpdate({ ...session, balance: nextBal });
                    await refreshTrades();
                    flash(`Closed ${pnl >= 0 ? "+" : ""}$${pnl.toFixed(2)}`);
                  }}
                >
                  <X size={11} />
                </button>
              </div>
            ))}
          </div>
        )}

        {toast && (
          <div
            style={{
              position: "absolute",
              bottom: 14,
              left: "50%",
              transform: "translateX(-50%)",
              background: "var(--surface-glass)",
              backdropFilter: "blur(12px)",
              border: "1px solid var(--gold)",
              padding: "6px 14px",
              borderRadius: 99,
              fontSize: 12,
              fontWeight: 700,
              zIndex: 20,
              whiteSpace: "nowrap",
            }}
          >
            {toast}
          </div>
        )}
      </div>

      {/* Bidirectional FX Replay Bottom Dock */}
      <div className="replay-dock">
        <div className="row" style={{ gap: 5 }}>
          <button className="btn btn-icon" onClick={handleStepBack} title="Step Back -1 Bar">
            <SkipBack size={15} />
          </button>
          <button
            className="btn btn-icon btn-gold"
            onClick={() => setPlaying((p) => !p)}
          >
            {playing ? <Pause size={16} /> : <Play size={16} />}
          </button>
          <button className="btn btn-icon" onClick={handleStepForward} title="Step Forward +1 Bar">
            <SkipForward size={15} />
          </button>
          <button
            className="btn btn-sm"
            onClick={() =>
              setSpeedMs((s) => (s === 600 ? 300 : s === 300 ? 120 : 600))
            }
          >
            {speedMs === 600 ? "1x" : speedMs === 300 ? "2x" : "5x"}
          </button>
          <button
            className="btn btn-icon"
            onClick={() => {
              setJumpDate(new Date(cursorTs * 1000).toISOString().slice(0, 10));
              setShowJumpSheet(true);
            }}
            title="Go To Date"
          >
            <Calendar size={15} />
          </button>
        </div>

        <button
          className="btn btn-sm"
          onClick={() => setRiskPct((r) => (r === 0.5 ? 1.0 : r === 1.0 ? 2.0 : 0.5))}
        >
          Risk {riskPct}%
        </button>
      </div>

      {/* Drawing Tools Bottom Sheet */}
      {showToolSheet && (
        <div className="sheet-backdrop" onClick={() => setShowToolSheet(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="row-between">
              <strong>TradingView Drawing Tools</strong>
              <button
                className="btn btn-sm"
                onClick={() => {
                  persistDrawings([]);
                  setSelectedId(null);
                  setShowToolSheet(false);
                }}
              >
                <Trash2 size={13} /> Clear
              </button>
            </div>

            <div className="tool-grid">
              {(
                [
                  ["cursor", "Select / Drag"],
                  ["trendline", "Trendline"],
                  ["ray", "Ray"],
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

            <div className="muted">
              Tip: Place a <strong>Long RR</strong> or <strong>Short RR</strong> tool, drag its
              Entry/SL/TP handles, then tap <strong>Execute</strong> on the floating bar to open
              the exact trade with auto-lot sizing.
            </div>
          </div>
        </div>
      )}

      {/* Go To Date Sheet */}
      {showJumpSheet && (
        <div className="sheet-backdrop" onClick={() => setShowJumpSheet(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <strong>Jump Replay To Date</strong>
            <input
              className="input"
              type="date"
              value={jumpDate}
              onChange={(e) => setJumpDate(e.target.value)}
            />
            <button className="btn btn-gold" onClick={handleJumpToDate}>
              Jump To Date
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
