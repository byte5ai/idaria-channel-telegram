/**
 * Mounts the admin surface under `/api/telegram/admin`: the API
 * through `ctx.routes` with `auth: 'session'`, so the kernel's rule for
 * signed-in routes applies (idaria ADR 0449), and the static UI under `/ui`.
 */
import express, { Router } from 'express';
import type { PluginContext } from '@idaria/plugin-api';
import type { CoreApi } from '@idaria/channel-sdk';

import { createTelegramAdminRouter, type TelegramAdminRouterDeps } from './adminRouter.js';
import { WEBHOOK_PATH_PREFIX } from './botRuntime.js';

const ADMIN_PATH = `${WEBHOOK_PATH_PREFIX}/admin`;

export interface TelegramAdminMountDeps {
  core: Pick<CoreApi, 'registerRouter' | 'log'>;
  channelId: string;
  routes: PluginContext['routes'];
  operatorAuth: PluginContext['operatorAuth'];
  /** Folder of the built UI (`dist/ui`). */
  uiAssetsPath: string;
  botIdentity: { id: number; username?: string };
  admin: Omit<TelegramAdminRouterDeps, 'identity' | 'operatorOf'>;
}

/** Returns the disposer of the API route. */
export function mountTelegramAdmin(deps: TelegramAdminMountDeps): () => void {
  const { core, channelId, operatorAuth } = deps;
  // Up to 0.12.0 the API was a channel router at this prefix. The kernel keeps
  // such a mount until it restarts, so an update without a restart replaces
  // its router with an empty one, which passes every request on.
  core.registerRouter(channelId, ADMIN_PATH, Router());

  const username = deps.botIdentity.username;
  if (!username) {
    core.log(
      'warn',
      'bot has no username (BotFather setup incomplete?) — admin router NOT mounted because pairing deeplinks would be malformed.',
    );
    return () => undefined;
  }
  const sessionPrincipal = operatorAuth?.sessionPrincipal?.bind(operatorAuth);
  if (!sessionPrincipal) {
    core.log('warn', 'kernel resolves no administrator sessions (ctx.operatorAuth) — admin router NOT mounted.');
    return () => undefined;
  }

  core.registerRouter(channelId, `${ADMIN_PATH}/ui`, createUiRouter(deps.uiAssetsPath));
  const dispose = deps.routes.register(
    ADMIN_PATH,
    createTelegramAdminRouter({
      ...deps.admin,
      identity: { username, id: deps.botIdentity.id },
      operatorOf: sessionPrincipal,
    }),
    { auth: 'session' },
  );
  core.log(
    'info',
    `Telegram admin mounted at ${ADMIN_PATH} (auth: administrator session, UI: ${ADMIN_PATH}/ui/, mode=${deps.admin.webhookMode}, qr=${deps.admin.krokiBaseUrl ? 'on' : 'off'})`,
  );
  return dispose;
}

const STORED_ADMIN_TOKEN_KEY = 'telegram_admin_token';

/**
 * Versions up to 0.12.0 could keep a token for the admin UI in the vault.
 * Nothing reads it any more, and without its setup field an administrator cannot
 * delete it.
 */
export async function dropStoredAdminToken(
  secrets: Pick<PluginContext['secrets'], 'get' | 'delete'>,
  log: CoreApi['log'],
): Promise<void> {
  if (!secrets.delete) return;
  try {
    if ((await secrets.get(STORED_ADMIN_TOKEN_KEY)) === undefined) return;
    await secrets.delete(STORED_ADMIN_TOKEN_KEY);
    log('info', `unused ${STORED_ADMIN_TOKEN_KEY} deleted from the plugin vault`);
  } catch (err) {
    log('warn', `unused ${STORED_ADMIN_TOKEN_KEY} could not be deleted: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function createUiRouter(assetsPath: string): Router {
  const router = Router();
  router.use(
    express.static(assetsPath, {
      fallthrough: true,
      index: 'index.html',
      // S+7.7 fix: no directory redirect (301 to trailing slash). The browser
      // would see an absolute /api/... Location, leave the iframe's /bot-api
      // proxy prefix and get a Next 404 page. The manifest's admin_ui_path
      // points at index.html directly.
      redirect: false,
      // Long-term cache for static assets — cache-bust by file-name changes
      // if the UI ever splits into chunks.
      maxAge: '1h',
    }),
  );
  return router;
}
