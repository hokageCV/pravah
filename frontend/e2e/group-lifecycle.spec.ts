import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';
import { account, context, habit, login } from './helpers';

async function addMember(page: Page, group: string, username: string) {
  await page.getByRole('button', { name: `Add a member to ${group}` }).click();
  await page
    .getByRole('textbox', { name: 'Search by username' })
    .fill(username);
  await page.getByText(username, { exact: true }).click();
  await page.getByRole('button', { name: 'Submit' }).click();
  await expect(
    page.getByRole('heading', { name: `Add members to ${group}` }),
  ).toHaveCount(0);
}

async function shareHabit(page: Page, group: string, name: string) {
  await page.getByRole('button', { name: `Add a habit to ${group}` }).click();
  await page.getByRole('textbox', { name: 'Search by habit name' }).fill(name);
  await page.getByText(name, { exact: true }).click();
  await page.getByRole('button', { name: 'Submit' }).click();
  await expect(
    page.getByRole('heading', { name: `Add habits to ${group}` }),
  ).toHaveCount(0);
}

test('three members see another member’s new progress; unsharing and deletion propagate', async ({
  browser,
  request,
}) => {
  test.setTimeout(90_000);
  const owner = await account(request);
  const alice = await account(request);
  const bob = await account(request);
  const outsider = await account(request);
  const aliceHabit = await habit(request, alice.token);
  const bobHabit = await habit(request, bob.token);
  const group = `Team ${randomUUID()}`;
  const today = new Date().toISOString().slice(0, 10);
  const ownerContext = await context(browser);
  const aliceContext = await context(browser);
  const bobContext = await context(browser);
  const outsiderContext = await context(browser);

  try {
    const ownerPage = await ownerContext.newPage();
    await login(ownerPage, owner.email, owner.password);
    await ownerPage.getByRole('link', { name: 'Groups' }).click();
    await ownerPage.getByRole('link', { name: '+ Create Group' }).click();
    await ownerPage.getByRole('textbox', { name: 'Name' }).fill(group);
    await ownerPage.getByRole('button', { name: 'Save Group' }).click();
    await expect(ownerPage.getByRole('link', { name: group })).toBeVisible();
    await addMember(ownerPage, group, alice.username);
    await addMember(ownerPage, group, bob.username);

    const alicePage = await aliceContext.newPage();
    await login(alicePage, alice.email, alice.password);
    await alicePage.getByRole('link', { name: 'Groups' }).click();
    await expect(alicePage.getByRole('link', { name: group })).toBeVisible();
    await shareHabit(alicePage, group, aliceHabit.name);

    const bobPage = await bobContext.newPage();
    await login(bobPage, bob.email, bob.password);
    await bobPage.getByRole('link', { name: 'Groups' }).click();
    await expect(bobPage.getByRole('link', { name: group })).toBeVisible();
    await shareHabit(bobPage, group, bobHabit.name);

    await alicePage.getByRole('link', { name: 'Home' }).click();
    await alicePage.getByRole('link', { name: aliceHabit.name }).click();
    await alicePage.getByRole('link', { name: 'Set first goal' }).click();
    await alicePage.getByRole('combobox', { name: 'Value' }).selectOption('A');
    await alicePage
      .getByRole('textbox', { name: 'Description' })
      .fill('Shared progress');
    await alicePage.getByRole('button', { name: 'Save Goal' }).click();
    await alicePage.getByRole('button', { name: 'Add Progress' }).click();
    await alicePage.getByRole('button', { name: 'Save progress' }).click();
    await expect(
      alicePage.getByRole('img', { name: `${today}: Goal A` }),
    ).toBeVisible();

    // A fresh navigation forces the shared activity and leaderboard to be fetched
    // after Alice's update, rather than relying on another member's local cache.
    await bobPage.getByRole('link', { name: group }).click();
    const aliceCard = bobPage.getByRole('article').filter({
      has: bobPage.getByRole('heading', {
        name: `U${alice.username.slice(1)}`,
        exact: true,
      }),
    });
    await expect(aliceCard.getByText(aliceHabit.name)).toBeVisible();
    await expect(
      aliceCard.getByRole('img', { name: `${today}: Goal A` }),
    ).toBeVisible();
    await expect(bobPage.getByText(bobHabit.name)).toBeVisible();
    await expect(
      bobPage.getByRole('listitem').filter({ hasText: alice.username }),
    ).toContainText(/[1-9]\d* pts/);

    const outsiderPage = await outsiderContext.newPage();
    await login(outsiderPage, outsider.email, outsider.password);
    await outsiderPage.getByRole('link', { name: 'Groups' }).click();
    await expect(outsiderPage.getByText('No groups found.')).toBeVisible();

    // Only Alice may remove her own shared habit.
    await expect(
      aliceCard.getByRole('button', { name: 'Delete habit' }),
    ).toHaveCount(0);
    await alicePage.getByRole('link', { name: 'Groups' }).click();
    await alicePage.getByRole('link', { name: group }).click();
    await alicePage.getByRole('button', { name: 'Delete habit' }).click();
    await alicePage
      .getByRole('button', { name: 'Delete', exact: true })
      .click();
    await expect(alicePage.getByText(aliceHabit.name)).toHaveCount(0);

    await bobPage.reload();
    await expect(bobPage.getByText(aliceHabit.name)).toHaveCount(0);
    await expect(bobPage.getByText(bobHabit.name)).toBeVisible();

    ownerPage.once('dialog', (dialog) => dialog.accept());
    await ownerPage.getByRole('button', { name: `Delete ${group}` }).click();
    await expect(ownerPage.getByRole('link', { name: group })).toHaveCount(0);
    await bobPage.goto('/groups');
    await bobPage.reload();
    await expect(bobPage.getByRole('link', { name: group })).toHaveCount(0);
  } finally {
    await Promise.all([
      ownerContext.close(),
      aliceContext.close(),
      bobContext.close(),
      outsiderContext.close(),
    ]);
  }
});
