import { test } from "node:test";
import assert from "node:assert/strict";
import { TrackRecord } from "../../core/src/schema.ts";
import type { ForecastPoint, MarketQuote } from "../../core/src/schema.ts";
import { buildTrackRecord, calibration } from "../src/score.ts";
import { question } from "./fixtures.ts";

const sp = { steady: 0.55, acceleration: 0.2, turbulence: 0.25 };
const fp = (questionId: string, date: string, p: number, kind: ForecastPoint["kind"] = "weekly"): ForecastPoint =>
  ({ date, questionId, p, kind, scenarioProbs: sp, adjustment: 0, reason: "t", evidence: [] });
const mq = (questionId: string, fetchedAt: string, p: number): MarketQuote =>
  ({ questionId, platform: "manifold", ref: "x", url: "https://manifold.markets/x", p, fetchedAt });
const close = (a: number | null | undefined, b: number, eps = 1e-9) => assert.ok(a != null && Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test("hand-computed example: final, time-averaged, no-change, market Brier and calibration", () => {
  const questions = [
    question("Q001", { status: "resolved_yes", resolvedOn: "2027-01-31" }),
    question("Q002", { status: "resolved_no", resolvedOn: "2027-01-21" }),
    question("Q003"),                                       // open: ignored
    question("Q004", { status: "annulled" }),               // annulled: ignored
  ];
  const forecasts = [
    fp("Q001", "2027-01-01", 0.6, "initial"), fp("Q002", "2027-01-01", 0.3, "initial"), fp("Q003", "2027-01-01", 0.5, "initial"),
    fp("Q001", "2027-01-11", 0.8), fp("Q002", "2027-01-11", 0.1),
    fp("Q001", "2027-01-21", 0.9), fp("Q002", "2027-01-21", 0.05),  // Q002 point on resolution day: excluded
    fp("Q001", "2027-01-31", 1, "resolution"), fp("Q002", "2027-01-21", 0, "resolution"),
  ];
  const quotes = [mq("Q001", "2027-01-30T10:00:00Z", 0.7), mq("Q001", "2027-02-01T10:00:00Z", 0.99), mq("Q002", "2027-01-21T09:00:00Z", 0.2)];
  const { record, scores, extras } = buildTrackRecord(questions, forecasts, quotes, "2027-02-02T00:00:00Z");
  TrackRecord.parse(record);
  assert.equal(record.resolvedCount, 2);
  const q1 = scores.find(s => s.id === "Q001")!, q2 = scores.find(s => s.id === "Q002")!;
  // Q001 (yes): 10 days each at 0.6, 0.8, 0.9 → (0.16 + 0.04 + 0.01) / 3 = 0.07
  close(q1.timeAvgBrier, 0.07); close(q1.finalP, 0.9); close(q1.finalBrier, 0.01); close(q1.noChangeBrier, 0.16);
  close(q1.marketP, 0.7); close(q1.marketBrier, 0.09);         // last quote BEFORE 2027-01-31
  // Q002 (no): 10 days at 0.3, 10 at 0.1 → (0.09 + 0.01) / 2 = 0.05; quote on resolution day ignored
  close(q2.timeAvgBrier, 0.05); close(q2.finalP, 0.1); close(q2.noChangeBrier, 0.09);
  assert.equal(q2.marketP, undefined);
  close(record.brier.model, 0.06);
  close(record.brier.noChangeBaseline, 0.125);
  close(record.brier.markets, 0.09);
  close(extras.finalBrier, 0.01);
  close(extras.modelOnMarketSubset, 0.07);
  assert.equal(record.calibration.length, 10);
  assert.deepEqual(record.calibration[9], { bin: "0.9-1.0", predicted: 0.9, observed: 1, n: 1 });
  assert.deepEqual(record.calibration[1], { bin: "0.1-0.2", predicted: 0.1, observed: 0, n: 1 });
  assert.deepEqual(record.perQuestion.map(q => q.id), ["Q001", "Q002"]);
});

test("zero resolved questions → nulls and empty arrays", () => {
  const { record } = buildTrackRecord([question("Q001")], [fp("Q001", "2027-01-01", 0.5, "initial")], [], "2027-01-02T00:00:00Z");
  TrackRecord.parse(record);
  assert.equal(record.resolvedCount, 0);
  assert.deepEqual(record.brier, { model: null, noChangeBaseline: null, markets: null });
  assert.deepEqual(record.perQuestion, []);
  assert.ok(record.calibration.every(b => b.n === 0 && b.observed === null));
});

test("calibration bins: p = 1 goes in the top bin", () => {
  const c = calibration([{ p: 1, o: 1 }, { p: 0, o: 0 }, { p: 0.05, o: 1 }]);
  assert.equal(c[9].n, 1);
  assert.equal(c[0].n, 2);
  assert.equal(c[0].observed, 0.5);
  assert.equal(c[0].predicted, 0.025);
});
