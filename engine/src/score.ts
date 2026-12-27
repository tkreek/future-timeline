/**
 * Scoring (PLAN §2.3). Pure functions; see cli/score.ts for I/O.
 *
 * For each resolved question (resolved_yes → 1, resolved_no → 0; annulled and open are skipped):
 * - Forecast points considered: kind ≠ "resolution", dated strictly before the resolution date
 *   (resolvedOn, else resolution.date). If none are, the first point is used (forecast made on resolution day).
 * - finalP: last such point (same-day points: last in history order wins).
 * - timeAvgBrier: step function — each point's p holds from its date until the next point; averaged per day from
 *   the first point to the resolution date.
 * - no-change baseline: the "initial" point's p held constant (first point if no "initial" exists).
 * - market: the last quote fetched before the resolution date (best comparability tier first, then most recent).
 * - calibration: final forecasts in 10 equal bins.
 * Aggregates: brier.model = mean time-averaged Brier; noChangeBaseline and markets = mean over questions where defined.
 */
import type { ForecastPoint, MarketQuote, Question } from "../../core/src/schema.ts";
import { dayNumber, round } from "./util.ts";

export const brier = (p: number, o: number) => (p - o) ** 2;

export type QuestionScore = {
  id: string; outcome: 0 | 1; finalP: number; finalBrier: number; timeAvgBrier: number;
  initialP: number; noChangeBrier: number; marketP?: number; marketBrier?: number;
};

export function resolutionDate(q: Question): string { return q.resolvedOn ?? q.resolution.date; }
export function outcomeOf(q: Question): 0 | 1 | null {
  return q.status === "resolved_yes" ? 1 : q.status === "resolved_no" ? 0 : null;
}

export function scorePoints(points: ForecastPoint[], resDate: string, outcome: 0 | 1): Omit<QuestionScore, "id" | "outcome"> | null {
  const all = points.filter(p => p.kind !== "resolution");
  if (!all.length) return null;
  const initial = all.find(p => p.kind === "initial") ?? all[0];
  let pts = all.filter(p => p.date < resDate);
  if (!pts.length) pts = [all[0]];
  // Stable sort by date, then collapse same-day points (last wins).
  const byDate = new Map<string, number>();
  for (const p of [...pts].sort((a, b) => a.date.localeCompare(b.date))) byDate.set(p.date, p.p);
  const steps = [...byDate.entries()];
  const finalP = steps[steps.length - 1][1];
  const end = dayNumber(resDate);
  let weighted = 0, days = 0;
  steps.forEach(([d, p], k) => {
    const from = dayNumber(d);
    const to = k + 1 < steps.length ? dayNumber(steps[k + 1][0]) : end;
    const len = Math.max(0, to - from);
    weighted += len * brier(p, outcome); days += len;
  });
  return {
    finalP, finalBrier: brier(finalP, outcome),
    timeAvgBrier: days > 0 ? weighted / days : brier(finalP, outcome),
    initialP: initial.p, noChangeBrier: brier(initial.p, outcome),
  };
}

const TIER: Record<string, number> = { exact: 0, close: 1, loose: 2 };

export function lastMarketQuote(q: Question, quotes: MarketQuote[], resDate: string): MarketQuote | undefined {
  const tier = (m: MarketQuote) => TIER[q.markets.find(r => r.platform === m.platform && r.ref === m.ref)?.comparability ?? ""] ?? 3;
  return quotes
    .filter(m => m.questionId === q.id && m.fetchedAt.slice(0, 10) < resDate)
    .sort((a, b) => tier(a) - tier(b) || b.fetchedAt.localeCompare(a.fetchedAt))[0];
}

export type CalibrationBin = { bin: string; predicted: number; observed: number | null; n: number };
export function calibration(pairs: { p: number; o: number }[], bins = 10): CalibrationBin[] {
  return Array.from({ length: bins }, (_, i) => {
    const lo = i / bins, hi = (i + 1) / bins;
    const inBin = pairs.filter(x => Math.min(bins - 1, Math.floor(x.p * bins)) === i);
    const n = inBin.length;
    return {
      bin: `${lo.toFixed(1)}-${hi.toFixed(1)}`,
      predicted: n ? round(inBin.reduce((a, x) => a + x.p, 0) / n, 4) : round((lo + hi) / 2, 4),
      observed: n ? round(inBin.reduce((a, x) => a + x.o, 0) / n, 4) : null,
      n,
    };
  });
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const r6 = (x: number | null) => (x === null ? null : round(x, 6));

export function buildTrackRecord(questions: Question[], forecasts: ForecastPoint[], quotes: MarketQuote[], generatedAt: string) {
  const scores: QuestionScore[] = [];
  const unscored: string[] = [];
  for (const q of questions) {
    const outcome = outcomeOf(q);
    if (outcome === null) continue;
    const resDate = resolutionDate(q);
    const s = scorePoints(forecasts.filter(f => f.questionId === q.id), resDate, outcome);
    if (!s) { unscored.push(q.id); continue; }
    const mq = lastMarketQuote(q, quotes, resDate);
    scores.push({ id: q.id, outcome, ...s, ...(mq ? { marketP: mq.p, marketBrier: brier(mq.p, outcome) } : {}) });
  }
  const withMarket = scores.filter(s => s.marketBrier !== undefined);
  const record = {
    generatedAt,
    resolvedCount: scores.length,
    brier: {
      model: r6(mean(scores.map(s => s.timeAvgBrier))),
      noChangeBaseline: r6(mean(scores.map(s => s.noChangeBrier))),
      markets: r6(mean(withMarket.map(s => s.marketBrier as number))),
    },
    calibration: calibration(scores.map(s => ({ p: s.finalP, o: s.outcome }))),
    perQuestion: scores.map(s => ({
      id: s.id, outcome: s.outcome, finalP: s.finalP, timeAvgBrier: round(s.timeAvgBrier, 6),
      ...(s.marketP !== undefined ? { marketP: s.marketP } : {}),
    })),
  };
  const extras = {
    finalBrier: r6(mean(scores.map(s => s.finalBrier))),
    modelOnMarketSubset: r6(mean(withMarket.map(s => s.timeAvgBrier))),
    unscored,
  };
  return { record, scores, extras };
}
