import { parseCsv } from "../lib/csv.ts";
import { prepareSeries, round } from "../lib/series.ts";
import type { RawPoint, Transform } from "../lib/series.ts";
import { configString } from "./types.ts";
import type { Fetcher } from "./types.ts";

/**
 * Zillow Observed Rent Index (ZORI), all homes (SFR + condo + multifamily), smoothed, monthly, metro level.
 * URL found on https://www.zillow.com/research/data/ (Dec 2026).
 * config: { regionName: "San Francisco, CA", url?: "<override CSV url>" }
 * Zillow dates columns are month-end (2026-11-30); we store month-start (2026-11-01) to match FRED.
 */
export const ZORI_METRO_URL = "https://files.zillowstatic.com/research/public_csvs/zori/Metro_zori_uc_sfrcondomfr_sm_month.csv";
export const ZILLOW_RESEARCH_URL = "https://www.zillow.com/research/data/";

export function parseZoriCsv(text: string, regionName: string): RawPoint[] {
  const rows = parseCsv(text);
  const header = rows[0] ?? [];
  const nameIdx = header.indexOf("RegionName");
  if (nameIdx < 0) throw new Error("ZORI CSV lacks RegionName column");
  const want = regionName.toLowerCase().trim();
  const row = rows.find(r => (r[nameIdx] ?? "").toLowerCase().trim() === want);
  if (!row) {
    const near = rows.slice(1).map(r => r[nameIdx]).filter(n => n?.toLowerCase().includes(want.split(",")[0])).slice(0, 8);
    throw new Error(`ZORI region "${regionName}" not found${near.length ? `; did you mean: ${near.join(" | ")}` : ""}`);
  }
  const out: RawPoint[] = [];
  header.forEach((h, i) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(h)) return;
    const raw = row[i]?.trim();
    if (!raw) return;
    const value = Number(raw);
    if (Number.isFinite(value)) out.push({ date: `${h.slice(0, 7)}-01`, value: round(value, 2) });
  });
  return out;
}

export function processZillow(text: string, regionName: string, transform: Transform, start?: string): RawPoint[] {
  return prepareSeries(parseZoriCsv(text, regionName), { transform, start, downsample: "none" });
}

export const fetchZillow: Fetcher = async (ind, ctx) => {
  const regionName = configString(ind, "regionName")!;
  const url = configString(ind, "url", false) ?? ZORI_METRO_URL;
  const text = await ctx.get(url, { timeoutMs: 60_000 });
  const points = processZillow(text, regionName, ind.transform, configString(ind, "start", false));
  if (!points.length) throw new Error(`ZORI ${regionName}: no observations`);
  return { points, sourceUrl: ZILLOW_RESEARCH_URL };
};
