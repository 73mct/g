import React, { useState } from "react";
import { CandlestickChart, Layers, BookOpen, Database } from "lucide-react";
import { VaultView } from "./components/VaultView";
import { SessionsView } from "./components/SessionsView";
import { ChartWorkspace } from "./components/ChartWorkspace";
import { JournalView } from "./components/JournalView";
import type { SessionInfo } from "./types";

type Tab = "chart" | "sessions" | "journal" | "vault";

export const App: React.FC = () => {
  const [tab, setTab] = useState<Tab>("sessions");
  const [activeSession, setActiveSession] = useState<SessionInfo | null>(null);

  return (
    <div className="app-shell">
      {tab === "chart" && activeSession ? (
        <ChartWorkspace
          session={activeSession}
          onSessionUpdate={setActiveSession}
        />
      ) : (
        <div className="main-area">
          {tab === "vault" && <VaultView />}
          {tab === "sessions" && (
            <SessionsView
              activeSessionId={activeSession?.id ?? null}
              onSelectSession={(s) => {
                setActiveSession(s);
                setTab("chart");
              }}
            />
          )}
          {tab === "journal" && <JournalView session={activeSession} />}
          {tab === "chart" && !activeSession && (
            <div className="page">
              <div className="card">
                <div className="muted">
                  Pick or create a session in the <strong>Sessions</strong> tab
                  to launch the replay chart.
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      <nav className="bottom-nav">
        <button
          className={`nav-btn ${tab === "chart" ? "active" : ""}`}
          onClick={() => setTab("chart")}
        >
          <CandlestickChart size={19} />
          <span>Chart</span>
        </button>
        <button
          className={`nav-btn ${tab === "sessions" ? "active" : ""}`}
          onClick={() => setTab("sessions")}
        >
          <Layers size={19} />
          <span>Sessions</span>
        </button>
        <button
          className={`nav-btn ${tab === "journal" ? "active" : ""}`}
          onClick={() => setTab("journal")}
        >
          <BookOpen size={19} />
          <span>Journal</span>
        </button>
        <button
          className={`nav-btn ${tab === "vault" ? "active" : ""}`}
          onClick={() => setTab("vault")}
        >
          <Database size={19} />
          <span>Vault</span>
        </button>
      </nav>
    </div>
  );
};

export default App;
