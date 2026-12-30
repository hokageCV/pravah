import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { and, eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { createDb } from '../src/db';
import {
  agentReservations,
  agentRuns,
  habitLogs,
  habits,
  telegramCoachTickets,
  telegramLinks,
  telegramRateLimits,
} from '../src/db/schema';
import type { TelegramMessage } from '../src/modules/telegram/telegram.bot';
import { revokeLink } from '../src/modules/telegram/telegram.store';
import {
  fewerOutput,
  fixtureEnv,
  scriptedOpenAI,
  seedAgentFixtures,
} from './agent-fixture-data';

const sender = { id: 101, is_bot: false };
const chat = { id: sender.id, type: 'private' };
const now = new Date();
const timestamp = Math.floor(+now / 1000);
const date = (daysAgo: number) =>
  new Date(+now - daysAgo * 86_400_000).toISOString().slice(0, 10);

type Original = ReturnType<typeof originalMessage>;
type BotMessage = TelegramMessage & {
  message_id: number;
  date: number;
  chat: typeof chat;
  reply_to_message?: Original;
};
type BotCall = {
  method: string;
  body: TelegramMessage & {
    chat_id?: number;
    message_id?: number;
    callback_query_id?: string;
    reply_parameters?: { message_id: number };
    link_preview_options?: { is_disabled: boolean };
  };
};

function originalMessage(id: number, text: string) {
  return { message_id: id, date: timestamp, chat, from: sender, text };
}

function callbackMessage(message: BotMessage, label: string) {
  const button = message.reply_markup?.inline_keyboard
    .flat()
    .find(({ text }) => text === label);
  assert(button, `Missing choice: ${label}`);
  return { data: button.callback_data, message };
}

async function main() {
  const directory = await mkdtemp(join(tmpdir(), 'pravah-telegram-webhook-'));
  const env = {
    ...fixtureEnv(`file:${join(directory, 'webhook.sqlite')}`),
    TELEGRAM_COACH_ENABLED: 'true',
    TELEGRAM_COACH_OWNER_USER_ID: '1',
    TELEGRAM_BOT_TOKEN: '777:synthetic-token',
    TELEGRAM_WEBHOOK_SECRET: 'synthetic-webhook-secret',
    TELEGRAM_BOT_USERNAME: 'PravahTestBot',
    FRONTEND_URLS: 'https://app.example.test,https://other.example.test',
    AGENT_TIMEOUT_MS: '5000',
  };
  const db = createDb(env);
  const realFetch = globalThis.fetch;
  const originalMessages = new Map<number, Original>();
  const botMessages = new Map<number, BotMessage>();
  const calls: BotCall[] = [];
  const providerPayloads: string[] = [];
  const unexpectedFetches: string[] = [];
  let nextBotMessage = 1000;
  let updateId = 1;
  const provider = () => scriptedOpenAI(JSON.stringify(fewerOutput));
  let respondToProvider: () => Response | Promise<Response> = provider;
  let rejectNextEdit = false;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.href === 'https://api.openai.com/v1/chat/completions') {
      providerPayloads.push(String(init?.body));
      return respondToProvider();
    }
    const telegramPath = `/bot${env.TELEGRAM_BOT_TOKEN}/`;
    if (
      url.origin !== 'https://api.telegram.org' ||
      !url.pathname.startsWith(telegramPath)
    ) {
      unexpectedFetches.push(url.origin);
      throw new Error('Unexpected offline fixture fetch');
    }
    const method = url.pathname.slice(telegramPath.length);
    const body = JSON.parse(String(init?.body)) as BotCall['body'];
    calls.push({ method, body });
    if (method === 'sendMessage') {
      const replyTo = body.reply_parameters?.message_id;
      const message_id = ++nextBotMessage;
      const original =
        replyTo === undefined ? undefined : originalMessages.get(replyTo);
      assert(replyTo === undefined || original);
      botMessages.set(message_id, {
        message_id,
        date: timestamp,
        chat,
        text: body.text,
        reply_markup: body.reply_markup,
        reply_to_message: original,
      });
    } else if (method === 'editMessageText') {
      if (rejectNextEdit) {
        rejectNextEdit = false;
        return Response.json({ ok: false }, { status: 502 });
      }
      const message = botMessages.get(body.message_id ?? 0);
      assert(message);
      if (
        message.text === body.text &&
        JSON.stringify(message.reply_markup) ===
          JSON.stringify(body.reply_markup)
      )
        return Response.json(
          { ok: false, description: 'Bad Request: message is not modified' },
          { status: 400 },
        );
      botMessages.set(message.message_id, {
        ...message,
        text: body.text,
        reply_markup: body.reply_markup,
      });
    } else {
      assert.equal(method, 'answerCallbackQuery');
    }
    return Response.json({ ok: true });
  };

  try {
    // Load after installing the offline transport; the agent captures fetch.
    const { default: worker } = await import('../src/index');
    await migrate(db, { migrationsFolder: 'src/db/migrations' });
    await seedAgentFixtures(db);
    await db
      .update(habits)
      .set({ name: 'Meditation', createdAt: `${date(30)} 00:00:00` })
      .where(eq(habits.id, 10));
    await db.delete(habitLogs).where(eq(habitLogs.habitId, 10));
    const logs = [
      ...[14, 12, 11, 8].map((day) => ({
        habitId: 10,
        date: date(day),
        goalLevel: 'B' as const,
      })),
      ...[5, 1, 0].map((day) => ({
        habitId: 10,
        date: date(day),
        goalLevel: 'A' as const,
      })),
    ];
    await db.insert(habitLogs).values(logs);
    await db
      .insert(telegramLinks)
      .values({ userId: 1, telegramUserId: '101', createdAt: timestamp - 60 });

    async function post(
      update: Record<string, unknown>,
      options: {
        enabled?: boolean;
        id?: number;
        signal?: AbortSignal;
        secret?: string;
        timeoutMs?: string;
      } = {},
    ) {
      const jobs: Promise<unknown>[] = [];
      const response = await worker.fetch(
        new Request('https://api.example.test/telegram/webhook', {
          method: 'POST',
          headers: {
            'X-Telegram-Bot-Api-Secret-Token':
              options.secret ?? env.TELEGRAM_WEBHOOK_SECRET,
          },
          body: JSON.stringify({
            update_id: options.id ?? updateId++,
            ...update,
          }),
          signal: options.signal,
        }),
        {
          ...env,
          PORT: String(env.PORT),
          AGENT_TIMEOUT_MS: options.timeoutMs ?? env.AGENT_TIMEOUT_MS,
          TELEGRAM_COACH_ENABLED: options.enabled === false ? 'false' : 'true',
        },
        {
          waitUntil(job: Promise<unknown>) {
            jobs.push(job);
          },
          passThroughOnException() {},
          props: {},
        },
      );
      assert.equal(response.status, options.secret ? 403 : 200);
      return jobs;
    }

    async function send(message: Original, enabled = true) {
      originalMessages.set(message.message_id, message);
      await post({ message }, { enabled });
    }
    async function tap(
      callback: ReturnType<typeof callbackMessage>,
      options?: Parameters<typeof post>[1],
    ) {
      return post(
        {
          callback_query: {
            id: `query-${updateId}`,
            from: sender,
            ...callback,
          },
        },
        options,
      );
    }
    function latestBotMessage() {
      const message = botMessages.get(nextBotMessage);
      assert(message);
      return message;
    }
    async function expireEditLease(
      callback: ReturnType<typeof callbackMessage>,
    ) {
      // Advance only the edit lease so the fixture needn't sleep 12 seconds.
      const ticketId = callback.data.split(':')[1];
      await db
        .update(telegramCoachTickets)
        .set({ editLeaseUntil: Date.now() - 1 })
        .where(eq(telegramCoachTickets.id, ticketId));
    }

    const rejected = originalMessage(1, '/ask Meditation');
    await post({ message: rejected }, { secret: 'invalid' });
    await send(rejected, false);
    assert.equal(calls.length, 0);
    await send(originalMessage(2, '/status'), false);
    assert.match(latestBotMessage().text, /Meditation: A/);
    assert.equal(calls.at(-1)?.body.reply_parameters, undefined);

    // A broad question uses the picker, and choosing a habit edits that same reply.
    const question = originalMessage(3, 'How consistent was I?');
    await send(question);
    const picker = latestBotMessage();
    assert.deepEqual(picker.reply_to_message, question);
    assert.deepEqual(calls.at(-1)?.body.reply_parameters, { message_id: 3 });
    await tap(callbackMessage(picker, '#10 Meditation'));
    const disclosure = latestBotMessage();
    assert.equal(disclosure.message_id, picker.message_id);
    assert.deepEqual(disclosure.reply_to_message, question);
    assert.match(disclosure.text, /If you confirm, OpenAI receives/);
    assert.match(
      disclosure.text,
      /tap Show dates.*Telegram receives the saved dates and recorded levels/,
    );
    const confirm = callbackMessage(disclosure, 'Confirm analysis');
    await tap(confirm, { enabled: false });
    await tap({
      ...confirm,
      message: { ...disclosure, reply_to_message: undefined },
    });
    assert.equal(providerPayloads.length, 0);

    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<Response>();
    respondToProvider = () => {
      entered.resolve();
      return release.promise;
    };
    const httpAbort = new AbortController();
    const confirmId = updateId++;
    const jobs = await tap(confirm, {
      id: confirmId,
      signal: httpAbort.signal,
    });
    assert.equal(jobs.length, 1);
    httpAbort.abort();
    await entered.promise;
    const running = latestBotMessage();
    assert(
      !running.reply_markup?.inline_keyboard
        .flat()
        .some(({ text }) => text === 'Show dates'),
    );
    const retry = callbackMessage(running, 'Retry');
    const remove = callbackMessage(running, 'Delete');
    assert(
      calls.some(
        ({ method, body }) =>
          method === 'answerCallbackQuery' && body.text === 'Analyzing habit…',
      ),
    );
    assert.deepEqual(await tap(confirm, { id: confirmId }), []);
    await Promise.all(await tap(confirm));
    await Promise.all(await tap(retry));
    assert.equal(providerPayloads.length, 1);
    rejectNextEdit = true;
    release.resolve(provider());
    await Promise.all(jobs);
    assert.match(latestBotMessage().text, /Analysis was requested/);
    await expireEditLease(retry);
    await Promise.all(await tap(retry));
    assert.equal(providerPayloads.length, 1);
    assert.match(providerPayloads[0], /How consistent was I\?/);
    const result = latestBotMessage();
    assert.equal(result.message_id, picker.message_id);
    assert.deepEqual(result.reply_to_message, question);
    assert.match(result.text, /2 fewer logged days/);
    assert(result.text.includes(`Recent (${date(7)} to ${date(1)} UTC): 2/7`));
    assert(result.text.includes(`Prior (${date(14)} to ${date(8)} UTC): 4/7`));
    assert.match(result.text, /A: 2, B: 0, C: 0/);
    assert.match(result.text, /unlogged days/);
    assert.match(
      result.text,
      /Reflection: How many days per week did you plan/,
    );
    assert.doesNotMatch(result.text, /Factual fallback/);
    assert.match(result.text, /https:\/\/app\.example\.test\/habits\/10/);
    assert.deepEqual(calls.at(-1)?.body.link_preview_options, {
      is_disabled: true,
    });
    const [stored] = await db.select().from(agentRuns);
    assert(stored?.result);
    assert.equal(stored.requestKey, retry.data.slice(0, -2));
    assert.equal((await db.select().from(agentReservations)).length, 1);
    const showDates = callbackMessage(result, 'Show dates');
    assert(!result.text.includes(date(5)));
    assert.deepEqual(await tap(showDates, { enabled: false }), []);
    const missingOriginal = { ...running, reply_to_message: undefined };
    const forgedCallbacks = [
      { ...showDates, message: running },
      {
        ...showDates,
        message: { ...result, message_id: result.message_id + 1 },
      },
      {
        ...remove,
        message: { ...missingOriginal, message_id: running.message_id + 100 },
      },
      { ...retry, message: missingOriginal },
      {
        ...retry,
        message: {
          ...running,
          reply_to_message: { ...question, text: 'Different question' },
        },
      },
      { ...remove, message: { ...running, reply_markup: undefined } },
    ];
    for (const forged of forgedCallbacks)
      assert.deepEqual(await tap(forged), []);
    assert.equal((await db.select().from(agentRuns)).length, 1);
    assert.equal(latestBotMessage().text, result.text);

    // Recheck habit ownership even when the run has a cached result.
    await db.update(habits).set({ userId: 2 }).where(eq(habits.id, 10));
    const callCount = calls.length;
    await Promise.all(await tap(retry));
    await Promise.all(await tap(showDates));
    assert(
      !calls
        .slice(callCount)
        .some(({ method }) => method === 'editMessageText'),
    );
    assert.equal(providerPayloads.length, 1);
    await db.update(habits).set({ userId: 1 }).where(eq(habits.id, 10));

    // The button explains this saved answer, even if the log has changed.
    const edited = and(eq(habitLogs.habitId, 10), eq(habitLogs.date, date(5)));
    await db.update(habitLogs).set({ goalLevel: 'C' }).where(edited);
    await Promise.all(await tap(showDates));
    const details = latestBotMessage();
    assert.equal(details.message_id, result.message_id);
    assert.deepEqual(details.reply_markup, result.reply_markup);
    assert(details.text.includes(`${date(5)}: A`));
    assert(details.text.includes(`${date(12)}: B`));
    assert(details.text.includes(`${date(6)}: No log`));
    assert(!details.text.includes(date(0)));
    assert(details.text.length <= 4096);
    assert.equal(providerPayloads.length, 1);
    assert.equal((await db.select().from(agentReservations)).length, 1);
    await db.update(habitLogs).set({ goalLevel: 'A' }).where(edited);

    // Cached body text is never rendered verbatim; unknown codes use facts.
    const storedBody = stored.result.body;
    assert(storedBody && typeof storedBody === 'object');
    await db
      .update(agentRuns)
      .set({
        result: {
          ...stored.result,
          body: {
            ...storedBody,
            clarificationCode: 'untrusted code',
            clarification: 'untrusted text',
          },
        },
      })
      .where(eq(agentRuns.id, stored.id));
    await Promise.all(await tap(retry));
    assert.match(latestBotMessage().text, /^Factual fallback:/);
    assert.doesNotMatch(latestBotMessage().text, /untrusted|Reflection:/);
    await Promise.all(await tap(retry)); // A Telegram "not modified" is success.
    await db
      .update(agentRuns)
      .set({
        result: sql`json_set(
          json_remove(${agentRuns.result}, '$.body.facts.prior.days'),
          '$.body.facts.recent.days[0].level', 'untrusted level'
        )`,
      })
      .where(eq(agentRuns.id, stored.id));
    await Promise.all(
      await tap(callbackMessage(latestBotMessage(), 'Show dates')),
    );
    const legacyDetails = latestBotMessage().text;
    assert.match(legacyDetails, /^Factual fallback:/);
    assert.equal(
      legacyDetails.split('Day-level evidence is unavailable').length - 1,
      2,
    );
    assert.doesNotMatch(legacyDetails, /untrusted/);
    assert.equal(providerPayloads.length, 1);
    await tap({ ...remove, message: missingOriginal });
    assert.match(
      latestBotMessage().text,
      /deleted from Pravah.*does not delete your original Telegram question/,
    );
    assert.deepEqual(latestBotMessage().reply_to_message, question);
    assert.deepEqual(latestBotMessage().reply_markup, { inline_keyboard: [] });
    assert.equal((await db.select().from(agentRuns)).length, 0);
    assert.equal((await db.select().from(telegramCoachTickets)).length, 0);
    assert.deepEqual(await tap(retry), []);
    assert.deepEqual(await tap(showDates), []);
    assert.deepEqual(await tap(confirm), []);
    assert.equal(providerPayloads.length, 1);
    await send(originalMessage(6, '/status'));
    assert.match(latestBotMessage().text, /Meditation: A/);
    assert.equal(calls.at(-1)?.body.reply_parameters, undefined);

    await send(originalMessage(4, '/ask Meditation'));
    const cancel = latestBotMessage();
    await tap(callbackMessage(cancel, 'Cancel'));
    assert.match(latestBotMessage().text, /cancelled/);
    await tap(callbackMessage(cancel, 'Confirm analysis'));
    assert.equal(providerPayloads.length, 1);

    await db
      .update(habits)
      .set({ createdAt: `${date(0)} 00:00:00` })
      .where(eq(habits.id, 10));
    await send(originalMessage(7, '/ask Meditation'));
    const missedConfirm = callbackMessage(
      latestBotMessage(),
      'Confirm analysis',
    );
    rejectNextEdit = true;
    await Promise.all(await tap(missedConfirm));
    assert.equal(providerPayloads.length, 1);
    assert.equal(latestBotMessage().text, missedConfirm.message.text);
    await expireEditLease(missedConfirm);
    await Promise.all(await tap(missedConfirm));
    assert.equal(providerPayloads.length, 1);
    assert.equal((await db.select().from(agentRuns)).length, 0);
    const recovered = latestBotMessage();
    await Promise.all(await tap(callbackMessage(recovered, 'Retry')));
    assert.equal(providerPayloads.length, 2);
    assert.match(latestBotMessage().text, /^Factual fallback:/);
    assert.match(latestBotMessage().text, /no eligible dates/);
    assert.doesNotMatch(latestBotMessage().text, /0\/0/);
    await Promise.all(
      await tap(callbackMessage(latestBotMessage(), 'Show dates')),
    );
    assert(
      latestBotMessage().text.includes(`${date(1)}: Before habit creation`),
    );
    assert.equal(providerPayloads.length, 2);
    await tap(callbackMessage(recovered, 'Delete'));

    // Start the independent deletion and recovery scenarios in a fresh callback minute.
    await db
      .update(telegramRateLimits)
      .set({ windowStart: timestamp - 60 })
      .where(eq(telegramRateLimits.key, `coach-callback:${sender.id}`));
    await db
      .update(habits)
      .set({ createdAt: `${date(30)} 00:00:00` })
      .where(eq(habits.id, 10));
    await send(originalMessage(8, '/ask Meditation'));
    const enteredDelete = Promise.withResolvers<void>();
    const releaseDelete = Promise.withResolvers<Response>();
    respondToProvider = () => {
      enteredDelete.resolve();
      return releaseDelete.promise;
    };
    const pending = await tap(
      callbackMessage(latestBotMessage(), 'Confirm analysis'),
    );
    await enteredDelete.promise;
    const pendingMessage = latestBotMessage();
    const pendingRetry = callbackMessage(pendingMessage, 'Retry');
    const pendingDelete = callbackMessage(pendingMessage, 'Delete');
    assert(pendingMessage.reply_to_message);
    await tap({
      ...pendingDelete,
      message: {
        ...pendingMessage,
        reply_to_message: {
          ...pendingMessage.reply_to_message,
          text: 'Edited question',
        },
      },
    });
    const deleted = latestBotMessage();
    releaseDelete.resolve(provider());
    await Promise.all(pending);
    assert.match(deleted.text, /deleted from Pravah/);
    assert.deepEqual(latestBotMessage(), deleted);
    assert.deepEqual(await tap(pendingRetry), []);
    assert.equal((await db.select().from(agentRuns)).length, 0);
    assert.equal(providerPayloads.length, 3);

    // Keep four logged days, shifting from all B to all C.
    await db.delete(habitLogs).where(eq(habitLogs.habitId, 10));
    await db.insert(habitLogs).values([
      ...logs.slice(0, 4),
      ...[1, 2, 3, 4].map((day) => ({
        habitId: 10,
        date: date(day),
        goalLevel: 'C' as const,
      })),
    ]);
    await send(originalMessage(9, '/ask Meditation'));
    respondToProvider = async () => {
      await delay(1_200);
      return provider();
    };
    await Promise.all(
      await tap(callbackMessage(latestBotMessage(), 'Confirm analysis'), {
        timeoutMs: '1000',
      }),
    );
    const [interrupted] = await db.select().from(agentRuns);
    assert.equal(interrupted?.status, 'queued');
    assert.equal(interrupted.attempts, 1);
    assert.equal(providerPayloads.length, 4);
    const interruptedRetry = callbackMessage(latestBotMessage(), 'Retry');
    await Promise.all(await tap(interruptedRetry, { timeoutMs: '1000' }));
    assert.equal(providerPayloads.length, 4);
    await db
      .update(agentRuns)
      .set({ dueAt: Date.now() - 1 })
      .where(eq(agentRuns.id, interrupted.id));
    respondToProvider = () =>
      scriptedOpenAI(JSON.stringify({ ...fewerOutput, observation: 'same' }));
    await Promise.all(await tap(interruptedRetry, { timeoutMs: '1000' }));
    const [resumed] = await db.select().from(agentRuns);
    assert.equal(resumed.id, interrupted.id);
    assert.equal(resumed.requestKey, interrupted.requestKey);
    assert.equal(resumed.attempts, 2);
    assert.equal(resumed.status, 'completed');
    assert.match(latestBotMessage().text, /same number of logged days/);
    assert.match(
      latestBotMessage().text,
      /smallest step \(C\) went from 0 of 4 logged days the week before to 4 of 4 last week/,
    );
    assert.doesNotMatch(latestBotMessage().text, /Factual fallback/);
    await tap(callbackMessage(latestBotMessage(), 'Delete'));

    // A wrong direction triggers factual fallback with the same level evidence.
    respondToProvider = provider;
    await send(originalMessage(10, '/ask Meditation'));
    await Promise.all(
      await tap(callbackMessage(latestBotMessage(), 'Confirm analysis')),
    );
    assert.match(latestBotMessage().text, /Factual fallback/);
    assert.match(
      latestBotMessage().text,
      /smallest step \(C\) went from 0 of 4 logged days the week before to 4 of 4 last week/,
    );
    await tap(callbackMessage(latestBotMessage(), 'Delete'));

    await send(originalMessage(5, '/ask Meditation'));
    const second = latestBotMessage();
    const enteredSecond = Promise.withResolvers<void>();
    const releaseSecond = Promise.withResolvers<Response>();
    respondToProvider = () => {
      enteredSecond.resolve();
      return releaseSecond.promise;
    };
    const secondJobs = await tap(callbackMessage(second, 'Confirm analysis'));
    assert.equal(secondJobs.length, 1);
    await enteredSecond.promise;
    const beforeUnlink = latestBotMessage();
    await db.transaction((tx) => revokeLink(tx, 1));
    releaseSecond.resolve(provider());
    await Promise.all(secondJobs);
    assert.equal(providerPayloads.length, 7);
    assert.deepEqual(botMessages.get(second.message_id), beforeUnlink);
    assert.deepEqual(unexpectedFetches, []);
    console.log(
      'Telegram coach webhook fixtures passed (fake Telegram and scripted provider).',
    );
  } finally {
    globalThis.fetch = realFetch;
    db.$client.close();
    await rm(directory, { recursive: true, force: true });
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
