// SPDX-License-Identifier: MIT
// Browser preview panel: reader Markdown, extracted JSON, and screenshots via
// the guarded Bifrost Blood Browser adapter. Page output is treated as
// untrusted text; HTML is never injected into the DOM.

import { useCallback, useEffect, useState } from 'react';
import {
  type BrowserQueuedInfo,
  captureBrowserPage,
  fetchBrowserStatus,
  screenshotBrowserPage,
} from '../lib/browserPreview';
import type { InterfaceBrowserMode, InterfaceBrowserStatus } from '../lib/interfaceContract';

export interface BrowserPreviewPanelProps {
  baseUrl: string | null;
}

const MODES: InterfaceBrowserMode[] = [
  'markdown',
  'text',
  'html',
  'links',
  'metadata',
  'extract',
  'screenshot',
];

type PreviewOutput =
  | { kind: 'text'; label: string; body: string; meta: string; queued?: BrowserQueuedInfo }
  | {
      kind: 'json';
      label: string;
      body: string;
      meta: string;
      queued?: BrowserQueuedInfo;
    }
  | {
      kind: 'image';
      label: string;
      src: string;
      meta: string;
    };

function healthClass(health: InterfaceBrowserStatus['health']): string {
  if (health === 'LIVE') return 'live';
  if (health === 'DARK') return 'dark';
  if (health === 'DEGRADED') return 'degraded';
  return 'unknown';
}

export function BrowserPreviewPanel({ baseUrl }: BrowserPreviewPanelProps) {
  const [url, setUrl] = useState('https://example.com');
  const [mode, setMode] = useState<InterfaceBrowserMode>('markdown');
  const [specText, setSpecText] = useState('{"title":"h1"}');
  const [queue, setQueue] = useState(false);
  const [fullPage, setFullPage] = useState(false);
  const [operatorToken, setOperatorToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<InterfaceBrowserStatus | null>(null);
  const [output, setOutput] = useState<PreviewOutput | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refreshStatus = useCallback(async () => {
    if (!baseUrl) {
      setStatus(null);
      return;
    }
    setStatus(await fetchBrowserStatus(baseUrl));
  }, [baseUrl]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  const preview = async () => {
    setError(null);
    setOutput(null);
    if (!baseUrl) {
      setError('No active interface endpoint. Preview was not sent.');
      return;
    }
    if (!url.trim()) {
      setError('Enter a public http or https URL.');
      return;
    }
    let spec: Record<string, unknown> | undefined;
    if (mode === 'extract') {
      try {
        const parsed = JSON.parse(specText) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          setError('Extract spec must be a JSON object.');
          return;
        }
        spec = parsed as Record<string, unknown>;
      } catch {
        setError('Extract spec is not valid JSON.');
        return;
      }
    }
    setBusy(true);
    try {
      if (mode === 'screenshot') {
        const result = await screenshotBrowserPage(baseUrl, {
          url,
          fullPage,
          operatorToken: operatorToken.trim() || undefined,
        });
        if (!result.ok) {
          setError(`${result.code ? `${result.code}: ` : ''}${result.message}`);
          return;
        }
        setOutput({
          kind: 'image',
          label: 'Screenshot',
          src: `data:${result.mimeType};base64,${result.imageBase64}`,
          meta: `${result.url} · ${result.bytes} bytes · ${result.durationMs} ms · ${result.capturedAt}`,
        });
        return;
      }
      const result = await captureBrowserPage(baseUrl, {
        url,
        mode,
        spec,
        queueToCloudbrain: mode !== 'html' && queue,
        operatorToken: operatorToken.trim() || undefined,
      });
      if (!result.ok) {
        setError(`${result.code ? `${result.code}: ` : ''}${result.message}`);
        return;
      }
      const meta = `${result.url} · ${result.bytes} bytes · ${result.durationMs} ms${result.truncated ? ' · truncated' : ''} · ${result.capturedAt}`;
      if (result.json !== undefined) {
        setOutput({
          kind: 'json',
          label: `${result.mode} output`,
          body: JSON.stringify(result.json, null, 2),
          meta,
          queued: result.queued,
        });
      } else {
        setOutput({
          kind: 'text',
          label: `${result.mode} output`,
          body: result.text ?? '',
          meta,
          queued: result.queued,
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const browserHealth = status?.health ?? 'UNKNOWN';

  return (
    <article className="card" id="interface-browser-preview">
      <div className="card-header">
        <div>
          <span className="eyebrow">BROWSER PREVIEW (BLOOD BROWSER · GUARDED)</span>
          <h3>Page Capture &amp; Reader</h3>
        </div>
        <span className={`pill pill-${healthClass(browserHealth)}`}>{browserHealth}</span>
      </div>
      <p className="muted">
        Captures run on the gateway through a guard: public http(s) only, no loopback or private
        hosts, no URL secrets, byte caps, and Anya L7 policy. HTML output is shown as text and is
        never injected into the page.
      </p>
      <div className="form-row">
        <input
          type="text"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://example.com/page"
          aria-label="Capture URL"
        />
        <label className="checkbox">
          Mode{' '}
          <select value={mode} onChange={(e) => setMode(e.target.value as InterfaceBrowserMode)}>
            {MODES.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        {mode === 'screenshot' ? (
          <label className="checkbox">
            <input
              type="checkbox"
              checked={fullPage}
              onChange={(e) => setFullPage(e.target.checked)}
            />
            full page
          </label>
        ) : (
          <label className="checkbox">
            <input
              type="checkbox"
              checked={queue}
              disabled={mode === 'html'}
              onChange={(e) => setQueue(e.target.checked)}
            />
            queue to CloudBrain
          </label>
        )}
        <button
          type="button"
          className="btn-primary"
          disabled={busy}
          onClick={() => void preview()}
        >
          {busy ? 'Capturing...' : 'Preview'}
        </button>
      </div>
      {mode === 'extract' && (
        <div className="form-row">
          <input
            type="text"
            value={specText}
            onChange={(e) => setSpecText(e.target.value)}
            placeholder='Extract spec JSON, e.g. {"title":"h1"}'
            aria-label="Extract spec JSON"
          />
        </div>
      )}
      <div className="form-row">
        <input
          type="password"
          value={operatorToken}
          onChange={(e) => setOperatorToken(e.target.value)}
          placeholder="Operator token (kept in memory only)"
          aria-label="Operator token"
          autoComplete="off"
        />
      </div>
      {status?.detail && <p className="muted">Service: {status.detail}</p>}
      {error && <p className="muted">Preview failed: {error}</p>}
      {output && (
        <div className="browser-preview">
          <p className="muted">
            <strong>{output.label}</strong> · {output.meta}
          </p>
          {output.kind === 'image' ? (
            <img className="browser-preview-image" src={output.src} alt="Captured page preview" />
          ) : (
            <pre className="code-box">{output.body}</pre>
          )}
          {'queued' in output && output.queued && (
            <p className="muted">
              CloudBrain queue: {output.queued.queued ? 'queued' : 'not queued'}
              {output.queued.eventId ? ` (${output.queued.eventId})` : ''}
              {output.queued.message ? ` — ${output.queued.message}` : ''}
            </p>
          )}
        </div>
      )}
    </article>
  );
}
