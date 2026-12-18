/**
 * What a person reads when a turn failed. The notice names the kind of
 * failure in fixed words and never repeats the error itself: provider and Bot
 * API errors carry hosts, ids and internal wording that belong in the log, not
 * in the chat. The full error is logged by the caller.
 *
 * A kernel with the non-stream failure contract (idaria ADR 0404) rejects
 * `chat()` with a branded `ChatTurnError` that names the stage and the turn's
 * reference. That notice names the stage and ends with the reference, the id
 * the kernel's log line and the web chat's support id show, so the person has
 * something to quote to the administrator. Nothing of the error's message is read.
 * Any other failure (an older kernel, a Bot API error) keeps the notice for
 * its kind.
 */

import { CHAT_TURN_ERROR_CODE, type ChatTurnErrorStage } from '@idaria/channel-sdk';

import type { SystemLocale } from './systemTexts.js';

/** The stages this plugin words; anything else reads as `internal`. */
const KNOWN_STAGES: readonly ChatTurnErrorStage[] = ['model', 'limit', 'internal'];

/** A branded turn failure, as far as the notice uses it. */
export interface TurnFailure {
  readonly stage: ChatTurnErrorStage;
  /** The turn's reference; absent only when the kernel had no turn id yet. */
  readonly correlationId?: string;
}

/** A plain reference: what a kernel turn id looks like, nothing else. */
const REFERENCE_SHAPE = /^[A-Za-z0-9._:-]{1,80}$/;

/**
 * The stage and reference when `err` carries the `ChatTurnError` brand, else
 * `undefined`. Detected by shape, never by `instanceof`: the kernel's copy of
 * the SDK is not necessarily this plugin's.
 */
export function turnFailureOf(err: unknown): TurnFailure | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const candidate = err as { code?: unknown; stage?: unknown; correlationId?: unknown };
  if (candidate.code !== CHAT_TURN_ERROR_CODE) return undefined;
  const stage =
    typeof candidate.stage === 'string' && (KNOWN_STAGES as readonly string[]).includes(candidate.stage)
    ? (candidate.stage as ChatTurnErrorStage)
    : 'internal';
  const reference =
    typeof candidate.correlationId === 'string' && REFERENCE_SHAPE.test(candidate.correlationId)
      ? candidate.correlationId
      : undefined;
  return { stage, ...(reference ? { correlationId: reference } : {}) };
}

export type TurnFailureKind = 'provider_unreachable' | 'delivery_failed' | 'generic';

/**
 * Raised by the Bot API client for a refused call or a call that did not
 * reach Telegram (`errorCode` undefined), so a failed delivery is told apart
 * from a failed model call without reading the message.
 */
export class TelegramApiError extends Error {
  constructor(
    readonly method: string,
    readonly errorCode: number | undefined,
    description: string,
  ) {
    super(`Telegram API ${method} failed: ${description} (code=${String(errorCode)})`);
    this.name = 'TelegramApiError';
  }
}

/** Network and provider signals: the model could not be reached or refused for load. */
const PROVIDER_UNREACHABLE =
  /ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|fetch failed|socket hang up|timed? ?out|overloaded|rate.?limit|\b(429|502|503|504|529)\b|service unavailable/i;

export function classifyTurnFailure(err: unknown): TurnFailureKind {
  if (err instanceof TelegramApiError) return 'delivery_failed';
  const message = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && PROVIDER_UNREACHABLE.test(code)) return 'provider_unreachable';
  if (PROVIDER_UNREACHABLE.test(message)) return 'provider_unreachable';
  return 'generic';
}

const TEXTS: Readonly<Record<SystemLocale, Readonly<Record<TurnFailureKind, string>>>> = {
  de: {
    provider_unreachable:
      'Entschuldigung, das Sprachmodell ist gerade nicht erreichbar. Versuch es bitte in ein paar Minuten nochmal.',
    delivery_failed:
      'Entschuldigung, die Antwort konnte nicht zugestellt werden. Versuch es bitte nochmal oder stell die Frage anders.',
    generic:
      'Entschuldigung, beim Verarbeiten deiner Anfrage ist ein Fehler aufgetreten. Versuch es gleich nochmal oder stell die Frage anders.',
  },
  en: {
    provider_unreachable:
      'Sorry, the language model cannot be reached right now. Please try again in a few minutes.',
    delivery_failed:
      'Sorry, the answer could not be delivered. Please try again or rephrase your question.',
    generic:
      'Sorry, something went wrong while handling your request. Please try again or rephrase your question.',
  },
};

const STAGE_TEXTS: Readonly<Record<SystemLocale, Readonly<Record<ChatTurnErrorStage, string>>>> = {
  de: {
    model:
      'Entschuldigung, der Aufruf des Sprachmodells ist fehlgeschlagen: es war nicht erreichbar oder hat die Anfrage abgelehnt. Es wurde keine Aktion dieser Anfrage abgeschlossen. Versuch es bitte in ein paar Minuten nochmal.',
    limit:
      'Entschuldigung, deine Anfrage hat eine Grenze erreicht (Dauer oder Anzahl der Schritte). Es wurde keine Aktion dieser Anfrage abgeschlossen. Stell die Frage bitte enger oder teil sie auf.',
    internal:
      'Entschuldigung, beim Verarbeiten deiner Anfrage ist ein Fehler aufgetreten. Es wurde keine Aktion dieser Anfrage abgeschlossen. Versuch es gleich nochmal oder stell die Frage anders.',
  },
  en: {
    model:
      'Sorry, the call to the language model failed: it was unavailable or refused the request. No action of this request was completed. Please try again in a few minutes.',
    limit:
      'Sorry, your request hit a limit (time or number of steps). No action of this request was completed. Please narrow the question or split it up.',
    internal:
      'Sorry, something went wrong while handling your request. No action of this request was completed. Please try again or rephrase your question.',
  },
};

const REFERENCE_LABEL: Readonly<Record<SystemLocale, string>> = { de: 'Referenz', en: 'Reference' };

/**
 * The notice for a branded turn failure: a fixed sentence for its stage and,
 * on its own line, the reference.
 */
export function turnFailedNoticeText(failure: TurnFailure, locale: SystemLocale): string {
  const text = STAGE_TEXTS[locale][failure.stage];
  return failure.correlationId ? `${text}\n${REFERENCE_LABEL[locale]}: ${failure.correlationId}` : text;
}

/** The fixed notice for a failed turn; never contains the error itself. */
export function failureNoticeText(kind: TurnFailureKind, locale: SystemLocale): string {
  return TEXTS[locale][kind];
}

/**
 * The notice for whatever a turn threw: the stage and reference of a branded
 * failure, else the notice for its kind.
 */
export function turnFailureNoticeText(err: unknown, locale: SystemLocale): string {
  const failure = turnFailureOf(err);
  return failure ? turnFailedNoticeText(failure, locale) : failureNoticeText(classifyTurnFailure(err), locale);
}
