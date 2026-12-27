import { appendJsonl, MarketQuote, P, parseWith, readJson, writeJson } from "../../../core/src/index.ts";
import type { Question } from "../../../core/src/index.ts";
import { errMsg, getText, mapLimit } from "../lib/http.ts";
import type { GetText } from "../lib/http.ts";
import { quoteKalshi } from "./kalshi.ts";
import { quoteManifold } from "./manifold.ts";
import { quoteMetaculus } from "./metaculus.ts";
import { quotePolymarket } from "./polymarket.ts";
import { SkipQuote } from "./types.ts";
import type { Quoter } from "./types.ts";

export const QUOTERS: Record<string, Quoter> = {
  manifold: quoteManifold, polymarket: quotePolymarket, kalshi: quoteKalshi, metaculus: quoteMetaculus,
};

export interface MarketResult {
  questionId: string; platform: string; ref: string; status: "ok" | "skipped" | "failed";
  p?: number; volume?: number; message?: string;
}
export interface RunMarketOptions { dryRun?: boolean; get?: GetText; now?: string; concurrency?: number; log?: (s: string) => void }
export interface MarketsFile { fetchedAt: string; quotes: MarketQuote[] }

const key = (q: { questionId: string; platform: string; ref: string }) => `${q.questionId}|${q.platform}|${q.ref}`;

/**
 * Quote every `markets[]` entry of every question. Writes data/markets/latest.json (fresh quotes, plus the
 * previous quote for any market that failed this run so the site doesn't lose it — its old fetchedAt shows
 * staleness) and appends fresh quotes to data/markets/history.jsonl.
 */
export async function runMarkets(questions: Question[], opts: RunMarketOptions = {}): Promise<MarketResult[]> {
  const log = opts.log ?? (() => {});
  const now = opts.now ?? new Date().toISOString();
  const get = opts.get ?? getText;
  const jobs = questions.flatMap(q => q.markets.map(m => ({ question: q, m })));
  const fresh: MarketQuote[] = [];
  const results = await mapLimit(jobs, opts.concurrency ?? 4, async ({ question, m }): Promise<MarketResult> => {
    const base = { questionId: question.id, platform: m.platform, ref: m.ref };
    const quoter = QUOTERS[m.platform];
    if (!quoter) return { ...base, status: "skipped", message: `platform ${m.platform} not supported` };
    try {
      const price = await quoter(m.ref, get);
      const quote = parseWith(MarketQuote, {
        ...base, url: m.url, p: Math.round(price.p * 10_000) / 10_000, fetchedAt: now,
        ...(price.volume !== undefined ? { volume: Math.round(price.volume * 100) / 100 } : {}),
      }, `quote ${key(base)}`);
      fresh.push(quote);
      return { ...base, status: "ok", p: quote.p, volume: quote.volume, message: price.note };
    } catch (e) {
      if (e instanceof SkipQuote) { log(`info: ${key(base)}: ${e.message}`); return { ...base, status: "skipped", message: e.message }; }
      log(`error: ${key(base)}: ${errMsg(e)}`);
      return { ...base, status: "failed", message: errMsg(e) };
    }
  });

  if (!opts.dryRun && jobs.length) {
    const latestFile = P.data("markets", "latest.json");
    const prev = readJson<MarketsFile>(latestFile, { fetchedAt: new Date(0).toISOString(), quotes: [] });
    const wanted = new Set(jobs.map(j => key({ questionId: j.question.id, platform: j.m.platform, ref: j.m.ref })));
    const freshKeys = new Set(fresh.map(key));
    const carried = (prev.quotes ?? []).filter(q => wanted.has(key(q)) && !freshKeys.has(key(q)));
    const order = new Map(jobs.map((j, i) => [key({ questionId: j.question.id, platform: j.m.platform, ref: j.m.ref }), i]));
    const quotes = [...fresh, ...carried].sort((a, b) => (order.get(key(a)) ?? 0) - (order.get(key(b)) ?? 0));
    writeJson(latestFile, { fetchedAt: now, quotes });
    appendJsonl(P.data("markets", "history.jsonl"), fresh.sort((a, b) => (order.get(key(a)) ?? 0) - (order.get(key(b)) ?? 0)));
  }
  return results;
}
