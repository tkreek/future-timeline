/**
 * Build-time data access for the site. Every loader is wrapped so a missing or invalid file
 * degrades to an empty state instead of failing the build.
 */
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import * as core from "../../../core/src/index.ts";
import type {
  Scenario, Indicator, Question, IndicatorSeries, ScenarioSnapshot, Nowcast, ForecastPoint, MarketQuote, Evidence, Release, ScenarioProbs,
} from "../../../core/src/index.ts";
import { SIDS, type SidT, closestScenario, applyAdjustment, addDays } from "./bands.ts";

export { SIDS, type SidT };
export type { Scenario, Indicator, Question, IndicatorSeries, ScenarioSnapshot, Nowcast, ForecastPoint, MarketQuote, Evidence, Release, ScenarioProbs };

export const REPO_ROOT = process.env.FT_REPO_ROOT || path.resolve(process.cwd(), "..");
export const DATA_ROOT = process.env.FT_ROOT || REPO_ROOT;
export const USING_FIXTURES = path.resolve(DATA_ROOT) !== path.resolve(REPO_ROOT);

const warnings: string[] = [];
function safe<T>(label: string, fn: () => T, fallback: T): T {
  try { return fn(); } catch (e) {
    const msg = `${label}: ${(e as Error).message}`;
    if (!warnings.includes(msg)) { warnings.push(msg); console.warn(`[site] ${msg}`); }
    return fallback;
  }
}

const DEFAULT_SCENARIOS: Scenario[] = [
  { id: "steady", name: "Steady Compounding", summary: "Rapid but continuous progress.", prior: 0.55, narrativePath: "scenarios/steady-compounding.md" },
  { id: "acceleration", name: "Acceleration", summary: "AI meaningfully speeds up AI research.", prior: 0.2, narrativePath: "scenarios/acceleration.md" },
  { id: "turbulence", name: "Turbulence", summary: "Capex correction, backlash and incidents.", prior: 0.25, narrativePath: "scenarios/turbulence.md" },
];

export interface DocMeta<M> { slug: string; meta: M; body: string }
export type BriefMeta = z.infer<typeof core.DailyBriefMeta>;
export type ReviewMeta = z.infer<typeof core.WeeklyReviewMeta>;
export type TrackRecordT = z.infer<typeof core.TrackRecord>;

function readDocs<M>(dir: string, schema: z.ZodType<M>, fallback: (slug: string, body: string) => M): DocMeta<M>[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => f.endsWith(".md")).sort().reverse().flatMap(f => {
    const slug = f.replace(/\.md$/, "");
    return safe(`${path.relative(DATA_ROOT, path.join(dir, f))}`, () => {
      const { meta, body } = core.readFrontmatter(path.join(dir, f));
      const r = schema.safeParse(meta);
      return [{ slug, meta: r.success ? r.data : fallback(slug, body), body }];
    }, [] as DocMeta<M>[]);
  });
}
/** Parse a YAML list item-by-item so one malformed entry doesn't hide the rest. */
function tolerantList<T>(rel: string, key: string, schema: z.ZodType<T>): T[] {
  const f = core.P.model(rel);
  if (!fs.existsSync(f)) { safe(`model/${rel}`, () => { throw new Error("not found"); }, null); return []; }
  const raw = safe(`model/${rel}`, () => core.readYaml(f) as Record<string, unknown> | null, null);
  const items = raw && Array.isArray(raw[key]) ? (raw[key] as unknown[]) : [];
  return items.flatMap((item, i) => {
    const r = schema.safeParse(item);
    if (r.success) return [r.data];
    const id = (item as { id?: string } | null)?.id ?? `#${i + 1}`;
    safe(`model/${rel} ${id}`, () => { throw new Error(r.error.issues.map(x => `${x.path.join(".")}: ${x.message}`).join("; ")); }, null);
    return [];
  });
}
/** Evidence JSONL, line by line; bad lines are skipped with a warning. */
function tolerantEvidence(): Evidence[] {
  const dir = core.P.data("evidence");
  if (!fs.existsSync(dir)) return [];
  const seen = new Set<string>();
  return fs.readdirSync(dir).filter(f => f.endsWith(".jsonl")).sort().flatMap(f =>
    fs.readFileSync(path.join(dir, f), "utf8").split("\n").flatMap((line, i) => {
      if (!line.trim()) return [];
      return safe(`data/evidence/${f}:${i + 1}`, () => {
        const e = core.parseWith(core.Evidence, JSON.parse(line), "evidence");
        if (seen.has(e.id)) return [];
        seen.add(e.id);
        return [e];
      }, [] as Evidence[]);
    }));
}
const firstHeading = (body: string) => body.match(/^#{1,3}\s+(.+)$/m)?.[1]?.trim();

function loadAll() {
  const scenarios = safe("model/scenarios.yaml", () => core.loadScenarios(), DEFAULT_SCENARIOS);
  const indicators = tolerantList("indicators.yaml", "indicators", core.Indicator as unknown as z.ZodType<Indicator>);
  const questions = tolerantList("questions.yaml", "questions", core.Question as unknown as z.ZodType<Question>)
    .slice().sort((a, b) => a.id.localeCompare(b.id));
  const series = new Map<string, IndicatorSeries>();
  for (const ind of indicators) {
    series.set(ind.id, safe(`data/indicators/${ind.id}.json`, () => core.loadSeries(ind.id), { id: ind.id, updatedAt: new Date(0).toISOString(), points: [] }));
    series.get(ind.id)!.points.sort((a, b) => a.date.localeCompare(b.date));
  }
  const history = safe("data/scenarios/history.json", () => core.loadScenarioHistory(), [] as ScenarioSnapshot[])
    .slice().sort((a, b) => a.date.localeCompare(b.date));
  const nowcast = safe("data/scenarios/nowcast.json", () => core.loadNowcast(), null as Nowcast | null);
  const forecastHistory = safe("data/forecasts/history.json", () => core.loadForecastHistory(), [] as ForecastPoint[])
    .slice().sort((a, b) => a.date.localeCompare(b.date));
  const latest = safe("data/forecasts/latest.json", () => core.parseWith(
    z.object({ date: core.IsoDate, forecasts: z.array(z.object({ id: z.string(), p: core.Prob })) }),
    core.readJson(core.P.data("forecasts", "latest.json"), { date: "1970-01-01", forecasts: [] }), "data/forecasts/latest.json"),
    { date: "1970-01-01", forecasts: [] as { id: string; p: number }[] });
  const markets = safe("data/markets/latest.json", () => core.loadMarkets(), { fetchedAt: new Date(0).toISOString(), quotes: [] as MarketQuote[] });
  const marketHistory = safe("data/markets/history.jsonl", () =>
    core.readJsonl(core.P.data("markets", "history.jsonl")).map((r, i) => core.parseWith(core.MarketQuote, r, `history.jsonl:${i + 1}`)), [] as MarketQuote[]);
  const evidence = tolerantEvidence()
    .slice().sort((a, b) => b.date.localeCompare(a.date) || b.addedAt.localeCompare(a.addedAt));
  const calendar = safe("model/calendar.yaml", () => core.loadCalendar(), [] as Release[]).slice().sort((a, b) => a.date.localeCompare(b.date));
  const trackRecord = safe("data/track-record.json", () => {
    const f = core.P.data("track-record.json");
    return fs.existsSync(f) ? core.parseWith(core.TrackRecord, core.readJson(f), "data/track-record.json") : null;
  }, null as TrackRecordT | null);
  const briefs = readDocs(core.P.data("briefs", "daily"), core.DailyBriefMeta as unknown as z.ZodType<BriefMeta>,
    (slug, body) => ({ date: slug, headline: firstHeading(body) ?? `Daily brief, ${slug}`, evidence: [] }));
  const reviews = readDocs(core.P.data("reviews", "weekly"), core.WeeklyReviewMeta as unknown as z.ZodType<ReviewMeta>,
    (slug, body) => ({ week: slug, date: "", headline: firstHeading(body) ?? `Weekly review, ${slug}`, scenariosBefore: undefined as unknown as ScenarioProbs, scenariosAfter: undefined as unknown as ScenarioProbs, questionChanges: [], modelChanges: [] }));

  const today = new Date().toISOString().slice(0, 10);
  const asOf = nowcast?.date ?? history.at(-1)?.date ?? (latest.date !== "1970-01-01" ? latest.date : today);
  return { scenarios, indicators, questions, series, history, nowcast, forecastHistory, latest, markets, marketHistory, evidence, calendar, trackRecord, briefs, reviews, asOf, today };
}

let cache: ReturnType<typeof loadAll> | null = null;
export function site() {
  if (!cache || import.meta.env.DEV) cache = loadAll();
  return cache;
}
export const dataWarnings = () => warnings;

// ───────────── scenarios ─────────────
export function scenarioById(id: string) { return site().scenarios.find(s => s.id === id); }
export function scenarioName(id: string) { return scenarioById(id)?.name ?? id; }
/** First word of the scenario name ("Steady"), for badges and chart labels. */
export function scenarioShort(id: string) { return scenarioName(id).split(/\s+/)[0]; }
export function currentScenarioProbs(): { probs: ScenarioProbs; date: string | null; kind: "official" | "prior" } {
  const s = site();
  const last = s.history.at(-1);
  if (last) return { probs: last.probs, date: last.date, kind: last.kind === "prior" ? "prior" : "official" };
  return { probs: Object.fromEntries(s.scenarios.map(x => [x.id, x.prior])) as ScenarioProbs, date: null, kind: "prior" };
}

// ───────────── questions ─────────────
export interface QuestionView {
  q: Question;
  p: number | null;
  pSource: "latest" | "history" | "computed";
  hist: { date: string; p: number; kind: string; reason: string; evidence: string[] }[];
  d7: number | null; d30: number | null;
  quotes: MarketQuote[];
  marketP: number | null;
  provisional: number | null;
  resolved: boolean;
}
function changeSince(hist: { date: string; p: number }[], p: number | null, days: number, asOf: string): number | null {
  if (p == null || !hist.length) return null;
  const cutoff = addDays(asOf, -days);
  const prior = [...hist].reverse().find(h => h.date <= cutoff);
  return prior ? p - prior.p : null;
}
export function computedP(q: Question, probs: ScenarioProbs) {
  return applyAdjustment(SIDS.reduce((a, s) => a + probs[s] * q.pGivenScenario[s], 0), q.adjustment ?? 0);
}
const qvCache = new Map<string, QuestionView>();
export function questionView(q: Question): QuestionView {
  const key = q.id;
  if (qvCache.has(key) && !import.meta.env.DEV) return qvCache.get(key)!;
  const s = site();
  const hist = s.forecastHistory.filter(f => f.questionId === q.id).map(f => ({ date: f.date, p: f.p, kind: f.kind, reason: f.reason, evidence: f.evidence }));
  const fromLatest = s.latest.forecasts.find(f => f.id === q.id)?.p;
  let p: number | null, pSource: QuestionView["pSource"];
  if (fromLatest != null) { p = fromLatest; pSource = "latest"; }
  else if (hist.length) { p = hist.at(-1)!.p; pSource = "history"; }
  else { p = computedP(q, currentScenarioProbs().probs); pSource = "computed"; }
  const resolved = q.status !== "open";
  if (q.status === "resolved_yes") p = 1; else if (q.status === "resolved_no") p = 0; else if (q.status === "annulled") p = null;
  const quotes = s.markets.quotes.filter(m => m.questionId === q.id);
  const marketP = quotes.length ? quotes.reduce((a, m) => a + m.p, 0) / quotes.length : null;
  const provisional = s.nowcast?.questions.find(x => x.id === q.id)?.provisional ?? null;
  const v: QuestionView = { q, p, pSource, hist, d7: resolved ? null : changeSince(hist, p, 7, s.asOf), d30: resolved ? null : changeSince(hist, p, 30, s.asOf), quotes, marketP, provisional, resolved };
  qvCache.set(key, v);
  return v;
}
export const allQuestionViews = () => site().questions.map(questionView);
export function evidenceFor(target: string) { return site().evidence.filter(e => e.impacts.some(i => i.target === target)); }

// ───────────── indicators ─────────────
export interface IndicatorView {
  ind: Indicator;
  points: IndicatorSeries["points"];
  latest: IndicatorSeries["points"][number] | null;
  closest: SidT | null;
  z: Partial<Record<SidT, number>>;
}
export function indicatorView(ind: Indicator): IndicatorView {
  const s = site();
  const points = s.series.get(ind.id)?.points ?? [];
  const latest = points.at(-1) ?? null;
  const st = s.nowcast?.indicatorStatus.find(x => x.indicatorId === ind.id);
  let closest: SidT | null = (st?.closestScenario as SidT | undefined) ?? null;
  let z: Partial<Record<SidT, number>> = (st?.zScores as Partial<Record<SidT, number>>) ?? {};
  // Prefer the nowcast's verdict only when it refers to the same latest observation; otherwise recompute.
  if (latest && (!closest || (st?.latest && st.latest.date !== latest.date))) {
    const c = safe(`band ${ind.id}`, () => closestScenario(ind, latest.date, latest.value), null);
    if (c) { closest = c.scenario; z = c.z; }
  }
  return { ind, points, latest, closest, z };
}
export const allIndicatorViews = () => site().indicators.map(indicatorView);

// ───────────── markdown sources in the real repo ─────────────
export interface RepoDoc { slug: string; rel: string; title: string; dek: string; body: string; section: "deep-dives" | "research" }
function readRepoDocs(section: "deep-dives" | "research"): RepoDoc[] {
  const dir = path.join(REPO_ROOT, section);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => f.endsWith(".md") && f.toLowerCase() !== "readme.md").sort().map(f => {
    const body = fs.readFileSync(path.join(dir, f), "utf8");
    const title = body.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? f.replace(/\.md$/, "");
    const para = body.split(/\n\s*\n/).map(p => p.trim()).find(p => p && !p.startsWith("#") && !p.startsWith(">") && !p.startsWith("|") && !p.startsWith("---")) ?? "";
    const dek = para.replace(/\*\*|__|\*|_|`/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ").slice(0, 240);
    return { slug: f.replace(/\.md$/, ""), rel: `${section}/${f}`, title, dek, body, section };
  });
}
export const deepDives = () => safe("deep-dives/", () => readRepoDocs("deep-dives"), []);
export const researchDocs = () => safe("research/", () => readRepoDocs("research"), []);
export function readRepoFile(rel: string): string | null {
  const f = path.join(REPO_ROOT, rel);
  return safe(rel, () => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null), null);
}
