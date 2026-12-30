# Habit coach: blind spots and follow-ups

**Decision (2026-12-30):** The owner approved deployment of Phase 6.1 with
existing access settings. The owner pilot is deferred, and the
[Phase 5.7 gate](agent-phase-5-7.md) still applies before wider rollout.

The owner interview highlighted a blind spot: staying consistent while scaling
back. The owner also wants weekday patterns, goal-related insights, suggestions
and a way to inspect supporting evidence. Context such as travel should change
suggestions without changing counts or becoming durable memory. These are
interview findings; there are no live pilot samples.

In the [synthetic live-model comparison](agent-phase-5-8.md#2026-12-30-results),
the current prompt passed the raw rubric in 54/60 attempts (90%), versus 42/60
(70%) with one prior exchange. The automated judge rated 36/60 answers useful
(60%) in both conditions. The fixed windows could not answer earlier-week or
cross-habit questions. One model, synthetic histories and an uncalibrated
automated judge do not establish usefulness in ordinary use.

## 6.1 — Detect a shift toward lower logged levels

Compute one optional observation in the existing single-habit, read-only coach.
Use the same facts on web and Telegram, including factual fallback, under the
existing feature flags, ownership, access and consent checks.

1. For the analysis UTC date, compare days 14–8 ago (prior) with days 7–1 ago
   (recent). Exclude today. Use existing eligible, distinct logged dates and level
   counts. Keep evidence limits, including partial-history indicators.
2. Require two full windows, a known level for every log, at least three
   logged days in each window and at least as many recent
   logged days as prior logged days. In each window divide the A and C counts by
   that window's logged-day count.
3. Trigger only when C share does not fall, A share does not rise, and C share
   rises or A share falls by at least **25 percentage points**. Use unrounded
   shares for the decision. Show the larger qualifying change; show C on a tie.

Describe the change in recorded levels and show the comparison windows and
supporting counts. The rule is a heuristic pending validation. An unlogged day
is unknown, and a level shift does not establish actual workout quantities,
intent, cause, or a need to change goals. Keep the calculation independent of the
model and within the existing response and recovery flow; add no model calls,
data writes, or durable memory for the insight.

### Local verification (2026-12-30)

Implemented in `backend/src/modules/agent/agent.observations.ts`. The optional
`scaleBack` field accompanies the existing comparison. Older replies can omit
it. Example: “Your logs shifted toward smaller versions. Your smallest step
(C) went from 0 of 4 logged days the week before to 4 of 4 last week.”

Passed `pnpm test:agent`, `test:agent-access`, `test:agent-runs`,
`test:telegram-coach` and `test:telegram-coach-webhook` from `backend/`.
The frontend coach suite passed all eight Chromium tests, including mobile
display with a mock response. The network privacy test passed. The HTTP and
Telegram fixtures used synthetic data and scripted responses. No live
provider or participant trials were performed for 6.1.

### Production release

Worker version `53c01ac7-0579-4030-b56e-2e002830d5fb` serves Phase 6.1.
Both coach flags were already enabled. The release retained all three cron
triggers and the existing daily limits. The disclosure endpoint returned
HTTP 200. No new migration or access approval was needed.

Keep these checks when changing the rule:

- With a fixed clock, check both UTC boundaries, exclusion of today and
  pre-creation dates, partial/sparse history, and the exact three-log minimum.
- Check an exact 25-point trigger, a just-below result, equal and increasing
  logging, falling logging, A-only and C-only shifts, a more pronounced change
  in either direction, a C tie, and suppression when either share moves the
  wrong way. Include different logged-day denominators.
- Exercise web and Telegram success and factual fallback. Check flags, consent,
  cross-user isolation, and Telegram access rechecks. Verify retries/replay
  preserve completed results, including older saved results without the insight.
  Keep raw habit text and evidence out of routine logs and analytics.

## 6.2 — Inspect the evidence for one answer

Scope a follow-up to the answer the user opens. The same weekday occurs twice
in the comparison, so use exact UTC dates. A date outside those two weeks
cannot support the observation. Looking up another week or interpreting
“the week before that” needs a separate history request.

Keep all 14 dates alongside the counts in the existing result. Replaying a
completed run should explain what the coach saw at analysis time, even after
someone edits a log. For older results, show saved totals and explain that
daily detail is unavailable. Reconstructing dates from current logs could
attribute the original observation to the wrong entries.

Distinguish days before habit creation, eligible days with no log, and logs
without a recognized level. Only the last of these counts as a logged day.
Two occurrences of each weekday give little support for a recurring pattern.
The records also lack historical goal targets. Show recorded levels without
inferring quantities, target changes or causes.

On web, open **Show evidence** and select a date. The browser uses the existing
response. In Telegram, **Show dates** asks Pravah to edit the same reply with
the daily breakdown. Telegram can retain those details under its own policies.
Neither action sends dates to OpenAI or creates another analysis.

The existing 24-hour run policy, deletion controls and feature flags apply.
No migration is needed. Deploy the Worker before the frontend if approved.
Rolling back the UI hides the panel. Rolling back the Worker stops new
snapshots; completed results retain their original fields until deletion.
An unfinished run from a different version may return `409` because the
evidence fingerprint now includes daily levels. Start a new analysis with
fresh consent in that case.

### Local verification

- The agent, access, recovery and ownership suites used synthetic records.
  Swapping two levels while preserving weekly counts left completed replay
  unchanged and stopped interrupted recovery before another model call.
  Provider requests and redacted traces excluded the daily breakdown.
- Ten Chromium tests passed with `pnpm test:e2e coach.spec.ts`, including
  mobile date selection, missing evidence, fallback, deletion and privacy.
  The network privacy test passed separately.
- Both Telegram coach suites used offline transports. They checked edited
  logs, missing and malformed saved evidence, forged buttons, ownership
  changes, deletion and unchanged model reservations.

### Live checks and release (2026-12-30)

All 120 offline evaluation rows passed. Four live `gpt-6-luna` smoke trials
on one synthetic scenario passed the rubric. A separate local HTTP test with
a live provider returned 3 versus 6 logged days and both seven-day snapshots.
The two provider calls excluded daily records. Changing a log and replaying
the key returned the same answer without another call. An approved second
account received `404` without a provider call. No owner pilot was run.

Worker `7310a193-2fd9-4c7d-a7e4-aa878f8a5079` retained all three cron triggers.
Production returned `200` with the updated disclosure and `401` for an
unauthenticated analysis. The release uses the existing access settings.

## Later work — deferred

| Phase | Scope |
| --- | --- |
| 6.3 Contextual suggestions | Use user-supplied context such as travel for suggestions in the current exchange. Test that the same evidence yields identical facts with or without that context. Treat context as untrusted, keep it out of durable memory and do not change goals or logs. |
| 6.4 Conversation continuity | Preserve the plan for user-owned exchanges, bounded retrieval, retention, opt-out and deletion; keep checkpoints separate. Test that follow-ups use the right conversation and that deleted history cannot reappear. |
| 6.5 Cross-habit answers | Preserve comparable date windows, bounded coverage, sparse-history caveats and habit drilldowns. Verify counts independently and test ambiguous names and ownership. |
| 6.6 Global web coach | Preserve the habit-page entry point and show habit scope from the global entry point. Keep web and Telegram histories separate by default and test that access and deletion apply in both. |
