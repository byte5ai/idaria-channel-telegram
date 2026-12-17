/**
 * byte5ai/idaria#3269: an underscore inside a word stays text, as in
 * CommonMark. `_x_` and `__x__` at word boundaries stay italic and bold.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import { markdownToTelegramHtml } from '@idaria/channel-telegram';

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
