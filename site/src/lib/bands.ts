/**
 * Pure helpers for scenario bands and dates. No Vite/Astro imports so the fixture
 * script can run this file directly under Node type stripping.
 */
export const SIDS = ["steady", "acceleration", "turbulence"] as const;
export type SidT = (typeof SIDS)[number];

export interface Band { date: string; low: number; mid: number; high: number }
export interface IndicatorLike {
  scale?: "linear" | "log";
  baseline: { date: string; value: number };
  expectations: Record<SidT, Band[]>;
}

export const DAY = 86_400_000;
export const toTime = (d: string) => Date.parse(d + "T00:00:00Z");
export const toIso = (t: number) => new Date(t).toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => toIso(toTime(d) + n * DAY);

/** Checkpoints for one scenario, prefixed with the baseline (a zero-width band) when it precedes them. */
export function bandPath(ind: IndicatorLike, s: SidT): Band[] {
  const pts = [...(ind.expectations[s] ?? [])].sort((a, b) => a.date.localeCompare(b.date));
  const b = ind.baseline;
  if (b && (!pts.length || b.date < pts[0].date)) {
    pts.unshift({ date: b.date, low: b.value, mid: b.value, high: b.value });
  }
  return pts;
}

/** Interpolate a scenario band at a date (log-space if scale is log). Clamps outside the path. */
export function bandAt(ind: IndicatorLike, s: SidT, date: string): Band | null {
  const path = bandPath(ind, s);
  if (!path.length) return null;
  const log = ind.scale === "log";
  const f = (v: number) => (log ? Math.log(Math.max(v, 1e-12)) : v);
  const g = (v: number) => (log ? Math.exp(v) : v);
  const t = toTime(date);
  if (t <= toTime(path[0].date)) return { ...path[0], date };
  const last = path[path.length - 1];
  if (t >= toTime(last.date)) return { ...last, date };
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], c = path[i];
    const ta = toTime(a.date), tc = toTime(c.date);
    if (t <= tc) {
      const w = (t - ta) / (tc - ta || 1);
      const lerp = (x: number, y: number) => g(f(x) + (f(y) - f(x)) * w);
      return { date, low: lerp(a.low, c.low), mid: lerp(a.mid, c.mid), high: lerp(a.high, c.high) };
    }
  }
  return null;
}

/** z-score of a value against a scenario's band at that date: (x − μ)/σ with σ = (high − low)/3.29. */
export function zScore(ind: IndicatorLike, s: SidT, date: string, value: number): number | null {
  const b = bandAt(ind, s, date);
  if (!b) return null;
  const log = ind.scale === "log";
  const f = (v: number) => (log ? Math.log(Math.max(v, 1e-12)) : v);
  const sigma = Math.max((f(b.high) - f(b.low)) / 3.29, 1e-9);
  return (f(value) - f(b.mid)) / sigma;
}

export function closestScenario(ind: IndicatorLike, date: string, value: number): { scenario: SidT; z: Record<SidT, number> } | null {
  const z = {} as Record<SidT, number>;
  let best: SidT | null = null;
  for (const s of SIDS) {
    const v = zScore(ind, s, date, value);
    if (v == null) return null;
    z[s] = v;
    if (best == null || Math.abs(v) < Math.abs(z[best])) best = s;
  }
  return best ? { scenario: best, z } : null;
}

/** Log-odds shift helper used to reproduce P(yes) = Σ P(s)·p_s, then adjustment. */
export function applyAdjustment(p: number, adj: number): number {
  if (!adj) return p;
  const c = Math.min(Math.max(p, 1e-6), 1 - 1e-6);
  const lo = Math.log(c / (1 - c)) + adj;
  return 1 / (1 + Math.exp(-lo));
}
