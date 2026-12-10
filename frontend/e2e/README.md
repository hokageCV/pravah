# E2E tests

Prerequisites: Docker daemon, Node 22+, pnpm, and Playwright Chromium.

```sh
pnpm --dir backend install --frozen-lockfile
pnpm --dir frontend install --frozen-lockfile
pnpm --dir frontend exec playwright install chromium
pnpm --dir frontend test:e2e
```

Use `pnpm --dir frontend test:e2e --headed` to watch the browser; headless
remains the default.
To slow actions while watching, pass milliseconds per action:
`pnpm --dir frontend test:e2e --headed --slow-mo=250`.
`--slow-mo` is optional; without it, tests run at normal speed.

The command creates a fresh, run-owned Docker volume for libSQL, applies the
checked-in migrations, starts Wrangler and Vite on loopback, and removes the
services and volume on completion. Ports 8080, 8787, and 3001 must be free.
No external database, API key, or mail service is needed for these tests.
Password recovery is not covered yet.
The history test backdates its own habit in the run-owned database; this
fixture refuses to run outside the E2E runner.
See [coverage.md](coverage.md) for the feature inventory, covered journeys,
and remaining limits.

Failure screenshots and traces are in `frontend/test-results/`. Traces contain
test credentials and tokens; do not publish them publicly.
