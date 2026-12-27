import { test } from "node:test";
import assert from "node:assert/strict";
import { constrain, logLikelihoods, selectNewObservations, temperedPosterior, updateScenarios, DEFAULT_OPTIONS } from "../src/update.ts";
import type { ConsumedEntry } from "../src/update.ts";
import { SIDS } from "../src/util.ts";
import { linearIndicator, logIndicator, obs } from "./fixtures.ts";

const prior = { steady: 0.55, acceleration: 0.2, turbulence: 0.25 };
const sum = (p: Record<string, number>) => SIDS.reduce((a, s) => a + p[s], 0);
const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test("an observation at scenario X's mid moves probability toward X", () => {
  for (const ind of [linearIndicator(), logIndicator()]) {
    for (const s of SIDS) {
      const mid = ind.expectations[s][1].mid;
      const ll = logLikelihoods(ind, obs("2027-03-02", mid));
      assert.equal(SIDS.reduce((a, k) => (ll[k] > ll[a] ? k : a), SIDS[0]), s, `${ind.id}: ${s} should have max likelihood`);
      const { probs } = updateScenarios(prior, [{ weight: ind.weight, logL: ll }], DEFAULT_OPTIONS);
      assert.ok(probs[s] > prior[s], `${ind.id}: P(${s}) should rise: ${prior[s]} → ${probs[s]}`);
      close(sum(probs), 1);
    }
  }
});

test("tempering: τ = 0 leaves the prior; log-odds shift scales linearly with τ and weight", () => {
  const ind = linearIndicator();
  const ll = logLikelihoods(ind, obs("2027-03-02", 4.8));
  const p0 = temperedPosterior(prior, [{ weight: 1, logL: ll }], 0);
  for (const s of SIDS) close(p0[s], prior[s]);
  const lo = (p: typeof prior) => Math.log(p.acceleration / p.steady) - Math.log(prior.acceleration / prior.steady);
  const pQuarter = temperedPosterior(prior, [{ weight: 1, logL: ll }], 0.25);
  const pOne = temperedPosterior(prior, [{ weight: 1, logL: ll }], 1);
  close(lo(pOne), 4 * lo(pQuarter), 1e-9);
  close(lo(pQuarter), 0.25 * (ll.acceleration - ll.steady), 1e-9);
  const pHalfWeight = temperedPosterior(prior, [{ weight: 0.5, logL: ll }], 0.25);
  close(lo(pHalfWeight), 0.5 * lo(pQuarter), 1e-9);
  assert.ok(pOne.acceleration > pQuarter.acceleration && pQuarter.acceleration > prior.acceleration);
});

test("floor: every scenario ends ≥ 3% and the result sums to 1", () => {
  const prev = { steady: 0.9, acceleration: 0.05, turbulence: 0.05 };
  const out = constrain(prev, { steady: 0.999, acceleration: 0.0009, turbulence: 0.0001 }, { floor: 0.03, cap: 1 });
  for (const s of SIDS) assert.ok(out[s] >= 0.03 - 1e-9, `${s}=${out[s]}`);
  close(out.acceleration, 0.03, 1e-6);
  close(out.turbulence, 0.03, 1e-6);
  close(out.steady, 0.94, 1e-6);
  close(sum(out), 1);
});

test("cap: no scenario moves more than ±0.10 per update; result is a distribution within caps", () => {
  const ind = linearIndicator({ weight: 1 });
  const huge = Array.from({ length: 20 }, () => ({ weight: 1, logL: logLikelihoods(ind, obs("2027-03-02", 5.4)) }));
  const { unconstrained, probs } = updateScenarios(prior, huge, DEFAULT_OPTIONS);
  assert.ok(unconstrained.acceleration > 0.9, "test needs strong evidence");
  for (const s of SIDS) {
    assert.ok(Math.abs(probs[s] - prior[s]) <= 0.10 + 1e-9, `${s} moved ${probs[s] - prior[s]}`);
    assert.ok(probs[s] >= 0.03 - 1e-9);
  }
  close(probs.acceleration, 0.30, 1e-6);
  close(sum(probs), 1);
  // Remaining mass is shared by steady/turbulence, both within ±0.10 of prior.
  close(probs.steady + probs.turbulence, 0.70, 1e-6);
});

test("cap: proportional rescale of unconstrained scenarios when one is pinned", () => {
  const out = constrain(prior, { steady: 0.2, acceleration: 0.7, turbulence: 0.1 }, { floor: 0.03, cap: 0.1 });
  close(out.acceleration, 0.30, 1e-6);           // pinned at +0.10
  // steady:turbulence keep the target's 2:1 ratio over the remaining 0.70 (both inside their own caps)
  close(out.steady, 0.7 * 2 / 3, 1e-6);
  close(out.turbulence, 0.7 / 3, 1e-6);
  close(sum(out), 1);
});

test("constrain is a no-op when the target already satisfies floor and cap", () => {
  const target = { steady: 0.5, acceleration: 0.27, turbulence: 0.23 };
  const out = constrain(prior, target, { floor: 0.03, cap: 0.1 });
  for (const s of SIDS) close(out[s], target[s], 1e-9);
});

test("selection: only post-baseline, unconsumed, latest-per-indicator observations count", () => {
  const ind = linearIndicator();
  const series = new Map([[ind.id, [obs("2026-12-01", 9), obs("2027-01-01", 9), obs("2027-01-20", 4.1), obs("2027-02-01", 4.3), obs("2027-05-01", 7)]]]);
  const { selections } = selectNewObservations([ind], series, [], "2027-02-10");
  assert.equal(selections.length, 1);
  assert.equal(selections[0].use.date, "2027-02-01");                         // latest ≤ asOf
  assert.deepEqual(selections[0].skipped.map(o => o.date), ["2027-01-20"]);  // baseline-day and earlier excluded
});

test("selection: consume-once and stale backfills", () => {
  const ind = linearIndicator();
  const consumed: ConsumedEntry[] = [{ indicatorId: ind.id, date: "2027-02-01", value: 4.3, consumedOn: "2027-02-07", used: true }];
  const series = new Map([[ind.id, [obs("2027-01-20", 4.1), obs("2027-02-01", 4.3)]]]);
  const r1 = selectNewObservations([ind], series, consumed, "2027-02-14");
  assert.equal(r1.selections.length, 0);
  assert.deepEqual(r1.staleOnly.map(s => s.obs.map(o => o.date)), [["2027-01-20"]]);
  series.set(ind.id, [...series.get(ind.id)!, obs("2027-02-10", 4.5)]);
  const r2 = selectNewObservations([ind], series, consumed, "2027-02-14");
  assert.equal(r2.selections[0].use.date, "2027-02-10");
  assert.deepEqual(r2.selections[0].skipped.map(o => o.date), ["2027-01-20"]);
});
