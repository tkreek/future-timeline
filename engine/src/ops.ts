/** Higher-level engine operations over an EngineState. Pure (no I/O): the CLIs load, call these, validate, write. */
import type { ForecastPoint, Indicator, Nowcast, Observation, Question, Scenario, ScenarioId, ScenarioProbs, ScenarioSnapshot } from "../../core/src/schema.ts";
import { openProbability } from "./forecast.ts";
import type { EngineState, LatestForecasts } from "./state.ts";
import { DEFAULT_OPTIONS, logLikelihoods, selectNewObservations, updateScenarios, zScores } from "./update.ts";
import type { ConsumedEntry, UpdateOptions } from "./update.ts";
import { SIDS, fmtPct, fmtPp, mapProbs, round, roundDist } from "./util.ts";

export function priorProbs(scenarios: Scenario[]): ScenarioProbs {
  const get = (s: ScenarioId) => {
    const sc = scenarios.find(x => x.id === s);
    if (!sc) throw new Error(`scenario ${s} missing from model/scenarios.yaml`);
    return sc.prior;
  };
  const p = mapProbs(get);
  const total = SIDS.reduce((a, s) => a + p[s], 0);
  if (Math.abs(total - 1) > 1e-6) throw new Error(`scenario priors sum to ${total}, expected 1`);
  return roundDist(p);
}

export function priorSnapshot(scenarios: Scenario[], date: string): ScenarioSnapshot {
  return { date, kind: "prior", probs: priorProbs(scenarios), drivers: [], note: "Lock-date priors from model/scenarios.yaml." };
}

/** The last official snapshot's probabilities (falls back to model priors when history is empty). */
export function officialProbs(state: Pick<EngineState, "history" | "scenarios">): { probs: ScenarioProbs; date: string | null } {
  const last = state.history[state.history.length - 1];
  return last ? { probs: last.probs, date: last.date } : { probs: priorProbs(state.scenarios), date: null };
}

export type AppliedObservation = {
  indicatorId: string; date: string; value: number; weight: number;
  logL: ScenarioProbs;          // raw log-likelihoods
  contribution: ScenarioProbs;  // w·τ·logL, centered across scenarios (centering does not change the posterior)
};

export type UpdatePlan = {
  date: string;
  from: ScenarioProbs;
  unconstrained: ScenarioProbs;
  probs: ScenarioProbs;
  applied: AppliedObservation[];
  newlyConsumed: ConsumedEntry[];
  drivers: ScenarioSnapshot["drivers"];
};

export function planUpdate(state: EngineState, date: string, opts: UpdateOptions = DEFAULT_OPTIONS): UpdatePlan {
  const from = officialProbs(state).probs;
  const { selections, staleOnly } = selectNewObservations(state.indicators, state.series, state.consumed, date);
  const applied: AppliedObservation[] = selections.map(({ indicator, use }) => {
    const logL = logLikelihoods(indicator, use, opts.sigmaFloorFrac);
    const raw = mapProbs(s => indicator.weight * opts.tau * logL[s]);
    const m = SIDS.reduce((a, s) => a + raw[s], 0) / SIDS.length;
    return { indicatorId: indicator.id, date: use.date, value: use.value, weight: indicator.weight, logL, contribution: mapProbs(s => raw[s] - m) };
  });
  const { unconstrained, probs } = updateScenarios(from, applied.map(a => ({ weight: a.weight, logL: a.logL })), opts);
  const entry = (indicatorId: string, o: Observation, used: boolean): ConsumedEntry => ({ indicatorId, date: o.date, value: o.value, consumedOn: date, used });
  const newlyConsumed = [
    ...selections.flatMap(s => [entry(s.indicator.id, s.use, true), ...s.skipped.map(o => entry(s.indicator.id, o, false))]),
    ...staleOnly.flatMap(s => s.obs.map(o => entry(s.indicatorId, o, false))),
  ].sort((a, b) => a.indicatorId.localeCompare(b.indicatorId) || a.date.localeCompare(b.date));
  const drivers = applied.map(a => ({ indicatorId: a.indicatorId, logLikelihoods: mapProbs(s => round(a.contribution[s], 4)) }));
  return { date, from, unconstrained: roundDist(unconstrained), probs: roundDist(probs), applied, newlyConsumed, drivers };
}

export function describeShift(from: ScenarioProbs, to: ScenarioProbs): string {
  return SIDS.map(s => `${s} ${fmtPct(from[s])}→${fmtPct(to[s])} (${fmtPp(to[s] - from[s])})`).join(", ");
}

export function updateNote(plan: UpdatePlan, userNote?: string): string {
  const parts: string[] = [];
  if (userNote) parts.push(userNote);
  if (!plan.applied.length) parts.push("No new indicator observations; probabilities unchanged.");
  else {
    parts.push(`Applied ${plan.applied.length} observation(s): ${plan.applied.map(a => `${a.indicatorId}@${a.date}=${a.value}`).join(", ")}.`);
    const capped = SIDS.some(s => Math.abs(plan.unconstrained[s] - plan.probs[s]) > 1e-6);
    if (capped) parts.push(`Floor/cap binding; unconstrained posterior was ${SIDS.map(s => `${s} ${fmtPct(plan.unconstrained[s])}`).join(", ")}.`);
  }
  const skipped = plan.newlyConsumed.filter(c => !c.used).length;
  if (skipped) parts.push(`${skipped} older/superseded observation(s) consumed without effect.`);
  return parts.join(" ");
}

export function lastPointByQuestion(forecasts: ForecastPoint[]): Map<string, ForecastPoint> {
  const m = new Map<string, ForecastPoint>();
  for (const f of forecasts) m.set(f.questionId, f);
  return m;
}

export function initialForecastPoints(questions: Question[], probs: ScenarioProbs, date: string): ForecastPoint[] {
  return questions.filter(q => q.status === "open").map(q => ({
    date, questionId: q.id, p: openProbability(q, probs), kind: "initial" as const, scenarioProbs: probs,
    adjustment: q.adjustment ?? 0, reason: "Initial forecast: scenario mixture of P(yes | scenario) plus adjustment.", evidence: [],
  }));
}

/**
 * Points appended by an official weekly update:
 * - open questions with history → "weekly"; open questions without history (added since) → "initial";
 * - resolved_yes/no questions without a "resolution" point → one "resolution" point (p = 1 / 0).
 */
export function weeklyForecastPoints(questions: Question[], forecasts: ForecastPoint[], from: ScenarioProbs, to: ScenarioProbs, date: string): ForecastPoint[] {
  const last = lastPointByQuestion(forecasts);
  const out: ForecastPoint[] = [];
  const shift = describeShift(from, to);
  for (const q of questions) {
    if (q.status === "open") {
      const prev = last.get(q.id);
      const p = openProbability(q, to);
      const adj = q.adjustment ?? 0;
      if (!prev) {
        out.push({ date, questionId: q.id, p, kind: "initial", scenarioProbs: to, adjustment: adj, reason: "Initial forecast (question added since the last update): scenario mixture plus adjustment.", evidence: [] });
        continue;
      }
      const bits = [`Scenario-driven: ${prev.p.toFixed(4)}→${p.toFixed(4)} (${fmtPp(p - prev.p)}). Scenarios ${shift}.`];
      if (Math.abs(adj - prev.adjustment) > 1e-9) bits.push(`Adjustment ${prev.adjustment}→${adj} log-odds.`);
      out.push({ date, questionId: q.id, p, kind: "weekly", scenarioProbs: to, adjustment: adj, reason: bits.join(" "), evidence: [] });
    } else if (q.status === "resolved_yes" || q.status === "resolved_no") {
      if (forecasts.some(f => f.questionId === q.id && f.kind === "resolution")) continue;
      const yes = q.status === "resolved_yes";
      out.push({
        date: q.resolvedOn ?? date, questionId: q.id, p: yes ? 1 : 0, kind: "resolution", scenarioProbs: to, adjustment: q.adjustment ?? 0,
        reason: `Resolved ${yes ? "YES" : "NO"}${q.resolutionNote ? `: ${q.resolutionNote}` : "."}`, evidence: [],
      });
    }
  }
  return out;
}

/** latest.json = each non-annulled question's most recent ForecastPoint. */
export function latestFromHistory(questions: Question[], forecasts: ForecastPoint[], date: string): LatestForecasts {
  const last = lastPointByQuestion(forecasts);
  const forecastsOut = questions
    .filter(q => q.status !== "annulled" && last.has(q.id))
    .map(q => ({ id: q.id, p: (last.get(q.id) as ForecastPoint).p }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return { date, forecasts: forecastsOut };
}

export function indicatorStatus(indicators: Indicator[], series: Map<string, Observation[]>, date: string, floorFrac = DEFAULT_OPTIONS.sigmaFloorFrac): Nowcast["indicatorStatus"] {
  return indicators.map(ind => {
    const pts = (series.get(ind.id) ?? []).filter(o => o.date <= date);
    const latest = pts.reduce<Observation | undefined>((m, o) => (!m || o.date >= m.date ? o : m), undefined);
    if (!latest) return { indicatorId: ind.id, zScores: {} };
    const z = zScores(ind, latest, floorFrac);
    const closestScenario = SIDS.reduce((a, s) => (Math.abs(z[s]) < Math.abs(z[a]) ? s : a), SIDS[0]);
    return { indicatorId: ind.id, latest, closestScenario, zScores: mapProbs(s => round(z[s], 3)) };
  });
}

export function buildNowcast(state: EngineState, date: string, generatedAt: string, latest: LatestForecasts | null, opts: UpdateOptions = DEFAULT_OPTIONS): { nowcast: Nowcast; plan: UpdatePlan } {
  const official = officialProbs(state).probs;
  const plan = planUpdate(state, date, opts);
  const latestP = new Map((latest?.forecasts ?? []).map(f => [f.id, f.p]));
  const questions = state.questions.filter(q => q.status === "open").map(q => ({
    id: q.id, official: latestP.get(q.id) ?? openProbability(q, official), provisional: openProbability(q, plan.probs),
  }));
  const nowcast: Nowcast = { date, generatedAt, official, provisional: plan.probs, questions, indicatorStatus: indicatorStatus(state.indicators, state.series, date, opts.sigmaFloorFrac) };
  return { nowcast, plan };
}
