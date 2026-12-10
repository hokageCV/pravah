import { expect, test } from '@playwright/test';
import { account, context, habit, login } from './helpers';

test('invalid login, logout, and switching accounts isolate habits', async ({
  browser,
  request,
}) => {
  const firstUser = await account(request);
  const secondUser = await account(request);
  const firstHabit = await habit(request, firstUser.token);
  const secondHabit = await habit(request, secondUser.token);
  const browserContext = await context(browser);
  try {
    const page = await browserContext.newPage();
    await page.goto('/auth/login');
    await page.getByRole('textbox', { name: 'Email' }).fill(firstUser.email);
    await page
      .getByRole('textbox', { name: 'Password', exact: true })
      .fill('wrong-password');
    await page.getByRole('button', { name: 'Log In' }).click();
    await expect(
      page.getByText('Login failed. Please try again.'),
    ).toBeVisible();

    await login(page, firstUser.email, firstUser.password);
    await expect(
      page.getByRole('link', { name: firstHabit.name }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Log out' }).click();
    await expect(page.getByRole('heading', { name: 'Sign Up' })).toBeVisible();
    await page.goto('/');
    await expect(page).toHaveURL(/\/info/);
    await expect(page.getByRole('link', { name: firstHabit.name })).toHaveCount(
      0,
    );

    await login(page, secondUser.email, secondUser.password);
    await expect(
      page.getByRole('link', { name: secondHabit.name }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: firstHabit.name })).toHaveCount(
      0,
    );
  } finally {
    await browserContext.close();
  }
});
