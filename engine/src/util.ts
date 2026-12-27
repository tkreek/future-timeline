/** Small numeric + date helpers shared by the engine. Pure, no I/O. */
import { SCENARIO_IDS } from "../../core/src/schema.ts";
import type { ScenarioId, ScenarioProbs } from "../../core/src/schema.ts";

export const SIDS: readonly ScenarioId[] = SCENARIO_IDS;
export const LOG_SQRT_2PI = 0.5 * Math.log(2 * Math.PI);

/** log N(x; mu, sigma) */
export function logNormalPdf(x: number, mu: number, sigma: number): number {
  const z = (x - mu) / sigma;
  return -0.5 * z * z - Math.log(sigma) - LOG_SQRT_2PI;
}

export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
export const logit = (p: number) => Math.log(p / (1 - p));
export const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

export function logSumExp(xs: number[]): number {
  const m = Math.max(...xs);
  if (!Number.isFinite(m)) return m;
  return m + Math.log(xs.reduce((s, x) => s + Math.exp(x - m), 0));
}

export function mapProbs(f: (s: ScenarioId) => number): ScenarioProbs {
  return { steady: f("steady"), acceleration: f("acceleration"), turbulence: f("turbulence") };
}

export function normalize(p: ScenarioProbs): ScenarioProbs {
  const t = SIDS.reduce((s, k) => s + p[k], 0);
  if (!(t > 0)) throw new Error("cannot normalize a zero distribution");
  return mapProbs(s => p[s] / t);
}

export function round(x: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}

/** Round a distribution to `digits` decimals, pushing the rounding residual onto the largest entry so it still sums to 1. */
export function roundDist(p: ScenarioProbs, digits = 6): ScenarioProbs {
  const r = mapProbs(s => round(p[s], digits));
  const resid = round(1 - SIDS.reduce((a, s) => a + r[s], 0), digits);
  if (resid !== 0) {
    const top = SIDS.reduce((a, s) => (r[s] > r[a] ? s : a), SIDS[0]);
    r[top] = round(r[top] + resid, digits);
  }
  return r;
}

export function fmtPct(p: number, digits = 1): string { return `${(p * 100).toFixed(digits)}%`; }
export function fmtPp(d: number): string { const v = d * 100; return `${v >= 0 ? "+" : ""}${v.toFixed(1)}pp`; }

// ───────────── dates (all YYYY-MM-DD, treated as UTC calendar days) ─────────────

export function dayNumber(iso: string): number { return Date.parse(`${iso}T00:00:00Z`) / 86_400_000; }
export function daysBetween(a: string, b: string): number { return dayNumber(b) - dayNumber(a); }
export function addDays(iso: string, n: number): string {
  return new Date((dayNumber(iso) + n) * 86_400_000).toISOString().slice(0, 10);
}
/** Today's date in the machine's local timezone. */
export function todayLocal(): string { return new Date().toLocaleDateString("en-CA"); }

/** ISO-8601 week label, e.g. "2027-W01". */
export function isoWeek(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  const dow = d.getUTCDay() || 7;           // Mon=1..Sun=7
  d.setUTCDate(d.getUTCDate() + 4 - dow);   // Thursday of this week decides the year
  const year = d.getUTCFullYear();
  const week = Math.ceil(((d.getTime() - Date.UTC(year, 0, 1)) / 86_400_000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, "0")}`;
}

// ───────────── CLI args ─────────────

export type Args = { flags: Record<string, string | boolean> };
/** Parses `--key value`, `--key=value` and boolean `--flag`. */
export function parseArgs(argv: string[], booleans: string[] = []): Args {
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) throw new Error(`unexpected argument: ${a}`);
    const eq = a.indexOf("=");
    if (eq > 0) { flags[a.slice(2, eq)] = a.slice(eq + 1); continue; }
    const k = a.slice(2);
    if (booleans.includes(k)) flags[k] = true;
    else {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith("--")) throw new Error(`--${k} needs a value`);
      flags[k] = v; i++;
    }
  }
  return { flags };
}
export function flagDate(args: Args): string {
  const d = args.flags.date;
  if (d === undefined) return todayLocal();
  if (typeof d !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d))) throw new Error(`--date must be YYYY-MM-DD, got ${d}`);
  return d;
}
export function flagNumber(args: Args, key: string, dflt: number): number {
  const v = args.flags[key];
  if (v === undefined) return dflt;
  const n = Number(v);
  if (typeof v !== "string" || !Number.isFinite(n)) throw new Error(`--${key} must be a number`);
  return n;
}
