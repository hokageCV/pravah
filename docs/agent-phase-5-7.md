# Habit coach: owner-first pilot protocol

**Decision, 2026-12-30:** The owner pilot is deferred, and wider rollout remains
on hold. Zero live pilot samples reviewed. The owner interview, smoke tests and
synthetic evaluation do not count as usage. The owner approved
[Phase 6.1 only for local work](agent-phase-6.md); deployment is not authorized.

Local baseline at `98614a6`: all [Phase 5.6 local checks](agent-phase-5-6.md#local-checks)
passed, including 11 selected Chromium tests, the network privacy test and
the backend fixtures for access, analysis and recovery. Vendor capture and
the deployed UI remain unverified in this review.

## Planned extension: Telegram (Phase 5.8)

Test single-habit questions via `/ask` and plain text in isolation. Require
explicit consent before each read-only analysis. If the pilot is separately
authorized after web preflight and the Telegram exit checks pass, enable the
linked owner's private chat only and test ordinary use for one week.

- Record web and Telegram results separately. For Telegram, tally questions
  started, abandoned before confirmation, answered entirely in chat and
  requiring the app. Exclude independent source verification from app use.
- Count requests that needed follow-up context or multiple habits. Record
  delivery failures and duplicate replies separately from analysis retries.
  Keep only aggregate counts, without chat identifiers or message text.
- Review whether the owner returned voluntarily and found the answers useful.
  A week alone cannot clear the wider-rollout gate.

## Daily review

Review normal, sparse and partial histories across several UTC days. Keep
only aggregate findings here. Delete sample sheets after aggregation. Replace
the pending row for each review period and list missing measurements explicitly.

| UTC period and channel | Normal / sparse / partial / unverified | Model / fallback / error / unresolved | Matched / mismatched / unchecked | Useful yes / no / unsure / skipped |
| --- | --- | --- | --- | --- |
| Pending | — | — | — | — |

For each period also record:

- **Latency:** time first submit to visible answer, including waits and retries.
  Give median, range and measured/answered. `agent_analysis.latencyMs` measures
  one handler invocation; report separately if used.
- **Cost:** in an authorized, isolated observation, sum `estimatedCostMicroUsd`
  across all requests for each answer, including retries. Divide the total by
  1,000,000 and the number of fully observed answers (model + factual fallback).
  Give coverage and flag conservative estimates for failed calls or missing
  usage. Report unanswered spend separately. If traces are missing or concurrent
  traffic prevents attribution, mark unknown. Never infer zero from a null field.
  Compare daily `SUM(reserved_micro_usd)` in `agent_reservations` by UTC `day`
  with the shared cap separately; it includes all users and isn't a bill.
- **Failures and retries:** tally safe fallback reason codes or unknown.
  Count client resubmissions separately from `retry` steps (`ready`/`stopped`
  describe backoff). Tool continuations don't count as retries. A `run_200`
  replay alone cannot identify the original answer type.
- **Decision:** review coverage, usefulness, synthetic retrieval cases and
  unresolved issues. For each significant failure, reproduce with a deterministic
  fixture, fix blockers and rerun the linked checks. Record results and limitations.
  Widen access only after recovery, web and Telegram checks pass, pilot findings
  are reviewed and no known isolation, consent, grounding or budget violations
  remain. Group access still requires explicit approval.

## Preflight

- **Historical evidence:** [Phase 5](agent-phase-5.md#deployed-recovery-verification--december-23-2026)
  recorded production replay/conflict checks and a return to coaching off. The lease-race,
  cancellation, deletion and expiry tests used an isolated Worker, development Turso and
  scripted responses. [Phase 5.6](agent-phase-5-6.md#live-browser-smoke-test--december-23-2026)
  checked browser recovery on a disposable local Worker with synthetic data and a live provider.
- **Verify before enabling:** Confirm the target database, migrations through `0008`, foreign keys,
  deployed Worker version, both Telegram triggers and the 15-minute agent prune trigger.
  Track the Phase 5 production expiry check separately: deletion of the control run
  and its steps after the scheduled prune remains pending until confirmed.
- **Credential and cap:** Install a fresh production `AGENT_API_KEY` as a Worker secret
  and retire the old temporary credential. Confirm pricing and limits of at most **$0.25
  in shared reservations per UTC day** and **five model reservations per user per UTC day**.
  Reservations are budget accounting. Agree on a pilot end time.
- **Roster and rollout:** With coaching off, the owner requests access in **Profile →
  Habit coach** and approves their own request in **Manage coach access** as admin. Verify
  the approved roster is owner-only before enabling; resolve any unexpected entries with the
  owner before changing access. Deploy and verify the Worker before the UI, then check the
  habit page hides coaching while disabled. Once enabled, verify an unapproved account gets
  `503` on analysis without a reservation. On the owner's habit page, read the disclosure,
  consent and check the analysis against source counts. Drop the response **after completion**,
  then retry and verify the same result without a new reservation. Confirm deletion works
  and private content stays out of analytics, session replay and error reports.
- **Telegram preflight:** Use synthetic data and a fake bot and provider first.
  Verify that a group chat, an unlinked sender and an approved non-owner cannot
  start analysis. Cancel a private question and verify no model reservation.
  Replay a confirmation and check for one analysis. Unlink during analysis and
  verify no result is delivered. Disable Telegram coaching and verify logging,
  reminders and web analysis still work. Review results with the owner before
  live testing. Group approval remains a separate decision after the trial.
- **Stop:** On a count mismatch, access or privacy issue, unexpected reservations, or
  at the agreed end, stop retries and set `AGENT_ENABLED=false`; redeploy and verify
  unavailability. Keep pruning enabled. Cancel or delete runs as needed through the Phase 5
  owner controls; confirm any approval changes with the owner.

## Manual observation

1. **Check the source first.** Have the participant check their own active habit's log
   history, or use an authorized read-only query scoped to both owner and habit. Work
   independently of the coach payload. For the submission's UTC date, use labels 14–8 days
   ago (prior) and 7–1 days ago (recent). Exclude today and pre-creation labels; include
   the UTC creation day. Tally eligible days, distinct logged dates and A/B/C per window.
   Compare with both displayed windows and the observation; unlogged days are unknown.
2. **Classify each original submission once.** Use **unverified** if source counts cannot
   be established; otherwise **partial** if either window has fewer than seven eligible
   days, **sparse** if both are full with at most one logged day combined, or **normal**
   if both are full with at least two logged days combined. Separately record one terminal
   outcome: model, factual fallback, unavailable/error, or unresolved at cutoff. A pending
    response, retry or replay stays with the original submission.
3. **Record the minimum.** In a restricted manual sheet use a pilot-local sample number,
   category, outcome, count match/mismatch/unchecked and retry/replay observed or unknown.
   Keep source labels and counts in the participant's session. Copy no questions, responses,
   screenshots, names, account/habit/run IDs, keys or raw traces. Leave analytics and
   error-reporting capture exclusions in place; use existing redacted evidence only.
4. **Ask and follow up.** Optionally ask whether the comparison was clear and useful and
   whether the clarification helped. Record fixed choices (yes/no/unsure/skipped) and
   issue tags, without verbatim feedback. At the agreed follow-up, ask whether usefulness
   held or an issue recurred; record unknown/no reply explicitly. Capture follow-up needs
   only as a synthetic case shape: **context-dependent** (e.g. needs an earlier comparison
   that exists but is outside the current request) or **missing data** (e.g. needs planned
   days that were never recorded). Any new analysis requires fresh consent, a new key and
   remaining budget.
