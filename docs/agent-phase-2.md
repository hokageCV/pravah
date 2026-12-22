# Inspecting habit coach context

This describes the Phase 2 baseline. [Phase 3](agent-phase-3.md) updates
the disclosure, prompt and context versions, and budgets actual SDK tool
definitions and the final call separately.

The [analysis endpoint](agent-phase-1.md) still accepts one question and one
owned habit. The consent disclosure, database schema and Worker settings are
unchanged.

1. `buildHabitContext` queries the authenticated owner's habit and joins only
   the 14 completed UTC dates. The unique habit/date constraint bounds the
   result to 14 rows. It never selects descriptions or scans older logs to
   count omissions.
2. `buildModelContext` projects the two windows to counts. It measures the
   question and facts as JSON inside a JSON message, so escaped characters
   count at both layers. Instructions, the structured output schema and
   request framing also consume input space.
3. Each serialized byte counts as one token for budgeting. With 1,024 tokens
   reserved for provider framing, at most 3,072 bytes fit in the 4,096-token
   input reservation. Output has a separate configured reservation. A question
   can fit the 800-byte HTTP field limit and still expand past the input
   budget. Required context overflow returns `413` before admission.
4. After admission, the adapter checks the actual SDK body again before
   sending it. If a future SDK changes the envelope and exceeds the cap,
   the handler falls back to facts and retains the reservation.

## Reading the trace

`agent_analysis` records `promptVersion` (`habit-analysis-v1`) separately
from `contextBudget.contextFormatVersion` (`habit-context-v1`). Before the
builder runs, `contextBudget` is null. Its `sections` attribute byte sizes to
the serialized input and token counts to overhead and output. `exclusions`
describes the query and field allowlist, so it stays the same even when a
habit has no older records.

For the workout fixture with six years of history, the measured breakdown
was 717 bytes of instructions, 87 of question, 182 of facts and 761 of schema
and framing. That gives `inputUpperBound = 1747 + 1024 = 2771`, with 192
output tokens reserved separately. The scripted response reports 420 input
tokens. Use live usage for calibration; the scripted value only exercises
the accounting path.

`inputTokenDelta` is reported input minus `inputUpperBound` (−2,351 in this
example). A positive value warrants checking the provider framing allowance.
Missing or invalid input usage leaves the delta null. Incomplete usage or
a failed model step keeps at least the full reservation in the cost estimate,
including any reported overages. This comparison never adjusts the admission
ledger.

The HTTP endpoint supplies no optional records. The builder accepts internal
fixtures for future context sources. Supplied tool descriptions are required
and limited to four. These are data for sizing; SDK tool declarations and
execution belong to Phase 3. Optional records are considered in this order:

| Section | Candidates | UTF-8 limits |
| --- | ---: | --- |
| Historical tool request and result | 4 | 256 bytes for the request, 512 for the result |
| Messages, newest first | 6 | 256 bytes each |
| Inferred preferences | 4 | 256 bytes each |

Each section records included counts and omissions by reason. If a record
doesn't fit, the builder skips it whole and tries the next candidate.
Tool requests and results share one record. Adding a real source requires
reviewing consent and authorization before connecting it to the endpoint.

## Regression check

Run `pnpm test:agent` in `backend/`. The fixture compares the same request
before and after adding daily logs from January 2020 through December 23,
2025 and a long private description. Both queries must produce 3 recent
logged days versus 6 prior. The scripted OpenAI transport must see identical
request bytes, and the context budgets must match. The test also compares
the preflight size to the pinned SDK's actual serialized request.
