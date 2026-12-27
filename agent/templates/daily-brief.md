---
# Copy to data/briefs/daily/YYYY-MM-DD.md. Frontmatter must match DailyBriefMeta (core/src/schema.ts).
# Delete these comment lines in the copy. Quote the date so YAML keeps it a string.
date: "YYYY-MM-DD"
headline: "One sentence, about 15 words: the single most decision-relevant thing today."
# Every evidence id cited in the body, in the order cited (each must exist in data/evidence/*.jsonl).
evidence: [ev-xxxxxxxxxxxx, ev-yyyyyyyyyyyy]
# Copy `provisional` from data/scenarios/nowcast.json (rounded to 3 dp, must sum to 1 ±1e-6).
scenarioNowcast: { steady: 0.550, acceleration: 0.200, turbulence: 0.250 }
---

## The short version
<!-- 2–4 sentences. What happened, why it matters for 2027, and whether it changes anything. If nothing
     moved, say "A quiet day" and name the one thing worth knowing. -->

## What happened
<!-- 3–8 bullets, most important first. One line each: claim, source, evidence id, and the impact tags in brackets. -->
- **<Headline-style claim.>** <One sentence of context.> ([Source](https://…), `ev-xxxxxxxxxxxx`) [Q012 ↑2, indicator:metr-time-horizon]
- …

## Indicator updates
<!-- New observations today (fetched or manual). Compare to the scenario bands: which band is the value in,
     z-score vs the steady band (from nowcast.json indicatorStatus). Omit the section if there are none. -->
| Indicator | Period | Value | Prior | Closest scenario | Note |
|---|---|---|---|---|---|
| <name> (`<id>`) | YYYY-MM | <value + unit> | <previous> | steady / acceleration / turbulence | <fetched / manual: source> |

## Nowcast (provisional, not official)
<!-- From data/scenarios/nowcast.json. Official numbers change only at the weekly review. -->
| Scenario | Official (last weekly) | Provisional today | Δ |
|---|---|---|---|
| Steady Compounding | 55.0% | 55.0% | +0.0 pp |
| Acceleration | 20.0% | 20.0% | +0.0 pp |
| Turbulence | 25.0% | 25.0% | +0.0 pp |

**Biggest provisional question moves:** <Q0xx title: official → provisional (±pp)>, …  (or "none above 1 pp")

## On the calendar
<!-- Releases today and in the next 3 days from model/calendar.yaml, and what we expect from each. -->
- **YYYY-MM-DD:** <release> — watching <indicator/question>; consensus/expectation <…>

## Watching
<!-- Open threads: unconfirmed reports, things to verify, pending data. One line each. -->
- …

---
<sub>Run `daily-YYYY-MM-DD` · <N> candidates triaged · <M> evidence items added · <K> manual observations · fetch: <ok/failed sources></sub>
