# Read-only coach on the habit page

Deploy the Worker first. The UI hides the coach if `GET /agent/access`
omits `available` or returns false. No schema migration is required.
Switch off `AGENT_ENABLED` to block new model calls. Run management remains
available to the authenticated owner through the [Phase 5 API](agent-phase-5.md#client-flow).

Each submission sends one owned, active habit ID, the trimmed question,
consent and the current disclosure version. The browser keeps the request
key and serialized input in component memory. Leaving the habit page or
reloading it loses the ability to retry or manage that run in the UI.
It does not delete the server record. Saved runs expire after 24 hours;
the scheduled pruning job removes expired records.

For a dropped response, use **Retry analysis**. A `202` schedules at most
three automatic retries, each honoring `Retry-After`. A conflict (`409`)
or expiry (`410`) ends recovery. An analysis with different input needs
a new key and fresh consent. Cancellation and deletion stop client retries
immediately, even if the management response is lost.

## Local checks

```sh
pnpm --dir backend test:agent-access
pnpm --dir backend test:agent
pnpm --dir backend test:agent-runs
pnpm --dir frontend test:e2e coach.spec.ts profile.spec.ts
node --test frontend/e2e/agent-privacy.test.mjs
```

The disposable Worker uses a synthetic key and a daily cap of one
microdollar, below the minimum reservation. The browser can therefore
exercise a real saved `429` factual summary without contacting OpenAI.
The test drops the first HTTP response after the Worker finishes. It
checks the same request body, key and run ID on replay and counts database
rows for that user. Playwright supplies synthetic responses for model
output and timing cases.

The browser checks PostHog's `ph-no-capture` boundary and Sentry's DOM
breadcrumb filter. The network tests cover `/agent` exclusions. Analytics
and error-reporting credentials are empty during browser tests; these
checks do not inspect a live vendor session. Keep local Playwright traces
private because they can contain synthetic credentials and request bodies.

## Results

All 18 Chromium tests passed locally. All eight coach cases passed again
after adding checks for a new key after deletion and for retrying failed
management requests. The double submission created one run. After replay
and deletion the database contained zero runs, reservations, goals or logs
for the test account. A new submission required consent again.

Mobile viewport checks covered the 3 vs. 6 comparison and delayed retry.
Desktop checks covered sparse history, expiry, conflicts and lost responses.
The backend agent, access, recovery and ownership fixtures passed, as did
both TypeScript checks, the network privacy test and the frontend build.

### Live browser smoke test — December 23, 2026

A separate disposable local Worker used `gpt-6-luna`, a $0.003 daily
cap and a synthetic approved account with nine logged dates. The workout
question returned a model-assisted comparison of 3 vs. 6 logged days.
Playwright dropped the response after the Worker had finished. Retrying
returned the same response bytes. Both checks found one run and two
reservations in total. Deletion left zero runs, nine logs and zero goals.
The test database and temporary Worker configuration were removed.
