import { parseCsvObjects } from "../lib/csv.ts";
import { prepareSeries } from "../lib/series.ts";
import type { RawPoint, Transform } from "../lib/series.ts";
import { configString } from "./types.ts";
import type { Fetcher } from "./types.ts";

/**
 * Indeed Hiring Lab Job Postings Index (github.com/hiring-lab/job_postings_tracker, CC-BY 4.0).
 * Daily index, Feb 1 2020 = 100, 7-day trailing average, seasonally adjusted.
 *
 * config:
 *   category: "total" | "<exact sector display_name>" e.g. "Software Development", "Data & Analytics",
 *             "IT Infrastructure, Operations & Support" (case-insensitive match)
 *   variable?: "total postings" (default) | "new postings"   (also accepts "total" / "new")
 *   seasonal?: "SA" (default) | "NSA"                         (only the aggregate file has NSA)
 *   country?:  "US" (default) — any folder in the repo (GB, CA, DE, ...)
 */
const RAW = "https://raw.githubusercontent.com/hiring-lab/job_postings_tracker/master";
export const indeedAggregateUrl = (cc = "US") => `${RAW}/${cc}/aggregate_job_postings_${cc}.csv`;
export const indeedSectorUrl = (cc = "US") => `${RAW}/${cc}/job_postings_by_sector_${cc}.csv`;
export const INDEED_REPO_URL = "https://github.com/hiring-lab/job_postings_tracker";

export interface IndeedQuery { category: string; variable?: string; seasonal?: string }

function normVariable(v = "total postings"): string {
  const s = v.toLowerCase().trim();
  return s.endsWith("postings") ? s : `${s} postings`;
}

export function parseIndeedCsv(text: string, q: IndeedQuery): RawPoint[] {
  const rows = parseCsvObjects(text);
  const variable = normVariable(q.variable);
  const isTotal = q.category.toLowerCase() === "total";
  const valueCol = isTotal
    ? (q.seasonal?.toUpperCase() === "NSA" ? "indeed_job_postings_index_NSA" : "indeed_job_postings_index_SA")
    : "indeed_job_postings_index";
  if (rows.length && !(valueCol in rows[0])) throw new Error(`Indeed CSV lacks column ${valueCol}`);
  const cat = q.category.toLowerCase();
  const out: RawPoint[] = [];
  const seenCats = new Set<string>();
  for (const r of rows) {
    if ((r.variable ?? "").toLowerCase() !== variable) continue;
    if (!isTotal) {
      seenCats.add(r.display_name);
      if ((r.display_name ?? "").toLowerCase() !== cat) continue;
    }
    const value = Number(r[valueCol]);
    if (r.date && r[valueCol] !== "" && Number.isFinite(value)) out.push({ date: r.date, value });
  }
  if (!out.length && !isTotal && seenCats.size && ![...seenCats].some(c => c?.toLowerCase() === cat)) {
    throw new Error(`Indeed category "${q.category}" not found. Available: ${[...seenCats].sort().join(" | ")}`);
  }
  return out;
}

export function processIndeed(text: string, q: IndeedQuery, transform: Transform, start?: string): RawPoint[] {
  return prepareSeries(parseIndeedCsv(text, q), { transform, start, downsample: "weekly" });
}

export const fetchIndeed: Fetcher = async (ind, ctx) => {
  const category = configString(ind, "category")!;
  const cc = (configString(ind, "country", false) ?? "US").toUpperCase();
  const q: IndeedQuery = { category, variable: configString(ind, "variable", false), seasonal: configString(ind, "seasonal", false) };
  const url = category.toLowerCase() === "total" ? indeedAggregateUrl(cc) : indeedSectorUrl(cc);
  const text = await ctx.get(url, { timeoutMs: 60_000 }); // sector file is ~12 MB
  const points = processIndeed(text, q, ind.transform, configString(ind, "start", false));
  if (!points.length) throw new Error(`Indeed ${cc}/${category}: no observations`);
  return { points, sourceUrl: INDEED_REPO_URL };
};
