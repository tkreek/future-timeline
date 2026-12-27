/**
 * npm run validate [-- --today=YYYY-MM-DD] [--lock-date=YYYY-MM-DD] [--no-git] [--quiet]
 *
 * Validates every model/*.yaml and data/* file against the zod contract (core/src/schema.ts), runs
 * cross-reference checks, and enforces the forecast lock against git history.
 * Exit code 1 if there are errors. Warnings never fail the run.
 *
 * Honors FT_ROOT (via core/src/paths.ts). FT_TODAY / FT_LOCK_DATE override today / the global lock date.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { z } from "zod";
import { ROOT } from "../paths.ts";
import {
  Scenario, Indicator, Question, IndicatorSeries, ScenarioSnapshot, Nowcast, ForecastPoint, MarketQuote, Evidence,
  Candidate, DailyBriefMeta, WeeklyReviewMeta, RunLog, TrackRecord, Release, IsoDate, Prob, Category, SCENARIO_IDS,
} from "../schema.ts";
import { parseArgs, todayIso, addDays, sumProbs, deepEqual, gitFor, evidenceId } from "./lib.ts";
import type { Git } from "./lib.ts";

/** Global forecast lock date (PLAN §9 M2). Indicators have no lockedOn field, so this date governs them. */
export const DEFAULT_LOCK_DATE = "2027-01-07";
/** Max change in question.adjustment (log-odds) within a 7-day window (PLAN §2.2). */
export const WEEKLY_ADJUSTMENT_CAP = 0.5;
export const MODEL_REVISION = "MODEL REVISION";

export type ValidateOptions = { root?: string; today?: string; lockDate?: string; git?: boolean };
export type ValidateReport = { errors: string[]; warnings: string[]; checked: string[] };

// Local mirrors of files whose schemas live outside core (keep in sync; candidates for core/src/schema.ts).
const LatestForecasts = z.object({ date: IsoDate, forecasts: z.array(z.object({ id: z.string(), p: Prob })) });
const ConsumedFile = z.object({
  consumed: z.array(z.object({ indicatorId: z.string(), date: IsoDate, value: z.number(), consumedOn: IsoDate, used: z.boolean() })),
});
const MarketsLatest = z.object({ fetchedAt: z.string(), quotes: z.array(MarketQuote) });
const Sources = z.object({
  feeds: z.array(z.object({ id: z.string(), name: z.string(), url: z.string().url(), category: Category, cadence: z.string() })).default([]),
  searches: z.array(z.object({ id: z.string(), category: Category, query: z.string(), cadence: z.string() })).default([]),
  watch: z.array(z.object({
    id: z.string(), name: z.string(), url: z.string().url(), why: z.string(), cadence: z.string(), indicators: z.array(z.string()).default([]),
  })).default([]),
});

const PROB_TOL = 1e-6;

export function validateRepo(opts: ValidateOptions = {}): ValidateReport {
  const root = path.resolve(opts.root ?? ROOT);
  const today = opts.today ?? todayIso();
  const lockDate = opts.lockDate ?? process.env.FT_LOCK_DATE ?? DEFAULT_LOCK_DATE;
  const errors: string[] = [];
  const warnings: string[] = [];
  const checked: string[] = [];
  const err = (where: string, msg: string) => errors.push(`${where}: ${msg}`);
  const warn = (where: string, msg: string) => warnings.push(`${where}: ${msg}`);
  const abs = (rel: string) => path.join(root, rel);
  const exists = (rel: string) => fs.existsSync(abs(rel));

  /** Run a zod schema, push one error per issue; returns parsed data or undefined. */
  function check<S extends z.ZodTypeAny>(schema: S, value: unknown, where: string): z.infer<S> | undefined {
    const r = schema.safeParse(value);
    if (r.success) return r.data;
    for (const i of r.error.issues.slice(0, 20)) err(where, `${i.path.length ? i.path.join(".") + ": " : ""}${i.message}`);
    if (r.error.issues.length > 20) err(where, `…and ${r.error.issues.length - 20} more schema issues`);
    return undefined;
  }
  function readYamlFile(rel: string): unknown {
    try { checked.push(rel); return YAML.parse(fs.readFileSync(abs(rel), "utf8")); }
    catch (e) { err(rel, `YAML parse error: ${(e as Error).message.split("\n")[0]}`); return undefined; }
  }
  function readJsonFile(rel: string): unknown {
    try { checked.push(rel); return JSON.parse(fs.readFileSync(abs(rel), "utf8")); }
    catch (e) { err(rel, `JSON parse error: ${(e as Error).message}`); return undefined; }
  }
  function readJsonlFile(rel: string): { line: number; value: unknown }[] {
    checked.push(rel);
    const out: { line: number; value: unknown }[] = [];
    fs.readFileSync(abs(rel), "utf8").split("\n").forEach((l, i) => {
      if (!l.trim()) return;
      try { out.push({ line: i + 1, value: JSON.parse(l) }); }
      catch (e) { err(`${rel}:${i + 1}`, `JSON parse error: ${(e as Error).message}`); }
    });
    return out;
  }
  function readFrontmatterFile(rel: string): unknown {
    checked.push(rel);
    const text = fs.readFileSync(abs(rel), "utf8").replace(/\r\n/g, "\n");
    const m = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
    if (!m) { err(rel, "missing YAML frontmatter (--- … ---)"); return undefined; }
    try { return YAML.parse(m[1]); } catch (e) { err(rel, `frontmatter YAML parse error: ${(e as Error).message.split("\n")[0]}`); return undefined; }
  }
  const listDir = (rel: string, ext: string) => exists(rel) ? fs.readdirSync(abs(rel)).filter(f => f.endsWith(ext)).sort() : [];
  function checkDistribution(p: Record<string, number> | undefined, where: string) {
    if (!p) return;
    const s = sumProbs(p);
    if (Math.abs(s - 1) > PROB_TOL) err(where, `scenario probabilities sum to ${s.toFixed(8)}, expected 1 (±1e-6)`);
  }
  function dupes(ids: string[]): string[] {
    const seen = new Set<string>(), d = new Set<string>();
    for (const id of ids) { if (seen.has(id)) d.add(id); seen.add(id); }
    return [...d];
  }

  // ───────────── model/scenarios.yaml ─────────────
  let scenarios: Scenario[] = [];
  if (!exists("model/scenarios.yaml")) err("model/scenarios.yaml", "missing (required)");
  else {
    const doc = check(z.object({ scenarios: z.array(Scenario) }), readYamlFile("model/scenarios.yaml"), "model/scenarios.yaml");
    if (doc) {
      scenarios = doc.scenarios;
      const ids = scenarios.map(s => s.id);
      for (const d of dupes(ids)) err("model/scenarios.yaml", `duplicate scenario id "${d}"`);
      for (const s of SCENARIO_IDS) if (!ids.includes(s)) err("model/scenarios.yaml", `missing scenario "${s}"`);
      const s = scenarios.reduce((a, x) => a + x.prior, 0);
      if (Math.abs(s - 1) > PROB_TOL) err("model/scenarios.yaml", `priors sum to ${s.toFixed(8)}, expected 1 (±1e-6)`);
    }
  }

  // ───────────── model/indicators.yaml ─────────────
  let indicators: Indicator[] = [];
  let indicatorsLoaded = false;
  if (!exists("model/indicators.yaml")) warn("model/indicators.yaml", "not found; indicator cross-checks use an empty set");
  else {
    const doc = check(z.object({ indicators: z.array(Indicator) }), readYamlFile("model/indicators.yaml"), "model/indicators.yaml");
    if (doc) { indicators = doc.indicators; indicatorsLoaded = true; }
  }
  const indicatorIds = new Set(indicators.map(i => i.id));

  // ───────────── model/questions.yaml ─────────────
  let questions: Question[] = [];
  let questionsLoaded = false;
  if (!exists("model/questions.yaml")) warn("model/questions.yaml", "not found; question cross-checks use an empty set");
  else {
    const doc = check(z.object({ questions: z.array(Question) }), readYamlFile("model/questions.yaml"), "model/questions.yaml");
    if (doc) { questions = doc.questions; questionsLoaded = true; }
  }
  const questionIds = new Set(questions.map(q => q.id));
  // Reference checks against a model file that is missing are skipped (counted, one warning at the end);
  // against a file that failed to parse they degrade to warnings (the parse errors are the real problem).
  const skippedRefs = { questions: 0, indicators: 0 };
  const refErr = (kind: "questions" | "indicators", loaded: boolean) => (where: string, msg: string) => {
    if (loaded) err(where, msg);
    else if (!exists(`model/${kind}.yaml`)) skippedRefs[kind]++;
    else warn(where, msg);
  };
  const qRef = refErr("questions", questionsLoaded);
  const iRef = refErr("indicators", indicatorsLoaded);

  // Indicator checks
  for (const d of dupes(indicators.map(i => i.id))) err("model/indicators.yaml", `duplicate indicator id "${d}"`);
  for (const ind of indicators) {
    const where = `model/indicators.yaml#${ind.id}`;
    const dateLists = SCENARIO_IDS.map(s => ind.expectations[s].map(b => b.date));
    SCENARIO_IDS.forEach((s, k) => {
      const ds = dateLists[k];
      for (let i = 1; i < ds.length; i++) if (ds[i] <= ds[i - 1]) { err(where, `expectations.${s} checkpoints not strictly sorted by date (${ds[i - 1]} then ${ds[i]})`); break; }
    });
    if (!dateLists.every(ds => ds.join(",") === dateLists[0].join(","))) {
      err(where, `expectations checkpoint dates differ across scenarios (${SCENARIO_IDS.map((s, k) => `${s}: ${dateLists[k].join(",")}`).join(" | ")})`);
    }
    if (ind.scale === "log") {
      for (const s of SCENARIO_IDS) if (ind.expectations[s].some(b => b.low <= 0)) { err(where, `scale: log requires positive bands (expectations.${s} has low <= 0)`); break; }
    }
    if (ind.baseline.date > dateLists[0][0]) warn(where, `baseline.date ${ind.baseline.date} is after the first expectation checkpoint ${dateLists[0][0]}`);
    for (const q of ind.relatedQuestions) if (!questionIds.has(q)) qRef(where, `relatedQuestions references unknown question "${q}"`);
  }

  // Question checks
  for (const d of dupes(questions.map(q => q.id))) err("model/questions.yaml", `duplicate question id "${d}"`);
  for (const q of questions) {
    const where = `model/questions.yaml#${q.id}`;
    for (const i of q.indicators) if (!indicatorIds.has(i)) iRef(where, `indicators references unknown indicator "${i}"`);
    if (q.resolution.date < q.createdOn) err(where, `resolution.date ${q.resolution.date} is before createdOn ${q.createdOn}`);
    if (q.lockedOn && q.lockedOn < q.createdOn) err(where, `lockedOn ${q.lockedOn} is before createdOn ${q.createdOn}`);
    if (q.status !== "open" && !q.resolvedOn) err(where, `status ${q.status} requires resolvedOn`);
    if (q.status !== "open" && !q.resolutionNote) warn(where, `status ${q.status} should have a resolutionNote citing the source`);
    if (q.status === "open" && q.resolvedOn) err(where, `resolvedOn is set but status is open`);
    if (q.resolvedOn && q.resolvedOn > today) err(where, `resolvedOn ${q.resolvedOn} is in the future`);
    if (q.status === "open" && q.resolution.date < today) warn(where, `resolution date ${q.resolution.date} has passed but the question is still open`);
    if (!q.lockedOn && q.createdOn <= lockDate && today >= lockDate) warn(where, `created before the lock date (${lockDate}) but has no lockedOn`);
  }

  // ───────────── model/calendar.yaml ─────────────
  if (exists("model/calendar.yaml")) {
    const doc = check(z.object({ releases: z.array(Release) }), readYamlFile("model/calendar.yaml"), "model/calendar.yaml");
    for (const [k, r] of (doc?.releases ?? []).entries()) {
      const where = `model/calendar.yaml#${k + 1} (${r.date} ${r.name})`;
      for (const i of r.indicators) if (!indicatorIds.has(i)) iRef(where, `unknown indicator "${i}"`);
      for (const q of r.questions) if (!questionIds.has(q)) qRef(where, `unknown question "${q}"`);
    }
  }
  // Other model/*.yaml files: parse only.
  for (const f of listDir("model", ".yaml")) {
    if (["scenarios.yaml", "indicators.yaml", "questions.yaml", "calendar.yaml"].includes(f)) continue;
    if (readYamlFile(`model/${f}`) !== undefined) warn(`model/${f}`, "no schema in core; checked YAML syntax only");
  }

  // ───────────── data/evidence/*.jsonl ─────────────
  const evidenceIds = new Set<string>();
  const evidenceSeen = new Map<string, string>();
  for (const f of listDir("data/evidence", ".jsonl")) {
    const rel = `data/evidence/${f}`;
    const month = f.match(/^(\d{4}-\d{2})\.jsonl$/)?.[1];
    if (!month) warn(rel, "file name should be YYYY-MM.jsonl");
    for (const { line, value } of readJsonlFile(rel)) {
      const where = `${rel}:${line}`;
      const ev = check(Evidence, value, where);
      if (!ev) continue;
      if (evidenceSeen.has(ev.id)) err(where, `duplicate evidence id ${ev.id} (first at ${evidenceSeen.get(ev.id)})`);
      evidenceSeen.set(ev.id, where);
      evidenceIds.add(ev.id);
      if (ev.id !== evidenceId(ev.url)) warn(where, `id ${ev.id} does not match sha256(canonical url) = ${evidenceId(ev.url)}`);
      if (month && ev.date.slice(0, 7) !== month) warn(where, `date ${ev.date} is outside this file's month ${month}`);
      if (ev.date > today) warn(where, `publication date ${ev.date} is in the future`);
      for (const imp of ev.impacts) checkTarget(imp.target, where);
      if (ev.observation && !indicatorIds.has(ev.observation.indicatorId)) iRef(where, `observation.indicatorId "${ev.observation.indicatorId}" is not a known indicator`);
    }
  }
  function checkTarget(target: string, where: string) {
    const [kind, id] = target.split(":");
    if (kind === "question" && !questionIds.has(id)) qRef(where, `impact target ${target} does not exist`);
    if (kind === "indicator" && !indicatorIds.has(id)) iRef(where, `impact target ${target} does not exist`);
    // scenario targets are constrained by the Impact regex
  }

  // ───────────── data/indicators/*.json ─────────────
  for (const f of listDir("data/indicators", ".json")) {
    const rel = `data/indicators/${f}`;
    const s = check(IndicatorSeries, readJsonFile(rel), rel);
    if (!s) continue;
    const fileId = f.replace(/\.json$/, "");
    if (s.id !== fileId) err(rel, `id "${s.id}" does not match file name "${fileId}"`);
    if (!indicatorIds.has(s.id)) iRef(rel, `indicator "${s.id}" is not defined in model/indicators.yaml`);
    const seen = new Set<string>();
    for (let i = 0; i < s.points.length; i++) {
      const p = s.points[i];
      const key = `${p.date}|${p.method}`;
      if (seen.has(key)) err(rel, `duplicate ${p.method} observation for ${p.date}`);
      seen.add(key);
      if (i > 0 && p.date < s.points[i - 1].date) { warn(rel, `points not sorted by date (${s.points[i - 1].date} then ${p.date})`); }
      if (p.date > today) warn(rel, `observation dated in the future (${p.date})`);
    }
  }

  // ───────────── data/scenarios ─────────────
  if (exists("data/scenarios/history.json")) {
    const rel = "data/scenarios/history.json";
    const h = check(z.array(ScenarioSnapshot), readJsonFile(rel), rel);
    h?.forEach((snap, i) => {
      const where = `${rel}[${i}] (${snap.date} ${snap.kind})`;
      checkDistribution(snap.probs, where);
      if (i > 0 && snap.date < h[i - 1].date) err(where, `history not sorted by date (${h[i - 1].date} then ${snap.date})`);
      for (const d of snap.drivers) if (!indicatorIds.has(d.indicatorId)) iRef(where, `driver references unknown indicator "${d.indicatorId}"`);
    });
    if (h && h.length && h[0].kind !== "prior") warn(rel, `first snapshot should be kind "prior"`);
  }
  if (exists("data/scenarios/nowcast.json")) {
    const rel = "data/scenarios/nowcast.json";
    const n = check(Nowcast, readJsonFile(rel), rel);
    if (n) {
      checkDistribution(n.official, `${rel} official`);
      checkDistribution(n.provisional, `${rel} provisional`);
      for (const q of n.questions) if (!questionIds.has(q.id)) qRef(rel, `unknown question "${q.id}"`);
      for (const s of n.indicatorStatus) if (!indicatorIds.has(s.indicatorId)) iRef(rel, `unknown indicator "${s.indicatorId}"`);
    }
  }
  if (exists("data/scenarios/consumed.json")) {
    const rel = "data/scenarios/consumed.json";
    const c = check(ConsumedFile, readJsonFile(rel), rel);
    for (const e of c?.consumed ?? []) if (!indicatorIds.has(e.indicatorId)) iRef(rel, `unknown indicator "${e.indicatorId}"`);
  }

  // ───────────── data/forecasts ─────────────
  if (exists("data/forecasts/history.json")) {
    const rel = "data/forecasts/history.json";
    const h = check(z.array(ForecastPoint), readJsonFile(rel), rel);
    h?.forEach((fp, i) => {
      const where = `${rel}[${i}] (${fp.date} ${fp.questionId})`;
      if (!questionIds.has(fp.questionId)) qRef(where, `unknown question "${fp.questionId}"`);
      checkDistribution(fp.scenarioProbs, where);
      for (const e of fp.evidence) if (!evidenceIds.has(e)) err(where, `cites unknown evidence id "${e}"`);
    });
  }
  if (exists("data/forecasts/latest.json")) {
    const rel = "data/forecasts/latest.json";
    const l = check(LatestForecasts, readJsonFile(rel), rel);
    for (const f of l?.forecasts ?? []) if (!questionIds.has(f.id)) qRef(rel, `unknown question "${f.id}"`);
    for (const d of dupes((l?.forecasts ?? []).map(f => f.id))) err(rel, `duplicate forecast for ${d}`);
  }

  // ───────────── data/markets ─────────────
  if (exists("data/markets/latest.json")) {
    const rel = "data/markets/latest.json";
    const m = check(MarketsLatest, readJsonFile(rel), rel);
    for (const q of m?.quotes ?? []) if (!questionIds.has(q.questionId)) warn(rel, `quote for unknown question "${q.questionId}"`);
  }
  if (exists("data/markets/history.jsonl")) {
    const rel = "data/markets/history.jsonl";
    for (const { line, value } of readJsonlFile(rel)) check(MarketQuote, value, `${rel}:${line}`);
  }

  // ───────────── data/inbox ─────────────
  if (exists("data/inbox/candidates.json")) {
    const rel = "data/inbox/candidates.json";
    const raw = readJsonFile(rel);
    const arr = Array.isArray(raw) ? raw : (raw && typeof raw === "object" && Array.isArray((raw as { candidates?: unknown }).candidates)) ? (raw as { candidates: unknown[] }).candidates : undefined;
    if (raw !== undefined && !arr) err(rel, "expected Candidate[] (or { candidates: Candidate[] })");
    else if (arr) check(z.array(Candidate), arr, rel);
  }

  // ───────────── briefs & reviews ─────────────
  for (const f of listDir("data/briefs/daily", ".md")) {
    const rel = `data/briefs/daily/${f}`;
    const meta = check(DailyBriefMeta, readFrontmatterFile(rel), rel);
    if (!meta) continue;
    if (f !== `${meta.date}.md`) err(rel, `file name should be ${meta.date}.md (frontmatter date)`);
    for (const e of meta.evidence) if (!evidenceIds.has(e)) err(rel, `cites unknown evidence id "${e}"`);
    checkDistribution(meta.scenarioNowcast, `${rel} scenarioNowcast`);
  }
  for (const f of listDir("data/reviews/weekly", ".md")) {
    const rel = `data/reviews/weekly/${f}`;
    const meta = check(WeeklyReviewMeta, readFrontmatterFile(rel), rel);
    if (!meta) continue;
    if (f !== `${meta.week}.md`) err(rel, `file name should be ${meta.week}.md (frontmatter week)`);
    checkDistribution(meta.scenariosBefore, `${rel} scenariosBefore`);
    checkDistribution(meta.scenariosAfter, `${rel} scenariosAfter`);
    for (const c of meta.questionChanges) if (!questionIds.has(c.id)) qRef(rel, `questionChanges references unknown question "${c.id}"`);
  }

  // ───────────── runs, track record ─────────────
  if (exists("data/runs.jsonl")) {
    const rel = "data/runs.jsonl";
    for (const { line, value } of readJsonlFile(rel)) check(RunLog, value, `${rel}:${line}`);
  }
  if (exists("data/track-record.json")) {
    const rel = "data/track-record.json";
    const t = check(TrackRecord, readJsonFile(rel), rel);
    for (const q of t?.perQuestion ?? []) if (!questionIds.has(q.id)) qRef(rel, `perQuestion references unknown question "${q.id}"`);
  }

  // ───────────── agent/sources.yaml ─────────────
  if (exists("agent/sources.yaml")) {
    const rel = "agent/sources.yaml";
    const s = check(Sources, readYamlFile(rel), rel);
    if (s) {
      for (const [k, list] of [["feeds", s.feeds], ["searches", s.searches], ["watch", s.watch]] as const) {
        for (const d of dupes(list.map(x => x.id))) err(rel, `duplicate ${k} id "${d}"`);
      }
      if (indicatorsLoaded) for (const w of s.watch) for (const i of w.indicators) if (!indicatorIds.has(i)) warn(rel, `watch "${w.id}" lists unknown indicator "${i}"`);
    }
  }

  // ───────────── lock enforcement + adjustment cap (git) ─────────────
  if (opts.git !== false && (questions.length || indicators.length)) {
    const git = gitFor(root);
    if (!git.toplevel) warn("lock", "not a git repository (or git unavailable); lock enforcement skipped");
    else enforceLocks(git);
  }

  function lockedVersion(git: Git, date: string, file: string): { sha: string; doc: unknown } | null | "no-commit" | "no-file" {
    const sha = git.commitAtOrBefore(date);
    if (!sha) return "no-commit";
    const rel = path.relative(git.toplevel!, abs(file));
    const text = git.show(sha, rel);
    if (text === null) return "no-file";
    try { return { sha, doc: YAML.parse(text) }; } catch { return null; }
  }

  function enforceLocks(git: Git) {
    const cache = new Map<string, ReturnType<typeof lockedVersion>>();
    const at = (date: string, file: string) => {
      const k = `${date}|${file}`;
      if (!cache.has(k)) cache.set(k, lockedVersion(git, date, file));
      return cache.get(k)!;
    };
    // Questions: each has its own lockedOn.
    const warnedDates = new Set<string>();
    for (const q of questions) {
      if (!q.lockedOn || q.lockedOn > today) continue;
      const where = `model/questions.yaml#${q.id}`;
      const v = at(q.lockedOn, "model/questions.yaml");
      if (v === "no-commit" || v === "no-file" || v === null) {
        if (!warnedDates.has(q.lockedOn)) warn("lock", `no committed model/questions.yaml at or before ${q.lockedOn}; lock check skipped for questions locked that day`);
        warnedDates.add(q.lockedOn);
        continue;
      }
      const locked = (v.doc as { questions?: Array<Record<string, unknown>> })?.questions?.find(x => x?.id === q.id);
      if (!locked) { warn(where, `not present in the commit at its lock date ${q.lockedOn} (${v.sha.slice(0, 8)}); cannot verify lock`); continue; }
      const revised = (q.notes ?? "").includes(MODEL_REVISION);
      for (const field of ["pGivenScenario", "resolution"] as const) {
        if (deepEqual(locked[field], q[field])) continue;
        const msg = `locked field "${field}" changed since lock date ${q.lockedOn} (commit ${v.sha.slice(0, 8)}): ${JSON.stringify(locked[field])} → ${JSON.stringify(q[field])}`;
        if (revised) warn(where, `${msg} [allowed: notes contain "${MODEL_REVISION}"]`);
        else err(where, `${msg}. Revert it, or log a model revision (add "${MODEL_REVISION}: <date, reason>" to notes and a modelChanges entry in the weekly review).`);
      }
      if (locked.lockedOn !== undefined && locked.lockedOn !== q.lockedOn && !revised) err(where, `lockedOn changed from ${String(locked.lockedOn)} to ${q.lockedOn}`);
    }
    // Indicators: governed by the global lock date.
    if (indicators.length && today >= lockDate) {
      const v = at(lockDate, "model/indicators.yaml");
      if (v === "no-commit" || v === "no-file" || v === null) warn("lock", `no committed model/indicators.yaml at or before ${lockDate}; indicator lock check skipped`);
      else {
        for (const ind of indicators) {
          const locked = (v.doc as { indicators?: Array<Record<string, unknown>> })?.indicators?.find(x => x?.id === ind.id);
          if (!locked) continue; // added after the lock: not locked yet
          const revised = ind.rationale.includes(MODEL_REVISION);
          for (const field of ["expectations", "baseline"] as const) {
            if (deepEqual(locked[field], ind[field])) continue;
            const msg = `locked field "${field}" changed since lock date ${lockDate} (commit ${v.sha.slice(0, 8)})`;
            if (revised) warn(`model/indicators.yaml#${ind.id}`, `${msg} [allowed: rationale contains "${MODEL_REVISION}"]`);
            else err(`model/indicators.yaml#${ind.id}`, `${msg}. Revert it, or log a model revision (add "${MODEL_REVISION}: <date, reason>" to rationale).`);
          }
        }
      }
    }
    // Adjustment cap: |Δ adjustment| ≤ 0.5 versus the committed state as of 6 days ago (i.e. after last week's review).
    if (questions.length) {
      const since = addDays(today, -6);
      const v = at(since, "model/questions.yaml");
      if (v && typeof v === "object") {
        const prev = new Map(((v.doc as { questions?: Array<{ id?: string; adjustment?: number }> })?.questions ?? []).map(x => [x?.id, x?.adjustment ?? 0]));
        for (const q of questions) {
          if (!prev.has(q.id)) continue;
          const delta = q.adjustment - (prev.get(q.id) ?? 0);
          if (Math.abs(delta) > WEEKLY_ADJUSTMENT_CAP + 1e-9 && !(q.notes ?? "").includes(MODEL_REVISION)) {
            err(`model/questions.yaml#${q.id}`, `adjustment moved ${delta >= 0 ? "+" : ""}${delta.toFixed(3)} log-odds since ${since} (commit ${v.sha.slice(0, 8)}); weekly cap is ±${WEEKLY_ADJUSTMENT_CAP}`);
          }
        }
      }
    }
  }

  for (const kind of ["questions", "indicators"] as const) {
    if (skippedRefs[kind]) warn(`model/${kind}.yaml`, `missing, so ${skippedRefs[kind]} reference(s) to ${kind} were not checked`);
  }
  return { errors, warnings, checked };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log("usage: npm run validate -- [--today=YYYY-MM-DD] [--lock-date=YYYY-MM-DD] [--no-git] [--quiet]");
    return;
  }
  const t0 = Date.now();
  const report = validateRepo({
    today: typeof args.today === "string" ? args.today : undefined,
    lockDate: typeof args["lock-date"] === "string" ? args["lock-date"] : undefined,
    git: !args["no-git"],
  });
  if (!args.quiet) for (const w of report.warnings) console.log(`WARN  ${w}`);
  for (const e of report.errors) console.log(`ERROR ${e}`);
  const summary = `validate: ${report.checked.length} files checked, ${report.errors.length} error(s), ${report.warnings.length} warning(s) in ${Date.now() - t0}ms (root ${ROOT})`;
  console.log(report.errors.length ? `\n✗ ${summary}` : `\n✓ ${summary}`);
  process.exitCode = report.errors.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
