import type { Indicator } from "../../core/src/index.ts";
import { FETCHERS } from "./fetchers/index.ts";
import type { FetchContext } from "./fetchers/types.ts";
import { cachedGet, errMsg, getText, mapLimit } from "./lib/http.ts";
import type { GetText } from "./lib/http.ts";
import { mergeSeries, readSeries, writeSeries } from "./lib/merge.ts";

export interface IndicatorResult {
  id: string; method: string; status: "ok" | "skipped" | "failed";
  points?: number; latest?: { date: string; value: number }; added?: number; changed?: number; manualKept?: number;
  message?: string;
}

export interface RunIndicatorOptions { only?: string[]; dryRun?: boolean; get?: GetText; now?: string; concurrency?: number; log?: (s: string) => void }

export async function runIndicators(indicators: Indicator[], opts: RunIndicatorOptions = {}): Promise<IndicatorResult[]> {
  const log = opts.log ?? (() => {});
  const now = opts.now ?? new Date().toISOString();
  const ctx: FetchContext = { get: cachedGet(opts.get ?? getText) };
  const selected = opts.only?.length ? indicators.filter(i => opts.only!.includes(i.id)) : indicators;
  if (opts.only?.length) {
    for (const id of opts.only) if (!indicators.some(i => i.id === id)) log(`warn: --only ${id} matches no indicator`);
  }
  return mapLimit(selected, opts.concurrency ?? 4, async (ind): Promise<IndicatorResult> => {
    const method = ind.source.method;
    const fetcher = FETCHERS[method];
    if (!fetcher) {
      const message = method === "manual" ? "manual indicator (agent-recorded)" : `method "${method}" not implemented; skipped`;
      log(`info: ${ind.id}: ${message}`);
      return { id: ind.id, method, status: "skipped", message };
    }
    try {
      const out = await fetcher(ind, ctx);
      const existing = readSeries(ind.id);
      const m = mergeSeries(existing, { id: ind.id, points: out.points, sourceUrl: out.sourceUrl, note: out.note, now });
      if (!opts.dryRun) writeSeries(m.series);
      const last = out.points[out.points.length - 1];
      return {
        id: ind.id, method, status: "ok", points: out.points.length, latest: last && { date: last.date, value: last.value },
        added: m.added, changed: m.changed, manualKept: m.manualKept,
      };
    } catch (e) {
      log(`error: ${ind.id} (${method}): ${errMsg(e)}`);
      return { id: ind.id, method, status: "failed", message: errMsg(e) };
    }
  });
}
