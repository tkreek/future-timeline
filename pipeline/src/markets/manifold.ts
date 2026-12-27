import { getJson, HttpError } from "../lib/http.ts";
import type { GetText } from "../lib/http.ts";
import { clampProb, lastSegment, num, pickOptions, splitSelector } from "./types.ts";
import type { MarketPrice, Quoter } from "./types.ts";

/**
 * Manifold: GET https://api.manifold.markets/v0/market/<id> or /v0/slug/<slug>.
 * ref: market id (20-char, no dashes), slug, or full manifold.markets URL.
 * Binary markets expose `probability`; resolved markets use `resolution` (YES/NO/MKT + resolutionProbability).
 * MULTIPLE_CHOICE markets need an answer selector: "<id>#NVIDIA" or "<id>#30-39|40+" (summed); each selector
 * matches an answer id or its exact text (case-insensitive).
 */
const API = "https://api.manifold.markets/v0";

export function extractManifold(m: Record<string, unknown>, selectors: string[] = []): MarketPrice {
  const volume = num(m.volume);
  if (m.outcomeType === "MULTIPLE_CHOICE") {
    const answers = (m.answers ?? []) as Record<string, unknown>[];
    if (!selectors.length) {
      throw new Error(`Manifold market is MULTIPLE_CHOICE; use ref "<id>#<answer>" with one of: ${answers.map(a => String(a.text)).join(" | ")}`);
    }
    const picked = pickOptions(answers, selectors, a => String(a.id), a => String(a.text));
    let p = 0;
    for (const a of picked) {
      const r = String(a.resolution ?? "");
      p += r === "YES" ? 1 : r === "NO" ? 0 : (num(a.resolutionProbability) ?? num(a.probability) ?? NaN);
    }
    if (!Number.isFinite(p)) throw new Error("Manifold answer has no probability");
    return { p: clampProb(p), volume, note: picked.map(a => String(a.text)).join(" + ") };
  }
  if (m.outcomeType !== "BINARY" && m.outcomeType !== "PSEUDO_NUMERIC") {
    throw new Error(`Manifold market is ${String(m.outcomeType)}, not BINARY`);
  }
  if (m.isResolved) {
    const r = String(m.resolution ?? "");
    if (r === "YES") return { p: 1, volume, note: "resolved YES" };
    if (r === "NO") return { p: 0, volume, note: "resolved NO" };
    const rp = num(m.resolutionProbability);
    if (r === "MKT" && rp !== undefined) return { p: clampProb(rp), volume, note: "resolved MKT" };
    throw new Error(`Manifold market resolved ${r || "?"}`);
  }
  const p = num(m.probability);
  if (p === undefined) throw new Error("Manifold response has no probability");
  return { p: clampProb(p), volume };
}

export const quoteManifold: Quoter = async (ref: string, get?: GetText) => {
  const { base, selectors } = splitSelector(ref);
  const key = lastSegment(base);
  const looksLikeId = /^[A-Za-z0-9]{10,24}$/.test(key) && !key.includes("-");
  const urls = looksLikeId ? [`${API}/market/${key}`, `${API}/slug/${key}`] : [`${API}/slug/${key}`, `${API}/market/${key}`];
  let last: unknown;
  for (const u of urls) {
    try { return extractManifold(await getJson<Record<string, unknown>>(u, undefined, get), selectors); }
    catch (e) { last = e; if (!(e instanceof HttpError && e.status === 404)) throw e; }
  }
  throw last;
};
