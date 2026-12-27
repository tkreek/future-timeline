/** End-to-end CLI tests against temp {model,data} trees via FT_ROOT. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { ForecastPoint, Nowcast, ScenarioSnapshot, TrackRecord } from "../../core/src/schema.ts";
import { exists, makeTree, obs, questionRaw, readData, runCli, writeQuestions, writeSeries } from "./fixtures.ts";

const ok = (r: { code: number | null; stdout: string; stderr: string }) => assert.equal(r.code, 0, r.stderr + r.stdout);
const snapshotFiles = (root: string) => ["scenarios/history.json", "forecasts/history.json", "forecasts/latest.json"]
  .map(f => fs.readFileSync(path.join(root, "data", f), "utf8"));

test("init is idempotent", () => {
  const t = makeTree();
  try {
    ok(runCli(t.root, "init", ["--date", "2027-01-03"]));
    const hist = z.array(ScenarioSnapshot).parse(readData(t.root, "scenarios", "history.json"));
    assert.equal(hist.length, 1);
    assert.equal(hist[0].kind, "prior");
    assert.deepEqual(hist[0].probs, { steady: 0.55, acceleration: 0.2, turbulence: 0.25 });
    const fc = z.array(ForecastPoint).parse(readData(t.root, "forecasts", "history.json"));
    assert.deepEqual(fc.map(f => [f.questionId, f.kind]), [["Q001", "initial"], ["Q002", "initial"]]);
    const latest = readData(t.root, "forecasts", "latest.json");
    assert.equal(latest.date, "2027-01-03");
    assert.deepEqual(latest.forecasts.map((f: any) => f.id), ["Q001", "Q002"]);
    const before = snapshotFiles(t.root);
    ok(runCli(t.root, "init", ["--date", "2027-01-05"]));
    assert.deepEqual(snapshotFiles(t.root), before);
  } finally { t.cleanup(); }
});

test("nowcast previews without consuming; weekly applies once; same-week guard; dry-run writes nothing", () => {
  const t = makeTree({ series: { unemployment: [obs("2027-01-01", 9), obs("2027-02-01", 4.5), obs("2027-03-01", 4.8)] } });
  try {
    ok(runCli(t.root, "init", ["--date", "2027-01-03"]));

    // Nowcast: provisional moves toward acceleration (4.8 = acceleration mid), nothing consumed.
    const nr = runCli(t.root, "nowcast", ["--date", "2027-03-07"]);
    ok(nr);
    const now = Nowcast.parse(readData(t.root, "scenarios", "nowcast.json"));
    assert.ok(now.provisional.acceleration > now.official.acceleration);
    assert.equal(now.official.acceleration, 0.2);
    const q1 = now.questions.find(q => q.id === "Q001")!;
    assert.ok(q1.provisional > q1.official, "Q001 has high P(yes|acceleration)");
    const st = now.indicatorStatus.find(s => s.indicatorId === "unemployment")!;
    assert.equal(st.latest?.date, "2027-03-01");
    assert.equal(st.closestScenario, "acceleration");
    assert.equal(now.indicatorStatus.find(s => s.indicatorId === "horizon")!.closestScenario, undefined);
    assert.equal(exists(t.root, "scenarios", "consumed.json"), false);
    assert.equal(readData(t.root, "scenarios", "history.json").length, 1);

    // Dry run: nothing written.
    const before = snapshotFiles(t.root);
    ok(runCli(t.root, "update-weekly", ["--date", "2027-03-07", "--dry-run"]));
    assert.deepEqual(snapshotFiles(t.root), before);
    assert.equal(exists(t.root, "scenarios", "consumed.json"), false);

    // Official weekly update.
    ok(runCli(t.root, "update-weekly", ["--date", "2027-03-07", "--note", "first weekly"]));
    const hist = z.array(ScenarioSnapshot).parse(readData(t.root, "scenarios", "history.json"));
    assert.equal(hist.length, 2);
    const wk = hist[1];
    assert.equal(wk.kind, "weekly");
    assert.deepEqual(wk.probs, now.provisional, "weekly matches nowcast preview");
    assert.deepEqual(wk.drivers.map(d => d.indicatorId), ["unemployment"]);
    assert.match(wk.note, /^first weekly/);
    assert.match(wk.note, /unemployment@2027-03-01=4.8/);
    const consumed = readData(t.root, "scenarios", "consumed.json").consumed;
    assert.deepEqual(consumed.map((c: any) => [c.date, c.used]), [["2027-02-01", false], ["2027-03-01", true]]);
    const fc = z.array(ForecastPoint).parse(readData(t.root, "forecasts", "history.json"));
    assert.deepEqual(fc.slice(2).map(f => [f.questionId, f.kind, f.date]), [["Q001", "weekly", "2027-03-07"], ["Q002", "weekly", "2027-03-07"]]);
    assert.equal(readData(t.root, "forecasts", "latest.json").forecasts[0].p, fc[2].p);

    // Same ISO week refused (2027-03-07 is a Sunday; 2027-03-06 is the same week, but history can't go back,
    // so use the same date) unless --force; with --force there is nothing left to consume → unchanged.
    const again = runCli(t.root, "update-weekly", ["--date", "2027-03-07"]);
    assert.equal(again.code, 1);
    assert.match(again.stderr, /already exists for 2027-W09/);
    ok(runCli(t.root, "update-weekly", ["--date", "2027-03-07", "--force"]));
    const hist2 = z.array(ScenarioSnapshot).parse(readData(t.root, "scenarios", "history.json"));
    assert.equal(hist2.length, 3);
    assert.deepEqual(hist2[2].probs, wk.probs);
    assert.deepEqual(hist2[2].drivers, []);

    // Next week, a new observation is applied (and only it).
    writeSeries(t.root, "unemployment", [obs("2027-01-01", 9), obs("2027-02-01", 4.5), obs("2027-03-01", 4.8), obs("2027-03-08", 3.4)]);
    ok(runCli(t.root, "update-weekly", ["--date", "2027-03-14"]));
    const hist3 = z.array(ScenarioSnapshot).parse(readData(t.root, "scenarios", "history.json"));
    assert.ok(hist3[3].probs.turbulence > wk.probs.turbulence, "3.4 = turbulence mid");
    assert.match(hist3[3].note, /unemployment@2027-03-08=3.4/);
    assert.equal(readData(t.root, "scenarios", "consumed.json").consumed.length, 3);

    // Going back in time is refused.
    assert.equal(runCli(t.root, "update-weekly", ["--date", "2027-03-10", "--force"]).code, 1);
  } finally { t.cleanup(); }
});

test("weekly: resolution point once; new questions start with an initial point; score CLI", () => {
  const t = makeTree();
  try {
    ok(runCli(t.root, "init", ["--date", "2027-01-03"]));
    ok(runCli(t.root, "score"));
    const empty = TrackRecord.parse(readData(t.root, "track-record.json"));
    assert.equal(empty.resolvedCount, 0);
    assert.equal(empty.brier.model, null);

    writeQuestions(t.root, [
      questionRaw("Q001", { status: "resolved_yes", resolvedOn: "2027-01-23" }),
      questionRaw("Q002", { adjustment: 0.5 }),
      questionRaw("Q003", { createdOn: "2027-01-05" }),
    ]);
    ok(runCli(t.root, "update-weekly", ["--date", "2027-01-10"]));
    ok(runCli(t.root, "update-weekly", ["--date", "2027-01-17"]));
    const fc = z.array(ForecastPoint).parse(readData(t.root, "forecasts", "history.json"));
    assert.equal(fc.filter(f => f.questionId === "Q001" && f.kind === "resolution").length, 1);
    assert.deepEqual(fc.filter(f => f.questionId === "Q003").map(f => f.kind), ["initial", "weekly"]);
    const latest = readData(t.root, "forecasts", "latest.json");
    assert.equal(latest.forecasts.find((f: any) => f.id === "Q001").p, 1);

    ok(runCli(t.root, "score"));
    const tr = TrackRecord.parse(readData(t.root, "track-record.json"));
    assert.equal(tr.resolvedCount, 1);
    const q1 = tr.perQuestion[0];
    assert.equal(q1.id, "Q001");
    assert.equal(q1.outcome, 1);
    // Forecast held constant at the initial p (no observations) from 2027-01-03 until 2027-01-23.
    const p0 = fc.find(f => f.questionId === "Q001" && f.kind === "initial")!.p;
    assert.equal(q1.finalP, p0);
    assert.ok(Math.abs(q1.timeAvgBrier - (1 - p0) ** 2) < 1e-6);
    assert.ok(Math.abs((tr.brier.noChangeBaseline ?? -1) - (1 - p0) ** 2) < 1e-6);
  } finally { t.cleanup(); }
});
