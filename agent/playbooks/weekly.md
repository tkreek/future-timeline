# Weekly review playbook (Sundays)

The weekly review is the **only** time official numbers change. In order, you:
1. run the official Bayesian scenario update,
2. make **capped, evidence-backed judgmental adjustments**,
3. check resolutions,
4. check model health,
5. queue new questions,
6. write the review and update the track record.

Slow and deliberate updating is the product. When in doubt, don't adjust.

**Budget: 45–90 minutes.** Run the daily playbook first if today's daily run hasn't happened, or fold its
steps in. Conventions: `TODAY` = the Sunday's date, `WEEK` = ISO week (`date +%G-W%V`, e.g. `2027-W03`), and `RUN_ID=weekly-$WEEK`.

---

## 0. Start
```bash
git status --porcelain && git pull --rebase --quiet
TODAY=$(date +%F); WEEK=$(date +%G-W%V); RUN_ID=weekly-$WEEK; STARTED=$(date -u +%Y-%m-%dT%H:%M:%SZ); mkdir -p /tmp/ft-$WEEK
npm run validate        # start from a clean, valid state
```
If `data/reviews/weekly/$WEEK.md` exists, the review is done. Stop.

## 1. Preview the official update (5 min)
```bash
npm run update:weekly -- --dry-run
```
This shows the proposed scenario shift, which indicator observations drive it, and the top question moves. The update
uses τ = 0.25 tempering, a 3% floor, and a ±10 pp weekly cap per scenario (PLAN §2.1). Write down `scenariosBefore`, which is the
last snapshot in `data/scenarios/history.json`.

Sanity-check the drivers. Any observation contributing a large log-likelihood should be real, correctly
dated, and in the right units. If one isn't, fix the data (a manual point: re-add via `evidence:add`. A fetched point:
note it and flag it for the pipeline owner) and re-run the dry run. **Don't** hand-edit `data/scenarios/*`.

## 2. Review the week's evidence (15–25 min)
Gather the evidence with `date` or `addedAt` in the last 7 days (`data/evidence/<YYYY-MM>.jsonl`, plus the
previous month's file early in a month) and the week's daily briefs. For each question, collect its impacts:
```bash
node -e '
const fs=require("fs"),since=new Date(Date.now()-7*864e5).toISOString().slice(0,10);
const rows=fs.readdirSync("data/evidence").filter(f=>f.endsWith(".jsonl")).flatMap(f=>fs.readFileSync("data/evidence/"+f,"utf8").split("\n").filter(Boolean).map(JSON.parse));
const by={};for(const e of rows.filter(e=>e.addedAt.slice(0,10)>=since))for(const i of e.impacts)(by[i.target]??=[]).push(`${i.direction>0?"+":"-"}${i.strength} ${e.id} ${e.title}`);
for(const [t,l] of Object.entries(by).sort())console.log(t+"\n  "+l.join("\n  "));'
```
Ask, for each question with strength-2+ impacts, or with net impacts all pointing one way:
**Does the scenario mixture already capture this?** If the evidence works *through* an indicator the
model tracks, the scenario update already handles it. Adjusting too would double-count. Adjust only for
information the scenario structure **can't** see: question-specific facts (a bill's committee schedule, a company's
announced plan) or a mismatch between the question and its indicators.

## 3. Judgmental adjustments (10 min)
An adjustment is `question.adjustment` in `model/questions.yaml`, a **cumulative** log-odds shift applied after
the scenario mixture: `p = sigmoid(logit(Σ P(s)·pₛ) + adjustment)`.

Rules (the validator enforces the cap against git history):
- **The change per question per week is at most ±0.5 log-odds.** At p = 0.5, ±0.5 is about ±12 pp. At p = 0.1, it's about +5 / −4 pp.
- The cumulative adjustment stays within ±3 (schema). If you're nearing ±1.5 on a question, that's a sign the question's
  `pGivenScenario` is wrong. Flag it under Model health. Don't keep pushing the adjustment.
- **Every adjustment cites evidence ids.** Append a line to the question's `notes`:
  `ADJ <TODAY> <+/-delta> (cum <new total>): <one-sentence rationale> [ev-…, ev-…]`.
  The same reason (with ids) goes in the review's `questionChanges`.
- Let adjustments decay as their reason gets absorbed by indicators. When the indicator catches up, walk the
  adjustment back, which is also capped at 0.5 a week, and also logged.
- Adjust at most about 5 questions in a typical week. More than 10 means something structural is off. Write it up under Model health instead.
- Never change `pGivenScenario`, `resolution`, `createdOn`, or `lockedOn` here (see Guardrails).

## 4. Resolution checks (5–10 min)
For each open question where `resolution.date ≤ TODAY + 7`, **or** where this week's evidence includes a strength-3 impact:
- Read the `resolution.criteria` literally and check the named `resolution.source` (the primary source, not news).
- If it's resolved, set `status: resolved_yes | resolved_no | annulled`, `resolvedOn: <date the criterion was met or
  the deadline passed>`, and `resolutionNote: "<what happened> — <source URL>"`. Use `annulled` only when the criteria
  became impossible to evaluate (the source discontinued, the definition changed). Explain why.
- If the deadline has passed but the data isn't out yet (e.g., a release lag), leave it `open` and note the expected date in the review.
- Add an evidence item for the resolving fact if there isn't one already (strength 3, `question:Q0xx`).

## 5. Official update (2 min)
After editing adjustments and resolutions:
```bash
npm run update:weekly -- --note "<one-line summary of the week>"
```
This appends the `weekly` snapshot, writes forecast points (picking up your adjustments and resolutions),
and rewrites `data/forecasts/latest.json`. It refuses to run twice in one ISO week. **Don't use `--force`**
unless the first run used wrong data. If you do, explain why in the review. Record `scenariosAfter` and the question moves it prints.

## 6. Model health (5–10 min)
Check `data/scenarios/nowcast.json → indicatorStatus` (run `npm run nowcast` first so it reflects the new snapshot):
- **Outside all bands:** an indicator whose latest observation has |z| > 1.645 against **every** scenario (outside
  all 90% bands), or which has sat outside all bands for 2+ consecutive observations. Flag it for **model revision**.
  The bands, not reality, are wrong. Propose new bands in the review. Change them only via §9.
- **Correlated indicators:** if 2+ indicators that measure the same underlying thing (e.g., information-sector
  employment and computer-systems-design employment, or two capability benchmarks) drove the update together,
  note the double-counting risk. Propose a weight change (a model revision) if it recurs.
- **Stale series:** indicators with no new observation for longer than about 2× their frequency. Check fetch logs and the watch pages.
- **Evidence balance:** categories with no evidence this week. Is that a coverage gap or a genuinely quiet week?
- **Sources:** feeds that failed all week (see the RunLog details). Propose fixes in `agent/sources.yaml`.
- **Calendar:** replace "(est.)" dates in `model/calendar.yaml` that have since been confirmed, and add next month's releases.

## 7. New questions (optional, 5–10 min)
Propose a new question only when it adds resolution-date diversity or covers a gap. The cap is about 60 active questions.
- Append to `model/questions.yaml` with the next free id (`Q0xx`), `createdOn` = **next Monday** (`TODAY + 1`)
  or later, **never retroactive**, and `lockedOn` = the same date. It starts after this review, and the next weekly update gives it an
  `initial` forecast.
- Full `resolution` (criteria that a stranger could resolve, plus a primary source and a date), `pGivenScenario` with
  per-scenario reasoning in `notes`, linked `indicators` (existing ids), and `markets` if there's a comparable market.
- Retiring a question: set `status: annulled` with a `resolutionNote` explaining the retirement. Never delete a question.

## 8. Write the review (10–15 min)
Copy `agent/templates/weekly-review.md` to `data/reviews/weekly/$WEEK.md` and fill every section.
- `scenariosBefore` / `scenariosAfter` come from history.json (the previous snapshot and today's). Each must sum to 1.
- `questionChanges`: every question that moved ≥ 1 pp, plus all adjustments and resolutions, each with its mechanism and evidence ids.
- `modelChanges`: one string per model revision, new question, retirement, or calendar or source change.
- **Calibration notes:** be candid. Where were we confidently wrong? How do we compare with markets
  (`data/markets/latest.json`)? What base rate did we neglect?

## 9. Model revisions (rare)
After the lock (**2027-01-07**), `pGivenScenario` and `resolution` (questions), and `expectations` and
`baseline` (indicators), are **frozen**. `npm run validate` compares them with the version committed at the
lock date and fails on any difference. A change is allowed only as a **logged model revision**:
1. Write a "Model revisions" section in the review: what changed (old → new), why, and the evidence. Add a `modelChanges` entry.
2. Add `MODEL REVISION <TODAY>: <reason>` to the question's `notes`, or to the indicator's `rationale`.
   The validator downgrades the lock error to a warning only when that marker is present.
3. Prefer annulling and replacing a question over changing its resolution criteria.
4. Limit it to 1–2 revisions a month. Revisions are a cost to the track record's credibility. Don't make them casually.

## 10. Score, validate, build, commit
```bash
npm run score            # updates data/track-record.json
npm run nowcast          # refresh the preview against the new official snapshot
npm run validate         # 0 errors required
npm run build
cat >> data/runs.jsonl <<EOF
{"runId":"$RUN_ID","kind":"weekly","startedAt":"$STARTED","finishedAt":"$(date -u +%Y-%m-%dT%H:%M:%SZ)","steps":[{"name":"update:weekly","ok":true},{"name":"adjustments","ok":true,"detail":"3 questions"},{"name":"resolutions","ok":true,"detail":"1 resolved"},{"name":"score","ok":true},{"name":"review","ok":true},{"name":"validate","ok":true},{"name":"build","ok":true}]}
EOF
git add data/ model/ && git status --short
git commit -m "weekly: $WEEK — <headline>"
git push
```

---

## Guardrails
- **Locked fields** (`pGivenScenario`, `resolution`, indicator `expectations`/`baseline`) can't change after
  2027-01-07, except via a logged §9 model revision. No exceptions for "small fixes".
- **Adjustment cap:** at most ±0.5 log-odds per question per week, enforced by `npm run validate` against git history.
  Every adjustment needs a rationale and evidence ids.
- **Scenario moves** come only from `npm run update:weekly`. Never hand-edit `data/scenarios/history.json`,
  `data/forecasts/*.json`, or `consumed.json`. An override snapshot (`kind: "override"`) requires a written rationale
  in the review and is reserved for data errors.
- **No retroactive questions:** `createdOn` is always in the future relative to the review.
- **No silent edits:** every change lands in a commit whose message and review explain it. Git history is the audit trail.
- If `validate` fails on something you can't fix within these rules, **don't commit model changes**. Commit the
  review with a "Blocked" note and the error text, and stop.
