/**
 * npm run evidence:add -- [--file=drafts.json] [--run=<runId>] [--dry-run]
 *
 * Reads evidence drafts (a JSON object or array) from --file or stdin. Drafts omit `id` and `addedAt`;
 * `runId` defaults to --run or `daily-<today>`. For each draft:
 *   id = "ev-" + first 12 hex of sha256(canonical url); duplicates (already in any data/evidence/*.jsonl,
 *   or repeated in this batch) are skipped; the row is validated against Evidence plus impact-target /
 *   observation-indicator existence; valid rows are appended to data/evidence/<YYYY-MM of date>.jsonl.
 *   If `observation` is present, a method:"manual" Observation (source = evidence url) is written into
 *   data/indicators/<indicatorId>.json (created if missing; an existing manual point with the same date is replaced).
 *   Extension: a draft may also carry `observations: [{indicatorId,date,value,note?}, ...]` when one source
 *   reports several indicators. All are written to their series; the Evidence row keeps the first as `observation`.
 * Valid drafts are written even if others in the batch fail; exit code 1 if any draft was rejected.
 * Honors FT_ROOT (via core/src/paths.ts) and FT_TODAY.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { P } from "../paths.ts";
import { appendJsonl, writeJson } from "../io.ts";
import { Evidence, IndicatorSeries } from "../schema.ts";
import type { Evidence as EvidenceT, IndicatorSeries as IndicatorSeriesT, Observation } from "../schema.ts";
import { parseArgs, todayIso, cleanUrl, evidenceId } from "./lib.ts";

export type AddOptions = { runId?: string; dryRun?: boolean; now?: Date };
export type AddResult = {
  added: EvidenceT[];
  duplicates: { id: string; url: string; title: string }[];
  rejected: { index: number; title: string; reasons: string[] }[];
  observations: { indicatorId: string; date: string; value: number; replaced: boolean }[];
  warnings: string[];
};

type ModelRefs = { questions: Set<string>; indicators: Map<string, { frequency?: string }> };

function loadModelRefs(): ModelRefs {
  const read = (f: string): unknown => {
    const file = P.model(f);
    if (!fs.existsSync(file)) return undefined;
    try { return YAML.parse(fs.readFileSync(file, "utf8")); } catch { return undefined; }
  };
  const qs = (read("questions.yaml") as { questions?: Array<{ id?: unknown }> } | undefined)?.questions ?? [];
  const inds = (read("indicators.yaml") as { indicators?: Array<{ id?: unknown; frequency?: unknown }> } | undefined)?.indicators ?? [];
  return {
    questions: new Set(qs.map(q => String(q?.id))),
    indicators: new Map(inds.map(i => [String(i?.id), { frequency: typeof i?.frequency === "string" ? i.frequency : undefined }])),
  };
}

/** All evidence ids already on disk (raw read; tolerant of rows that fail validation). */
export function existingEvidenceIds(): Set<string> {
  const ids = new Set<string>();
  const dir = P.data("evidence");
  if (!fs.existsSync(dir)) return ids;
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith(".jsonl"))) {
    for (const line of fs.readFileSync(path.join(dir, f), "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const row = JSON.parse(line) as { id?: unknown; url?: unknown };
        if (typeof row.id === "string") ids.add(row.id);
        if (typeof row.url === "string") ids.add(evidenceId(row.url));
      } catch { /* validate.ts reports broken lines */ }
    }
  }
  return ids;
}

const EVIDENCE_KEYS = new Set([...Object.keys(Evidence.shape), "observations"]);
const ObservationDraft = Evidence.shape.observation.unwrap();
type ObsDraft = NonNullable<EvidenceT["observation"]>;

export function addEvidence(drafts: unknown[], opts: AddOptions = {}): AddResult {
  const now = opts.now ?? new Date();
  const runId = opts.runId ?? `daily-${todayIso()}`;
  const refs = loadModelRefs();
  const seen = existingEvidenceIds();
  const res: AddResult = { added: [], duplicates: [], rejected: [], observations: [], warnings: [] };
  /** All observations per added evidence id (the Evidence row stores only the first one). */
  const obsById = new Map<string, ObsDraft[]>();

  drafts.forEach((raw, index) => {
    const title = raw && typeof raw === "object" && typeof (raw as { title?: unknown }).title === "string" ? (raw as { title: string }).title : `(draft #${index + 1})`;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) { res.rejected.push({ index, title, reasons: ["draft must be a JSON object"] }); return; }
    const { observations: extraRaw, ...d } = raw as Record<string, unknown>;
    const unknownKeys = Object.keys(d).filter(k => !EVIDENCE_KEYS.has(k));
    if (unknownKeys.length) res.warnings.push(`draft #${index + 1} "${title}": ignoring unknown field(s) ${unknownKeys.join(", ")}`);
    const url = typeof d.url === "string" ? (cleanUrl(d.url) ?? d.url) : d.url;
    const id = typeof url === "string" ? evidenceId(url) : "ev-invalid";
    if (typeof d.id === "string" && d.id !== id) res.warnings.push(`draft #${index + 1}: provided id ${d.id} replaced with computed ${id}`);
    if (typeof url === "string" && seen.has(id)) { res.duplicates.push({ id, url, title }); return; }

    const reasons: string[] = [];
    // Extension: `observations: [...]` lets one source (e.g. a release page) carry several indicator values.
    const extras: ObsDraft[] = [];
    if (extraRaw !== undefined) {
      if (!Array.isArray(extraRaw)) reasons.push("observations: expected an array");
      else extraRaw.forEach((o, k) => {
        const r = ObservationDraft.safeParse(o);
        if (r.success) extras.push(r.data);
        else reasons.push(...r.error.issues.map(i => `observations.${k}.${i.path.join(".")}: ${i.message}`));
      });
    }
    const candidate: Record<string, unknown> = { ...d, url, id, addedAt: now.toISOString(), runId: typeof d.runId === "string" ? d.runId : runId };
    if (candidate.observation === undefined && extras.length) candidate.observation = extras.shift();

    const parsed = Evidence.safeParse(candidate);
    if (!parsed.success) reasons.push(...parsed.error.issues.map(i => `${i.path.join(".") || "(root)"}: ${i.message}`));
    const allObs: ObsDraft[] = parsed.success && parsed.data.observation ? [parsed.data.observation, ...extras] : [];
    if (parsed.success) {
      const ev = parsed.data;
      for (const imp of ev.impacts) {
        const [kind, tid] = imp.target.split(":");
        if (kind === "question" && !refs.questions.has(tid)) reasons.push(`impact target ${imp.target} does not exist in model/questions.yaml`);
        if (kind === "indicator" && !refs.indicators.has(tid)) reasons.push(`impact target ${imp.target} does not exist in model/indicators.yaml`);
      }
      const keys = new Set<string>();
      for (const o of allObs) {
        const ind = refs.indicators.get(o.indicatorId);
        if (keys.has(`${o.indicatorId}|${o.date}`)) reasons.push(`observation ${o.indicatorId} ${o.date} appears twice`);
        keys.add(`${o.indicatorId}|${o.date}`);
        if (!ind) { reasons.push(`observation indicatorId "${o.indicatorId}" does not exist in model/indicators.yaml`); continue; }
        if (o.date > todayIso()) reasons.push(`observation date ${o.date} for ${o.indicatorId} is in the future (use the period the value refers to)`);
        if (ind.frequency === "monthly" && !o.date.endsWith("-01")) res.warnings.push(`"${title}": ${o.indicatorId} is monthly; period dates are usually YYYY-MM-01 (got ${o.date})`);
        if (ind.frequency === "quarterly" && !/-(01|04|07|10)-01$/.test(o.date)) res.warnings.push(`"${title}": ${o.indicatorId} is quarterly; period dates are usually the quarter start (got ${o.date})`);
      }
      if (ev.impacts.length === 0 && !allObs.length) res.warnings.push(`"${title}": no impacts and no observation (context-only evidence)`);
    }
    if (reasons.length || !parsed.success) { res.rejected.push({ index, title, reasons }); return; }
    const ev = parsed.data;
    seen.add(ev.id);
    res.added.push(ev);
    if (allObs.length) obsById.set(ev.id, allObs);
  });

  // Write evidence, grouped by publication month.
  const byMonth = new Map<string, EvidenceT[]>();
  for (const ev of res.added) {
    const m = ev.date.slice(0, 7);
    byMonth.set(m, [...(byMonth.get(m) ?? []), ev]);
  }
  if (!opts.dryRun) for (const [m, rows] of byMonth) appendJsonl(P.data("evidence", `${m}.jsonl`), rows);

  // Manual observations.
  const touched = new Map<string, IndicatorSeriesT>();
  for (const ev of res.added) for (const obs of obsById.get(ev.id) ?? []) {
    const { indicatorId, date, value, note } = obs;
    let series = touched.get(indicatorId);
    if (!series) {
      const file = P.data("indicators", `${indicatorId}.json`);
      if (fs.existsSync(file)) {
        const r = IndicatorSeries.safeParse(JSON.parse(fs.readFileSync(file, "utf8")));
        if (!r.success) { res.warnings.push(`data/indicators/${indicatorId}.json is invalid; observation from ${ev.id} NOT written (fix the file, then re-add)`); continue; }
        series = r.data;
      } else series = { id: indicatorId, updatedAt: now.toISOString(), points: [] };
      touched.set(indicatorId, series);
    }
    if (series.points.some(p => p.date === date && p.method === "fetch")) {
      res.warnings.push(`${indicatorId} ${date}: a fetched observation already exists; manual value ${value} from ${ev.id} not written`);
      continue;
    }
    const before = series.points.length;
    series.points = series.points.filter(p => !(p.date === date && p.method === "manual"));
    const point: Observation = { date, value, source: ev.url, method: "manual", recordedAt: now.toISOString(), ...(note ? { note } : {}) };
    series.points.push(point);
    series.points.sort((a, b) => a.date.localeCompare(b.date) || a.method.localeCompare(b.method));
    series.updatedAt = now.toISOString();
    res.observations.push({ indicatorId, date, value, replaced: series.points.length === before });
  }
  if (!opts.dryRun) for (const s of touched.values()) writeJson(P.data("indicators", `${s.id}.json`), s);
  return res;
}

function readInput(file: string | undefined): unknown[] {
  const text = file ? fs.readFileSync(file, "utf8") : fs.readFileSync(0, "utf8");
  if (!text.trim()) throw new Error("no input: pass --file=<drafts.json> or pipe JSON on stdin");
  const v = JSON.parse(text) as unknown;
  if (Array.isArray(v)) return v;
  if (v && typeof v === "object" && Array.isArray((v as { evidence?: unknown }).evidence)) return (v as { evidence: unknown[] }).evidence;
  return [v];
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log("usage: npm run evidence:add -- [--file=drafts.json] [--run=<runId>] [--dry-run]   (or pipe JSON on stdin)");
    return;
  }
  let drafts: unknown[];
  try { drafts = readInput(typeof args.file === "string" ? args.file : undefined); }
  catch (e) { console.error(`evidence:add: ${(e as Error).message}`); process.exitCode = 1; return; }
  const dryRun = !!args["dry-run"];
  const r = addEvidence(drafts, { runId: typeof args.run === "string" ? args.run : undefined, dryRun });
  const tag = dryRun ? "[dry-run] " : "";
  for (const ev of r.added) console.log(`${tag}ADDED  ${ev.id}  ${ev.date}  ${ev.title}  [${ev.impacts.map(i => `${i.target}${i.direction > 0 ? "+" : "-"}${i.strength}`).join(", ")}]`);
  for (const o of r.observations) console.log(`${tag}OBS    ${o.indicatorId} ${o.date} = ${o.value}${o.replaced ? " (replaced manual point)" : ""}`);
  for (const d of r.duplicates) console.log(`${tag}SKIP   ${d.id}  duplicate: ${d.title}`);
  for (const w of r.warnings) console.log(`${tag}WARN   ${w}`);
  for (const x of r.rejected) console.log(`${tag}REJECT draft #${x.index + 1} "${x.title}":\n         - ${x.reasons.join("\n         - ")}`);
  console.log(`\n${tag}evidence:add: ${drafts.length} draft(s): ${r.added.length} added, ${r.duplicates.length} duplicate(s), ${r.rejected.length} rejected, ${r.observations.length} observation(s)${dryRun ? " (nothing written)" : ""}`);
  process.exitCode = r.rejected.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
