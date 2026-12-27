/**
 * Official weekly scenario + forecast update.
 *   node engine/src/cli/update-weekly.ts [--date YYYY-MM-DD] [--note "text"] [--tau 0.25] [--floor 0.03] [--cap 0.10] [--dry-run] [--force]
 * Appends a `weekly` ScenarioSnapshot, marks observations consumed (data/scenarios/consumed.json), appends ForecastPoints,
 * rewrites data/forecasts/latest.json. Refuses a second weekly update in the same ISO week unless --force.
 */
import { z } from "zod";
import { ForecastPoint, ScenarioSnapshot } from "../../../core/src/index.ts";
import { describeShift, latestFromHistory, planUpdate, updateNote, weeklyForecastPoints } from "../ops.ts";
import { ConsumedFile, LatestForecasts, files, loadState, writeValidated } from "../state.ts";
import { SIDS, flagDate, fmtPp, isoWeek, parseArgs } from "../util.ts";
import { main, updateOptions } from "./common.ts";

main(() => {
  const args = parseArgs(process.argv.slice(2), ["dry-run", "force"]);
  const date = flagDate(args);
  const opts = updateOptions(args);
  const dry = args.flags["dry-run"] === true, force = args.flags.force === true;
  const note = typeof args.flags.note === "string" ? args.flags.note : undefined;
  const state = loadState();
  state.warnings.forEach(w => console.warn(`warning: ${w}`));

  if (!state.history.length) throw new Error("no scenario history; run `node engine/src/cli/init.ts` first");
  const last = state.history[state.history.length - 1];
  if (date < last.date) throw new Error(`--date ${date} is before the last snapshot (${last.date}); history must stay sorted`);
  const week = isoWeek(date);
  const dup = state.history.find(s => s.kind === "weekly" && isoWeek(s.date) === week);
  if (dup && !force) throw new Error(`a weekly update already exists for ${week} (${dup.date}); use --force to run again`);

  const plan = planUpdate(state, date, opts);
  const snapshot: ScenarioSnapshot = { date, kind: "weekly", probs: plan.probs, drivers: plan.drivers, note: updateNote(plan, note) };
  const newPoints = weeklyForecastPoints(state.questions, state.forecasts, plan.from, plan.probs, date);

  console.log(`Weekly update ${date} (${week}, τ=${opts.tau}, floor=${opts.floor}, cap=${opts.cap})${dry ? " [dry run]" : ""}`);
  console.log(`  scenarios: ${describeShift(plan.from, plan.probs)}`);
  const signed = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(3)}`;
  for (const a of plan.applied) console.log(`  · ${a.indicatorId} ${a.date} = ${a.value}: ${SIDS.map(s => `${s} ${signed(a.contribution[s])}`).join(", ")}`);
  console.log(`  note: ${snapshot.note}`);
  const prevP = new Map<string, number>();
  for (const f of state.forecasts) prevP.set(f.questionId, f.p);
  const moves = newPoints.map(p => ({ id: p.questionId, kind: p.kind, from: prevP.get(p.questionId), to: p.p }))
    .sort((a, b) => Math.abs(b.to - (b.from ?? b.to)) - Math.abs(a.to - (a.from ?? a.to)));
  console.log(`  forecasts: ${newPoints.length} new point(s)`);
  for (const m of moves.slice(0, 10)) console.log(`    ${m.id} [${m.kind}]: ${m.from === undefined ? "—" : m.from.toFixed(3)} → ${m.to.toFixed(3)}${m.from === undefined ? "" : ` (${fmtPp(m.to - m.from)})`}`);
  if (dry) { console.log("  dry run: nothing written"); return; }

  // Validate everything before writing anything.
  const history = [...state.history, snapshot];
  const forecasts = [...state.forecasts, ...newPoints];
  const consumed = { consumed: [...state.consumed, ...plan.newlyConsumed] };
  const latest = latestFromHistory(state.questions, forecasts, date);
  const H = z.array(ScenarioSnapshot), F = z.array(ForecastPoint);
  H.parse(history); F.parse(forecasts); ConsumedFile.parse(consumed); LatestForecasts.parse(latest);
  writeValidated(files.scenarioHistory(), H, history, "data/scenarios/history.json");
  writeValidated(files.consumed(), ConsumedFile, consumed, "data/scenarios/consumed.json");
  writeValidated(files.forecastHistory(), F, forecasts, "data/forecasts/history.json");
  writeValidated(files.latest(), LatestForecasts, latest, "data/forecasts/latest.json");
  console.log(`  wrote history.json, consumed.json (+${plan.newlyConsumed.length}), forecasts/history.json (+${newPoints.length}), latest.json`);
});
