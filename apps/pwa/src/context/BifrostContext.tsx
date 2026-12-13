// SPDX-License-Identifier: MIT

'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { StreamingTelemetrySnapshot } from '../lib/streamingTelemetry';
import { CAMELOT_HUB_WS_URL, checkHubHealth } from '../lib/camelotHub';

// Mirrors the Bifrost gateway's unified state payload.
export interface SovereignState {
  portfolioValuation: number;
  transactionsCount: number;
  lastCommand: string | null;
  // Remote MCP answer (vMAX //ROUTE); null for pure-local commands.
  lastResponse: string | null;
  // vMAX telemetry: lane that served the last utterance + server route time.
  lastLane: string | null;
  lastLatencyMs: number | null;
  lastRezeroed: boolean;
  // Omni-Voice D.A.G. ingress routing decision for the last utterance.
  lastOmniVoice: OmniVoiceDecision | null;
  updatedAt: string;
}

// Mirrors `OmniVoiceTelemetry` on the gateway: which lane the Omni-Voice router
// took (a ᛟ_ runic bypass or the Softmax persona distribution) and why.
export interface OmniVoiceDecision {
  status: string;
  path: string;
  knight: string | null;
  tau: number | null;
  confidence: number | null;
  /** Rune a deterministic bypass delegated to; null on the Softmax lane. */
  delegatesRune: string | null;
}

// HITL guardrail — financial/destructive intents render a Plan Card for approval
// before anything executes (KOA execution rule #1).
export interface PendingPlan {
  raw: string;
  action: string;
  detail: string;
  amount?: number;
  risk: 'low' | 'medium' | 'high';
}

export interface VoiceDispatchResult {
  ok: boolean;
  status: 'sent' | 'pending_approval' | 'disconnected';
}

function buildPlan(raw: string): PendingPlan | null {
  const t = raw.trim().toLowerCase();
  const tx = t.match(/^add\s+transaction\s+\$?([\d,]+(?:\.\d+)?)/);
  if (tx) {
    const amount = Number(tx[1].replace(/,/g, ''));
    return {
      raw,
      action: 'Add Transaction',
      detail: `Post a balanced ledger entry of $${amount.toLocaleString('en-US')} to Vault_Ω.`,
      amount,
      risk: amount >= 25000 ? 'high' : 'medium',
    };
  }
  if (/^order\s+/.test(t)) {
    return {
      raw,
      action: 'Place Order',
      detail: `Place order: "${raw.replace(/^order\s+/i, '')}".`,
      risk: 'medium',
    };
  }
  if (/^(pay|wire|transfer|refund)\s+/.test(t)) {
    return {
      raw,
      action: 'Move Funds',
      detail: `Financial movement requested: "${raw}".`,
      risk: 'high',
    };
  }
  return null; // queries / reminders / dispatches pass through directly
}

interface BifrostContextValue {
  connected: boolean;
  hubHealthy: boolean;
  isReconnecting: boolean;
  reconnectAttempts: number;
  lastAttemptTime: number | null;
  state: SovereignState | null;
  streamingTelemetry: StreamingTelemetrySnapshot | null;
  sendVoiceCommand: (payload: string) => VoiceDispatchResult;
  reconnectNow: () => void;
  reconnect: () => void;
  pendingPlan: PendingPlan | null;
  approvePlan: () => void;
  rejectPlan: () => void;
  dispatchError: string | null;
}

const BifrostContext = createContext<BifrostContextValue | null>(null);

// Hub WS endpoint (camelotHub is the SSOT for host/port); explicit env wins.
const BIFROST_URL =
  typeof process !== 'undefined' && process.env?.NEXT_PUBLIC_BIFROST_URL
    ? process.env.NEXT_PUBLIC_BIFROST_URL
    : CAMELOT_HUB_WS_URL;

export function BifrostProvider({ children }: { children: React.ReactNode }) {
  const [connected, setConnected] = useState(false);
  const [hubHealthy, setHubHealthy] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [reconnectAttempts, setReconnectAttempts] = useState(0);
  const [lastAttemptTime, setLastAttemptTime] = useState<number | null>(null);
  const [state, setState] = useState<SovereignState | null>(null);
  const [streamingTelemetry, setStreamingTelemetry] = useState<StreamingTelemetrySnapshot | null>(
    null,
  );
  const [pendingPlan, setPendingPlan] = useState<PendingPlan | null>(null);
  const [dispatchError, setDispatchError] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const closedRef = useRef(false);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [reconnectNonce, setReconnectNonce] = useState(0);

  const reconnect = useCallback(() => setReconnectNonce((n) => n + 1), []);

  // Ticket-authenticated connect (phase-1 zero-login hardening): mint a
  // short-lived upgrade ticket via /api/bifrost/ws-ticket, then open the hub
  // socket with the camelot.v1 + camelot-ticket.<ticket> subprotocols.
  const connect = useCallback(async () => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      return;
    }

    setIsReconnecting(true);
    setLastAttemptTime(Date.now());
    setReconnectAttempts((prev) => prev + 1);

    let ticket: string;
    try {
      const response = await fetch('/api/bifrost/ws-ticket', { method: 'POST', cache: 'no-store' });
      if (!response.ok) throw new Error('Operator session unavailable');
      const body = await response.json();
      if (typeof body.ticket !== 'string') throw new Error('Invalid upgrade ticket');
      ticket = body.ticket;
    } catch {
      setDispatchError('Bifrost mesh unreachable. Retrying...');
      if (!closedRef.current) {
        reconnectTimerRef.current = setTimeout(() => void connect(), 5000);
      } else {
        setIsReconnecting(false);
      }
      return;
    }
    if (closedRef.current) return;

    try {
      const ws = new WebSocket(BIFROST_URL, ['camelot.v1', `camelot-ticket.${ticket}`]);
      wsRef.current = ws;

      ws.onopen = () => {
        setConnected(true);
        setIsReconnecting(false);
        setReconnectAttempts(0);
        setDispatchError(null);
      };

      ws.onclose = () => {
        setConnected(false);
        if (!closedRef.current) {
          setIsReconnecting(true);
          reconnectTimerRef.current = setTimeout(() => void connect(), 3000);
        } else {
          setIsReconnecting(false);
        }
      };

      ws.onerror = () => {
        setConnected(false);
        setDispatchError('Bifrost mesh unreachable. Retrying...');
        ws.close();
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'STATE_UPDATE') setState(msg.payload as SovereignState);
          if (msg.type === 'STREAMING_TELEMETRY') {
            setStreamingTelemetry(msg.payload as StreamingTelemetrySnapshot);
          }
        } catch {
          // ignore malformed frame
        }
      };
    } catch {
      setIsReconnecting(false);
      if (!closedRef.current) {
        reconnectTimerRef.current = setTimeout(() => void connect(), 3000);
      }
    }
  }, []);

  useEffect(() => {
    closedRef.current = false;
    void connect();

    return () => {
      closedRef.current = true;
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
      }
      wsRef.current?.close();
    };
  }, [connect, reconnectNonce]);

  // Periodic Hub health probe (30s) — surfaces reachability beyond WS state.
  useEffect(() => {
    let active = true;
    const probe = async () => {
      const ok = await checkHubHealth();
      if (active) setHubHealthy(ok);
    };
    void probe();
    const id = setInterval(probe, 30000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, []);

  const reconnectNow = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
    }
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
    }
    connect();
  }, [connect]);

  const rawSend = useCallback((payload: string): VoiceDispatchResult => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      setDispatchError(null);
      ws.send(JSON.stringify({ type: 'VOICE_COMMAND', payload }));
      return { ok: true, status: 'sent' };
    }
    setDispatchError('Bifrost bridge offline. Sync Lakisha before dispatch.');
    return { ok: false, status: 'disconnected' };
  }, []);

  // Gate financial/destructive intents behind a Plan Card; everything else sends.
  const sendVoiceCommand = useCallback(
    (payload: string): VoiceDispatchResult => {
      const plan = buildPlan(payload);
      if (plan) {
        setDispatchError(null);
        setPendingPlan(plan);
        return { ok: true, status: 'pending_approval' };
      }
      return rawSend(payload);
    },
    [rawSend],
  );

  const approvePlan = useCallback(() => {
    setPendingPlan((plan) => {
      if (!plan) return null;
      const result = rawSend(plan.raw);
      return result.ok ? null : plan;
    });
  }, [rawSend]);

  const rejectPlan = useCallback(() => setPendingPlan(null), []);

  return (
    <BifrostContext.Provider
      value={{
        connected,
        hubHealthy,
        isReconnecting,
        reconnectAttempts,
        lastAttemptTime,
        state,
        streamingTelemetry,
        sendVoiceCommand,
        reconnectNow,
        reconnect,
        pendingPlan,
        approvePlan,
        rejectPlan,
        dispatchError,
      }}
    >
      {children}
    </BifrostContext.Provider>
  );
}

export function useBifrost(): BifrostContextValue {
  const ctx = useContext(BifrostContext);
  if (!ctx) throw new Error('useBifrost must be used within a BifrostProvider');
  return ctx;
}
