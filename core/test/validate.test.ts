import { test } from "node:test";
import assert from "node:assert/strict";
import { validateRepo } from "../src/cli/validate.ts";
import { makeTree, fillData, runCli, indicatorsDoc, questionsDoc, scenariosDoc, evidenceRow } from "./helpers.ts";
import type { Tree } from "./helpers.ts";

const TODAY = "2027-01-08";
const run = (t: Tree, today = TODAY) => validateRepo({ root: t.root, today, git: false });
const hasError = (r: { errors: string[] }, re: RegExp) => assert.ok(r.errors.some(e => re.test(e)), `expected an error matching ${re}, got:\n${r.errors.join("\n") || "(none)"}`);

test("happy path: full valid tree has no errors", () => {
  const t = makeTree();
  fillData(t);
  const r = run(t);
  assert.deepEqual(r.errors, []);
  assert.ok(r.checked.length >= 14, `checked ${r.checked.length} files`);
});

test("missing optional files are fine", () => {
  const t = makeTree({ minimal: true });
  const r = run(t);
  assert.deepEqual(r.errors, []);
  assert.ok(r.warnings.some(w => /indicators.yaml: not found/.test(w)));
});

test("missing scenarios.yaml is an error", () => {
  const t = makeTree();
  t.rm("model/scenarios.yaml");
  hasError(run(t), /scenarios.yaml: missing/);
});

test("scenario priors must sum to 1", () => {
  const t = makeTree();
  const s = scenariosDoc(); s.scenarios[0].prior = 0.6;
  t.write("model/scenarios.yaml", s);
  hasError(run(t), /priors sum to 1\.05/);
});

test("duplicate question ids", () => {
  const t = makeTree();
  const q = questionsDoc(); q.questions[1].id = "Q001";
  t.write("model/questions.yaml", q);
  hasError(run(t), /duplicate question id "Q001"/);
});

test("duplicate indicator ids", () => {
  const t = makeTree();
  const d = indicatorsDoc(); d.indicators[1].id = "unemployment-rate";
  t.write("model/indicators.yaml", d);
  hasError(run(t), /duplicate indicator id "unemployment-rate"/);
});

test("question.indicators must exist", () => {
  const t = makeTree();
  const q = questionsDoc(); q.questions[0].indicators = ["nope"];
  t.write("model/questions.yaml", q);
  hasError(run(t), /Q001: indicators references unknown indicator "nope"/);
});

test("indicator.relatedQuestions must exist", () => {
  const t = makeTree();
  const d = indicatorsDoc(); d.indicators[0].relatedQuestions = ["Q999"];
  t.write("model/indicators.yaml", d);
  hasError(run(t), /relatedQuestions references unknown question "Q999"/);
});

test("expectations checkpoints must align across scenarios", () => {
  const t = makeTree();
  const d = indicatorsDoc(); d.indicators[0].expectations.acceleration[1].date = "2027-11-01";
  t.write("model/indicators.yaml", d);
  hasError(run(t), /checkpoint dates differ across scenarios/);
});

test("expectations checkpoints must be sorted", () => {
  const t = makeTree();
  const d = indicatorsDoc();
  for (const s of ["steady", "acceleration", "turbulence"] as const) d.indicators[0].expectations[s].reverse();
  t.write("model/indicators.yaml", d);
  hasError(run(t), /not strictly sorted/);
});

test("log-scale indicators need positive bands", () => {
  const t = makeTree();
  const d = indicatorsDoc(); d.indicators[1].expectations.steady[0].low = 0;
  t.write("model/indicators.yaml", d);
  hasError(run(t), /scale: log requires positive bands/);
});

test("resolution.date must be >= createdOn", () => {
  const t = makeTree();
  const q = questionsDoc(); q.questions[0].resolution.date = "2026-12-01";
  t.write("model/questions.yaml", q);
  hasError(run(t), /resolution.date 2026-12-01 is before createdOn/);
});

test("resolved questions need resolvedOn", () => {
  const t = makeTree();
  const q = questionsDoc(); (q.questions[0] as Record<string, unknown>).status = "resolved_yes";
  t.write("model/questions.yaml", q);
  hasError(run(t), /requires resolvedOn/);
});

test("schema violations in model files are reported with paths", () => {
  const t = makeTree();
  const q = questionsDoc(); (q.questions[0] as Record<string, unknown>).id = "q1";
  t.write("model/questions.yaml", q);
  hasError(run(t), /questions.0.id: Q001 style/);
});

test("evidence impact targets must exist", () => {
  const t = makeTree();
  t.write("data/evidence/2027-01.jsonl", [evidenceRow({ impacts: [{ target: "question:Q404", direction: 1, strength: 2, rationale: "r" }] })]);
  hasError(run(t), /impact target question:Q404 does not exist/);
  t.write("data/evidence/2027-01.jsonl", [evidenceRow({ impacts: [{ target: "indicator:ghost", direction: -1, strength: 1, rationale: "r" }] })]);
  hasError(run(t), /impact target indicator:ghost does not exist/);
});

test("duplicate evidence ids across files", () => {
  const t = makeTree();
  t.write("data/evidence/2027-01.jsonl", [evidenceRow()]);
  t.write("data/evidence/2026-12.jsonl", [evidenceRow({ date: "2026-12-30" })]);
  hasError(run(t), /duplicate evidence id ev-000000000000/);
});

test("evidence observation indicatorId must exist", () => {
  const t = makeTree();
  t.write("data/evidence/2027-01.jsonl", [evidenceRow({ observation: { indicatorId: "ghost", date: "2026-12-01", value: 1 } })]);
  hasError(run(t), /observation.indicatorId "ghost" is not a known indicator/);
});

test("indicator series files must belong to a known indicator and match their file name", () => {
  const t = makeTree();
  const s = { id: "ghost", updatedAt: "2027-01-02T00:00:00.000Z", points: [] };
  t.write("data/indicators/ghost.json", s);
  hasError(run(t), /indicator "ghost" is not defined/);
  t.write("data/indicators/unemployment-rate.json", s);
  hasError(run(t), /id "ghost" does not match file name "unemployment-rate"/);
});

test("scenario history probabilities must sum to 1", () => {
  const t = makeTree();
  t.write("data/scenarios/history.json", [{ date: "2027-01-07", kind: "prior", probs: { steady: 0.5, acceleration: 0.2, turbulence: 0.2 }, drivers: [], note: "x" }]);
  hasError(run(t), /sum to 0\.9/);
});

test("forecast history must cite existing questions and evidence", () => {
  const t = makeTree();
  fillData(t);
  t.write("data/forecasts/history.json", [{ date: "2027-01-07", questionId: "Q777", p: 0.2, kind: "initial", scenarioProbs: { steady: 0.55, acceleration: 0.2, turbulence: 0.25 }, adjustment: 0, reason: "x", evidence: ["ev-missing"] }]);
  const r = run(t);
  hasError(r, /unknown question "Q777"/);
  hasError(r, /cites unknown evidence id "ev-missing"/);
});

test("brief frontmatter is validated and must match its file name", () => {
  const t = makeTree();
  t.write("data/briefs/daily/2027-01-08.md", `---\ndate: "2027-01-09"\nheadline: x\nevidence: [ev-nope]\n---\nbody`);
  const r = run(t);
  hasError(r, /file name should be 2027-01-09.md/);
  hasError(r, /cites unknown evidence id "ev-nope"/);
  t.write("data/briefs/daily/2027-01-08.md", "no frontmatter");
  hasError(run(t), /missing YAML frontmatter/);
});

test("weekly review frontmatter: distributions and week format", () => {
  const t = makeTree();
  t.write("data/reviews/weekly/2027-W02.md", `---\nweek: 2027-W02\ndate: "2027-01-10"\nheadline: x\nscenariosBefore: { steady: 0.55, acceleration: 0.2, turbulence: 0.25 }\nscenariosAfter: { steady: 0.6, acceleration: 0.2, turbulence: 0.25 }\n---\n`);
  hasError(run(t), /scenariosAfter: scenario probabilities sum to 1\.05/);
});

test("runs.jsonl, markets history, and broken JSON lines", () => {
  const t = makeTree();
  t.write("data/runs.jsonl", `{"runId":"daily-x","kind":"hourly","startedAt":"2027-01-08T00:00:00Z","steps":[]}\nnot json\n`);
  const r = run(t);
  hasError(r, /data\/runs.jsonl:1: kind/);
  hasError(r, /data\/runs.jsonl:2: JSON parse error/);
});

test("calendar links must exist", () => {
  const t = makeTree();
  t.write("model/calendar.yaml", { releases: [{ date: "2027-01-08", name: "x", source: "BLS", url: "https://www.bls.gov/", indicators: ["ghost"], questions: ["Q999"] }] });
  const r = run(t);
  hasError(r, /unknown indicator "ghost"/);
  hasError(r, /unknown question "Q999"/);
});

test("CLI exits 0 when valid and 1 on errors", () => {
  const t = makeTree();
  fillData(t);
  const ok = runCli("validate.ts", ["--no-git"], { root: t.root });
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, /0 error\(s\)/);
  const q = questionsDoc(); q.questions[1].id = "Q001";
  t.write("model/questions.yaml", q);
  const bad = runCli("validate.ts", ["--no-git"], { root: t.root });
  assert.equal(bad.code, 1);
  assert.match(bad.out, /ERROR model\/questions.yaml: duplicate question id "Q001"/);
});

test("agent templates produce valid frontmatter once placeholders are filled", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { REPO_ROOT } = await import("../src/paths.ts");
  const t = makeTree();
  fillData(t, "ev-xxxxxxxxxxxx");
  t.write("data/evidence/2027-01.jsonl", [evidenceRow({ id: "ev-xxxxxxxxxxxx" }), evidenceRow({ id: "ev-yyyyyyyyyyyy", url: "https://example.com/b" })]);
  const fill = (s: string) => s.replaceAll("YYYY-MM-DD", "2027-01-10").replaceAll("YYYY-Www", "2027-W02");
  t.write("data/briefs/daily/2027-01-10.md", fill(fs.readFileSync(path.join(REPO_ROOT, "agent/templates/daily-brief.md"), "utf8")));
  t.write("data/reviews/weekly/2027-W02.md", fill(fs.readFileSync(path.join(REPO_ROOT, "agent/templates/weekly-review.md"), "utf8")));
  const r = run(t, "2027-01-10");
  assert.deepEqual(r.errors, []);
});
