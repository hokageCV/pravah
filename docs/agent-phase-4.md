# Read-only coach: bounded execution

## Choose a habit locally

Clients that already have a selected habit ID can skip discovery. Otherwise,
send an authenticated `POST /agent/matches` with JSON `{"name":"workout"}`.
The server looks for a literal substring in active habits owned by the caller.
SQLite's built-in `lower` folds ASCII case; use the original spelling for
other scripts. The trimmed name must contain 1–500 characters and the entire
body must fit in 2,048 bytes.

```json
{
  "matches": [
    {"id":10,"name":"Morning workout"},
    {"id":12,"name":"Weekend workout"}
  ],
  "hasMore":false,
  "clarification":"Which habit did you mean?"
}
```

Show the names as plain text. Ask the user to choose when several match,
or refine the search for zero or more than five matches. The response contains
at most five choices in ID order. Search never contacts OpenAI. It grants no
permission to read a summary or send the user's question.

Fetch `GET /agent/disclosure`, show it and obtain fresh consent. Submit the
chosen `habitId`, `question`, `consent: true` and current `disclosureVersion`
to `POST /agent/analysis`. Ownership is checked again. Keep the search string
and candidate list out of the question; the question itself goes to OpenAI.
For 3 recent and 6 prior logged days, the grounded comparison is
“3 fewer logged days in the recent window (3 vs. 6).”

Phase 4 introduced up to four model attempts. [Phase 5](agent-phase-5.md)
updates the disclosure to `habit-analysis-openai-v4` for optional recovery.
Show the current version and renew consent. Older disclosures fail validation
before admission.

## How a run ends

The harness makes one SDK generation per iteration. A grounded observation
can end the run at any step. Otherwise it handles up to two requests serially
per turn and four per run, including rejected requests. Each assistant turn
and its results stay together. Missing, unsafe or reused call IDs invalidate
the turn. An invented tool or malformed input receives a sanitized error
under the same ID. Duplicate reads with fresh IDs return `duplicate_request`.

After a summary, no progress, or insufficient room for another tool turn,
the harness tries to finish with tools disabled. It can also finish from the
original counts after a rejected request. Every comparison comes from the
owned habit's facts. Contradictory evidence, an over-budget continuation,
or a tool request during finalization returns a factual fallback.

## Operating limits

Each generation uses the same user and shared daily admission limits as
[Phase 1](agent-phase-1.md). Failed attempts, retries and final answers each
need a fresh reservation. At the example rates, reserving 4,096 input and
192 output tokens costs $0.000506 per attempt, up to $0.002024 for four.
With the example five-call daily allowance, one long run can leave only one
call for the next question. Admission denial returns `429` and the available
facts. Set `AGENT_ENABLED=false` to disable new analyses and searches.

The wall-clock budget includes waiting on model calls, storage and backoff.
It is independent of the Cloudflare Worker CPU allocation. A platform CPU
termination can preempt the response and trace. The request body has a
separate five-second read limit. libSQL may finish work already submitted
when a caller disconnects, including a charge against the admission budget.
The analysis deadline starts before the owned habit query. A timeout before
facts are available returns `504`; later timeouts return `source: "facts"`.
The SDK has retries disabled. The loop permits one retry for HTTP 408, 429,
500, 502, 503 or 504. The delay is at least 100 ms. A valid `Retry-After`
in seconds or HTTP date can extend it. A malformed delay, insufficient time
or insufficient attempts ends the run instead.

## Trace handling

Keep `agent_analysis` logs for **at most seven days**. Configure retention
at the log destination before enabling the feature; the application does
not control the lifetime of exported Worker logs. Requests without a recovery
key leave no run history in SQLite. Admission rows are separate from traces.

The backend bypasses the general HTTP logger for `/agent/*`. The frontend
filters agent network breadcrumbs and request URLs in Sentry and masks
agent requests in PostHog replay. HTTP bodies and headers stay disabled.
Run `node --test e2e/agent-privacy.test.mjs` from `frontend/` to exercise
the network filters. These checks cover the API boundary; any future coach
UI must also exclude sensitive rendered text from replay and autocapture.

## Local Worker verification

`pnpm test:agent` in `backend/` runs the SQLite, Hono and pinned SDK
fixtures. `pnpm test:ownership` runs the related ownership regressions.
The following separate Wrangler smoke test used disposable libSQL, the
fixture clock and synthetic tokens. The enabled Worker used a scripted
OpenAI transport with 420 input and 24 output tokens per successful call.
The disabled Worker used the normal entry point.

| Scenario | Attempts | Handler time | Estimated cost | Result |
| --- | ---: | ---: | ---: | --- |
| List, summary, final | 3 | 73 ms | $0.000162 | 3 fewer logged days |
| 429, retry, list, summary, final | 4 | 174 ms | $0.000668 | Same answer |
| Stalled provider, 1 s deadline | 1 | 1,002 ms | $0.000506 | Factual fallback |

The search returned two owned workouts and excluded a matching foreign
habit. Selecting one produced the 3 vs. 6 comparison. Missing and foreign
IDs returned identical `404` responses. Disabled, unauthenticated,
non-consenting and oversized requests also used zero reservations.

The inspected `agent_analysis` records group ordered `steps` under one
`requestId` and a final `outcome`. The successful path recorded two allowed
reads and three generations. The retry path added a provider error and
102 ms of backoff. Runtime logs excluded the synthetic tokens, questions,
habit names and provider error text. Costs use the example rates and count
unknown usage at the full reservation. These timings include local storage
and simulated transport.

## Live provider check

On December 23, 2026, one authenticated local Hono run used synthetic
SQLite data and live `gpt-6-luna`. Searching for “workout” returned two
owned choices and excluded another user's matching habit. After selection,
“How did my workouts change?” triggered `get_habit_summary`, followed by a
tools-disabled answer: “3 fewer logged days in the recent window (3 vs. 6).”
Both OpenAI requests returned HTTP 200. The handler took 3,808 ms, with
784 input and 48 output tokens in total ($0.000103 estimated). One run
does not establish reliability, actual billing or production latency.
