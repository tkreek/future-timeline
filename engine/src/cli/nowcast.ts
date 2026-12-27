/**
 * Daily provisional update (does NOT consume observations or touch history).
 *   node engine/src/cli/nowcast.ts [--date YYYY-MM-DD] [--tau 0.25] [--floor 0.03] [--cap 0.10]
 * Writes data/scenarios/nowcast.json.
 */
import { Nowcast } from "../../../core/src/index.ts";
import { buildNowcast, describeShift } from "../ops.ts";
import { files, loadLatest, loadState, writeValidated } from "../state.ts";
import { SIDS, flagDate, fmtPp, parseArgs } from "../util.ts";
import { main, updateOptions } from "./common.ts";

main(() => {
  const args = parseArgs(process.argv.slice(2));
  const date = flagDate(args);
  const opts = updateOptions(args);
  const state = loadState();
  state.warnings.forEach(w => console.warn(`warning: ${w}`));
  if (!state.history.length) console.warn("warning: no scenario history (run init); using model priors as official");
  const latest = loadLatest();

  const { nowcast, plan } = buildNowcast(state, date, new Date().toISOString(), latest, opts);
  writeValidated(files.nowcast(), Nowcast, nowcast, "data/scenarios/nowcast.json");

  console.log(`Nowcast ${date} (τ=${opts.tau}); pending observations: ${plan.applied.length}`);
  console.log(`  scenarios: ${describeShift(nowcast.official, nowcast.provisional)}`);
  for (const a of plan.applied) {
    const top = SIDS.reduce((m, s) => (a.contribution[s] > a.contribution[m] ? s : m), SIDS[0]);
    console.log(`  · ${a.indicatorId} ${a.date} = ${a.value} → favors ${top} (${SIDS.map(s => `${s} ${a.contribution[s] >= 0 ? "+" : ""}${a.contribution[s].toFixed(3)}`).join(", ")})`);
  }
  const movers = nowcast.questions.map(q => ({ ...q, d: q.provisional - q.official })).filter(q => Math.abs(q.d) >= 0.005).sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
  console.log(`  questions: ${nowcast.questions.length} open, ${movers.length} moving ≥0.5pp`);
  for (const q of movers.slice(0, 10)) console.log(`    ${q.id}: ${q.official.toFixed(3)} → ${q.provisional.toFixed(3)} (${fmtPp(q.d)})`);
  const offTrack = nowcast.indicatorStatus.filter(s => s.closestScenario);
  console.log(`  indicators: ${offTrack.length}/${nowcast.indicatorStatus.length} with observations`);
  for (const s of offTrack) console.log(`    ${s.indicatorId}: ${s.latest?.date} = ${s.latest?.value}, closest ${s.closestScenario} (z ${SIDS.map(k => `${k} ${(s.zScores[k] ?? 0).toFixed(2)}`).join(", ")})`);
});
