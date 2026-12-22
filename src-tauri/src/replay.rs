use crate::db::AppState;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use tauri::State;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Candle {
    pub time: i64,
    pub open: f64,
    pub high: f64,
    pub low: f64,
    pub close: f64,
    pub volume: i64,
    pub avg_spread: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionInfo {
    pub id: i64,
    pub name: String,
    pub symbol: String,
    pub start_ts: i64,
    pub end_ts: i64,
    pub cursor_ts: i64,
    pub start_balance: f64,
    pub balance: f64,
    pub spread_mode: String,
    pub fixed_spread: f64,
    pub strategy_tag: String,
    pub created_at: i64,
}

#[derive(Debug, Deserialize)]
pub struct CreateSessionInput {
    pub name: String,
    pub symbol: String,
    pub start_ts: i64,
    pub end_ts: i64,
    pub start_balance: f64,
    pub spread_mode: String,
    pub fixed_spread: f64,
    pub strategy_tag: String,
}

#[tauri::command]
pub fn create_session(
    state: State<'_, AppState>,
    input: CreateSessionInput,
) -> Result<SessionInfo, String> {
    let conn = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    let now = chrono::Utc::now().timestamp();

    // Snap cursor_ts to the first available candle at or after start_ts
    let snapped_start: i64 = conn
        .query_row(
            "SELECT ts FROM candles_1m WHERE symbol = ?1 AND ts >= ?2 ORDER BY ts ASC LIMIT 1",
            params![input.symbol, input.start_ts],
            |r| r.get(0),
        )
        .unwrap_or(input.start_ts);

    conn.execute(
        "INSERT INTO sessions (name, symbol, start_ts, end_ts, cursor_ts, start_balance, balance, spread_mode, fixed_spread, strategy_tag, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7, ?8, ?9, ?10)",
        params![
            input.name,
            input.symbol,
            snapped_start,
            input.end_ts,
            snapped_start,
            input.start_balance,
            input.spread_mode,
            input.fixed_spread,
            input.strategy_tag,
            now
        ],
    )
    .map_err(|e| e.to_string())?;

    let id = conn.last_insert_rowid();
    Ok(SessionInfo {
        id,
        name: input.name,
        symbol: input.symbol,
        start_ts: snapped_start,
        end_ts: input.end_ts,
        cursor_ts: snapped_start,
        start_balance: input.start_balance,
        balance: input.start_balance,
        spread_mode: input.spread_mode,
        fixed_spread: input.fixed_spread,
        strategy_tag: input.strategy_tag,
        created_at: now,
    })
}

#[tauri::command]
pub fn list_sessions(state: State<'_, AppState>) -> Result<Vec<SessionInfo>, String> {
    let conn = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT id, name, symbol, start_ts, end_ts, cursor_ts, start_balance, balance, spread_mode, fixed_spread, strategy_tag, created_at
             FROM sessions ORDER BY created_at DESC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok(SessionInfo {
                id: r.get(0)?,
                name: r.get(1)?,
                symbol: r.get(2)?,
                start_ts: r.get(3)?,
                end_ts: r.get(4)?,
                cursor_ts: r.get(5)?,
                start_balance: r.get(6)?,
                balance: r.get(7)?,
                spread_mode: r.get(8)?,
                fixed_spread: r.get(9)?,
                strategy_tag: r.get(10)?,
                created_at: r.get(11)?,
            })
        })
        .map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for r in rows {
        if let Ok(s) = r {
            out.push(s);
        }
    }
    Ok(out)
}

#[tauri::command]
pub fn delete_session(state: State<'_, AppState>, session_id: i64) -> Result<(), String> {
    let conn = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    conn.execute("DELETE FROM trades WHERE session_id = ?1", params![session_id])
        .map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM drawings WHERE session_id = ?1", params![session_id])
        .map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM sessions WHERE id = ?1", params![session_id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Fast windowed candle fetch with on-the-fly SQLite timeframe resampling (1m, 5m, 15m, 30m, 60m, 240m, 1440m).
/// Only returns bars up to `cursor_ts` so future price action is strictly hidden during replay.
#[tauri::command]
pub fn get_candles_window(
    state: State<'_, AppState>,
    symbol: String,
    tf_minutes: i64,
    cursor_ts: i64,
    limit: i64,
) -> Result<Vec<Candle>, String> {
    let conn = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    let tf_secs = (tf_minutes.max(1)) * 60;
    let clamped_limit = limit.clamp(50, 2000);

    // Pull just enough 1m rows to build `limit` higher-timeframe candles cleanly
    let raw_limit = (clamped_limit * tf_minutes.max(1)).min(150_000);

    let mut stmt = conn
        .prepare(
            "SELECT ts, open, high, low, close, volume, avg_spread
             FROM candles_1m
             WHERE symbol = ?1 AND ts <= ?2
             ORDER BY ts DESC
             LIMIT ?3",
        )
        .map_err(|e| e.to_string())?;

    let mut raw: Vec<Candle> = stmt
        .query_map(params![symbol, cursor_ts, raw_limit], |r| {
            Ok(Candle {
                time: r.get(0)?,
                open: r.get(1)?,
                high: r.get(2)?,
                low: r.get(3)?,
                close: r.get(4)?,
                volume: r.get(5)?,
                avg_spread: r.get(6)?,
            })
        })
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .collect();

    raw.reverse();

    if tf_minutes <= 1 {
        return Ok(raw);
    }

    let mut resampled: Vec<Candle> = Vec::with_capacity(clamped_limit as usize);
    for bar in raw {
        let bucket = (bar.time / tf_secs) * tf_secs;
        match resampled.last_mut() {
            Some(last) if last.time == bucket => {
                if bar.high > last.high {
                    last.high = bar.high;
                }
                if bar.low < last.low {
                    last.low = bar.low;
                }
                last.close = bar.close;
                last.volume += bar.volume;
                last.avg_spread = (last.avg_spread + bar.avg_spread) * 0.5;
            }
            _ => {
                resampled.push(Candle {
                    time: bucket,
                    open: bar.open,
                    high: bar.high,
                    low: bar.low,
                    close: bar.close,
                    volume: bar.volume,
                    avg_spread: bar.avg_spread,
                });
            }
        }
    }

    if resampled.len() > clamped_limit as usize {
        let drop_n = resampled.len() - clamped_limit as usize;
        resampled.drain(0..drop_n);
    }

    Ok(resampled)
}

#[derive(Debug, Clone, Serialize)]
pub struct StepResult {
    pub new_cursor_ts: i64,
    pub latest_bar: Option<Candle>,
    pub closed_trade_ids: Vec<i64>,
    pub new_balance: f64,
    pub reached_end: bool,
}

/// Steps the replay forward by `step_minutes` (1m, 5m, 15m, etc.), evaluates open trades' SL/TP against
/// every intervening 1m candle with real Exness spread, and persists the updated session cursor + balance.
#[tauri::command]
pub fn step_replay(
    state: State<'_, AppState>,
    session_id: i64,
    step_minutes: i64,
) -> Result<StepResult, String> {
    let conn = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;

    let (symbol, cursor_ts, end_ts, mut balance, spread_mode, fixed_spread): (String, i64, i64, f64, String, f64) = conn
        .query_row(
            "SELECT symbol, cursor_ts, end_ts, balance, spread_mode, fixed_spread FROM sessions WHERE id = ?1",
            params![session_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
        )
        .map_err(|e| format!("Session not found: {e}"))?;

    let step_secs = step_minutes.max(1) * 60;
    let target_ts = (cursor_ts + step_secs).min(end_ts);

    // Fetch all 1m bars between (cursor_ts, target_ts]; if weekend gap, jump to next available candle
    let mut stmt = conn
        .prepare(
            "SELECT ts, open, high, low, close, volume, avg_spread
             FROM candles_1m
             WHERE symbol = ?1 AND ts > ?2 AND ts <= ?3
             ORDER BY ts ASC",
        )
        .map_err(|e| e.to_string())?;

    let mut stepped_bars: Vec<Candle> = stmt
        .query_map(params![symbol, cursor_ts, target_ts], |r| {
            Ok(Candle {
                time: r.get(0)?,
                open: r.get(1)?,
                high: r.get(2)?,
                low: r.get(3)?,
                close: r.get(4)?,
                volume: r.get(5)?,
                avg_spread: r.get(6)?,
            })
        })
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .collect();

    // If no bar in [cursor_ts+1 .. target_ts] (e.g. weekend gap), jump directly to the next available bar
    if stepped_bars.is_empty() {
        let next_bar: Option<Candle> = conn
            .query_row(
                "SELECT ts, open, high, low, close, volume, avg_spread
                 FROM candles_1m
                 WHERE symbol = ?1 AND ts > ?2 AND ts <= ?3
                 ORDER BY ts ASC LIMIT 1",
                params![symbol, cursor_ts, end_ts],
                |r| {
                    Ok(Candle {
                        time: r.get(0)?,
                        open: r.get(1)?,
                        high: r.get(2)?,
                        low: r.get(3)?,
                        close: r.get(4)?,
                        volume: r.get(5)?,
                        avg_spread: r.get(6)?,
                    })
                },
            )
            .ok();

        if let Some(b) = next_bar {
            stepped_bars.push(b);
        } else {
            return Ok(StepResult {
                new_cursor_ts: cursor_ts,
                latest_bar: None,
                closed_trade_ids: vec![],
                new_balance: balance,
                reached_end: true,
            });
        }
    }

    let new_cursor_ts = stepped_bars.last().map(|b| b.time).unwrap_or(cursor_ts);
    let latest_bar = stepped_bars.last().cloned();
    let mut closed_trade_ids = Vec::new();

    // Load open trades for this session
    let mut t_stmt = conn
        .prepare(
            "SELECT id, side, lots, entry_price, sl, tp FROM trades WHERE session_id = ?1 AND status = 'open'",
        )
        .map_err(|e| e.to_string())?;

    let open_trades: Vec<(i64, String, f64, f64, Option<f64>, Option<f64>)> = t_stmt
        .query_map(params![session_id], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?))
        })
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .collect();

    // Evaluate SL/TP bar-by-bar
    for (tid, side, lots, entry, sl, tp) in open_trades {
        for bar in &stepped_bars {
            let spread = if spread_mode == "real" {
                bar.avg_spread
            } else {
                fixed_spread
            };

            let hit_price: Option<f64> = if side == "buy" {
                // Long closes at Bid
                if let Some(sl_p) = sl {
                    if bar.low <= sl_p {
                        Some(sl_p)
                    } else if let Some(tp_p) = tp {
                        if bar.high >= tp_p { Some(tp_p) } else { None }
                    } else {
                        None
                    }
                } else if let Some(tp_p) = tp {
                    if bar.high >= tp_p { Some(tp_p) } else { None }
                } else {
                    None
                }
            } else {
                // Short closes at Ask (Bid + spread)
                let ask_high = bar.high + spread;
                let ask_low = bar.low + spread;
                if let Some(sl_p) = sl {
                    if ask_high >= sl_p {
                        Some(sl_p)
                    } else if let Some(tp_p) = tp {
                        if ask_low <= tp_p { Some(tp_p) } else { None }
                    } else {
                        None
                    }
                } else if let Some(tp_p) = tp {
                    if ask_low <= tp_p { Some(tp_p) } else { None }
                } else {
                    None
                }
            };

            if let Some(exit_p) = hit_price {
                // Contract size: XAUUSD = 100 oz per 1.00 lot ($100 per $1 move)
                let contract_size = if symbol.to_uppercase().contains("XAU") { 100.0 } else { 100_000.0 };
                let price_diff = if side == "buy" { exit_p - entry } else { entry - exit_p };
                let pnl = price_diff * lots * contract_size;
                let r_mult = if let Some(sl_p) = sl {
                    let risk_dist = (entry - sl_p).abs();
                    if risk_dist > 1e-9 { price_diff / risk_dist } else { 0.0 }
                } else {
                    0.0
                };

                balance += pnl;
                conn.execute(
                    "UPDATE trades SET exit_price = ?1, close_ts = ?2, pnl = ?3, r_multiple = ?4, status = 'closed' WHERE id = ?5",
                    params![exit_p, bar.time, pnl, r_mult, tid],
                )
                .map_err(|e| e.to_string())?;
                closed_trade_ids.push(tid);
                break;
            }
        }
    }

    conn.execute(
        "UPDATE sessions SET cursor_ts = ?1, balance = ?2 WHERE id = ?3",
        params![new_cursor_ts, balance, session_id],
    )
    .map_err(|e| e.to_string())?;

    Ok(StepResult {
        new_cursor_ts,
        latest_bar,
        closed_trade_ids,
        new_balance: balance,
        reached_end: new_cursor_ts >= end_ts,
    })
}

#[tauri::command]
pub fn save_drawings(
    state: State<'_, AppState>,
    session_id: i64,
    json_blob: String,
) -> Result<(), String> {
    let conn = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    let now = chrono::Utc::now().timestamp();
    conn.execute(
        "INSERT OR REPLACE INTO drawings (session_id, json_blob, updated_at) VALUES (?1, ?2, ?3)",
        params![session_id, json_blob, now],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn load_drawings(state: State<'_, AppState>, session_id: i64) -> Result<String, String> {
    let conn = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    let res: Result<String, _> = conn.query_row(
        "SELECT json_blob FROM drawings WHERE session_id = ?1",
        params![session_id],
        |r| r.get(0),
    );
    Ok(res.unwrap_or_else(|_| "[]".to_string()))
}


/// Step backward in time by `step_minutes` (rewind replay cursor without touching closed history)
#[tauri::command]
pub fn step_replay_back(
    state: State<'_, AppState>,
    session_id: i64,
    step_minutes: i64,
) -> Result<i64, String> {
    let conn = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    let (symbol, start_ts, cursor_ts): (String, i64, i64) = conn
        .query_row(
            "SELECT symbol, start_ts, cursor_ts FROM sessions WHERE id = ?1",
            params![session_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(|e| format!("Session not found: {e}"))?;

    let target = (cursor_ts - step_minutes.max(1) * 60).max(start_ts);
    let snapped: i64 = conn
        .query_row(
            "SELECT ts FROM candles_1m WHERE symbol = ?1 AND ts <= ?2 ORDER BY ts DESC LIMIT 1",
            params![symbol, target],
            |r| r.get(0),
        )
        .unwrap_or(start_ts);

    conn.execute(
        "UPDATE sessions SET cursor_ts = ?1 WHERE id = ?2",
        params![snapped, session_id],
    )
    .map_err(|e| e.to_string())?;

    Ok(snapped)
}

/// Jump replay cursor to any date/time within the session bounds
#[tauri::command]
pub fn jump_to_timestamp(
    state: State<'_, AppState>,
    session_id: i64,
    target_ts: i64,
) -> Result<i64, String> {
    let conn = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    let (symbol, start_ts, end_ts): (String, i64, i64) = conn
        .query_row(
            "SELECT symbol, start_ts, end_ts FROM sessions WHERE id = ?1",
            params![session_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(|e| format!("Session not found: {e}"))?;

    let clamped = target_ts.clamp(start_ts, end_ts);
    let snapped: i64 = conn
        .query_row(
            "SELECT ts FROM candles_1m WHERE symbol = ?1 AND ts >= ?2 ORDER BY ts ASC LIMIT 1",
            params![symbol, clamped],
            |r| r.get(0),
        )
        .unwrap_or(clamped);

    conn.execute(
        "UPDATE sessions SET cursor_ts = ?1 WHERE id = ?2",
        params![snapped, session_id],
    )
    .map_err(|e| e.to_string())?;

    Ok(snapped)
}
