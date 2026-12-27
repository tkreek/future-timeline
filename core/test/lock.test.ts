import { test } from "node:test";
import assert from "node:assert/strict";
import { validateRepo } from "../src/cli/validate.ts";
import { makeTree, commitAt, questionsDoc, indicatorsDoc } from "./helpers.ts";

const lockFields = (errors: string[]) => errors.filter(e => /locked field|adjustment moved|lockedOn changed/.test(e));

test("lock: unchanged locked fields pass", () => {
  const t = makeTree();
  commitAt(t.root, "2027-01-06T12:00:00");
  const r = validateRepo({ root: t.root, today: "2027-01-20" });
  assert.deepEqual(r.errors, []);
});

test("lock: changing pGivenScenario after lockedOn is an error", () => {
  const t = makeTree();
  commitAt(t.root, "2027-01-06T12:00:00");
  const q = questionsDoc(); q.questions[0].pGivenScenario.steady = 0.15;
  t.write("model/questions.yaml", q);
  commitAt(t.root, "2027-01-12T12:00:00");
  const r = validateRepo({ root: t.root, today: "2027-01-20" });
  assert.equal(lockFields(r.errors).length, 1, r.errors.join("\n"));
  assert.match(r.errors[0], /Q001: locked field "pGivenScenario" changed/);
});

test("lock: uncommitted edits to resolution criteria are caught too", () => {
  const t = makeTree();
  commitAt(t.root, "2027-01-06T12:00:00");
  const q = questionsDoc(); q.questions[1].resolution.criteria = "softer criteria";
  t.write("model/questions.yaml", q);
  const r = validateRepo({ root: t.root, today: "2027-01-20" });
  assert.ok(r.errors.some(e => /Q002: locked field "resolution" changed/.test(e)), r.errors.join("\n"));
});

test("lock: edits before the lock date are allowed", () => {
  const t = makeTree();
  commitAt(t.root, "2027-01-03T12:00:00");
  const q = questionsDoc(); q.questions[0].pGivenScenario.steady = 0.15;
  t.write("model/questions.yaml", q);
  const r = validateRepo({ root: t.root, today: "2027-01-05" });
  assert.deepEqual(lockFields(r.errors), []);
});

test("lock: MODEL REVISION note downgrades the change to a warning", () => {
  const t = makeTree();
  commitAt(t.root, "2027-01-06T12:00:00");
  const q = questionsDoc();
  q.questions[0].pGivenScenario.steady = 0.15;
  (q.questions[0] as Record<string, unknown>).notes = "MODEL REVISION 2027-01-17: steady band was mis-specified (see weekly review 2027-W03).";
  t.write("model/questions.yaml", q);
  const r = validateRepo({ root: t.root, today: "2027-01-20" });
  assert.deepEqual(lockFields(r.errors), []);
  assert.ok(r.warnings.some(w => /allowed: notes contain "MODEL REVISION"/.test(w)));
});

test("lock: no commit at the lock date warns and skips", () => {
  const t = makeTree();
  commitAt(t.root, "2027-01-10T12:00:00");
  const q = questionsDoc(); q.questions[0].pGivenScenario.steady = 0.15;
  t.write("model/questions.yaml", q);
  const r = validateRepo({ root: t.root, today: "2027-01-20" });
  assert.deepEqual(lockFields(r.errors), []);
  assert.ok(r.warnings.some(w => /no committed model\/questions.yaml at or before 2027-01-07/.test(w)), r.warnings.join("\n"));
});

test("lock: not a git repo warns and skips", () => {
  const t = makeTree();
  const r = validateRepo({ root: t.root, today: "2027-01-20" });
  assert.deepEqual(r.errors, []);
  assert.ok(r.warnings.some(w => /not a git repository/.test(w)));
});

test("lock: indicator expectations and baseline are frozen at the global lock date", () => {
  const t = makeTree();
  commitAt(t.root, "2027-01-07T09:00:00");
  const d = indicatorsDoc();
  d.indicators[0].expectations.steady[1].high = 5.2;
  d.indicators[1].baseline.value = 9;
  t.write("model/indicators.yaml", d);
  const r = validateRepo({ root: t.root, today: "2027-01-20" });
  assert.ok(r.errors.some(e => /unemployment-rate: locked field "expectations"/.test(e)), r.errors.join("\n"));
  assert.ok(r.errors.some(e => /metr-time-horizon: locked field "baseline"/.test(e)), r.errors.join("\n"));
  d.indicators[0].rationale += " MODEL REVISION 2027-01-17: re-centered.";
  d.indicators[1].rationale += " MODEL REVISION 2027-01-17: corrected baseline.";
  t.write("model/indicators.yaml", d);
  assert.deepEqual(lockFields(validateRepo({ root: t.root, today: "2027-01-20" }).errors), []);
});

test("lock: adjustment moves are capped at 0.5 log-odds per week", () => {
  const t = makeTree();
  commitAt(t.root, "2027-01-06T12:00:00");
  commitAt(t.root, "2027-01-10T12:00:00", "weekly W02");
  const q = questionsDoc(); q.questions[0].adjustment = 0.4;
  t.write("model/questions.yaml", q);
  assert.deepEqual(lockFields(validateRepo({ root: t.root, today: "2027-01-17" }).errors), []);
  q.questions[0].adjustment = 0.6;
  t.write("model/questions.yaml", q);
  const r = validateRepo({ root: t.root, today: "2027-01-17" });
  assert.ok(r.errors.some(e => /Q001: adjustment moved \+0\.600 log-odds/.test(e)), r.errors.join("\n"));
});
