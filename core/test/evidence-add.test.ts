import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { evidenceId, canonicalUrl } from "../src/cli/lib.ts";
import { validateRepo } from "../src/cli/validate.ts";
import { makeTree, runCli } from "./helpers.ts";

const draft = (over: Record<string, unknown> = {}) => ({
  date: "2027-01-07", url: "https://www.example.com/news/ai-layoffs/?utm_source=rss#top", title: "Big AI layoffs",
  source: "Example News", summary: "Company X cut 1,000 engineers, citing AI agents.", categories: ["labor"],
  impacts: [{ target: "question:Q001", direction: 1, strength: 2, rationale: "Mid-level engineering cuts at scale." }],
  ...over,
});
const readJsonl = (text: string) => text.split("\n").filter(Boolean).map(l => JSON.parse(l));

test("evidenceId = ev- + sha256(canonical url)[0:12], stable across URL variants", () => {
  const canon = "https://example.com/news/ai-layoffs";
  assert.equal(canonicalUrl("https://www.example.com/news/ai-layoffs/?utm_source=rss#top"), canon);
  const expected = "ev-" + createHash("sha256").update(canon).digest("hex").slice(0, 12);
  for (const u of ["https://www.example.com/news/ai-layoffs/?utm_source=rss#top", "http://EXAMPLE.com/news/ai-layoffs", "https://example.com/news/ai-layoffs/"]) {
    assert.equal(evidenceId(u), expected, u);
  }
  assert.notEqual(evidenceId("https://example.com/news/ai-layoffs?page=2"), expected);
});

test("adds evidence to the month file with id, addedAt, runId", () => {
  const t = makeTree();
  const r = runCli("evidence-add.ts", [], { root: t.root, input: JSON.stringify(draft()), today: "2027-01-08" });
  assert.equal(r.code, 0, r.out);
  const rows = readJsonl(t.read("data/evidence/2027-01.jsonl"));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, evidenceId("https://example.com/news/ai-layoffs"));
  assert.equal(rows[0].runId, "daily-2027-01-08");
  assert.equal(rows[0].url, "https://www.example.com/news/ai-layoffs/");   // tracking params + fragment stripped
  assert.ok(!Number.isNaN(Date.parse(rows[0].addedAt)));
  assert.deepEqual(validateRepo({ root: t.root, today: "2027-01-08", git: false }).errors, []);
});

test("--file, arrays, --run, and month routing by publication date", () => {
  const t = makeTree();
  t.write("drafts.json", [draft({ url: "https://a.example/1" }), draft({ url: "https://a.example/2", date: "2026-12-30" })]);
  const r = runCli("evidence-add.ts", [`--file=${t.root}/drafts.json`, "--run=weekly-2027-W02"], { root: t.root });
  assert.equal(r.code, 0, r.out);
  assert.equal(readJsonl(t.read("data/evidence/2027-01.jsonl"))[0].runId, "weekly-2027-W02");
  assert.equal(readJsonl(t.read("data/evidence/2026-12.jsonl")).length, 1);
});

test("skips duplicates already on disk and within the batch", () => {
  const t = makeTree();
  runCli("evidence-add.ts", [], { root: t.root, input: JSON.stringify(draft()) });
  const r = runCli("evidence-add.ts", [], {
    root: t.root,
    input: JSON.stringify([draft({ url: "http://example.com/news/ai-layoffs" }), draft({ url: "https://b.example/x" }), draft({ url: "https://b.example/x/" })]),
  });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /1 added, 2 duplicate\(s\)/);
  assert.equal(readJsonl(t.read("data/evidence/2027-01.jsonl")).length, 2);
});

test("rejects invalid drafts and unknown targets, still writes the valid ones, exits 1", () => {
  const t = makeTree();
  const r = runCli("evidence-add.ts", [], {
    root: t.root,
    input: JSON.stringify([
      draft({ url: "https://c.example/ok" }),
      draft({ url: "https://c.example/bad-target", impacts: [{ target: "question:Q404", direction: 1, strength: 1, rationale: "x" }] }),
      draft({ url: "https://c.example/bad-strength", impacts: [{ target: "question:Q001", direction: 1, strength: 5, rationale: "x" }] }),
      draft({ url: "https://c.example/no-cat", categories: [] }),
    ]),
  });
  assert.equal(r.code, 1);
  assert.match(r.out, /question:Q404 does not exist/);
  assert.match(r.out, /1 added, 0 duplicate\(s\), 3 rejected/);
  assert.equal(readJsonl(t.read("data/evidence/2027-01.jsonl")).length, 1);
});

test("observation creates a manual point in data/indicators/<id>.json and replaces same-date manual points", () => {
  const t = makeTree();
  const obs = (url: string, value: number) => draft({ url, categories: ["capabilities"], impacts: [], observation: { indicatorId: "metr-time-horizon", date: "2026-12-20", value, note: "Model Z" } });
  let r = runCli("evidence-add.ts", [], { root: t.root, input: JSON.stringify(obs("https://metr.org/blog/z", 14.5)) });
  assert.equal(r.code, 0, r.out);
  let s = JSON.parse(t.read("data/indicators/metr-time-horizon.json"));
  assert.equal(s.id, "metr-time-horizon");
  assert.equal(s.points.length, 1);
  assert.deepEqual({ ...s.points[0], recordedAt: undefined }, { date: "2026-12-20", value: 14.5, source: "https://metr.org/blog/z", note: "Model Z", method: "manual", recordedAt: undefined });
  r = runCli("evidence-add.ts", [], { root: t.root, input: JSON.stringify(obs("https://metr.org/blog/z-corrected", 15)) });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /replaced manual point/);
  s = JSON.parse(t.read("data/indicators/metr-time-horizon.json"));
  assert.equal(s.points.length, 1);
  assert.equal(s.points[0].value, 15);
  assert.deepEqual(validateRepo({ root: t.root, today: "2027-01-08", git: false }).errors, []);
});

test("observation does not overwrite a fetched point and keeps points sorted", () => {
  const t = makeTree();
  t.write("data/indicators/unemployment-rate.json", {
    id: "unemployment-rate", updatedAt: "2027-01-02T00:00:00.000Z",
    points: [{ date: "2026-12-01", value: 4.1, source: "https://fred.stlouisfed.org/series/UNRATE", method: "fetch", recordedAt: "2027-01-02T00:00:00.000Z" }],
  });
  const r = runCli("evidence-add.ts", [], {
    root: t.root,
    input: JSON.stringify([
      draft({ url: "https://bls.example/dec", observation: { indicatorId: "unemployment-rate", date: "2026-12-01", value: 4.2 } }),
      draft({ url: "https://bls.example/nov", observation: { indicatorId: "unemployment-rate", date: "2026-11-01", value: 4.0 } }),
    ]),
  });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /fetched observation already exists/);
  const s = JSON.parse(t.read("data/indicators/unemployment-rate.json"));
  assert.deepEqual(s.points.map((p: { date: string; method: string }) => `${p.date}:${p.method}`), ["2026-11-01:manual", "2026-12-01:fetch"]);
});

test("observation for an unknown indicator or a future period is rejected", () => {
  const t = makeTree();
  const r = runCli("evidence-add.ts", [], {
    root: t.root, today: "2027-01-08",
    input: JSON.stringify([
      draft({ url: "https://x.example/1", observation: { indicatorId: "ghost", date: "2026-12-01", value: 1 } }),
      draft({ url: "https://x.example/2", observation: { indicatorId: "unemployment-rate", date: "2027-02-01", value: 1 } }),
    ]),
  });
  assert.equal(r.code, 1);
  assert.match(r.out, /"ghost" does not exist/);
  assert.match(r.out, /is in the future/);
  assert.equal(t.exists("data/indicators/ghost.json"), false);
});

test("--dry-run writes nothing", () => {
  const t = makeTree();
  const r = runCli("evidence-add.ts", ["--dry-run"], { root: t.root, input: JSON.stringify(draft({ observation: { indicatorId: "unemployment-rate", date: "2026-12-01", value: 4.2 } })) });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /\[dry-run\] ADDED/);
  assert.equal(t.exists("data/evidence/2027-01.jsonl"), false);
  assert.equal(t.exists("data/indicators/unemployment-rate.json"), false);
});

test("empty input is an error", () => {
  const t = makeTree();
  const r = runCli("evidence-add.ts", [], { root: t.root, input: "" });
  assert.equal(r.code, 1);
  assert.match(r.out, /no input/);
});

test("observations[] extension writes several indicators from one source", () => {
  const t = makeTree();
  const r = runCli("evidence-add.ts", [], {
    root: t.root,
    input: JSON.stringify(draft({
      url: "https://release.example/table", impacts: [],
      observations: [
        { indicatorId: "unemployment-rate", date: "2026-12-01", value: 4.2 },
        { indicatorId: "metr-time-horizon", date: "2026-12-20", value: 14 },
      ],
    })),
  });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /2 observation\(s\)/);
  const row = readJsonl(t.read("data/evidence/2027-01.jsonl"))[0];
  assert.equal(row.observation.indicatorId, "unemployment-rate");
  assert.equal(row.observations, undefined);
  assert.equal(JSON.parse(t.read("data/indicators/metr-time-horizon.json")).points[0].source, "https://release.example/table");
  assert.deepEqual(validateRepo({ root: t.root, today: "2027-01-08", git: false }).errors, []);
});
