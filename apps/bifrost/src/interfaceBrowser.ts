// SPDX-License-Identifier: MIT
// Guarded Blood Browser adapter for the Cybertronia interface node.
// The shell never talks to Blood Browser directly. All requests go through
// this router, which enforces Anya L7 policy, SSRF host rules, size caps, and
// local only transport. No secret values are serialized or logged.

import { randomUUID } from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import path from 'node:path';
import { type Request, type RequestHandler, Router } from 'express';
import { isLoopbackOrTailnetIp } from './interface_router';
import type { InterfaceBrowserStatus, InterfaceHealth } from './interface_types';

const SECRET_KEY_PATTERN = /(secret|token|key|password|passwd|auth|session|cookie|sig)/i;
const SECRET_VALUE_PATTERN =
  /(-----BEGIN [A-Z ]*PRIVATE KEY-----|\bsk-[A-Za-z0-9_-]{8,}|\bghp_[A-Za-z0-9]{12,}|\bAKIA[0-9A-Z]{16}\b)/;

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_TEXT_CHARS = 200_000;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_SPEC_BYTES = 16 * 1024;

export const BROWSER_CAPTURE_MODES = [
  'markdown',
  'text',
  'html',
  'links',
  'metadata',
  'extract',
] as const;

export type BrowserCaptureMode = (typeof BROWSER_CAPTURE_MODES)[number];

export interface InterfaceBrowserClientOptions {
  baseUrl?: string;
  token?: string;
  repoRoot?: string;
  captureDir?: string;
  fetchImpl?: typeof fetch;
  /** Injectable DNS resolver for tests; defaults to dns.lookup(all). */
  resolveHostname?: (hostname: string) => Promise<string[]>;
  timeoutMs?: number;
  maxTextChars?: number;
  maxImageBytes?: number;
  now?: () => string;
}

export type UrlCheck = { ok: true; url: URL } | { ok: false; code: string; message: string };

type GlobalWithFetch = typeof globalThis & { fetch?: typeof fetch };

/** True when an IP literal is loopback, private, link-local, Tailscale, or multicast. */
export function isPrivateAddress(address: string): boolean {
  const raw = address
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .split('%')[0];
  if (!raw) return true;
  if (raw.includes(':')) {
    const mapped = raw.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIpv4(mapped[1]);
    if (raw === '::' || raw === '::1') return true;
    if (raw.startsWith('fc') || raw.startsWith('fd')) return true; // ULA
    if (/^fe[89ab]/.test(raw)) return true; // link-local
    if (raw.startsWith('ff')) return true; // multicast
    return false;
  }
  return isPrivateIpv4(raw);
}

function isPrivateIpv4(host: string): boolean {
  const parts = host.split('.').map((part) => Number(part));
  if (
    parts.length !== 4 ||
    parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) {
    return false;
  }
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // Tailscale / carrier NAT
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

/**
 * Validate a target URL for server-side capture. Per rules:
 * - HTTP(S) only.
 * - No credentials in the URL.
 * - No secret-like query parameter names or values.
 * - No loopback, private, link-local, Tailscale, or metadata hosts.
 * - No IPv6 literals (fail closed).
 * - Standard web ports only.
 */
export function validatePublicHttpUrl(raw: unknown): UrlCheck {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return { ok: false, code: 'INVALID_REQUEST', message: 'url is required.' };
  }
  if (raw.length > 2048) {
    return { ok: false, code: 'INVALID_REQUEST', message: 'url is too long.' };
  }
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, code: 'INVALID_REQUEST', message: 'url is not valid.' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, code: 'DENIED_POLICY', message: 'Only http and https URLs are allowed.' };
  }
  if (url.username || url.password) {
    return { ok: false, code: 'DENIED_SECRET', message: 'URL credentials are not allowed.' };
  }
  const host = url.hostname.toLowerCase();
  if (!host) {
    return { ok: false, code: 'INVALID_REQUEST', message: 'url host is required.' };
  }
  if (host.startsWith('[') || host.includes(':')) {
    return { ok: false, code: 'DENIED_POLICY', message: 'IPv6 literal hosts are not allowed.' };
  }
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.localdomain') ||
    host.endsWith('.internal') ||
    host === 'metadata' ||
    host === 'metadata.google.internal'
  ) {
    return {
      ok: false,
      code: 'DENIED_POLICY',
      message: 'Local or metadata hosts are not allowed.',
    };
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) && isPrivateIpv4(host)) {
    return {
      ok: false,
      code: 'DENIED_POLICY',
      message: 'Loopback, private, and Tailscale hosts are not allowed.',
    };
  }
  const port = url.port;
  if (port && !['80', '443', '8080', '8443'].includes(port)) {
    return { ok: false, code: 'DENIED_POLICY', message: 'Only standard web ports are allowed.' };
  }
  for (const [key, value] of url.searchParams.entries()) {
    if (SECRET_KEY_PATTERN.test(key) || SECRET_VALUE_PATTERN.test(value)) {
      return { ok: false, code: 'DENIED_SECRET', message: 'URL contains secret-like data.' };
    }
  }
  return { ok: true, url };
}

function hasSecretLikeValue(value: unknown, depth = 0): boolean {
  if (depth > 8) return true;
  if (typeof value === 'string') return SECRET_VALUE_PATTERN.test(value);
  if (Array.isArray(value)) return value.some((item) => hasSecretLikeValue(item, depth + 1));
  if (value && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY_PATTERN.test(key)) return true;
      if (hasSecretLikeValue(nested, depth + 1)) return true;
    }
  }
  return false;
}

/** URL safe to return to clients and store in L3 (no query or hash). */
export function displayUrlFor(url: URL): string {
  return `${url.origin}${url.pathname}`;
}

export function resolveBrowserCaptureDir(repoRoot?: string): string {
  if (process.env.CAMELOT_BROWSER_CAPTURE_DIR) return process.env.CAMELOT_BROWSER_CAPTURE_DIR;
  const root = repoRoot ?? process.env.CAMELOT_REPO_ROOT ?? path.resolve(__dirname, '../../..');
  return path.join(root, '03_VAULT', 'runtime_state', 'open_notebook', 'browser_captures');
}

export type BrowserCaptureResponse =
  | {
      ok: true;
      mode: BrowserCaptureMode;
      url: string;
      capturedAt: string;
      durationMs: number;
      bytes: number;
      truncated: boolean;
      text?: string;
      json?: unknown;
      secretsSerialized: false;
    }
  | { ok: false; status: 400 | 403 | 502 | 503; code: string; message: string };

export type BrowserScreenshotResponse =
  | {
      ok: true;
      url: string;
      capturedAt: string;
      durationMs: number;
      bytes: number;
      mimeType: string;
      imageBase64: string;
      secretsSerialized: false;
    }
  | { ok: false; status: 400 | 403 | 502 | 503; code: string; message: string };

export interface InterfaceBrowserClient {
  getStatus(): Promise<InterfaceBrowserStatus>;
  capture(input: {
    url: URL;
    mode: BrowserCaptureMode;
    spec?: Record<string, unknown>;
  }): Promise<BrowserCaptureResponse>;
  screenshot(input: { url: URL; fullPage?: boolean }): Promise<BrowserScreenshotResponse>;
}

function capText(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false };
  return { text: `${text.slice(0, maxChars)}\n[truncated]`, truncated: true };
}

function upstreamMessage(body: string): string {
  const clean = body.replace(/\s+/g, ' ').trim().slice(0, 200);
  return clean || 'upstream request failed';
}

export function createInterfaceBrowserClient(
  options: InterfaceBrowserClientOptions = {},
): InterfaceBrowserClient {
  const baseUrl = (
    options.baseUrl ??
    process.env.BLOOD_BROWSER_URL ??
    'http://127.0.0.1:9222'
  ).replace(/\/$/, '');
  const token = options.token ?? process.env.BLOOD_BROWSER_TOKEN ?? '';
  const now = options.now ?? (() => new Date().toISOString());
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxTextChars = options.maxTextChars ?? MAX_TEXT_CHARS;
  const maxImageBytes = options.maxImageBytes ?? MAX_IMAGE_BYTES;
  const fetchImpl = options.fetchImpl ?? (globalThis as GlobalWithFetch).fetch?.bind(globalThis);
  const resolveHostname =
    options.resolveHostname ??
    (async (hostname: string): Promise<string[]> => {
      const results = await dns.lookup(hostname, { all: true, verbatim: true });
      return results.map((entry) => entry.address);
    });

  /** Resolve the host now and refuse if any address is private. Fails closed. */
  async function hostIsPublic(hostname: string): Promise<boolean> {
    try {
      const addresses = await resolveHostname(hostname);
      if (!Array.isArray(addresses) || addresses.length === 0) return false;
      return addresses.every((address) => !isPrivateAddress(address));
    } catch {
      return false;
    }
  }

  function headers(json: boolean): Record<string, string> {
    const out: Record<string, string> = {};
    if (json) out['content-type'] = 'application/json';
    if (token) out.authorization = `Bearer ${token}`;
    return out;
  }

  async function doFetch(url: string, init: RequestInit, timeout: number): Promise<Response> {
    if (!fetchImpl) throw new Error('fetch unavailable');
    return fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeout) });
  }

  return {
    async getStatus(): Promise<InterfaceBrowserStatus> {
      const checkedAt = now();
      try {
        const res = await doFetch(
          `${baseUrl}/health`,
          { method: 'GET', headers: headers(false) },
          1000,
        );
        const health: InterfaceHealth = res.ok ? 'LIVE' : 'DARK';
        return {
          service: 'blood-browser',
          health,
          checkedAt,
          detail: res.ok ? 'health ok' : `health HTTP ${res.status}`,
          secretsSerialized: false,
        };
      } catch {
        return {
          service: 'blood-browser',
          health: 'DARK',
          checkedAt,
          detail: 'service unreachable',
          secretsSerialized: false,
        };
      }
    },

    async capture({ url, mode, spec }): Promise<BrowserCaptureResponse> {
      if (!BROWSER_CAPTURE_MODES.includes(mode)) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_REQUEST',
          message: 'Unsupported capture mode.',
        };
      }
      if (mode === 'extract' && (!spec || typeof spec !== 'object')) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_REQUEST',
          message: 'extract needs a spec object.',
        };
      }
      if (spec !== undefined) {
        if (hasSecretLikeValue(spec)) {
          return {
            ok: false,
            status: 403,
            code: 'DENIED_SECRET',
            message: 'spec contains secret-like data.',
          };
        }
        let specBytes = 0;
        try {
          specBytes = Buffer.byteLength(JSON.stringify(spec), 'utf8');
        } catch {
          return {
            ok: false,
            status: 400,
            code: 'INVALID_REQUEST',
            message: 'spec is not serializable.',
          };
        }
        if (specBytes > MAX_SPEC_BYTES) {
          return {
            ok: false,
            status: 400,
            code: 'INVALID_REQUEST',
            message: 'spec exceeds 16 KB.',
          };
        }
      }
      if (!(await hostIsPublic(url.hostname))) {
        return {
          ok: false,
          status: 403,
          code: 'DENIED_POLICY',
          message: 'Host does not resolve to a public address.',
        };
      }
      const started = Date.now();
      const body: Record<string, unknown> = {
        url: url.toString(),
        timeout_ms: timeoutMs,
        javascript: true,
      };
      if (mode === 'extract') body.spec = spec;
      try {
        const res = await doFetch(
          `${baseUrl}/v1/${mode}`,
          { method: 'POST', headers: headers(true), body: JSON.stringify(body) },
          timeoutMs + 1000,
        );
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          return {
            ok: false,
            status: 502,
            code: 'BROWSER_UPSTREAM_ERROR',
            message: upstreamMessage(text),
          };
        }
        const contentType = res.headers.get('content-type') ?? '';
        const capturedAt = now();
        const durationMs = Date.now() - started;
        if (
          mode === 'links' ||
          mode === 'metadata' ||
          mode === 'extract' ||
          contentType.includes('json')
        ) {
          const raw = await res.text();
          const capped = capText(raw, maxTextChars);
          let json: unknown;
          try {
            json = JSON.parse(capped.text);
          } catch {
            json = capped.text;
          }
          return {
            ok: true,
            mode,
            url: displayUrlFor(url),
            capturedAt,
            durationMs,
            bytes: Buffer.byteLength(raw, 'utf8'),
            truncated: capped.truncated,
            json,
            secretsSerialized: false,
          };
        }
        const raw = await res.text();
        const capped = capText(raw, maxTextChars);
        return {
          ok: true,
          mode,
          url: displayUrlFor(url),
          capturedAt,
          durationMs,
          bytes: Buffer.byteLength(raw, 'utf8'),
          truncated: capped.truncated,
          text: capped.text,
          secretsSerialized: false,
        };
      } catch (err) {
        return {
          ok: false,
          status: 503,
          code: 'BROWSER_UNAVAILABLE',
          message: err instanceof Error ? err.message.slice(0, 160) : 'capture failed',
        };
      }
    },

    async screenshot({ url, fullPage }): Promise<BrowserScreenshotResponse> {
      if (!(await hostIsPublic(url.hostname))) {
        return {
          ok: false,
          status: 403,
          code: 'DENIED_POLICY',
          message: 'Host does not resolve to a public address.',
        };
      }
      const started = Date.now();
      try {
        const res = await doFetch(
          `${baseUrl}/v1/screenshot`,
          {
            method: 'POST',
            headers: headers(true),
            body: JSON.stringify({
              url: url.toString(),
              format: 'png',
              full_page: Boolean(fullPage),
              timeout_ms: timeoutMs,
            }),
          },
          timeoutMs + 1000,
        );
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          return {
            ok: false,
            status: 502,
            code: 'BROWSER_UPSTREAM_ERROR',
            message: upstreamMessage(text),
          };
        }
        const contentType = (res.headers.get('content-type') ?? 'image/png').split(';')[0].trim();
        if (!contentType.startsWith('image/')) {
          return {
            ok: false,
            status: 502,
            code: 'BROWSER_UPSTREAM_ERROR',
            message: 'Screenshot response was not an image.',
          };
        }
        const buffer = Buffer.from(await res.arrayBuffer());
        if (buffer.byteLength > maxImageBytes) {
          return {
            ok: false,
            status: 502,
            code: 'PAYLOAD_TOO_LARGE',
            message: 'Screenshot exceeds the byte cap.',
          };
        }
        return {
          ok: true,
          url: displayUrlFor(url),
          capturedAt: now(),
          durationMs: Date.now() - started,
          bytes: buffer.byteLength,
          mimeType: contentType,
          imageBase64: buffer.toString('base64'),
          secretsSerialized: false,
        };
      } catch (err) {
        return {
          ok: false,
          status: 503,
          code: 'BROWSER_UNAVAILABLE',
          message: err instanceof Error ? err.message.slice(0, 160) : 'screenshot failed',
        };
      }
    },
  };
}

export interface InterfaceBrowserRouterOptions {
  client: InterfaceBrowserClient;
  requireOperator?: RequestHandler;
  enqueue?: (input: {
    target: 'cybertronia';
    action: string;
    riskClass: 'low' | 'read_only';
    payload?: Record<string, unknown>;
  }) => {
    accepted: boolean;
    event?: { id: string; createdAt: string };
    code?: string;
    message?: string;
  };
  captureDir?: string;
  repoRoot?: string;
  tailnetGuard?: boolean;
  now?: () => string;
}

function isLoopbackOrTailnet(req: Request): boolean {
  return isLoopbackOrTailnetIp(req.ip ?? req.socket.remoteAddress);
}

function writeCaptureFile(
  dir: string,
  id: string,
  header: Record<string, string | number | boolean>,
  body: string,
): string | null {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, `${id}.md`);
    const lines = Object.entries(header).map(([k, v]) => `- ${k}: ${String(v)}`);
    fs.writeFileSync(filePath, `# Browser capture\n${lines.join('\n')}\n\n${body}\n`, 'utf8');
    return filePath;
  } catch {
    return null;
  }
}

export function createInterfaceBrowserRouter(options: InterfaceBrowserRouterOptions): Router {
  const router = Router();
  const now = options.now ?? (() => new Date().toISOString());
  const tailnetGuard = options.tailnetGuard ?? true;
  const captureDir = options.captureDir ?? resolveBrowserCaptureDir(options.repoRoot);
  const operatorGuards: RequestHandler[] = [];
  if (options.requireOperator) operatorGuards.push(options.requireOperator);

  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (tailnetGuard && !isLoopbackOrTailnet(req)) {
      res.status(403).json({
        error: 'TAILNET_ONLY',
        code: 'DENIED_POLICY',
        message: 'Interface browser routes are limited to loopback and Tailscale clients.',
      });
      return;
    }
    next();
  });

  router.get('/status', async (_req, res) => {
    try {
      res.status(200).json(await options.client.getStatus());
    } catch {
      res.status(503).json({
        service: 'blood-browser',
        health: 'UNKNOWN',
        checkedAt: now(),
        detail: 'status failed',
        secretsSerialized: false,
      });
    }
  });

  router.post('/capture', ...operatorGuards, async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json({ error: 'INVALID_REQUEST', message: 'JSON object body required.' });
      return;
    }
    const mode = (body.mode ?? 'markdown') as BrowserCaptureMode;
    if (!BROWSER_CAPTURE_MODES.includes(mode)) {
      res.status(400).json({ error: 'INVALID_REQUEST', message: 'Unsupported capture mode.' });
      return;
    }
    const urlCheck = validatePublicHttpUrl(body.url);
    if (!urlCheck.ok) {
      res.status(urlCheck.code === 'DENIED_SECRET' ? 403 : 400).json({
        error: urlCheck.code,
        code: urlCheck.code,
        message: urlCheck.message,
      });
      return;
    }
    const spec =
      body.spec && typeof body.spec === 'object' && !Array.isArray(body.spec)
        ? (body.spec as Record<string, unknown>)
        : undefined;

    const result = await options.client.capture({ url: urlCheck.url, mode, spec });
    if (!result.ok) {
      res
        .status(result.status)
        .json({ error: result.code, code: result.code, message: result.message });
      return;
    }

    let queued:
      | { queued: boolean; eventId?: string; captureId?: string; message?: string }
      | undefined;
    if (body.queueToCloudbrain === true) {
      const captureId = randomUUID();
      const bodyText =
        result.text ?? (result.json !== undefined ? JSON.stringify(result.json, null, 2) : '');
      const filePath = writeCaptureFile(
        captureDir,
        captureId,
        {
          url: result.url,
          mode: result.mode,
          capturedAt: result.capturedAt,
          bytes: result.bytes,
          truncated: result.truncated,
        },
        bodyText,
      );
      const enqueued = options.enqueue?.({
        target: 'cybertronia',
        action: 'browser.capture',
        riskClass: 'low',
        payload: {
          captureId,
          url: result.url,
          mode: result.mode,
          capturedAt: result.capturedAt,
          bytes: result.bytes,
          truncated: result.truncated,
          excerpt: bodyText.slice(0, 4000),
          ...(filePath
            ? { l3Path: path.relative(options.repoRoot ?? process.cwd(), filePath) }
            : {}),
        },
      });
      queued = enqueued
        ? {
            queued: enqueued.accepted,
            ...(enqueued.event ? { eventId: enqueued.event.id } : {}),
            captureId,
            ...(enqueued.accepted ? {} : { message: enqueued.message ?? 'queue failed' }),
          }
        : { queued: false, captureId, message: 'CloudBrain outbox not configured.' };
    }

    res.status(200).json({ ...result, ...(queued ? { queued } : {}) });
  });

  router.post('/screenshot', ...operatorGuards, async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json({ error: 'INVALID_REQUEST', message: 'JSON object body required.' });
      return;
    }
    const urlCheck = validatePublicHttpUrl(body.url);
    if (!urlCheck.ok) {
      res.status(urlCheck.code === 'DENIED_SECRET' ? 403 : 400).json({
        error: urlCheck.code,
        code: urlCheck.code,
        message: urlCheck.message,
      });
      return;
    }
    const result = await options.client.screenshot({
      url: urlCheck.url,
      fullPage: body.fullPage === true,
    });
    if (!result.ok) {
      res
        .status(result.status)
        .json({ error: result.code, code: result.code, message: result.message });
      return;
    }
    res.status(200).json(result);
  });

  return router;
}

export const BROWSER_LIMITS = {
  timeoutMs: DEFAULT_TIMEOUT_MS,
  maxTextChars: MAX_TEXT_CHARS,
  maxImageBytes: MAX_IMAGE_BYTES,
  maxSpecBytes: MAX_SPEC_BYTES,
} as const;
