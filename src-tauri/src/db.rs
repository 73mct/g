use rusqlite::{Connection, Result};
use std::path::PathBuf;
use std::sync::Mutex;

pub struct AppState {
    pub db: Mutex<Connection>,
    pub screenshots_dir: PathBuf,
}

pub fn init_db(db_path: &PathBuf) -> Result<Connection> {
    let conn = Connection::open(db_path)?;
    conn.execute_batch(
        "
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA temp_store = MEMORY;
        PRAGMA cache_size = -16000;

        CREATE TABLE IF NOT EXISTS instruments (
            symbol TEXT PRIMARY KEY,
            min_ts INTEGER NOT NULL,
            max_ts INTEGER NOT NULL,
            total_1m_bars INTEGER NOT NULL DEFAULT 0,
            total_ticks INTEGER NOT NULL DEFAULT 0,
            updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS candles_1m (
            symbol TEXT NOT NULL,
            ts INTEGER NOT NULL,
            open REAL NOT NULL,
            high REAL NOT NULL,
            low REAL NOT NULL,
            close REAL NOT NULL,
            volume INTEGER NOT NULL,
            avg_spread REAL NOT NULL,
            max_spread REAL NOT NULL,
            PRIMARY KEY (symbol, ts)
        ) WITHOUT ROWID;

        CREATE TABLE IF NOT EXISTS sessions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            symbol TEXT NOT NULL,
            start_ts INTEGER NOT NULL,
            end_ts INTEGER NOT NULL,
            cursor_ts INTEGER NOT NULL,
            start_balance REAL NOT NULL,
            balance REAL NOT NULL,
            spread_mode TEXT NOT NULL DEFAULT 'real',
            fixed_spread REAL NOT NULL DEFAULT 0.25,
            strategy_tag TEXT NOT NULL DEFAULT '',
            created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS drawings (
            session_id INTEGER PRIMARY KEY,
            json_blob TEXT NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS trades (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id INTEGER NOT NULL,
            symbol TEXT NOT NULL,
            side TEXT NOT NULL,
            lots REAL NOT NULL,
            entry_price REAL NOT NULL,
            exit_price REAL,
            sl REAL,
            tp REAL,
            spread_paid REAL NOT NULL DEFAULT 0.0,
            open_ts INTEGER NOT NULL,
            close_ts INTEGER,
            pnl REAL NOT NULL DEFAULT 0.0,
            r_multiple REAL NOT NULL DEFAULT 0.0,
            status TEXT NOT NULL DEFAULT 'open',
            market_session TEXT NOT NULL DEFAULT 'London',
            setup_tags TEXT NOT NULL DEFAULT '',
            notes TEXT NOT NULL DEFAULT '',
            entry_img TEXT NOT NULL DEFAULT '',
            exit_img TEXT NOT NULL DEFAULT ''
        );

        CREATE INDEX IF NOT EXISTS idx_trades_session ON trades(session_id, status);
        ",
    )?;
    Ok(conn)
}
