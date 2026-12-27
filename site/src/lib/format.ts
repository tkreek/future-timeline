import { CATEGORIES } from "../../../core/src/schema.ts";

export function pct(p: number | null | undefined, digits = 0): string {
  if (p == null || Number.isNaN(p)) return "–";
  if (p > 0 && p < 0.01) return "<1%";
  if (p < 1 && p > 0.99) return ">99%";
  return `${(p * 100).toFixed(digits)}%`;
}
/** Signed change in percentage points. */
export function pts(d: number | null | undefined, digits = 1): string {
  if (d == null || Number.isNaN(d)) return "–";
  const v = d * 100;
  if (Math.abs(v) < 0.05) return "0.0";
  return `${v > 0 ? "+" : "−"}${Math.abs(v).toFixed(digits)}`;
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function fmtDate(d: string | null | undefined, opts: { year?: boolean } = {}): string {
  if (!d) return "–";
  const [y, m, day] = d.slice(0, 10).split("-").map(Number);
  if (!y || !m) return d;
  const yr = opts.year === false ? "" : `, ${y}`;
  return day ? `${MONTHS[m - 1]} ${day}${yr}` : `${MONTHS[m - 1]} ${y}`;
}
/** Format an observation date by its period: months/quarters as "Feb 2027", others as full dates. */
export function fmtPeriod(d: string | null | undefined, frequency?: string) {
  if (!d) return "–";
  if (frequency === "monthly") return fmtMonth(d);
  if (frequency === "quarterly") { const [y, m] = d.split("-").map(Number); return `Q${Math.floor((m - 1) / 3) + 1} ${y}`; }
  return fmtDate(d);
}
export function fmtMonth(d: string) { const [y, m] = d.split("-").map(Number); return `${MONTHS[m - 1]} ${y}`; }
export function fmtValue(v: number | null | undefined, unit = ""): string {
  if (v == null || Number.isNaN(v)) return "–";
  const a = Math.abs(v);
  const s = a >= 10000 ? Math.round(v).toLocaleString("en-US") : a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : String(+v.toFixed(2));
  if (unit.startsWith("%")) return `${s}%`;
  if (unit.startsWith("$B")) return `$${s}B`;
  return s;
}
export function unitSuffix(unit: string) { return unit.startsWith("%") || unit.startsWith("$B") ? unit.replace(/^(%|\$B)\s*/, "") : unit; }

export const CATEGORY_LABEL: Record<string, string> = {
  capabilities: "Capabilities", labor: "Labor", economy: "Economy & markets", "compute-energy": "Compute & energy",
  adoption: "Adoption", policy: "Policy & geopolitics", society: "Society", housing: "Housing",
};
export const categoryLabel = (c: string) => CATEGORY_LABEL[c] ?? c;
export const CATEGORY_ORDER = [...CATEGORIES] as string[];

export const STATUS_LABEL: Record<string, string> = { open: "Open", resolved_yes: "Resolved Yes", resolved_no: "Resolved No", annulled: "Annulled" };
export const PLATFORM_LABEL: Record<string, string> = { metaculus: "Metaculus", manifold: "Manifold", polymarket: "Polymarket", kalshi: "Kalshi" };

/** Days between two ISO dates (b − a). */
export function daysBetween(a: string, b: string) { return Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000); }
export function relDays(n: number) {
  if (n === 0) return "today";
  if (n === 1) return "tomorrow";
  if (n === -1) return "yesterday";
  return n > 0 ? `in ${n} days` : `${-n} days ago`;
}
/** JSON safe to embed inside a <script type="application/json"> element. */
export function safeJson(v: unknown) { return JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028|\u2029/g, ""); }
