import type { GetText } from "../lib/http.ts";

/** A platform's current YES probability for one market. */
export interface MarketPrice { p: number; volume?: number; note?: string }
export type Quoter = (ref: string, get?: GetText) => Promise<MarketPrice>;

/** Thrown when a market can't be quoted for an expected reason (auth, hidden CP); reported as skipped, not failed. */
export class SkipQuote extends Error {}

export function num(v: unknown): number | undefined {
  if (v === null || v === undefined || v === "") return undefined;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : undefined;
}
export function clampProb(p: number): number { return Math.min(1, Math.max(0, p)); }
/** Last non-empty path segment of a URL, or the ref itself if it isn't a URL. */
export function lastSegment(ref: string): string {
  if (!/^https?:\/\//.test(ref)) return ref.trim();
  const u = new URL(ref);
  return u.pathname.split("/").filter(Boolean).pop() ?? ref;
}

/**
 * Optional answer selector after "#": "<ref>#<answer>" picks an answer of a multi-outcome market
 * (Manifold MULTIPLE_CHOICE, Metaculus group). "a|b" sums several answers (e.g. "#30-39|40+").
 */
export function splitSelector(ref: string): { base: string; selectors: string[] } {
  const i = ref.indexOf("#");
  if (i < 0) return { base: ref.trim(), selectors: [] };
  return { base: ref.slice(0, i).trim(), selectors: ref.slice(i + 1).split("|").map(s => { try { return decodeURIComponent(s).trim(); } catch { return s.trim(); } }).filter(Boolean) };
}
/** Match a selector against options by exact id, then case-insensitive exact label. */
export function pickOptions<T>(options: T[], selectors: string[], id: (o: T) => string, label: (o: T) => string): T[] {
  return selectors.map(sel => {
    const hit = options.find(o => id(o) === sel) ?? options.find(o => label(o).toLowerCase() === sel.toLowerCase());
    if (!hit) throw new Error(`no answer "${sel}"; options: ${options.map(o => `${label(o)} [${id(o)}]`).join(" | ")}`);
    return hit;
  });
}
