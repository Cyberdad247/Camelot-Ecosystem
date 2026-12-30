// SPDX-License-Identifier: MIT
// Sovereign Command Dashboard // Invisioned Command Nexus
// Authored under D.A.X. v10000.56 & Scabbard Cartridge Protocol
// Chromatic Palette: Obsidian (#050508, #0B0B0E), Slate (#121217, #2A2A35), Luxora Gold (#D4AF37), Cyan (#00E5FF)
// Zero-latency reactive agent telemetry

'use client';

import { useEffect, useState } from 'react';

interface TelemetryAgent {
  id: string;
  name: string;
  role: string;
  state: 'active' | 'standby' | 'optimizing' | 'offline';
  load: number;
  currentTask: string;
}

interface TelemetrySnapshot {
  timestamp: string;
  node: {
    hostname: string;
    platform: string;
    uptimeSeconds: number;
    memory: {
      usedMB: number;
      totalMB: number;
      nodeCapMB: number;
      serverCapMB: number;
      isWithinServerBound: boolean;
    };
  };
  swarm: {
    activeCount: number;
    totalKnights: number;
    agents: TelemetryAgent[];
  };
}

export function SovereignCommandDashboard() {
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [telemetryError, setTelemetryError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    const loadTelemetry = async () => {
      try {
        const res = await fetch('/api/invisioned/telemetry', { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as TelemetrySnapshot;
        if (active) {
          setTelemetry(data);
          setTelemetryError(null);
        }
      } catch (err) {
        if (active) {
          setTelemetryError(err instanceof Error ? err.message : 'Telemetry unavailable');
        }
      }
    };

    loadTelemetry();
    const timer = setInterval(loadTelemetry, 10000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  const memUsedGB = telemetry ? (telemetry.node.memory.usedMB / 1024).toFixed(2) : null;
  const memTotalGB = telemetry ? (telemetry.node.memory.totalMB / 1024).toFixed(2) : null;

  return (
    <div className="w-full bg-[#050508] p-4 md:p-8 font-sans text-slate-200 border-2 border-[#D4AF37]/40 shadow-[6px_6px_0px_0px_#D4AF37]">
      {/* Top Telemetry Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center border-b border-[#2A2A35] pb-6 mb-8 gap-4">
        <div>
          <h2 className="text-2xl md:text-3xl font-black text-white tracking-tight uppercase">
            Invisioned <span className="text-[#D4AF37]">Command Nexus</span>
          </h2>
          <span className="text-xs font-mono text-[#00E5FF] tracking-widest uppercase flex items-center gap-2 mt-1">
            <svg
              aria-hidden="true"
              className="w-3.5 h-3.5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <rect x="16" y="16" width="6" height="6" rx="1" />
              <rect x="2" y="16" width="6" height="6" rx="1" />
              <rect x="9" y="2" width="6" height="6" rx="1" />
              <path d="M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3" />
              <path d="M12 12V8" />
            </svg>
            {telemetry
              ? 'Live Telemetry Connected (/api/invisioned/telemetry)'
              : telemetryError
                ? `Telemetry Offline (${telemetryError})`
                : 'Connecting to /api/invisioned/telemetry...'}
          </span>
        </div>

        <div className="flex items-center gap-6 font-mono text-xs">
          <div className="flex flex-col text-right">
            <span className="text-slate-500">RUNTIME_HOST</span>
            <span className="text-white">
              {telemetry ? `${telemetry.node.hostname} (${telemetry.node.platform})` : 'PENDING'}
            </span>
          </div>
          <div className="h-8 w-px bg-[#2A2A35]" />
          <div className="flex flex-col text-right">
            <span className="text-slate-500">SYSTEM_MEMORY</span>
            <span className="text-emerald-400">
              {memUsedGB && memTotalGB ? `${memUsedGB}GB / ${memTotalGB}GB` : 'MEASURING...'}
            </span>
          </div>
        </div>
      </div>

      {/* Bento Grid Architecture */}
      <section
        aria-label="Live runtime telemetry"
        className="grid grid-cols-1 md:grid-cols-12 gap-6 auto-rows-[minmax(180px,auto)]"
      >
        {/* Active Swarm Summary Widget (Spans 4 cols) */}
        <div className="md:col-span-4 bg-[#121217] border border-[#2A2A35] p-6 flex flex-col justify-between transition-colors duration-200 hover:border-[#D4AF37]/50">
          <div className="flex justify-between items-center text-slate-400">
            <span className="text-xs font-mono uppercase tracking-wider">
              Active Round Table Knights
            </span>
            <svg
              aria-hidden="true"
              className="w-4 h-4 text-[#D4AF37]"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <polyline points="23 6 13.5 15.5 8.5 10.5 1 18" />
              <polyline points="17 6 23 6 23 12" />
            </svg>
          </div>
          <div>
            <span className="text-4xl font-black text-white tracking-tighter">
              {telemetry ? `${telemetry.swarm.activeCount} / ${telemetry.swarm.totalKnights}` : '—'}
            </span>
            <div className="flex items-center gap-2 mt-2">
              <span className="text-[10px] font-mono bg-[#D4AF37]/10 text-[#D4AF37] px-2 py-1 border border-[#D4AF37]/30">
                LIVE ENDPOINT
              </span>
              <span className="text-[10px] font-mono text-emerald-400">
                {telemetry
                  ? telemetry.node.memory.isWithinServerBound
                    ? 'RAM BOUND OK'
                    : 'RAM CEILING ALERT'
                  : 'AWAITING HANDSHAKE'}
              </span>
            </div>
          </div>
        </div>

        {/* Swarm Roster (Spans 8 cols) */}
        <div className="md:col-span-8 bg-[#121217] border border-[#2A2A35] p-6 flex flex-col transition-colors duration-200 hover:border-[#D4AF37]/50">
          <div className="flex justify-between items-center text-slate-400 mb-4 border-b border-[#2A2A35] pb-2">
            <span className="text-xs font-mono uppercase flex items-center gap-2">
              <svg
                aria-hidden="true"
                className="w-4 h-4 text-slate-300"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                <circle cx="9" cy="7" r="4" />
                <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
                <path d="M16 3.13a4 4 0 0 1 0 7.75" />
              </svg>
              Omni-Agency Nodes
            </span>
            <span className="text-xs font-mono text-[#D4AF37]">ANYA_Ω GATE</span>
          </div>

          <div className="flex flex-col gap-3">
            {telemetry ? (
              telemetry.swarm.agents.map((agent) => (
                <div
                  key={agent.id}
                  className="flex items-center justify-between bg-[#0B0B0E] p-3 border border-white/5 hover:border-[#D4AF37]/30 transition-colors"
                >
                  <div className="flex items-center gap-4">
                    <div
                      className={`w-2.5 h-2.5 rounded-full ${
                        agent.state === 'active'
                          ? 'bg-emerald-400 animate-pulse'
                          : agent.state === 'optimizing'
                            ? 'bg-[#D4AF37] animate-pulse'
                            : 'bg-slate-600'
                      }`}
                    />
                    <div>
                      <span className="text-sm font-bold text-white block">{agent.name}</span>
                      <span className="text-[10px] font-mono text-slate-400 uppercase">
                        {agent.role}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-4 font-mono text-xs">
                    <span
                      className={`px-2 py-0.5 text-[10px] font-bold uppercase border ${
                        agent.state === 'active'
                          ? 'border-emerald-500/40 text-emerald-400 bg-emerald-500/10'
                          : agent.state === 'optimizing'
                            ? 'border-[#D4AF37]/40 text-[#D4AF37] bg-[#D4AF37]/10'
                            : 'border-slate-700 text-slate-400 bg-slate-800'
                      }`}
                    >
                      {agent.state}
                    </span>
                  </div>
                </div>
              ))
            ) : (
              <div className="bg-[#0B0B0E] p-4 border border-slate-800 text-xs font-mono text-slate-400">
                {telemetryError
                  ? `Telemetry stream unavailable: ${telemetryError}`
                  : 'Loading live knight roster from /api/invisioned/telemetry...'}
              </div>
            )}
          </div>
        </div>

        {/* Security & Shield Widget (Spans 6 cols) */}
        <div className="md:col-span-6 bg-[#121217] border border-[#2A2A35] p-6 flex flex-col justify-between">
          <div className="flex justify-between items-center text-slate-400">
            <span className="text-xs font-mono uppercase">Perimeter Verification</span>
            <svg
              aria-hidden="true"
              className="w-4 h-4 text-emerald-400"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10" />
              <path d="m9 12 2 2 4-4" />
            </svg>
          </div>
          <div className="mt-4">
            <div className="text-lg font-bold text-white uppercase tracking-wide">
              Zero-Trust Edge Headers & CSP
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Strict CSP, X-Frame-Options DENY, and origin-locked API routes enforced by
              SIR_SENTINEL.
            </p>
            <div className="mt-3 flex items-center gap-2">
              <span className="text-[10px] font-mono px-2 py-0.5 bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                SIR_SENTINEL: ARMED
              </span>
              <span className="text-[10px] font-mono px-2 py-0.5 bg-[#D4AF37]/10 text-[#D4AF37] border border-[#D4AF37]/30">
                ANYA_Ω: VERIFIED
              </span>
            </div>
          </div>
        </div>

        {/* Telemetry & Database Hub Widget (Spans 6 cols) */}
        <div className="md:col-span-6 bg-[#121217] border border-[#2A2A35] p-6 flex flex-col justify-between">
          <div className="flex justify-between items-center text-slate-400">
            <span className="text-xs font-mono uppercase">WorldTree Memory Mesh</span>
            <svg
              aria-hidden="true"
              className="w-4 h-4 text-[#00E5FF]"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <ellipse cx="12" cy="5" rx="9" ry="3" />
              <path d="M3 5V19A9 3 0 0 0 21 19V5" />
              <path d="M3 12A9 3 0 0 0 21 12" />
            </svg>
          </div>
          <div className="mt-4">
            <div className="text-lg font-bold text-white uppercase tracking-wide">
              SQLite-Vec + CloudBrain KNN
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Position-addressed Open-Notebook tissue backed by sovereign WorldTree memory nodes.
            </p>
            <div className="mt-3 flex items-center gap-2">
              <span className="text-[10px] font-mono px-2 py-0.5 bg-[#00E5FF]/10 text-[#00E5FF] border border-[#00E5FF]/30">
                LADY_MNEMOSYNE: LIVING
              </span>
              <span className="text-[10px] font-mono px-2 py-0.5 bg-[#D4AF37]/10 text-[#D4AF37] border border-[#D4AF37]/30">
                VKG CRYSTALS: SYNCED
              </span>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

export default SovereignCommandDashboard;
