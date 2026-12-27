import "./setup-root.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchFred, parseFredCsv, processFred } from "../src/fetchers/fred.ts";
import { fetchIndeed, parseIndeedCsv, processIndeed } from "../src/fetchers/indeed.ts";
import { fetchZillow, parseZoriCsv, processZillow } from "../src/fetchers/zillow.ts";
import { isoWeekKey } from "../src/lib/series.ts";
import { fakeGet, fixture, makeIndicator } from "./helpers.ts";

test("FRED: parses CSV and drops missing values ('.' and empty)", () => {
  const text = fixture("fred_UNRATE.csv") + "2026-12-01,.\n2027-01-01,\n";
  const pts = parseFredCsv(text);
  assert.equal(pts[0].date, "2017-01-01");
  assert.ok(pts.every(p => Number.isFinite(p.value)));
  assert.ok(!pts.some(p => p.date >= "2026-12-01"));
  assert.throws(() => parseFredCsv("<html>error</html>"), /unexpected FRED response/);
});

test("FRED: level keeps 2019+ monthly points; yoy_change uses the prior year", () => {
  const level = processFred(fixture("fred_UNRATE.csv"), "level");
  assert.equal(level[0].date, "2019-01-01");
  const byDate = new Map(level.map(p => [p.date, p.value]));
  const all = new Map(parseFredCsv(fixture("fred_UNRATE.csv")).map(p => [p.date, p.value]));
  const yoy = processFred(fixture("fred_UNRATE.csv"), "yoy_change");
  assert.equal(yoy[0].date, "2019-01-01"); // 2018 history used as base
  for (const p of yoy) {
    const prev = all.get(`${Number(p.date.slice(0, 4)) - 1}${p.date.slice(4)}`)!;
    assert.ok(Math.abs(p.value - (byDate.get(p.date)! - prev)) < 1e-9, p.date);
  }
});

test("FRED: daily series is downsampled to one point per ISO week, YoY on daily data", () => {
  const pts = processFred(fixture("fred_DGS10.csv"), "yoy_change");
  assert.ok(pts.length >= 4 && pts.length <= 5, String(pts.length));
  assert.equal(new Set(pts.map(p => isoWeekKey(p.date))).size, pts.length);
  const level = processFred(fixture("fred_DGS10.csv"), "level");
  assert.ok(level.every(p => p.date >= "2019-01-01"));
});

test("FRED fetcher builds the CSV URL from config and returns a series page as source", async () => {
  const get = fakeGet([["fredgraph.csv?id=UNRATE", fixture("fred_UNRATE.csv")]]);
  const out = await fetchFred(makeIndicator({ method: "fred", config: { seriesId: "UNRATE" } }), { get });
  assert.equal(out.sourceUrl, "https://fred.stlouisfed.org/series/UNRATE");
  assert.ok(out.points.length > 50);
  await assert.rejects(fetchFred(makeIndicator({ method: "fred" }), { get }), /seriesId/);
});

test("Indeed: aggregate total postings, SA vs NSA vs new postings", () => {
  const text = fixture("indeed_aggregate_US.csv");
  const sa = parseIndeedCsv(text, { category: "total" });
  const nsa = parseIndeedCsv(text, { category: "total", seasonal: "NSA" });
  const fresh = parseIndeedCsv(text, { category: "total", variable: "new" });
  assert.deepEqual(sa[0], { date: "2020-02-01", value: 100 });
  assert.equal(sa.length, nsa.length);
  assert.notDeepEqual(sa.map(p => p.value), nsa.map(p => p.value));
  assert.notDeepEqual(sa.map(p => p.value), fresh.map(p => p.value));
});

test("Indeed: daily → weekly, and YoY against the nearest day a year earlier", () => {
  const weekly = processIndeed(fixture("indeed_aggregate_US.csv"), { category: "total" }, "level");
  assert.equal(new Set(weekly.map(p => isoWeekKey(p.date))).size, weekly.length);
  assert.equal(weekly[0].date, "2020-02-02"); // Sat 1 + Sun 2 Feb share ISO week 5 → last obs kept
  const yoy = processIndeed(fixture("indeed_aggregate_US.csv"), { category: "total" }, "yoy_pct");
  assert.ok(yoy.length > 0 && yoy.every(p => p.date >= "2021-02-01" && p.date < "2021-04-01"));
});

test("Indeed: sector match is exact (case-insensitive), handles quoted names, rejects unknown", () => {
  const text = fixture("indeed_sector_US.csv");
  const sw = parseIndeedCsv(text, { category: "Software Development" });
  assert.equal(sw[0].date, "2020-02-01");
  assert.ok(sw.length >= 28);
  const it = parseIndeedCsv(text, { category: "it infrastructure, operations & support" });
  assert.equal(it.length, sw.length);
  assert.throws(() => parseIndeedCsv(text, { category: "Software" }), /not found\. Available: .*Software Development/);
});

test("Indeed fetcher picks the sector or aggregate file", async () => {
  const get = fakeGet([["job_postings_by_sector_US.csv", fixture("indeed_sector_US.csv")], ["aggregate_job_postings_US.csv", fixture("indeed_aggregate_US.csv")]]);
  const sw = await fetchIndeed(makeIndicator({ method: "indeed", config: { category: "Software Development", start: "2020-01-01" } }), { get });
  const tot = await fetchIndeed(makeIndicator({ method: "indeed", config: { category: "total", start: "2020-01-01" } }), { get });
  assert.ok(sw.points.length > 3 && tot.points.length > 3);
  assert.match(get.calls[0], /job_postings_by_sector_US\.csv$/);
  assert.match(get.calls[1], /aggregate_job_postings_US\.csv$/);
  assert.equal(sw.sourceUrl, "https://github.com/hiring-lab/job_postings_tracker");
});

test("Zillow ZORI: wide CSV → month-start points; YoY; unknown region suggests matches", () => {
  const text = fixture("zori_metro.csv");
  const sf = parseZoriCsv(text, "San Francisco, CA");
  assert.equal(sf[0].date, "2015-01-01");
  assert.ok(sf.every(p => p.date.endsWith("-01")));
  assert.ok(sf.every(p => p.value > 1000 && p.value < 10000));
  const yoy = processZillow(text, "San Francisco, CA", "yoy_pct");
  assert.equal(yoy[0].date, "2019-01-01");
  const lvl = new Map(sf.map(p => [p.date, p.value]));
  const expect = (lvl.get("2019-01-01")! / lvl.get("2018-01-01")! - 1) * 100;
  assert.ok(Math.abs(yoy[0].value - expect) < 1e-3);
  assert.throws(() => parseZoriCsv(text, "San Francisco"), /did you mean: San Francisco, CA/);
});

test("Zillow fetcher uses the configured region", async () => {
  const get = fakeGet([["zori", fixture("zori_metro.csv")]]);
  const out = await fetchZillow(makeIndicator({ method: "zillow", config: { regionName: "New York, NY" } }), { get });
  assert.ok(out.points.length > 12 && out.points[0].date === "2019-01-01");
});
