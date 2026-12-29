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

## Later work — deferred

| Phase | Scope |
| --- | --- |
| 6.2 Evidence follow-ups | Explain which windows, logged days and level counts support a claim. Test explicit date selection and unavailable evidence first. Explore weekday patterns and goal context only with sufficient data; do not infer quantities or past targets from levels. Bound date ranges and test ambiguous references, missing records and ownership. |
| 6.3 Contextual suggestions | Use user-supplied context such as travel for suggestions in the current exchange. Test that the same evidence yields identical facts with or without that context. Treat context as untrusted, keep it out of durable memory and do not change goals or logs. |
| 6.4 Conversation continuity | Preserve the plan for user-owned exchanges, bounded retrieval, retention, opt-out and deletion; keep checkpoints separate. Test that follow-ups use the right conversation and that deleted history cannot reappear. |
| 6.5 Cross-habit answers | Preserve comparable date windows, bounded coverage, sparse-history caveats and habit drilldowns. Verify counts independently and test ambiguous names and ownership. |
| 6.6 Global web coach | Preserve the habit-page entry point and show habit scope from the global entry point. Keep web and Telegram histories separate by default and test that access and deletion apply in both. |
