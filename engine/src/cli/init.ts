/**
 * Idempotent bootstrap.
 *   node engine/src/cli/init.ts [--date YYYY-MM-DD]
 * - data/scenarios/history.json empty → write a `prior` snapshot from model/scenarios.yaml.
 * - data/forecasts/history.json empty → append `initial` ForecastPoints for open questions and write latest.json.
 * - latest.json missing but history present → rebuild latest.json from history.
 */
import fs from "node:fs";
import { z } from "zod";
import { ForecastPoint, ScenarioSnapshot } from "../../../core/src/index.ts";
import { initialForecastPoints, latestFromHistory, priorSnapshot } from "../ops.ts";
import { LatestForecasts, files, loadState, writeValidated } from "../state.ts";
import { flagDate, parseArgs } from "../util.ts";
import { main } from "./common.ts";

main(() => {
  const args = parseArgs(process.argv.slice(2));
  const date = flagDate(args);
  const state = loadState();
  state.warnings.forEach(w => console.warn(`warning: ${w}`));

  if (state.history.length === 0) {
    const snap = priorSnapshot(state.scenarios, date);
    state.history = writeValidated(files.scenarioHistory(), z.array(ScenarioSnapshot), [snap], "data/scenarios/history.json");
    console.log(`scenarios: wrote prior snapshot ${date}: ${JSON.stringify(snap.probs)}`);
  } else console.log(`scenarios: history has ${state.history.length} snapshot(s); unchanged`);

  if (state.forecasts.length === 0) {
    const probs = state.history[state.history.length - 1].probs;
    const pts = initialForecastPoints(state.questions, probs, date);
    if (!pts.length) console.log("forecasts: no open questions; nothing to write");
    else {
      const hist = writeValidated(files.forecastHistory(), z.array(ForecastPoint), pts, "data/forecasts/history.json");
      writeValidated(files.latest(), LatestForecasts, latestFromHistory(state.questions, hist, date), "data/forecasts/latest.json");
      console.log(`forecasts: wrote ${pts.length} initial forecast(s) and latest.json`);
    }
  } else if (!fs.existsSync(files.latest())) {
    const lastDate = state.forecasts.reduce((m, f) => (f.date > m ? f.date : m), "");
    writeValidated(files.latest(), LatestForecasts, latestFromHistory(state.questions, state.forecasts, lastDate), "data/forecasts/latest.json");
    console.log("forecasts: rebuilt missing latest.json from history");
  } else console.log(`forecasts: history has ${state.forecasts.length} point(s); unchanged`);
});
