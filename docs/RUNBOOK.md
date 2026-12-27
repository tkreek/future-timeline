# Runbook: operating Future Timeline

How to run, schedule, and troubleshoot the daily and weekly loops. The loops are defined in
`agent/playbooks/daily.md` and `agent/playbooks/weekly.md`. This document covers the machinery around them.

## Commands at a glance
| Command | What it does | Writes |
|---|---|---|
| `npm run fetch` | Structured fetchers (FRED, Indeed, Epoch, Zillow, ...) and market quotes | `data/indicators/*.json`, `data/markets/*` |
| `npm run news:candidates` | RSS sweep of `agent/sources.yaml → feeds` | `data/inbox/candidates.json` |
| `npm run evidence:add -- --file=x.json [--run=id] [--dry-run]` | Adds evidence drafts (or reads stdin); writes manual observations | `data/evidence/YYYY-MM.jsonl`, `data/indicators/*.json` |
| `npm run nowcast` | Provisional scenario and question update (preview) | `data/scenarios/nowcast.json` |
| `npm run update:weekly [-- --dry-run] [--note "..."]` | Official weekly Bayesian update (once per ISO week) | `data/scenarios/history.json`, `consumed.json`, `data/forecasts/*` |
| `npm run score` | Brier scores, calibration, and benchmarks | `data/track-record.json` |
| `npm run validate [-- --today=YYYY-MM-DD] [--no-git] [--quiet]` | Schema, cross-reference, and lock checks; exits 1 on errors | — |
| `npm run build` | Static site build | `site/dist/` |
| `node engine/src/cli/init.ts` | One-time bootstrap: prior snapshot and initial forecasts | `data/scenarios/history.json`, `data/forecasts/*` |
| `node --test 'core/test/**/*.test.ts'` | Core tests (validator, evidence:add, lock) | — |

Every CLI honors `FT_ROOT=<dir>` (an alternative `{model,data}` tree, used by tests). `validate` and
`evidence:add` also honor `FT_TODAY=YYYY-MM-DD`, and `validate` honors `FT_LOCK_DATE` (default `2027-01-07`).

## Running the loops manually
Prerequisites: Node ≥ 24, `npm ci` done once, network access, and a git remote you can push to.

**Daily** (about 20–40 min): open a Claude Code session in the repo and say:
> Run the daily loop: follow agent/playbooks/daily.md exactly for today.

Or run the deterministic parts yourself and do the triage by hand:
```bash
npm run fetch && npm run news:candidates
# ... read candidates, write /tmp/ft-$(date +%F)/drafts.json ...
npm run evidence:add -- --file=/tmp/ft-$(date +%F)/drafts.json
npm run nowcast
# ... write data/briefs/daily/$(date +%F).md from agent/templates/daily-brief.md ...
npm run validate && npm run build
git add data/ && git commit -m "daily: $(date +%F) — <headline>" && git push
```

**Weekly** (Sundays, about 45–90 min):
> Run the weekly review: follow agent/playbooks/weekly.md for this week.

## Scheduling
Pick one of the two options. Don't run both: two agents committing the same day will conflict. Daily runs fit
well around **14:00 UTC (9:00 ET)**, after 8:30 ET data releases. The weekly review fits **Sunday 18:00 UTC**.

### Option A: T3 scheduled task on this machine
A recurring task in T3 Code that starts a Claude Code thread in this repo on a cron schedule.
- **Repo access:** it runs in the local checkout (`/home/tkreek/work/future-timeline`). Use a dedicated
  worktree or clone if you also edit locally, so the agent never starts from your dirty tree.
- **Push credentials:** it uses this machine's git or `gh` credentials (HTTPS via `gh auth`, already logged in).
  Nothing extra is needed.
- **Network:** this machine's network. All feeds in `sources.yaml` were verified from here.
- **Dependencies:** `node_modules` is already installed. Re-run `npm ci` after dependency changes.
- **Limits:** runs only while the machine is on and awake. A missed day is just missed. The next run doesn't backfill,
  which is fine because the evidence window is 3–7 days.
- Setup: create two scheduled tasks (daily and weekly) whose prompt is the one-liner above, with the working
  directory set to the repo and permissions allowing `npm run *`, `git add/commit/push`, and web fetch/search.

### Option B: Claude Code cloud scheduled task
A cloud agent on Anthropic infrastructure, created with `/schedule` in Claude Code. It runs even when the laptop is off.
- **Repo access:** the repo must be on GitHub (`origin` = `github.com/tkreek/future-timeline`) and the
  Claude GitHub App must be installed on it. Each run clones fresh, so **everything the run needs must be committed**.
- **Push credentials:** pushes go through the GitHub App's permissions. Allow it to push to the default
  branch, or have it push to a `bot/daily` branch and auto-merge. Branch protection that requires reviews will block direct pushes.
- **Network:** the cloud environment must allow outbound access to the feed hosts, FRED, BLS, and the other
  sources. Use "full" network access, or an allowlist covering at least `*.bls.gov`, `fred.stlouisfed.org`,
  `raw.githubusercontent.com`, `hnrss.org`, and the hosts in `agent/sources.yaml`. Some sites (BLS, SEC) block
  data-center IPs more often than residential ones. Check the first few runs' fetch summaries.
- **Dependencies:** set the environment's setup script to `npm ci` (Node 24 image).
- **Secrets:** none are needed for the MVP (all sources are keyless). If a Metaculus token is added later, store it as an
  environment secret, never in the repo.
- **Clock:** cloud runs use UTC. The playbooks use `date +%F`, so set `TZ=America/New_York` in the environment
  if you want ET dates.

**Recommendation:** start with Option A during M1–M2 (fast iteration, easy debugging), and move to Option B at
launch so the public track record doesn't depend on a laptop being on.

## Troubleshooting
| Symptom | Likely cause | Fix |
|---|---|---|
| `validate`: `locked field "pGivenScenario" changed since lock date` | Someone edited a locked field after the lock | Revert the field (`git show <sha>:model/questions.yaml`). If the change is intended, follow the model-revision procedure (weekly.md §9). |
| `validate`: `no committed model/questions.yaml at or before <date>` (warning) | Nothing committed by that date (shallow clone, new repo) | In CI or cloud, clone with full history (`fetch-depth: 0`). Otherwise it's harmless before the lock. |
| `validate`: `adjustment moved +0.6 log-odds since ...; weekly cap is ±0.5` | Too large a judgmental move within 7 days | Cut the move to ≤ 0.5 this week and continue next week. |
| `validate`: `impact target question:Q0xx does not exist` | Typo, or the question was renumbered | Fix the evidence line. Evidence lines may be corrected for broken references only, and the fix needs a commit message explaining it. |
| `validate`: `scenario probabilities sum to 0.999...` in a brief | Rounding | Adjust the largest value so the three sum to exactly 1. |
| `evidence:add` says `duplicate` for a new story | Same canonical URL (tracking params, `www`, and trailing slash are ignored) | If it's genuinely a different story, cite its own URL. |
| `evidence:add`: `a fetched observation already exists` | You hand-entered a value the fetcher already has | Nothing to do. The fetched value wins. |
| `update:weekly`: `a weekly update already exists for 2027-Wxx` | It already ran this ISO week | Use `--force` only to redo a run that used bad data, and explain it in the review. |
| `news:candidates`: feed failed | The site changed its URL or blocks bots | Check it with the verify snippet below. Replace or drop the feed. |
| Feed returns HTML or 403 | Bot protection (Cloudflare) | Drop it and add the site to `watch:` instead. |
| `git push` rejected | Remote moved (a manual edit, the other scheduler) | `git pull --rebase && git push`. Never force-push. |

## Adding a source
1. **RSS/Atom feed:** add `{ id, name, url, category, cadence }` under `feeds:` in `agent/sources.yaml`.
   `category` must be one of `capabilities, labor, economy, compute-energy, adoption, policy, society, housing`.
   Verify it first:
   ```bash
   node -e 'fetch(process.argv[1],{headers:{"user-agent":"future-timeline-bot/0.1"}}).then(async r=>{const t=await r.text();console.log(r.status,/<rss[\s>]|<feed[\s>]|<rdf:RDF/i.test(t.slice(0,3000))?"FEED OK":"NOT A FEED",(t.match(/<item[\s>]|<entry[\s>]/g)||[]).length,"items")})' '<url>'
   ```
   Keep the list at about 50 feeds. High-volume feeds (more than 50 items a day) drown the inbox, so prefer a search instead.
2. **Search template:** add `{ id, category, query, cadence }` under `searches:`. Use `{month}` / `{date}` placeholders.
3. **Watch page** (no feed, checked by the agent): add `{ id, name, url, why, cadence, indicators: [...] }`
   under `watch:`. `indicators` must be ids from `model/indicators.yaml`. `validate` warns about unknown ids.
4. **Structured fetcher** (a numeric series): that's a pipeline change (`pipeline/src/fetchers/`) plus an
   indicator with `source.method` set accordingly. It's not a sources.yaml change.
5. Run `npm run validate` (it checks `agent/sources.yaml` for shape and duplicate ids) and commit as
   `sources: add <id>`.

## Recording a manual observation
For indicators with `source.method: manual` (METR horizons, GDPval, Challenger AI-cited cuts, hyperscaler capex, ...)
or when a fetch failed:
1. Find the **primary** page that shows the number (the release table, the leaderboard, the earnings release).
2. Write a draft with an `observation`. The date is the **period** (monthly `YYYY-MM-01`, quarterly quarter start,
   benchmarks = the model's release date), and the value is in the indicator's `unit` **after** its `transform`.
   Example (the numbers are illustrative, not real data):
   ```bash
   cat > /tmp/obs.json <<'EOF'
   { "date": "2027-01-07", "url": "https://www.challengergray.com/blog/<report-slug>/",
     "title": "Challenger Dec 2026: 18,400 AI-cited cuts", "source": "Challenger, Gray & Christmas",
     "summary": "December announced cuts 61,200; AI cited for 18,400 (30%). 2026 total AI-cited: 160,800.",
     "categories": ["labor"], "impacts": [],
     "observation": { "indicatorId": "<indicator-id>", "date": "2026-12-01", "value": 18.4, "note": "thousands; Dec 2026" } }
   EOF
   npm run evidence:add -- --file=/tmp/obs.json --dry-run && npm run evidence:add -- --file=/tmp/obs.json
   ```
3. One source reporting several indicators? Use `"observations": [ {...}, {...} ]`.
4. **Revisions:** add a new draft with the revised source URL and the **same** observation date. The manual point
   is replaced, and the old evidence line stays as history. Fetched points are never overwritten.
5. `npm run validate`, then commit with the daily run (or `data: manual <indicator> <period>`).
