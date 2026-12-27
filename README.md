# Future Timeline: AI in 2027

**Live monitor: https://tkreek.github.io/future-timeline/** · [Product plan](docs/PLAN.md) · [Runbook](docs/RUNBOOK.md)

A working brainstorm on how AI could reshape 2027: scenarios, impacts by domain, a speculative quarter-by-quarter timeline, and a set of dated predictions with probabilities that we score at the end of the year.

Started 2026-12-27.

## Product

A scenario-weighted, scored forecast that is updated from news every day and reviewed every week:
- `model/`: scenarios, 30 indicators with per-scenario bands, 55 locked questions, and a release calendar
- `pipeline/`: fetchers (FRED, Indeed, Zillow, prediction markets, RSS)
- `engine/`: tempered Bayesian scenario updates, forecasts, scoring
- `site/`: the Astro dashboard
- `agent/`: daily and weekly playbooks and sources for the scheduled AI runs
- `core/`: schemas, validator, evidence tooling
- `data/`: everything generated, with git as the audit trail

```
npm ci && npm run validate && npm test && npm run dev
```

## Brainstorm layout

| Path | What's in it |
|---|---|
| [`baseline.md`](baseline.md) | Where things stand going into 2027 (verify and update) |
| [`scenarios/`](scenarios/) | Three full scenarios for how 2027 could play out |
| [`domains/`](domains/) | Impacts by area: capabilities, economy, software, science, geopolitics, policy, society, energy and compute |
| [`timeline.md`](timeline.md) | A speculative quarter-by-quarter 2027 timeline |
| [`predictions.md`](predictions.md) | Predictions with probabilities, locked and scored on 2027-12-31 |
| [`signposts.md`](signposts.md) | Leading indicators that tell us which scenario we're in |
| [`deep-dives/`](deep-dives/) | Longer explorations of specific questions |
| [`research/`](research/) | Data checks against real-world releases |
| [`inbox.md`](inbox.md) | Raw ideas not yet sorted into a file |

## Conventions

- **Confidence tags:** `[likely]` above 70%, `[plausible]` 30–70%, `[wildcard]` below 30% but high impact.
- **Signposts:** each major claim should name what we'd see early if it were coming true.
- **Predictions are append-only after the lock date.** To change your mind, add a revised entry with a date. Don't edit the original.
- **Raw first, tidy later.** Drop half-formed ideas in `inbox.md` and move them into a domain file once they firm up.

## Domain file template

Each file in `domains/` uses the same sections:

1. Baseline (late 2026)
2. Likely in 2027
3. Plausible
4. Wildcards
5. Signposts
6. Open questions
