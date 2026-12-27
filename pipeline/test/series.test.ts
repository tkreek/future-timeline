import "./setup-root.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyTransform, downsampleWeekly, isoWeekKey, medianGapDays, minusOneYear, prepareSeries } from "../src/lib/series.ts";
import { parseCsv } from "../src/lib/csv.ts";

test("minusOneYear handles leap days", () => {
  assert.equal(minusOneYear("2024-02-29"), "2023-02-28");
  assert.equal(minusOneYear("2026-11-01"), "2025-11-01");
});

test("isoWeekKey follows ISO-8601 (week belongs to the year of its Thursday)", () => {
  assert.equal(isoWeekKey("2026-12-27"), "2026-W52"); // Sunday
  assert.equal(isoWeekKey("2026-12-28"), "2026-W53"); // Monday
  assert.equal(isoWeekKey("2021-01-03"), "2020-W53");
  assert.equal(isoWeekKey("2019-12-30"), "2020-W01");
});

test("downsampleWeekly keeps the last observation of each ISO week", () => {
  const pts = ["2026-12-21", "2026-12-22", "2026-12-27", "2026-12-28", "2026-12-30"].map((date, i) => ({ date, value: i }));
  assert.deepEqual(downsampleWeekly(pts), [{ date: "2026-12-27", value: 2 }, { date: "2026-12-30", value: 4 }]);
});

test("yoy_pct and yoy_change on monthly data use the same month a year earlier", () => {
  const pts = [
    { date: "2025-01-01", value: 100 }, { date: "2025-02-01", value: 200 },
    { date: "2026-01-01", value: 110 }, { date: "2026-02-01", value: 150 }, { date: "2026-03-01", value: 1 },
  ];
  assert.deepEqual(applyTransform(pts, "yoy_pct"), [{ date: "2026-01-01", value: 10 }, { date: "2026-02-01", value: -25 }]);
  assert.deepEqual(applyTransform(pts, "yoy_change"), [{ date: "2026-01-01", value: 10 }, { date: "2026-02-01", value: -50 }]);
  assert.equal(applyTransform(pts, "level"), pts);
});

test("yoy on daily/weekly data uses the nearest observation ~365 days earlier within tolerance", () => {
  // weekly Saturdays: 2026-12-26 → one year earlier is 2025-12-26 (Fri); nearest Saturday 2025-12-27
  const pts = [{ date: "2025-12-20", value: 50 }, { date: "2025-12-27", value: 100 }, { date: "2026-12-26", value: 103 }];
  assert.deepEqual(applyTransform(pts, "yoy_pct", 4), [{ date: "2026-12-26", value: 3 }]);
  // no base within tolerance → dropped
  assert.deepEqual(applyTransform([{ date: "2025-06-01", value: 1 }, { date: "2026-12-26", value: 2 }], "yoy_pct", 4), []);
});

test("prepareSeries: transforms on full history, downsamples daily series, drops pre-2019", () => {
  const daily = [];
  for (let t = Date.UTC(2017, 11, 1); t <= Date.UTC(2019, 0, 31); t += 86_400_000) {
    const d = new Date(t);
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue; // business days only
    daily.push({ date: d.toISOString().slice(0, 10), value: d.getUTCFullYear() === 2018 ? 2 : d.getUTCFullYear() === 2019 ? 3 : 1 });
  }
  assert.ok(medianGapDays(daily) < 4);
  const out = prepareSeries(daily, { transform: "yoy_change" });
  assert.ok(out.length >= 4 && out.length <= 6, `weekly points in Jan 2019: ${out.length}`);
  assert.ok(out.every(p => p.date >= "2019-01-01"));
  assert.ok(out.every(p => p.value === 1));
  const keys = out.map(p => isoWeekKey(p.date));
  assert.equal(new Set(keys).size, keys.length);
});

test("parseCsv handles quotes, escaped quotes, CRLF and BOM", () => {
  const rows = parseCsv('\ufeffa,b\r\n1,"x, ""y"""\r\n2,\n');
  assert.deepEqual(rows, [["a", "b"], ["1", 'x, "y"'], ["2", ""]]);
});
