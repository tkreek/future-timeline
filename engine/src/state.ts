/** Engine I/O: load the model + data tree (honors FT_ROOT via core/paths) and the engine's own files. */
import fs from "node:fs";
import { z } from "zod";
import {
  P, IsoDate, Prob, MarketQuote, loadScenarios, loadIndicators, loadQuestions, loadSeries, loadScenarioHistory,
  loadForecastHistory, readJson, readJsonl, writeJson, parseWith,
} from "../../core/src/index.ts";
import type { ForecastPoint, Indicator, Observation, Question, Scenario, ScenarioSnapshot } from "../../core/src/index.ts";
import type { ConsumedEntry } from "./update.ts";

/**
 * data/scenarios/consumed.json: the ledger of observations already applied by an official weekly update.
 * One entry per (indicatorId, date). `used` is false for observations consumed without effect
 * (superseded by a later observation in the same update, or stale backfills).
 */
export const ConsumedFile = z.object({
  consumed: z.array(z.object({ indicatorId: z.string(), date: IsoDate, value: z.number(), consumedOn: IsoDate, used: z.boolean() })),
});
/** data/forecasts/latest.json */
export const LatestForecasts = z.object({ date: IsoDate, forecasts: z.array(z.object({ id: z.string(), p: Prob })) });
export type LatestForecasts = z.infer<typeof LatestForecasts>;

export const files = {
  scenarioHistory: () => P.data("scenarios", "history.json"),
  nowcast: () => P.data("scenarios", "nowcast.json"),
  consumed: () => P.data("scenarios", "consumed.json"),
  forecastHistory: () => P.data("forecasts", "history.json"),
  latest: () => P.data("forecasts", "latest.json"),
  marketHistory: () => P.data("markets", "history.jsonl"),
  trackRecord: () => P.data("track-record.json"),
};

export type EngineState = {
  scenarios: Scenario[];
  indicators: Indicator[];
  questions: Question[];
  series: Map<string, Observation[]>;
  history: ScenarioSnapshot[];
  forecasts: ForecastPoint[];
  consumed: ConsumedEntry[];
  warnings: string[];
};

/** Loads everything. Missing indicators.yaml / questions.yaml are tolerated (empty + warning); invalid files throw. */
export function loadState(): EngineState {
  const warnings: string[] = [];
  const optional = <T>(file: string, load: () => T[]): T[] => {
    if (fs.existsSync(P.model(file))) return load();
    warnings.push(`model/${file} not found; treating as empty`);
    return [];
  };
  const indicators = optional("indicators.yaml", loadIndicators);
  const series = new Map<string, Observation[]>();
  for (const ind of indicators) series.set(ind.id, loadSeries(ind.id).points);
  return {
    scenarios: loadScenarios(),
    indicators,
    questions: optional("questions.yaml", loadQuestions),
    series,
    history: loadScenarioHistory(),
    forecasts: loadForecastHistory(),
    consumed: loadConsumed(),
    warnings,
  };
}

export function loadConsumed(): ConsumedEntry[] {
  return parseWith(ConsumedFile, readJson(files.consumed(), { consumed: [] }), "data/scenarios/consumed.json").consumed;
}

export function loadMarketHistory() {
  return readJsonl(files.marketHistory()).map((r, i) => parseWith(MarketQuote, r, `data/markets/history.jsonl:${i + 1}`));
}

/** Validate then write (stable JSON). */
export function writeValidated<S extends z.ZodTypeAny>(file: string, schema: S, value: unknown, label: string): z.infer<S> {
  const parsed = parseWith(schema, value, label);
  writeJson(file, parsed);
  return parsed;
}

export function loadLatest(): LatestForecasts | null {
  const f = files.latest();
  return fs.existsSync(f) ? parseWith(LatestForecasts, readJson(f), "data/forecasts/latest.json") : null;
}
