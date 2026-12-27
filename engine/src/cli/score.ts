/**
 * Track record.
 *   node engine/src/cli/score.ts
 * Writes data/track-record.json (TrackRecord schema).
 */
import { TrackRecord } from "../../../core/src/index.ts";
import { buildTrackRecord } from "../score.ts";
import { files, loadMarketHistory, loadState, writeValidated } from "../state.ts";
import { main } from "./common.ts";

main(() => {
  const state = loadState();
  state.warnings.forEach(w => console.warn(`warning: ${w}`));
  const { record, extras } = buildTrackRecord(state.questions, state.forecasts, loadMarketHistory(), new Date().toISOString());
  writeValidated(files.trackRecord(), TrackRecord, record, "data/track-record.json");
  const f = (x: number | null) => (x === null ? "n/a" : x.toFixed(4));
  console.log(`Track record: ${record.resolvedCount} resolved question(s) scored`);
  console.log(`  Brier (time-avg) model ${f(record.brier.model)} | final ${f(extras.finalBrier)} | no-change ${f(record.brier.noChangeBaseline)} | markets ${f(record.brier.markets)} (model on same subset ${f(extras.modelOnMarketSubset)})`);
  if (extras.unscored.length) console.warn(`  warning: resolved but no forecast history: ${extras.unscored.join(", ")}`);
});
