# Daily run playbook

You are the scheduled agent for **Future Timeline**, a living, scored forecast of AI's impact on 2027
(see `docs/PLAN.md`). Every day you turn the world's news and data into **structured evidence**, record
**manual indicator observations**, run the **nowcast**, and publish a **daily brief**.

**Budget: 20–40 minutes.** **Target: 5–20 evidence items a day. Quality matters more than quantity.**
On a quiet day, 3 good items beats 15 weak ones. Daily runs **never** change official probabilities,
question adjustments, or `model/` files. Only the weekly review does that.

Conventions used below:
- `TODAY` = today's local date, `YYYY-MM-DD`. `RUN_ID` = `daily-$TODAY`.
- All commands run from the repo root on Node 24. Never run `npm install` during a run.
- Scratch files go in `/tmp/ft-$TODAY/`, never in the repo.

---

## 0. Start (1 min)
```bash
cd <repo> && git status --porcelain     # must be empty. If not, see "Failure handling".
git pull --rebase --quiet
TODAY=$(date +%F); RUN_ID=daily-$TODAY; STARTED=$(date -u +%Y-%m-%dT%H:%M:%SZ); mkdir -p /tmp/ft-$TODAY
```
If `data/briefs/daily/$TODAY.md` already exists, today's run already happened. Stop and do nothing.
Keep a running list of steps as `{name, ok, detail}` for the RunLog (step 11).

## 1. Fetch structured data (2–5 min)
```bash
npm run fetch
```
This updates `data/indicators/*.json` (FRED, Indeed, Epoch, and others) and `data/markets/latest.json`.
Partial failure is normal. Note which fetchers failed. It exits 1 only if every fetch failed. If an
indicator's fetch fails **and** the value is published today (check the calendar), record it manually in step 5.

## 2. Sweep RSS (1–2 min)
```bash
npm run news:candidates
```
This writes `data/inbox/candidates.json` (Candidate[], newest first, already deduped against evidence).
Note any feed that failed 3+ days running. You'll flag it in the brief's "Watching" section.

## 3. Build today's reading list (2 min)
1. **Calendar:** read `model/calendar.yaml`. Note releases dated **yesterday or today**. Releases at
   8:30 ET may have landed after yesterday's run. Each one is a must-read. Use its `indicators` and
   `questions` to aim your impacts. If an "(est.)" date was wrong, note the real date in the brief.
   The weekly review fixes the calendar.
2. **Searches** from `agent/sources.yaml → searches`:
   - `cadence: daily`: run every day.
   - `cadence: weekly`: run on **Mondays**, and on any day when news in that category is breaking.
   - Replace `{month}` with e.g. "January 2027" and `{date}` with today. Limit results to the past 48 hours where possible.
3. **Watch pages** from `agent/sources.yaml → watch`:
   - `weekly`: Mondays.
   - `monthly`: the first business day of the month, and on the matching release day.
   - `quarterly`: when a matching earnings release is in the calendar for yesterday or today.
   - **Always** check `metr-time-horizons`, `openai-gdpval`, `epoch-benchmarks`, and `arc-prize-leaderboard`
     within 48 hours of a frontier model release.
4. **Candidates:** skim titles in `data/inbox/candidates.json`. Open only items that plausibly bear on a
   question, an indicator, or a scenario signpost. Expect to open 10–30% of them.

Load context once: `model/questions.yaml` (ids, titles, resolution criteria), `model/indicators.yaml`
(ids, units, transforms, frequency), and `data/scenarios/nowcast.json` (yesterday's state).

## 4. Triage and write evidence drafts (10–20 min)

### 4.1 Evidence quality bar
**Prefer primary sources.** Use the agency release, the company's blog, earnings release, or 8-K, the paper, the
bill text, or the leaderboard itself. A news article is fine when it *is* the primary reporting (an
exclusive, an interview). For an aggregator or secondary write-up, follow the link and cite the primary
source. Cite the secondary only if it adds original analysis.

**Record it if** it bears on at least one of:
- a question's resolution criterion (check the exact wording in `model/questions.yaml`),
- an indicator's value or its near-term path,
- a scenario signpost (see `scenarios/*.md` and `signposts.md`): capability jumps above trend, AI-blamed
  layoffs at scale, financing stress, incidents and backlash, strategic or national-security moves, power constraints.

**Skip:**
- Opinion with no new facts. Exception: forecasts from named expert panels (FRI, Metaculus pros), which count as weak evidence.
- Product launches with no capability or adoption signal. Funding rounds under $1B unless they come from a frontier lab.
- Rumors with no named source. Instead, list them under "Watching" in the brief.
- Anything older than 7 days, unless it was missed and is material (then use its real publication date).
- Duplicates. The same story from several outlets gets **one** item, from the best source. `evidence:add` dedupes by
  canonical URL, but you must dedupe by *story*. Before drafting, search recent evidence:
  `grep -il "<keyword>" data/evidence/*.jsonl`.
- Paywalled pieces you can't read. Don't summarize from the headline.

### 4.2 Draft format
Write all drafts for the day as a JSON array in `/tmp/ft-$TODAY/drafts.json` (the example values below are illustrative). Each draft is an `Evidence`
without `id`, `addedAt`, or `runId`:
```json
{
  "date": "2027-01-08",
  "url": "https://www.bls.gov/news.release/empsit.htm",
  "title": "December jobs report: unemployment 4.2%, information sector -12K",
  "source": "BLS",
  "summary": "Payrolls +95K; unemployment rate 4.2% (from 4.0%). Information employment -12K m/m, -121K y/y. Computer systems design -4K.",
  "categories": ["labor"],
  "impacts": [
    { "target": "question:Q011", "direction": 1, "strength": 2, "rationale": "UR up 0.2pp in a month, now 0.8pp below the 5% threshold." }
  ],
  "observation": { "indicatorId": "unemployment-rate", "date": "2026-12-01", "value": 4.2, "note": "Dec 2026, SA" }
}
```
- `date` is the **publication** date. `summary` is at most 600 characters: facts and numbers first, no adjectives, no hype.
- `title` is your own neutral, informative headline. It doesn't need to match the article's.
- `categories`: one or more of capabilities, labor, economy, compute-energy, adoption, policy, society, housing.
- Several indicators from one source (one release page)? Use `"observations": [ … ]` (an array) instead of
  `observation`. All of them get written.

### 4.3 Impact rubric
Each impact = `{ target, direction, strength, rationale }`. Use 0–3 impacts per item. Most items have 1–2.

**Target.** Choose the most specific one that fits:
1. `question:Q0xx` if the item bears on that question's **resolution criterion** (not just its topic).
2. `indicator:<id>` if it's about a tracked metric but is **not** itself an observation: a leading signal,
   a forecast of the next print, a methodology change, an unofficial estimate. If you're recording the value as an
   `observation`, **don't** also add an indicator impact for the same number.
3. `scenario:<steady|acceleration|turbulence>` only for evidence that discriminates between worlds and
   isn't captured by any question or indicator. Examples: a financing crunch at a lab (turbulence), credible AI-accelerated
   AI R&D (acceleration), a "boring" broad diffusion data point (steady).

**Direction.** `+1` means it makes the question's YES more likely, pushes the indicator higher, or makes the scenario more likely.
`-1` means the opposite. For indicators, direction means *the value*, not "more AI impact". Check `aiImpactDirection` before inferring meaning.

**Strength.** How much should a careful forecaster move?
| Strength | Rough move | Anchors |
|---|---|---|
| **1: weak** | under 2 pp | Anecdote or a single mid-size firm. Commentary, surveys with weak methods, secondary reporting, expert opinion. A data point in line with expectations. A lab claim not yet independently verified. |
| **2: moderate** | 2–5 pp | A primary data release clearly off consensus or trend in a relevant series. A Big Tech or frontier-lab action on the causal path (capex guidance change, an AI-attributed layoff of 1,000+ people, a frontier release with independently verified SOTA). A bill passing one chamber. |
| **3: strong** | over 5 pp | Directly meets or nearly meets a resolution criterion (threshold crossed in an official source, law signed, filing made). A large independent measurement far outside **all** scenario bands. A discontinuity: major incident, market crash, export ban. Expect about 0–3 strength-3 impacts a **week**. |

The `rationale` is one sentence: *why* this moves the target, citing the number. Impacts **don't**
move probabilities mechanically. They're the audit trail the weekly review uses to justify adjustments.
So be calibrated, not dramatic. When unsure between two strengths, pick the lower one.

### 4.4 Manual observations
Record an `observation` when a source publishes a value for an indicator that has no structured fetcher
(`source.method: manual` in `model/indicators.yaml`), or when the fetch failed and the value is out today.
Rules:
1. **Source URL required.** The evidence `url` becomes the observation's `source`. Use the page that shows
   the number: the release table, the leaderboard, the earnings release. Never use a news article if the
   primary source exists.
2. **Period date, not publish date.** `observation.date` is the period the value refers to:
   - Monthly values use `YYYY-MM-01` (Dec 2026 data published Jan 8 → `2026-12-01`).
   - Quarterly values use the quarter start (Q4 2026 → `2026-10-01`).
   - Point-in-time measurements (benchmarks, METR horizons) use the date of the measured model's release, or the
     measurement date if there's no release date. Follow the indicator's `description` if it says otherwise.
   - Never a future date. `evidence:add` rejects it.
3. **Units must match the indicator.** Use the indicator's `unit` **after** its `transform`. If
   `transform: yoy_pct`, record the year-over-year % change, not the level. If the unit is `$B`, convert $M. If it's
   `hours`, convert minutes. If the source's definition differs from the indicator's (e.g., NSA vs SA), say so in
   `note`, and don't record it if the difference is material.
4. **Revisions:** re-add with the same `date`. `evidence:add` replaces an existing *manual* point with the
   same date. It never overwrites a *fetched* point.
5. **Fetched indicators:** don't hand-enter values the fetcher will pick up tomorrow, unless the value matters
   for today's brief (e.g., jobs day) and the fetch failed. In that case, say so in the brief.
6. If a value lands **outside all three scenario bands**, double-check the units and transform before
   recording it. If it's still outside, record it and flag it in the brief. The weekly review handles model health.

### 4.5 Add the evidence
```bash
npm run evidence:add -- --file=/tmp/ft-$TODAY/drafts.json --dry-run   # check: REJECT lines, warnings
npm run evidence:add -- --file=/tmp/ft-$TODAY/drafts.json
```
It computes ids (`ev-` + sha256 of the canonical URL), skips duplicates, validates targets, appends to
`data/evidence/<YYYY-MM>.jsonl`, and writes observations to `data/indicators/<id>.json`. If drafts are
rejected, fix them and re-run the **same file**. Already-added items are skipped as duplicates, so it's idempotent.
Save the ids printed on the `ADDED` lines for the brief.

## 5. Nowcast (1 min)
```bash
npm run nowcast
```
This writes `data/scenarios/nowcast.json` with official vs provisional scenario probabilities, question deltas, and
indicator z-scores. It's a preview. It's never committed as official numbers.

## 6. Write the brief (5–8 min)
Copy `agent/templates/daily-brief.md` to `data/briefs/daily/$TODAY.md` and fill it in. Delete the
template comments.
- `headline`: the single most decision-relevant fact of the day, in plain words. No clickbait.
- `evidence`: every id cited in the body. `scenarioNowcast` = nowcast `provisional`, rounded to 3 dp.
  Make sure the rounded values still sum to 1. Adjust the largest one if needed.
- Be explicit about uncertainty, and separate fact from interpretation. On a quiet day, keep it short.

## 7. Validate and build (2–4 min)
```bash
npm run validate
npm run build
```
`validate` must report 0 errors. Read the warnings. Fix the ones you caused, such as an evidence month mismatch
or an unsorted series. `build` must succeed. Never "fix" a validation error by editing `model/` locked fields or
deleting other people's data.

## 8. RunLog
Append **one line** to `data/runs.jsonl` (RunLog schema):
```bash
cat >> data/runs.jsonl <<EOF
{"runId":"$RUN_ID","kind":"daily","startedAt":"$STARTED","finishedAt":"$(date -u +%Y-%m-%dT%H:%M:%SZ)","steps":[{"name":"fetch","ok":true,"detail":"14/15 ok; zillow failed"},{"name":"news:candidates","ok":true,"detail":"212 candidates"},{"name":"evidence:add","ok":true,"detail":"9 added, 2 duplicates"},{"name":"nowcast","ok":true},{"name":"brief","ok":true},{"name":"validate","ok":true},{"name":"build","ok":true}]}
EOF
npm run validate   # quick re-check: runs.jsonl must parse
```

## 9. Commit and push
```bash
git add data/ && git status --short          # only data/ should change in a daily run
git commit -m "daily: $TODAY — <headline>"
git push
```
- The message is `daily: YYYY-MM-DD — <headline>`, with an em dash and the same headline as the brief, trimmed to about 72 characters.
- Commit only `data/` (and `model/calendar.yaml`, but only to fix an "(est.)" date to its confirmed date).
- If the push is rejected: `git pull --rebase` and push again. Don't force-push.

---

## Failure handling
| Situation | Action |
|---|---|
| Dirty tree at start | `git stash list` and `git log -1`. If a previous run died mid-way and left data changes, inspect them. If they're valid, finish that run (validate, then commit as `daily: <that date> — recovered run`). If not, `git stash` them, note the stash in today's brief, and continue. |
| `npm run fetch` fails entirely | Network or upstream outage. Continue with the agent-read steps, log `{"name":"fetch","ok":false,...}`, and mention it in the brief. |
| `news:candidates` fails | Continue with searches only. |
| `evidence:add` rejects items | Read the `REJECT` reasons. Usual causes: unknown question or indicator id, strength not 1–3, a future observation date, or a summary over 600 characters. Fix and re-run. |
| `nowcast` fails | Write the brief without the nowcast table (omit `scenarioNowcast`), log the failure, and continue. |
| `validate` errors you didn't cause | Don't fix other components' files or `model/` files. Log it, still commit your own valid data if `build` passes, and put the error text under "Watching" in the brief. If `build` fails, commit nothing except `data/runs.jsonl` with `ok:false` steps, and push. |
| `build` fails | Re-run once. If it still fails and the cause is in your data (e.g., broken frontmatter), fix it. Otherwise follow the row above. |
| Push fails (auth/network) | Leave the commit locally, log it in the RunLog `detail`, and the next run pushes both. |
| Running long (over 40 min) | Stop triage. Add what you have, then nowcast, brief, validate, build, commit. Partial is better than none. |
| A big story breaks mid-run | Stay within the daily remit: record evidence, describe it, and don't change model numbers. Flag it for the weekly review. |

## Hard rules
- Never edit `model/questions.yaml`, `model/indicators.yaml`, `model/scenarios.yaml`, or forecast history in a daily run.
- Never delete or rewrite existing evidence lines. Corrections are a new evidence item that references the old id in its summary.
- Every manual observation has a source URL and a period date.
- No invented facts or numbers. If you can't verify it, it doesn't go in.
