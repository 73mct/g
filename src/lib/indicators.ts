import type { Candle } from "../types";

export interface LinePoint {
  time: number;
  value: number;
}

export function calcSMA(bars: Candle[], length: number): LinePoint[] {
  const out: LinePoint[] = [];
  if (length <= 1) return bars.map((b) => ({ time: b.time, value: b.close }));
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    sum += bars[i].close;
    if (i >= length) sum -= bars[i - length].close;
    if (i >= length - 1) out.push({ time: bars[i].time, value: sum / length });
  }
  return out;
}

export function calcEMA(bars: Candle[], length: number): LinePoint[] {
  const out: LinePoint[] = [];
  if (bars.length === 0) return out;
  const k = 2 / (length + 1);
  let ema = bars[0].close;
  for (let i = 0; i < bars.length; i++) {
    ema = i === 0 ? bars[i].close : bars[i].close * k + ema * (1 - k);
    if (i >= Math.min(length - 1, bars.length - 1)) out.push({ time: bars[i].time, value: ema });
  }
  return out;
}

export function calcBollinger(bars: Candle[], length = 20, mult = 2) {
  const upper: LinePoint[] = [];
  const basis: LinePoint[] = [];
  const lower: LinePoint[] = [];
  for (let i = length - 1; i < bars.length; i++) {
    let sum = 0;
    for (let j = i - length + 1; j <= i; j++) sum += bars[j].close;
    const mean = sum / length;
    let sq = 0;
    for (let j = i - length + 1; j <= i; j++) {
      const d = bars[j].close - mean;
      sq += d * d;
    }
    const std = Math.sqrt(sq / length);
    const t = bars[i].time;
    basis.push({ time: t, value: mean });
    upper.push({ time: t, value: mean + mult * std });
    lower.push({ time: t, value: mean - mult * std });
  }
  return { upper, basis, lower };
}

export function calcVWAP(bars: Candle[]): LinePoint[] {
  const out: LinePoint[] = [];
  let currentDay = -1;
  let cumPV = 0;
  let cumV = 0;
  for (const b of bars) {
    const day = Math.floor(b.time / 86400);
    if (day !== currentDay) { currentDay = day; cumPV = 0; cumV = 0; }
    const typical = (b.high + b.low + b.close) / 3;
    const vol = Math.max(1, b.volume);
    cumPV += typical * vol;
    cumV += vol;
    out.push({ time: b.time, value: cumPV / cumV });
  }
  return out;
}
