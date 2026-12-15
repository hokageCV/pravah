type InlineButton = { text: string; callback_data: string };

export type TelegramMessage = {
  text: string;
  reply_markup?: { inline_keyboard: InlineButton[][] };
};

type BotMethod = 'sendMessage' | 'editMessageText' | 'answerCallbackQuery';

async function callBot(
  token: string,
  method: BotMethod,
  body: object,
  signal: AbortSignal,
): Promise<boolean> {
  try {
    const response = await fetch(
      `https://api.telegram.org/bot${token}/${method}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        redirect: 'manual',
        signal,
        body: JSON.stringify(body),
      },
    );
    await response.body?.cancel();
    if (response.ok) return true;
    console.warn('Telegram request rejected', {
      method,
      status: response.status,
    });
  } catch {
    // Fetch errors can include the Bot API URL, which contains the bot token.
    console.warn('Telegram transport failure', {
      method,
      timedOut: signal.aborted,
    });
  }
  return false;
}

export async function sendReplies(
  token: string,
  chatId: number,
  replies: (string | TelegramMessage)[],
) {
  const signal = AbortSignal.timeout(5_000);
  for (const reply of replies) {
    const sent = await callBot(
      token,
      'sendMessage',
      {
        chat_id: chatId,
        ...(typeof reply === 'string' ? { text: reply } : reply),
        link_preview_options: { is_disabled: true },
      },
      signal,
    );
    if (!sent) break;
  }
}

export type CallbackReply = {
  notice?: string;
  edit?: TelegramMessage;
};

export async function sendCallbackReply(
  token: string,
  queryId: string,
  chatId: number,
  messageId: number,
  { notice, edit }: CallbackReply = {},
) {
  const signal = AbortSignal.timeout(5_000);
  const answer = callBot(
    token,
    'answerCallbackQuery',
    { callback_query_id: queryId, text: notice },
    signal,
  );
  const update =
    edit &&
    callBot(
      token,
      'editMessageText',
      {
        chat_id: chatId,
        message_id: messageId,
        text: edit.text,
        reply_markup: edit.reply_markup ?? { inline_keyboard: [] },
        link_preview_options: { is_disabled: true },
      },
      signal,
    );
  await Promise.all([answer, update]);
}
