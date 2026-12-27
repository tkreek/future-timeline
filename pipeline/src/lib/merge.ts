import fs from "node:fs";
import { IndicatorSeries, P, parseWith, readJson, writeJson } from "../../../core/src/index.ts";
import type { Observation } from "../../../core/src/index.ts";
import type { RawPoint } from "./series.ts";

export interface MergeInput { id: string; points: RawPoint[]; sourceUrl: string; note?: string; now: string }
export interface MergeResult { series: IndicatorSeries; added: number; changed: number; removed: number; manualKept: number }

/**
 * Merge a fresh fetch into an existing series:
 *  - every previous `method: "fetch"` point is replaced by the fresh fetch (revisions win, vanished points go);
 *  - every `method: "manual"` point is preserved untouched;
 *  - a fetched point whose (date, value) is unchanged keeps its original recordedAt, so daily runs only
 *    produce git diffs for genuinely new or revised data;
 *  - sorted by date (fetch before manual on the same date).
 */
export function mergeSeries(existing: IndicatorSeries | null, input: MergeInput): MergeResult {
  const prev = existing?.points ?? [];
  const manual = prev.filter(p => p.method === "manual");
  const prevFetch = new Map(prev.filter(p => p.method === "fetch").map(p => [p.date, p]));
  let added = 0, changed = 0;
  const fresh: Observation[] = input.points.map(p => {
    const old = prevFetch.get(p.date);
    if (!old) added++;
    else if (old.value !== p.value) changed++;
    const keep = old && old.value === p.value && old.source === input.sourceUrl && old.note === input.note;
    return keep ? old : {
      date: p.date, value: p.value, source: input.sourceUrl,
      ...(input.note ? { note: input.note } : {}), method: "fetch" as const, recordedAt: input.now,
    };
  });
  const freshDates = new Set(input.points.map(p => p.date));
  const removed = [...prevFetch.keys()].filter(d => !freshDates.has(d)).length;
  const order = (o: Observation) => (o.method === "fetch" ? 0 : 1);
  const points = [...fresh, ...manual].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : order(a) - order(b)));
  return { series: { id: input.id, updatedAt: input.now, points }, added, changed, removed, manualKept: manual.length };
}

export function seriesPath(id: string): string { return P.data("indicators", `${id}.json`); }

export function readSeries(id: string): IndicatorSeries | null {
  const f = seriesPath(id);
  if (!fs.existsSync(f)) return null;
  return parseWith(IndicatorSeries, readJson(f), f);
}

/** Validate against the contract, then write. */
export function writeSeries(series: IndicatorSeries): void {
  writeJson(seriesPath(series.id), parseWith(IndicatorSeries, series, `indicator ${series.id}`));
}
