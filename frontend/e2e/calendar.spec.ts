import { expect, test } from '@playwright/test';
import type { Log } from '../src/types';
import { seedInactiveHabit } from './fixtures';
import { account, context, habit, login } from './helpers';

test('a December 31 backfill refreshes the January 1 streak and previous-year graph', async ({
  browser,
  request,
}) => {
  const user = await account(request);
  const created = await habit(request, user.token);
  const january1 = '2030-01-01';
  const december31 = '2029-12-31';
  await seedInactiveHabit(created.id, '2029-12-01T00:00:00.000Z');
  const goal = await request.post('http://localhost:8787/goals/', {
    headers: { Authorization: `Bearer ${user.token}` },
    data: { habitId: created.id, level: 'A', description: 'Read a chapter' },
  });
  expect(goal.status()).toBe(201);

  const browserContext = await context(browser);
  try {
    const page = await browserContext.newPage();
    await page.clock.setFixedTime(new Date(`${january1}T12:00:00.000Z`));
    const logs: Log[] = [
      {
        id: 1,
        habitId: created.id,
        date: january1,
        goalLevel: 'A',
        createdAt: null,
        updatedAt: null,
      },
    ];
    // The browser clock is fixed; stub the Worker responses that depend on UTC today.
    await page.route(/\/habit_logs\/?(?:\?.*)?$/, async (route) => {
      const request = route.request();
      if (request.method() === 'POST') {
        expect(request.postDataJSON()).toEqual({
          habitId: created.id,
          goalLevel: 'A',
          date: december31,
        });
        const log = { ...logs[0], id: 2, date: december31 };
        logs.push(log);
        await route.fulfill({ status: 201, json: { data: log } });
        return;
      }

      const year = new URL(request.url()).searchParams.get('year');
      await route.fulfill({
        json: {
          data: {
            logs: logs.filter((log) => log.date.slice(0, 4) === year),
            streakInfo: {
              currentStreak: logs.length,
              longestStreak: logs.length,
            },
          },
        },
      });
    });

    await login(page, user.email, user.password);
    await page.getByRole('link', { name: created.name }).click();
    await expect(page.getByText('1-day streak')).toBeVisible();
    await page.getByRole('link', { name: 'View all years' }).click();
    const previousYear = page.getByRole('region', { name: '2029 activity' });
    await expect(
      previousYear.getByText('No progress recorded yet.'),
    ).toBeVisible();
    await page.getByRole('link', { name: 'Back to habit' }).click();

    await page.getByRole('button', { name: 'Add Progress' }).click();
    await page
      .getByRole('combobox', { name: 'Log date' })
      .selectOption(december31);
    await page.getByRole('button', { name: 'Save progress' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByText('2-day streak')).toBeVisible();

    await page.getByRole('link', { name: 'View all years' }).click();
    await expect(
      previousYear.getByRole('img', { name: `${december31}: Goal A` }),
    ).toBeVisible();
  } finally {
    await browserContext.close();
  }
});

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
