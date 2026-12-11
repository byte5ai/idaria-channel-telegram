/**
 * idaria ADR 0449 — the admin API is a session route of the kernel
 * (`ctx.routes`), not a channel router. Only the static UI stays one.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';

import express, { type RequestHandler, type Router } from 'express';

import { dropStoredAdminToken, mountTelegramAdmin, type TelegramAdminMountDeps } from '@idaria/channel-telegram';

const ADMIN = '/api/telegram/admin';
const COOKIE = 'idaria_session=valid';

/** The two registries of the kernel, as far as the mount uses them. */
function fakeKernel() {
  const app = express();
  const channelRouters = new Map<string, Router>();
  const sessionRoutes: { prefix: string; options: unknown }[] = [];
  const warnings: string[] = [];
  let disposed = false;
  const registerRouter = (_channelId: string, prefix: string, router: Router): void => {
    const isMounted = channelRouters.has(prefix);
    channelRouters.set(prefix, router);
    // Like the kernel: one mount per prefix, a second registration swaps the router.
    if (!isMounted) app.use(prefix, (req, res, next) => channelRouters.get(prefix)!(req, res, next));
  };
  const routes = {
    register: (prefix: string, router: unknown, options: unknown) => {
      sessionRoutes.push({ prefix, options });
      app.use(prefix, router as RequestHandler);
      return () => void (disposed = true);
    },
  } as unknown as TelegramAdminMountDeps['routes'];
  const core = {
    registerRouter,
    log: (level: string, message: string) => void (level === 'warn' && warnings.push(message)),
  } as unknown as TelegramAdminMountDeps['core'];
  return { app, core, routes, registerRouter, channelRouters, sessionRoutes, warnings, isDisposed: () => disposed };
}

type Kernel = ReturnType<typeof fakeKernel>;

function mount(kernel: Kernel, uiAssetsPath: string, over: Partial<TelegramAdminMountDeps> = {}): () => void {
  return mountTelegramAdmin({
    core: kernel.core,
    channelId: '@idaria/channel-telegram',
    routes: kernel.routes,
    operatorAuth: {
      hasValidSession: async (c) => c === COOKIE,
      sessionPrincipal: async (c) => (c === COOKIE ? { email: 'op@example.com' } : null),
    },
    uiAssetsPath,
    botIdentity: { id: 1, username: 'example_bot' },
    admin: {
      pairingStore: {} as TelegramAdminMountDeps['admin']['pairingStore'],
      pairingTokens: {} as TelegramAdminMountDeps['admin']['pairingTokens'],
      webhookMode: 'webhook',
      dmPolicy: 'pairing',
    },
    ...over,
  });
}

/** The channel router 0.12.0 and older registered at the prefix. */
function registerEarlierVersion(kernel: Kernel): void {
  const earlier = express.Router();
  earlier.use((_req, res) => void res.status(200).json({ from: 'earlier version' }));
  kernel.registerRouter('@idaria/channel-telegram', ADMIN, earlier);
}

async function withServer(run: (kernel: Kernel, ui: string, base: () => string) => Promise<void>): Promise<void> {
  const ui = mkdtempSync(join(tmpdir(), 'tg-admin-ui-'));
  writeFileSync(join(ui, 'index.html'), '<p>admin ui</p>');
  const kernel = fakeKernel();
  const server = kernel.app.listen(0, '127.0.0.1');
  await new Promise<void>((r) => server.once('listening', () => r()));
  try {
    await run(kernel, ui, () => `http://127.0.0.1:${String((server.address() as AddressInfo).port)}${ADMIN}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    rmSync(ui, { recursive: true, force: true });
  }
}

describe('mounting the Telegram admin surface', () => {
  it('registers the API as a session route and hands back its disposer', async () => {
    await withServer(async (kernel, ui, base) => {
      const dispose = mount(kernel, ui);
      assert.deepEqual(kernel.sessionRoutes, [{ prefix: ADMIN, options: { auth: 'session' } }]);
      assert.equal((await fetch(`${base()}/info`)).status, 401);
      assert.equal((await fetch(`${base()}/info`, { headers: { cookie: COOKIE } })).status, 200);
      assert.equal(await (await fetch(`${base()}/ui/index.html`)).text(), '<p>admin ui</p>');
      dispose();
      assert.equal(kernel.isDisposed(), true);
    });
  });

  it('replaces the channel router an earlier version left at the prefix', async () => {
    await withServer(async (kernel, ui, base) => {
      registerEarlierVersion(kernel);
      mount(kernel, ui);
      assert.equal((await fetch(`${base()}/info`)).status, 401);
      const info = (await (await fetch(`${base()}/info`, { headers: { cookie: COOKIE } })).json()) as { bot: unknown };
      assert.deepEqual(info.bot, { username: 'example_bot', id: 1 });
      assert.equal(await (await fetch(`${base()}/ui/index.html`)).text(), '<p>admin ui</p>');
    });
  });

  for (const [why, over] of [
    ['the kernel resolves no administrator sessions', { operatorAuth: undefined }],
    ['the bot has no username', { botIdentity: { id: 1 } }],
  ] as const) {
    it(`serves nothing when ${why}`, async () => {
      await withServer(async (kernel, ui, base) => {
        registerEarlierVersion(kernel);
        mount(kernel, ui, over)();
        assert.deepEqual(kernel.sessionRoutes, []);
        assert.equal(kernel.warnings.length, 1);
        assert.equal((await fetch(`${base()}/info`, { headers: { cookie: COOKIE } })).status, 404);
      });
    });
  }

  it('the plugin mounts it and disposes it on close', () => {
    const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'plugin.ts'), 'utf8');
    assert.match(source, /const disposeAdmin = mountTelegramAdmin\(/);
    assert.match(source, /close: async \(\) => \{[\s\S]*disposeAdmin\(\);/);
  });
});

describe('the stored admin token of earlier versions', () => {
  const key = 'telegram_admin_token';

  it('is deleted, other secrets stay', async () => {
    const store = new Map([[key, 'old'], ['telegram_bot_token', 'bot']]);
    const lines: string[] = [];
    await dropStoredAdminToken(
      { get: async (k) => store.get(k), delete: async (k) => void store.delete(k) },
      (_level, message) => void lines.push(message),
    );
    assert.deepEqual([...store.keys()], ['telegram_bot_token']);
    assert.equal(lines.length, 1);
  });

  it('a vault that fails does not fail the activation', async () => {
    const levels: string[] = [];
    await dropStoredAdminToken(
      {
        get: async () => 'old',
        delete: async () => {
          throw new Error('vault down');
        },
      },
      (level) => void levels.push(level),
    );
    assert.deepEqual(levels, ['warn']);
  });
});
