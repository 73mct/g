import React, { useEffect, useState } from "react";
import { Plus, Play, Trash2, Shuffle } from "lucide-react";
import { api } from "../lib/api";
import type { InstrumentInfo, SessionInfo } from "../types";

interface Props {
  activeSessionId: number | null;
  onSelectSession: (s: SessionInfo) => void;
}

export const SessionsView: React.FC<Props> = ({
  activeSessionId,
  onSelectSession,
}) => {
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [instruments, setInstruments] = useState<InstrumentInfo[]>([]);
  const [creating, setCreating] = useState(false);

  const [name, setName] = useState("XAUUSD LIT London");
  const [symbol, setSymbol] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [capital, setCapital] = useState("10000");
  const [spreadMode, setSpreadMode] = useState("real");

  const load = async () => {
    const [sList, iList] = await Promise.all([
      api.listSessions(),
      api.listInstruments(),
    ]);
    setSessions(sList);
    setInstruments(iList);
    if (iList.length > 0 && !symbol) {
      const first = iList[0];
      setSymbol(first.symbol);
      setStartDate(new Date(first.min_ts * 1000).toISOString().slice(0, 10));
      setEndDate(new Date(first.max_ts * 1000).toISOString().slice(0, 10));
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleRandomizeDate = () => {
    const inst = instruments.find((i) => i.symbol === symbol);
    if (!inst) return;
    const span = Math.max(86400 * 5, inst.max_ts - inst.min_ts - 86400 * 7);
    const randStart = inst.min_ts + Math.floor(Math.random() * span);
    setStartDate(new Date(randStart * 1000).toISOString().slice(0, 10));
    setEndDate(new Date(inst.max_ts * 1000).toISOString().slice(0, 10));
  };

  const handleCreate = async () => {
    if (!symbol || !startDate || !endDate) return;
    const startTs = Math.floor(new Date(`${startDate}T00:00:00Z`).getTime() / 1000);
    const endTs = Math.floor(new Date(`${endDate}T23:59:59Z`).getTime() / 1000);
    const created = await api.createSession({
      name: name || `${symbol} Replay`,
      symbol,
      start_ts: startTs,
      end_ts: endTs,
      start_balance: parseFloat(capital) || 10000,
      spread_mode: spreadMode,
      fixed_spread: 0.25,
      strategy_tag: "LIT/AMD",
    });
    setCreating(false);
    await load();
    onSelectSession(created);
  };

  return (
    <div className="page">
      <div className="page-header">
        <span className="page-title">Replay Sessions</span>
        <button
          className="btn btn-gold"
          onClick={() => setCreating((v) => !v)}
          disabled={instruments.length === 0}
        >
          <Plus size={15} /> New Session
        </button>
      </div>

      {instruments.length === 0 && (
        <div className="card">
          <div className="muted">
            Import at least one Exness .zip/.csv file in the <strong>Vault</strong>{" "}
            tab first, then create your backtesting session here.
          </div>
        </div>
      )}

      {creating && (
        <div className="card">
          <div>
            <label className="label">Session Name</label>
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="row">
            <div style={{ flex: 1 }}>
              <label className="label">Pair</label>
              <select
                className="select"
                value={symbol}
                onChange={(e) => {
                  const sym = e.target.value;
                  setSymbol(sym);
                  const inst = instruments.find((i) => i.symbol === sym);
                  if (inst) {
                    setStartDate(
                      new Date(inst.min_ts * 1000).toISOString().slice(0, 10)
                    );
                    setEndDate(
                      new Date(inst.max_ts * 1000).toISOString().slice(0, 10)
                    );
                  }
                }}
              >
                {instruments.map((i) => (
                  <option key={i.symbol} value={i.symbol}>
                    {i.symbol}
                  </option>
                ))}
              </select>
            </div>
            <div style={{ flex: 1 }}>
              <label className="label">Starting Capital ($)</label>
              <input
                className="input"
                type="number"
                value={capital}
                onChange={(e) => setCapital(e.target.value)}
              />
            </div>
          </div>

          <div className="row">
            {["10000", "50000", "100000"].map((preset) => (
              <button
                key={preset}
                className="btn btn-sm"
                style={{ flex: 1 }}
                onClick={() => setCapital(preset)}
              >
                ${Number(preset) / 1000}K
              </button>
            ))}
          </div>

          <div className="row">
            <div style={{ flex: 1 }}>
              <label className="label">Start Date</label>
              <input
                className="input"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>
            <div style={{ flex: 1 }}>
              <label className="label">End Date</label>
              <input
                className="input"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>
          </div>

          <div className="row-between">
            <button className="btn btn-sm" onClick={handleRandomizeDate}>
              <Shuffle size={13} /> Blind Random Start
            </button>
            <select
              className="select"
              style={{ width: "auto" }}
              value={spreadMode}
              onChange={(e) => setSpreadMode(e.target.value)}
            >
              <option value="real">Real Exness Spread</option>
              <option value="fixed">Fixed Spread (0.25)</option>
            </select>
          </div>

          <button className="btn btn-gold" onClick={handleCreate}>
            Start Backtesting Session
          </button>
        </div>
      )}

      {sessions.map((s) => {
        const retPct =
          s.start_balance > 0
            ? ((s.balance - s.start_balance) / s.start_balance) * 100
            : 0;
        return (
          <div
            className="card"
            key={s.id}
            style={{
              borderColor:
                activeSessionId === s.id ? "var(--gold)" : "var(--border)",
            }}
          >
            <div className="row-between">
              <div>
                <strong>{s.name}</strong>
                <div className="muted">
                  {s.symbol} • Cursor:{" "}
                  {new Date(s.cursor_ts * 1000).toISOString().slice(0, 10)}
                </div>
              </div>
              <span className={`pill ${retPct >= 0 ? "bull" : "bear"}`}>
                {retPct >= 0 ? "+" : ""}
                {retPct.toFixed(2)}%
              </span>
            </div>

            <div className="row-between">
              <span style={{ fontSize: 14, fontWeight: 700 }}>
                ${s.balance.toFixed(2)}{" "}
                <span className="muted">/ ${s.start_balance.toFixed(0)}</span>
              </span>
              <div className="row">
                <button
                  className="btn btn-sm btn-gold"
                  onClick={() => onSelectSession(s)}
                >
                  <Play size={13} /> Resume
                </button>
                <button
                  className="btn btn-sm"
                  onClick={async () => {
                    await api.deleteSession(s.id);
                    load();
                  }}
                >
                  <Trash2 size={13} color="var(--bear)" />
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
};
