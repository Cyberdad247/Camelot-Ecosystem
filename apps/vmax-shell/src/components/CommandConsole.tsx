// SPDX-License-Identifier: MIT
// Anya-gated command console for the Cybertronia interface node (T13).

import { useState } from 'react';
import {
  INTERFACE_ENDPOINTS,
  type InterfaceCommandRequest,
  type InterfaceCommandTarget,
  type InterfaceRiskClass,
} from '../lib/interfaceContract';
import { evaluateInterfaceCommand } from '../lib/interfacePolicy';

export interface CommandConsoleProps {
  baseUrl: string | null;
}

const TARGETS: InterfaceCommandTarget[] = ['cybertronia', 'laptop-server', 'edge-command-center'];
const RISK_CLASSES: InterfaceRiskClass[] = ['read_only', 'low', 'high', 'destructive'];

interface ConsoleResult {
  source: 'policy' | 'server' | 'network';
  status?: number;
  decision?: string;
  code?: string;
  message: string;
  body?: unknown;
}

export function CommandConsole({ baseUrl }: CommandConsoleProps) {
  const [target, setTarget] = useState<InterfaceCommandTarget>('cybertronia');
  const [action, setAction] = useState('health.check');
  const [riskClass, setRiskClass] = useState<InterfaceRiskClass>('read_only');
  const [payloadText, setPayloadText] = useState('{}');
  const [approvalToken, setApprovalToken] = useState('');
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<ConsoleResult | null>(null);

  const submit = async () => {
    setResult(null);
    let payload: Record<string, unknown> | undefined;
    if (payloadText.trim()) {
      try {
        const parsed = JSON.parse(payloadText) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          setResult({ source: 'policy', message: 'Payload must be a JSON object.' });
          return;
        }
        payload = parsed as Record<string, unknown>;
      } catch {
        setResult({ source: 'policy', message: 'Payload is not valid JSON.' });
        return;
      }
    }

    const request: InterfaceCommandRequest = {
      target,
      action: action.trim(),
      riskClass,
      payload,
      ...(approvalToken.trim() ? { approvalToken: approvalToken.trim() } : {}),
    };
    const decision = evaluateInterfaceCommand(request);
    if (decision.decision !== 'ALLOW') {
      setResult({
        source: 'policy',
        decision: decision.decision,
        code: decision.code,
        message: decision.reason,
      });
      return;
    }
    if (!baseUrl) {
      setResult({
        source: 'network',
        decision: 'ALLOW',
        message: 'No active interface endpoint. Command was not sent.',
      });
      return;
    }

    setSending(true);
    try {
      const res = await fetch(`${baseUrl}${INTERFACE_ENDPOINTS.commands}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(request),
      });
      const text = await res.text();
      let body: unknown = text;
      try {
        body = JSON.parse(text);
      } catch {
        // Keep raw text when response is not JSON.
      }
      setResult({
        source: 'server',
        status: res.status,
        decision: res.status === 428 ? 'HITL' : res.ok ? 'ALLOW' : 'DENY',
        message:
          res.status === 428
            ? 'Human approval is required. Provide an operator approval token and retry.'
            : res.ok
              ? 'Command accepted.'
              : 'Command was not accepted.',
        body,
      });
    } catch (err) {
      setResult({
        source: 'network',
        message: err instanceof Error ? err.message : 'Command request failed.',
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <article className="card" id="interface-command-console">
      <span className="eyebrow">ANYA L7 COMMAND CONSOLE</span>
      <h3>Interface Command Gate</h3>
      <p className="muted">
        Client policy runs first. The gateway revalidates the same rules. Secret-like payloads and
        non-allowlisted actions never leave the browser.
      </p>
      <div className="form-row">
        <label className="checkbox">
          Target{' '}
          <select
            value={target}
            onChange={(e) => setTarget(e.target.value as InterfaceCommandTarget)}
          >
            {TARGETS.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <label className="checkbox">
          Risk{' '}
          <select
            value={riskClass}
            onChange={(e) => setRiskClass(e.target.value as InterfaceRiskClass)}
          >
            {RISK_CLASSES.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <input
          type="text"
          value={action}
          onChange={(e) => setAction(e.target.value)}
          placeholder="allowlisted action, e.g. health.check"
          aria-label="Command action"
        />
      </div>
      <div className="form-row">
        <input
          type="text"
          value={payloadText}
          onChange={(e) => setPayloadText(e.target.value)}
          placeholder='Payload JSON, e.g. {"note":"ok"}'
          aria-label="Command payload JSON"
        />
        <input
          type="text"
          value={approvalToken}
          onChange={(e) => setApprovalToken(e.target.value)}
          placeholder="Approval token (high/destructive only)"
          aria-label="Approval token"
          autoComplete="off"
        />
        <button
          type="button"
          className="btn-primary"
          disabled={sending}
          onClick={() => void submit()}
        >
          {sending ? 'Sending...' : 'Evaluate & Send'}
        </button>
      </div>
      {result && (
        <pre className="code-box">
          {JSON.stringify(
            {
              source: result.source,
              status: result.status,
              decision: result.decision,
              code: result.code,
              message: result.message,
              body: result.body,
            },
            null,
            2,
          )}
        </pre>
      )}
    </article>
  );
}
