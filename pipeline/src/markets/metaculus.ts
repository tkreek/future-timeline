import { getJson, HttpError } from "../lib/http.ts";
import type { GetText } from "../lib/http.ts";
import { clampProb, num, pickOptions, SkipQuote, splitSelector } from "./types.ts";
import type { MarketPrice, Quoter } from "./types.ts";

/**
 * Metaculus: GET https://www.metaculus.com/api/posts/<postId>/ with `Authorization: Token $METACULUS_TOKEN`.
 * ref: post id ("12345") or a metaculus.com/questions/12345/... URL.
 * Quirk (Dec 2026): anonymous requests succeed but `question.aggregations.recency_weighted.latest` is null,
 * i.e. the community prediction is hidden without a token → reported as skipped.
 * CP = latest.centers[0] (median), falling back to forecast_values[1] / means[0].
 * Group posts need a sub-question selector: "<postId>#<questionId or label>".
 */
const API = "https://www.metaculus.com/api";

export function metaculusPostId(ref: string): string {
  const m = ref.match(/(?:questions|c\/[^/]+)\/(\d+)/) ?? ref.match(/^(\d+)$/);
  if (!m) throw new Error(`can't parse Metaculus post id from "${ref}"`);
  return m[1];
}

export function extractMetaculus(post: Record<string, unknown>, selectors: string[] = []): MarketPrice {
  let q = post.question as Record<string, unknown> | undefined;
  const group = post.group_of_questions as { questions?: Record<string, unknown>[] } | undefined;
  if (!q && group?.questions?.length) {
    const subs = group.questions;
    if (selectors.length !== 1) {
      throw new Error(`Metaculus post is a question group; use ref "<postId>#<subquestion id or label>" with one of: ${subs.map(s => `${String(s.label)} [${String(s.id)}]`).join(" | ")}`);
    }
    q = pickOptions(subs, selectors, s => String(s.id), s => String(s.label ?? ""))[0];
  }
  if (!q) throw new Error("Metaculus post has no question (conditional/notebook posts unsupported)");
  if (q.type !== "binary") throw new Error(`Metaculus question type ${String(q.type)}, not binary`);
  const volume = num(post.nr_forecasters);
  const res = String(q.resolution ?? "").toLowerCase();
  if (res === "yes") return { p: 1, volume, note: "resolved yes" };
  if (res === "no") return { p: 0, volume, note: "resolved no" };
  if (res && res !== "null") throw new Error(`Metaculus question resolved "${res}"`);
  const aggs = (q.aggregations ?? {}) as Record<string, { latest?: Record<string, unknown> | null }>;
  const latest = aggs.recency_weighted?.latest ?? aggs.unweighted?.latest ?? null;
  if (!latest) throw new SkipQuote("community prediction hidden (no METACULUS_TOKEN, or CP not yet revealed)");
  const centers = latest.centers as unknown[] | undefined;
  const fv = latest.forecast_values as unknown[] | undefined;
  const means = latest.means as unknown[] | undefined;
  const p = num(centers?.[0]) ?? num(fv?.[1]) ?? num(means?.[0]);
  if (p === undefined) throw new Error("Metaculus aggregation has no center/forecast value");
  return { p: clampProb(p), volume };
}

export const quoteMetaculus: Quoter = async (ref: string, get?: GetText) => {
  const { base, selectors } = splitSelector(ref);
  const id = metaculusPostId(base);
  const token = process.env.METACULUS_TOKEN;
  const headers: Record<string, string> = token ? { Authorization: `Token ${token}` } : {};
  try {
    return extractMetaculus(await getJson<Record<string, unknown>>(`${API}/posts/${id}/`, { headers }, get), selectors);
  } catch (e) {
    if (e instanceof HttpError && (e.status === 401 || e.status === 403)) throw new SkipQuote(`Metaculus ${e.status} (set METACULUS_TOKEN)`);
    throw e;
  }
};
