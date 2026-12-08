/**
 * idaria ADR 0406: what the Bot API says never travels upward; a code and a
 * fixed sentence do, and the original is logged under the same code.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import { InMemorySpeakerHistoryStore } from '@idaria/channel-sdk';
import {
  PairingStore,
  TelegramApiError,
  TelegramEmitter,
  createTelegramConversationSend,
  createTelegramReadinessProvider,
  createTelegramTargetedSend,
  type TelegramReadinessBot,
} from '@idaria/channel-telegram';

import { describeErrorForLog, PLATFORM_ERROR_TEXT, platformErrorText, type PlatformErrorCode } from '../src/platformErrorText.js';
import { BOT_ID, memoryStore, recordingApi } from './fakes.js';

const BOT_KEY = `tg:${String(BOT_ID)}`;
const GROUP = -100777;
const TOKEN = '123456789:AAExxxxxxxxxxxxxxxxxxxxxxxxxxxxxx';
const MARKER = `MARKER https://api.telegram.org/bot${TOKEN}/sendMessage`;

const clean = (value: unknown): void => {
  const text = JSON.stringify(value);
  assert.ok(!text.includes('MARKER') && !text.includes(TOKEN), text);
};

async function activatedStore(): Promise<PairingStore> {
  const store = new PairingStore(memoryStore(new Map()));
  await store.putGroupActivation({
    chatId: GROUP, chatTitle: 'Team', chatType: 'supergroup', activatedBy: 'h', activatedVia: 'auto', activatedAt: '2026-11-20T00:00:00Z',
  });
  return store;
}

/** Collects what the code under test logs, instead of printing it. */
async function logged<T>(run: () => Promise<T>): Promise<{ result: T; lines: string[] }> {
  const lines: string[] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]): void => void lines.push(args.join(' '));
  try {
    return { result: await run(), lines };
  } finally {
    console.warn = original;
  }
}

describe('failure text (ADR 0406)', () => {
  it('every sentence is fixed text without a URL', () => {
    for (const code of Object.keys(PLATFORM_ERROR_TEXT) as PlatformErrorCode[]) {
      assert.match(code, /^[a-z][a-z0-9_]*$/);
      assert.doesNotMatch(platformErrorText(code, 403), /:\/\//);
    }
  });

  it('the log line keeps the original but never the bot token', () => {
    const line = describeErrorForLog(new TelegramApiError('sendMessage', 403, MARKER));
    assert.match(line, /name=TelegramApiError platformCode=403 message=.*MARKER/);
    assert.ok(!line.includes(TOKEN), line);
  });

  for (const [name, status, description] of [
    ['an unknown refusal', 500, MARKER],
    ['a 403', 403, `Forbidden: ${MARKER}`],
    ['a bot that was never started', 403, `Forbidden: bot can't initiate conversation ${MARKER}`],
    ['an unknown chat', 400, `Bad Request: chat not found ${MARKER}`],
  ] as const) {
    it(`sends and reactions after ${name} carry no Bot API text`, async () => {
      const api = recordingApi();
      const fail = async (): Promise<never> => {
        throw new TelegramApiError('sendMessage', status, description);
      };
      (api.client as unknown as { sendMessage: () => Promise<never> }).sendMessage = fail;
      (api.client as unknown as { setMessageReaction: () => Promise<never> }).setMessageReaction = fail;
      const deps = {
        emitter: new TelegramEmitter({ api: api.client, speakerHistory: new InMemorySpeakerHistoryStore() }),
        api: api.client,
        pairingStore: await activatedStore(),
        dmPolicy: 'open' as const,
        botKey: BOT_KEY,
      };
      const conversation = createTelegramConversationSend(() => deps);
      const { result, lines } = await logged(async () => [
        await conversation.sendToConversation(String(GROUP), { text: 'x' }),
        await createTelegramTargetedSend(() => deps).sendToUser({ principalId: 'user:telegram-chat:9' }, { text: 'x' }),
        await conversation.react!(String(GROUP), '5', 'acknowledge', { asChannelKey: BOT_KEY }),
      ]);
      for (const out of result) {
        assert.equal(out.outcome, 'unreachable');
        assert.match(out.outcome === 'unreachable' ? out.message : '', new RegExp(`HTTP ${String(status)}, code [a-z_]+\\)$`));
        clean(out);
      }
      const originals = lines.filter((l) => l.includes('MARKER'));
      assert.equal(originals.length, 3);
      // The log line is found by the code the caller got.
      result.forEach((out, i) => {
        const code = /code ([a-z_]+)\)$/.exec(out.outcome === 'unreachable' ? out.message : '')?.[1];
        assert.ok(originals[i]?.startsWith(`[telegram] ${String(code)} `), originals[i]);
      });
    });
  }

  it('only a real HTTP status of an error_code reaches the sentence', async () => {
    const api = recordingApi();
    (api.client as unknown as { setMessageReaction: () => Promise<never> }).setMessageReaction = async () => {
      throw new TelegramApiError('setMessageReaction', 'MARKER' as unknown as number, 'x');
    };
    const deps = {
      emitter: new TelegramEmitter({ api: api.client, speakerHistory: new InMemorySpeakerHistoryStore() }),
      api: api.client,
      pairingStore: await activatedStore(),
      dmPolicy: 'open' as const,
      botKey: BOT_KEY,
    };
    const { result } = await logged(() =>
      createTelegramConversationSend(() => deps).react!(String(GROUP), '5', 'acknowledge', { asChannelKey: BOT_KEY }),
    );
    assert.equal(result.outcome === 'unreachable' && result.message, platformErrorText('reaction_failed'));
  });

  it('a readiness check that fails at any step reports no Bot API text', async () => {
    const fail = async (): Promise<never> => {
      throw new TelegramApiError('getChatMember', 429, MARKER);
    };
    const notMember = async (): Promise<never> => {
      throw new TelegramApiError('getChatMember', 403, `Forbidden: bot was kicked ${MARKER}`);
    };
    const member = async () => ({ user: { id: BOT_ID, is_bot: true, first_name: 'b' }, status: 'member' });
    const apis = [
      { getChatMember: fail, getMe: fail },
      { getChatMember: notMember, getMe: fail },
      { getChatMember: member, getMe: fail },
    ];
    const pairingStore = await activatedStore();
    const bots: TelegramReadinessBot[] = [
      ...apis.map((api) => ({ botId: BOT_ID, username: 'idaria_bot', pairingStore, api: api as unknown as TelegramReadinessBot['api'] })),
      { botId: BOT_ID, username: 'idaria_bot', pairingStore: { getGroupActivation: fail }, api: apis[0] as unknown as TelegramReadinessBot['api'] },
    ];
    const { result, lines } = await logged(async () => {
      const reports = [];
      for (const bot of bots) {
        reports.push(await createTelegramReadinessProvider(() => bot).check(String(GROUP), { asChannelKey: BOT_KEY }));
      }
      return reports;
    });
    assert.deepEqual(result.map((r) => r.missing[0]?.code), ['graph_error', 'app_not_installed', 'graph_error', 'graph_error']);
    for (const report of result) {
      assert.match(report.missing[0]?.message ?? '', /code [a-z_]+\)$/);
      clean(report);
    }
    assert.equal(lines.filter((l) => l.includes('MARKER')).length, bots.length);
  });
});
