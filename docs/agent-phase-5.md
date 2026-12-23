# Read-only coach: interrupted runs

Recovery starts with an authenticated client retry. A scheduled Worker only
deletes expired data. This lets the client supply the question again without
keeping a copy in the database or initiating background calls to OpenAI.

## Owner-only pilot

The Worker compares the authenticated account with `AGENT_OWNER_USER_ID`
on every search and analysis request, including retries and completed
replays. A missing or invalid owner setting, a different account, and
`AGENT_ENABLED=false` all return `503` before looking up a habit or run.
The disclosure remains public. Run owners can still cancel and delete their
own runs after losing pilot access or while coaching is disabled.
Worker bindings are deployment settings. Turning coaching off blocks requests
served by the updated Worker; it cannot recall calls from an earlier deployment.

## Client flow

1. Show `GET /agent/disclosure` and get consent for the analysis. Follow
   [the analysis request example](agent-phase-1.md#consent-and-api) with
   `Authorization: Bearer …` and a fresh `Idempotency-Key` header. Generate
   it once with `crypto.randomUUID()` and keep it with the original input.
   Keys allow 1–128 ASCII letters, digits, periods, underscores, colons and
   hyphens. Omit the header for a one-shot analysis with no saved run.
2. If the connection drops, repeat `POST /agent/analysis` with the same
   authenticated account, key and JSON. On `202`, respect `Retry-After`
   and retry within the retention window. `X-Agent-Run-Id` identifies the
   saved run. `X-Agent-Request-Id` identifies an individual HTTP attempt.
   A completed request returns the saved response without another model call.
   A new question or changed selection requires a new key and consent.
3. To stop pending work, send `POST /agent/analysis/cancel`. To erase a run,
   send `DELETE /agent/analysis`. Both take the original `Idempotency-Key`
   and bearer token, with no body. These controls work while the coach is
   disabled. Success returns `204`; a missing or foreign key, or cancellation
   of an already terminal run, returns `404`. Stop client retries before
   deleting. Never reuse a key after deletion or expiry.

Across retries, the same run has up to four model attempts and four tool
requests. Each model attempt consumes a slot before admission. The daily
reservation is separate and precedes the provider request. A crash between
these writes can waste a slot. If a provider received a call before a crash,
recovery can repeat it using another slot and another reservation. A committed
read is reused, including when it was the first of two calls in a batch.

Each HTTP attempt has its own `AGENT_TIMEOUT_MS` deadline, with up to one
additional second to release an interrupted claim. The model and tool counts
span all attempts. A queued retry waits at least one second and respects
saved provider backoff. Each submission checks consent, the feature switch
and active habit ownership. A different input under the same key returns
`409`. An unfinished analysis also stops with `409` if its facts (including
UTC window dates) or model settings change. Expired rows return `410` until
pruned; after pruning the server cannot recognize the old key.

## Local verification

From `backend/`, run `pnpm test:agent` and `pnpm test:agent-runs`.
The first covers one-shot behavior, browser preflight, authenticated run
controls and separate cron dispatch. The recovery suite uses temporary
libSQL databases and scripted responses through the pinned SDK:

- A second account cannot search or analyze even its own habit. Revoking
  pilot access blocks completed replay and eligible recovery without changing
  runs, steps, reservations or model call counts. Run owners retain cancellation
  and deletion access. These local checks incur no provider cost.
- Interrupt the workout batch after listing habits. Race two clients at
  lease expiry. One resumes, reads the summary and finalizes. The list
  runs once, with three model slots and three tool slots left at interruption.
- Reject the final event insert. Verify the response rolls back too, then
  race two HTTP retries. One returns `202`, one returns the answer, and a
  later replay returns identical bytes without contacting the provider.
- Disconnect during generation. Verify the queued checkpoint has charged
  the attempt and the redacted timeout precedes the recovered answer.

The local upgrade from `0004` to `0005` preserved an existing user and
admission reservation and passed `PRAGMA foreign_key_check`. These checks
do not exercise remote Turso or a live OpenAI endpoint.

### Live provider smoke test

On December 23, 2026, a separate authenticated Hono test used disposable
local libSQL, the synthetic workout fixture and live `gpt-6-luna`. Both
OpenAI calls returned `200`. The model requested `get_habit_summary`, then
finalized with tools disabled. The response reported “3 fewer logged days
in the recent window (3 vs. 6).” The request took 3,866 ms and used 802
input and 48 output tokens (estimated $0.000105 at the configured rates).
Repeating the keyed request returned identical bytes. Changing the question
under that key returned `409`. Neither request made an additional model call.

## Persistence and limits

`agent_runs` has a unique `(user_id, request_key)` index. Only the owner can
claim, replay, cancel or delete a run. Treat the input fingerprint as private:
someone with database access could guess common questions. Keep keys random
and free of personal data. The per-owner limit is 200 stored runs, including
failed and cancelled runs. This bounds storage even after model admission
starts denying calls. Existing keys can still replay at capacity.

SQLite decides lease and expiry times. A claim moves due `queued` work or an
abandoned `running` run to `running` for at most 30 seconds. Each successful
write advances the version. A worker must present its current version before
the lease expires. An interruption requires waiting for lease expiry unless
the worker has already released its claim. A run can be claimed three times;
another recovery attempt records a failure. Incompatible checkpoint versions
also fail closed.

`agent_steps` stores ordered, allowlisted events, with no raw question, model
output, tool inputs or results. A transaction writes events alongside the
corresponding checkpoint. Terminal writes clear that checkpoint. Cancellation
invalidates the lease and clears resumable state. It cannot retract an external
request already sent. Deletion removes the run and its steps; it also removes
replay protection for that key. Admission reservations remain charged.

Run access expires 24 hours after creation, including for unfinished work.
The `*/15 * * * *` trigger deletes up to 100 expired runs per tick, oldest
first. Physical deletion can lag expiry if a job fails or more than 100 runs
expire in an interval. Check the oldest `expires_at` against the database
clock and investigate a growing backlog. Cleanup runs with the coach off.
Telegram still uses `30 * * * *` for reminders and `17 3 * * *` for pruning.
Other expressions do nothing.

## Deployment and rollback

1. In `backend/`, verify the target database and credentials before running
   `pnpm exec drizzle-kit migrate`. Migration `0005_agent_runs.sql` only adds
   tables and indexes. Verify foreign keys are enforced and the target supports
   `unixepoch('subsec')`, JSON extraction and write transactions.
2. Copy the trigger list from `wrangler.toml.example` into the deployment's
   `wrangler.toml`. Check the [owner ID and spend limits](agent-phase-1.md#worker-setup-budget-and-rollback)
   and start with `AGENT_ENABLED=false`. Deploy the Worker with `pnpm run deploy`
   and verify the deployed version and all three triggers. Confirm the owner's
   analysis returns `503` while disabled. After enabling, verify a second
   authenticated account receives `503` even for its own habit before sending
   a consented owner request.
3. To pause coaching, set `AGENT_ENABLED=false` and redeploy. Keep cleanup
   enabled. For a full rollback, restore the old trigger list along with the
   old Worker: its fallback treats unknown triggers as Telegram pruning.
   Leave the additive tables in place and continue bounded expiry cleanup
   separately until the last retained run and its steps are gone.
