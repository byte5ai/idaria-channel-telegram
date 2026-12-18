/**
 * byte5ai/idaria#3269: an underscore inside a word stays text, as in
 * CommonMark. `_x_` and `__x__` at word boundaries stay italic and bold.
 * byte5ai/idaria#3271: an escaped `|` stays in its table cell, and a table
 * cut into several messages shows as cards in every message.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import { TELEGRAM_MESSAGE_LIMIT, markdownToTelegramHtml, splitForTelegram } from '@idaria/channel-telegram';

describe('#3269 — underscores inside words', () => {
  const unchanged = [
    'err_fe250190ab22 and err_b9059a08eaf7',
    'snake_case_name',
    'MAX__A and B__MIN',
    'see https://example.com/foo_bar_baz',
  ];
  for (const input of unchanged) {
    it(`keeps ${JSON.stringify(input)} as text`, () => {
      assert.equal(markdownToTelegramHtml(input), input);
    });
  }

  it('keeps the underscores of a link target', () => {
    assert.equal(markdownToTelegramHtml('[docs](https://example.com/a_b_c)'), '<a href="https://example.com/a_b_c">docs</a>');
  });

  it('still formats emphasis at word boundaries', () => {
    assert.equal(markdownToTelegramHtml('_word_ and __bold__'), '<i>word</i> and <b>bold</b>');
    assert.equal(markdownToTelegramHtml('(_x_), _Ä_ und __Ö__.'), '(<i>x</i>), <i>Ä</i> und <b>Ö</b>.');
    assert.equal(markdownToTelegramHtml('**b** and *i*'), '<b>b</b> and <i>i</i>');
  });

  it('formats ___both___ as bold and italic', () => {
    assert.equal(markdownToTelegramHtml('___both___'), '<i><b>both</b></i>');
  });
});

describe('#3271 — result tables', () => {
  const head = '| # | title | url | source | snippet |\n|---|---|---|---|---|';

  it('an escaped | stays part of the cell and shifts no field', () => {
    const md = `${head}\n| 1 | Leonardo Boutique Hotel Linz \\| REWE | https://www.rewe-reisen.de/x | rewe-reisen.de | ab 46€ |`;
    assert.equal(
      markdownToTelegramHtml(md),
      '<b>1. Leonardo Boutique Hotel Linz | REWE</b>\n  <i>url:</i> https://www.rewe-reisen.de/x\n  <i>source:</i> rewe-reisen.de\n  <i>snippet:</i> ab 46€',
    );
  });

  it('a long table cut into several messages shows every row as a card, once', () => {
    const rows = Array.from(
      { length: 30 },
      (_, i) => `| ${String(i + 1)} | Title ${String(i + 1)} ${'x'.repeat(120)} | https://example.com/${String(i + 1)} | example.com | ${'snippet '.repeat(15).trim()} |`,
    );
    const md = `Results:\n\n${head}\n${rows.join('\n')}\n\nEnd.`;
    const parts = splitForTelegram(md, markdownToTelegramHtml);
    assert.ok(parts.length > 1, 'more than one message');
    for (const part of parts) {
      assert.ok(part.length <= TELEGRAM_MESSAGE_LIMIT);
      assert.doesNotMatch(part, /^\|/m, 'no raw table row');
    }
    const numbers = parts.join('\n').match(/<b>\d+\. Title/g)?.map((h) => Number(/\d+/.exec(h)![0]));
    assert.deepEqual(numbers, rows.map((_, i) => i + 1));
    assert.match(parts.at(-1)!, /End\.$/);
  });

  it('the head is not repeated for text after the table', () => {
    const md = `${head}\n| 1 | a | b | c | d |\n\n${'Lorem ipsum dolor. '.repeat(400).trim()}`;
    const parts = splitForTelegram(md, markdownToTelegramHtml);
    assert.ok(parts.length > 1);
    assert.equal(parts.filter((p) => /<i>url:<\/i>/.test(p)).length, 1);
  });
});
