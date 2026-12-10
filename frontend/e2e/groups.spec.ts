import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { account, context, habit, login } from './helpers';

test('a member sees only the group and habit shared with them', async ({
  browser,
  request,
}) => {
  const owner = await account(request);
  const member = await account(request);
  const outsider = await account(request);
  const shared = await habit(request, owner.token);
  const groupName = `Team ${randomUUID()}`;

  const ownerContext = await context(browser);
  try {
    const page = await ownerContext.newPage();
    await login(page, owner.email, owner.password);
    await page.getByRole('link', { name: 'Groups' }).click();
    await page.getByRole('link', { name: '+ Create Group' }).click();
    await page.getByRole('textbox', { name: 'Name' }).fill(groupName);
    await page.getByRole('button', { name: 'Save Group' }).click();
    await expect(page.getByRole('link', { name: groupName })).toBeVisible();

    await page
      .getByRole('button', { name: `Add a member to ${groupName}` })
      .click();
    await page
      .getByRole('textbox', { name: 'Search by username' })
      .fill(member.username);
    await page.getByText(member.username, { exact: true }).click();
    await page.getByRole('button', { name: 'Submit' }).click();
    await expect(
      page.getByRole('heading', { name: `Add members to ${groupName}` }),
    ).toHaveCount(0);

    await page
      .getByRole('button', { name: `Add a habit to ${groupName}` })
      .click();
    await page
      .getByRole('textbox', { name: 'Search by habit name' })
      .fill(shared.name);
    await page.getByText(shared.name, { exact: true }).click();
    await page.getByRole('button', { name: 'Submit' }).click();
    await expect(
      page.getByRole('heading', { name: `Add habits to ${groupName}` }),
    ).toHaveCount(0);
  } finally {
    await ownerContext.close();
  }

  const memberContext = await context(browser);
  try {
    const page = await memberContext.newPage();
    await login(page, member.email, member.password);
    await page.getByRole('link', { name: 'Groups' }).click();
    await page.getByRole('link', { name: groupName }).click();
    await expect(page.getByRole('heading', { name: groupName })).toBeVisible();
    await expect(page.getByText(shared.name)).toBeVisible();
  } finally {
    await memberContext.close();
  }

  const outsiderContext = await context(browser);
  try {
    const page = await outsiderContext.newPage();
    await login(page, outsider.email, outsider.password);
    await page.getByRole('link', { name: 'Groups' }).click();
    await expect(page.getByText('No groups found.')).toBeVisible();
    await expect(page.getByRole('link', { name: groupName })).toHaveCount(0);
  } finally {
    await outsiderContext.close();
  }
});
