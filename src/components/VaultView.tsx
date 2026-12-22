import React, { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Database, Upload, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import type { InstrumentInfo } from "../types";

export const VaultView: React.FC = () => {
  const [instruments, setInstruments] = useState<InstrumentInfo[]>([]);
  const [importing, setImporting] = useState(false);
  const [progressText, setProgressText] = useState("");
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      setInstruments(await api.listInstruments());
    } catch (e) {
      setError(String(e));
    }
  };

  useEffect(() => {
    load();
    const unlisten = listen<{
      file_name: string;
      ticks_processed: number;
      bars_created: number;
      done: boolean;
    }>("import-progress", (ev) => {
      const p = ev.payload;
      setProgressText(
        `${p.file_name}: ${(p.ticks_processed / 1_000_000).toFixed(2)}M ticks → ${p.bars_created.toLocaleString()} 1m bars`
      );
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  const handleImport = async () => {
    setError(null);
    try {
      const paths = await api.pickExnessFiles();
      if (paths.length === 0) return;
      setImporting(true);
      setProgressText(`Streaming ${paths.length} Exness archive(s) in Rust...`);
      await api.importExnessFiles(paths);
      await load();
      setProgressText("Import complete! You can delete the raw .zip files now.");
    } catch (e) {
      setError(String(e));
    } finally {
      setImporting(false);
    }
  };

  const fmtDate = (ts: number) => new Date(ts * 1000).toISOString().slice(0, 10);

  return (
    <div className="page">
      <div className="page-header">
        <div className="row">
          <Database size={18} color="var(--gold)" />
          <span className="page-title">Exness Data Vault</span>
        </div>
        <button className="btn btn-gold" onClick={handleImport} disabled={importing}>
          <Upload size={15} /> {importing ? "Importing..." : "Import ZIP/CSV"}
        </button>
      </div>

      <div className="card">
        <div className="muted">
          Select 1 or multiple monthly Exness tick <strong>.zip</strong> files
          (e.g. <code>Exness_XAUUSDm_2026_02.zip</code>). Rust streams them
          directly without unzipping to disk, shrinking 510 MB CSVs into ~2 MB
          indexed SQLite candles with real Bid/Ask spreads.
        </div>
        {progressText && (
          <div className="pill gold" style={{ padding: "8px 10px" }}>
            {progressText}
          </div>
        )}
        {error && (
          <div className="pill bear" style={{ padding: "8px 10px" }}>
            {error}
          </div>
        )}
      </div>

      {instruments.length === 0 ? (
        <div className="card" style={{ textAlign: "center", padding: 28 }}>
          <div className="muted">No market data imported yet.</div>
        </div>
      ) : (
        instruments.map((inst) => (
          <div className="card" key={inst.symbol}>
            <div className="row-between">
              <div className="row">
                <strong style={{ fontSize: 16 }}>{inst.symbol}</strong>
                <span className="pill bull">
                  {inst.total_1m_bars.toLocaleString()} 1m bars
                </span>
              </div>
              <button
                className="btn btn-sm"
                onClick={async () => {
                  await api.deleteInstrument(inst.symbol);
                  load();
                }}
              >
                <Trash2 size={14} color="var(--bear)" />
              </button>
            </div>
            <div className="row-between muted">
              <span>
                Range: {fmtDate(inst.min_ts)} → {fmtDate(inst.max_ts)}
              </span>
              <span>{(inst.total_ticks / 1_000_000).toFixed(1)}M ticks</span>
            </div>
          </div>
        ))
      )}
    </div>
  );
};
