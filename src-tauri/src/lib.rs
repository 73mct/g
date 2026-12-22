mod db;
mod ingest;
mod journal;
mod replay;

use db::{init_db, AppState};
use std::sync::Mutex;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir().expect("Failed to resolve app_data_dir");
            std::fs::create_dir_all(&data_dir)?;
            let screenshots_dir = data_dir.join("screenshots");
            std::fs::create_dir_all(&screenshots_dir)?;
            let db_path = data_dir.join("xau_replay_vault.db");
            let conn = init_db(&db_path).expect("Failed to initialize SQLite vault");
            app.manage(AppState {
                db: Mutex::new(conn),
                screenshots_dir,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            ingest::import_exness_files,
            ingest::list_instruments,
            ingest::delete_instrument,
            replay::create_session,
            replay::list_sessions,
            replay::delete_session,
            replay::get_candles_window,
            replay::step_replay,
            replay::step_replay_back,
            replay::jump_to_timestamp,
            replay::save_drawings,
            replay::load_drawings,
            journal::open_trade,
            journal::close_trade_manual,
            journal::move_sl_to_breakeven,
            journal::attach_trade_screenshot,
            journal::update_trade_journal,
            journal::get_screenshot_data_url,
            journal::list_trades,
            journal::get_session_stats,
        ])
        .run(tauri::generate_context!())
        .expect("error while running XAU Replay Pro");
}
