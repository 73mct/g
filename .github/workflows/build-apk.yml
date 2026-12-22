use crate::db::AppState;
use chrono::{DateTime, NaiveDateTime};
use rusqlite::params;
use serde::Serialize;
use std::io::{BufRead, BufReader, Read};
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_fs::{FilePath, FsExt, OpenOptions};
use zip::ZipArchive;

#[derive(Debug, Clone, Serialize)]
pub struct ImportProgress {
    pub file_name: String,
    pub ticks_processed: u64,
    pub bars_created: u64,
    pub done: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct ImportSummary {
    pub symbol: String,
    pub ticks_processed: u64,
    pub bars_created: u64,
    pub min_ts: i64,
    pub max_ts: i64,
}

struct MinuteBucket {
    ts: i64,
    open: f64,
    high: f64,
    low: f64,
    close: f64,
    count: u64,
    spread_sum: f64,
    max_spread: f64,
}

/// Fast timestamp parser for Exness tick CSVs:
/// Supports formats like "2026-02-01 23:00:00.123Z", "2026-02-01 23:00:00.123", "2026-02-01T23:00:00Z"
fn parse_exness_ts(raw: &str) -> Option<i64> {
    let s = raw.trim().trim_matches('"');
    if s.is_empty() {
        return None;
    }
    if let Ok(dt) = DateTime::parse_from_rfc3339(s) {
        return Some(dt.timestamp());
    }
    let cleaned = s.trim_end_matches('Z').replace('T', " ");
    let base = cleaned.split('.').next().unwrap_or(&cleaned);
    if let Ok(ndt) = NaiveDateTime::parse_from_str(base, "%Y-%m-%d %H:%M:%S") {
        return Some(ndt.and_utc().timestamp());
    }
    if let Ok(n) = s.parse::<i64>() {
        return Some(if n > 10_000_000_000 { n / 1000 } else { n });
    }
    None
}

fn stream_csv_into_db<R: Read>(
    reader: R,
    app: &AppHandle,
    file_name: &str,
    conn: &mut rusqlite::Connection,
) -> Result<ImportSummary, String> {
    let mut buf_reader = BufReader::with_capacity(256 * 1024, reader);
    let mut line = String::with_capacity(128);

    let mut detected_symbol = String::new();
    let mut current: Option<MinuteBucket> = None;
    let mut ticks_processed: u64 = 0;
    let mut bars_created: u64 = 0;
    let mut min_ts: i64 = i64::MAX;
    let mut max_ts: i64 = i64::MIN;

    let tx = conn.transaction().map_err(|e| format!("DB tx error: {e}"))?;
    {
        let mut stmt = tx
            .prepare_cached(
                "INSERT OR REPLACE INTO candles_1m
                 (symbol, ts, open, high, low, close, volume, avg_spread, max_spread)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            )
            .map_err(|e| format!("Prepare error: {e}"))?;

        loop {
            line.clear();
            let bytes = buf_reader
                .read_line(&mut line)
                .map_err(|e| format!("Read error: {e}"))?;
            if bytes == 0 {
                break;
            }
            let trimmed = line.trim();
            if trimmed.is_empty()
                || trimmed.starts_with(r#""Exness","Symbol""#)
                || trimmed.starts_with("Exness,Symbol")
            {
                continue;
            }

            // Expected Exness format: "Exness","XAUUSDm","2026-02-01 23:00:00.123Z",2801.12,2801.35
            let mut parts = trimmed.split(',');
            let p0 = parts.next().unwrap_or("").trim().trim_matches('"');
            let p1 = parts.next().unwrap_or("").trim().trim_matches('"');
            let p2 = parts.next().unwrap_or("").trim().trim_matches('"');
            let p3 = parts.next().unwrap_or("").trim().trim_matches('"');
            let p4 = parts.next().unwrap_or("").trim().trim_matches('"');

            let (sym, ts_str, bid_str, ask_str) = if p0.eq_ignore_ascii_case("Exness") {
                (p1, p2, p3, p4)
            } else {
                // Fallback 4-column format: Symbol,Timestamp,Bid,Ask
                (p0, p1, p2, p3)
            };

            let ts = match parse_exness_ts(ts_str) {
                Some(t) => t,
                None => continue,
            };
            let bid: f64 = match bid_str.parse() {
                Ok(v) => v,
                Err(_) => continue,
            };
            let ask: f64 = ask_str.parse().unwrap_or(bid);
            let spread = (ask - bid).max(0.0);

            if detected_symbol.is_empty() && !sym.is_empty() {
                detected_symbol = sym.to_string();
            }

            let minute_ts = (ts / 60) * 60;
            if minute_ts < min_ts {
                min_ts = minute_ts;
            }
            if minute_ts > max_ts {
                max_ts = minute_ts;
            }

            ticks_processed += 1;

            match current.as_mut() {
                Some(b) if b.ts == minute_ts => {
                    if bid > b.high {
                        b.high = bid;
                    }
                    if bid < b.low {
                        b.low = bid;
                    }
                    b.close = bid;
                    b.count += 1;
                    b.spread_sum += spread;
                    if spread > b.max_spread {
                        b.max_spread = spread;
                    }
                }
                Some(b) => {
                    let sym_name = if detected_symbol.is_empty() {
                        "XAUUSDm"
                    } else {
                        &detected_symbol
                    };
                    let avg_sp = b.spread_sum / (b.count as f64);
                    stmt.execute(params![
                        sym_name,
                        b.ts,
                        b.open,
                        b.high,
                        b.low,
                        b.close,
                        b.count as i64,
                        avg_sp,
                        b.max_spread
                    ])
                    .map_err(|e| format!("Insert candle error: {e}"))?;
                    bars_created += 1;

                    *b = MinuteBucket {
                        ts: minute_ts,
                        open: bid,
                        high: bid,
                        low: bid,
                        close: bid,
                        count: 1,
                        spread_sum: spread,
                        max_spread: spread,
                    };
                }
                None => {
                    current = Some(MinuteBucket {
                        ts: minute_ts,
                        open: bid,
                        high: bid,
                        low: bid,
                        close: bid,
                        count: 1,
                        spread_sum: spread,
                        max_spread: spread,
                    });
                }
            }

            if ticks_processed % 200_000 == 0 {
                let _ = app.emit(
                    "import-progress",
                    ImportProgress {
                        file_name: file_name.to_string(),
                        ticks_processed,
                        bars_created,
                        done: false,
                    },
                );
            }
        }

        // Flush final bucket
        if let Some(b) = current {
            let sym_name = if detected_symbol.is_empty() {
                "XAUUSDm"
            } else {
                &detected_symbol
            };
            let avg_sp = b.spread_sum / (b.count as f64);
            stmt.execute(params![
                sym_name,
                b.ts,
                b.open,
                b.high,
                b.low,
                b.close,
                b.count as i64,
                avg_sp,
                b.max_spread
            ])
            .map_err(|e| format!("Insert final candle error: {e}"))?;
            bars_created += 1;
        }
    }

    if detected_symbol.is_empty() {
        detected_symbol = "XAUUSDm".to_string();
    }

    // Recompute instrument coverage from DB so multi-month imports merge seamlessly
    let (db_min, db_max, db_count): (i64, i64, i64) = tx
        .query_row(
            "SELECT COALESCE(MIN(ts), 0), COALESCE(MAX(ts), 0), COUNT(*) FROM candles_1m WHERE symbol = ?1",
            params![detected_symbol],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap_or((min_ts, max_ts, bars_created as i64));

    let now = chrono::Utc::now().timestamp();
    tx.execute(
        "INSERT INTO instruments (symbol, min_ts, max_ts, total_1m_bars, total_ticks, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(symbol) DO UPDATE SET
           min_ts = excluded.min_ts,
           max_ts = excluded.max_ts,
           total_1m_bars = excluded.total_1m_bars,
           total_ticks = instruments.total_ticks + excluded.total_ticks,
           updated_at = excluded.updated_at",
        params![detected_symbol, db_min, db_max, db_count, ticks_processed as i64, now],
    )
    .map_err(|e| format!("Update instruments error: {e}"))?;

    tx.commit().map_err(|e| format!("Commit error: {e}"))?;

    let _ = app.emit(
        "import-progress",
        ImportProgress {
            file_name: file_name.to_string(),
            ticks_processed,
            bars_created,
            done: true,
        },
    );

    Ok(ImportSummary {
        symbol: detected_symbol,
        ticks_processed,
        bars_created,
        min_ts: db_min,
        max_ts: db_max,
    })
}

fn open_file_any(app: &AppHandle, path_or_uri: &str) -> Result<std::fs::File, String> {
    if path_or_uri.starts_with("content://") || path_or_uri.starts_with("file://") {
        let url = tauri::Url::parse(path_or_uri).map_err(|e| format!("Invalid URI: {e}"))?;
        let mut opts = OpenOptions::new();
        opts.read(true);
        app.fs()
            .open(FilePath::Url(url), opts)
            .map_err(|e| format!("Android URI open failed: {e}"))
    } else {
        std::fs::File::open(path_or_uri).map_err(|e| format!("File open failed: {e}"))
    }
}

#[tauri::command]
pub async fn import_exness_files(
    app: AppHandle,
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<Vec<ImportSummary>, String> {
    let mut summaries = Vec::new();

    for path in paths {
        let file_name = path
            .rsplit(['/', '\\'])
            .next()
            .unwrap_or("Exness_File")
            .to_string();

        let file = open_file_any(&app, &path)?;
        let mut conn = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;

        // Detect ZIP magic header (PK\x03\x04) instead of relying only on extension
        let mut is_zip = file_name.to_lowercase().ends_with(".zip");
        if !is_zip {
            use std::io::{Seek, SeekFrom};
            let mut f_check = file.try_clone().map_err(|e| format!("Clone fd error: {e}"))?;
            let mut magic = [0u8; 4];
            if f_check.read_exact(&mut magic).is_ok() && magic == [0x50, 0x4B, 0x03, 0x04] {
                is_zip = true;
            }
            let _ = f_check.seek(SeekFrom::Start(0));
        }

        if is_zip {
            let mut archive = ZipArchive::new(file).map_err(|e| format!("ZIP open error: {e}"))?;
            let archive_len = archive.len();
            for i in 0..archive_len {
                let entry = archive.by_index(i).map_err(|e| format!("ZIP entry error: {e}"))?;
                let name = entry.name().to_string();
                if name.to_lowercase().ends_with(".csv") || archive_len == 1 {
                    let summary = stream_csv_into_db(entry, &app, &name, &mut conn)?;
                    summaries.push(summary);
                }
            }
        } else {
            let summary = stream_csv_into_db(file, &app, &file_name, &mut conn)?;
            summaries.push(summary);
        }
    }

    Ok(summaries)
}

#[derive(Debug, Clone, Serialize)]
pub struct InstrumentInfo {
    pub symbol: String,
    pub min_ts: i64,
    pub max_ts: i64,
    pub total_1m_bars: i64,
    pub total_ticks: i64,
}

#[tauri::command]
pub fn list_instruments(state: State<'_, AppState>) -> Result<Vec<InstrumentInfo>, String> {
    let conn = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    let mut stmt = conn
        .prepare("SELECT symbol, min_ts, max_ts, total_1m_bars, total_ticks FROM instruments ORDER BY symbol ASC")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok(InstrumentInfo {
                symbol: r.get(0)?,
                min_ts: r.get(1)?,
                max_ts: r.get(2)?,
                total_1m_bars: r.get(3)?,
                total_ticks: r.get(4)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = Vec::new();
    for r in rows {
        if let Ok(item) = r {
            out.push(item);
        }
    }
    Ok(out)
}

#[tauri::command]
pub fn delete_instrument(state: State<'_, AppState>, symbol: String) -> Result<(), String> {
    let conn = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    conn.execute("DELETE FROM candles_1m WHERE symbol = ?1", params![symbol])
        .map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM instruments WHERE symbol = ?1", params![symbol])
        .map_err(|e| e.to_string())?;
    Ok(())
}
