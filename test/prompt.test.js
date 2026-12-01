const test = require('node:test');
const assert = require('node:assert');
const { buildPrompt, pickDirection } = require('../lib/prompt');

test('EN->DE is picked twice as often as DE->EN', () => {
  const n = 3000;
  let en = 0;
  for (let i = 0; i < n; i++) if (pickDirection(() => i / n) === 'en') en++;
  assert.strictEqual(en, 2000);
});

const card = { de: 'erledigen', en: 'to complete', example: 'Ich erledige es.' };

test('DE->EN: translation hidden, example visible', () => {
  assert.strictEqual(buildPrompt(card, 'de'), 'erledigen → ||_to complete_||\nIch erledige es\\.');
});

test('EN->DE: German word and example hidden', () => {
  assert.strictEqual(buildPrompt(card, 'en'), '_to complete_ → ||erledigen||\n||Ich erledige es\\.||');
});

test('no example, special characters escaped', () => {
  assert.strictEqual(buildPrompt({ de: 'a.b', en: 'x', example: '' }, 'de'), 'a\\.b → ||_x_||');
});
