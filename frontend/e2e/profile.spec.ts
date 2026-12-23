import { expect, test } from '@playwright/test';
import { seedAdmin, seedTelegramLink } from './fixtures';
import { account, context, login } from './helpers';

test('profile, appearance and information routes', async ({
  browser,
  request,
}) => {
  const user = await account(request);
  const browserContext = await context(browser);
  try {
    const page = await browserContext.newPage();
    await login(page, user.email, user.password);
    await page.goto('/profile');
    await expect(page.getByRole('main', { name: 'Profile' })).toContainText(
      user.email,
    );
    await expect(page.getByRole('main', { name: 'Profile' })).toContainText(
      `U${user.username.slice(1)}`,
    );
    await expect(
      page.getByRole('heading', { name: 'Notifications' }),
    ).toHaveCount(0);
    await page.getByRole('button', { name: 'Switch to dark mode' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.reload();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.getByRole('button', { name: 'Switch to light mode' }).click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    await page.goto('/about');
    await expect(
      page.getByRole('heading', { name: 'About Pravah' }),
    ).toBeVisible();
    const visitor = await context(browser);
    try {
      const visitorPage = await visitor.newPage();
      await visitorPage.goto('http://localhost:3001/info');
      await expect(
        visitorPage.getByRole('heading', {
          name: 'Make room for small habits.',
        }),
      ).toBeVisible();
    } finally {
      await visitor.close();
    }
  } finally {
    await browserContext.close();
  }
});

test('coach access requires manual review for each request', async ({
  browser,
  request,
}) => {
  const user = await account(request);
  const admin = await account(request);
  await seedAdmin(admin.email);
  const memberContext = await context(browser);
  const adminContext = await context(browser);
  try {
    const member = await memberContext.newPage();
    const reviewer = await adminContext.newPage();
    await login(member, user.email, user.password);
    await member.setViewportSize({ width: 390, height: 844 });
    await member.goto('/profile');
    const coach = member.getByRole('region', { name: 'Habit coach' });
    async function apply() {
      await coach.getByText(/Review privacy details/).click();
      await coach.getByRole('button', { name: 'Request access' }).click();
      await expect(coach).toContainText('pending admin review');
      await expect(coach.getByText('Manage coach access')).toHaveCount(0);
    }
    await apply();
    await login(reviewer, admin.email, admin.password);
    await reviewer.goto('/profile');
    const panel = reviewer.getByRole('region', { name: 'Habit coach' });
    const row = panel.getByRole('listitem').filter({ hasText: user.email });
    await expect(row).toContainText(user.username);
    await expect(row).toContainText('Email unverified');
    await row.getByRole('button', { name: 'Reject' }).click();
    await expect(row).toHaveCount(0);
    const refresh = coach.getByRole('button', { name: 'Refresh' });
    await refresh.click();
    await expect(coach).toContainText('declined');
    await apply();
    await panel.getByRole('button', { name: 'Refresh' }).click();
    await row.getByRole('button', { name: 'Approve' }).click();
    await expect(row).toHaveCount(0);
    await refresh.click();
    await expect(coach).toContainText('was approved');
    await panel.getByRole('button', { name: 'Approved' }).click();
    await row.getByRole('button', { name: 'Revoke' }).click();
    await expect(row).toHaveCount(0);
    await refresh.click();
    await expect(coach).toContainText('was revoked');
  } finally {
    await memberContext.close();
    await adminContext.close();
  }
});

test('save and disable Telegram reminders in the profile', async ({
  browser,
  request,
}) => {
  const user = await account(request);
  const endpoint = 'http://localhost:8787/telegram/link';
  const headers = { Authorization: `Bearer ${user.token}` };
  const valid = { reminder: { time: '09:37', timeZone: 'Asia/Kathmandu' } };
  const unlinked = await request.patch(endpoint, { headers, data: valid });
  expect(unlinked.status()).toBe(409);
  await seedTelegramLink(user.email);
  const invalid = await request.patch(endpoint, {
    headers,
    data: { reminder: { time: '09:37', timeZone: 'Unknown/Zone' } },
  });
  expect(invalid.status()).toBe(400);

  const browserContext = await context(browser, 'Asia/Kathmandu');
  try {
    const page = await browserContext.newPage();
    await login(page, user.email, user.password);
    await page.goto('/profile');
    const telegram = page.getByRole('region', { name: 'Telegram' });
    await expect(
      telegram.getByText('Connected', { exact: true }),
    ).toBeVisible();
    await expect(page.getByText('Notifications', { exact: true })).toHaveCount(
      0,
    );
    await expect(
      page.getByText('Daily reminders', { exact: true }),
    ).toHaveCount(0);
    const enabled = telegram.getByRole('checkbox', {
      name: 'Enable daily reminder',
    });
    const time = telegram.getByLabel('Reminder time', { exact: true });
    const save = telegram.getByRole('button', { name: 'Save reminder' });

    await expect(enabled).not.toBeChecked();
    await expect(time).toBeDisabled();
    await expect(
      telegram.getByText(/Time zone: Asia\/Kath?mandu/),
    ).toBeVisible();
    await enabled.check();
    await time.fill('09:37');
    await save.click();
    await expect(telegram.getByText('Saved for 09:37 daily.')).toBeVisible();

    await page.reload();
    await expect(enabled).toBeChecked();
    await expect(time).toHaveValue('09:37');
    await enabled.uncheck();
    await save.click();
    await expect(telegram.getByText('Reminder is off.')).toBeVisible();
    await page.reload();
    await expect(enabled).not.toBeChecked();
    await expect(time).toBeDisabled();
  } finally {
    await browserContext.close();
  }
});
