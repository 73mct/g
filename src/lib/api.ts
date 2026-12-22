import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  Candle,
  InstrumentInfo,
  SessionInfo,
  SessionStats,
  StepResult,
  TradeRecord,
} from "../types";

export const api = {
  pickExnessFiles: async (): Promise<string[]> => {
    const selected = await open({
      multiple: true,
      filters: [{ name: "Exness Data", extensions: ["zip", "csv"] }],
    });
    if (!selected) return [];
    return Array.isArray(selected) ? selected : [selected];
  },

  importExnessFiles: (paths: string[]) => invoke("import_exness_files", { paths }),
  listInstruments: () => invoke<InstrumentInfo[]>("list_instruments"),
  deleteInstrument: (symbol: string) => invoke<void>("delete_instrument", { symbol }),

  createSession: (input: {
    name: string;
    symbol: string;
    start_ts: number;
    end_ts: number;
    start_balance: number;
    spread_mode: string;
    fixed_spread: number;
    strategy_tag: string;
  }) => invoke<SessionInfo>("create_session", { input }),

  listSessions: () => invoke<SessionInfo[]>("list_sessions"),
  deleteSession: (sessionId: number) => invoke<void>("delete_session", { sessionId }),

  getCandlesWindow: (symbol: string, tfMinutes: number, cursorTs: number, limit = 600) =>
    invoke<Candle[]>("get_candles_window", { symbol, tfMinutes, cursorTs, limit }),

  stepReplay: (sessionId: number, stepMinutes: number) =>
    invoke<StepResult>("step_replay", { sessionId, stepMinutes }),

  stepReplayBack: (sessionId: number, stepMinutes: number) =>
    invoke<number>("step_replay_back", { sessionId, stepMinutes }),

  jumpToTimestamp: (sessionId: number, targetTs: number) =>
    invoke<number>("jump_to_timestamp", { sessionId, targetTs }),

  saveDrawings: (sessionId: number, jsonBlob: string) =>
    invoke<void>("save_drawings", { sessionId, jsonBlob }),

  loadDrawings: (sessionId: number) => invoke<string>("load_drawings", { sessionId }),

  openTrade: (input: {
    session_id: number;
    symbol: string;
    side: "buy" | "sell";
    lots: number;
    entry_price: number;
    sl: number | null;
    tp: number | null;
    spread_paid: number;
    open_ts: number;
    setup_tags: string;
    notes: string;
    entry_img_base64: string | null;
  }) => invoke<TradeRecord>("open_trade", { input }),

  closeTradeManual: (
    tradeId: number,
    exitPrice: number,
    closeTs: number,
    exitImgBase64: string | null
  ) => invoke<number>("close_trade_manual", { tradeId, exitPrice, closeTs, exitImgBase64 }),

  moveSlToBreakeven: (tradeId: number) => invoke<number>("move_sl_to_breakeven", { tradeId }),

  attachTradeScreenshot: (tradeId: number, kind: "entry" | "exit", imgBase64: string) =>
    invoke<string>("attach_trade_screenshot", { tradeId, kind, imgBase64 }),

  updateTradeJournal: (tradeId: number, setupTags: string, notes: string) =>
    invoke<void>("update_trade_journal", { tradeId, setupTags, notes }),

  getScreenshotDataUrl: (fileName: string) =>
    invoke<string>("get_screenshot_data_url", { fileName }),

  listTrades: (sessionId: number) => invoke<TradeRecord[]>("list_trades", { sessionId }),
  getSessionStats: (sessionId: number) => invoke<SessionStats>("get_session_stats", { sessionId }),
};
