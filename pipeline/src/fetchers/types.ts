import type { Indicator } from "../../../core/src/index.ts";
import type { GetText } from "../lib/http.ts";
import type { RawPoint } from "../lib/series.ts";

export interface FetchContext { get: GetText }
/** What a fetcher returns: already transformed/downsampled points plus a human-facing source URL. */
export interface FetchOutput { points: RawPoint[]; sourceUrl: string; note?: string }
export type Fetcher = (indicator: Indicator, ctx: FetchContext) => Promise<FetchOutput>;

export function configString(ind: Indicator, key: string, required = true): string | undefined {
  const v = ind.source.config?.[key];
  if (typeof v === "string" && v.trim()) return v.trim();
  if (required) throw new Error(`source.config.${key} (string) is required for method "${ind.source.method}"`);
  return undefined;
}
