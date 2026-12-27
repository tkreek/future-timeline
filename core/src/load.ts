import fs from "node:fs";
import { z } from "zod";
import { P } from "./paths.ts";
import { readYaml, readJson, readJsonl, parseWith } from "./io.ts";
import {
  Scenario, Indicator, Question, IndicatorSeries, ScenarioSnapshot, ForecastPoint, Evidence, MarketQuote, Nowcast,
} from "./schema.ts";

export function loadScenarios() {
  return parseWith(z.object({ scenarios: z.array(Scenario).length(3) }), readYaml(P.model("scenarios.yaml")), "model/scenarios.yaml").scenarios;
}
export function loadIndicators() {
  return parseWith(z.object({ indicators: z.array(Indicator) }), readYaml(P.model("indicators.yaml")), "model/indicators.yaml").indicators;
}
export function loadQuestions() {
  return parseWith(z.object({ questions: z.array(Question) }), readYaml(P.model("questions.yaml")), "model/questions.yaml").questions;
}
export function loadSeries(id: string) {
  const f = P.data("indicators", `${id}.json`);
  return fs.existsSync(f) ? parseWith(IndicatorSeries, readJson(f), f) : { id, updatedAt: new Date(0).toISOString(), points: [] };
}
export function loadScenarioHistory() {
  return parseWith(z.array(ScenarioSnapshot), readJson(P.data("scenarios", "history.json"), []), "data/scenarios/history.json");
}
export function loadNowcast() {
  const f = P.data("scenarios", "nowcast.json");
  return fs.existsSync(f) ? parseWith(Nowcast, readJson(f), f) : null;
}
export function loadForecastHistory() {
  return parseWith(z.array(ForecastPoint), readJson(P.data("forecasts", "history.json"), []), "data/forecasts/history.json");
}
export function loadMarkets() {
  return parseWith(z.object({ fetchedAt: z.string(), quotes: z.array(MarketQuote) }),
    readJson(P.data("markets", "latest.json"), { fetchedAt: new Date(0).toISOString(), quotes: [] }), "data/markets/latest.json");
}
export function loadEvidence() {
  const dir = P.data("evidence");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => f.endsWith(".jsonl")).sort()
    .flatMap(f => readJsonl(P.data("evidence", f)).map((row, i) => parseWith(Evidence, row, `data/evidence/${f}:${i + 1}`)));
}

import { Release } from "./schema.ts";
export function loadCalendar() {
  const f = P.model("calendar.yaml");
  return fs.existsSync(f) ? parseWith(z.object({ releases: z.array(Release) }), readYaml(f), "model/calendar.yaml").releases : [];
}
