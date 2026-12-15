import { expect, test } from '@playwright/test';
import { seedInactiveHabit } from './fixtures';
import { account, context, habit, login } from './helpers';

test('inactive habit backfill, previous-year history, and a two-day streak', async ({
  browser,
  request,
}) => {
  const user = await account(request);
  const created = await habit(request, user.token);
  const today = new Date();
  const year = today.getUTCFullYear();
  const previousYearEnd = `${year - 1}-12-31`;
  const currentYearStart = `${year}-01-01`;
  await seedInactiveHabit(created.id, `${year - 1}-01-01T00:00:00.000Z`);
  const yesterday = new Date(today);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  const todayISO = today.toISOString().slice(0, 10);
  const yesterdayISO = yesterday.toISOString().slice(0, 10);
  const lastMonth = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 0),
  );
  const lastMonthISO = lastMonth.toISOString().slice(0, 10);

  const headers = { Authorization: `Bearer ${user.token}` };
  const goal = await request.post('http://localhost:8787/goals/', {
    headers,
    data: { habitId: created.id, level: 'A', description: 'Read a chapter' },
  });
  expect(goal.status()).toBe(201);
  const { data: savedGoal } = await goal.json();
  const unconfigured = await request.post('http://localhost:8787/habit_logs/', {
    headers,
    data: { habitId: created.id, goalLevel: 'B', date: yesterdayISO },
  });
  expect(unconfigured.status()).toBe(422);

  const seedDates = new Set([
    previousYearEnd,
    currentYearStart,
    lastMonthISO,
    todayISO,
  ]);
  seedDates.delete(yesterdayISO);
  for (const date of seedDates) {
    const response = await request.post('http://localhost:8787/habit_logs/', {
      headers,
      data: { habitId: created.id, goalLevel: 'A', date },
    });
    expect(response.ok()).toBeTruthy();
  }

  const browserContext = await context(browser);
  try {
    const page = await browserContext.newPage();
    await login(page, user.email, user.password);
    await page.getByRole('link', { name: created.name }).click();
    await page.getByRole('button', { name: 'Add Progress' }).click();
    await expect(page.getByRole('radio')).toHaveCount(1);
    await expect(page.getByRole('radio', { name: 'Goal A' })).toBeChecked();
    await page
      .getByRole('combobox', { name: 'Log date' })
      .selectOption(yesterdayISO);
    await page.getByRole('button', { name: 'Save progress' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    const logs = await request.get(
      `http://localhost:8787/habit_logs/?habit_id=${created.id}`,
      { headers },
    );
    expect((await logs.json()).data.logs).toContainEqual(
      expect.objectContaining({ date: yesterdayISO, goalLevel: 'A' }),
    );
    await expect(
      page.getByRole('img', { name: `${todayISO}: Goal A` }),
    ).toBeVisible();
    if (yesterday.getUTCFullYear() === year) {
      await expect(
        page.getByRole('img', { name: `${yesterdayISO}: Goal A` }),
      ).toBeVisible();
    }
    await expect(page.getByText('2-day streak')).toBeVisible();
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
    if (lastMonth.getUTCFullYear() === year) {
      await expect(
        page.getByRole('img', { name: `${lastMonthISO}: Goal A` }),
      ).toBeVisible();
    }

    const removed = await request.delete(
      `http://localhost:8787/goals/${savedGoal.id}`,
      { headers },
    );
    expect(removed.ok()).toBeTruthy();
    const duplicate = await request.post('http://localhost:8787/habit_logs/', {
      headers,
      data: { habitId: created.id, goalLevel: 'B', date: yesterdayISO },
    });
    expect(duplicate.status()).toBe(409);
    expect((await duplicate.json()).error).toContain('Recorded level: A.');
  } finally {
    await browserContext.close();
  }
});
