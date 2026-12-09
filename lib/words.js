const { parsePairs } = require('./parse');
const { newCard, applyGrade, selectSessionCards, GRADES } = require('./srs');

const SESSION_SIZE = 10;

const emptyData = () => ({ cards: [], nextId: 1, lastReminderSlot: null, pausedUntil: 0, pausedAt: 0 });

// Adds new cards / updates translation+example of existing ones (matched by German word).
function importText(data, text, now = Date.now()) {
  const { pairs, skipped } = parsePairs(text);
  let inserted = 0;
  let updated = 0;
  for (const { de, en, example } of pairs) {
    const existing = data.cards.find((c) => c.de === de);
    if (existing) {
      existing.en = en;
      existing.example = example;
      updated++;
    } else {
      data.cards.push(newCard(data.nextId++, de, en, example, now));
      inserted++;
    }
  }
  return { inserted, updated, skipped, found: pairs.length };
}

// Returns the graded card, or null for an unknown card / stale button (card not currently due).
function gradeCard(data, id, grade, dir = 'en', now = Date.now()) {
  if (!GRADES.includes(grade)) return null;
  const card = data.cards.find((c) => c.id === id);
  if (!card || card.due > now) return null;
  return applyGrade(card, grade, now, dir);
}

// Removes cards by id; returns how many were actually removed.
function removeCards(data, ids) {
  const before = data.cards.length;
  data.cards = data.cards.filter((c) => !ids.includes(c.id));
  return before - data.cards.length;
}

// Slides the due dates of cards that were not yet due when the pause began by the time actually paused,
// so a pause does not leave a pile of overdue cards. Runs once the pause has expired, or at once with `end`.
// Idempotent on unsaved data: pausedAt is cleared only together with the shift.
function settlePause(data, now = Date.now(), end = false) {
  if (!data.pausedAt) return data;
  if (end) data.pausedUntil = Math.min(data.pausedUntil, now);
  if (now < data.pausedUntil) return data;
  const elapsed = data.pausedUntil - data.pausedAt;
  for (const c of data.cards) if (c.due > data.pausedAt) c.due += elapsed;
  data.pausedAt = 0;
  data.pausedUntil = 0;
  return data;
}

const nextCards = (data, size = SESSION_SIZE, now = Date.now()) => selectSessionCards(data.cards, size, now);

module.exports = { importText, removeCards, settlePause, gradeCard, nextCards, emptyData };
