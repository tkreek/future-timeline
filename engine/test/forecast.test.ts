import { test } from "node:test";
import assert from "node:assert/strict";
import { applyAdjustment, mixtureProbability, openProbability, questionProbability } from "../src/forecast.ts";
import { initialForecastPoints, weeklyForecastPoints } from "../src/ops.ts";
import { question } from "./fixtures.ts";

const probs = { steady: 0.55, acceleration: 0.2, turbulence: 0.25 };
const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test("mixture: Σ P(s) · P(yes|s)", () => {
  close(mixtureProbability(probs, { steady: 0.3, acceleration: 0.8, turbulence: 0.2 }), 0.55 * 0.3 + 0.2 * 0.8 + 0.25 * 0.2);
  close(openProbability(question("Q001"), probs), 0.375, 1e-4);
});

test("adjustment is a log-odds shift", () => {
  close(applyAdjustment(0.5, Math.log(3)), 0.75);
  close(applyAdjustment(0.2, Math.log(4)), 0.5);
  close(applyAdjustment(0.5, -Math.log(3)), 0.25);
  const q = question("Q002", { adjustment: 0.5 });
  const base = 0.375;
  close(openProbability(q, probs), 1 / (1 + Math.exp(-(Math.log(base / (1 - base)) + 0.5))), 1e-4);
});

test("clamped to [0.01, 0.99]", () => {
  assert.equal(applyAdjustment(0.995, 2), 0.99);
  assert.equal(applyAdjustment(0.001, -1), 0.01);
  assert.equal(applyAdjustment(1, 0), 0.99);
  assert.equal(applyAdjustment(0, 0), 0.01);
});

test("resolved questions are 1/0, annulled null", () => {
  assert.equal(questionProbability(question("Q001", { status: "resolved_yes", resolvedOn: "2027-02-01" }), probs), 1);
  assert.equal(questionProbability(question("Q001", { status: "resolved_no", resolvedOn: "2027-02-01" }), probs), 0);
  assert.equal(questionProbability(question("Q001", { status: "annulled" }), probs), null);
});

test("weekly points: open → weekly/initial; resolved → one resolution point", () => {
  const qs = [question("Q001"), question("Q002"), question("Q003", { status: "resolved_yes", resolvedOn: "2027-01-20" })];
  const init = initialForecastPoints([qs[0], qs[2]], probs, "2027-01-03");
  assert.deepEqual(init.map(p => p.questionId), ["Q001"]);   // only open questions
  const to = { steady: 0.5, acceleration: 0.3, turbulence: 0.2 };
  const w = weeklyForecastPoints(qs, init, probs, to, "2027-01-24");
  assert.deepEqual(w.map(p => [p.questionId, p.kind]), [["Q001", "weekly"], ["Q002", "initial"], ["Q003", "resolution"]]);
  const res = w.find(p => p.kind === "resolution")!;
  assert.equal(res.p, 1);
  assert.equal(res.date, "2027-01-20");
  const w2 = weeklyForecastPoints(qs, [...init, ...w], to, to, "2027-01-31");
  assert.equal(w2.filter(p => p.kind === "resolution").length, 0);
});
