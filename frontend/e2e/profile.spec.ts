import { expect, test } from '@playwright/test';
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
    ).toBeVisible();
    if (await page.getByLabel('Daily reminder time').isVisible()) {
      await page.getByLabel('Daily reminder time').fill('09:30');
      await expect(page.getByText('Current: 9:30 AM')).toBeVisible();
      await page.reload();
      await expect(page.getByLabel('Daily reminder time')).toHaveValue('09:30');
    }
    await page.getByRole('button', { name: 'Switch to dark mode' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.reload();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.getByRole('button', { name: 'Switch to light mode' }).click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    await page.goto('/about');
    await expect(
      page.getByRole('heading', { name: 'The Pravah Method' }),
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
