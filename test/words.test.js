const test = require('node:test');
const assert = require('node:assert');
const { importText, gradeCard, nextCards, settlePause, emptyData } = require('../lib/words');

test('import inserts, then updates by German word', () => {
  const data = emptyData();
  assert.deepStrictEqual(importText(data, 'üben, to practise, Ich übe.\nwechseln, to change'), { inserted: 2, updated: 0, skipped: 0, found: 2 });
  const r = importText(data, 'üben, to train, Neu.\nxx');
  assert.deepStrictEqual([r.inserted, r.updated, r.skipped], [0, 1, 1]);
  assert.strictEqual(data.cards[0].en, 'to train');
  assert.strictEqual(data.cards[0].example, 'Neu.');
  assert.strictEqual(data.cards.length, 2);
});

test('grading works once; a stale button for a not-due card is rejected', () => {
  const data = emptyData();
  importText(data, 'üben, to practise');
  const now = Date.now();
  assert.ok(gradeCard(data, 1, 'good', now));
  assert.strictEqual(gradeCard(data, 1, 'good', now), null);
  assert.strictEqual(gradeCard(data, 99, 'good', now), null);
  assert.strictEqual(gradeCard(data, 1, 'bogus', now + 10 ** 12), null);
});

test('session is capped at 10 cards', () => {
  const data = emptyData();
  importText(data, Array.from({ length: 15 }, (_, i) => `w${i}, t${i}`).join('\n'));
  assert.strictEqual(nextCards(data).length, 10);
});

test('settlePause shifts only not-yet-due cards by the time paused', () => {
  const DAY = 86400000;
  const data = emptyData();
  data.cards = [{ id: 1, due: 500 }, { id: 2, due: 5 * DAY }];
  data.pausedAt = 1000;
  data.pausedUntil = 1000 + 7 * DAY;

  settlePause(data, 1000 + 2 * DAY); // still paused: untouched
  assert.deepStrictEqual(data.cards.map((c) => c.due), [500, 5 * DAY]);

  settlePause(data, 1000 + 3 * DAY, true); // resumed after 3 days
  assert.deepStrictEqual(data.cards.map((c) => c.due), [500, 8 * DAY]);
  assert.strictEqual(data.pausedAt, 0);

  settlePause(data, 1000 + 9 * DAY, true); // no second shift
  assert.strictEqual(data.cards[1].due, 8 * DAY);
});
