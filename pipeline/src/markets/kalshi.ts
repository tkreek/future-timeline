import { getJson, HttpError } from "../lib/http.ts";
import type { GetText } from "../lib/http.ts";
import { clampProb, lastSegment, num } from "./types.ts";
import type { MarketPrice, Quoter } from "./types.ts";

/**
 * Kalshi public market data: GET https://api.elections.kalshi.com/trade-api/v2/markets/<TICKER> → { market }.
 * ref: market ticker (e.g. "KXU3-26DEC-T5.0"). If it's an event ticker with exactly one market, that's used.
 * Quirk: prices are now strings in dollars (`yes_bid_dollars: "0.0900"`); older integer-cent fields
 * (`yes_bid: 9`) are also accepted.
 * Price rule: settled → 1/0; else bid/ask midpoint when the spread is ≤ 10¢; else last trade; else midpoint.
 */
const API = "https://api.elections.kalshi.com/trade-api/v2";

function dollars(m: Record<string, unknown>, field: string): number | undefined {
  const d = num(m[`${field}_dollars`]);
  if (d !== undefined) return d;
  const c = num(m[field]);
  return c === undefined ? undefined : c / 100;
}

export function extractKalshi(m: Record<string, unknown>): MarketPrice {
  const volume = num(m.volume_fp) ?? num(m.volume);
  const result = String(m.result ?? "").toLowerCase();
  if (result === "yes") return { p: 1, volume, note: "settled YES" };
  if (result === "no") return { p: 0, volume, note: "settled NO" };
  const bid = dollars(m, "yes_bid"), ask = dollars(m, "yes_ask"), last = dollars(m, "last_price");
  const haveBook = bid !== undefined && ask !== undefined && ask > 0 && ask >= bid;
  if (haveBook && bid! > 0 && ask! - bid! <= 0.1) return { p: clampProb((bid! + ask!) / 2), volume, note: "mid" };
  if (last !== undefined && last > 0) return { p: clampProb(last), volume, note: "last" };
  if (haveBook) return { p: clampProb((bid! + ask!) / 2), volume, note: "mid (wide)" };
  throw new Error("Kalshi market has no usable price");
}

export const quoteKalshi: Quoter = async (ref: string, get?: GetText) => {
  const ticker = lastSegment(ref).toUpperCase();
  try {
    const j = await getJson<{ market?: Record<string, unknown> }>(`${API}/markets/${encodeURIComponent(ticker)}`, undefined, get);
    if (!j.market) throw new Error("Kalshi response has no market");
    return extractKalshi(j.market);
  } catch (e) {
    if (!(e instanceof HttpError && e.status === 404)) throw e;
    const ev = await getJson<{ markets?: Record<string, unknown>[] }>(`${API}/events/${encodeURIComponent(ticker)}?with_nested_markets=false`, undefined, get)
      .catch(() => { throw new Error(`Kalshi ticker ${ticker} not found`); });
    const ms = ev.markets ?? [];
    if (ms.length === 1) return extractKalshi(ms[0]);
    throw new Error(`Kalshi ${ticker} is an event with ${ms.length} markets; use a market ticker: ${ms.slice(0, 5).map(x => x.ticker).join(", ")}`);
  }
};
