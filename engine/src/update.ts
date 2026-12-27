/**
 * Tempered Bayesian scenario update (PLAN §2.1).
 *
 *   logL_s(i)  = log Normal(x_i; μ_s(t_i), σ_s(t_i))          (computation space, see bands.ts)
 *   post_s     ∝ prior_s · exp( Σ_i w_i · τ · logL_s(i) )
 *   then constrain: post_s ≥ floor, |post_s − prior_s| ≤ cap, Σ post_s = 1
 *
 * Observation consumption rules (see selectNewObservations):
 * - only observations dated strictly after the indicator's baseline date and on/before the as-of date count;
 * - each (indicatorId, observation date) pair is consumed at most once;
 * - an observation dated on/before an already-consumed observation of the same indicator is stale (a backfill
 *   or revision) and is consumed without effect;
 * - if an indicator has several new observations in one update, only the LATEST is used for the likelihood, and
 *   the older ones are consumed without effect. Bands are levels, not increments, so the latest observation already
 *   reflects the path so far; using every point would over-weight high-frequency series (a daily series would
 *   get ~7x the influence of a weekly one with the same weight).
 */
import type { Indicator, Observation, ScenarioProbs } from "../../core/src/schema.ts";
import { SIGMA_FLOOR_FRAC, bandStats, toSpace } from "./bands.ts";
import { SIDS, clamp, logNormalPdf, logSumExp, mapProbs, normalize } from "./util.ts";

export type UpdateOptions = { tau: number; floor: number; cap: number; sigmaFloorFrac: number };
export const DEFAULT_OPTIONS: UpdateOptions = { tau: 0.25, floor: 0.03, cap: 0.10, sigmaFloorFrac: SIGMA_FLOOR_FRAC };

type Point = Pick<Observation, "date" | "value">;

export function logLikelihoods(ind: Indicator, obs: Point, floorFrac = SIGMA_FLOOR_FRAC): ScenarioProbs {
  const x = toSpace(ind, obs.value);
  return mapProbs(s => { const b = bandStats(ind, s, obs.date, floorFrac); return logNormalPdf(x, b.mu, b.sigma); });
}

export function zScores(ind: Indicator, obs: Point, floorFrac = SIGMA_FLOOR_FRAC): ScenarioProbs {
  const x = toSpace(ind, obs.value);
  return mapProbs(s => { const b = bandStats(ind, s, obs.date, floorFrac); return (x - b.mu) / b.sigma; });
}

export type LikelihoodItem = { weight: number; logL: ScenarioProbs };

/** Unconstrained tempered posterior. */
export function temperedPosterior(prior: ScenarioProbs, items: LikelihoodItem[], tau: number): ScenarioProbs {
  const logPost = SIDS.map(s => Math.log(Math.max(prior[s], 1e-300)) + items.reduce((a, it) => a + it.weight * tau * it.logL[s], 0));
  const lse = logSumExp(logPost);
  return normalize(mapProbs(s => Math.exp(logPost[SIDS.indexOf(s)] - lse)));
}

/**
 * Find the distribution closest (multiplicatively) to `target` that satisfies p_s ≥ floor, |p_s − prev_s| ≤ cap,
 * Σ p_s = 1. Solves Σ clip(c · target_s, lo_s, hi_s) = 1 for the scalar c by bisection: scenarios that hit a bound
 * are pinned there and the rest are rescaled together, preserving their ratios.
 */
export function constrain(prev: ScenarioProbs, target: ScenarioProbs, opts: Pick<UpdateOptions, "floor" | "cap">): ScenarioProbs {
  const { floor, cap } = opts;
  const lo = mapProbs(s => Math.max(floor, prev[s] - cap));
  const hi = mapProbs(s => Math.max(lo[s], Math.min(1, prev[s] + cap)));
  const sumLo = SIDS.reduce((a, s) => a + lo[s], 0), sumHi = SIDS.reduce((a, s) => a + hi[s], 0);
  if (sumLo > 1 + 1e-9 || sumHi < 1 - 1e-9) throw new Error(`infeasible constraints (floor=${floor}, cap=${cap}) for previous ${JSON.stringify(prev)}`);
  const t = normalize(mapProbs(s => Math.max(target[s], 0)));
  const tt = mapProbs(s => Math.max(t[s], 1e-12));
  const at = (lnC: number) => mapProbs(s => clamp(Math.exp(lnC) * tt[s], lo[s], hi[s]));
  const total = (p: ScenarioProbs) => SIDS.reduce((a, s) => a + p[s], 0);
  let a = -60, b = 60;
  for (let i = 0; i < 200; i++) {
    const m = (a + b) / 2;
    if (total(at(m)) < 1) a = m; else b = m;
  }
  const p = at((a + b) / 2);
  return normalize(p);
}

export function updateScenarios(prior: ScenarioProbs, items: LikelihoodItem[], opts: UpdateOptions): { unconstrained: ScenarioProbs; probs: ScenarioProbs } {
  const unconstrained = temperedPosterior(prior, items, opts.tau);
  return { unconstrained, probs: constrain(prior, unconstrained, opts) };
}

// ───────────── observation selection / consume-once ─────────────

export type ConsumedEntry = { indicatorId: string; date: string; value: number; consumedOn: string; used: boolean };
export type Selection = { indicator: Indicator; use: Observation; skipped: Observation[] };

/** Pick, per indicator, the observation to apply now plus the ones to consume without effect. */
export function selectNewObservations(
  indicators: Indicator[], seriesById: Map<string, Observation[]>, consumed: ConsumedEntry[], asOf: string,
): { selections: Selection[]; staleOnly: { indicatorId: string; obs: Observation[] }[] } {
  const selections: Selection[] = [];
  const staleOnly: { indicatorId: string; obs: Observation[] }[] = [];
  for (const ind of indicators) {
    const done = consumed.filter(c => c.indicatorId === ind.id);
    const doneDates = new Set(done.map(c => c.date));
    const maxDone = done.reduce((m, c) => (c.date > m ? c.date : m), "");
    // Dedupe by date (last record wins), keep only eligible and unconsumed.
    const byDate = new Map<string, Observation>();
    for (const o of seriesById.get(ind.id) ?? []) if (o.date > ind.baseline.date && o.date <= asOf && !doneDates.has(o.date)) byDate.set(o.date, o);
    const fresh = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
    const stale = fresh.filter(o => o.date <= maxDone);
    const live = fresh.filter(o => o.date > maxDone);
    if (live.length) selections.push({ indicator: ind, use: live[live.length - 1], skipped: [...stale, ...live.slice(0, -1)] });
    else if (stale.length) staleOnly.push({ indicatorId: ind.id, obs: stale });
  }
  return { selections, staleOnly };
}
