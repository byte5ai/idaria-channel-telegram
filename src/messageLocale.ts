/**
 * The language a person wrote a Telegram message in, for the texts the
 * channel itself says in a turn: the failure notice, the pace
 * acknowledgement and the notice for an answer without a speaker.
 *
 * Telegram's `language_code` is the language of the person's client, not of
 * what they wrote: a German message from an English client got an English
 * failure notice while the agent would have answered in German. The kernel
 * writes its own notices in the language of the message (idaria TRN-29,
 * ADR 0332), so the channel follows the message too and uses the client
 * language only when the message shows no language (a name, a number, a link).
 *
 * The rule mirrors the kernel's `detectAnswerLocale` (idaria ADR 0331):
 * frequent function words of each language, counted outside code, links,
 * markup, @-mentions and bot commands; deterministic, no model call. It lives
 * here because a plugin takes runtime values only from the channel SDK, which
 * does not export it (the Teams plugin keeps the same copy).
 */

import { systemLocaleOf, type SystemLocale } from './systemTexts.js';

/** Fewer function words than this is a name, a number or a table, not prose. */
const MIN_FUNCTION_WORDS = 3;
/** Enough when the text shows no word of the other language. */
const MIN_SOLE_LANGUAGE_WORDS = 2;
/** One language must clearly lead; a mixed text keeps the client language. */
const DOMINANCE_RATIO = 2;

// Words that are frequent in one language and do not occur as words in the
// other (no "in", "an", "was", "will", "so", "also", "man", "am").
const GERMAN_FUNCTION_WORDS: ReadonlySet<string> = new Set([
  'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einen', 'einem', 'einer',
  'und', 'oder', 'aber', 'nicht', 'ist', 'sind', 'wird', 'werden', 'wurde', 'wurden',
  'ich', 'du', 'sie', 'wir', 'ihr', 'ihnen', 'dich', 'mich', 'mir', 'dir', 'uns',
  'mit', 'für', 'auf', 'von', 'zu', 'zum', 'zur', 'im', 'auch', 'noch', 'nur',
  'wie', 'wenn', 'dass', 'kann', 'können', 'gibt', 'hier', 'bitte', 'diese', 'dieser',
  'dieses', 'sich', 'bei', 'nach', 'aus', 'über', 'keine', 'kein', 'habe', 'haben',
]);

const ENGLISH_FUNCTION_WORDS: ReadonlySet<string> = new Set([
  'the', 'a', 'and', 'or', 'but', 'not', 'is', 'are', 'were', 'be', 'been',
  'i', 'you', 'we', 'they', 'he', 'she', 'it', 'your', 'our', 'their', 'my',
  'with', 'for', 'on', 'of', 'to', 'at', 'from', 'by', 'this', 'that', 'these', 'those',
  'there', 'here', 'what', 'which', 'when', 'if', 'can', 'could', 'would', 'should',
  'have', 'has', 'had', 'do', 'does', 'did', 'please', 'about', 'any', 'no', 'yes',
]);

/** `de` or `en` when the message clearly shows one of them, else `undefined`. */
export function messageLocale(text: string | undefined): SystemLocale | undefined {
  if (!text) return undefined;
  const prose = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/<[^>\n]+>/g, ' ')
    // A mentioned bot or person and a bot command say nothing about the language.
    .replace(/(^|\s)[@/][A-Za-z0-9_]+(@[A-Za-z0-9_]+)?/g, ' ')
    .toLowerCase();
  const words = prose.match(/[a-zäöüß]+/g) ?? [];
  let de = 0;
  let en = 0;
  // A lone "a" or "I" is as often a label ("Raum A") as an English word.
  let enWords = 0;
  for (const word of words) {
    if (GERMAN_FUNCTION_WORDS.has(word)) de += 1;
    else if (ENGLISH_FUNCTION_WORDS.has(word)) {
      en += 1;
      if (word.length > 1) enWords += 1;
    }
  }
  if (de === 0 && enWords >= MIN_SOLE_LANGUAGE_WORDS) return 'en';
  if (en === 0 && de >= MIN_SOLE_LANGUAGE_WORDS) return 'de';
  if (de + en < MIN_FUNCTION_WORDS) return undefined;
  if (en >= de * DOMINANCE_RATIO) return 'en';
  if (de >= en * DOMINANCE_RATIO) return 'de';
  return undefined;
}

/**
 * The language of the channel's texts in a turn: the language of the message,
 * else the client's (English for an English client, otherwise German).
 */
export function turnNoticeLocale(text: string | undefined, languageCode: string | undefined): SystemLocale {
  return messageLocale(text) ?? systemLocaleOf(languageCode);
}
