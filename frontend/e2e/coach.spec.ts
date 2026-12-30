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

async function expectPrivate(locator: Locator, eventType = 'input') {
  await expect(locator).toBeVisible();
  const filtered = await locator.evaluate(async (el, type) => {
    const path = '/src/utils/agent-privacy.ts';
    const { filterAgentBreadcrumb } = await import(path);
    const event = new Event(type);
    el.dispatchEvent(event);
    const crumb = {
      category: `ui.${type}`,
      message: el.getAttribute('aria-label') ?? el.textContent,
    };
    return {
      posthogBlocked: !!el.closest('.ph-no-capture'),
      sentryBlocked: filterAgentBreadcrumb(crumb, { event }) === null,
    };
  }, eventType);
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
    await page.getByText('Show evidence', { exact: true }).click();
    await expect(page.getByText(/No eligible days/).first()).toBeVisible();
    const beforeCreation = page
      .getByRole('group', { name: 'Prior window dates' })
      .getByRole('button', { name: /The habit had not been created yet/ })
      .first();
    await beforeCreation.click();
    await expectPrivate(
      page.getByText(
        /\d{4}-\d{2}-\d{2} UTC: The habit had not been created yet\./,
      ),
    );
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
    await expect(page.getByText('Show evidence', { exact: true })).toHaveCount(
      0,
    );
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

for (const level of ['B', 'unknown'] as const) {
  test(`mobile: retry, follow-up and saved evidence with ${level} level`, async ({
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
                days: [
                  { date: '2026-10-01', level: 'A' },
                  { date: '2026-10-02', level: 'unlogged' },
                  { date: '2026-10-03', level: 'A' },
                  { date: '2026-10-04', level: 'unlogged' },
                  { date: '2026-10-05', level: 'A' },
                  { date: '2026-10-06', level: 'unlogged' },
                  { date: '2026-10-07', level: 'unlogged' },
                ],
              },
              recent: {
                ...modelAnswer.facts.recent,
                daysByLevel: { A: 1, B: level === 'B' ? 1 : 0, C: 1 },
                days: [
                  { date: '2026-10-08', level: 'unlogged' },
                  { date: '2026-10-09', level },
                  { date: '2026-10-10', level: 'unlogged' },
                  { date: '2026-10-11', level: 'unlogged' },
                  { date: '2026-10-12', level: 'A' },
                  { date: '2026-10-13', level: 'C' },
                  { date: '2026-10-14', level: 'unlogged' },
                ],
              },
            },
            observation: {
              code: 'same',
              text: 'Both windows have the same number of logged days (3 each).',
            },
            scaleBack:
              level === 'unknown'
                ? undefined
                : 'Your logs shifted toward smaller versions. Your ambitious goal (A) went from 3 of 3 logged days the week before to 1 of 3 last week.',
          },
        });
      });
      await submit(page);
      await expectPrivate(
        page.getByText(
          'You logged this habit on 3 days in each of the last two weeks.',
        ),
      );
      const insight = page.getByText(
        /Your ambitious goal \(A\) went from 3 of 3/,
      );
      if (level === 'B') await expectPrivate(insight);
      else await expect(insight).toHaveCount(0);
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
      const evidenceToggle = panel.getByText('Show evidence', { exact: true });
      const priorRange = panel.getByText('2026-10-01 to 2026-10-07 UTC');
      const recentRange = panel.getByText('2026-10-08 to 2026-10-14 UTC');
      await expect(priorRange).toBeHidden();
      await expect(recentRange).toBeHidden();
      const evidenceRequests: string[] = [];
      page.on('request', (req) => evidenceRequests.push(req.url()));
      await expectPrivate(evidenceToggle, 'click');
      await evidenceToggle.click();
      await expectPrivate(priorRange);
      await expectPrivate(recentRange);
      await expect(
        panel.getByText('3 of 7 eligible days logged · A: 3 · B: 0 · C: 0'),
      ).toBeVisible();
      await expect(
        panel.getByText(
          `3 of 7 eligible days logged · A: 1 · B: ${level === 'B' ? 1 : 0} · C: 1`,
        ),
      ).toBeVisible();
      await expect(
        panel.getByText(/Dates outside those windows aren’t included/),
      ).toBeVisible();
      const priorDates = panel.getByRole('group', {
        name: 'Prior window dates',
      });
      const recentDates = panel.getByRole('group', {
        name: 'Recent window dates',
      });
      await expect(priorDates.getByRole('button')).toHaveCount(7);
      await expect(recentDates.getByRole('button')).toHaveCount(7);
      await expect(
        panel.getByRole('button', { name: /2026-10-15|Thursday/ }),
      ).toHaveCount(0);
      const levelA = priorDates.getByRole('button', {
        name: '2026-10-01 UTC: Logged at level A',
      });
      await expectPrivate(levelA, 'click');
      await levelA.click();
      await expect(levelA).toHaveAttribute('aria-pressed', 'true');
      await expectPrivate(
        panel.getByText('2026-10-01 UTC: Logged at level A.'),
      );
      const label =
        level === 'B'
          ? 'Logged at level B'
          : 'Logged, but the level is unknown';
      const selectedDate = recentDates.getByRole('button', {
        name: `2026-10-09 UTC: ${label}`,
      });
      await selectedDate.focus();
      await selectedDate.press('Enter');
      await expect(levelA).toHaveAttribute('aria-pressed', 'false');
      await expect(selectedDate).toHaveAttribute('aria-pressed', 'true');
      await expectPrivate(panel.getByText(`2026-10-09 UTC: ${label}.`));
      await recentDates
        .getByRole('button', { name: '2026-10-14 UTC: No log recorded' })
        .click();
      await expectPrivate(panel.getByText('2026-10-14 UTC: No log recorded.'));
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await evidenceToggle.click();
      await expect(priorRange).toBeHidden();
      expect(evidenceRequests).toEqual([]);
      expect(calls).toHaveLength(2);
      const storage = await page.evaluate(() =>
        JSON.stringify([localStorage, sessionStorage, location.href]),
      );
      for (const value of [workout, calls[0].key, comparison, '2026-10-14'])
        expect(storage).not.toContain(value);
    } finally {
      await session.close();
    }
  });
}

test('legacy factual fallback shows saved totals without selectable dates', async ({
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
    await page.getByRole('link', { name: selected.name }).click();
    let calls = 0;
    await page.route('**/agent/analysis', (route) => {
      calls++;
      return route.fulfill({
        status: 429,
        json: { ...modelAnswer, source: 'facts', clarification: null },
      });
    });
    await submit(page);
    await page.getByText('Show evidence', { exact: true }).click();
    await expect(page.getByText('2026-10-01 to 2026-10-07 UTC')).toBeVisible();
    await expect(
      page.getByText('6 of 7 eligible days logged · A: 4 · B: 2 · C: 0'),
    ).toBeVisible();
    const unavailable = page.getByText(
      'Day-level evidence wasn’t saved for this window.',
    );
    await expect(unavailable).toHaveCount(2);
    await expect(unavailable.first()).toBeVisible();
    await expect(unavailable.last()).toBeVisible();
    await expect(page.getByRole('group', { name: /window dates/ })).toHaveCount(
      0,
    );
    expect(calls).toBe(1);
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
