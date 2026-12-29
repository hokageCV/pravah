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

## Check the scoring rubric offline

From `backend/`, run `pnpm exec tsx scripts/agent-evaluation-fixtures.ts`.
The two scripted versions deliberately include errors and a missing attempt.
The pass rate uses all scheduled attempts. Fallback frequency uses only
recorded attempts. For empty and partial histories, the rubric checks whether
the model asked about logging coverage before the renderer supplied a default.
The scripted counts test the scoring code and cannot establish prompt quality.

## Live comparison — pending

Before making provider calls, agree on a spend cap for the whole comparison.
Pin the model, settings, fixture revision and both prompt versions. Repeat
each eligible synthetic question equally for each version. Keep transport
faults and scripted model errors in the offline suite.

Score the model output before fallback: correct comparison, both windows
cited, no unsupported claims, appropriate clarification for limited history.
Record fallback separately so it cannot mask a grounding failure. Report
counts and denominators, tool outcomes, latency, cost and regressions by
version. Exclude private conversations and credentials from the report.
