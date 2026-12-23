# Habit analysis API (Phase 1)

The Worker can compare the recorded dates for one habit owned by the signed-in
user. It records model-admission reservations and supports optional
[run recovery](agent-phase-5.md). There are no goal changes, conversation
history or background model calls. See [Phase 4](agent-phase-4.md) for
local matching and tool turns.

## Consent and API

1. Fetch `GET /agent/disclosure`. It is public and works while the coach is off.
   Show the returned disclosure and let the user decide before each submission.
   Do not preselect consent or reuse prior consent. Clients should never include
   personal details in the question unless the user chooses to share them.
2. Send `POST /agent/analysis` with a Pravah bearer token and
   `Content-Type: application/json`. The request must contain exactly these
   fields, with a positive safe integer habit ID and the current disclosure
   version:

   ```json
   {
     "habitId": 42,
     "question": "I've been struggling to stay consistent with workouts lately. What should I change?",
     "consent": true,
      "disclosureVersion": "habit-analysis-openai-v4"
   }
   ```

   The endpoint reads at most 2,048 bytes into a buffer before parsing JSON,
   checks the streamed size even when `Content-Length` is missing or smaller,
   limits the trimmed UTF-8 question to 800 bytes, and times out body reading
   after five seconds.

The only user data sent to OpenAI is the trimmed question and the eligible date
count, logged date count and A/B/C date counts for each window. Calendar labels,
individual records, account and habit IDs, names, descriptions, creation
timestamps and goal details are excluded from the model request. The question
can itself contain whatever the user types. The request also contains Pravah's
fixed instructions and output schema. The OpenAI Chat Completions call sets
`store: false`; it does not change [OpenAI's API data controls][data-controls].

On success, `facts.prior` and `facts.recent` give the window start (`from`) and
inclusive end (`through`), `eligibleDays`, `partialHistory`, `loggedDays`, and
`daysByLevel`. `observation.evidence` references those two fact objects.
For 3 vs. 6, `observation.text` is **“3 fewer logged days in the recent window
(3 vs. 6).”** `clarification` can be a short question or `null`. A validated
model response uses `source: "model"`; a refusal, timeout, failure, malformed
output or contradictory evidence uses `source: "facts"`. In either case, the
backend writes the observation from its own counts. If the model does not
select a question, the backend supplies one about logging coverage for partial
history or one or fewer logged days.

| Status | Meaning |
| --- | --- |
| `200` | Analysis, factual fallback, or `source: "unavailable"` for an owned inactive habit or unknown creation date |
| `400` | Invalid request, missing affirmative consent, or stale disclosure |
| `401` | Authentication failed |
| `404` | Habit is missing or owned by someone else; the same response covers both |
| `408`, `413`, `415` | Body timed out, body or [model context](agent-phase-2.md) exceeded its budget, or media type or encoding is unsupported |
| `429` | No reservation could fit the per-user call limit or shared spend cap; response still has facts |
| `503` | Coach disabled, account outside the pilot, configuration invalid, or storage unavailable; if only reservation storage failed, response still has facts |

Rejected requests and owned inactive/unknown-creation habits make zero model
calls. The request ID is returned in `X-Agent-Request-Id`; analysis and
disclosure responses use `Cache-Control: no-store`.

## What counts as a logged day

- The cutoff is the start of today's UTC date. The recent window is yesterday
  through seven days ago; the prior window is eight through fourteen days ago,
  both inclusive. Today and later dates are excluded without translating labels
  through a user's browser or reminder timezone.
- The web logging modal defaults to omitting `date`, in which case
  `create-habit-log.ts` uses the server's UTC date. When the modal lets a user
  choose a date, it sends a selected `YYYY-MM-DD` label from its UTC date picker.
  The web API accepts explicit and backdated labels. Telegram `/log` derives its
  label from the command message timestamp; the Telegram picker uses the original
  menu message timestamp (even if it is edited or saved after UTC midnight).
  Both convert to UTC. `habit_logs.date` defaults to SQLite `CURRENT_DATE` and has
  no source/timezone column. Historical or externally supplied labels cannot
  be assigned a reliable event time or source.
- Count distinct recorded date labels by habit; the database enforces at most one
  log per habit and date. Count Levels A, B and C from the stored log, including
  C. A legacy unexpected level still counts as a logged date but does not count
  toward A/B/C. Invalid calendar labels do not match the exact window labels.
- Creation uses the UTC label of `habits.created_at` (`CURRENT_TIMESTAMP` in
  SQLite; an explicitly offset legacy timestamp is converted to UTC). The
  creation label is eligible, even if the habit was created partway through that
  date. Exclude labels before creation and flag each window with fewer than
  seven eligible labels. Partial windows are shown but not compared as if
  coverage were equal. A missing, invalid or future creation date makes
  analysis unavailable, as does an inactive or unset active flag. Current
  active status does not establish historical active periods.
- No schedule or performed quantities are recorded by these logs. Counts do
  not imply expected workouts, missed days, actual amounts, reasons for a
  change, or needed changes. The response is limited to factual templates and
  short clarification questions. The model cannot emit workout advice.

## Worker setup, budget, and rollback

1. Review and apply `0004_agent_reservations.sql` through the normal Drizzle
   migration flow. It is additive. Use an isolated local database for
   development/tests; verify the database target before any migration.
2. Copy the example agent variables from `backend/wrangler.toml.example`.
   Set `AGENT_OWNER_USER_ID` to the pilot account's `users.id` in the target
   database, as a positive decimal string without leading zeros. Verify the
   account separately in each environment; IDs can refer to different people.
   Configure the key as a Worker secret named `AGENT_API_KEY`; for
   local development use the ignored `.dev.vars` file or a private env file.
   Never add the key to `[vars]`. Set `AGENT_MODEL` to
   `gpt-6-luna`, the supported model. The adapter sets `reasoning_effort`
   to `none` for [Luna function calls](https://developers.openai.com/api/docs/models/gpt-6-luna)
   through Chat Completions. Set
   `AGENT_ENABLED=true` only when all settings are valid and reservation storage
   is ready. Missing or invalid values disable model calls.
3. Match both price bindings to the provider's confirmed rates for the configured
   model at standard service tier. Enter amounts in **US dollars** with up to
   six decimal places, without a dollar sign. `AGENT_DAILY_BUDGET_USD=0.25`
   caps shared reservations at 25 cents per UTC day. The model prices are
   `AGENT_INPUT_USD_PER_MILLION=0.10` and `AGENT_OUTPUT_USD_PER_MILLION=0.50`
   in the example. The backend converts these amounts to integer micro-USD.
   The adapter requests up to 192 output tokens in the
   example. Before each model step (no SDK retry, shared 8s example deadline),
   the Worker reserves 4,096 input tokens plus the configured output cap at
   full rates. The adapter bounds the byte length of the actual outbound JSON
   and leaves 1,024 tokens of margin for provider framing. This is a
   conservative accounting estimate for the pinned tokenizer/protocol,
   not a provider invoice; verify the rates and usage if changing the SDK,
   model, format or tier. Cached-token discounts are ignored.

   At the example rates the reservation is 506 micro-USD ($0.000506) per
   call and the example budget is 250,000 micro-USD ($0.25), or up to 494
   admitted calls across all users per UTC day. An additional five calls per
   user per UTC day applies. Both limits are checked by one conditional
   SQLite insert on the shared primary; use the same primary and limits for
   all Worker isolates of one environment. Caps apply to the database UTC
   admission day, with capacity reset at midnight. Reservations are never
   refunded, including on timeout, unknown usage or Worker interruption.
   If the database write fails or is ambiguous, no model call is made.
4. Keep `agent_reservations` only as long as needed for the UTC day boundary.
   The ledger holds the internal user ID, UTC day and maximum reserved cost;
   deleting a user does not refund today's reservation. Run this daily
   maintenance against the verified application database, including after
   disabling the feature, to keep only today and yesterday:

   ```sql
   DELETE FROM agent_reservations WHERE day < date('now', '-1 day');
   ```

   The Worker emits one redacted `agent_analysis` trace per authenticated
   analysis handler invocation, with a generated request ID, model, prompt
   version, latency, outcome, safe token counts, reserved cost and estimated
   cost (reservation used when usage is unavailable). Keep traces at most
   seven days. The generic HTTP logger is skipped for `/agent`. Keep
   request/response capture, SDK tracing and body/header capture in external
   logging products disabled for these endpoints.

For rollback, set `AGENT_ENABLED=false` on the Worker and verify that the
endpoint returns `503` to an authenticated request. Already admitted requests
may finish within their deadlines. Leave the additive migration in place
when rolling back code, and continue pruning the ledger.

## Verification

From `backend/`, run `pnpm test:agent`. It uses an isolated temporary SQLite
file, the repository migrations, three synthetic users, a fixed UTC clock, real
auth and route middleware, and scripted model responses. The pinned SDK is
exercised separately within the fixture through a stubbed `fetch` that inspects
the actual outgoing protocol. No OpenAI requests or remote database operations
are needed.

A separate local Wrangler smoke test used a disposable libSQL server with
the repository migrations and synthetic fixture rows. The real Worker entry
returned `503` with the switch off. An enabled local fixture Worker ran the
same routes, auth, SQL, and AI SDK adapter with a scripted OpenAI transport.
It returned `3 fewer logged days`, included Level C, rejected a foreign ID
the same way as a missing ID with no reservation, and rejected unauthenticated,
non-consenting and oversized requests. Two separate Wrangler Worker processes
sharing the database raced for the last reservation: one was admitted and one
received `429`. Runtime output was checked for sensitive fixture strings and
only redacted analysis traces were emitted for the agent handler. This checks
local Worker behavior; it does not verify live OpenAI schema acceptance,
model quality, billing, or production Turso behavior.

[data-controls]: https://platform.openai.com/docs/guides/your-data
