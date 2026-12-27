# Future Timeline: Product Plan

*v1 drafted 2026-12-27. Target: MVP live before the forecast lock on **2027-01-07**.*

## 1. What it is
**A living, scored forecast of AI's impact on 2027.** It's a public-facing monitor that:
- holds an explicit **model** (scenarios → indicators → forecast questions),
- ingests **news and data every day** (an evidence log, indicator updates, market prices),
- **updates the model every week** with written reasoning,
- and **keeps score**: every forecast is timestamped, versioned in git, and graded with Brier scores against reality and against prediction markets.

The narrative pitch: *FiveThirtyEight's forecast UX + Our World in Data's indicator rigor + superforecaster discipline, applied to AI in 2027.*

What makes it different from existing AI forecasts:
1. **Scenario-conditioned.** Every question decomposes into P(yes | scenario), so you can see *why* a forecast moved.
2. **Indicators with predicted paths.** Each tracked metric has a forecast *band per scenario*, and reality plotted on top shows which world we're in.
3. **Daily evidence, weekly updates.** Fast intake, slow and deliberate updating, which avoids news-driven whiplash.
4. **Honest track record.** Calibration and Brier scores, us vs. markets, from day one. Short-horizon questions give early feedback.

## 2. The model
```
Drivers (capabilities, compute, adoption, capital, policy, geopolitics)
   ↓
Indicators (≈30 measurable series, each with a 90% band per scenario over time)
   ↓   likelihood of observations under each scenario
Scenarios (Steady Compounding / Acceleration / Turbulence), probabilities updated weekly
   ↓   P(yes) = Σ P(scenario) · P(yes | scenario), plus a capped judgmental adjustment
Forecast questions (≈40–60 binary questions with explicit resolution criteria and dates)
```

### 2.1 Scenario updating (Bayesian, tempered)
For each new indicator observation *x* at date *t*:
- Interpolate each scenario's expected band at *t* → mean μₛ, σₛ = (high − low) / 3.29 (90% interval). Use log space for indicators with `scale: log`.
- Likelihood Lₛ = Normal(x; μₛ, σₛ).
- Weekly posterior: P'(s) ∝ P(s) · Π Lₛ^(wᵢ·τ), where wᵢ is the indicator weight and τ = 0.25 is a tempering factor (indicators are correlated, so don't double-count).
- Floor each scenario at 3%, and cap any scenario's weekly move at ±10 percentage points unless a reviewer overrides with a written rationale.
- The **daily run computes a "nowcast"** (preview, not official). The **weekly run commits** official numbers.

### 2.2 Question forecasts
- `P(yes) = Σₛ P(s) · pₛ`, then apply `adjustment` (a shift in log-odds, capped at ±0.5 per week, always with a rationale and cited evidence).
- After the lock date: P(yes | scenario) values are frozen. Changes flow through scenario probabilities and logged adjustments only. Any change to model structure is a logged **model revision**.
- Resolution: `open → resolved_yes | resolved_no | annulled`, with the source cited.

### 2.3 Scoring
- Brier score per question (time-averaged over the question's life *and* the final forecast), log score, and a calibration plot (10 bins).
- Benchmarks: matched prediction-market prices (Metaculus, Manifold, Polymarket, Kalshi) where a comparable market exists, plus a "no-change" baseline (our lock-date forecast held constant). This shows whether the updating adds value.

## 3. What we predict
**Forecast questions**, about 50 at launch, spread across categories and **across resolution dates** (about a third resolve by mid-2027, for fast calibration feedback):

| Category | Example questions |
|---|---|
| Capabilities | METR horizon ≥ X hours by date; GDPval ≥ 80%; open-weight model within N months of frontier; FrontierMath / ARC-AGI thresholds |
| Labor | Unemployment ≥ 5%; Information employment down YoY; recent-grad unemployment; Indeed entry-level postings; Challenger AI-cited cuts ≥ N; first mid-level engineering layoff wave at a Big Tech firm |
| Economy & markets | Hyperscaler capex up YoY; Nasdaq-100 20% drawdown; frontier-lab IPO filing; Nvidia #1 market cap; labor share falls |
| Compute & energy | Gigawatt-scale campus online; electricity CPI YoY ≥ X; China rare-earth export tightening; TSMC Arizona milestone |
| Adoption | Census BTOS AI-use rate ≥ X%; majority of US adults use AI weekly; Anthropic Economic Index shifts |
| Policy & geopolitics | Federal preemption enacted; EU AI Act delay; frontier weight theft confirmed; US–China agreement |
| Society | Major AI-companion legislation; human-made labeling standards; anti-AI ballot measures |

**Indicators**, about 30 time series, each with scenario bands (see §5 for sources).

**Scenarios:** three, with priors of 55/20/25.

## 4. Product surfaces
| Page | Contents | Inspiration |
|---|---|---|
| **Home: "The 2027 Monitor"** | Scenario probabilities over time (stacked area plus a "what changed" log), this week's top movers, today's brief, an indicator strip with on-track/off-track badges, an upcoming data-release calendar | FiveThirtyEight forecast home |
| **Forecasts** | A board of all questions: current p, 7- and 30-day change, sparkline, market comparison, category filter | Metaculus / Good Judgment Open |
| **Question detail** | Probability over time with evidence markers, a breakdown by scenario, resolution criteria, linked evidence, market comparison | FiveThirtyEight question pages |
| **Indicators** | A grid by category. The detail view is a **fan chart**: the three scenario bands with actual observations plotted on top. "Which world are we in?" | Our World in Data grapher, central-bank fan charts |
| **Scenarios** | Narratives, probability history, a signpost status board | AI 2027 dashboard sidebar (structure only) |
| **Evidence log** | A filterable feed: date, source, summary, impact tags | — |
| **Briefs & reviews** | Daily brief archive; weekly reviews with before/after numbers and reasoning | — |
| **Deep dives** | The essays, cross-linked to questions and indicators | — |
| **Track record** | Calibration plot, Brier vs. markets vs. no-change baseline, a resolved-questions ledger | Metaculus track record |
| **Methodology & credits** | How the model works, all sources, borrowed work | — |

Design system: the reference palette from the dataviz skill (validated categorical slots, dark and light modes), thin marks, hover tooltips everywhere, a table view for every chart.

## 5. Sources
### 5.1 Structured (fetched by deterministic code, no API keys needed for MVP)
| Source | What we pull | Access |
|---|---|---|
| FRED (St. Louis Fed) | UNRATE, USINFO, USPBS, CES6054150001 (computer systems design), JOLTS series, labor share, productivity, electricity CPI, NASDAQ100, mortgage rates, HY spreads, Case-Shiller SF, PPI legal services | Keyless CSV: `fredgraph.csv?id=` |
| Indeed Hiring Lab | Postings indices by occupation (software dev, etc.), overall postings | GitHub `hiring-lab/job_postings_tracker` CSV |
| Epoch AI | Notable models (training compute), benchmarks hub, ECI, hardware, frontier data centers | Public CSV downloads (CC-BY) |
| Census BTOS | Share of firms using AI | Public data files |
| Zillow ZORI | SF and metro rents | Public CSV |
| Prediction markets | Prices for matched questions | Manifold (open API), Polymarket (Gamma API), Kalshi (public market data), Metaculus (API, may need token) |
| NY Fed | Recent-grad unemployment and underemployment | Quarterly page / Excel |

### 5.2 Agent-read (the daily run uses web search, RSS, and page reads, then writes structured evidence)
- **Capability measurements:** METR, Epoch Benchmarking Hub, Artificial Analysis, LMArena, ARC Prize, SWE-bench, GDPval updates, lab blogs (OpenAI, Anthropic, Google DeepMind, Meta, xAI, DeepSeek, Qwen, Mistral).
- **Labor:** BLS releases (Employment Situation, JOLTS), Challenger reports, ADP and Stanford Digital Economy Lab, Revelio Labs, Yale Budget Lab AI labor tracker, Indeed Hiring Lab posts, layoffs.fyi.
- **Adoption:** Anthropic Economic Index, Ramp AI Index, St. Louis Fed generative-AI adoption survey, OpenRouter rankings, company user-count announcements.
- **Economy and compute:** hyperscaler earnings and capex guidance (SEC EDGAR), Nvidia, TSMC, ASML, and SK Hynix results, Epoch data-center hub, EIA and LBNL interconnection queues, PJM.
- **Policy:** Federal Register, congress.gov, MultiState and IAPP AI legislation trackers, EU AI Office, China MOFCOM export notices.
- **Analysis and newsletters:** Import AI, Transformer, Zvi Mowshowitz, Epoch's Gradient Updates, SemiAnalysis (free posts), Stratechery, Exponential View, Understanding AI, Hacker News front page.
- **Incidents and society:** AI Incident Database, Pew and Gallup AI surveys.

The full list lives in `agent/sources.yaml`, with category, cadence, and fetch method.

## 6. Whose work we borrow (because it's better than ours)
| Work | What we take | How |
|---|---|---|
| **METR** time-horizon research | The core capability metric and its doubling-time trend | Cite and plot their published measurements |
| **Epoch AI** (datasets, ECI, GATE model, data-center hub) | Compute, training-run, hardware, and benchmark data. GATE as a sanity check on economic scenarios. | CC-BY data with attribution |
| **AI 2027 / AI Futures Project** | Scenario-plus-dashboard structure, compute and timelines thinking | Inspiration and links only. No copying of content or look. |
| **Tetlock / Good Judgment** | Base rates, granular probabilities, frequent small updates, Brier scoring | Method |
| **Forecasting Research Institute** (LEAP, XPT) | Expert panel forecasts on AI as reference points | Link and compare |
| **FiveThirtyEight** forecast UX | Probability over time, "what changed," scenario breakdowns | Design pattern |
| **Our World in Data** grapher | Indicator chart standards, source notes, CC-BY ethos | Design pattern |
| **Metaculus, Manifold, Polymarket, Kalshi** | Crowd benchmarks | APIs, matched questions |
| **Anthropic Economic Index** | Task- and occupation-level adoption | Open dataset |
| **Stanford Digital Economy Lab ("Canaries")**, **Yale Budget Lab** | Labor-impact measurement methods | Cite; replicate where data allows |
| **Indeed Hiring Lab** | Postings by occupation and seniority | Open CSV |
| **Shell scenario planning** | The scenario method itself | Method |

## 7. Operating loops
### Daily run (about 20–40 minutes, scheduled agent)
1. `npm run fetch`: structured fetchers update `data/indicators/*` and `data/markets/latest.json`.
2. `npm run news:candidates`: RSS sweep → deduplicated candidates in `data/inbox/`.
3. The **agent** triages candidates plus targeted web searches (per `agent/playbooks/daily.md`) → writes evidence via `npm run evidence:add`. It records manual observations for indicators that have no API.
4. `npm run nowcast`: provisional scenario and question deltas.
5. The agent writes `data/briefs/daily/YYYY-MM-DD.md`.
6. `npm run validate && npm run build` → commit and push.

### Weekly review (Sundays)
1. `npm run update:weekly`: official Bayesian scenario update → new forecasts written to history.
2. The **agent** reviews the week's evidence: proposes capped adjustments with rationale, checks resolutions, flags model problems, and proposes new questions (new questions start after the next weekly review, never retroactively).
3. Writes `data/reviews/weekly/YYYY-Www.md` (before/after, reasoning, learnings).
4. `npm run score`: updates the track record.
5. Validate, build, commit.

### Guardrails
- Locked fields can't change after the lock date (enforced by `npm run validate` against git history).
- Every probability change needs a reason, plus evidence IDs where there are any.
- No silent edits: git history *is* the audit trail.

## 8. Architecture
- **Monorepo, TypeScript on Node 24** (native type-stripping, so no build step for scripts), npm workspaces.
  - `core/`: zod schemas and types, model and data loaders, the validator. **The contract every other package uses.**
  - `pipeline/`: fetchers (FRED, Indeed, Epoch, Zillow, markets, RSS).
  - `engine/`: scenario update, forecast computation, nowcast, scoring.
  - `site/`: Astro static site, Observable Plot charts, reading `model/` and `data/` at build time.
  - `agent/`: playbooks for the daily and weekly runs, `sources.yaml`, templates.
  - `model/`: YAML, human-edited (scenarios, indicators, questions, drivers).
  - `data/`: generated plus agent-written JSON, JSONL, and Markdown. Git-tracked.
- **Storage: git as the system of record for v1.** About 50 evidence items a day is about 18k a year, which is trivial in JSONL. It's auditable, diffable, and needs no operations.
- **Neon (phase 2, optional):** add when we need semantic search over the evidence archive for weekly reviews, or a public API. Postgres plus pgvector covers vectors too, so **Astra isn't needed**.
- **Hosting (decision pending):** the site is static. Options: make the repo public and use GitHub Pages (a public track record is a feature for a forecasting product), or Cloudflare Pages / Vercel with the repo kept private.
- **Scheduling (decision pending):** a T3 scheduled task on this machine, or a Claude cloud scheduled task (runs when the laptop is off).

## 9. Milestones
| Milestone | Scope | Target |
|---|---|---|
| **M0: Foundations** | Contracts, model content v1, fetchers, engine, site skeleton | 2026-12-28 |
| **M1: MVP** | All pages with real data, first daily run, first nowcast | 2027-01-03 |
| **M2: Lock** | Questions and per-scenario probabilities locked, public launch | 2027-01-07 |
| **M3: First weekly loop** | Weekly update, review, scoring scaffolding | 2027-01-10 |
| **M4: Markets and track record** | Matched market comparisons, calibration page | 2027-01-31 |
| **Phase 2** | Neon evidence search, driver-graph visualization, numeric/quantile questions, email digest | Q1 2027 |

## 10. Risks
- **Overfitting to news:** handled by tempering, weekly-only official updates, and capped adjustments.
- **Correlated indicators double-counting:** handled by τ and per-indicator weights. Review in month 1.
- **Unverifiable manual observations:** every manual point needs a source URL.
- **Scope creep in questions:** cap at about 60 active questions. Retire or replace only at weekly reviews.
- **Copying others' look:** borrow methods and data with attribution, not designs or content.
