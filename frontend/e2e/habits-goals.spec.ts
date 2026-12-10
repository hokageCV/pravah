import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { account, context, habit, login } from './helpers';

test('edits a habit and goal without changing another habit history', async ({
  browser,
  request,
}) => {
  const user = await account(request);
  const first = await habit(request, user.token);
  const other = await habit(request, user.token);
  const updatedName = `Updated ${randomUUID()}`;
  const today = new Date().toISOString().slice(0, 10);
  const browserContext = await context(browser);
  try {
    const page = await browserContext.newPage();
    await login(page, user.email, user.password);
    await page.getByRole('link', { name: first.name }).click();
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('textbox', { name: 'Name' }).fill(updatedName);
    await page.getByRole('button', { name: 'Save Habit' }).click();
    await page.getByRole('link', { name: updatedName }).click();
    await page.getByRole('link', { name: '+ Create Goal' }).click();
    await page.getByRole('combobox', { name: 'Value' }).selectOption('B');
    await page
      .getByRole('textbox', { name: 'Description' })
      .fill('Walk ten minutes');
    await page.getByRole('button', { name: 'Save Goal' }).click();
    await expect(page.getByText('Walk ten minutes')).toBeVisible();

    await page.getByRole('link', { name: 'Edit goal B' }).click();
    await page
      .getByRole('textbox', { name: 'Description' })
      .fill('Walk twenty minutes');
    await page.getByRole('button', { name: 'Save Goal' }).click();
    await expect(page.getByText('Walk twenty minutes')).toBeVisible();

    await page.getByRole('button', { name: 'Add Progress' }).click();
    await page.getByRole('radio', { name: 'Goal B' }).check();
    await page.getByRole('button', { name: 'Submit' }).click();
    await expect(
      page.getByRole('img', { name: `${today}: Goal B` }),
    ).toBeVisible();

    await page.getByRole('link', { name: '← All habits' }).click();
    await page.getByRole('link', { name: other.name }).click();
    await expect(page.getByText('No progress recorded yet.')).toBeVisible();
  } finally {
    await browserContext.close();
  }
});
