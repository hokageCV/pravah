import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

test('progress survives a fresh login and browser context', async ({
  browser,
}) => {
  const email = `e2e-${randomUUID()}@example.test`;
  const password = `Test-${randomUUID()}!`;
  const habit = `Read ${randomUUID()}`;
  const today = new Date().toISOString().slice(0, 10);

  const first = await browser.newContext({ timezoneId: 'UTC' });
  try {
    await blockExternalRequests(first);
    const page = await first.newPage();
    await page.goto('/auth/signup');
    await page.getByRole('textbox', { name: 'Username' }).fill('E2E user');
    await page.getByRole('textbox', { name: 'Email' }).fill(email);
    await page
      .getByRole('textbox', { name: 'Password', exact: true })
      .fill(password);
    await page.getByRole('button', { name: 'Sign Up' }).click();
    await expect(
      page.getByRole('link', { name: '+ Create Habit' }),
    ).toBeVisible();

    await page.getByRole('link', { name: '+ Create Habit' }).click();
    await page.getByRole('textbox', { name: 'Name' }).fill(habit);
    await page.getByRole('button', { name: 'Save Habit' }).click();
    await page.getByRole('link', { name: habit }).click();
    await expect(page.getByRole('heading', { name: habit })).toBeVisible();

    await page.getByRole('link', { name: 'Set first goal' }).click();
    await page.getByRole('combobox', { name: 'Value' }).selectOption('A');
    await page
      .getByRole('textbox', { name: 'Description' })
      .fill('Read one page');
    await page.getByRole('button', { name: 'Save Goal' }).click();
    await expect(page.getByText('Read one page')).toBeVisible();

    await page.getByRole('button', { name: 'Add Progress' }).click();
    await expect(page.getByRole('combobox', { name: 'Log date' })).toHaveValue(
      today,
    );
    await page.getByRole('button', { name: 'Save progress' }).click();
    await expect(
      page.getByRole('img', { name: `${today}: Goal A` }),
    ).toBeVisible();
  } finally {
    await first.close();
  }

  const fresh = await browser.newContext({ timezoneId: 'UTC' });
  try {
    await blockExternalRequests(fresh);
    const page = await fresh.newPage();
    await page.goto('/auth/login');
    await page.getByRole('textbox', { name: 'Email' }).fill(email);
    await page
      .getByRole('textbox', { name: 'Password', exact: true })
      .fill(password);
    await page.getByRole('button', { name: 'Log In' }).click();
    await expect(
      page.getByRole('heading', { name: 'Your habits' }),
    ).toBeVisible();
    await expect(page.getByText('1 of 1 habit logged today')).toBeVisible();
    await expect(page.getByText('✓ Logged today')).toBeVisible();
    await page.getByRole('link', { name: habit }).click();
    await page.getByRole('link', { name: 'View all years' }).click();
    await expect(page.getByRole('heading', { name: habit })).toBeVisible();
    await expect(
      page.getByRole('img', { name: `${today}: Goal A` }),
    ).toBeVisible();
  } finally {
    await fresh.close();
  }
});

async function blockExternalRequests(
  context: import('@playwright/test').BrowserContext,
) {
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
      return route.continue();
    return route.abort();
  });
}
