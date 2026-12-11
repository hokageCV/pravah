import { expect, test } from '@playwright/test';
import { account, context, habit, login } from './helpers';

test('three goal levels, duplicate progress, goal removal and habit deletion', async ({
  browser,
  request,
}) => {
  const user = await account(request);
  const first = await habit(request, user.token);
  const second = await habit(request, user.token);
  const today = new Date().toISOString().slice(0, 10);
  const browserContext = await context(browser);
  try {
    const page = await browserContext.newPage();
    await login(page, user.email, user.password);
    await page.getByRole('link', { name: first.name }).click();
    for (const level of ['A', 'B', 'C']) {
      if (level !== 'A')
        await page.getByRole('button', { name: 'Manage' }).click();
      await page
        .getByRole('link', {
          name: level === 'A' ? 'Set first goal' : '+ Create Goal',
        })
        .click();
      await page.getByRole('combobox', { name: 'Value' }).selectOption(level);
      await page
        .getByRole('textbox', { name: 'Description' })
        .fill(`Goal ${level} task`);
      await page.getByRole('button', { name: 'Save Goal' }).click();
      await expect(page.getByText(`Goal ${level} task`)).toBeVisible();
    }
    await page.getByRole('button', { name: 'Manage' }).click();
    await expect(page.getByRole('link', { name: '+ Create Goal' })).toHaveCount(
      0,
    );

    await page.getByRole('button', { name: 'Add Progress' }).click();
    await page.getByRole('radio', { name: 'Goal C' }).check();
    await page.getByRole('button', { name: 'Save progress' }).click();
    await expect(
      page.getByRole('img', { name: `${today}: Goal C` }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Add Progress' }).click();
    await page.getByRole('radio', { name: 'Goal A' }).check();
    await page.getByRole('button', { name: 'Save progress' }).click();
    await expect(
      page.getByText('You have already logged this habit for today.'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(
      page.getByRole('img', { name: `${today}: Goal C` }),
    ).toBeVisible();

    page.once('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'Delete goal B' }).click();
    await expect(page.getByText('Goal B task')).toHaveCount(0);
    await expect(
      page.getByRole('link', { name: '+ Create Goal' }),
    ).toBeVisible();

    page.once('dialog', (dialog) => dialog.accept());
    await page.getByLabel('Habit actions').click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByRole('link', { name: first.name })).toHaveCount(0);
    await expect(page.getByRole('link', { name: second.name })).toBeVisible();

    await page.reload();
    await expect(page.getByRole('link', { name: first.name })).toHaveCount(0);
    await expect(page.getByRole('link', { name: second.name })).toBeVisible();
  } finally {
    await browserContext.close();
  }
});
