---
# Copy to data/reviews/weekly/YYYY-Www.md (ISO week). Frontmatter must match WeeklyReviewMeta (core/src/schema.ts).
# Delete these comment lines in the copy.
week: "YYYY-Www"
date: "YYYY-MM-DD"            # the Sunday the review ran
headline: "One sentence: how the picture of 2027 changed this week, and why."
# Official scenario probabilities before and after `npm run update:weekly` (each must sum to 1 ±1e-6).
# before = the previous weekly (or prior) snapshot in data/scenarios/history.json; after = the snapshot written today.
scenariosBefore: { steady: 0.550, acceleration: 0.200, turbulence: 0.250 }
scenariosAfter: { steady: 0.550, acceleration: 0.200, turbulence: 0.250 }
# Every question whose official p moved ≥ 1 pp, plus every question with an adjustment or resolution this week.
# reason: name the mechanism ("scenario shift", "adjustment +0.2: …", "resolved YES") and cite evidence ids.
questionChanges:
  - { id: Q001, from: 0.200, to: 0.230, reason: "Adjustment +0.20 log-odds: <why> [ev-xxxxxxxxxxxx, ev-yyyyyyyyyyyy]" }
# Model revisions, new questions, retired questions, source changes. Empty list if none.
modelChanges: []
---

## Summary
<!-- 3–5 sentences: the week in one paragraph. Lead with what changed in the numbers, then the main evidence. -->

## Scenario update
| Scenario | Before | After | Δ |
|---|---|---|---|
| Steady Compounding | 55.0% | 55.0% | +0.0 pp |
| Acceleration | 20.0% | 20.0% | +0.0 pp |
| Turbulence | 25.0% | 25.0% | +0.0 pp |

**Drivers** (from the snapshot's `drivers` / the update-weekly output): <indicator: observation → which scenario it favored, by how much>.
<!-- Note any floor (3%) or cap (±10 pp) binding. -->

## Question changes
<!-- One subsection per question with an adjustment, plus a table of the other ≥1 pp movers.
     For each adjustment: previous cumulative adjustment → new, the weekly delta (≤ ±0.5 log-odds),
     rationale (what the scenario mixture misses), and evidence ids. -->
### Q0xx — <title>
- Official p: <from> → <to> (<±pp>). Adjustment: <prev> → <new> log-odds (Δ <±x>).
- Why: <reasoning>. Evidence: `ev-…`, `ev-…`.

| Question | From | To | Δ | Mechanism |
|---|---|---|---|---|

## Resolutions
<!-- Questions resolved or annulled this week: outcome, resolvedOn, the source, and our final p. "None" if none. -->

## Model health
<!-- 1. Indicators outside all scenario bands (|z| > 1.645 vs every scenario): list, and propose a fix (logged below if made).
     2. Correlated indicators that moved together this week (double-counting risk): which, and what we did.
     3. Fetch or data problems: stale series, failed sources, revisions.
     4. Evidence balance: categories with no evidence this week. -->

## Model revisions
<!-- Required for ANY change to locked fields (pGivenScenario, resolution, indicator expectations/baseline) after the lock.
     For each: what changed (old → new), why, the evidence, and the "MODEL REVISION" note added to the question/indicator.
     Write "None." if none. -->
None.

## New questions
<!-- Proposed this week. createdOn = next Monday or later (never retroactive). Title, resolution criteria and date,
     pGivenScenario with one-line reasoning per scenario, and linked indicators. "None" if none. -->

## Calibration notes
<!-- What we learned: misses, near-misses, where we were overconfident, and how markets compared (data/markets/latest.json). -->

## Next week
<!-- Calendar releases and events that could move the forecast, and what would surprise us. -->
