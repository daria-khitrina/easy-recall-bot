const { Telegraf, Markup } = require('telegraf');
const { buildPrompt, pickDirection } = require('./prompt');
const { importText, removeCards, settlePause, gradeCard, nextCards } = require('./words');

const REVIEW_BUTTON = 'Review 10 cards';
// Always-visible button under the input field; pressing it sends its label as a normal message.
const mainMenu = Markup.keyboard([[REVIEW_BUTTON]]).resize().persistent();

const LABELS = { again: 'Again', hard: 'Hard', good: 'Good', easy: 'Easy' };

const WELCOME =
  'Add words by sending me a message, one card per line:\n' +
  'German word, English translation, example sentence (optional)\n\n' +
  'Existing words get updated.\n\n' +
  'During /review, rate how easy it was to recall each word:\n' +
  '- Again: could not recall it\n- Hard: recalled with effort\n- Good: recalled correctly\n- Easy: instant recall\n\n' +
  'I will bring harder cards back sooner and easy ones later. Cards shown German → English are easy to guess, so only a failure counts fully there; the real test is English → German.\n\n' +
  'Reminders: 3 sessions a day (morning, afternoon, evening), 10 words each.\n\n' +
  'Use /review to start training. /words lists all words, /delete 3 17 removes words by number. /pause 3, /pause 7 or /pause 14 silences the bot for that many days, /resume ends the pause.';

const keyboard = (card, left, dir) =>
  Markup.inlineKeyboard([
    Object.keys(LABELS).reverse().map((g) => Markup.button.callback(LABELS[g], `g:${card.id}:${g}:${left}:${dir}`)),
  ]);

function sendCard(telegram, chatId, card, left) {
  const dir = pickDirection();
  return telegram.sendMessage(chatId, buildPrompt(card, dir), { parse_mode: 'MarkdownV2', ...keyboard(card, left, dir) });
}

// Starts a session of up to 10 cards. Returns false when there is nothing to review.
async function startSession(telegram, chatId, data) {
  if (data.pausedUntil > Date.now()) return false; // bot is paused: no reviews, no reminders
  const cards = nextCards(data);
  if (cards.length === 0) return false;
  await sendCard(telegram, chatId, cards[0], cards.length);
  return true;
}

function createBot({ token, store, allowedIds }) {
  const bot = new Telegraf(token);

  // Only the owner may use the bot (no accounts, no per-user isolation needed).
  bot.use((ctx, next) => (allowedIds.includes(String(ctx.from && ctx.from.id)) ? next() : undefined));

  bot.start((ctx) => ctx.reply(WELCOME, mainMenu));

  const review = async (ctx) => {
    const data = await store.load(ctx.from.id);
    if (!(await startSession(ctx.telegram, ctx.chat.id, data))) {
      const paused = data.pausedUntil > Date.now();
      await ctx.reply(paused ? 'Paused. Send /resume to start again.' : 'Nothing to review right now.', mainMenu);
    }
  };
  bot.command('review', review);
  bot.hears(REVIEW_BUTTON, review);

  // Telegram caps a message at 4096 chars, so the list is sent in chunks of whole lines.
  bot.command('words', async (ctx) => {
    const { cards } = await store.load(ctx.from.id);
    if (cards.length === 0) return ctx.reply('No words yet.', mainMenu);
    const chunks = [''];
    for (const c of cards) {
      const line = `${c.id}. ${c.de} — ${c.en}\n`;
      if (chunks.at(-1).length + line.length > 4000) chunks.push('');
      chunks[chunks.length - 1] += line;
    }
    for (const text of chunks) await ctx.reply(text);
    return ctx.reply('Remove words with /delete 3 17 42 (numbers from the list).', mainMenu);
  });

  bot.command('delete', async (ctx) => {
    const ids = (ctx.message.text.match(/\d+/g) || []).map(Number);
    if (ids.length === 0) return ctx.reply('Usage: /delete 3 17 42 (numbers from /words).', mainMenu);
    const data = await store.load(ctx.from.id);
    const n = removeCards(data, ids);
    if (n > 0) await store.save(ctx.from.id, data);
    return ctx.reply(`Deleted ${n} of ${ids.length} cards.`, mainMenu);
  });

  bot.command('pause', async (ctx) => {
    const days = Number((ctx.message.text.match(/\d+/) || [])[0]);
    if (![3, 7, 14].includes(days)) return ctx.reply('Usage: /pause 3, /pause 7 or /pause 14 (days).', mainMenu);
    const data = await store.load(ctx.from.id);
    const now = Date.now();
    settlePause(data, now, true); // a second /pause first closes the running one
    data.pausedAt = now;
    data.pausedUntil = now + days * 86400000;
    await store.save(ctx.from.id, data);
    return ctx.reply(`Paused for ${days} days: no reminders, no reviews. /resume to start earlier.`, mainMenu);
  });

  bot.command('resume', async (ctx) => {
    const data = await store.load(ctx.from.id);
    settlePause(data, Date.now(), true);
    await store.save(ctx.from.id, data);
    return ctx.reply('Resumed. Cards that were not due yet are pushed back by the pause. Use /review to train.', mainMenu);
  });

  bot.action(/^g:(\d+):(\w+):(\d+)(?::(de|en))?$/, async (ctx) => {
    const [, idStr, grade, leftStr, dir] = ctx.match;
    // Buttons sent before the direction was added carry no direction: treat them as full-weight EN->DE.
    const left = Number(leftStr);
    const data = await store.load(ctx.from.id);
    const card = gradeCard(data, Number(idStr), grade, dir || 'en');
    if (!card) return ctx.answerCbQuery('Not active');
    await store.save(ctx.from.id, data);
    await ctx.answerCbQuery();
    await ctx.editMessageReplyMarkup(Markup.inlineKeyboard([[Markup.button.callback(`✓ ${LABELS[grade]}`, 'noop')]]).reply_markup);
    const next = left > 1 ? nextCards(data, 1)[0] : null;
    if (next) await sendCard(ctx.telegram, ctx.chat.id, next, left - 1);
    else await ctx.reply('Session complete ✅', mainMenu);
  });

  bot.action('noop', (ctx) => ctx.answerCbQuery());

  bot.on('text', async (ctx) => {
    const data = await store.load(ctx.from.id);
    const r = importText(data, ctx.message.text);
    if (r.found === 0) return ctx.reply(WELCOME, mainMenu);
    await store.save(ctx.from.id, data);
    return ctx.reply(`Imported ${r.inserted} new cards, updated ${r.updated} cards, skipped ${r.skipped} lines.`, mainMenu);
  });

  // Without a reply a failed save looks like "the bot is silent" and the user thinks the words were stored.
  bot.catch(async (err, ctx) => {
    console.error(`Unhandled error for update ${ctx.update.update_id}:`, err);
    await ctx.reply('Something went wrong, please send it again.').catch(() => {});
  });
  return bot;
}

module.exports = { createBot, startSession, REVIEW_BUTTON };
