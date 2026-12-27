# engine/

The forecasting engine: band interpolation, the tempered Bayesian scenario update, question forecasts, the daily nowcast, the official weekly update, and scoring. Everything numeric is a pure function in `src/*.ts`. The CLIs in `src/cli/*.ts` are thin wrappers: load the data, call those functions, validate against the core zod schemas, and write with `writeJson`.

| File | What it does |
|---|---|
| `src/bands.ts` | Expected band for indicator × scenario × date, plus μ and σ (with a σ floor), linear or log space |
| `src/update.ts` | Log-likelihoods, the tempered posterior, floor/cap projection, observation selection (consume-once) |
| `src/forecast.ts` | P(yes) = mixture + log-odds adjustment, clamped; resolved and annulled questions |
| `src/score.ts` | Brier scores (final, time-averaged), no-change baseline, market benchmark, calibration |
| `src/ops.ts` | Snapshot, forecast-point, nowcast and update-plan builders (pure, run over the loaded state) |
| `src/state.ts` | I/O: loads the model/data tree (honors `FT_ROOT`), the `consumed.json` and `latest.json` schemas |
| `src/util.ts` | Math, ISO week, date and arg helpers |

## CLIs

```sh
node engine/src/cli/init.ts [--date YYYY-MM-DD]          # idempotent bootstrap (no npm script yet)
npm run nowcast -- [--date D] [--tau 0.25] [--floor 0.03] [--cap 0.10]
npm run update:weekly -- [--date D] [--note "..."] [--tau T] [--floor F] [--cap C] [--dry-run] [--force]
npm run score
```

- **init** writes a `prior` snapshot to `data/scenarios/history.json` if that file is empty. If `data/forecasts/history.json` is empty, it adds `initial` points for every open question and writes `data/forecasts/latest.json`. It never overwrites existing data, so running it twice is a no-op.
- **nowcast** (daily) starts from the last snapshot and applies all pending (unconsumed) observations without marking them consumed. It writes `data/scenarios/nowcast.json` with the official and provisional scenario probabilities, official and provisional p for open questions, and each indicator's status: latest observation, z-score per scenario, and the closest scenario (smallest |z|). It also prints a summary.
- **update:weekly** does the official update. It appends a `weekly` snapshot whose drivers hold each indicator's contribution `w·τ·logL_s`, centered across scenarios (centering doesn't change the posterior, but it makes the numbers readable). It appends the newly consumed observations to `data/scenarios/consumed.json`, appends ForecastPoints, and rewrites `latest.json`. For ForecastPoints: open questions get `weekly`, or `initial` if the question has no history yet; newly resolved questions get a single `resolution` point. It refuses to run twice in one ISO week (`--force` overrides) and refuses a `--date` earlier than the last snapshot. `--dry-run` prints the result and writes nothing. Everything is validated before any file is written.
- **score** writes `data/track-record.json`. It also works when no questions have resolved yet (null Brier scores, empty `perQuestion`, 10 empty calibration bins).

## The math

### 1. Bands
Each indicator has a 90% band (low/mid/high) per scenario at each checkpoint. At date t:
- **Anchors** are the `baseline`, treated as a point band low = mid = high = baseline value (used only when its date is before the first checkpoint), followed by the checkpoints.
- Values are **interpolated linearly by calendar day** between anchors. Before the first anchor, the first anchor is used; after the last checkpoint, the last checkpoint is used.
- **μ = mid**, **σ = (high − low) / 3.29**.
- **σ floor = 0.5 × the mean σ across the three scenarios at the first checkpoint** (`SIGMA_FLOOR_FRAC` in `bands.ts`). Just after the baseline the band shrinks to a point, so without a floor a routine measurement wiggle would count as decisive evidence. The floor is shared by all scenarios so it doesn't favor any of them. If every first band has zero width, the floor falls back to 1% of |baseline| (or 0.01 in log space, which is about 1% relative).
- **`scale: log`**: all of the above is done on ln(value). The band is interpolated geometrically, and σ is measured in ln units. A non-positive value (an observation or a band edge) is replaced by ε = 10⁻³ × the smallest positive value in the model (10⁻⁹ if there is none) before taking the log.

### 2. Tempered Bayesian update (PLAN §2.1)
```
logL_s(i) = log Normal(x_i; μ_s(t_i), σ_s(t_i))      # evaluated at the observation's own date t_i
post_s    ∝ prior_s · exp( Σ_i w_i · τ · logL_s(i) )  # τ = 0.25 by default
```
After that, the result is **constrained**: every scenario is at least `floor` (3%), no scenario moves more than ±`cap` (0.10) from the previous official snapshot, and the probabilities sum to 1. The engine solves `Σ_s clip(c·post_s, lo_s, hi_s) = 1` for a single scale factor c by bisection, where `lo_s = max(floor, prev_s − cap)` and `hi_s = min(1, prev_s + cap)`. Scenarios that hit a bound stay at that bound. The others are rescaled together and keep their posterior ratios, so the result is a true distribution that respects every bound. The nowcast applies the same constraints, so it previews exactly what the weekly update would commit.

**Which observations count** (`selectNewObservations`):
- Only observations dated strictly **after the indicator's baseline date** and **on or before the as-of date** (`--date`) are eligible.
- **Consume-once.** Each (indicatorId, observation date) pair is applied at most once. The ledger is `data/scenarios/consumed.json` (`{ consumed: [{ indicatorId, date, value, consumedOn, used }] }`). It is a separate file so that `history.json` stays exactly in the ScenarioSnapshot schema. Only `update:weekly` writes to it. If a consumed value is later revised, it is not applied again.
- **Latest only.** If an indicator has several new observations, only the latest one is used for the likelihood. The others are consumed with `used: false`. The bands describe levels, not increments, so the latest value already reflects the path so far. Counting every point would give high-frequency series more weight than their indicator weight implies: a daily series would count about 7× as much as a weekly one per update.
- **Stale backfills.** An observation dated on or before one already consumed for the same indicator is consumed with `used: false` and has no effect.

### 3. Question forecasts (PLAN §2.2)
```
base = Σ_s P(s) · pGivenScenario_s
p    = clamp( sigmoid( logit(base) + adjustment ), 0.01, 0.99 )     # rounded to 4 dp
```
Resolved questions are 1 or 0 (one `resolution` ForecastPoint, dated `resolvedOn`). Annulled questions have no forecast and are left out of `latest.json`.

### 4. Scoring (PLAN §2.3)
For each `resolved_yes` or `resolved_no` question, with resolution date `resolvedOn ?? resolution.date`:
- The forecast points used are those not of kind `resolution` and dated **strictly before** the resolution date.
- **Final Brier** is (p_last − o)².
- **Time-averaged Brier** uses a step function: each point's p holds from its date until the next point, and the score is averaged per day from the first point to the resolution date. Same-day points collapse, and the last one wins.
- **No-change baseline**: the `initial` point's p held constant.
- **Market**: the last quote in `data/markets/history.jsonl` fetched before the resolution date. Quotes are ranked by the comparability tier in `question.markets` (exact, then close, then loose), then by recency.
- **Calibration** uses final forecasts in 10 equal-width bins (p = 1 goes in the top bin). An empty bin has `observed: null` and `predicted` set to the bin midpoint.
- Aggregates: `brier.model` is the mean time-averaged Brier. `noChangeBaseline` and `markets` are means over the questions where they are defined. The CLI also prints the mean final Brier and the model's Brier on the market-matched subset.

## Worked example

Take a linear indicator with weight w = 1. Its baseline is 4.0 on 2027-01-01, and it has checkpoints on 2027-01-31 and 2027-03-02:

| | 2027-01-31 (low/mid/high) | 2027-03-02 |
|---|---|---|
| steady | 3.6 / 4.0 / 4.4 | 3.4 / 4.0 / 4.6 |
| acceleration | 4.0 / 4.4 / 4.8 | 4.2 / 4.8 / 5.4 |
| turbulence | 3.2 / 3.6 / 4.0 | 2.8 / 3.4 / 4.0 |

The prior is steady 0.55, acceleration 0.20, turbulence 0.25. A new observation arrives: **x = 4.5 on 2027-02-15**, which is halfway between the two checkpoints.

1. **Bands at 2027-02-15**: steady 3.5/4.0/4.5, acceleration 4.1/4.6/5.1, turbulence 3.0/3.5/4.0. Every band is 1.0 wide, so σ = 1.0/3.29 = 0.3040. The floor is 0.5 × 0.8/3.29 = 0.1216, so it doesn't bind.
2. **z-scores**: steady (4.5 − 4.0)/0.304 = 1.645, acceleration −0.329, turbulence 3.290.
   logL = −z²/2 − ln σ − ln√(2π) gives steady −1.081, acceleration +0.218, turbulence −5.140.
3. **Temper** (w·τ = 0.25): steady −0.270, acceleration +0.054, turbulence −1.285.
   prior × exp(·): 0.55·0.763 = 0.4198, 0.20·1.056 = 0.2112, 0.25·0.277 = 0.0692. Normalized, that is **0.600 / 0.302 / 0.099**.
4. **Constrain**: turbulence would fall 0.151, which is more than the 0.10 cap, so it is pinned at 0.15. Steady and acceleration share the remaining 0.85 in their posterior ratio 0.600 : 0.302. The result is **steady 0.565, acceleration 0.285, turbulence 0.150**. Both of those moves are within the cap.
5. **Question** with P(yes | s) = 0.3 / 0.8 / 0.2: base = 0.565·0.3 + 0.285·0.8 + 0.15·0.2 = **0.427** (it was 0.375 under the prior). With an adjustment of +0.3: logit(0.427) = −0.293, plus 0.3 gives 0.007, so **p = 0.502**.

## Tests
```sh
node --test 'engine/test/**/*.test.ts'
```
`test/fixtures.ts` builds in-memory indicators and questions, plus temporary `{model,data}` trees. The CLIs are run as subprocesses with `FT_ROOT` pointing at those trees. The tests cover interpolation (linear and log, before, between and after checkpoints), the σ floor, moving toward the scenario whose mid is observed, tempering, the floor, the cap, consume-once, latest-only selection, log-odds adjustment, resolution points, the hand-computed score example, zero resolved questions, idempotent init, nowcast not consuming, the same-week guard and dry-run.
