// SPDX-License-Identifier: MIT

import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allowConsole, parseOrigins } from './console-origin';

const CONSOLE = 'https://console.example.com';
let server: Server;
let url: string;

beforeAll(async () => {
  const app = express();
  app.use(allowConsole(parseOrigins(`${CONSOLE}, http://localhost:3000`)));
  app.get('/', (_req, res) => {
    res.status(401).end();
  });
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const allowed = (res: Response) => res.headers.get('access-control-allow-origin');

describe('console origin', () => {
  it('lets the configured console call, without letting it past sign-in', async () => {
    const preflight = await fetch(url, { method: 'OPTIONS', headers: { origin: CONSOLE } });
    expect(preflight.status).toBe(204);
    expect(allowed(preflight)).toBe(CONSOLE);
    expect(preflight.headers.get('access-control-allow-headers')).toContain('x-operator-token');
    const call = await fetch(url, { headers: { origin: CONSOLE } });
    expect(call.status).toBe(401);
    expect(allowed(call)).toBe(CONSOLE);
  });

  it.each([
    'https://evil.example',
    `${CONSOLE}.evil.example`,
    'null',
    'http://console.example.com',
  ])('does not allow %s', async (origin) => {
    expect(allowed(await fetch(url, { headers: { origin } }))).toBeNull();
  });

  it('allows nobody by default, and refuses loose settings', () => {
    expect(parseOrigins(undefined).size).toBe(0);
    for (const setting of ['*', 'https://*', 'example.com', `${CONSOLE}/console`, 'null']) {
      expect(() => parseOrigins(setting), setting).toThrow();
    }
  });
});
