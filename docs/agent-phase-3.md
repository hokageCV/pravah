# One read-only tool call

This documents the Phase 3 baseline (`habit-analysis-openai-v2`). For the
current disclosure and execution loop see [Phase 4](agent-phase-4.md).
To try the [analysis endpoint](agent-phase-1.md), choose an owned workout habit,
opt in and ask “How did my workouts change?” Older consent versions return
`400` before model admission.

1. The controller verifies ownership and computes two completed UTC windows.
   A missing or foreign ID returns `404` without an OpenAI call. The first
   model request includes eligible and logged date counts, the question,
   structured response schema and two read-only tool definitions.
2. The model can return an observation directly or request one read. The
   adapter rejects batches. The dispatcher validates the input again and
   uses the authenticated user, selected habit and original clock reading.
3. A successful read goes back as a tool result with the original call ID.
   The final call has no tools. Both answer paths use the same evidence
   validation and server-rendered comparisons. With 3 recent and 6 prior
   logged days, the answer is “3 fewer logged days in the recent window
   (3 vs. 6).”

| Tool | Input | Result |
| --- | --- | --- |
| `list_my_habits` | `{}` | `{"habits":["selected"]}` if the selected habit is still active and owned, otherwise an empty list |
| `get_habit_summary` | `{"habit":"selected"}` | Eligible and logged date counts plus A/B/C counts for each window |

`selected` is a constant scoped to this request. The user consented to one
habit. Listing other habits, exposing names or accepting a database ID would
expand that scope. No tool accepts a user ID, date range or goal change.
Invalid requests, unavailable reads and conflicting summary counts stop
the exchange and return the original factual comparison.

## Limits and verification

Both model calls share `AGENT_TIMEOUT_MS` starting before the first
reservation. Each call requires its own atomic reservation and input size
check. A direct answer consumes one reservation; a completed exchange consumes
two. If the second reservation is denied, the endpoint returns `429` with
the facts. No schema migration or new Worker binding is required.

`agent_analysis` records the first and final context sizes in `contextBudget`
and `finalContextBudget`. Token counts and estimated costs cover the admitted
calls. An unknown token count makes that total null; a failed call or
incomplete usage keeps at least that call's reservation in the estimate.
Tool arguments, results and call IDs stay out of the trace.

From `backend/`, run `pnpm test:agent`. The suite uses temporary SQLite,
authenticated Hono requests and a scripted OpenAI transport. It checks the
wire messages, evidence, budget and isolation without sending user data to
OpenAI.

On December 23, 2026, one live `gpt-6-luna` run through the authenticated
Hono route with synthetic SQLite data requested `get_habit_summary` for
“How did my workouts change?” The call IDs matched, the second request
omitted tools and the answer reported three fewer logged days (3 vs. 6).
The two calls used 781 input and 48 output tokens in total, with an estimated
cost of $0.000103. This single run does not establish tool selection reliability
or verify production Turso behavior.
