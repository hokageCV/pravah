import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { createDb } from '../src/db';
import {
  agentReservations,
  agentRuns,
  habits,
  telegramCoachTickets,
  telegramLinks,
} from '../src/db/schema';
import type { EnvType } from '../src/env';
import { agentRequestKeySchema } from '../src/modules/agent/agent.run-store';
import type { TelegramMessage } from '../src/modules/telegram/telegram.bot';
import {
  handleTelegramCoachCallback,
  startTelegramCoachQuestion,
} from '../src/modules/telegram/telegram.coach';
import {
  nowInSeconds,
  revokeLink,
} from '../src/modules/telegram/telegram.store';
import {
  fixtureEnv,
  seedAgentFixtures,
  setFixtureAccess,
} from './agent-fixture-data';

type Original = Parameters<typeof startTelegramCoachQuestion>[2];
type Callback = Parameters<typeof handleTelegramCoachCallback>[2];
const ignored = { kind: 'ignored' };
const unavailable = { kind: 'unavailable' };

function buttons(message: TelegramMessage) {
  const entries = message.reply_markup?.inline_keyboard.flat() ?? [];
  for (const { callback_data } of entries) {
    assert(Buffer.byteLength(callback_data) <= 64);
  }
  return entries;
}

function callbackFor(
  message: TelegramMessage,
  original: Original,
  label: string,
) {
  const entries = buttons(message);
  const button = entries.find(({ text }) => text === label);
  assert(button, `Missing button: ${label}`);
  return {
    senderId: original.senderId,
    chatId: original.chatId,
    chatType: original.chatType,
    messageId: original.id + 1000,
    original,
    data: button.callback_data,
    presentedButtons: entries.map(({ callback_data }) => callback_data),
  };
}

async function main() {
  const directory = await mkdtemp(join(tmpdir(), 'pravah-telegram-coach-'));
  const env: EnvType = {
    ...fixtureEnv(`file:${join(directory, 'coach.sqlite')}`),
    TELEGRAM_COACH_ENABLED: 'true',
    TELEGRAM_COACH_OWNER_USER_ID: '1',
    TELEGRAM_BOT_USERNAME: 'PravahTestBot',
  };
  const db = createDb(env);
  const now = nowInSeconds();
  const original: Original = {
    id: 1,
    date: now,
    senderId: 101,
    chatId: 101,
    chatType: 'private',
    text: '/ask@pravahTESTbot How consistent was my Meditation? Synthetic private text.',
  };
  function start(
    message = original,
    overrides: Partial<EnvType> = {},
    at = now,
  ) {
    return db.transaction((tx) =>
      startTelegramCoachQuestion(tx, { ...env, ...overrides }, message, at),
    );
  }
  function tap(callback: Callback, overrides: Partial<EnvType> = {}, at = now) {
    return db.transaction((tx) =>
      handleTelegramCoachCallback(tx, { ...env, ...overrides }, callback, at),
    );
  }
  const tickets = () => db.select().from(telegramCoachTickets);

  try {
    await migrate(db, { migrationsFolder: 'src/db/migrations' });
    await seedAgentFixtures(db);
    await setFixtureAccess(db, 2, 'approved');
    await db
      .update(habits)
      .set({ name: 'Meditation' })
      .where(eq(habits.id, 10));
    await db.insert(habits).values([
      { id: 20, userId: 1, name: 'Workout' },
      { id: 21, userId: 1, name: 'Workout' },
      { id: 22, userId: 1, name: 'Read' },
    ]);
    await db.insert(telegramLinks).values([
      { userId: 1, telegramUserId: '101', createdAt: now - 60 },
      { userId: 2, telegramUserId: '202', createdAt: now - 60 },
    ]);

    for (const overrides of [
      { TELEGRAM_COACH_ENABLED: undefined },
      { TELEGRAM_COACH_ENABLED: 'false' },
      { TELEGRAM_COACH_OWNER_USER_ID: undefined },
      { TELEGRAM_COACH_OWNER_USER_ID: '01' },
      { TELEGRAM_COACH_OWNER_USER_ID: '2' },
      { AGENT_ENABLED: 'false' },
      { AGENT_API_KEY: undefined },
    ]) {
      assert.deepEqual(await start(original, overrides), ignored);
    }
    for (const message of [
      { ...original, senderId: 202, chatId: 202 },
      { ...original, senderId: 303, chatId: 303 },
      { ...original, chatId: 202 },
      { ...original, chatType: 'group' },
      { ...original, date: now - 60 },
      { ...original, date: now + 31 },
      ...[
        '/log',
        '/status',
        '/start',
        '/unlink',
        '/ask@AnotherBot Meditation',
      ].map((text) => ({ ...original, text })),
    ]) {
      assert.deepEqual(await start(message), ignored);
    }
    await setFixtureAccess(db, 1, 'revoked');
    assert.deepEqual(await start(), ignored);
    await setFixtureAccess(db, 1, 'approved');
    const oversized = await start({ ...original, text: '🧘'.repeat(201) });
    assert(oversized.kind === 'reply');
    assert.match(oversized.message.text, /800 bytes/);
    assert.deepEqual(await tickets(), []);

    const direct = await start();
    assert(direct.kind === 'reply');
    assert.equal(direct.replyToMessageId, original.id);
    assert.match(direct.message.text, /#10 Meditation/);
    assert.match(direct.message.text, /Telegram.*Pravah.*OpenAI/s);
    assert(!direct.message.text.includes('Synthetic private text'));
    assert.deepEqual(await start(), ignored);

    const confirm = callbackFor(direct.message, original, 'Confirm analysis');
    for (const callback of [
      { ...confirm, senderId: 202, chatId: 202 },
      { ...confirm, chatId: 202 },
      { ...confirm, chatType: 'group' },
      { ...confirm, presentedButtons: [] },
      { ...confirm, data: `${confirm.data}0` },
      { ...confirm, original: undefined },
      { ...confirm, original: { ...original, id: 2 } },
      { ...confirm, original: { ...original, date: now - 1 } },
      { ...confirm, original: { ...original, senderId: 202 } },
      { ...confirm, original: { ...original, chatId: 202 } },
      { ...confirm, original: { ...original, text: `${original.text}!` } },
    ]) {
      assert.deepEqual(await tap(callback), unavailable);
    }
    assert.deepEqual(
      await tap(confirm, { TELEGRAM_COACH_ENABLED: 'false' }),
      unavailable,
    );
    await setFixtureAccess(db, 1, 'revoked');
    assert.deepEqual(await tap(confirm), unavailable);
    await setFixtureAccess(db, 1, 'approved');
    assert.deepEqual(await tap(confirm, {}, now + 300), unavailable);

    const [ticket] = await tickets();
    await db.update(telegramCoachTickets).set({ disclosureVersion: 'stale' });
    assert.deepEqual(await tap(confirm), unavailable);
    await db
      .update(telegramCoachTickets)
      .set({ disclosureVersion: ticket.disclosureVersion });
    assert.equal(ticket.status, 'disclosing');
    assert.equal(ticket.habitId, 10);
    assert.match(ticket.questionFingerprint, /^[a-f0-9]{64}$/);
    assert(!JSON.stringify(ticket).includes('Synthetic private text'));

    // Race both handlers against the same ticket snapshot. Only one claim can win.
    const outcomes = await db.transaction((tx) =>
      Promise.all([
        handleTelegramCoachCallback(tx, env, confirm, now),
        handleTelegramCoachCallback(tx, env, confirm, now),
      ]),
    );
    const confirmed = outcomes.find((outcome) => outcome.kind === 'confirmed');
    assert(confirmed);
    assert.equal(
      outcomes.filter(
        (outcome) => outcome.kind === 'confirmed' && outcome.mode === 'start',
      ).length,
      1,
    );
    assert.equal(confirmed.userId, 1);
    assert.equal(confirmed.requestKey, `tc1:${ticket.id}`);
    assert(agentRequestKeySchema.safeParse(confirmed.requestKey).success);
    assert.deepEqual(confirmed.input, {
      habitId: 10,
      question: 'How consistent was my Meditation? Synthetic private text.',
      consent: true,
      disclosureVersion: ticket.disclosureVersion,
    });
    assert.equal((await tickets())[0].status, 'confirmed');
    const restore = await tap(confirm);
    assert(restore.kind === 'confirmed');
    assert.equal(restore.mode, 'restore');
    assert.equal(restore.requestKey, confirmed.requestKey);
    assert.deepEqual(
      await tap({ ...confirm, messageId: confirm.messageId + 1 }),
      unavailable,
    );
    assert.deepEqual(
      await tap(callbackFor(direct.message, original, 'Cancel')),
      unavailable,
    );

    const ambiguous = {
      ...original,
      id: 2,
      text: 'Was I consistent with Workout?',
    };
    const picker = await start(ambiguous);
    assert(picker.kind === 'reply');
    assert.deepEqual(
      buttons(picker.message).map(({ text }) => text),
      ['#20 Workout', '#21 Workout', 'Cancel'],
    );
    const pick = callbackFor(picker.message, ambiguous, '#21 Workout');
    const forgedConfirm = { ...pick, data: pick.data.replace(/:\d$/, ':y') };
    assert.deepEqual(await tap(forgedConfirm), unavailable);
    const forgedIndex = pick.data.replace(/:\d$/, ':4');
    assert.deepEqual(
      await tap({
        ...pick,
        data: forgedIndex,
        presentedButtons: [forgedIndex],
      }),
      unavailable,
    );
    const selected = await tap(pick);
    assert(selected.kind === 'edit');
    assert.match(selected.message.text, /#21 Workout/);
    assert.deepEqual(await tap(pick), unavailable);
    assert.deepEqual(await tap(forgedConfirm), unavailable);

    const selectedConfirm = callbackFor(
      selected.message,
      ambiguous,
      'Confirm analysis',
    );
    await db.update(habits).set({ isActive: false }).where(eq(habits.id, 21));
    assert.deepEqual(await tap(selectedConfirm), unavailable);
    await db.update(habits).set({ isActive: true }).where(eq(habits.id, 21));
    const cancelled = await tap(
      callbackFor(selected.message, ambiguous, 'Cancel'),
    );
    assert(cancelled.kind === 'edit');
    assert.match(cancelled.message.text, /cancelled/);
    assert.deepEqual(await tap(selectedConfirm), unavailable);
    assert.deepEqual(await start(ambiguous), ignored);

    const repeatedQuestion = { ...ambiguous, id: 4 };
    const freshPicker = await start(repeatedQuestion);
    assert(freshPicker.kind === 'reply');
    const equalTextTickets = (await tickets()).filter(({ originalMessageId }) =>
      [ambiguous.id, repeatedQuestion.id].includes(originalMessageId),
    );
    assert.equal(
      new Set(
        equalTextTickets.map(({ questionFingerprint }) => questionFingerprint),
      ).size,
      2,
    );
    const freshSelection = await tap(
      callbackFor(freshPicker.message, repeatedQuestion, '#21 Workout'),
    );
    assert(freshSelection.kind === 'edit');
    const pickedConfirmation = await tap(
      callbackFor(freshSelection.message, repeatedQuestion, 'Confirm analysis'),
    );
    assert(pickedConfirmation.kind === 'confirmed');
    assert.equal(pickedConfirmation.input.habitId, 21);
    assert.notEqual(pickedConfirmation.requestKey, confirmed.requestKey);

    const broad = {
      ...original,
      id: 3,
      text: 'How am I doing across all my habits?',
    };
    const bounded = await start(broad);
    assert(bounded.kind === 'reply');
    assert.match(bounded.message.text, /one active habit.*full name/s);
    const choices = buttons(bounded.message);
    assert.equal(choices.length, 6);
    assert(
      choices.every(({ text }) => !/inactive|foreign|another owner/.test(text)),
    );
    assert.deepEqual(
      await tap(
        callbackFor(bounded.message, broad, choices[0].text),
        {},
        now + 300,
      ),
      unavailable,
    );

    await db.transaction((tx) => revokeLink(tx, 1));
    assert.deepEqual(await tickets(), []);
    await db
      .insert(telegramLinks)
      .values({ userId: 1, telegramUserId: '101', createdAt: now + 1 });
    assert.deepEqual(await tap(confirm, {}, now + 2), unavailable);
    assert.deepEqual(await start(original, {}, now + 2), ignored);
    assert.deepEqual(await db.select().from(agentRuns), []);
    assert.deepEqual(await db.select().from(agentReservations), []);
    console.log(
      'Telegram coach fixtures passed (synthetic SQLite, no network).',
    );
  } finally {
    db.$client.close();
    await rm(directory, { recursive: true, force: true });
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
