import { expect, test } from '@playwright/test';
import { account, context, habit, login } from './helpers';

test('the habit coach requires approval and fresh consent for an edited question', async ({
  browser,
  request,
}) => {
  const user = await account(request);
  const workout = await habit(request, user.token, 'Workouts');
  const browserContext = await context(browser);
  try {
    const page = await browserContext.newPage();
    await login(page, user.email, user.password);
    await page.setViewportSize({ width: 390, height: 844 });
    const entryPoint = page.getByRole('button', { name: 'Habit coach' });
    const path = `/habits/${workout.id}`;
    const [access] = await Promise.all([
      page.waitForResponse('**/agent/access'),
      page.goto(path),
    ]);
    expect(await access.json()).toMatchObject({ status: 'none' });
    await expect(entryPoint).toHaveCount(0);

    let available = false;
    await page.route('**/agent/access', (route) =>
      route.fulfill({
        json: { status: 'approved', isAdmin: false, available },
      }),
    );
    await Promise.all([page.waitForResponse('**/agent/access'), page.reload()]);
    await expect(entryPoint).toHaveCount(0);
    available = true;
    await page.reload();
    const [disclosure] = await Promise.all([
      page.waitForResponse('**/agent/disclosure'),
      entryPoint.click(),
    ]);
    expect(disclosure.ok()).toBe(true);

    const panel = page.getByRole('region', {
      name: 'Review a habit with the coach',
    });
    const question = panel.getByRole('textbox', { name: 'Your question' });
    const consent = panel.getByRole('checkbox', { name: /I agree/ });
    const submit = panel.getByRole('button', { name: 'Analyze habit' });
    await expect(panel).toContainText('Selected habit: Workouts');
    await expect(
      page.locator('.ph-no-capture[data-sentry-block]').getByRole('region', {
        name: 'Review a habit with the coach',
      }),
    ).toBeVisible();
    await expect(panel.getByText('What OpenAI receives')).toBeVisible();
    await expect(question).toHaveValue(/workouts lately/);
    await expect(consent).not.toBeChecked();
    await expect(submit).toBeDisabled();
    await consent.check();
    await expect(submit).toBeEnabled();
    await question.fill('How did my workouts change?');
    await expect(consent).not.toBeChecked();
    await consent.check();
    await entryPoint.click();

    await page.setViewportSize({ width: 1280, height: 800 });
    await entryPoint.click();
    await expect(consent).not.toBeChecked();
    await expect(question).toHaveValue(/workouts lately/);
    await expect(submit).toBeDisabled();
  } finally {
    await browserContext.close();
  }
});
