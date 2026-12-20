import { BASE_URL } from '../../constants';
import { useAuthStore } from '../auth/auth.store';

export type TelegramReminder = {
  time: string;
  timeZone: string;
};

export type TelegramLinkStatus = {
  linked: boolean;
  pending: boolean;
  available: boolean;
  reminder: TelegramReminder | null;
};

async function requestLink<T>(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  signal: AbortSignal,
  settings?: { reminder: TelegramReminder | null },
): Promise<T> {
  try {
    const token = useAuthStore.getState().token;
    if (!token) throw new Error();

    const response = await fetch(`${BASE_URL}/telegram/link`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(settings && { 'Content-Type': 'application/json' }),
      },
      body: settings ? JSON.stringify(settings) : undefined,
      cache: 'no-store',
      redirect: 'error',
      signal,
    });
    if (!response.ok) throw new Error();

    const body: { data: T } = await response.json();
    return body.data;
  } catch {
    // Never propagate a response body or raw parse error from this endpoint.
    throw new Error('Telegram settings request failed.');
  }
}

async function requestStatus(
  method: 'GET' | 'DELETE',
  signal: AbortSignal,
): Promise<TelegramLinkStatus> {
  const status = await requestLink<Partial<TelegramLinkStatus> | null>(
    method,
    signal,
  );
  if (
    typeof status?.linked !== 'boolean' ||
    typeof status.pending !== 'boolean' ||
    typeof status.available !== 'boolean'
  ) {
    throw new Error('Invalid Telegram connection status.');
  }
  return {
    linked: status.linked,
    pending: status.pending,
    available: status.available,
    reminder: status.reminder ?? null,
  };
}

export function fetchTelegramLink(signal: AbortSignal) {
  return requestStatus('GET', signal);
}

export function deleteTelegramLink(signal: AbortSignal) {
  return requestStatus('DELETE', signal);
}

export async function saveTelegramReminder(
  reminder: TelegramReminder | null,
  signal: AbortSignal,
) {
  await requestLink('PATCH', signal, { reminder });
}

export async function createTelegramLink(signal: AbortSignal): Promise<URL> {
  try {
    const { url } = await requestLink<{ url: string }>('POST', signal);
    const destination = new URL(url);
    if (
      destination.origin === 'https://t.me' &&
      !destination.username &&
      !destination.password &&
      /^\/[a-zA-Z0-9_]+$/.test(destination.pathname) &&
      /^\?start=[a-zA-Z0-9_-]+$/.test(destination.search) &&
      !destination.hash
    ) {
      return destination;
    }
  } catch {
    // A malformed URL may be included in the browser's exception.
  }
  throw new Error('Could not create a Telegram link.');
}
