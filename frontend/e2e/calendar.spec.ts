import { expect, test } from '@playwright/test';
import { backdateHabit } from './fixtures';
import { account, context, habit, login } from './helpers';

test('previous-year history, month boundary, and a two-day streak', async ({
  browser,
  request,
}) => {
  const user = await account(request);
  const created = await habit(request, user.token);
  const today = new Date();
  const year = today.getUTCFullYear();
  const previousYearEnd = `${year - 1}-12-31`;
  const currentYearStart = `${year}-01-01`;
  await backdateHabit(created.id, `${year - 1}-01-01T00:00:00.000Z`);
  const yesterday = new Date(today);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  const todayISO = today.toISOString().slice(0, 10);
  const yesterdayISO = yesterday.toISOString().slice(0, 10);
  const lastMonth = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 0),
  );
  const lastMonthISO = lastMonth.toISOString().slice(0, 10);

  for (const date of new Set([
    previousYearEnd,
    currentYearStart,
    lastMonthISO,
    yesterdayISO,
    todayISO,
  ])) {
    const response = await request.post('http://localhost:8787/habit_logs/', {
      headers: { Authorization: `Bearer ${user.token}` },
      data: { habitId: created.id, goalLevel: 'A', date },
    });
    expect(response.ok()).toBeTruthy();
  }

  const browserContext = await context(browser);
  try {
    const page = await browserContext.newPage();
    await login(page, user.email, user.password);
    await page.getByRole('link', { name: created.name }).click();
    await expect(
      page.getByRole('img', { name: `${todayISO}: Goal A` }),
    ).toBeVisible();
    await expect(
      page.getByRole('img', { name: `${yesterdayISO}: Goal A` }),
    ).toBeVisible();
    await expect(page.getByText('Current streak').locator('..')).toContainText(
      '2',
    );
    await page.getByRole('link', { name: 'View all years' }).click();
    await expect(
      page.getByRole('region', { name: `${year - 1} activity`, exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('region', { name: `${year} activity`, exact: true }),
    ).toBeVisible();
    await expect(
      page
        .getByRole('region', { name: `${year - 1} activity`, exact: true })
        .getByRole('img', { name: `${previousYearEnd}: Goal A` }),
    ).toBeVisible();
    await expect(
      page
        .getByRole('region', { name: `${year} activity`, exact: true })
        .getByRole('img', { name: `${currentYearStart}: Goal A` }),
    ).toBeVisible();
    await expect(
      page.getByRole('img', { name: `${lastMonthISO}: Goal A` }),
    ).toBeVisible();
  } finally {
    await browserContext.close();
  }
});
