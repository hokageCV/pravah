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
  habitLogs,
  habits,
  telegramLinks,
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
      const message = botMessages.get(body.message_id ?? 0);
      assert(message);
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
    assert.equal(latestBotMessage().text, disclosure.text);
    assert(
      calls.some(
        ({ method, body }) =>
          method === 'answerCallbackQuery' && body.text === 'Analyzing habit…',
      ),
    );
    assert.deepEqual(await tap(confirm, { id: confirmId }), []);
    assert.deepEqual(await tap(confirm), []);
    release.resolve(provider());
    await Promise.all(jobs);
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
    assert.match(result.text, /https:\/\/app\.example\.test\/habits\/10/);
    assert.deepEqual(calls.at(-1)?.body.link_preview_options, {
      is_disabled: true,
    });
    assert.deepEqual(result.reply_markup, { inline_keyboard: [] });
    assert.equal((await db.select().from(agentRuns)).length, 1);
    assert.equal((await db.select().from(agentReservations)).length, 1);
    await send(originalMessage(6, '/status'));
    assert.match(latestBotMessage().text, /Meditation: A/);
    assert.equal(calls.at(-1)?.body.reply_parameters, undefined);

    await send(originalMessage(4, '/ask Meditation'));
    const cancel = latestBotMessage();
    await tap(callbackMessage(cancel, 'Cancel'));
    assert.match(latestBotMessage().text, /cancelled/);
    await tap(callbackMessage(cancel, 'Confirm analysis'));
    assert.equal(providerPayloads.length, 1);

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
    await db.transaction((tx) => revokeLink(tx, 1));
    releaseSecond.resolve(provider());
    await Promise.all(secondJobs);
    assert.equal(providerPayloads.length, 2);
    assert.equal(botMessages.get(second.message_id)?.text, second.text);
    assert(
      !calls.some(
        ({ method, body }) =>
          method === 'editMessageText' && body.message_id === second.message_id,
      ),
    );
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
