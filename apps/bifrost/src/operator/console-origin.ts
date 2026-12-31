// SPDX-License-Identifier: MIT

import type { RequestHandler } from 'express';

/** Reads a comma-separated list of exact origins, such as
 * `https://console.example.com`. Wildcards and paths are refused. */
export function parseOrigins(setting: string | undefined): Set<string> {
  const origins = (setting ?? '').split(',').map((origin) => origin.trim());
  return new Set(
    origins.filter(Boolean).map((origin) => {
      if (!/^https?:\/\/[^*]+$/.test(origin) || new URL(origin).origin !== origin) {
        throw new Error(`OPERATOR_CONSOLE_ORIGIN: "${origin}" is not an exact origin`);
      }
      return origin;
    }),
  );
}

/** Lets the console page, served from another address, call the operator API.
 * Every request still needs the operator token: this only tells browsers which
 * pages may read the answers. */
export function allowConsole(origins: ReadonlySet<string>): RequestHandler {
  return (req, res, next) => {
    const origin = req.header('origin');
    if (!origin || !origins.has(origin)) return next();
    res.setHeader('access-control-allow-origin', origin);
    res.setHeader('vary', 'Origin');
    if (req.method !== 'OPTIONS') return next();
    res.setHeader('access-control-allow-methods', 'GET, POST');
    res.setHeader('access-control-allow-headers', 'content-type, x-operator-token');
    res.status(204).end();
  };
}
