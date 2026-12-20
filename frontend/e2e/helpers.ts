import { randomUUID } from 'node:crypto';
import {
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  expect,
  type Page,
} from '@playwright/test';

const api = 'http://localhost:8787';

export async function account(request: APIRequestContext) {
  const id = randomUUID();
  const username = `user${id.slice(0, 12)}`;
  const email = `${username}@example.test`;
  const password = `Test-${id}!`;
  const response = await request.post(`${api}/auth/signup`, {
    data: { username, email, password },
  });
  expect(response.ok()).toBeTruthy();
  const { token } = await response.json();
  return { username, email, password, token: token as string };
}

export async function habit(
  request: APIRequestContext,
  token: string,
  name = `Habit ${randomUUID()}`,
) {
  const response = await request.post(`${api}/habits`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { name, description: '' },
  });
  expect(response.ok()).toBeTruthy();
  const { data } = await response.json();
  return data as { id: number; name: string };
}

export async function context(
  browser: Browser,
  timezoneId = 'UTC',
): Promise<BrowserContext> {
  const browserContext = await browser.newContext({ timezoneId });
  // These tests cover app flows, not the first-visit tours, which intercept clicks.
  await browserContext.addInitScript(() => {
    const getItem = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key: string) {
      return key.startsWith('pravah:tour:') ? 'seen' : getItem.call(this, key);
    };
  });
  await browserContext.route('**/*', (route) => {
    const host = new URL(route.request().url()).hostname;
    return host === 'localhost' || host === '127.0.0.1'
      ? route.continue()
      : route.abort();
  });
  return browserContext;
}

export async function login(page: Page, email: string, password: string) {
  await page.goto('/auth/login');
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page
    .getByRole('textbox', { name: 'Password', exact: true })
    .fill(password);
  await page.getByRole('button', { name: 'Log In' }).click();
  await expect(
    page.getByRole('link', { name: '+ Create Habit' }),
  ).toBeVisible();
}
