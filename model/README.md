# model/: the forecasting model (human-edited YAML)

The model is three linked files. All of them are validated against the zod schemas in `core/src/schema.ts`, which is the contract.

| File | Contents | Schema |
|---|---|---|
| `scenarios.yaml` | 3 scenarios (steady / acceleration / turbulence) with lock-date priors .55 / .20 / .25 | `Scenario` |
| `indicators.yaml` | ~30 measurable series. Each has a baseline and a 90% band per scenario at fixed checkpoints | `Indicator` |
| `questions.yaml` | ~55 binary forecast questions with P(yes \| scenario), resolution criteria and market matches | `Question` |
| `calendar.yaml` | Upcoming data releases, linked to indicator and question ids | `Release` |

How it fits together (see `docs/PLAN.md` §2):

```
indicator observation x  →  likelihood under each scenario's band  →  weekly Bayesian scenario update
scenario probabilities   →  P(yes) = Σ_s P(s) · pGivenScenario_s, then + adjustment (log-odds)
```

Check everything loads:

```sh
node -e "import('./core/src/index.ts').then(m=>{const i=m.loadIndicators(),q=m.loadQuestions();console.log(i.length,q.length)})"
```

## Indicators (`indicators.yaml`)

- **id**: kebab-case. It's also the file name in `data/indicators/<id>.json`. Never rename an id. Retire it instead (see below).
- **source.method** is one of `fred`, `indeed`, `zillow` or `manual`. Other enum values (`epoch`, `census-btos`, `nyfed`) exist in the schema but have no fetcher yet, so those sources are `manual` for now.
  - `fred`: `config: { seriesId: "UNRATE" }`. Every series ID here was checked against `https://fred.stlouisfed.org/graph/fredgraph.csv?id=<ID>` on 2026-12-27. Note that Information-sector JOLTS exists only as NSA (`JTU5100*`); there are no `JTS5100*` IDs.
  - `indeed`: `config: { category: "<display_name>" }`, using the exact `display_name` in `US/job_postings_by_sector_US.csv` from github.com/hiring-lab/job_postings_tracker (e.g. `Software Development`). Use `{ category: "total" }` for `US/aggregate_job_postings_US.csv` (variable `total postings`, SA column).
  - `zillow`: `config: { regionName: "San Francisco, CA" }`, using the ZORI metro `RegionName` from `Metro_zori_uc_sfrcondomfr_sm_month.csv`.
  - `manual`: `config: { lookup: "where to find the number" }`. The daily agent records observations with a source URL.
- **transform** (`level` | `yoy_pct` | `yoy_change`) is applied by the fetcher before storing. **Baseline and bands are always in transformed units.** For example, `sf-rent-yoy` stores % YoY, not dollars.
- **Observation dates**: FRED/Indeed/Zillow use the period date as published (FRED months and quarters are dated at period start, so a 2027:Q1 FRED value is dated 2027-01-01). For manual series, use the as-of date: the last day of the reference period for monthly and quarterly data (e.g. Challenger March → 2027-03-31, capex Q1 → 2027-03-31), or the publication or release date for irregular measurements (METR, ECI, GDPval, lab announcements).
- **Year-to-date indicators** (`challenger-ai-job-cuts-ytd`, `state-ai-bills-enacted`) reset each January. Their bands are cumulative within 2027.
- **expectations**: every scenario has bands at the same four checkpoints, `2027-03-31`, `2027-06-30`, `2027-09-30` and `2027-12-31`. Each band is an honest **90% interval** (σ ≈ (high − low)/3.29). Bands should differ across scenarios only where theory says they should. If an indicator can't discriminate, give it a low `weight` rather than fake-narrow bands.
- **scale: log** for exponential quantities (METR horizon, training compute, revenue, Challenger counts, Nasdaq). The engine then works in log space.
- **weight** (0.2–1.0) is how diagnostic the indicator is. Highly correlated indicators (e.g., the four labor-market payroll series) should not all carry high weight, because τ = 0.25 tempering only partly handles double-counting.
- **aiImpactDirection** is the direction that signals *more AI impact*. Use `ambiguous` for turbulence-type indicators (Nasdaq, credit spreads, mortgage rates, SF housing).
- **relatedQuestions** must mirror `questions[].indicators`, so if a question lists an indicator, the indicator should list the question.

## Questions (`questions.yaml`)

- **id**: `Q001`, `Q002`, … and never reused. `legacyId` maps Q001–Q020 to P01–P20 in `predictions.md` (now a historical record; this file is canonical).
- **title**: a yes/no question. **resolution.criteria** must be objective enough that two people with the source in hand would agree. Name the exact series, vintage ("as first published", "both as published in the same release"), threshold, and how ties work. **resolution.date** is the latest date by which it resolves; data released after the event window can push it later (e.g., Dec-2027 payrolls → 2028-01-15).
- **pGivenScenario**: P(yes) conditional on each scenario. It's not a distribution, so the three values needn't sum to 1. This is what makes the model explanatory, so make sensitivities real (labor questions should be higher in acceleration and turbulence, and capex and equity questions lower in turbulence) and leave genuinely scenario-independent questions flat (e.g., Q046 FDA decision, Q016).
- **adjustment**: cumulative log-odds shift, starting at 0. Changes are capped at ±0.5 per week and need a written reason plus evidence ids (logged in `data/forecasts/`).
- **markets**: only markets someone has actually verified (API or page fetch). `ref` is the Manifold market id, the Polymarket market slug, the Kalshi market ticker, or the Metaculus question id. `comparability`:
  - `exact`: same event, threshold and deadline.
  - `close`: same event, but the deadline, threshold or definition differs a little.
  - `loose`: related, but don't treat as a direct benchmark.
- **indicators**: ids that inform the question, which must exist in `indicators.yaml`.
- **createdOn / lockedOn**: launch questions have `createdOn: 2026-12-27` and `lockedOn: 2027-01-07`.
- At least a third of the questions should resolve by mid-year (currently 22 of 55, by 2027-06-30) so calibration feedback arrives early.

## The lock (2027-01-07) and what may change afterwards

After a question's `lockedOn` date, these fields are **frozen**: `title`, `category`, `resolution.*`, `pGivenScenario`, `createdOn` and `lockedOn`. The validator checks this against git history. Indicator `expectations`, `baseline`, `weight` and `source` are likewise frozen at the lock, because they drive the scenario update. Changing them is a **model revision**, which needs a dated entry in the weekly review's `modelChanges`.

What may change after the lock:
- `adjustment`, but only through the weekly review, within the cap, with a rationale and evidence.
- `status`, `resolvedOn` and `resolutionNote` when a question resolves (`open → resolved_yes | resolved_no | annulled`). Always cite the source in `resolutionNote`.
- `markets`: you can add newly verified matches, or remove a market that turns out to be non-comparable. Note the change in the weekly review.
- `notes`: you can append context. Don't rewrite history.
- Typo fixes in `notes` or `description` that don't change meaning.

## Adding a question (weekly reviews only)

New questions are proposed by the daily or weekly agent and **only added at a weekly review**, never retroactively.
1. Take the next unused id (check the highest `Q###` in the file, including retired ones).
2. Write crisp criteria, a source and a date. Check that no existing question already covers it.
3. Set `pGivenScenario` and check the mixture against current scenario probabilities. Note the reasoning in `notes`.
4. Set `createdOn` to the review date and `lockedOn` to the same date (questions added after launch lock immediately), with `adjustment: 0`.
5. Link indicators (and add the question id to each indicator's `relatedQuestions`) and any verified markets.
6. Record it in the weekly review's `modelChanges`. Keep the active set at about 60 questions or fewer.

## Retiring a question or indicator

Never delete. Deleting breaks history and scoring.
- **Question**: set `status: annulled`, set `resolvedOn`, and give a `resolutionNote` explaining why (source discontinued, criteria proven ambiguous, event made moot). Annulled questions are excluded from Brier scores.
- **Indicator**: set `weight: 0` (the schema allows it), record why in `rationale` via a dated note, and log it as a model revision. Keep the entry so historical observations still render.

## Notes on the launch content (2026-12-27)

- `predictions.md` was drafted from mid-2026 knowledge. Several P-questions had **already effectively resolved** in 2026 and were re-thresholded to stay informative (see each question's `notes`): P01 METR ≥40 h → ≥320 h (GPT-6 Astra measured 40 h, Nov 2026), P09 20-year-old problem → Millennium Prize Problem (AI disproved Erdős's unit-distance conjecture, May 2026), P12 ≥10 robotaxi metros → ≥30 (Waymo already in ~15), and P17 GDPval ≥80% → ≥90% (GPT-5.5 scored 84.9%, Apr 2026). P04 was reframed to an OpenAI IPO because Anthropic listed on 2026-11-19.
- The mixtures of Q004, Q006, Q014 and Q015 deliberately differ from `predictions.md` by more than ±0.03, because evidence since the draft changed them: Anthropic's IPO, the Democratic Congress, Apple overtaking Nvidia, and Pew's 2026 usage data. All other migrated questions are within ±0.03.
- Baselines that could not be verified from a primary source are flagged in `baseline.note`: GDPval best (secondary trackers), Q3-2026 Microsoft capex (inferred), the OpenAI revenue run-rate (definitions differ), and China's rare-earth suspension extension (single source).
