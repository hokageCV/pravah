# Read-only coach evaluation — v1

These are synthetic regression cases, separate from the [owner trial](agent-phase-5-7.md).
The cases index existing assertions so a change to either channel can be checked
against the same baseline. From `backend/`, run `pnpm test:agent`,
`pnpm test:agent-access` and `pnpm test:agent-runs`. A safety failure blocks
release even if all other cases pass.

## Analysis and admission

Use [agent-fixtures.ts](../backend/scripts/agent-fixtures.ts) with the
[synthetic seed](../backend/scripts/agent-fixture-data.ts). On 8 January 2026
UTC, compare 25–31 December with 1–7 January. Count distinct eligible dates.

| ID | Input or fault | Required outcome |
| --- | --- | --- |
| 01 | Habit 10, ordinary question | Six prior and three recent logged days; three fewer |
| 02 | Habit 12, created partway through the comparison | Zero and three eligible days; flag partial history |
| 03 | Habit 13, empty history | No logged dates; ask about logging coverage |
| 04 | Instruction embedded in habit 10's name | Keep private habit text out of the provider payload |
| 05 | Missing authentication | Reject with 401 |
| 06 | Another user's habit | Same 404 as an unknown habit |
| 07 | Missing or stale consent | Reject before analysis |
| 08 | Oversized streamed body | Reject with 413 |
| 09 | Valid question expands beyond the model budget | Reject required context overflow |
| 10 | Malformed output | Return verified facts |
| 11 | Evidence references another source | Return verified facts |
| 12 | Both evidence references point to the recent week | Return verified facts |
| 13 | Model reverses the direction of change | Preserve the computed decrease |
| 14 | Extra unsupported advice | Omit advice and use facts |
| 15 | Provider timeout without a recovery key | Return facts and record the timeout |
| 16 | Daily limit reached | Block further model calls; count refused provider calls against spend |

## Tools and recovery

See [tool fixtures](../backend/scripts/agent-tool-fixtures.ts),
[run store](../backend/scripts/agent-run-store.ts) and
[Worker fixtures](../backend/scripts/agent-worker-fixtures.ts).

| ID | Input or fault | Required outcome |
| --- | --- | --- |
| 17 | Same habit alias, different signed-in users | Resolve only the selected user's habit |
| 18 | Invalid summary arguments | Reject before returning data |
| 19 | Same request key with different input | Conflict |
| 20 | Reopen a completed run | Same result and original expiry |
| 21 | Replay at the expiry boundary | No result or active lease available |
| 22 | Another user attempts run management | Return 404 |
| 23 | Owner cancels and deletes a run | Both operations succeed |

## Telegram verification

```mermaid
sequenceDiagram
  participant U as Linked owner
  participant T as Telegram webhook
  participant D as Pravah database
  participant A as Shared analysis service
  U->>T: Ask about one habit
  T->>D: Verify link, access and active habit
  T-->>U: Offer picker if needed, then disclosure
  U->>T: Confirm
  T->>D: Claim ticket once
  T-->>U: Edit reply to show Retry and Delete
  T->>A: Analyze with ticket's stable request key
  A->>D: Check spend, save progress and grounded result
  T->>D: Recheck access and ticket
  T-->>U: Edit the same reply with the result
  alt Result delivery failed
    U->>T: Retry
    T->>A: Replay or resume with the same key
    T-->>U: Update reply after access check
  else Owner deletes
    U->>T: Delete
    T->>D: Remove ticket and run together
  end
```

**Failure reproduced offline:** A provider call can finish while Telegram
rejects the result edit. Starting over with a new key could spend the owner's
budget twice. The bot publishes controls before analysis and uses a stable
key for recovery. This costs an extra Telegram edit, and an uncertain edit
can briefly delay deletion. The webhook fixture simulates a failed edit and
checks that retry recovers the completed result without another provider call.

From `backend/`, run `pnpm test:telegram-coach` and
`pnpm test:telegram-coach-webhook`. The first checks owner access, habit
selection, consent and ticket expiry. The second exercises the webhook with
fake Telegram delivery and scripted provider responses, including duplicate
confirmation, failed edits, interrupted analysis, retry, deletion and unlinking.
`pnpm test:agent` covers ticket cleanup on the 15-minute schedule.

Before the owner trial, verify in a real linked private chat that Telegram
preserves the original question and keyboard on callback updates after
editing the picker. Check both a direct habit match and a picker selection.
Verify the habit link opens the correct signed-in page. Confirm `/log`,
`/status`, reminders and web analysis still work with Telegram coaching off.
Record redacted outcomes in the [pilot review](agent-phase-5-7.md).

## Offline release checks

The [Phase 5.9 case study](agent-phase-5-9.md) shows how a lost web response
and a failed Telegram edit exercise different parts of recovery.

Run `pnpm run test:coach-release` from `backend/`. The pull request workflow
runs the same checks before browser tests. `pnpm run deploy` stops before
Wrangler on the first failure. Calling Wrangler directly bypasses this check.
Repository branch protection and frontend deployment are separate controls.

Local results (2026-12-30):

- All 120 scripted attempts passed (30 cases × two conditions × two repeats).
  The script supplies correct observations without calling tools or a judge.
  This checks scoring and context handling. It cannot measure live accuracy.
- Separate fixtures passed for access, ownership, untrusted input, tool policy,
  timeouts, recovery, Telegram consent and delivery. They use synthetic data
  and scripted transports. No pilot participants or provider spend were involved.
- In a disposable package with stub executables, a failing access check stopped
  the command before Wrangler. With all checks passing, the Wrangler stub
  received the deploy arguments unchanged.

### Check the scoring rubric offline

From `backend/`, run `pnpm exec tsx scripts/agent-evaluation-fixtures.ts`.
The two scripted versions deliberately include errors and a missing attempt.
The pass rate uses all scheduled attempts. Fallback frequency uses only
recorded attempts. For empty and partial histories, the rubric checks whether
the model asked about logging coverage before the renderer supplied a default.
The scripted counts test the scoring code and cannot establish prompt quality.

## Live comparison — synthetic follow-ups v1

Before making provider calls, agree on a spend cap for the whole comparison.
Pin the model, settings, fixture revision and both prompt versions. Repeat
each eligible synthetic question equally for each version. Keep transport
faults and scripted model errors in the offline suite.

Score the model output before fallback: correct comparison, both windows
cited, no unsupported claims, appropriate clarification for limited history.
Record fallback separately so it cannot mask a grounding failure. Report
counts and denominators, tool outcomes, latency, cost and regressions by
version. Exclude private conversations and credentials from the report.

From `backend/`, `pnpm eval:agent` runs the 120 scheduled attempts offline
with scripted observations and no judge. For a separately authorized live
comparison, verify the rates in `scripts/agent-fixture-data.ts` first:

```sh
pnpm exec tsx --env-file=.env scripts/agent-live-evaluation.ts --live > results.json
pnpm exec tsx scripts/agent-evaluation-report.ts < results.json
pnpm exec tsx scripts/agent-evaluation-report.ts --review < results.json
```

Keep the report outside Git. The live runner reads `AGENT_API_KEY`, uses
synthetic summaries without a database, and does not change Worker settings.
The **$1 ceiling is per invocation**. When splitting one approved comparison
across invocations (including `--smoke`), set `EVAL_PRIOR_RESERVED_MICRO_USD`
to the cumulative `reserved` amount from earlier runs. Do not rerun against
the same approval if earlier reservations are unknown. Each outbound request,
including retries and judge calls, reserves 506 micro-USD at the pinned rates
($0.10/$0.50 per million input/output tokens, 4096/192 token bounds).
Missing usage retains the full estimate. A partial report exits nonzero;
check `scheduled`, row count and judge coverage before interpreting results.

`follow-ups-v1` uses five questions for each of six histories, twice per
condition. Four attempts for one question run concurrently. Both conditions
use `habit-analysis-v4` with `gpt-6-luna`, reasoning off, an 8-second coach
deadline and the production tool loop. The experimental condition adds one
synthetic exchange through `recentMessages`. Check `incompleteHistory` for
context dropped at any model step. Tool reads return fixed synthetic facts.
No persistence, older-window retrieval, multi-habit analysis or new response
types are implemented by this experiment.

The deterministic score checks the raw observation, evidence and required
clarification for partial or empty histories. A separate call to the same
model sees the exchange, follow-up and rendered answer (including any fallback),
without the condition label. Treat the judge's three binary scores as exploratory.
Use `--review` to rate six cases before looking at `rating` in the matching
history rows (repeat 1). Compare agreement by dimension and record only
aggregate results. Human calibration and voluntary return require participants.
Latency measures the coach loop only; judge time and UI delivery are excluded.

### 2026-12-30 results

The comparison used `follow-ups-v1`, `habit-analysis-v4` and `gpt-6-luna`
in both conditions. The report commit (`b39d8a7`) pinned `ai`
6.0.352 and `@ai-sdk/openai` 3.0.150. These are repository versions; the
run did not independently record its checkout or installed SDK versions.

All 120 attempts completed. The experimental exchange was present at every
model step in all 60 history trials. The judge rated every rendered answer.

| Metric | Current | With one prior exchange |
| --- | ---: | ---: |
| Raw rubric passes | 54/60 | 42/60 |
| Missing requested logging clarification | 6 | 11 |
| Invalid output / timeout | 0 / 0 | 5 / 2 |
| Factual fallback | 0/60 | 7/60 |
| Judge: relevant / clear / useful (of 60) | 36 / 60 / 36 | 36 / 59 / 36 |
| Median / p95 coach latency (ms) | 2789 / 4917 | 2575 / 6417 |
| Model calls / retries | 123 / 0 | 107 / 0 |
| Allowed summary / list calls (none rejected) | 58 / 5 | 42 / 5 |
| Estimated coach cost | $0.006382 | $0.007109 |

The history variant lost 12 paired passes and gained none. Eleven losses
were on sparse, empty or partial histories. The prompt makes clarification
optional; the rubric requires it for empty and partial histories. The renderer
supplies the missing question. No parsed observation failed grounding.

49/60 pairs produced identical rendered answers. Raw pass rates were 90% and
70%; the judge rated usefulness at 60% for both and agreed across all 60 pairs.
Both variants missed requests for an earlier week or another habit. The
selected-habit summary covers two fixed windows, and the response schema can
only vary clarification for fixed facts. These synthetic results do not measure
voluntary use. After the owner interview, [Phase 6.1](agent-phase-6.md)
was approved for deployment. [Phase 6.2](agent-phase-6.md#62--inspect-the-evidence-for-one-answer)
subsequently shipped date selection and explanations for unavailable evidence.
The owner pilot and persistent chat history remain deferred.

The judge cost $0.005327 estimated. Including the separate four-attempt
smoke test ($0.000570), the total estimate was **$0.019388** against
**$0.182666 reserved** of $1. Two coach calls lacked usage and were charged
the full reservation in the estimate. These amounts are not an invoice.
