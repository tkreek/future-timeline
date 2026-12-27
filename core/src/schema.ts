/**
 * THE CONTRACT. Every package reads and writes data through these schemas.
 * Node 24 runs this file directly via type stripping: erasable TS only
 * (no enums, no namespaces, no parameter properties). Import with explicit .ts extensions.
 */
import { z } from "zod";

export const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");
export const IsoDateTime = z.string().datetime({ offset: true });
export const Prob = z.number().min(0).max(1);
export const Id = z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "kebab-case id");

export const SCENARIO_IDS = ["steady", "acceleration", "turbulence"] as const;
export const ScenarioId = z.enum(SCENARIO_IDS);
export type ScenarioId = z.infer<typeof ScenarioId>;
/** A probability for every scenario. Distributions must sum to 1 (±1e-6). */
export const ScenarioProbs = z.object({ steady: Prob, acceleration: Prob, turbulence: Prob });
export type ScenarioProbs = z.infer<typeof ScenarioProbs>;

export const CATEGORIES = ["capabilities", "labor", "economy", "compute-energy", "adoption", "policy", "society", "housing"] as const;
export const Category = z.enum(CATEGORIES);
export type Category = z.infer<typeof Category>;

// ───────────────────────── model/ (human-edited YAML) ─────────────────────────

/** model/scenarios.yaml → { scenarios: Scenario[] } */
export const Scenario = z.object({
  id: ScenarioId,
  name: z.string(),
  summary: z.string(),
  prior: Prob,                      // lock-date prior
  narrativePath: z.string(),        // e.g. "scenarios/steady-compounding.md"
});
export type Scenario = z.infer<typeof Scenario>;

/** One checkpoint of a scenario's expected path for an indicator: a 90% interval. */
export const BandPoint = z.object({ date: IsoDate, low: z.number(), mid: z.number(), high: z.number() })
  .refine(b => b.low <= b.mid && b.mid <= b.high, "low <= mid <= high");
export type BandPoint = z.infer<typeof BandPoint>;

export const SourceMethod = z.enum(["fred", "indeed", "epoch", "zillow", "census-btos", "nyfed", "manual"]);
/** model/indicators.yaml → { indicators: Indicator[] } */
export const Indicator = z.object({
  id: Id,
  name: z.string(),
  description: z.string(),
  category: Category,
  unit: z.string(),                         // "%", "hours", "thousands of jobs", "index", "$B"
  frequency: z.enum(["daily", "weekly", "monthly", "quarterly", "irregular"]),
  scale: z.enum(["linear", "log"]).default("linear"),
  transform: z.enum(["level", "yoy_pct", "yoy_change"]).default("level"), // applied by the fetcher before storing
  aiImpactDirection: z.enum(["up", "down", "ambiguous"]), // which direction signals MORE AI impact
  weight: z.number().min(0).max(1).default(0.5),          // influence on scenario updates
  source: z.object({
    name: z.string(),
    url: z.string().url(),
    method: SourceMethod,
    config: z.record(z.string(), z.unknown()).default({}), // e.g. { seriesId: "UNRATE" } for fred
  }),
  baseline: z.object({ date: IsoDate, value: z.number(), note: z.string().optional() }),
  /** Expected path per scenario. At least 2 checkpoints each, sorted by date, same dates across scenarios. */
  expectations: z.object({ steady: z.array(BandPoint).min(2), acceleration: z.array(BandPoint).min(2), turbulence: z.array(BandPoint).min(2) }),
  rationale: z.string(),                    // why these bands
  relatedQuestions: z.array(z.string()).default([]),
});
export type Indicator = z.infer<typeof Indicator>;

export const MarketRef = z.object({
  platform: z.enum(["metaculus", "manifold", "polymarket", "kalshi"]),
  ref: z.string(),           // platform id / slug / ticker
  url: z.string().url(),
  comparability: z.enum(["exact", "close", "loose"]),
});

/** model/questions.yaml → { questions: Question[] } */
export const Question = z.object({
  id: z.string().regex(/^Q\d{3}$/, "Q001 style"),
  title: z.string(),                         // phrased as a yes/no question
  category: Category,
  resolution: z.object({
    criteria: z.string(),
    source: z.string(),
    date: IsoDate,                           // resolves on or before this date
  }),
  pGivenScenario: ScenarioProbs.describe("P(yes | scenario). NOT a distribution, need not sum to 1"),
  adjustment: z.number().min(-3).max(3).default(0), // cumulative log-odds shift, see data/forecasts
  indicators: z.array(Id).default([]),
  markets: z.array(MarketRef).default([]),
  status: z.enum(["open", "resolved_yes", "resolved_no", "annulled"]).default("open"),
  resolvedOn: IsoDate.optional(),
  resolutionNote: z.string().optional(),
  createdOn: IsoDate,
  lockedOn: IsoDate.optional(),             // after this date, pGivenScenario is frozen
  legacyId: z.string().optional(),          // e.g. "P01" from predictions.md
  notes: z.string().optional(),
});
export type Question = z.infer<typeof Question>;

// ───────────────────────── data/ (generated + agent-written) ─────────────────────────

/** data/indicators/<indicatorId>.json */
export const Observation = z.object({
  date: IsoDate,               // the period the value refers to (e.g. month start), not fetch date
  value: z.number(),
  source: z.string().url(),
  note: z.string().optional(),
  method: z.enum(["fetch", "manual"]),
  recordedAt: IsoDateTime,
});
export type Observation = z.infer<typeof Observation>;
export const IndicatorSeries = z.object({ id: Id, updatedAt: IsoDateTime, points: z.array(Observation) });
export type IndicatorSeries = z.infer<typeof IndicatorSeries>;

/** data/scenarios/history.json → ScenarioSnapshot[] (append-only, sorted by date) */
export const ScenarioSnapshot = z.object({
  date: IsoDate,
  kind: z.enum(["prior", "weekly", "override"]),
  probs: ScenarioProbs,
  drivers: z.array(z.object({ indicatorId: Id, logLikelihoods: ScenarioProbs.partial().or(z.record(z.string(), z.number())) })).default([]),
  note: z.string(),
});
export type ScenarioSnapshot = z.infer<typeof ScenarioSnapshot>;

/** data/scenarios/nowcast.json: provisional, overwritten daily */
export const Nowcast = z.object({
  date: IsoDate,
  generatedAt: IsoDateTime,
  official: ScenarioProbs,          // last weekly snapshot
  provisional: ScenarioProbs,
  questions: z.array(z.object({ id: z.string(), official: Prob, provisional: Prob })),
  indicatorStatus: z.array(z.object({
    indicatorId: Id,
    latest: Observation.optional(),
    closestScenario: ScenarioId.optional(),
    zScores: z.record(z.string(), z.number()).default({}),   // per scenario
  })),
});
export type Nowcast = z.infer<typeof Nowcast>;

/** data/forecasts/history.json → ForecastPoint[] (append-only) ; data/forecasts/latest.json → { date, forecasts: {id,p}[] } */
export const ForecastPoint = z.object({
  date: IsoDate,
  questionId: z.string(),
  p: Prob,
  kind: z.enum(["initial", "weekly", "adjustment", "resolution"]),
  scenarioProbs: ScenarioProbs,
  adjustment: z.number(),
  reason: z.string(),
  evidence: z.array(z.string()).default([]),   // evidence ids
});
export type ForecastPoint = z.infer<typeof ForecastPoint>;

/** data/markets/latest.json → { fetchedAt, quotes: MarketQuote[] } ; data/markets/history.jsonl → one MarketQuote per line */
export const MarketQuote = z.object({
  questionId: z.string(), platform: MarketRef.shape.platform, ref: z.string(), url: z.string().url(),
  p: Prob, fetchedAt: IsoDateTime, volume: z.number().optional(),
});
export type MarketQuote = z.infer<typeof MarketQuote>;

/** data/evidence/YYYY-MM.jsonl, one Evidence per line */
export const Impact = z.object({
  target: z.string().regex(/^(question:Q\d{3}|indicator:[a-z0-9-]+|scenario:(steady|acceleration|turbulence))$/),
  direction: z.union([z.literal(1), z.literal(-1)]),   // +1 = makes target more likely / higher
  strength: z.union([z.literal(1), z.literal(2), z.literal(3)]), // 1 weak, 2 moderate, 3 strong
  rationale: z.string(),
});
export const Evidence = z.object({
  id: z.string(),                 // "ev-" + first 12 hex chars of sha256(url)
  date: IsoDate,                  // publication date
  addedAt: IsoDateTime,
  url: z.string().url(),
  title: z.string(),
  source: z.string(),             // outlet / org
  summary: z.string().max(600),
  categories: z.array(Category).min(1),
  impacts: z.array(Impact).default([]),
  observation: z.object({ indicatorId: Id, date: IsoDate, value: z.number(), note: z.string().optional() }).optional(),
  runId: z.string(),              // e.g. "daily-2027-01-02"
});
export type Evidence = z.infer<typeof Evidence>;

/** data/inbox/candidates.json: RSS candidates awaiting agent triage */
export const Candidate = z.object({
  url: z.string().url(), title: z.string(), source: z.string(), published: IsoDate.optional(),
  snippet: z.string().optional(), feedId: z.string(), fetchedAt: IsoDateTime,
});
export type Candidate = z.infer<typeof Candidate>;

/** Frontmatter for data/briefs/daily/YYYY-MM-DD.md */
export const DailyBriefMeta = z.object({
  date: IsoDate, headline: z.string(), evidence: z.array(z.string()).default([]),
  scenarioNowcast: ScenarioProbs.optional(),
});
/** Frontmatter for data/reviews/weekly/YYYY-Www.md */
export const WeeklyReviewMeta = z.object({
  week: z.string().regex(/^\d{4}-W\d{2}$/), date: IsoDate, headline: z.string(),
  scenariosBefore: ScenarioProbs, scenariosAfter: ScenarioProbs,
  questionChanges: z.array(z.object({ id: z.string(), from: Prob, to: Prob, reason: z.string() })).default([]),
  modelChanges: z.array(z.string()).default([]),
});

/** data/runs.jsonl: one line per daily/weekly run */
export const RunLog = z.object({
  runId: z.string(), kind: z.enum(["daily", "weekly"]), startedAt: IsoDateTime, finishedAt: IsoDateTime.optional(),
  steps: z.array(z.object({ name: z.string(), ok: z.boolean(), detail: z.string().optional() })),
});

/** data/track-record.json: written by `npm run score` */
export const TrackRecord = z.object({
  generatedAt: IsoDateTime,
  resolvedCount: z.number(),
  brier: z.object({ model: z.number().nullable(), noChangeBaseline: z.number().nullable(), markets: z.number().nullable() }),
  calibration: z.array(z.object({ bin: z.string(), predicted: z.number(), observed: z.number().nullable(), n: z.number() })),
  perQuestion: z.array(z.object({ id: z.string(), outcome: z.union([z.literal(0), z.literal(1)]), finalP: Prob, timeAvgBrier: z.number(), marketP: Prob.optional() })),
});

/** model/calendar.yaml → { releases: Release[] }: upcoming data releases shown on the site and used by the daily run */
export const Release = z.object({
  date: IsoDate,
  name: z.string(),                 // "Employment Situation (Dec 2026)"
  source: z.string(),               // "BLS"
  url: z.string().url(),
  indicators: z.array(Id).default([]),
  questions: z.array(z.string()).default([]),
});
export type Release = z.infer<typeof Release>;
