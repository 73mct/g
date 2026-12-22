# XAU Replay Mobile

Ultra-lean Tauri v2 + Rust + TradingView `lightweight-charts` v5 Android backtesting app built specifically for large Exness tick `.zip`/`.csv` files (e.g., `Exness_XAUUSDm_2026_02.zip`).

## Build Your APK Automatically on GitHub (No PC Build Needed)
1. Create a new GitHub repository.
2. Unzip `xau-replay-mobile.zip` and push/upload all files (make sure `.github/workflows/build-apk.yml` is included).
3. Open the **Actions** tab in your GitHub repo — **Build Android APK (XAU Replay Mobile)** runs automatically.
4. Once green, download the **XAU-Replay-Mobile-APK** artifact, extract `XAU-Replay-Mobile-arm64.apk`, and install it directly on your Android phone.

## Workflow on Your Phone
1. **Vault Tab:** Tap **Import ZIP/CSV** and select 1–6 monthly Exness `.zip` files directly from Downloads. Rust streams and compresses them into SQLite (~2 MB/month) with real historical Bid/Ask spreads.
2. **Sessions Tab:** Create a new FX Replay session (choose pair, starting balance, date range or Blind Random Start).
3. **Chart Tab:** Step or auto-play bars, draw with OHLC magnet snapping, place Buy/Sell orders with `% Risk` auto-lot sizing, and auto-capture Entry/Exit screenshots.
4. **Journal Tab:** Review your Equity Curve, Profit Factor, Win Rate, Max Drawdown, R-Multiples, and saved trade screenshots.
