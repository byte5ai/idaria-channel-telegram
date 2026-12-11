/**
 * idaria ADR 0449 — the admin routes run only from inside the administrator check.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import type { AddressInfo } from 'node:net';

import express, { type RequestHandler } from 'express';

import { createTelegramAdminRouter, type TelegramAdminRouterDeps } from '@idaria/channel-telegram';

const COOKIE = 'idaria_session=valid';

function storeWithCalls() {
  const calls: string[] = [];
  const pairingStore = {
    listDmBindings: async () => (calls.push('listDm'), []),
    listGroupActivations: async () => (calls.push('listGroups'), []),
    getDmBinding: async () => (calls.push('getDm'), undefined),
    deleteDmBinding: async () => void calls.push('deleteDm'),
    deleteGroupActivation: async () => void calls.push('deleteGroup'),
  } as unknown as TelegramAdminRouterDeps['pairingStore'];
  return { calls, pairingStore };
}

async function withAdmin(
  before: RequestHandler,
  run: (base: string, calls: string[]) => Promise<void>,
): Promise<void> {
  const { calls, pairingStore } = storeWithCalls();
  const app = express();
  app.use(before);
  app.use(
    '/admin',
    createTelegramAdminRouter({
      pairingStore,
      pairingTokens: { ttl: 1000, listMetadata: () => (calls.push('listPairings'), []) } as unknown as TelegramAdminRouterDeps['pairingTokens'],
      identity: { username: 'example_bot', id: 1 },
      operatorOf: async (cookie) => (cookie === COOKIE ? { email: 'op@example.com' } : null),
      webhookMode: 'webhook',
      dmPolicy: 'pairing',
    }),
  );
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((r) => server.once('listening', () => r()));
  try {
    await run(`http://127.0.0.1:${String((server.address() as AddressInfo).port)}/admin`, calls);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
}

const REQUESTS = [
  ['GET', '/info'],
  ['GET', '/pairings'],
  ['GET', '/bindings/dm'],
  ['GET', '/bindings/groups'],
  ['DELETE', '/bindings/dm/5'],
  ['DELETE', '/bindings/groups/5'],
] as const;

describe('Telegram admin routes run only from inside the administrator check', () => {
  it('the check is the only step of the router', () => {
    const router = createTelegramAdminRouter({
      operatorOf: async () => null,
    } as unknown as TelegramAdminRouterDeps);
    assert.equal(router.stack.length, 1);
  });

  it('without an administrator session nothing is served', async () => {
    await withAdmin((_req, _res, next) => next(), async (base, calls) => {
      for (const [method, path] of REQUESTS) {
        assert.equal((await fetch(`${base}${path}`, { method })).status, 401, `${method} ${path}`);
      }
      assert.deepEqual(calls, []);
    });
  });

  it('a session that cannot be read counts as none', async () => {
    const unreadable: RequestHandler = (req, _res, next) => {
      Object.defineProperty(req.headers, 'cookie', {
        get() {
          throw new Error('unreadable');
        },
      });
      next();
    };
    await withAdmin(unreadable, async (base, calls) => {
      for (const [method, path] of REQUESTS) {
        assert.equal((await fetch(`${base}${path}`, { method })).status, 401, `${method} ${path}`);
      }
      assert.deepEqual(calls, []);
    });
  });

  it('a signed-in administrator is served', async () => {
    await withAdmin((_req, _res, next) => next(), async (base, calls) => {
      const res = await fetch(`${base}/bindings/dm`, { headers: { cookie: COOKIE } });
      assert.equal(res.status, 200);
      const del = await fetch(`${base}/bindings/groups/5`, { method: 'DELETE', headers: { cookie: COOKIE } });
      assert.equal(del.status, 204);
      assert.deepEqual(calls, ['listDm', 'deleteGroup']);
    });
  });
});
