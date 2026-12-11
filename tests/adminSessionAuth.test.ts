/**
 * byte5ai/idaria#2355 — the admin API uses the administrator's idaria session, and
 * only that. Cross-site writes are refused.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import type { AddressInfo } from 'node:net';

import express, { type Request, type Response } from 'express';

import { operatorOnly } from '@idaria/channel-telegram';

const COOKIE = 'idaria_session=valid';

async function serve(operatorOf: Parameters<typeof operatorOnly>[0]) {
  const app = express();
  app.use(operatorOnly(operatorOf, (_req, res) => void res.json({ ok: true })));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((r) => server.once('listening', () => r()));
  const base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  return { base, close: () => new Promise<void>((r) => server.close(() => r())) };
}

/** Calls the check directly: `fetch` sets `sec-fetch-*` headers itself. */
async function answerTo(method: string, headers: Record<string, string>): Promise<number> {
  let answered = 0;
  const res = { status: (code: number) => ((answered = code), res), json: () => res };
  const check = operatorOnly(async () => ({ email: 'op@example.com' }), () => void (answered = 200));
  await check({ method, headers } as unknown as Request, res as unknown as Response, () => undefined);
  return answered;
}

describe('Telegram admin auth (idaria#2355)', () => {
  it('accepts the administrator session and ignores a bearer token', async () => {
    const { base, close } = await serve(async (c) => (c === COOKIE ? { email: 'op@example.com' } : null));
    try {
      assert.equal((await fetch(`${base}/x`, { headers: { cookie: COOKIE } })).status, 200);
      const bearerOnly = await fetch(`${base}/x`, { headers: { authorization: 'Bearer t' } });
      assert.equal(bearerOnly.status, 401);
      assert.deepEqual(await bearerOnly.json(), { error: 'no_session', auth: 'session' });
    } finally {
      await close();
    }
  });

  it('refuses a cross-site write even with a session', async () => {
    const { base, close } = await serve(async () => ({ email: 'op@example.com' }));
    try {
      const cross = await fetch(`${base}/x`, { method: 'POST', headers: { cookie: COOKIE, origin: 'https://evil.example' } });
      assert.equal(cross.status, 403);
      const same = await fetch(`${base}/x`, { method: 'POST', headers: { cookie: COOKIE, origin: base } });
      assert.equal(same.status, 200);
    } finally {
      await close();
    }
  });

  for (const [headers, status] of [
    [{ 'sec-fetch-site': 'same-origin' }, 200],
    [{ 'sec-fetch-site': 'none' }, 200],
    [{ 'sec-fetch-site': 'same-site' }, 403],
    [{ 'sec-fetch-site': 'cross-site' }, 403],
    [{ origin: 'not a url' }, 403],
    [{}, 200],
  ] as const) {
    it(`a write with ${JSON.stringify(headers)} answers ${String(status)}`, async () => {
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
        assert.equal(await answerTo(method, headers), status, method);
      }
    });
  }

  it('a lookup that fails counts as no session', async () => {
    const { base, close } = await serve(async () => {
      throw new Error('lookup down');
    });
    try {
      assert.equal((await fetch(`${base}/x`, { headers: { cookie: COOKIE } })).status, 401);
    } finally {
      await close();
    }
  });
});
