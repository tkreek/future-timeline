import { TEST_ROOT } from "./setup-root.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { IndicatorSeries } from "../../core/src/index.ts";
import { mergeSeries } from "../src/lib/merge.ts";
import { runIndicators } from "../src/indicators.ts";
import { fakeGet, fixture, makeIndicator } from "./helpers.ts";

const T0 = "2026-12-01T00:00:00.000Z", T1 = "2026-12-27T00:00:00.000Z";
const SRC = "https://fred.stlouisfed.org/series/X";
const obs = (date: string, value: number, method: "fetch" | "manual", recordedAt = T0, source = SRC) => ({ date, value, source, method, recordedAt });

test("merge replaces fetch points, preserves manual points, keeps recordedAt of unchanged points", () => {
  const existing: IndicatorSeries = {
    id: "x", updatedAt: T0,
    points: [
      obs("2026-08-01", 1, "fetch"),             // vanished from fresh fetch → removed
      obs("2026-09-01", 2, "fetch"),             // unchanged → keeps T0
      obs("2026-10-01", 3, "fetch"),             // revised → T1
      obs("2026-10-01", 3.1, "manual", T0, "https://bls.gov/x"),
      obs("2026-12-01", 9, "manual", T0, "https://bls.gov/y"), // ahead of fetch → preserved
    ],
  };
  const m = mergeSeries(existing, { id: "x", sourceUrl: SRC, now: T1, points: [
    { date: "2026-09-01", value: 2 }, { date: "2026-10-01", value: 3.5 }, { date: "2026-11-01", value: 4 },
  ] });
  assert.equal(IndicatorSeries.safeParse(m.series).success, true);
  assert.deepEqual(m.series.points.map(p => [p.date, p.value, p.method, p.recordedAt]), [
    ["2026-09-01", 2, "fetch", T0],
    ["2026-10-01", 3.5, "fetch", T1],
    ["2026-10-01", 3.1, "manual", T0],
    ["2026-11-01", 4, "fetch", T1],
    ["2026-12-01", 9, "manual", T0],
  ]);
  assert.deepEqual({ added: m.added, changed: m.changed, removed: m.removed, manualKept: m.manualKept }, { added: 1, changed: 1, removed: 1, manualKept: 2 });
  assert.equal(m.series.updatedAt, T1);
});

test("merge into an empty series", () => {
  const m = mergeSeries(null, { id: "y", sourceUrl: SRC, now: T1, points: [{ date: "2026-02-01", value: 1 }, { date: "2026-01-01", value: 0 }] });
  assert.deepEqual(m.series.points.map(p => p.date), ["2026-01-01", "2026-02-01"]);
  assert.equal(m.added, 2);
});

test("runIndicators writes data/indicators/<id>.json, preserves manual points on disk, skips unimplemented methods", async () => {
  const file = path.join(TEST_ROOT, "data", "indicators", "unemployment-rate.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ id: "unemployment-rate", updatedAt: T0, points: [
    obs("2026-12-01", 4.4, "manual", T0, "https://www.bls.gov/news.release/empsit.nr0.htm"),
    obs("2018-01-01", 99, "fetch"),
  ] }));
  const get = fakeGet([["id=UNRATE", fixture("fred_UNRATE.csv")], ["id=BROKEN", "<html>nope</html>"]]);
  const logs: string[] = [];
  const res = await runIndicators([
    makeIndicator({ id: "unemployment-rate", method: "fred", config: { seriesId: "UNRATE" } }),
    makeIndicator({ id: "broken", method: "fred", config: { seriesId: "BROKEN" } }),
    makeIndicator({ id: "metr-horizon", method: "manual" }),
    makeIndicator({ id: "epoch-compute", method: "epoch" }),
  ], { get, now: T1, log: s => logs.push(s) });
  assert.deepEqual(res.map(r => [r.id, r.status]), [["unemployment-rate", "ok"], ["broken", "failed"], ["metr-horizon", "skipped"], ["epoch-compute", "skipped"]]);
  const saved = IndicatorSeries.parse(JSON.parse(fs.readFileSync(file, "utf8")));
  assert.ok(saved.points.some(p => p.method === "manual" && p.value === 4.4));
  assert.ok(!saved.points.some(p => p.value === 99), "stale fetch point replaced");
  assert.ok(saved.points.filter(p => p.method === "fetch").every(p => p.date >= "2019-01-01" && p.recordedAt === T1));
  assert.equal(res[0].manualKept, 1);
  assert.ok(logs.some(l => l.includes("epoch-compute") && l.includes("not implemented")));
  assert.equal(fs.existsSync(path.join(TEST_ROOT, "data", "indicators", "broken.json")), false);
});

test("runIndicators --only and --dry-run", async () => {
  const get = fakeGet([["id=UNRATE", fixture("fred_UNRATE.csv")]]);
  const res = await runIndicators([
    makeIndicator({ id: "dry-a", method: "fred", config: { seriesId: "UNRATE" } }),
    makeIndicator({ id: "dry-b", method: "fred", config: { seriesId: "UNRATE" } }),
  ], { get, only: ["dry-b"], dryRun: true, now: T1 });
  assert.deepEqual(res.map(r => r.id), ["dry-b"]);
  assert.equal(res[0].status, "ok");
  assert.equal(fs.existsSync(path.join(TEST_ROOT, "data", "indicators", "dry-b.json")), false);
});
