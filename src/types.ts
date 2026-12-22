export interface InstrumentInfo {
  symbol: string;
  min_ts: number;
  max_ts: number;
  total_1m_bars: number;
  total_ticks: number;
}

export interface SessionInfo {
  id: number;
  name: string;
  symbol: string;
  start_ts: number;
  end_ts: number;
  cursor_ts: number;
  start_balance: number;
  balance: number;
  spread_mode: string;
  fixed_spread: number;
  strategy_tag: string;
  created_at: number;
}

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  avg_spread: number;
}

export interface StepResult {
  new_cursor_ts: number;
  latest_bar: Candle | null;
  closed_trade_ids: number[];
  new_balance: number;
  reached_end: boolean;
}

export interface TradeRecord {
  id: number;
  session_id: number;
  symbol: string;
  side: "buy" | "sell";
  lots: number;
  entry_price: number;
  exit_price: number | null;
  sl: number | null;
  tp: number | null;
  spread_paid: number;
  open_ts: number;
  close_ts: number | null;
  pnl: number;
  r_multiple: number;
  status: "open" | "closed";
  market_session: string;
  setup_tags: string;
  notes: string;
  entry_img: string;
  exit_img: string;
}

export interface EquityPoint {
  time: number;
  value: number;
}

export interface SessionStats {
  total_trades: number;
  wins: number;
  losses: number;
  win_rate: number;
  profit_factor: number;
  net_pnl: number;
  return_pct: number;
  max_drawdown_usd: number;
  max_drawdown_pct: number;
  avg_r: number;
  expectancy: number;
  best_trade: number;
  worst_trade: number;
  equity_curve: EquityPoint[];
}

export interface ChartSettings {
  bg: string;
  gridVisible: boolean;
  upColor: string;
  downColor: string;
  wickUpColor: string;
  wickDownColor: string;
  borderUpColor: string;
  borderDownColor: string;
}

export const DEFAULT_CHART_SETTINGS: ChartSettings = {
  bg: "#0b0e14",
  gridVisible: true,
  upColor: "#089981",
  downColor: "#f23645",
  wickUpColor: "#089981",
  wickDownColor: "#f23645",
  borderUpColor: "#089981",
  borderDownColor: "#f23645",
};

export type IndicatorKind = "ema" | "sma" | "bb" | "vwap";

export interface IndicatorConfig {
  id: string;
  kind: IndicatorKind;
  length: number;
  color: string;
  visible: boolean;
}
