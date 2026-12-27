import { getJson } from "../lib/http.ts";
import type { GetText } from "../lib/http.ts";
import { clampProb, lastSegment, num } from "./types.ts";
import type { MarketPrice, Quoter } from "./types.ts";

/**
 * Polymarket Gamma API: GET https://gamma-api.polymarket.com/markets?slug=<market-slug>
 * ref: market slug, or a polymarket.com/event/<event>/<market> URL (last segment used). If the slug is an
 * *event* with exactly one market, that market is used. Quirk: `outcomes` and `outcomePrices` are
 * JSON-encoded strings ('["Yes","No"]', '["0.395","0.605"]').
 */
const API = "https://gamma-api.polymarket.com";

function parseList(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (typeof v === "string") { try { const a = JSON.parse(v); return Array.isArray(a) ? a : []; } catch { return []; } }
  return [];
}

export function extractPolymarket(m: Record<string, unknown>): MarketPrice {
  const outcomes = parseList(m.outcomes).map(o => String(o).toLowerCase());
  const prices = parseList(m.outcomePrices).map(num);
  let idx = outcomes.indexOf("yes");
  if (idx < 0) idx = 0;
  const volume = num(m.volumeNum) ?? num(m.volume);
  const p = prices[idx] ?? num(m.lastTradePrice);
  if (p === undefined) throw new Error("Polymarket market has no outcomePrices/lastTradePrice");
  return { p: clampProb(p), volume, ...(m.closed ? { note: "closed" } : {}) };
}

export const quotePolymarket: Quoter = async (ref: string, get?: GetText) => {
  const slug = lastSegment(ref);
  const markets = await getJson<Record<string, unknown>[]>(`${API}/markets?slug=${encodeURIComponent(slug)}`, undefined, get);
  if (Array.isArray(markets) && markets.length) return extractPolymarket(markets[0]);
  const events = await getJson<{ markets?: Record<string, unknown>[] }[]>(`${API}/events?slug=${encodeURIComponent(slug)}`, undefined, get);
  const ms = Array.isArray(events) && events[0]?.markets ? events[0].markets : [];
  if (ms.length === 1) return extractPolymarket(ms[0]);
  if (ms.length > 1) {
    throw new Error(`Polymarket slug "${slug}" is an event with ${ms.length} markets; use a market slug: ${ms.slice(0, 5).map(x => x.slug).join(", ")}`);
  }
  throw new Error(`Polymarket market "${slug}" not found`);
};
