import { parseCsv } from "../lib/csv.ts";
import { prepareSeries } from "../lib/series.ts";
import type { RawPoint, Transform } from "../lib/series.ts";
import { configString } from "./types.ts";
import type { Fetcher } from "./types.ts";

/** config: { seriesId: "UNRATE", start?: "2019-01-01" } */
export const fredCsvUrl = (seriesId: string) =>
  `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(seriesId)}`;
export const fredSeriesUrl = (seriesId: string) => `https://fred.stlouisfed.org/series/${encodeURIComponent(seriesId)}`;

/**
 * Parse fredgraph.csv. Header is `observation_date,<ID>` (older exports: `DATE,<ID>`).
 * Missing values are "." (legacy) or empty (current format); both are dropped.
 */
export function parseFredCsv(text: string): RawPoint[] {
  const rows = parseCsv(text);
  if (!rows.length || !/date/i.test(rows[0][0] ?? "")) {
    throw new Error(`unexpected FRED response: ${text.slice(0, 80).replace(/\s+/g, " ")}`);
  }
  const out: RawPoint[] = [];
  for (const r of rows.slice(1)) {
    const date = r[0]?.trim(), raw = r[1]?.trim();
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !raw || raw === ".") continue;
    const value = Number(raw);
    if (Number.isFinite(value)) out.push({ date, value });
  }
  return out;
}

export function processFred(text: string, transform: Transform, start?: string): RawPoint[] {
  return prepareSeries(parseFredCsv(text), { transform, start });
}

export const fetchFred: Fetcher = async (ind, ctx) => {
  const seriesId = configString(ind, "seriesId")!;
  const text = await ctx.get(fredCsvUrl(seriesId));
  const points = processFred(text, ind.transform, configString(ind, "start", false));
  if (!points.length) throw new Error(`FRED ${seriesId}: no observations since start date`);
  return { points, sourceUrl: fredSeriesUrl(seriesId) };
};
