/**
 * Question forecasts (PLAN §2.2):
 *   base    = Σ_s P(s) · P(yes | s)
 *   p       = sigmoid(logit(base) + adjustment)     (adjustment is a cumulative log-odds shift)
 *   clamped to [0.01, 0.99]. Resolved questions are 1 / 0; annulled questions have no forecast (null).
 */
import type { Question, ScenarioProbs } from "../../core/src/schema.ts";
import { SIDS, clamp, logit, round, sigmoid } from "./util.ts";

export const P_MIN = 0.01, P_MAX = 0.99;

export function mixtureProbability(probs: ScenarioProbs, pGiven: ScenarioProbs): number {
  return SIDS.reduce((a, s) => a + probs[s] * pGiven[s], 0);
}

export function applyAdjustment(base: number, adjustment: number): number {
  const b = clamp(base, 1e-9, 1 - 1e-9);   // keep logit finite
  return clamp(sigmoid(logit(b) + adjustment), P_MIN, P_MAX);
}

/** Open-question probability from scenario probabilities (ignores status). Rounded to 4 decimals. */
export function openProbability(q: Pick<Question, "pGivenScenario" | "adjustment">, probs: ScenarioProbs): number {
  return round(applyAdjustment(mixtureProbability(probs, q.pGivenScenario), q.adjustment ?? 0), 4);
}

/** Probability honoring status: resolved → 1/0, annulled → null. */
export function questionProbability(q: Question, probs: ScenarioProbs): number | null {
  if (q.status === "resolved_yes") return 1;
  if (q.status === "resolved_no") return 0;
  if (q.status === "annulled") return null;
  return openProbability(q, probs);
}
