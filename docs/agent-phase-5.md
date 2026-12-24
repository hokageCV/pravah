# Read-only coach: interrupted runs

Recovery starts with an authenticated client retry. A scheduled Worker only
deletes expired data. This lets the client supply the question again without
keeping a copy in the database or initiating background calls to OpenAI.

## Manual approval

Apply migration `0006_coach_access.sql` before deploying the Worker. All
accounts start as `user` with coach access `none`. To provision the first
admin, verify the owner's account in the target database and bind its ID and
email in this one-time operator statement. Expect exactly one returned row:

```sql
UPDATE users SET role = 'admin'
WHERE id = ? AND email = ? AND role = 'user'
RETURNING id, role;
```

In **Profile → Habit coach**, read the disclosure and request access.
An admin reviews pending requests in **Manage coach access**, checks the
applicant's identity and chooses Approve or Reject. Use the Approved tab
to revoke access. Email verification and admin status do not grant coaching.
The admin can request and approve their own account. A rejected or revoked
user may submit a new request, which requires another manual review.

`GET /agent/access` returns the caller's status, admin flag and `available`.
The last flag requires approval, the server switch and valid configuration.
It does not reserve budget. Analysis checks eligibility again on every request.
`POST /agent/access` takes the current `disclosureVersion` and only sets `pending`.
Admins list `GET /agent/access/requests?status=pending&after=0` (or `approved`)
and send `userId`, `requestedAt` (Unix milliseconds) and `decision` to
`POST /agent/access/review`. Stale decisions return `409`; refresh before
reviewing again. Access management works with coaching disabled.

Search, analysis, retry and replay require `approved` and `AGENT_ENABLED=true`.
Otherwise the Worker returns `503` before looking up a habit or run. Each
model reservation checks approval in the same database statement. Revocation
blocks future reservations but cannot recall already admitted work. Run owners
can still cancel or delete runs. Each new analysis requires separate consent.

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

From `frontend/`, run `pnpm test:e2e profile.spec.ts` to exercise the
request and review controls in separate browser sessions. From `backend/`,
run `pnpm test:agent`, `pnpm test:agent-access` and `pnpm test:agent-runs`.
These cover one-shot behavior, browser preflight, account approvals,
authenticated run controls and separate cron dispatch. The recovery suite uses temporary
libSQL databases and scripted responses through the pinned SDK:

- The local Worker and disposable libSQL browser test passed with separate
  member and admin sessions: request, reject, request again, approve, revoke.
  The member saw each status change on refresh. No OpenAI calls were made.
- An unapproved account cannot search or analyze even its own habit. Revoking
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

## Deployed recovery verification — December 23, 2026

**Production.** Verified migration `0006`, foreign keys, the 15-minute
pruning trigger and both Telegram triggers. The deployed limits were five
model attempts per user per UTC day and $0.25 in shared daily reservations.
At the configured rates, each attempt reserves $0.000506. The existing test
credential was installed temporarily as a Worker secret; rotation is pending.

With coaching off, the approved synthetic account received `503` for search
and analysis. With coaching on, its search succeeded. An unapproved account
received `503` on search and analysis before any reservation, and could not
replay the approved account's result or obtain its run ID.

The first consented workout returned a factual fallback after `provider_error`.
One reservation was recorded; actual provider usage was unavailable. Replay
returned identical bytes and a changed question returned `409`, with no
additional reservations. The saved run expired naturally at **2026-12-24
07:01:14.287 UTC**. After the 07:15 UTC pruning tick, a read-only production
check at 07:18 UTC found **zero matching runs and zero matching steps**.
Only then was the disposable account removed with its synthetic habit and
nine logs. All four spend reservations were preserved.

A second consented run identified a transport failure. Local `workerd`
reproduced the cause: the deployed compatibility settings rejected
`redirect: 'error'` before sending the request. The adapter now uses
`manual` and rejects 3xx responses. A local Worker test with a synthetic
outbound service accepted a normal response and rejected a 307. Failure
events retain only a bounded status or category and allowlisted error code
alongside timing and usage. No raw provider messages or headers are stored.

Worker `825cee91-4e1c-489b-a207-084bce783249` passed the live workout test
after the fix. Two model calls and one allowed read produced a model-assisted
comparison of six prior and three recent logged days. The calls used 802
input and 48 output tokens (estimated **$0.0001042** at configured rates).
Identical replay and the `409` conflict added no reservations. Including
both earlier fallback attempts, four reservations totaled **$0.002024**.
Reservations are budget accounting, not an invoice. Both diagnostic runs
were deleted; the original run was left to expire naturally. Verified coaching off
on version `2e059683-7961-4864-9433-ca43d8f5bc4f` with all three triggers.

**Isolated Worker and development Turso.** A temporary Worker used synthetic
accounts and scripted SDK responses. A run-specific insert failure rolled
back the second read's checkpoint. The saved list result, two events and
three remaining slots each for tools and model attempts survived. A busy
retry returned `202` with `Retry-After`. After lease expiry, two authenticated
retries returned `202` and `200`. Only one reclaimed the run, with one new
reservation and two slots of each kind left before the final response. The
ordered events were `tool_calls`, `allowed`, `allowed`, `output`. The script
checked both tool results against the saved call IDs. Replay and conflict
added no reservations.

On separate runs, cancellation after revocation returned `204` and prevented
a stale completion; owner deletion returned `204` and removed the steps.
Foreign cancellation and deletion returned `404`. Shortening only a test
run's expiry produced `410` with no new reservation. Invoking the real
scheduled handler removed its run and steps and preserved a control run.
The scripted checks cost $0 in provider usage. The temporary Worker, test
accounts, reservations and database test objects were removed; development
remains migrated to `0006`.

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
   `wrangler.toml`. Check the [spend limits](agent-phase-1.md#worker-setup-budget-and-rollback)
   and start with `AGENT_ENABLED=false`. Deploy the Worker with `pnpm run deploy`
   and verify the deployed version and all three triggers. Confirm the owner's
   approved account receives `503` while disabled. After enabling, verify an
   unapproved account receives `503` even for its own habit before sending
   a consented owner request.
3. To pause coaching, set `AGENT_ENABLED=false` and redeploy. Keep cleanup
   enabled. For a full rollback, restore the old trigger list along with the
   old Worker: its fallback treats unknown triggers as Telegram pruning.
   Leave the additive tables in place and continue bounded expiry cleanup
   separately until the last retained run and its steps are gone.
