/**
 * Band interpolation: each scenario's expected 90% interval for an indicator at an arbitrary date.
 *
 * - Anchors = [baseline as a degenerate point band (if it precedes the first checkpoint), ...checkpoints].
 * - Linear interpolation between anchors (by calendar day); clamp to the first anchor before it and to the
 *   last checkpoint after it.
 * - scale: "log" → interpolate ln(low/mid/high) (i.e. geometric interpolation) and evaluate observations in ln space.
 *   Non-positive values are replaced by a small positive epsilon before taking logs (see `logEpsilon`).
 * - μ = mid, σ = (high − low) / 3.29, floored at SIGMA_FLOOR_FRAC × (mean σ across scenarios at the first
 *   checkpoint). Without a floor, dates just after the baseline (where the band collapses to a point) would be
 *   treated as near-certain, and a tiny measurement wiggle would produce enormous likelihood ratios.
 */
import type { BandPoint, Indicator, ScenarioId } from "../../core/src/schema.ts";
import { SIDS, dayNumber } from "./util.ts";

/** 90% interval → σ */
export const Z90_WIDTH = 3.29;
/** σ floor as a fraction of the average first-checkpoint σ (computation space). */
export const SIGMA_FLOOR_FRAC = 0.5;

export type Band = { low: number; mid: number; high: number };
export type BandStats = { mu: number; sigma: number; rawSigma: number; space: "linear" | "log" };

const isLog = (ind: Pick<Indicator, "scale">) => ind.scale === "log";

/** Epsilon used in place of non-positive values on log-scale indicators: 1e-3 × the smallest positive model value, else 1e-9. */
export function logEpsilon(ind: Indicator): number {
  const vals = [ind.baseline.value, ...SIDS.flatMap(s => ind.expectations[s].flatMap(b => [b.low, b.mid, b.high]))].filter(v => v > 0);
  return vals.length ? Math.min(...vals) * 1e-3 : 1e-9;
}

/** Map a natural-unit value into computation space (identity for linear, safe ln for log). */
export function toSpace(ind: Indicator, v: number): number {
  return isLog(ind) ? Math.log(Math.max(v, logEpsilon(ind))) : v;
}
export function fromSpace(ind: Indicator, v: number): number { return isLog(ind) ? Math.exp(v) : v; }

type Anchor = { day: number } & Band;

function anchors(ind: Indicator, s: ScenarioId): Anchor[] {
  const cps = [...ind.expectations[s]].sort((a, b) => a.date.localeCompare(b.date));
  const tx = (b: BandPoint): Anchor => ({ day: dayNumber(b.date), low: toSpace(ind, b.low), mid: toSpace(ind, b.mid), high: toSpace(ind, b.high) });
  const out = cps.map(tx);
  if (ind.baseline.date < cps[0].date) {
    const v = toSpace(ind, ind.baseline.value);
    out.unshift({ day: dayNumber(ind.baseline.date), low: v, mid: v, high: v });
  }
  return out;
}

/** Band at `date` in computation space (ln units for log-scale indicators). */
export function bandInSpace(ind: Indicator, s: ScenarioId, date: string): Band {
  const a = anchors(ind, s);
  const t = dayNumber(date);
  if (t <= a[0].day) return { low: a[0].low, mid: a[0].mid, high: a[0].high };
  const last = a[a.length - 1];
  if (t >= last.day) return { low: last.low, mid: last.mid, high: last.high };
  let i = 0;
  while (a[i + 1].day < t) i++;
  const lo = a[i], hi = a[i + 1];
  const f = hi.day === lo.day ? 1 : (t - lo.day) / (hi.day - lo.day);
  const lerp = (x: number, y: number) => x + f * (y - x);
  return { low: lerp(lo.low, hi.low), mid: lerp(lo.mid, hi.mid), high: lerp(lo.high, hi.high) };
}

/** Band at `date` in the indicator's natural units (geometric interpolation for log scale). */
export function interpolateBand(ind: Indicator, s: ScenarioId, date: string): Band {
  const b = bandInSpace(ind, s, date);
  return { low: fromSpace(ind, b.low), mid: fromSpace(ind, b.mid), high: fromSpace(ind, b.high) };
}

/** σ floor in computation space. */
export function sigmaFloor(ind: Indicator, frac = SIGMA_FLOOR_FRAC): number {
  const firstSigmas = SIDS.map(s => {
    const cp = [...ind.expectations[s]].sort((a, b) => a.date.localeCompare(b.date))[0];
    return (toSpace(ind, cp.high) - toSpace(ind, cp.low)) / Z90_WIDTH;
  });
  const mean = firstSigmas.reduce((a, b) => a + b, 0) / firstSigmas.length;
  if (mean > 0) return frac * mean;
  // Degenerate model (zero-width first bands): fall back to 1% of the baseline magnitude (≈1% relative in log space).
  return isLog(ind) ? 0.01 : Math.max(0.01 * Math.abs(ind.baseline.value), 1e-6);
}

export function bandStats(ind: Indicator, s: ScenarioId, date: string, floorFrac = SIGMA_FLOOR_FRAC): BandStats {
  const b = bandInSpace(ind, s, date);
  const rawSigma = (b.high - b.low) / Z90_WIDTH;
  return { mu: b.mid, rawSigma, sigma: Math.max(rawSigma, sigmaFloor(ind, floorFrac)), space: isLog(ind) ? "log" : "linear" };
}
