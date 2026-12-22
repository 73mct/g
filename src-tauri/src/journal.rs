use crate::db::AppState;
use base64::Engine;
use chrono::{DateTime, Timelike};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use tauri::State;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TradeRecord {
    pub id: i64,
    pub session_id: i64,
    pub symbol: String,
    pub side: String,
    pub lots: f64,
    pub entry_price: f64,
    pub exit_price: Option<f64>,
    pub sl: Option<f64>,
    pub tp: Option<f64>,
    pub spread_paid: f64,
    pub open_ts: i64,
    pub close_ts: Option<i64>,
    pub pnl: f64,
    pub r_multiple: f64,
    pub status: String,
    pub market_session: String,
    pub setup_tags: String,
    pub notes: String,
    pub entry_img: String,
    pub exit_img: String,
}

#[derive(Debug, Deserialize)]
pub struct OpenTradeInput {
    pub session_id: i64,
    pub symbol: String,
    pub side: String,
    pub lots: f64,
    pub entry_price: f64,
    pub sl: Option<f64>,
    pub tp: Option<f64>,
    pub spread_paid: f64,
    pub open_ts: i64,
    pub setup_tags: String,
    pub notes: String,
    pub entry_img_base64: Option<String>,
}

fn detect_market_session(ts: i64) -> String {
    if let Some(dt) = DateTime::from_timestamp(ts, 0) {
        let hour = dt.hour();
        if (0..7).contains(&hour) {
            return "Asian".to_string();
        } else if (7..13).contains(&hour) {
            return "London".to_string();
        } else if (13..21).contains(&hour) {
            return "New York".to_string();
        }
    }
    "Off-Session".to_string()
}

fn save_base64_png(dir: &std::path::PathBuf, prefix: &str, data_url: &str) -> Result<String, String> {
    let b64 = data_url
        .split_once(',')
        .map(|(_, rest)| rest)
        .unwrap_or(data_url);
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(b64)
        .map_err(|e| format!("Base64 decode error: {e}"))?;
    let file_name = format!("{}_{}.png", prefix, chrono::Utc::now().timestamp_millis());
    let full_path = dir.join(&file_name);
    std::fs::write(&full_path, bytes).map_err(|e| format!("Write PNG error: {e}"))?;
    Ok(file_name)
}

#[tauri::command]
pub fn open_trade(state: State<'_, AppState>, input: OpenTradeInput) -> Result<TradeRecord, String> {
    let conn = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    let market_session = detect_market_session(input.open_ts);

    let entry_img = match input.entry_img_base64 {
        Some(ref b64) if !b64.is_empty() => save_base64_png(&state.screenshots_dir, "entry", b64)?,
        _ => String::new(),
    };

    conn.execute(
        "INSERT INTO trades
         (session_id, symbol, side, lots, entry_price, sl, tp, spread_paid, open_ts, status, market_session, setup_tags, notes, entry_img)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'open', ?10, ?11, ?12, ?13)",
        params![
            input.session_id,
            input.symbol,
            input.side,
            input.lots,
            input.entry_price,
            input.sl,
            input.tp,
            input.spread_paid,
            input.open_ts,
            market_session,
            input.setup_tags,
            input.notes,
            entry_img
        ],
    )
    .map_err(|e| e.to_string())?;

    let id = conn.last_insert_rowid();
    Ok(TradeRecord {
        id,
        session_id: input.session_id,
        symbol: input.symbol,
        side: input.side,
        lots: input.lots,
        entry_price: input.entry_price,
        exit_price: None,
        sl: input.sl,
        tp: input.tp,
        spread_paid: input.spread_paid,
        open_ts: input.open_ts,
        close_ts: None,
        pnl: 0.0,
        r_multiple: 0.0,
        status: "open".to_string(),
        market_session,
        setup_tags: input.setup_tags,
        notes: input.notes,
        entry_img,
        exit_img: String::new(),
    })
}

#[tauri::command]
pub fn close_trade_manual(
    state: State<'_, AppState>,
    trade_id: i64,
    exit_price: f64,
    close_ts: i64,
    exit_img_base64: Option<String>,
) -> Result<f64, String> {
    let conn = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;

    let (session_id, symbol, side, lots, entry, sl): (i64, String, String, f64, f64, Option<f64>) = conn
        .query_row(
            "SELECT session_id, symbol, side, lots, entry_price, sl FROM trades WHERE id = ?1 AND status = 'open'",
            params![trade_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
        )
        .map_err(|e| format!("Open trade not found: {e}"))?;

    let contract_size = if symbol.to_uppercase().contains("XAU") { 100.0 } else { 100_000.0 };
    let price_diff = if side == "buy" { exit_price - entry } else { entry - exit_price };
    let pnl = price_diff * lots * contract_size;
    let r_mult = if let Some(sl_p) = sl {
        let risk_dist = (entry - sl_p).abs();
        if risk_dist > 1e-9 { price_diff / risk_dist } else { 0.0 }
    } else {
        0.0
    };

    let exit_img = match exit_img_base64 {
        Some(ref b64) if !b64.is_empty() => save_base64_png(&state.screenshots_dir, "exit", b64)?,
        _ => String::new(),
    };

    conn.execute(
        "UPDATE trades SET exit_price = ?1, close_ts = ?2, pnl = ?3, r_multiple = ?4, status = 'closed', exit_img = ?5 WHERE id = ?6",
        params![exit_price, close_ts, pnl, r_mult, exit_img, trade_id],
    )
    .map_err(|e| e.to_string())?;

    conn.execute(
        "UPDATE sessions SET balance = balance + ?1 WHERE id = ?2",
        params![pnl, session_id],
    )
    .map_err(|e| e.to_string())?;

    Ok(pnl)
}

#[tauri::command]
pub fn attach_trade_screenshot(
    state: State<'_, AppState>,
    trade_id: i64,
    kind: String,
    img_base64: String,
) -> Result<String, String> {
    let conn = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    let file_name = save_base64_png(&state.screenshots_dir, &kind, &img_base64)?;
    let col = if kind == "entry" { "entry_img" } else { "exit_img" };
    let sql = format!("UPDATE trades SET {} = ?1 WHERE id = ?2", col);
    conn.execute(&sql, params![file_name, trade_id])
        .map_err(|e| e.to_string())?;
    Ok(file_name)
}

#[tauri::command]
pub fn update_trade_journal(
    state: State<'_, AppState>,
    trade_id: i64,
    setup_tags: String,
    notes: String,
) -> Result<(), String> {
    let conn = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    conn.execute(
        "UPDATE trades SET setup_tags = ?1, notes = ?2 WHERE id = ?3",
        params![setup_tags, notes, trade_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn get_screenshot_data_url(
    state: State<'_, AppState>,
    file_name: String,
) -> Result<String, String> {
    if file_name.is_empty() {
        return Ok(String::new());
    }
    let path = state.screenshots_dir.join(&file_name);
    let bytes = std::fs::read(&path).map_err(|e| format!("Read screenshot error: {e}"))?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
    Ok(format!("data:image/png;base64,{encoded}"))
}

#[tauri::command]
pub fn list_trades(
    state: State<'_, AppState>,
    session_id: i64,
) -> Result<Vec<TradeRecord>, String> {
    let conn = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT id, session_id, symbol, side, lots, entry_price, exit_price, sl, tp, spread_paid,
                    open_ts, close_ts, pnl, r_multiple, status, market_session, setup_tags, notes, entry_img, exit_img
             FROM trades
             WHERE session_id = ?1
             ORDER BY open_ts DESC",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map(params![session_id], |r| {
            Ok(TradeRecord {
                id: r.get(0)?,
                session_id: r.get(1)?,
                symbol: r.get(2)?,
                side: r.get(3)?,
                lots: r.get(4)?,
                entry_price: r.get(5)?,
                exit_price: r.get(6)?,
                sl: r.get(7)?,
                tp: r.get(8)?,
                spread_paid: r.get(9)?,
                open_ts: r.get(10)?,
                close_ts: r.get(11)?,
                pnl: r.get(12)?,
                r_multiple: r.get(13)?,
                status: r.get(14)?,
                market_session: r.get(15)?,
                setup_tags: r.get(16)?,
                notes: r.get(17)?,
                entry_img: r.get(18)?,
                exit_img: r.get(19)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = Vec::new();
    for r in rows {
        if let Ok(t) = r {
            out.push(t);
        }
    }
    Ok(out)
}

#[derive(Debug, Clone, Serialize)]
pub struct EquityPoint {
    pub time: i64,
    pub value: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct SessionStats {
    pub total_trades: i64,
    pub wins: i64,
    pub losses: i64,
    pub win_rate: f64,
    pub profit_factor: f64,
    pub net_pnl: f64,
    pub return_pct: f64,
    pub max_drawdown_usd: f64,
    pub max_drawdown_pct: f64,
    pub avg_r: f64,
    pub expectancy: f64,
    pub best_trade: f64,
    pub worst_trade: f64,
    pub equity_curve: Vec<EquityPoint>,
}

#[tauri::command]
pub fn get_session_stats(
    state: State<'_, AppState>,
    session_id: i64,
) -> Result<SessionStats, String> {
    let conn = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;

    let (start_balance, start_ts): (f64, i64) = conn
        .query_row(
            "SELECT start_balance, start_ts FROM sessions WHERE id = ?1",
            params![session_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|e| e.to_string())?;

    let mut stmt = conn
        .prepare(
            "SELECT COALESCE(close_ts, open_ts), pnl, r_multiple
             FROM trades
             WHERE session_id = ?1 AND status = 'closed'
             ORDER BY COALESCE(close_ts, open_ts) ASC",
        )
        .map_err(|e| e.to_string())?;

    let closed: Vec<(i64, f64, f64)> = stmt
        .query_map(params![session_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .collect();

    let total_trades = closed.len() as i64;
    let mut wins = 0i64;
    let mut losses = 0i64;
    let mut gross_profit = 0.0f64;
    let mut gross_loss = 0.0f64;
    let mut sum_r = 0.0f64;
    let mut best_trade = 0.0f64;
    let mut worst_trade = 0.0f64;

    let mut equity = start_balance;
    let mut peak = start_balance;
    let mut max_dd_usd = 0.0f64;
    let mut max_dd_pct = 0.0f64;

    let mut curve = vec![EquityPoint {
        time: start_ts,
        value: start_balance,
    }];

    for (ts, pnl, r) in closed {
        if pnl > 0.0 {
            wins += 1;
            gross_profit += pnl;
        } else if pnl < 0.0 {
            losses += 1;
            gross_loss += pnl.abs();
        }
        sum_r += r;
        if pnl > best_trade {
            best_trade = pnl;
        }
        if pnl < worst_trade {
            worst_trade = pnl;
        }

        equity += pnl;
        if equity > peak {
            peak = equity;
        }
        let dd_usd = peak - equity;
        if dd_usd > max_dd_usd {
            max_dd_usd = dd_usd;
        }
        if peak > 0.0 {
            let dd_pct = (dd_usd / peak) * 100.0;
            if dd_pct > max_dd_pct {
                max_dd_pct = dd_pct;
            }
        }

        // Ensure strictly increasing timestamps for lightweight-charts AreaSeries
        let last_t = curve.last().map(|p| p.time).unwrap_or(start_ts);
        let plot_ts = if ts <= last_t { last_t + 60 } else { ts };
        curve.push(EquityPoint {
            time: plot_ts,
            value: equity,
        });
    }

    let net_pnl = equity - start_balance;
    let win_rate = if total_trades > 0 {
        (wins as f64 / total_trades as f64) * 100.0
    } else {
        0.0
    };
    let profit_factor = if gross_loss > 0.0 {
        gross_profit / gross_loss
    } else if gross_profit > 0.0 {
        99.99
    } else {
        0.0
    };
    let avg_r = if total_trades > 0 {
        sum_r / total_trades as f64
    } else {
        0.0
    };
    let expectancy = if total_trades > 0 {
        net_pnl / total_trades as f64
    } else {
        0.0
    };
    let return_pct = if start_balance > 0.0 {
        (net_pnl / start_balance) * 100.0
    } else {
        0.0
    };

    Ok(SessionStats {
        total_trades,
        wins,
        losses,
        win_rate,
        profit_factor,
        net_pnl,
        return_pct,
        max_drawdown_usd: max_dd_usd,
        max_drawdown_pct: max_dd_pct,
        avg_r,
        expectancy,
        best_trade,
        worst_trade,
        equity_curve: curve,
    })
}


#[tauri::command]
pub fn move_sl_to_breakeven(state: State<'_, AppState>, trade_id: i64) -> Result<f64, String> {
    let conn = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    let entry: f64 = conn
        .query_row(
            "SELECT entry_price FROM trades WHERE id = ?1 AND status = 'open'",
            params![trade_id],
            |r| r.get(0),
        )
        .map_err(|e| format!("Open trade not found: {e}"))?;
    conn.execute("UPDATE trades SET sl = ?1 WHERE id = ?2", params![entry, trade_id])
        .map_err(|e| e.to_string())?;
    Ok(entry)
}
