/** Pure time-series helpers shared by all fetchers: transforms, downsampling, date utilities. */
export interface RawPoint { date: string; value: number }
export type Transform = "level" | "yoy_pct" | "yoy_change";

export const DEFAULT_START = "2019-01-01";
const DAY = 86_400_000;

export const toMs = (d: string) => Date.parse(d + "T00:00:00Z");
export const fromMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function sortPoints(points: RawPoint[]): RawPoint[] {
  return [...points].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** Same calendar date one year earlier (Feb 29 → Feb 28). */
export function minusOneYear(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const prev = new Date(Date.UTC(y - 1, m - 1, d));
  if (prev.getUTCMonth() !== m - 1) return fromMs(Date.UTC(y - 1, m, 0)); // rolled over: use last day of month
  return fromMs(prev.getTime());
}

/** Median spacing between consecutive observations, in days. */
export function medianGapDays(points: RawPoint[]): number {
  if (points.length < 2) return Infinity;
  const gaps: number[] = [];
  for (let i = 1; i < points.length; i++) gaps.push((toMs(points[i].date) - toMs(points[i - 1].date)) / DAY);
  gaps.sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)];
}

/**
 * Year-over-year transform. For each point, the base is the observation dated exactly one calendar year
 * earlier (monthly/quarterly/annual series); failing that, the nearest observation to that date within
 * `toleranceDays` (daily/weekly series, where the same weekday rarely lands on the same date).
 * Points without a base are dropped. Input must be sorted.
 */
export function applyTransform(points: RawPoint[], transform: Transform, toleranceDays = 7): RawPoint[] {
  if (transform === "level") return points;
  const byDate = new Map(points.map(p => [p.date, p.value]));
  const times = points.map(p => toMs(p.date));
  const out: RawPoint[] = [];
  for (const p of points) {
    const target = minusOneYear(p.date);
    let base = byDate.get(target);
    if (base === undefined) {
      const t = toMs(target);
      const i = lowerBound(times, t);
      let best = -1, bestGap = Infinity;
      for (const j of [i - 1, i]) {
        if (j < 0 || j >= times.length) continue;
        const gap = Math.abs(times[j] - t) / DAY;
        if (gap < bestGap) { best = j; bestGap = gap; }
      }
      if (best >= 0 && bestGap <= toleranceDays) base = points[best].value;
    }
    if (base === undefined) continue;
    if (transform === "yoy_change") out.push({ date: p.date, value: round(p.value - base, 4) });
    else if (base !== 0) out.push({ date: p.date, value: round((p.value / base - 1) * 100, 4) });
  }
  return out;
}

function lowerBound(arr: number[], x: number): number {
  let lo = 0, hi = arr.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] < x) lo = mid + 1; else hi = mid; }
  return lo;
}

/** ISO-8601 week key, e.g. "2026-W52". */
export function isoWeekKey(date: string): string {
  const d = new Date(toMs(date));
  const dow = d.getUTCDay() || 7;            // Mon=1 … Sun=7
  d.setUTCDate(d.getUTCDate() + 4 - dow);    // Thursday of this ISO week decides the year
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart) / DAY + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** Keep the last observation of each ISO week (dated with that observation's own date). Input sorted. */
export function downsampleWeekly(points: RawPoint[]): RawPoint[] {
  const out: RawPoint[] = [];
  let lastKey = "";
  for (const p of points) {
    const k = isoWeekKey(p.date);
    if (k === lastKey) out[out.length - 1] = p; else { out.push(p); lastKey = k; }
  }
  return out;
}

export interface PrepareOptions { transform?: Transform; start?: string; downsample?: "auto" | "weekly" | "none" }

/**
 * Standard post-processing for every fetcher: sort → transform (on full history, so 2018 data can serve
 * as the YoY base for 2019) → weekly downsample for daily-ish series → drop points before `start`.
 */
export function prepareSeries(points: RawPoint[], opts: PrepareOptions = {}): RawPoint[] {
  const { transform = "level", start = DEFAULT_START, downsample = "auto" } = opts;
  let pts = sortPoints(points.filter(p => Number.isFinite(p.value)));
  const daily = medianGapDays(pts) < 4;
  pts = applyTransform(pts, transform, daily ? 4 : 8);
  if (downsample === "weekly" || (downsample === "auto" && daily)) pts = downsampleWeekly(pts);
  return pts.filter(p => p.date >= start);
}

export function round(x: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}
