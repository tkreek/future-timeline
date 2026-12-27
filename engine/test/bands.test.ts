import { test } from "node:test";
import assert from "node:assert/strict";
import { Z90_WIDTH, bandStats, interpolateBand, sigmaFloor, toSpace } from "../src/bands.ts";
import { logLikelihoods } from "../src/update.ts";
import { linearIndicator, logIndicator, obs } from "./fixtures.ts";

const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);
const closeBand = (got: { low: number; mid: number; high: number }, want: [number, number, number], eps = 1e-9) => {
  close(got.low, want[0], eps); close(got.mid, want[1], eps); close(got.high, want[2], eps);
};

test("linear: before baseline → degenerate baseline point", () => {
  closeBand(interpolateBand(linearIndicator(), "acceleration", "2026-12-15"), [4, 4, 4]);
  closeBand(interpolateBand(linearIndicator(), "acceleration", "2027-01-01"), [4, 4, 4]);
});

test("linear: between baseline and first checkpoint interpolates from the point band", () => {
  // 15 of 30 days: halfway from (4,4,4) to (4.0,4.4,4.8)
  closeBand(interpolateBand(linearIndicator(), "acceleration", "2027-01-16"), [4.0, 4.2, 4.4]);
});

test("linear: between checkpoints and clamped after the last", () => {
  closeBand(interpolateBand(linearIndicator(), "acceleration", "2027-01-31"), [4.0, 4.4, 4.8]);
  closeBand(interpolateBand(linearIndicator(), "acceleration", "2027-02-15"), [4.1, 4.6, 5.1]);
  closeBand(interpolateBand(linearIndicator(), "acceleration", "2028-06-01"), [4.2, 4.8, 5.4]);
});

test("first checkpoint on/before baseline: no baseline anchor, clamp to first checkpoint", () => {
  const ind = linearIndicator({ baseline: { date: "2027-02-01", value: 99 } });
  closeBand(interpolateBand(ind, "steady", "2027-01-01"), [3.6, 4.0, 4.4]);
});

test("log scale: geometric interpolation, before/after checkpoints", () => {
  const ind = logIndicator();
  closeBand(interpolateBand(ind, "acceleration", "2026-06-01"), [4, 4, 4]);
  closeBand(interpolateBand(ind, "acceleration", "2027-01-16"), [Math.sqrt(32), 8, Math.sqrt(128)]);
  closeBand(interpolateBand(ind, "acceleration", "2027-02-15"), [16, 32, 64]);
  closeBand(interpolateBand(ind, "acceleration", "2030-01-01"), [32, 64, 128]);
});

test("log scale: μ and σ in ln space", () => {
  const s = bandStats(logIndicator(), "acceleration", "2027-01-31");
  assert.equal(s.space, "log");
  close(s.mu, Math.log(16));
  close(s.sigma, Math.log(4) / Z90_WIDTH);
});

test("log scale: non-positive observations are handled safely", () => {
  const ind = logIndicator();
  assert.ok(Number.isFinite(toSpace(ind, 0)));
  assert.ok(Number.isFinite(toSpace(ind, -5)));
  const ll = logLikelihoods(ind, obs("2027-01-31", 0));
  for (const v of Object.values(ll)) assert.ok(Number.isFinite(v));
  // Zero is far below every band; turbulence (lowest band) should be least implausible.
  assert.ok(ll.turbulence > ll.steady && ll.steady > ll.acceleration);
});

test("σ = (high − low)/3.29 away from baseline; σ floor applies near baseline", () => {
  const ind = linearIndicator();
  const floor = sigmaFloor(ind);
  close(floor, 0.5 * 0.8 / Z90_WIDTH);
  const far = bandStats(ind, "acceleration", "2027-03-02");
  close(far.sigma, 1.2 / Z90_WIDTH);
  const near = bandStats(ind, "acceleration", "2027-01-02");
  assert.ok(near.rawSigma < floor);
  close(near.sigma, floor);
  const at = bandStats(ind, "steady", "2027-01-01");
  assert.equal(at.rawSigma, 0);
  assert.ok(at.sigma > 0);
});
