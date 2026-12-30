# Pravah case study: a read-only workout coach

“I've been struggling to stay consistent with workouts lately. What should I change?” The read-only coach compares logged days and levels for one selected habit across two completed seven-day UTC windows. Pravah computes the comparison from its records; the model can suggest a short follow-up from a fixed schema. The records cannot explain why a pattern changed or what happened on unlogged days.

## Two-minute demo

[Watch the captioned walkthrough (MP4)](coach-demo.mp4). It uses still captures
from Chromium against a local Worker and disposable database. The nine workout
entries are synthetic. The time between screens is for reading, so it says
nothing about response latency.

| Time | What happened |
| --- | --- |
| 0:00 | The user selects Workouts, reviews the disclosure and consents to one analysis. |
| 0:30 | The local spend cap prevents a model call. Playwright drops the response after the Worker saves its factual fallback. |
| 0:40 | **Retry analysis** sends the original key and input. Both HTTP responses carried `429`, the same run ID and identical factual results. The database held one run and zero model reservations. |
| 1:00 | Six logged days fell to three. **Show evidence** reveals a Level C entry on December 28 and no entry on December 29. Only the first counts as a logged day. Neither tells us why logging changed. |
| 1:40 | **Delete analysis** removes the saved run. The database still holds nine logs and zero goals. |

To exercise the same recovery path from the repository root, run
`pnpm --dir frontend test:e2e coach.spec.ts` with Docker available.
The [lost-response test](../frontend/e2e/coach.spec.ts#L105-L195) uses a new
habit to check partial history. For the recorded run, the habit was 30 days
old. December 16–22 had levels `B A B A B A –`; December 23–29 had
`A – – B – C –` (UTC, 2026). A dash means no entry.

## Web request and recovery

```mermaid
sequenceDiagram
    participant B as Habit page
    participant A as Coach API
    participant D as Pravah database
    participant M as OpenAI

    B->>A: Submit with sign-in token, current disclosure consent and request key
    break Sign-in, coach approval, enabled configuration or input check fails
        A-->>B: Reject before analysis
    end
    A->>D: Verify habit ownership and read eligible logs
    break Habit is unknown, unowned or unavailable
        A-->>B: 404 for unknown or unowned, 409 for unavailable
    end
    A->>D: Open run by owner, key and matching input
    alt Saved terminal response
        A-->>B: Replay its status and body without a model call
    else Active lease or retry not due
        A-->>B: 202 pending with Retry-After
    else New run or resumable checkpoint
        A->>D: Claim lease and verify checkpoint against current facts and settings
        loop Within deadline, token and call limits
            A->>D: Check approval and reserve daily budget per call
            opt Admitted model call
                A->>M: Send question, aggregate facts and bounded tool history
                M-->>A: Model output or tool request
                opt Allowed tool name, arguments and no duplicate
                    A->>D: Read selected habit only and save progress
                end
            end
        end
        A->>A: Ground output or use factual fallback when eligible
        A->>D: Save terminal response or requeue a recoverable interruption
        A-->>B: Return success, error or 202 pending
    end
    Note over B,A: Retry sends the same key and body through the same checks
    opt User deletes the analysis
        B->>A: Stop retries and send authenticated DELETE with the same key
        A->>D: Delete owned run and its execution events
        A-->>B: 204 deleted or 404 no match
    end
```

- **Replay and resume.** The browser holds the question in memory. Within the run's 24-hour lifetime, replay returns the saved response; resume uses a due checkpoint or an expired lease and can resend the question to OpenAI. Changed input or an incompatible checkpoint gets `409`. An expired run returns `410` until cleanup. After deletion, the same key can start a new run. The browser makes up to three automatic checks on `202`, then offers manual retry.
- **Limits and fallback.** Up to four model attempts and four tool calls per run, including resumes. Each model call counts against per-user daily calls and shared daily spend. Invalid or ungrounded output falls back to database facts. A daily-limit denial also returns facts, but with `429`, stored as a **failed** terminal run. A keyed timeout can requeue if attempts remain; an uncertain checkpoint write leaves recovery to lease expiry.
- **Cancellation and deletion.** Cancel clears an unfinished checkpoint and invalidates its lease. Delete removes the saved response and execution events with the run. Both actions are owner-scoped and work through the API without current coach approval. Scheduled cleanup removes expired runs.

**Source references**

- Web: [consent form](../frontend/src/components/habits/habit-coach.tsx), [disclosure](../backend/src/modules/agent/agent.disclosure.ts), [browser retry and deletion](../frontend/src/components/habits/use-coach-analysis.ts)
- Request: [routes](../backend/src/modules/agent/agent.routes.ts), [validation](../backend/src/modules/agent/agent.controllers.ts), [owned habit facts](../backend/src/modules/agent/agent.context.ts)
- Execution: [daily admission](../backend/src/modules/agent/agent.admission.ts), [bounded loop](../backend/src/modules/agent/agent.loop.ts), [tool checks](../backend/src/modules/agent/agent.tools.ts), [grounding](../backend/src/modules/agent/agent.observations.ts), [fallback](../backend/src/modules/agent/agent.analysis.ts)
- Recovery: [replay and resume](../backend/src/modules/agent/agent.analysis-run.ts), [run store](../backend/src/modules/agent/agent.run-store.ts), [deletion cascade](../backend/src/db/migrations/0005_agent_runs.sql)

## Telegram regression: analysis saved, reply edit failed

The model can finish and Pravah can save the response before Telegram accepts the edit that makes it visible. If that edit fails, the chat still shows the pending message. Starting a new analysis to recover delivery could spend the budget again.

The [Telegram runner](../backend/src/modules/telegram/telegram.coach-run.ts#L188-L270) edits the reply to show **Retry** and **Delete** before analysis starts. Retry uses the [confirmed ticket's stable request key](../backend/src/modules/telegram/telegram.coach.ts#L514-L539), so the shared analysis service can replay a saved response. The extra edit gives the user recovery controls before the model call. An uncertain edit keeps a short lease so deletion cannot overtake it, which can delay retry or deletion until the lease expires.

The [offline webhook regression](../backend/scripts/telegram-coach-webhook.ts#L281-L342) returned a fake Telegram `502` for the result edit after releasing the scripted provider response. The fixture verified that the reply still showed pending, forced the edit lease to expire, and tapped Retry. The **same reply** then showed two fewer logged days (2/7 recent vs. 4/7 prior). The provider request count stayed at **one**, with **one** budget reservation. `pnpm --dir backend test:telegram-coach-webhook` passed with fake Telegram and a scripted provider.

## What the evidence supports

- **Evaluation:** The [redacted Phase 5.8 results](agent-phase-5-8.md#2026-12-30-results) cover 120 live-model attempts on 30 synthetic cases: two repeats per case in each of two conditions. Before fallback, the current prompt passed the rubric on **54/60**, versus **42/60** with one prior exchange. The automated judge rated **36/60** rendered answers useful in each condition; that score does not measure usefulness in ordinary use.
- **Owner interview:** The [interview](agent-phase-6.md) identified priorities, including spotting a shift toward lower logged levels despite consistent logging and inspecting the evidence behind an answer.
- **Pilot:** The [owner pilot](agent-phase-5-7.md) was deferred, with **zero live pilot samples reviewed**. Voluntary return and usefulness in ordinary use remain unmeasured.
