# pipeline/

Deterministic data fetchers for Future Timeline. No API keys required (Metaculus optional).
Everything reads `model/*.yaml` through `core` loaders and writes `data/*` in the shapes defined in
`core/src/schema.ts`. Set `FT_ROOT=/some/dir` to run against another `{model,data,agent}` tree.

## Commands

```sh
npm run fetch                                   # indicators, then markets
npm run fetch -- --only=unemployment-rate,sf-rent   # just these indicators (markets still run)
npm run fetch -- --skip-markets                 # indicators only
npm run fetch -- --skip-indicators              # markets only
npm run fetch -- --dry-run                      # fetch + print, write nothing

npm run news:candidates                         # RSS/Atom sweep, last 3 days
npm run news:candidates -- --days=7 --cap=200 --per-feed=25 --sources=path/to/sources.yaml --dry-run

node --test 'pipeline/test/**/*.test.ts'        # unit tests (no network)
```

`fetch` prints a summary table and exits 1 only if every attempted fetch failed (or a model file
fails to load and nothing succeeded). `news:candidates` exits 1 only if every feed failed.
Logs (info/warn/error) go to stderr, tables to stdout.

HTTP: User-Agent `future-timeline-bot/0.1`, 20 s timeout (60 s for the big Indeed/Zillow CSVs),
one retry on network errors / 429 / 5xx. A single run downloads each URL at most once, so several
indicators can share the Indeed sector file.

## Indicators → `data/indicators/<id>.json`

Every indicator in `model/indicators.yaml` is dispatched on `source.method`:

| method | status | `source.config` |
|---|---|---|
| `fred` | implemented | `{ seriesId: "UNRATE", start?: "2019-01-01" }` |
| `indeed` | implemented | `{ category: "total" \| "<sector display_name>", variable?: "total postings" \| "new postings", seasonal?: "SA" \| "NSA", country?: "US", start? }` |
| `zillow` | implemented | `{ regionName: "San Francisco, CA", url?: "<override CSV>", start? }` |
| `manual` | skipped (agent records points via `npm run evidence:add`) | – |
| `epoch`, `census-btos`, `nyfed` | not implemented yet → skipped with an info log | – |

Processing (identical for all fetchers, `src/lib/series.ts`):
1. Parse, drop missing values.
2. Apply the indicator's `transform` on the **full** history (so 2018 data is the base for 2019):
   - `level`: as published.
   - `yoy_pct`: `(x_t / x_{t-1y} − 1) × 100`. `yoy_change`: `x_t − x_{t-1y}`.
   - Base = the observation dated exactly one calendar year earlier (monthly/quarterly); otherwise the
     nearest observation to that date within ±4 days (daily series) or ±8 days (weekly). Points without
     a base are dropped. Transformed values are rounded to 4 decimals.
3. Daily series (median gap < 4 days) are downsampled to **one point per ISO week: the last observation
   of the week, dated with its own date** (Indeed is always downsampled; its weeks end on Sunday).
4. Keep points dated `>= start` (default `2019-01-01`).

Merge (`src/lib/merge.ts`): all previous `method: "fetch"` points are replaced by the fresh fetch
(revisions win; points that vanished upstream are dropped). All `method: "manual"` points are kept
untouched, including on dates that also have a fetched point (fetch sorts first). A fetched point whose
date, value and source are unchanged keeps its original `recordedAt`, so a daily run only diffs on new
or revised data plus `updatedAt`. The file is validated against `IndicatorSeries` before writing.

### Source specifics

- **FRED**: `https://fred.stlouisfed.org/graph/fredgraph.csv?id=<seriesId>`. Header is
  `observation_date,<ID>`. Missing values are now **empty cells** (older exports used `.`); both are
  handled. Observation `source` = `https://fred.stlouisfed.org/series/<ID>`. Dates are period starts
  (monthly `2026-11-01`, quarterly `2026-07-01`).
- **Indeed Hiring Lab** (`github.com/hiring-lab/job_postings_tracker`, CC-BY 4.0). Daily index,
  Feb 1 2020 = 100, 7-day trailing average, seasonally adjusted, data starts 2020-02-01 (so YoY starts
  2021-02).
  - `category: "total"` → `US/aggregate_job_postings_US.csv`
    (`date,jobcountry,indeed_job_postings_index_SA,indeed_job_postings_index_NSA,variable`).
  - Otherwise → `US/job_postings_by_sector_US.csv` (~12 MB;
    `date,jobcountry,indeed_job_postings_index,variable,display_name`; SA only).
  - `variable` is `total postings` or `new postings` (on Indeed ≤ 7 days). Default: total.
  - US sectors (exact names, case-insensitive): Accounting, Administrative Assistance, Architecture,
    Arts & Entertainment, Aviation, Banking & Finance, Childcare, Civil Engineering, Cleaning & Sanitation,
    Community & Social Service, Construction, Customer Service, Data & Analytics, Dental, Driving,
    Education & Instruction, Electrical Engineering, Food Preparation & Service, Hospitality & Tourism,
    Human Resources, Industrial Engineering, Installation & Maintenance, Insurance,
    IT Infrastructure, Operations & Support, IT Systems & Solutions, Legal, Loading & Stocking,
    Logistic Support, Management, Marketing, Mechanical Engineering, Media & Communications,
    Medical Information, Medical Technician, Nursing, Personal Care & Home Health, Pharmacy,
    Physicians & Surgeons, Production & Manufacturing, Project Management, Retail, Sales,
    Scientific Research & Development, Security & Public Safety, Social Science, Software Development,
    Therapy. An unknown name fails with the full list in the error.
  - The repo has no seniority / entry-level split and the metro/state files are not wired up.
  - The data is refreshed about weekly, so the latest point lags by 1–3 weeks.
- **Zillow ZORI**: `https://files.zillowstatic.com/research/public_csvs/zori/Metro_zori_uc_sfrcondomfr_sm_month.csv`
  (all homes, smoothed, monthly, metro; linked from zillow.com/research/data). This is a wide CSV with
  `RegionID,SizeRank,RegionName,RegionType,StateName,2015-01-31,...`. Month-end column dates are stored as
  **month start** (`2026-11-30` → `2026-11-01`) to match FRED. Values are rounded to cents. `regionName`
  must match exactly (e.g. `"San Francisco, CA"`, `"San Jose, CA"`, `"United States"`); near matches are
  suggested in the error.

## Markets → `data/markets/latest.json`, `data/markets/history.jsonl`

For every `markets[]` entry on every question in `model/questions.yaml`, the current YES probability:

| platform | `ref` | endpoint | price |
|---|---|---|---|
| manifold | market id, slug, or manifold.markets URL | `api.manifold.markets/v0/slug/<slug>` or `/v0/market/<id>` (tries the other on 404) | `probability`. Resolved: YES→1, NO→0, MKT→`resolutionProbability`. BINARY only. |
| polymarket | market slug or polymarket.com URL (last path segment) | `gamma-api.polymarket.com/markets?slug=`; falls back to `/events?slug=` if that event has exactly one market | `outcomePrices[index of "Yes"]` (a JSON **string**), else `lastTradePrice`. `volume` = `volumeNum`. |
| kalshi | market ticker, e.g. `KXU3-26DEC-T5.0` (case-insensitive). An event ticker works if the event has one market. | `api.elections.kalshi.com/trade-api/v2/markets/<TICKER>` | settled → 1/0; else the yes bid/ask midpoint if the spread is ≤ 10¢; else `last_price`; else the midpoint. Prices are dollar **strings** (`yes_bid_dollars: "0.0900"`); legacy cent integers are also accepted. |
| metaculus | post id or metaculus.com/questions/<id>/ URL | `www.metaculus.com/api/posts/<id>/` with `Authorization: Token $METACULUS_TOKEN` if set | `question.aggregations.recency_weighted.latest.centers[0]`. Without a token the API returns 200 but `latest: null` → reported as **skipped**, same for 401/403. |

Statuses: `ok`, `skipped` (expected: no token, unsupported platform), `failed` (with reason).
`latest.json` = `{ fetchedAt, quotes: MarketQuote[] }`. It holds the fresh quotes plus, for any market
that failed this run, its previous quote with its old `fetchedAt` (so consumers can see it's stale).
Markets no longer in `questions.yaml` are dropped. Only fresh quotes are appended to `history.jsonl`.
`p` is rounded to 4 decimals. `volume` is platform-native (Manifold mana, Polymarket USD, Kalshi
contracts, Metaculus forecaster count).

## News candidates → `data/inbox/candidates.json`

Reads `agent/sources.yaml` → `feeds: [{ id, name, url, category, cadence }]` (other keys ignored).
For each feed (6 at a time): fetch, parse RSS 2.0 / Atom / RSS 1.0 (RDF) with fast-xml-parser, then keep
items whose date (`pubDate` / `dc:date` / `published` / `updated`) falls within `--days` (default 3).
Undated items are dropped. At most `--per-feed` (25) new items are kept per feed.

- URL: `cleanUrl` removes `utm_*`, `fbclid`, `gclid` and other tracking params plus the `#fragment`
  (that's what gets stored). Dedupe key: `canonicalUrl` additionally forces https, lowercases the host,
  strips `www.`, sorts the query string and removes the trailing slash.
- Dedupe: against every `url` in `data/evidence/*.jsonl` (read raw, so a malformed row won't break it),
  existing candidates, and other items in the same run.
- Existing candidates are kept if they're still inside the window and haven't been logged as evidence.
- Output: a bare `Candidate[]` array, newest first, capped at `--cap` (200). Titles and snippets are
  HTML-stripped and entity-decoded. Snippets are capped at 300 chars. `published` is the item date (UTC).
- A failing feed is logged as `warn` and reported in the table. It isn't fatal.

Note: candidates the agent reads and rejects (never added as evidence) will come back while they're
inside the window if `candidates.json` is cleared. Keep the file, or add a "seen" list later.

## Layout

```
src/lib/{http,csv,series,merge,args}.ts   shared helpers (fetch+retry, CSV, transforms, merge)
src/fetchers/{fred,indeed,zillow}.ts      parse* (pure) + fetch* (network) per source
src/indicators.ts                         dispatch + merge + write
src/markets/{manifold,polymarket,kalshi,metaculus}.ts   extract* (pure) + quote* per platform
src/markets/index.ts                      runMarkets → latest.json / history.jsonl
src/news/rss.ts                           feed parsing, URL canonicalization, runNews
src/cli/{fetch,news-candidates}.ts        entry points
test/*.test.ts, test/fixtures/            node:test with trimmed real responses, FT_ROOT=tmp
```

Adding a fetcher: write `src/fetchers/<method>.ts` exporting a `Fetcher` (return processed points via
`prepareSeries`), register it in `src/fetchers/index.ts`, and add the method to `SourceMethod` in core
if it's new.
