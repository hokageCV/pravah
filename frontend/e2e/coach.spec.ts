import { expect, type Locator, type Page, test } from '@playwright/test';
import { approveCoach, coachCounts } from './fixtures';
import { account, context, habit, login } from './helpers';

const workout =
  "I've been struggling to stay consistent with workouts lately. What should I change?";

const modelAnswer = {
  source: 'model',
  facts: {
    prior: {
      from: '2026-10-01',
      through: '2026-10-07',
      eligibleDays: 7,
      partialHistory: false,
      loggedDays: 6,
      daysByLevel: { A: 4, B: 2, C: 0 },
    },
    recent: {
      from: '2026-10-08',
      through: '2026-10-14',
      eligibleDays: 7,
      partialHistory: false,
      loggedDays: 3,
      daysByLevel: { A: 1, B: 1, C: 1 },
    },
  },
  observation: {
    code: 'fewer',
    text: '3 fewer logged days in the recent window (3 vs. 6).',
    evidence: ['prior', 'recent'],
  },
  limitation: 'Unlogged days do not establish missed workouts.',
  clarification: 'How many days per week did you plan to do this habit?',
};

async function expectPrivate(locator: Locator) {
  await expect(locator).toBeVisible();
  const filtered = await locator.evaluate(async (el) => {
    const path = '/src/utils/agent-privacy.ts';
    const { filterAgentBreadcrumb } = await import(path);
    const event = new Event('input');
    el.dispatchEvent(event);
    const crumb = { category: 'ui.input', message: el.textContent };
    return {
      posthogBlocked: !!el.closest('.ph-no-capture'),
      sentryBlocked: filterAgentBreadcrumb(crumb, { event }) === null,
    };
  });
  expect(filtered).toEqual({ posthogBlocked: true, sentryBlocked: true });
}

async function submit(page: Page) {
  await page.getByRole('button', { name: 'Habit coach' }).click();
  const question = page.getByLabel('Your question');
  await expectPrivate(question);
  await question.fill(workout);
  await page.getByRole('checkbox', { name: /I agree/ }).check();
  const button = page.getByRole('button', { name: 'Analyze habit' });
  await expect(button).toBeEnabled();
  // Two synchronous submissions before the first response.
  await button.evaluate((el) => {
    const form = el.closest('form');
    if (!form) throw new Error('Missing analysis form');
    form.requestSubmit();
    form.requestSubmit();
  });
}

for (const status of [409, 410]) {
  test(`HTTP ${status} stops recovery without submitting another analysis`, async ({
    browser,
    request,
  }) => {
    const user = await account(request);
    const selected = await habit(request, user.token);
    await approveCoach(user.email);
    const session = await context(browser);
    try {
      const page = await session.newPage();
      await login(page, user.email, user.password);
      let calls = 0;
      await page.route('**/agent/analysis', (route) => {
        calls++;
        return route.fulfill({ status, json: { error: 'private error' } });
      });
      await page.getByRole('link', { name: selected.name }).click();
      await submit(page);
      await expect(page.getByRole('alert')).toContainText(
        status === 409 ? /no longer be resumed/ : /expired/,
      );
      await expect(
        page.getByRole('button', { name: 'Retry analysis' }),
      ).toHaveCount(0);
      expect(calls).toBe(1);
    } finally {
      await session.close();
    }
  });
}

test('one saved run survives a lost response and is deleted by its owner', async ({
  browser,
  request,
}) => {
  const user = await account(request);
  const selected = await habit(request, user.token, 'Private workout');
  await approveCoach(user.email);
  const session = await context(browser);
  try {
    const page = await session.newPage();
    await login(page, user.email, user.password);
    const link = page.getByRole('link', { name: selected.name });
    await expectPrivate(link);
    await link.click();
    await expectPrivate(
      page.getByRole('heading', { name: selected.name, exact: true }),
    );

    const submissions: { key: string; body: string | null; run: string }[] = [];
    await page.route('**/agent/analysis', async (route) => {
      const req = route.request();
      if (req.method() !== 'POST') return route.continue();
      // Let the real Worker commit before losing the response.
      const response = await route.fetch();
      submissions.push({
        key: req.headers()['idempotency-key'],
        body: req.postData(),
        run: response.headers()['x-agent-run-id'],
      });
      if (submissions.length === 1) return route.abort('connectionreset');
      await route.fulfill({ response });
    });
    await submit(page);
    const retry = page.getByRole('button', { name: 'Retry analysis' });
    await expect(retry).toBeVisible();
    expect(submissions).toHaveLength(1);
    await retry.click();
    const summary = page.getByText(
      'This habit is too new to compare two full weeks.',
    );
    await expectPrivate(summary);
    await expectPrivate(
      page.getByText('Were there days you did this habit but did not log it?'),
    );
    const yes = page.getByRole('button', { name: 'Yes', exact: true });
    const no = page.getByRole('button', { name: 'No', exact: true });
    await yes.click();
    const missedLogs = page.getByText(
      'Your logs undercount how often you did this habit.',
    );
    await expectPrivate(missedLogs);
    await expect(yes).toHaveAttribute('aria-pressed', 'true');
    await no.click();
    const keptLogs = page.getByText(
      'Your logs reflect how often you did this habit.',
    );
    await expect(keptLogs).toBeVisible();
    await expect(yes).toHaveAttribute('aria-pressed', 'false');
    expect(submissions).toHaveLength(2);
    expect(submissions[0].key).toBeTruthy();
    expect(submissions[0].run).toBeTruthy();
    expect(submissions[1]).toEqual(submissions[0]);
    expect(JSON.parse(submissions[0].body ?? 'null')).toEqual({
      question: workout,
      habitId: selected.id,
      consent: true,
      disclosureVersion: expect.any(String),
    });
    const empty = { runs: 0, reservations: 0, goals: 0, logs: 0 };
    expect(await coachCounts(user.email)).toEqual({ ...empty, runs: 1 });
    const deleted = page.waitForResponse(
      (response) =>
        response.request().method() === 'DELETE' &&
        response.url().endsWith('/agent/analysis'),
    );
    await page.getByRole('button', { name: 'Delete analysis' }).click();
    expect((await deleted).status()).toBe(204);
    await expect(summary).toHaveCount(0);
    expect(await coachCounts(user.email)).toEqual(empty);
    await page.getByRole('button', { name: 'New analysis' }).click();
    const consent = page.getByRole('checkbox', { name: /I agree/ });
    await expect(consent).not.toBeChecked();
    const analyze = page.getByRole('button', { name: 'Analyze habit' });
    await expect(analyze).toBeDisabled();
    await consent.check();
    await analyze.click();
    await expect(summary).toBeVisible();
    await expect(no).toHaveAttribute('aria-pressed', 'false');
    await expect(keptLogs).toHaveCount(0);
    expect(submissions).toHaveLength(3);
    expect(submissions[2].key).not.toEqual(submissions[0].key);
    expect(submissions[2].run).not.toEqual(submissions[0].run);
  } finally {
    await session.close();
  }
});

test('mobile: pending analysis respects Retry-After and accepts a local follow-up', async ({
  browser,
  request,
}) => {
  const user = await account(request);
  const selected = await habit(request, user.token);
  await approveCoach(user.email);
  const session = await context(browser);
  try {
    const page = await session.newPage();
    await page.setViewportSize({ width: 375, height: 812 });
    await login(page, user.email, user.password);
    await page.getByRole('link', { name: selected.name }).click();
    const calls: { time: number; key: string; body: string | null }[] = [];
    await page.route('**/agent/analysis', (route) => {
      const req = route.request();
      calls.push({
        time: Date.now(),
        key: req.headers()['idempotency-key'],
        body: req.postData(),
      });
      if (calls.length === 1)
        return route.fulfill({
          status: 202,
          headers: {
            'Retry-After': '2',
            'Access-Control-Expose-Headers': 'Retry-After',
          },
          json: { status: 'pending' },
        });
      return route.fulfill({
        json: {
          ...modelAnswer,
          facts: {
            ...modelAnswer.facts,
            prior: {
              ...modelAnswer.facts.prior,
              loggedDays: 3,
              daysByLevel: { A: 3, B: 0, C: 0 },
            },
          },
          observation: {
            code: 'same',
            text: 'Both windows have the same number of logged days (3 each).',
          },
          scaleBack:
            'Your logs shifted toward smaller versions. Your ambitious goal (A) went from 3 of 3 logged days the week before to 1 of 3 last week.',
        },
      });
    });
    await submit(page);
    await expectPrivate(
      page.getByText(
        'You logged this habit on 3 days in each of the last two weeks.',
      ),
    );
    await expectPrivate(
      page.getByText(/Your ambitious goal \(A\) went from 3 of 3/),
    );
    expect(calls).toHaveLength(2);
    expect(calls[1].time - calls[0].time).toBeGreaterThanOrEqual(1950);
    expect(calls[1].key).toEqual(calls[0].key);
    expect(calls[1].body).toEqual(calls[0].body);
    const plan = page.getByRole('combobox', {
      name: 'How many days did you plan to do this habit last week?',
    });
    await expectPrivate(plan);
    await plan.selectOption('4');
    const comparison = 'Last week, you logged 1 fewer day than planned.';
    await expectPrivate(page.getByText(comparison));
    await plan.selectOption('3');
    await expect(
      page.getByText('You logged as many days as you planned last week.'),
    ).toBeVisible();
    await plan.selectOption('0');
    await expect(
      page.getByText('Last week, you logged 3 more days than planned.'),
    ).toBeVisible();
    expect(calls).toHaveLength(2);
    const panel = page.getByRole('region', {
      name: 'Review a habit with the coach',
    });
    await expect(panel).not.toContainText(
      /UTC|Level [ABC]:|Model-assisted|Evidence limits|Clarification:/,
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const storage = await page.evaluate(() =>
      JSON.stringify([localStorage, sessionStorage, location.href]),
    );
    for (const value of [workout, calls[0].key, comparison])
      expect(storage).not.toContain(value);
  } finally {
    await session.close();
  }
});

test('a lost response cannot be replayed after the local retention window', async ({
  browser,
  request,
}) => {
  const user = await account(request);
  const selected = await habit(request, user.token);
  await approveCoach(user.email);
  const session = await context(browser);
  try {
    const page = await session.newPage();
    await page.clock.install();
    await login(page, user.email, user.password);
    await page.getByRole('link', { name: selected.name }).click();
    let calls = 0;
    await page.route('**/agent/analysis', (route) => {
      calls++;
      return route.abort('connectionreset');
    });
    await submit(page);
    const retry = page.getByRole('button', { name: 'Retry analysis' });
    await expect(retry).toBeVisible();
    await page.clock.fastForward(86_401_000);
    await expect(page.getByRole('alert')).toContainText(/expired/);
    await expect(retry).toHaveCount(0);
    expect(calls).toBe(1);
  } finally {
    await session.close();
  }
});

for (const action of ['Cancel', 'Delete']) {
  test(`${action} stops pending retries even when the first management response is lost`, async ({
    browser,
    request,
  }) => {
    const user = await account(request);
    const selected = await habit(request, user.token);
    await approveCoach(user.email);
    const session = await context(browser);
    try {
      const page = await session.newPage();
      await page.clock.install();
      await login(page, user.email, user.password);
      await page.getByRole('link', { name: selected.name }).click();
      const calls: { method: string; key: string; body: string | null }[] = [];
      await page.route(/\/agent\/analysis(?:\/cancel)?$/, (route) => {
        const req = route.request();
        calls.push({
          method: req.method(),
          key: req.headers()['idempotency-key'],
          body: req.postData(),
        });
        if (req.method() === 'POST' && req.url().endsWith('/analysis'))
          return route.fulfill({
            status: 202,
            headers: {
              'Retry-After': '30',
              'Access-Control-Expose-Headers': 'Retry-After',
            },
            json: { status: 'pending' },
          });
        if (calls.length === 2) return route.abort('connectionreset');
        return route.fulfill({ status: 204 });
      });
      await submit(page);
      await expect(page.getByText(/analysis is still pending/i)).toBeVisible();
      const control = page.getByRole('button', { name: `${action} analysis` });
      await control.click();
      await expect(page.getByRole('alert')).toBeVisible();
      await page.clock.fastForward(60_000);
      expect(calls).toHaveLength(2);
      expect(calls[1]).toEqual({
        method: action === 'Cancel' ? 'POST' : 'DELETE',
        key: calls[0].key,
        body: null,
      });
      await expect(
        page.getByRole('button', { name: 'Retry analysis' }),
      ).toHaveCount(0);
      await control.click();
      await expect(
        page.getByText(
          action === 'Cancel' ? 'Analysis cancelled.' : 'Analysis deleted.',
        ),
      ).toBeVisible();
      expect(calls[2]).toEqual(calls[1]);
    } finally {
      await session.close();
    }
  });
}
