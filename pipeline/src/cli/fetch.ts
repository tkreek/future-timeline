/**
 * npm run fetch [-- --only=<indicatorId>[,<id>...]] [--skip-markets] [--skip-indicators] [--dry-run]
 * Structured fetchers → data/indicators/<id>.json, then market quotes → data/markets/{latest.json,history.jsonl}.
 * Exit 1 only if every attempted fetch failed.
 */
import fs from "node:fs";
import { loadIndicators, loadQuestions, P } from "../../../core/src/index.ts";
import { runIndicators } from "../indicators.ts";
import type { IndicatorResult } from "../indicators.ts";
import { runMarkets } from "../markets/index.ts";
import type { MarketResult } from "../markets/index.ts";
import { parseArgs, table } from "../lib/args.ts";
import { errMsg } from "../lib/http.ts";

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  console.log("usage: npm run fetch -- [--only=id1,id2] [--skip-markets] [--skip-indicators] [--dry-run]");
  process.exit(0);
}
const dryRun = !!args["dry-run"];
const only = typeof args.only === "string" ? args.only.split(",").map(s => s.trim()).filter(Boolean) : undefined;
const log = (s: string) => console.error(s);
const now = new Date().toISOString();
const t0 = Date.now();

let indResults: IndicatorResult[] = [];
let mktResults: MarketResult[] = [];
let loadFailures = 0;

if (!args["skip-indicators"]) {
  if (!fs.existsSync(P.model("indicators.yaml"))) log("info: model/indicators.yaml not found; skipping indicators");
  else {
    try {
      indResults = await runIndicators(loadIndicators(), { only, dryRun, now, log });
    } catch (e) { loadFailures++; log(`error: could not load indicators: ${errMsg(e)}`); }
  }
}
if (!args["skip-markets"]) {
  if (!fs.existsSync(P.model("questions.yaml"))) log("info: model/questions.yaml not found; skipping markets");
  else {
    try {
      mktResults = await runMarkets(loadQuestions(), { dryRun, now, log });
    } catch (e) { loadFailures++; log(`error: could not load questions: ${errMsg(e)}`); }
  }
}

const fmtVal = (v?: number) => (v === undefined ? "" : Number.isInteger(v) ? String(v) : v.toFixed(Math.abs(v) >= 100 ? 1 : 3));
if (indResults.length) {
  console.log(`\nIndicators${dryRun ? " (dry run, nothing written)" : ""}`);
  console.log(table(["id", "method", "status", "pts", "latest", "value", "+new", "~rev", "manual", "note"],
    indResults.map(r => [r.id, r.method, r.status, r.points, r.latest?.date, fmtVal(r.latest?.value), r.added, r.changed, r.manualKept, r.message])));
}
if (mktResults.length) {
  console.log(`\nMarkets${dryRun ? " (dry run, nothing written)" : ""}`);
  console.log(table(["question", "platform", "ref", "status", "p", "volume", "note"],
    mktResults.map(r => [r.questionId, r.platform, r.ref, r.status, r.p?.toFixed(3), r.volume !== undefined ? Math.round(r.volume) : undefined, r.message])));
}
const count = (rs: { status: string }[], s: string) => rs.filter(r => r.status === s).length;
const all = [...indResults, ...mktResults];
const ok = count(all, "ok"), failed = count(all, "failed");
console.log(`\nSummary: indicators ok ${count(indResults, "ok")}/failed ${count(indResults, "failed")}/skipped ${count(indResults, "skipped")}; ` +
  `markets ok ${count(mktResults, "ok")}/failed ${count(mktResults, "failed")}/skipped ${count(mktResults, "skipped")}; ${((Date.now() - t0) / 1000).toFixed(1)}s`);
if ((ok === 0 && failed > 0) || (ok === 0 && loadFailures > 0)) process.exit(1);
