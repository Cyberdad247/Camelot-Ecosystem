// SPDX-License-Identifier: MIT
// Browser preview client for the Cybertronia interface node.
// All calls go through the Bifrost adapter; the shell never calls Blood Browser
// directly. Operator tokens stay in memory and are only sent as a header.

import {
  INTERFACE_ENDPOINTS,
  type InterfaceBloodCatalog,
  type InterfaceBrowserMode,
  type InterfaceBrowserStatus,
} from './interfaceContract';

export interface BrowserQueuedInfo {
  queued: boolean;
  eventId?: string;
  captureId?: string;
  message?: string;
}

export interface BrowserCaptureSuccess {
  ok: true;
  mode: Exclude<InterfaceBrowserMode, 'screenshot'>;
  url: string;
  capturedAt: string;
  durationMs: number;
  bytes: number;
  truncated: boolean;
  text?: string;
  json?: unknown;
  queued?: BrowserQueuedInfo;
  secretsSerialized: false;
}

export interface BrowserScreenshotSuccess {
  ok: true;
  url: string;
  capturedAt: string;
  durationMs: number;
  bytes: number;
  mimeType: string;
  imageBase64: string;
  secretsSerialized: false;
}

export interface BrowserRequestError {
  ok: false;
  status?: number;
  code?: string;
  message: string;
}

export interface BrowserCaptureInput {
  url: string;
  mode: Exclude<InterfaceBrowserMode, 'screenshot'>;
  spec?: Record<string, unknown>;
  queueToCloudbrain?: boolean;
  operatorToken?: string;
}

export interface BrowserScreenshotInput {
  url: string;
  fullPage?: boolean;
  operatorToken?: string;
}

async function parseError(res: Response): Promise<BrowserRequestError> {
  let code: string | undefined;
  let message = `HTTP ${res.status}`;
  try {
    const body = (await res.json()) as { code?: string; error?: string; message?: string };
    code = body.code ?? body.error;
    if (body.message) message = body.message;
  } catch {
    // Keep the generic HTTP message.
  }
  return { ok: false, status: res.status, ...(code ? { code } : {}), message };
}

export async function fetchBloodCatalog(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 2500,
): Promise<InterfaceBloodCatalog | null> {
  try {
    const res = await fetchImpl(`${baseUrl}${INTERFACE_ENDPOINTS.bloodCatalog}`, {
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<InterfaceBloodCatalog>;
    if (data.schemaVersion !== 'blood-awesome/1' || !Array.isArray(data.picks)) return null;
    return data as InterfaceBloodCatalog;
  } catch {
    return null;
  }
}

export async function fetchBrowserStatus(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 2500,
): Promise<InterfaceBrowserStatus | null> {
  try {
    const res = await fetchImpl(`${baseUrl}${INTERFACE_ENDPOINTS.browserStatus}`, {
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return (await res.json()) as InterfaceBrowserStatus;
  } catch {
    return null;
  }
}

export async function captureBrowserPage(
  baseUrl: string,
  input: BrowserCaptureInput,
  fetchImpl: typeof fetch = fetch,
): Promise<BrowserCaptureSuccess | BrowserRequestError> {
  const body: Record<string, unknown> = {
    url: input.url,
    mode: input.mode,
  };
  if (input.spec !== undefined) body.spec = input.spec;
  if (input.queueToCloudbrain === true) body.queueToCloudbrain = true;
  try {
    const res = await fetchImpl(`${baseUrl}${INTERFACE_ENDPOINTS.browserCapture}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(input.operatorToken ? { 'x-operator-token': input.operatorToken } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(25_000),
    });
    if (!res.ok) return parseError(res);
    return (await res.json()) as BrowserCaptureSuccess;
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'capture request failed' };
  }
}

export async function screenshotBrowserPage(
  baseUrl: string,
  input: BrowserScreenshotInput,
  fetchImpl: typeof fetch = fetch,
): Promise<BrowserScreenshotSuccess | BrowserRequestError> {
  try {
    const res = await fetchImpl(`${baseUrl}${INTERFACE_ENDPOINTS.browserScreenshot}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(input.operatorToken ? { 'x-operator-token': input.operatorToken } : {}),
      },
      body: JSON.stringify({ url: input.url, fullPage: input.fullPage === true }),
      signal: AbortSignal.timeout(25_000),
    });
    if (!res.ok) return parseError(res);
    return (await res.json()) as BrowserScreenshotSuccess;
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'screenshot request failed' };
  }
}
