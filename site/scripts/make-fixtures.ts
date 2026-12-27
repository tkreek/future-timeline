/**
 * Generates a realistic fake {model,data} tree in site/fixtures/root for developing the site UI.
 * Run: node site/scripts/make-fixtures.ts
 * Build against it: FT_ROOT=site/fixtures/root npm run build
 *
 * Everything written here is validated against the core zod schemas, then re-read through the core loaders.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { z } from "zod";
import {
  Scenario, Indicator, Question, IndicatorSeries, ScenarioSnapshot, Nowcast, ForecastPoint, MarketQuote,
  Evidence, DailyBriefMeta, WeeklyReviewMeta, TrackRecord, Release,
} from "../../core/src/schema.ts";
import { SIDS, type SidT, type Band, addDays, toTime, toIso, DAY, bandAt, closestScenario, applyAdjustment } from "../src/lib/bands.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, "../fixtures/root");
const ANCHOR = "2027-04-01"; // the fixture world's "today"

// ── deterministic PRNG ──
let seed = 20270101;
const rand = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const gauss = () => { const u = Math.max(rand(), 1e-9), v = rand(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const r2 = (x: number) => Math.round(x * 100) / 100;

function check<S extends z.ZodTypeAny>(schema: S, value: unknown, label: string): z.infer<S> {
  const r = schema.safeParse(value);
  if (!r.success) throw new Error(`fixture ${label}: ${r.error.issues.map(i => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  return r.data;
}
function write(rel: string, content: string) {
  const f = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, content);
}
const json = (v: unknown) => JSON.stringify(v, null, 2) + "\n";
const evId = (url: string) => "ev-" + crypto.createHash("sha256").update(url).digest("hex").slice(0, 12);
const at = (d: string, hh = "14:00") => `${d}T${hh}:00Z`;

fs.rmSync(OUT, { recursive: true, force: true });

// ───────────────── scenarios ─────────────────
const scenarios = [
  { id: "steady", name: "Steady Compounding", prior: 0.55, narrativePath: "scenarios/steady-compounding.md",
    summary: "Rapid but continuous progress. Agents spread through knowledge work and the economy absorbs it unevenly." },
  { id: "acceleration", name: "Acceleration", prior: 0.20, narrativePath: "scenarios/acceleration.md",
    summary: "AI meaningfully speeds up AI research. Capabilities jump above trend and governments treat frontier AI as strategic." },
  { id: "turbulence", name: "Turbulence", prior: 0.25, narrativePath: "scenarios/turbulence.md",
    summary: "Revenue falls short of capex, triggering a financing correction. Incidents and AI-blamed layoffs feed a backlash." },
].map(s => check(Scenario, s, `scenario ${s.id}`));
write("model/scenarios.yaml", YAML.stringify({ scenarios }));

// ───────────────── indicators ─────────────────
interface IndSpec {
  id: string; name: string; description: string; category: string; unit: string;
  frequency: "daily" | "weekly" | "monthly" | "quarterly" | "irregular"; scale: "linear" | "log";
  transform?: "level" | "yoy_pct" | "yoy_change"; dir: "up" | "down" | "ambiguous"; weight: number;
  source: { name: string; url: string; method: "fred" | "indeed" | "epoch" | "zillow" | "census-btos" | "nyfed" | "manual"; config?: Record<string, unknown> };
  baseline: { date: string; value: number; note?: string };
  end: Record<SidT, number>; hw: Record<SidT, number>;
  obs: [string, number][]; rationale: string; related: string[];
}
const CHECKPOINTS = ["2027-03-31", "2027-06-30", "2027-09-30", "2027-12-31"];
const monthly = (from: string, n: number, f: (i: number) => number): [string, number][] =>
  Array.from({ length: n }, (_, i) => { const d = new Date(from + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + i); return [toIso(d.getTime()), f(i)]; });

const specs: IndSpec[] = [
  { id: "metr-horizon-50", name: "METR 50% time horizon (frontier)", category: "capabilities", unit: "hours", frequency: "irregular", scale: "log", dir: "up", weight: 0.9,
    description: "Length of software tasks (in expert-hours) the best public model completes with 50% reliability.",
    source: { name: "METR", url: "https://metr.org/", method: "manual" },
    baseline: { date: "2026-12-01", value: 14, note: "Best public model as of Dec 2026" },
    end: { steady: 45, acceleration: 130, turbulence: 32 }, hw: { steady: 0.55, acceleration: 0.7, turbulence: 0.55 },
    obs: [["2026-03-15", 4.2], ["2026-06-10", 6.4], ["2026-09-05", 9.1], ["2026-12-01", 14], ["2027-01-28", 19.5], ["2027-03-12", 29]],
    rationale: "Steady extends the ~4–5 month doubling trend; Acceleration assumes doubling time compresses toward 2–3 months as AI speeds up AI research; Turbulence assumes slower releases as financing tightens.",
    related: ["Q001", "Q010"] },
  { id: "unemployment-rate", name: "US unemployment rate", category: "labor", unit: "%", frequency: "monthly", scale: "linear", dir: "up", weight: 0.6,
    description: "Headline U-3 unemployment rate, seasonally adjusted.",
    source: { name: "BLS via FRED (UNRATE)", url: "https://fred.stlouisfed.org/series/UNRATE", method: "fred", config: { seriesId: "UNRATE" } },
    baseline: { date: "2026-11-01", value: 4.5 },
    end: { steady: 4.8, acceleration: 5.1, turbulence: 5.6 }, hw: { steady: 0.45, acceleration: 0.6, turbulence: 0.75 },
    obs: monthly("2026-01-01", 14, i => r2(4.1 + i * 0.033 + gauss() * 0.04)),
    rationale: "Slow drift up under Steady as entry-level hiring stays weak; a recessionary jump under Turbulence; Acceleration adds displacement but strong demand elsewhere.",
    related: ["Q008", "Q009"] },
  { id: "info-employment-yoy", name: "Information-sector employment, YoY", category: "labor", unit: "% YoY", frequency: "monthly", scale: "linear", transform: "yoy_pct", dir: "down", weight: 0.5,
    description: "Year-over-year change in US Information-sector payrolls.",
    source: { name: "BLS via FRED (USINFO)", url: "https://fred.stlouisfed.org/series/USINFO", method: "fred", config: { seriesId: "USINFO" } },
    baseline: { date: "2026-11-01", value: -1.2 },
    end: { steady: -2.5, acceleration: -4.6, turbulence: -3.6 }, hw: { steady: 1.2, acceleration: 1.8, turbulence: 1.6 },
    obs: monthly("2026-01-01", 14, i => r2(-0.3 - i * 0.08 + gauss() * 0.2)),
    rationale: "Information is the sector most exposed to agentic automation of content and software work.",
    related: ["Q007"] },
  { id: "indeed-software-postings", name: "Indeed software-development postings", category: "labor", unit: "index (Feb 2020 = 100)", frequency: "monthly", scale: "linear", dir: "down", weight: 0.5,
    description: "Indeed Hiring Lab job-postings index for software development, monthly average.",
    source: { name: "Indeed Hiring Lab", url: "https://github.com/hiring-lab/job_postings_tracker", method: "indeed", config: { category: "software-development" } },
    baseline: { date: "2026-11-01", value: 63 },
    end: { steady: 60, acceleration: 51, turbulence: 49 }, hw: { steady: 6, acceleration: 8, turbulence: 8 },
    obs: monthly("2026-01-01", 15, i => r2(66 - i * 0.28 + gauss() * 0.7)),
    rationale: "Postings sit far below pre-pandemic levels; further decline signals substitution or a demand shock.",
    related: ["Q013"] },
  { id: "hyperscaler-capex", name: "Big 4 hyperscaler capex", category: "economy", unit: "$B per quarter", frequency: "quarterly", scale: "linear", dir: "up", weight: 0.7,
    description: "Combined quarterly capital expenditure of Microsoft, Alphabet, Amazon and Meta.",
    source: { name: "Company filings (SEC EDGAR)", url: "https://www.sec.gov/edgar/search/", method: "manual" },
    baseline: { date: "2026-10-01", value: 128, note: "Q4 2026, reported late Jan/Feb 2027" },
    end: { steady: 152, acceleration: 178, turbulence: 112 }, hw: { steady: 16, acceleration: 24, turbulence: 26 },
    obs: [["2025-07-01", 92], ["2025-10-01", 97], ["2026-01-01", 103], ["2026-04-01", 110], ["2026-07-01", 119], ["2026-10-01", 128], ["2027-01-01", 137]],
    rationale: "Guidance implies continued growth; Turbulence would show up first as flat or cut guidance.",
    related: ["Q002"] },
  { id: "electricity-cpi-yoy", name: "Electricity CPI, YoY", category: "compute-energy", unit: "% YoY", frequency: "monthly", scale: "linear", transform: "yoy_pct", dir: "up", weight: 0.3,
    description: "Year-over-year change in the CPI electricity index.",
    source: { name: "BLS via FRED (CUSR0000SEHF01)", url: "https://fred.stlouisfed.org/series/CUSR0000SEHF01", method: "fred", config: { seriesId: "CUSR0000SEHF01" } },
    baseline: { date: "2026-11-01", value: 5.8 },
    end: { steady: 6.6, acceleration: 8.2, turbulence: 5.0 }, hw: { steady: 1.6, acceleration: 2.1, turbulence: 2.0 },
    obs: monthly("2026-01-01", 14, i => r2(4.6 + i * 0.09 + gauss() * 0.25)),
    rationale: "Data-center load growth pushes retail power prices up, most under Acceleration.",
    related: ["Q011"] },
  { id: "btos-ai-use", name: "Firms using AI (Census BTOS)", category: "adoption", unit: "% of firms", frequency: "monthly", scale: "linear", dir: "up", weight: 0.4,
    description: "Share of US firms reporting AI use to produce goods or services in the last two weeks.",
    source: { name: "Census Business Trends and Outlook Survey", url: "https://www.census.gov/hfp/btos/data", method: "census-btos" },
    baseline: { date: "2026-11-01", value: 10.5 },
    end: { steady: 15, acceleration: 19, turbulence: 12.5 }, hw: { steady: 2, acceleration: 3, turbulence: 2.5 },
    obs: monthly("2026-01-01", 15, i => r2(7.8 + i * 0.24 + gauss() * 0.2)),
    rationale: "Adoption rises steadily in all worlds; the slope is the signal.",
    related: ["Q006"] },
  { id: "nasdaq-100", name: "Nasdaq-100 index", category: "economy", unit: "index", frequency: "daily", scale: "log", dir: "ambiguous", weight: 0.4,
    description: "Nasdaq-100 close, sampled weekly.",
    source: { name: "Nasdaq via FRED (NASDAQ100)", url: "https://fred.stlouisfed.org/series/NASDAQ100", method: "fred", config: { seriesId: "NASDAQ100" } },
    baseline: { date: "2026-12-01", value: 25000 },
    end: { steady: 28500, acceleration: 33000, turbulence: 19500 }, hw: { steady: 0.16, acceleration: 0.2, turbulence: 0.24 },
    obs: (() => { const o: [string, number][] = []; let v = 21500; for (let t = toTime("2026-04-06"); t <= toTime("2027-03-29"); t += 7 * DAY) { v *= Math.exp(0.0035 + gauss() * 0.022); o.push([toIso(t), Math.round(v)]); } return o; })(),
    rationale: "Equity valuations embed the AI capex story; a 20%+ drawdown is the market signature of Turbulence.",
    related: ["Q003"] },
  { id: "recent-grad-unemployment", name: "Recent-graduate unemployment", category: "labor", unit: "%", frequency: "quarterly", scale: "linear", dir: "up", weight: 0.5,
    description: "Unemployment rate for recent college graduates aged 22–27.",
    source: { name: "NY Fed, Labor Market for Recent College Graduates", url: "https://www.newyorkfed.org/research/college-labor-market", method: "nyfed" },
    baseline: { date: "2026-10-01", value: 5.8 },
    end: { steady: 6.2, acceleration: 7.0, turbulence: 7.5 }, hw: { steady: 0.6, acceleration: 0.9, turbulence: 1.0 },
    obs: [["2025-07-01", 5.3], ["2025-10-01", 5.5], ["2026-01-01", 5.6], ["2026-04-01", 5.7], ["2026-07-01", 5.8], ["2026-10-01", 5.8], ["2027-01-01", 6.0]],
    rationale: "Entry-level knowledge work is where substitution shows first.",
    related: ["Q014"] },
];

function bandsFor(sp: IndSpec, s: SidT): Band[] {
  const t0 = toTime(sp.baseline.date), tEnd = toTime(CHECKPOINTS[CHECKPOINTS.length - 1]);
  return CHECKPOINTS.map(d => {
    const frac = (toTime(d) - t0) / (tEnd - t0);
    const h = sp.hw[s] * Math.sqrt(frac) + (sp.scale === "log" ? 0.04 : sp.hw[s] * 0.08);
    let mid: number, low: number, high: number;
    if (sp.scale === "log") {
      mid = sp.baseline.value * Math.pow(sp.end[s] / sp.baseline.value, frac);
      low = mid / Math.exp(h); high = mid * Math.exp(h);
    } else {
      mid = sp.baseline.value + (sp.end[s] - sp.baseline.value) * frac;
      low = mid - h; high = mid + h;
    }
    const rr = sp.scale === "log" && mid > 1000 ? Math.round : r2;
    return { date: d, low: rr(low), mid: rr(mid), high: rr(high) };
  });
}

const indicators = specs.map(sp => check(Indicator, {
  id: sp.id, name: sp.name, description: sp.description, category: sp.category, unit: sp.unit, frequency: sp.frequency,
  scale: sp.scale, transform: sp.transform ?? "level", aiImpactDirection: sp.dir, weight: sp.weight,
  source: { ...sp.source, config: sp.source.config ?? {} }, baseline: sp.baseline,
  expectations: { steady: bandsFor(sp, "steady"), acceleration: bandsFor(sp, "acceleration"), turbulence: bandsFor(sp, "turbulence") },
  rationale: sp.rationale, relatedQuestions: sp.related,
}, `indicator ${sp.id}`));
write("model/indicators.yaml", YAML.stringify({ indicators }));

const seriesById = new Map<string, z.infer<typeof IndicatorSeries>>();
for (const sp of specs) {
  const points = sp.obs.filter(([d]) => d <= ANCHOR).map(([date, value]) => {
    const lag = sp.frequency === "quarterly" ? 75 : sp.frequency === "monthly" ? 35 : 2;
    const rec = addDays(date, lag) > ANCHOR ? ANCHOR : addDays(date, lag);
    return { date, value, source: sp.source.url, method: sp.source.method === "manual" ? "manual" : "fetch", recordedAt: at(rec, "06:00") };
  });
  const s = check(IndicatorSeries, { id: sp.id, updatedAt: at(ANCHOR, "06:00"), points }, `series ${sp.id}`);
  seriesById.set(sp.id, s);
  write(`data/indicators/${sp.id}.json`, json(s));
}

// ───────────────── scenario history ─────────────────
const weeks: string[] = [];
for (let d = "2027-01-03"; d <= "2027-03-28"; d = addDays(d, 7)) weeks.push(d);
const drift: Record<SidT, number[]> = {
  steady: [0, -0.01, 0.005, -0.012, -0.004, 0.01, -0.015, -0.008, 0.004, -0.01, -0.006, 0.003],
  acceleration: [0, 0.012, 0.004, 0.015, 0.006, -0.004, 0.02, 0.01, 0.002, 0.014, 0.009, 0.004],
};
const notes = [
  "Lock-date prior.", "METR measurement above the Steady band nudges Acceleration up.", "Quiet week; labor data in line with Steady.",
  "Capex guidance raised at Q4 earnings; Turbulence down slightly.", "Unemployment ticked up; small Turbulence gain.",
  "Nasdaq rally and strong lab revenue reports favour Steady.", "New frontier release well above trend; Acceleration +2pp.",
  "Software postings fell again; mixed signal.", "Little new data; minor drift.", "Second METR result in a row above trend.",
  "Electricity CPI cooler than expected; Acceleration band less consistent.", "Q1 closes with Acceleration at its high for the year.",
  "Steady holds; credit spreads calm.",
];
let cur: Record<SidT, number> = { steady: 0.55, acceleration: 0.2, turbulence: 0.25 };
const history = weeks.map((date, i) => {
  if (i > 0) {
    const ds = drift.steady[i - 1] ?? 0, da = drift.acceleration[i - 1] ?? 0;
    cur = { steady: cur.steady + ds, acceleration: cur.acceleration + da, turbulence: 0 };
  }
  const steady = r3(cur.steady), acceleration = r3(cur.acceleration);
  const probs = { steady, acceleration, turbulence: r3(1 - steady - acceleration) };
  cur = { ...probs };
  return check(ScenarioSnapshot, {
    date, kind: i === 0 ? "prior" : "weekly", probs,
    drivers: i === 0 ? [] : [
      { indicatorId: "metr-horizon-50", logLikelihoods: { steady: r3(-0.4 - rand()), acceleration: r3(-0.2 - rand() * 0.5), turbulence: r3(-1 - rand()) } },
      { indicatorId: "unemployment-rate", logLikelihoods: { steady: r3(-0.3 - rand() * 0.3), acceleration: r3(-0.5 - rand() * 0.3), turbulence: r3(-0.6 - rand() * 0.4) } },
    ],
    note: notes[i] ?? "Weekly update.",
  }, `snapshot ${date}`);
});
write("data/scenarios/history.json", json(history));

// ───────────────── questions ─────────────────
type QSpec = { id: string; title: string; category: string; criteria: string; source: string; date: string; p: Record<SidT, number>;
  indicators?: string[]; markets?: { platform: "metaculus" | "manifold" | "polymarket" | "kalshi"; ref: string; comparability: "exact" | "close" | "loose" }[];
  status?: "open" | "resolved_yes" | "resolved_no"; resolvedOn?: string; resolutionNote?: string; legacyId?: string; createdOn?: string;
  adj?: [string, number, string][] };
const qspecs: QSpec[] = [
  { id: "Q001", title: "Will a public model reach a METR 50% time horizon of 40 hours or more by the end of 2027?", category: "capabilities",
    criteria: "METR publishes a 50%-reliability time horizon of at least 40 hours for a publicly available model.", source: "METR", date: "2027-12-31",
    p: { steady: 0.4, acceleration: 0.88, turbulence: 0.25 }, indicators: ["metr-horizon-50"], legacyId: "P01",
    markets: [{ platform: "manifold", ref: "metr-40h-2027", comparability: "close" }], adj: [["2027-03-14", 0.15, "Two consecutive measurements above the Steady band."]] },
  { id: "Q002", title: "Will combined Big 4 hyperscaler capex in 2027 exceed 2026?", category: "economy",
    criteria: "Sum of 2027 capital expenditures of Microsoft, Alphabet, Amazon and Meta per 10-K filings exceeds the 2026 sum.", source: "Company 10-K filings", date: "2027-12-31",
    p: { steady: 0.93, acceleration: 0.97, turbulence: 0.55 }, indicators: ["hyperscaler-capex"], legacyId: "P02" },
  { id: "Q003", title: "Will the Nasdaq-100 fall 20% or more from a peak at some point in 2027?", category: "economy",
    criteria: "Any 2027 close at least 20% below the highest prior close in the trailing 12 months.", source: "Nasdaq closing prices", date: "2027-12-31",
    p: { steady: 0.14, acceleration: 0.22, turbulence: 0.68 }, indicators: ["nasdaq-100"], legacyId: "P03",
    markets: [{ platform: "polymarket", ref: "nasdaq-bear-2027", comparability: "loose" }] },
  { id: "Q004", title: "Will OpenAI or Anthropic publicly file for an IPO in 2027?", category: "economy",
    criteria: "An S-1 (or equivalent) is publicly filed, or an IPO is completed.", source: "SEC EDGAR", date: "2027-12-31",
    p: { steady: 0.36, acceleration: 0.45, turbulence: 0.18 }, legacyId: "P04",
    markets: [{ platform: "polymarket", ref: "openai-anthropic-ipo-2027", comparability: "exact" }, { platform: "kalshi", ref: "KXAIIPO-27", comparability: "close" }],
    adj: [["2027-02-14", 0.3, "Reports of bank mandates for a 2027 listing."]] },
  { id: "Q005", title: "Will a US federal law preempting state AI laws be enacted in 2027?", category: "policy",
    criteria: "A bill that expressly preempts state AI regulation is signed into law.", source: "congress.gov", date: "2027-12-31",
    p: { steady: 0.12, acceleration: 0.26, turbulence: 0.11 }, legacyId: "P06",
    markets: [{ platform: "kalshi", ref: "KXAIPREEMPT-27", comparability: "close" }] },
  { id: "Q006", title: "Will a Pew or Gallup survey show a majority of US adults use AI chatbots at least weekly?", category: "adoption",
    criteria: "A Pew or Gallup survey fielded in 2027 reports more than 50% of US adults using AI chatbots weekly or more.", source: "Pew Research Center, Gallup", date: "2027-12-31",
    p: { steady: 0.55, acceleration: 0.7, turbulence: 0.45 }, indicators: ["btos-ai-use"], legacyId: "P15" },
  { id: "Q007", title: "Will US Information-sector employment be lower in Dec 2027 than in Dec 2026?", category: "labor",
    criteria: "BLS CES Information employment (seasonally adjusted), Dec 2027 vs Dec 2026, first print.", source: "BLS CES", date: "2028-01-07",
    p: { steady: 0.7, acceleration: 0.86, turbulence: 0.76 }, indicators: ["info-employment-yoy"], legacyId: "P18" },
  { id: "Q008", title: "Will the US unemployment rate reach 5.0% or higher in any month of 2027?", category: "labor",
    criteria: "Headline U-3 rate of at least 5.0% for any reference month in 2027, first print.", source: "BLS Employment Situation", date: "2028-01-07",
    p: { steady: 0.14, acceleration: 0.24, turbulence: 0.42 }, indicators: ["unemployment-rate"], legacyId: "P20",
    markets: [{ platform: "kalshi", ref: "KXU3-27-5", comparability: "close" }] },
  { id: "Q009", title: "Will the January 2027 jobs report show unemployment at 4.7% or higher?", category: "labor",
    criteria: "Headline U-3 for January 2027 of at least 4.7% in the first print.", source: "BLS Employment Situation", date: "2027-02-06",
    p: { steady: 0.25, acceleration: 0.3, turbulence: 0.45 }, indicators: ["unemployment-rate"], status: "resolved_no", resolvedOn: "2027-02-05",
    resolutionNote: "January U-3 printed at 4.6%." },
  { id: "Q010", title: "Will a lab other than the current leader top the LMArena text leaderboard by 2027-03-31?", category: "capabilities",
    criteria: "A model from a different lab holds the #1 LMArena text rank for at least 7 consecutive days before the date.", source: "LMArena", date: "2027-03-31",
    p: { steady: 0.5, acceleration: 0.72, turbulence: 0.45 }, indicators: ["metr-horizon-50"], status: "resolved_yes", resolvedOn: "2027-03-12",
    resolutionNote: "A new release took #1 on 2027-03-02 and held it through 2027-03-12." },
  { id: "Q011", title: "Will electricity CPI year-over-year for February 2027 be 6% or higher?", category: "compute-energy",
    criteria: "CPI electricity index, 12-month change for February 2027, first print.", source: "BLS CPI", date: "2027-03-15",
    p: { steady: 0.42, acceleration: 0.56, turbulence: 0.38 }, indicators: ["electricity-cpi-yoy"], status: "resolved_no", resolvedOn: "2027-03-11",
    resolutionNote: "February electricity CPI rose 5.7% YoY." },
  { id: "Q012", title: "Will the EU formally delay the AI Act's high-risk obligations by 2027-06-30?", category: "policy",
    criteria: "Adoption of a legal act postponing the application date of high-risk system obligations.", source: "EUR-Lex", date: "2027-06-30",
    p: { steady: 0.62, acceleration: 0.5, turbulence: 0.72 }, markets: [{ platform: "metaculus", ref: "31234", comparability: "close" }] },
  { id: "Q013", title: "Will Indeed software-development postings be below 60 in June 2027?", category: "labor",
    criteria: "Monthly average of the Indeed software-development postings index for June 2027 is below 60.", source: "Indeed Hiring Lab", date: "2027-07-15",
    p: { steady: 0.42, acceleration: 0.72, turbulence: 0.66 }, indicators: ["indeed-software-postings"] },
  { id: "Q014", title: "Will recent-graduate unemployment in the latest 2027 NY Fed release exceed the comparable 2026 figure?", category: "labor",
    criteria: "NY Fed recent-grad unemployment rate, latest 2027 release vs the same quarter of 2026.", source: "NY Fed", date: "2027-12-31",
    p: { steady: 0.46, acceleration: 0.66, turbulence: 0.62 }, indicators: ["recent-grad-unemployment"], legacyId: "P11", createdOn: "2027-01-17" },
];

const mixed = (probs: Record<SidT, number>, p: Record<SidT, number>) => SIDS.reduce((a, s) => a + probs[s] * p[s], 0);
const adjAt = (q: QSpec, d: string) => (q.adj ?? []).filter(([ad]) => ad <= d).reduce((a, [, v]) => a + v, 0);

const questions = qspecs.map(q => check(Question, {
  id: q.id, title: q.title, category: q.category, resolution: { criteria: q.criteria, source: q.source, date: q.date },
  pGivenScenario: q.p, adjustment: adjAt(q, ANCHOR), indicators: q.indicators ?? [],
  markets: (q.markets ?? []).map(m => ({ ...m, url: `https://${m.platform}.example.com/${m.ref}` })),
  status: q.status ?? "open", resolvedOn: q.resolvedOn, resolutionNote: q.resolutionNote,
  createdOn: q.createdOn ?? "2027-01-03", lockedOn: "2027-01-07", legacyId: q.legacyId,
}, `question ${q.id}`));
write("model/questions.yaml", YAML.stringify({ questions }));

// ───────────────── evidence ─────────────────
type EvSpec = [date: string, source: string, title: string, summary: string, cats: string[], impacts: [string, 1 | -1, 1 | 2 | 3, string][], obs?: [string, string, number]];
const evSpecs: EvSpec[] = [
  ["2027-01-06", "BLS", "Employment Situation: December 2026", "Payrolls +95k; unemployment 4.6%. Information sector lost 6k jobs.", ["labor"],
    [["indicator:unemployment-rate", 1, 1, "Rate ticked up 0.1pp."], ["question:Q008", 1, 1, "Higher starting point for the 5% threshold."]]],
  ["2027-01-12", "Anthropic", "Anthropic Economic Index: January report", "Share of API traffic classified as automation (vs augmentation) rose to 48%.", ["adoption", "labor"],
    [["scenario:steady", 1, 1, "Gradual shift toward automation, as Steady expects."]]],
  ["2027-01-21", "Reuters", "Microsoft raises FY27 capex guidance", "Microsoft guided calendar-2027 capex up roughly 15% on AI demand.", ["economy", "compute-energy"],
    [["question:Q002", 1, 2, "Largest spender raising guidance."], ["scenario:turbulence", -1, 1, "No sign of capex retrenchment."]]],
  ["2027-01-28", "METR", "METR evaluates new frontier model at 19.5-hour horizon", "Measured 50% time horizon of 19.5 hours, above the Steady band mid.", ["capabilities"],
    [["question:Q001", 1, 2, "Faster-than-trend horizon growth."], ["scenario:acceleration", 1, 2, "Above trend."]], ["metr-horizon-50", "2027-01-28", 19.5]],
  ["2027-02-03", "The Information", "Alphabet and Meta lift 2027 capex plans", "Combined guidance implies 2027 Big 4 capex above $560B.", ["economy"],
    [["question:Q002", 1, 2, "Guidance well above 2026 levels."], ["indicator:hyperscaler-capex", 1, 2, "Run-rate rising."]]],
  ["2027-02-05", "BLS", "Employment Situation: January 2027", "Unemployment 4.6%, unchanged. Benchmark revisions trimmed 2026 payroll growth.", ["labor"],
    [["question:Q009", -1, 3, "Resolves No: 4.6% < 4.7%."], ["question:Q008", -1, 1, "No acceleration in unemployment."]]],
  ["2027-02-11", "Bloomberg", "Banks pitch for frontier-lab IPO mandates", "Several banks report preparatory work on a possible 2027 listing by a frontier lab.", ["economy"],
    [["question:Q004", 1, 2, "Concrete preparatory steps."]]],
  ["2027-02-18", "Indeed Hiring Lab", "Software postings hit new cycle low", "Software-development postings index fell to 62, the lowest since 2020.", ["labor"],
    [["indicator:indeed-software-postings", -1, 1, "New low."], ["question:Q013", 1, 1, "Closer to the 60 threshold."]]],
  ["2027-02-24", "Politico", "Senate committee advances federal AI framework", "A committee advanced a framework bill with partial preemption language; floor timing unclear.", ["policy"],
    [["question:Q005", 1, 1, "Movement, but long path to enactment."]]],
  ["2027-03-02", "LMArena", "New model takes #1 on LMArena text leaderboard", "A release from a challenger lab took the top text rank by a 25-point margin.", ["capabilities"],
    [["question:Q010", 1, 3, "Condition met if held for 7 days."], ["scenario:acceleration", 1, 1, "Tight release cadence."]]],
  ["2027-03-05", "Challenger, Gray & Christmas", "February job cuts: AI cited in 18% of announced cuts", "AI was cited as a reason for 14,200 announced cuts, a record share.", ["labor", "society"],
    [["scenario:turbulence", 1, 1, "AI-blamed layoffs feed backlash narrative."]]],
  ["2027-03-11", "BLS", "CPI: February 2027", "Electricity CPI rose 5.7% year over year, below the 6% threshold.", ["compute-energy", "economy"],
    [["question:Q011", -1, 3, "Resolves No."], ["indicator:electricity-cpi-yoy", -1, 1, "Cooler than recent trend."]]],
  ["2027-03-12", "METR", "METR: second model above 24-hour horizon", "A second frontier model measured at 29 hours, extending the above-trend run.", ["capabilities"],
    [["question:Q001", 1, 2, "Now within 1.5 doublings of 40h with 9 months left."], ["scenario:acceleration", 1, 2, "Second above-trend result."]], ["metr-horizon-50", "2027-03-12", 29]],
  ["2027-03-17", "European Commission", "Commission proposes 12-month delay of high-risk obligations", "Digital omnibus proposal would push high-risk obligations to late 2028.", ["policy"],
    [["question:Q012", 1, 2, "Formal proposal on the table; Parliament and Council must adopt."]]],
  ["2027-03-20", "Financial Times", "Data-center credit spreads widen modestly", "Spreads on data-center ABS widened 40bp in March amid supply concerns.", ["economy", "compute-energy"],
    [["scenario:turbulence", 1, 1, "Early financing stress signal."], ["question:Q003", 1, 1, "Risk-off tone in AI complex."]]],
  ["2027-03-24", "Pew Research Center", "Pew: 46% of US adults use AI chatbots weekly", "Up from 38% a year earlier; majority among adults under 50.", ["adoption", "society"],
    [["question:Q006", 1, 1, "Rising but still short of majority."]]],
  ["2027-03-27", "Census Bureau", "BTOS: AI use reaches 11.2% of firms", "Biweekly business survey shows AI use at a new high.", ["adoption"],
    [["indicator:btos-ai-use", 1, 1, "Steady climb."]]],
  ["2027-03-30", "SemiAnalysis", "Gigawatt campus energizes ahead of schedule", "First gigawatt-scale training campus reported fully energized.", ["compute-energy"],
    [["scenario:acceleration", 1, 1, "Compute arriving faster."], ["scenario:steady", 1, 1, "Consistent with capex trend."]]],
  ["2027-03-31", "NY Fed", "Recent-graduate unemployment rises to 6.0%", "Q4 2026 recent-grad unemployment rose to 6.0%, highest since 2021.", ["labor"],
    [["question:Q014", 1, 2, "Above the comparable 2026 figure so far."], ["indicator:recent-grad-unemployment", 1, 1, "Rising."]]],
  ["2027-04-01", "Reuters", "Lab revenue run-rates top expectations", "Two frontier labs disclosed revenue run-rates above analyst estimates.", ["economy"],
    [["scenario:turbulence", -1, 2, "Revenue keeping pace with capex."], ["question:Q004", 1, 1, "Stronger IPO case."]]],
];
const evidence = evSpecs.map(([date, source, title, summary, cats, impacts, obs], i) => {
  const url = `https://news.example.com/${date}/${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60)}`;
  return check(Evidence, {
    id: evId(url), date, addedAt: at(date, `${10 + (i % 8)}:15`), url, title, source, summary, categories: cats,
    impacts: impacts.map(([target, direction, strength, rationale]) => ({ target, direction, strength, rationale })),
    observation: obs ? { indicatorId: obs[0], date: obs[1], value: obs[2] } : undefined,
    runId: `daily-${date}`,
  }, `evidence ${i}`);
});
const byMonth = new Map<string, typeof evidence>();
for (const e of evidence) { const k = e.date.slice(0, 7); byMonth.set(k, [...(byMonth.get(k) ?? []), e]); }
for (const [k, rows] of byMonth) write(`data/evidence/${k}.jsonl`, rows.map(r => JSON.stringify(r)).join("\n") + "\n");
const evFor = (qid: string, from: string, to: string) =>
  evidence.filter(e => e.date > from && e.date <= to && e.impacts.some(im => im.target === `question:${qid}`)).map(e => e.id);

// ───────────────── forecast history ─────────────────
const fhist: z.infer<typeof ForecastPoint>[] = [];
for (const q of qspecs) {
  let prevAdj = 0, prevDate = "2026-12-31", first = true;
  for (const snap of history) {
    if (snap.date < (q.createdOn ?? "2027-01-03")) continue;
    if (q.resolvedOn && snap.date > q.resolvedOn) break;
    const adj = adjAt(q, snap.date);
    const p = r3(applyAdjustment(mixed(snap.probs, q.p), adj));
    const kind = first ? "initial" : adj !== prevAdj ? "adjustment" : "weekly";
    const reason = first ? "Initial forecast from lock-date scenario priors." : adj !== prevAdj
      ? (q.adj ?? []).find(([ad]) => ad > prevDate && ad <= snap.date)?.[2] ?? "Adjustment." : "Weekly scenario update.";
    fhist.push(check(ForecastPoint, { date: snap.date, questionId: q.id, p, kind, scenarioProbs: snap.probs, adjustment: adj, reason, evidence: evFor(q.id, prevDate, snap.date) }, `fp ${q.id}`));
    prevAdj = adj; prevDate = snap.date; first = false;
  }
  if (q.status && q.status !== "open" && q.resolvedOn) {
    const last = history.filter(h => h.date <= q.resolvedOn!).at(-1)!;
    fhist.push(check(ForecastPoint, { date: q.resolvedOn, questionId: q.id, p: q.status === "resolved_yes" ? 1 : 0, kind: "resolution",
      scenarioProbs: last.probs, adjustment: adjAt(q, q.resolvedOn), reason: q.resolutionNote ?? "Resolved.", evidence: evFor(q.id, "2027-01-01", q.resolvedOn) }, `fp res ${q.id}`));
  }
}
fhist.sort((a, b) => a.date.localeCompare(b.date) || a.questionId.localeCompare(b.questionId));
write("data/forecasts/history.json", json(fhist));
const latestDate = history.at(-1)!.date;
const latest = { date: latestDate, forecasts: qspecs.map(q => ({ id: q.id, p: fhist.filter(f => f.questionId === q.id).at(-1)!.p })) };
write("data/forecasts/latest.json", json(latest));

// ───────────────── markets ─────────────────
const marketBase: Record<string, number> = { "Q001:manifold": 0.48, "Q003:polymarket": 0.24, "Q004:polymarket": 0.33, "Q004:kalshi": 0.3, "Q005:kalshi": 0.1, "Q008:kalshi": 0.2, "Q012:metaculus": 0.5 };
const mhist: z.infer<typeof MarketQuote>[] = [];
for (const q of questions) for (const m of q.markets) {
  let p = marketBase[`${q.id}:${m.platform}`] ?? 0.5;
  for (const w of weeks.slice(1)) {
    p = Math.min(0.97, Math.max(0.03, p + gauss() * 0.02 + (q.id === "Q001" ? 0.008 : q.id === "Q004" ? 0.006 : 0)));
    mhist.push(check(MarketQuote, { questionId: q.id, platform: m.platform, ref: m.ref, url: m.url, p: r3(p), fetchedAt: at(w, "09:00"), volume: Math.round(5000 + rand() * 90000) }, "mq"));
  }
  mhist.push(check(MarketQuote, { questionId: q.id, platform: m.platform, ref: m.ref, url: m.url, p: r3(p), fetchedAt: at(ANCHOR, "09:00"), volume: Math.round(20000 + rand() * 90000) }, "mq"));
}
write("data/markets/history.jsonl", mhist.map(r => JSON.stringify(r)).join("\n") + "\n");
write("data/markets/latest.json", json({ fetchedAt: at(ANCHOR, "09:00"), quotes: mhist.filter(m => m.fetchedAt.startsWith(ANCHOR)) }));

// ───────────────── nowcast ─────────────────
const official = history.at(-1)!.probs;
const provisional = { steady: r3(official.steady - 0.012), acceleration: r3(official.acceleration + 0.017), turbulence: 0 };
provisional.turbulence = r3(1 - provisional.steady - provisional.acceleration);
const nowcast = check(Nowcast, {
  date: ANCHOR, generatedAt: at(ANCHOR, "07:30"), official, provisional,
  questions: qspecs.filter(q => !q.status || q.status === "open").map(q => ({
    id: q.id, official: latest.forecasts.find(f => f.id === q.id)!.p, provisional: r3(applyAdjustment(mixed(provisional, q.p), adjAt(q, ANCHOR))),
  })),
  indicatorStatus: indicators.map(ind => {
    const pts = seriesById.get(ind.id)!.points;
    const lastObs = pts.at(-1);
    const c = lastObs ? closestScenario(ind, lastObs.date, lastObs.value) : null;
    return { indicatorId: ind.id, latest: lastObs, closestScenario: c?.scenario, zScores: c ? Object.fromEntries(SIDS.map(s => [s, r2(c.z[s])])) : {} };
  }),
}, "nowcast");
write("data/scenarios/nowcast.json", json(nowcast));
void bandAt;

// ───────────────── briefs & review ─────────────────
const fm = (meta: unknown, body: string) => `---\n${YAML.stringify(meta).trim()}\n---\n\n${body.trim()}\n`;
const brief1 = check(DailyBriefMeta, { date: "2027-03-31", headline: "Recent-grad unemployment hits 6.0%; Q014 drifts up", evidence: evidence.filter(e => e.date === "2027-03-31").map(e => e.id), scenarioNowcast: official }, "brief1");
write("data/briefs/daily/2027-03-31.md", fm(brief1, `
## What happened
- **NY Fed** recent-graduate unemployment rose to **6.0%** for Q4 2026, the highest since 2021. That sits at the top of the Steady band and inside Acceleration's.
- No other scheduled releases. Market prices were little changed.

## Model impact
- Provisional: Acceleration **+0.4pp**, Turbulence **+0.2pp**. Q014 (recent-grad unemployment higher in 2027) up about 1pp in the nowcast.

## Watching
- Employment Situation for March on Friday (2027-04-02).
`));
const brief2 = check(DailyBriefMeta, { date: "2027-04-01", headline: "Lab revenue surprises to the upside; Turbulence nowcast slips", evidence: evidence.filter(e => e.date >= "2027-03-30").map(e => e.id), scenarioNowcast: provisional }, "brief2");
write("data/briefs/daily/2027-04-01.md", fm(brief2, `
## What happened
- Two frontier labs disclosed revenue run-rates **above analyst estimates**, the clearest sign yet that revenue is keeping pace with capex. See [the evidence log](/evidence/).
- A gigawatt-scale training campus was reported fully energized ahead of schedule.

## Model impact
- Provisional scenario mix: Steady **${Math.round(provisional.steady * 100)}%**, Acceleration **${Math.round(provisional.acceleration * 100)}%**, Turbulence **${Math.round(provisional.turbulence * 100)}%**.
- Q004 (frontier-lab IPO filing) gets a small evidence tag; no adjustment until Sunday's review.

## Watching
- March jobs report tomorrow. A print at 4.8% or above would be the first reading outside the Steady band.
`));
const prevSnap = history.at(-2)!, lastSnap = history.at(-1)!;
const qChanges = qspecs.filter(q => !q.status).map(q => {
  const pts = fhist.filter(f => f.questionId === q.id);
  const from = pts.find(f => f.date === prevSnap.date)?.p, to = pts.find(f => f.date === lastSnap.date)?.p;
  return from != null && to != null ? { id: q.id, from, to, reason: to > from ? "Scenario shift toward Acceleration." : "Scenario shift away from Turbulence." } : null;
}).filter((x): x is NonNullable<typeof x> => !!x && Math.abs(x.to - x.from) >= 0.002).sort((a, b) => Math.abs(b.to - b.from) - Math.abs(a.to - a.from)).slice(0, 5);
const review = check(WeeklyReviewMeta, { week: "2027-W12", date: lastSnap.date, headline: "Q1 closes with Acceleration at its high for the year",
  scenariosBefore: prevSnap.probs, scenariosAfter: lastSnap.probs, questionChanges: qChanges,
  modelChanges: ["Added Q014 calibration note: NY Fed releases lag by one quarter.", "Raised METR indicator weight review to next month."] }, "review");
write("data/reviews/weekly/2027-W12.md", fm(review, `
## Summary
A quiet week for scheduled data. The official update moved **Acceleration up ${((lastSnap.probs.acceleration - prevSnap.probs.acceleration) * 100).toFixed(1)}pp**, driven by the METR indicator's second consecutive above-trend reading still working through the tempered likelihood.

## Evidence reviewed
- 6 evidence items, 2 with indicator observations.
- Credit spreads on data-center ABS widened modestly; tagged to Turbulence but too small to move the indicator set.

## Adjustments
No new judgmental adjustments. The Q001 adjustment of +0.15 log-odds from 2027-03-14 stays.

## Resolutions
- **Q010** resolved **Yes** on 2027-03-12.
- **Q011** resolved **No** on 2027-03-11.

## Learnings
- Short-horizon questions are already giving useful calibration feedback: we were at 72% on Q010 and 37% on Q011.
`));

// ───────────────── track record ─────────────────
const resolved = qspecs.filter(q => q.status && q.status !== "open");
const perQuestion = resolved.map(q => {
  const pts = fhist.filter(f => f.questionId === q.id && f.kind !== "resolution");
  const outcome = q.status === "resolved_yes" ? 1 : 0;
  const finalP = pts.at(-1)!.p;
  const timeAvgBrier = r3(pts.reduce((a, f) => a + (f.p - outcome) ** 2, 0) / pts.length);
  return { id: q.id, outcome: outcome as 0 | 1, finalP, timeAvgBrier, marketP: q.id === "Q010" ? 0.64 : undefined };
});
const brierModel = r3(perQuestion.reduce((a, r) => a + r.timeAvgBrier, 0) / perQuestion.length);
const brierBase = r3(resolved.reduce((a, q) => { const o = q.status === "resolved_yes" ? 1 : 0; const p0 = fhist.find(f => f.questionId === q.id)!.p; return a + (p0 - o) ** 2; }, 0) / resolved.length);
const calibration = Array.from({ length: 10 }, (_, b) => {
  const inBin = perQuestion.filter(r => Math.min(9, Math.floor(r.finalP * 10)) === b);
  return { bin: `${b * 10}–${b * 10 + 10}%`, predicted: inBin.length ? r3(inBin.reduce((a, r) => a + r.finalP, 0) / inBin.length) : r3(b / 10 + 0.05),
    observed: inBin.length ? r3(inBin.reduce((a, r) => a + r.outcome, 0) / inBin.length) : null, n: inBin.length };
});
write("data/track-record.json", json(check(TrackRecord, { generatedAt: at(lastSnap.date, "20:00"), resolvedCount: resolved.length,
  brier: { model: brierModel, noChangeBaseline: brierBase, markets: 0.13 }, calibration, perQuestion }, "track record")));

// ───────────────── calendar ─────────────────
const releases = [
  ["2027-03-26", "Census BTOS (biweekly)", "Census", "https://www.census.gov/hfp/btos/data", ["btos-ai-use"], ["Q006"]],
  ["2027-04-02", "Employment Situation (Mar 2027)", "BLS", "https://www.bls.gov/news.release/empsit.toc.htm", ["unemployment-rate", "info-employment-yoy"], ["Q007", "Q008"]],
  ["2027-04-09", "Census BTOS (biweekly)", "Census", "https://www.census.gov/hfp/btos/data", ["btos-ai-use"], ["Q006"]],
  ["2027-04-13", "Consumer Price Index (Mar 2027)", "BLS", "https://www.bls.gov/cpi/", ["electricity-cpi-yoy"], []],
  ["2027-04-15", "Indeed Hiring Lab postings update", "Indeed", "https://github.com/hiring-lab/job_postings_tracker", ["indeed-software-postings"], ["Q013"]],
  ["2027-04-28", "Alphabet, Microsoft and Meta Q1 earnings", "Company filings", "https://www.sec.gov/edgar/search/", ["hyperscaler-capex"], ["Q002"]],
  ["2027-05-07", "Employment Situation (Apr 2027)", "BLS", "https://www.bls.gov/news.release/empsit.toc.htm", ["unemployment-rate", "info-employment-yoy"], ["Q007", "Q008"]],
].map(([date, name, source, url, inds, qs]) => check(Release, { date, name, source, url, indicators: inds, questions: qs }, `release ${name}`));
write("model/calendar.yaml", YAML.stringify({ releases }));

// ───────────────── round-trip through the core loaders ─────────────────
process.env.FT_ROOT = OUT;
const core = await import("../../core/src/index.ts");
const counts = {
  scenarios: core.loadScenarios().length, indicators: core.loadIndicators().length, questions: core.loadQuestions().length,
  series: core.loadIndicators().map(i => core.loadSeries(i.id).points.length).reduce((a, b) => a + b, 0),
  snapshots: core.loadScenarioHistory().length, forecastPoints: core.loadForecastHistory().length,
  quotes: core.loadMarkets().quotes.length, evidence: core.loadEvidence().length, nowcast: core.loadNowcast() ? 1 : 0,
  releases: core.loadCalendar().length,
};
for (const f of fs.readdirSync(path.join(OUT, "data/briefs/daily"))) core.parseWith(DailyBriefMeta, core.readFrontmatter(path.join(OUT, "data/briefs/daily", f)).meta, f);
for (const f of fs.readdirSync(path.join(OUT, "data/reviews/weekly"))) core.parseWith(WeeklyReviewMeta, core.readFrontmatter(path.join(OUT, "data/reviews/weekly", f)).meta, f);
console.log(`fixtures written to ${path.relative(process.cwd(), OUT)}`, counts);
