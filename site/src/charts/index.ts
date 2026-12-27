/**
 * Client-side chart renderer. Each <figure data-chart="type"> carries its data in a
 * <script type="application/json" class="chart-data">. Charts re-render on resize and theme change
 * (colors are read from CSS custom properties, because SVG presentation attributes can't use var()).
 */
import * as Plot from "@observablehq/plot";
import { crosshair, nearestPoint, type PlotLike, type TipRow } from "./tooltip.ts";
import { bandPath, bandAt, type IndicatorLike, type SidT } from "../lib/bands.ts";

const SIDS: SidT[] = ["steady", "acceleration", "turbulence"];
type Colors = Record<SidT | "ink" | "ink2" | "ink3" | "grid" | "axis" | "surface" | "accent", string>;
function colors(): Colors {
  const cs = getComputedStyle(document.documentElement);
  const v = (n: string) => cs.getPropertyValue(n).trim();
  return {
    steady: v("--s-steady"), acceleration: v("--s-acceleration"), turbulence: v("--s-turbulence"),
    ink: v("--ink"), ink2: v("--ink-2"), ink3: v("--ink-3"), grid: v("--grid"), axis: v("--axis"), surface: v("--surface"), accent: v("--accent"),
  };
}

const D = (s: string) => new Date(s.slice(0, 10) + "T00:00:00Z");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtD = (t: number | Date) => { const d = new Date(t); return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`; };
const pct = (p: number | null | undefined) => (p == null ? "–" : p > 0 && p < 0.01 ? "<1%" : p < 1 && p > 0.99 ? ">99%" : `${Math.round(p * 100)}%`);
function fmtV(v: number | null | undefined, unit = "") {
  if (v == null || !Number.isFinite(v)) return "–";
  const a = Math.abs(v);
  const s = a >= 10000 ? Math.round(v).toLocaleString("en-US") : a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : String(+v.toFixed(2));
  return unit.startsWith("%") ? `${s}%` : unit.startsWith("$B") ? `$${s}B` : s;
}
function fmtTick(v: number, unit = "") {
  const a = Math.abs(v);
  const s = a >= 10000 ? (a >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : `${+(v / 1000).toFixed(a >= 1e5 ? 0 : 1)}K`) : Number.isInteger(v) ? v.toLocaleString("en-US") : String(+v.toFixed(2));
  return unit.startsWith("%") ? `${s}%` : unit.startsWith("$B") ? `$${s}B` : s;
}
/** 1-2-5 ticks for a log axis, thinned to at most ~7. */
function logTicks(lo: number, hi: number) {
  const out: number[] = [];
  for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++) for (const m of [1, 2, 5]) { const v = m * 10 ** e; if (v >= lo && v <= hi) out.push(v); }
  if (out.length > 7) return out.filter(v => /^1/.test(String(v)) || (out.length <= 10 && /^[15]/.test(String(v))));
  return out;
}
const SVGNS = "http://www.w3.org/2000/svg";
function svgText(svg: Element, x: number, y: number, parts: { text: string; weight?: number; fill: string }[], anchor = "start", size = 12) {
  const t = document.createElementNS(SVGNS, "text");
  t.setAttribute("x", String(x)); t.setAttribute("y", String(y)); t.setAttribute("dy", "0.35em");
  t.setAttribute("text-anchor", anchor); t.setAttribute("font-size", String(size));
  t.setAttribute("paint-order", "stroke"); t.setAttribute("stroke", colors().surface); t.setAttribute("stroke-width", "3"); t.setAttribute("stroke-linejoin", "round");
  for (const p of parts) {
    const s = document.createElementNS(SVGNS, "tspan");
    s.textContent = p.text; s.setAttribute("fill", p.fill); if (p.weight) s.setAttribute("font-weight", String(p.weight));
    t.append(s);
  }
  svg.append(t);
  return t;
}
/** Place labels at the right edge if they sit far enough apart; small nudges allowed, otherwise skip (legend covers it). */
function endLabels(svg: Element, items: { y: number; parts: { text: string; weight?: number; fill: string }[] }[], x: number, minGap = 15) {
  const sorted = [...items].sort((a, b) => a.y - b.y);
  const placed = sorted.map(s => ({ ...s, py: s.y }));
  for (let i = 1; i < placed.length; i++) if (placed[i].py - placed[i - 1].py < minGap) placed[i].py = placed[i - 1].py + minGap;
  if (placed.some(p => Math.abs(p.py - p.y) > 9)) return false;
  for (const p of placed) svgText(svg, x, p.py, p.parts);
  return true;
}
function baseStyle(C: Colors) {
  return { color: C.ink2, fontSize: "12px", fontFamily: "inherit", background: "transparent", overflow: "visible" } as Record<string, string>;
}
function empty(host: HTMLElement, msg: string) {
  const d = document.createElement("div"); d.className = "chart-empty"; d.textContent = msg; host.style.minHeight = "0"; host.append(d);
}

// ───────────────────────── scenario probabilities over time ─────────────────────────
interface ScenarioData {
  rows: ({ date: string; kind: string; note: string } & Record<SidT, number>)[];
  nowcast: ({ date: string } & Record<SidT, number>) | null;
  names: Record<SidT, string>;
  short?: Record<SidT, string>;
  emphasis?: SidT | null;
  height?: number;
}
function scenarioHistory(host: HTMLElement, d: ScenarioData, C: Colors) {
  if (!d.rows.length) return empty(host, "No scenario history yet. The first weekly update will appear here.");
  const width = host.clientWidth;
  const narrow = width < 520;
  const last = d.rows[d.rows.length - 1];
  const allVals = d.rows.flatMap(r => SIDS.map(s => r[s])).concat(d.nowcast ? SIDS.map(s => d.nowcast![s]) : []);
  const ymax = Math.min(1, Math.ceil((Math.max(...allVals) + 0.06) * 10) / 10);
  const color = (s: SidT) => (d.emphasis && s !== d.emphasis ? C.ink3 : C[s]);
  if (d.rows.length === 1 && !d.nowcast) {
    // A single date describes a distribution, not a trend.
    host.style.minHeight = "0";
    const bar = document.createElement("div");
    bar.className = "segbar thin snapshot";
    for (const id of SIDS) {
      const part = document.createElement("span");
      part.className = `seg s-${id}`;
      part.style.flex = String(last[id]);
      part.tabIndex = 0;
      part.dataset.tip = `${fmtD(D(last.date))};;${pct(last[id])}|${d.names[id]}`;
      part.setAttribute("aria-label", `${d.names[id]} ${pct(last[id])}`);
      bar.append(part);
    }
    host.append(bar);
    return;
  }
  const order = d.emphasis ? [...SIDS.filter(s => s !== d.emphasis), d.emphasis] : SIDS;
  const marks: Plot.Markish[] = [Plot.gridY({ stroke: C.grid, strokeOpacity: 1, ticks: 5 }), Plot.ruleY([0], { stroke: C.axis })];
  for (const s of order) {
    const pts = d.rows.map(r => ({ date: D(r.date), p: r[s] }));
    const w = d.emphasis && s !== d.emphasis ? 1.5 : 2;
    marks.push(Plot.line(pts, { x: "date", y: "p", stroke: color(s), strokeWidth: w, strokeLinejoin: "round", strokeLinecap: "round" }));
    if (d.nowcast) {
      marks.push(Plot.line([{ date: D(last.date), p: last[s] }, { date: D(d.nowcast.date), p: d.nowcast[s] }], { x: "date", y: "p", stroke: color(s), strokeWidth: w, strokeDasharray: "4,3" }));
      marks.push(Plot.dot([{ date: D(d.nowcast.date), p: d.nowcast[s] }], { x: "date", y: "p", r: 4, fill: C.surface, stroke: color(s), strokeWidth: 2 }));
    }
    marks.push(Plot.dot([{ date: D(last.date), p: last[s] }], { x: "date", y: "p", r: 4, fill: color(s), stroke: C.surface, strokeWidth: 2 }));
  }
  const plot = Plot.plot({
    width, height: d.height ?? (narrow ? 260 : 320), marginLeft: 40, marginRight: narrow ? 52 : 130, marginTop: 14, marginBottom: 42,
    x: { type: "utc", label: null, ticks: narrow ? 3 : 6 },
    y: { domain: [0, ymax], label: null, tickFormat: (v: number) => `${Math.round(v * 100)}%`, tickSize: 0, ticks: 5 },
    style: baseStyle(C), marks,
  }) as unknown as PlotLike;
  host.append(plot);
  const x = plot.scale("x")!, y = plot.scale("y")!;
  const endDate = d.nowcast ? d.nowcast.date : last.date;
  const endVals = d.nowcast ?? last;
  endLabels(plot, SIDS.filter(s => !d.emphasis || s === d.emphasis).map(s => ({
    y: y.apply(endVals[s]),
    parts: narrow ? [{ text: pct(endVals[s]), weight: 650, fill: C.ink }] : [{ text: pct(endVals[s]) + " ", weight: 650, fill: C.ink }, { text: (d.short ?? d.names)[s], fill: C.ink2 }],
  })), x.apply(D(endDate)) + 10);
  const xs = d.rows.map(r => D(r.date).getTime()).concat(d.nowcast ? [D(d.nowcast.date).getTime()] : []);
  crosshair(host, plot, xs, (i) => {
    const isNow = !!d.nowcast && i === d.rows.length;
    const r = isNow ? d.nowcast! : d.rows[i];
    const rows: TipRow[] = [...SIDS].sort((a, b) => r[b] - r[a]).map(s => ({ color: C[s], label: d.names[s], value: pct(r[s]), y: r[s], key: isNow ? "dash" : "line" }));
    const kind = isNow ? "Daily preview" : (d.rows[i].kind === "prior" ? "Starting estimate" : d.rows[i].kind === "override" ? "Override" : "Weekly update");
    return { title: `${fmtD(xs[i])} · ${kind}`, rows, note: isNow ? "Not official until the weekly review." : d.rows[i].note || undefined };
  }, { label: "Scenario probabilities over time" });
}

// ───────────────────────── question probability over time ─────────────────────────
interface QuestionData {
  points: { date: string; p: number; kind: string; reason: string }[];
  market: { date: string; p: number }[];
  marketLabel: string;
  evidence: { date: string; title: string; direction: 1 | -1; strength: number }[];
  resolutionDate: string; asOf: string; status: string; provisional: number | null;
}
function stepAt<T extends { t: number; p: number }>(arr: T[], t: number): number | null {
  let v: number | null = null;
  for (const a of arr) { if (a.t <= t) v = a.p; else break; }
  return v;
}
function questionHistory(host: HTMLElement, d: QuestionData, C: Colors) {
  if (!d.points.length) return empty(host, "No forecast history yet. The first weekly review will start the timeline.");
  const width = host.clientWidth, narrow = width < 520;
  const open = d.status === "open";
  const pts = d.points.map(p => ({ ...p, t: D(p.date).getTime() }));
  const lastP = pts[pts.length - 1];
  const asOfT = D(d.asOf).getTime();
  const line = open && asOfT > lastP.t ? [...pts, { ...lastP, t: asOfT, date: d.asOf }] : pts;
  const mk = d.market.map(m => ({ ...m, t: D(m.date).getTime() })).sort((a, b) => a.t - b.t);
  const resT = D(d.resolutionDate).getTime();
  if (pts.length === 1 && mk.length <= 1 && !d.evidence.length && line.length === 1) {
    host.style.minHeight = "0";
    const series = [{ name: "Our forecast", p: lastP.p, color: C.ink, t: lastP.t }];
    if (mk.length) series.push({ name: d.marketLabel, ...mk[0], color: C.ink3 });
    for (const row of series) {
      const track = document.createElement("div");
      track.className = "comparison";
      track.tabIndex = 0;
      track.dataset.tip = `${fmtD(row.t)};;${pct(row.p)}|${row.name}`;
      const label = document.createElement("span");
      label.textContent = row.name;
      const meter = document.createElement("span");
      meter.className = "meter";
      const fill = document.createElement("span");
      fill.style.width = `${row.p * 100}%`;
      fill.style.background = row.color;
      meter.append(fill);
      track.append(label, meter, pct(row.p));
      host.append(track);
    }
    return;
  }
  const x0 = pts[0].t - 3 * 86400000;
  // Show the runway to resolution, but don't let a distant date squash the history into a sliver.
  const span = Math.max(asOfT, lastP.t) - pts[0].t;
  const runway = Math.max(45 * 86400000, span * 0.6);
  const clipped = open && resT > Math.max(asOfT, lastP.t) + runway;
  const x1 = (clipped ? Math.max(asOfT, lastP.t) + runway : Math.max(open ? resT : lastP.t, asOfT, mk.length ? mk[mk.length - 1].t : 0)) + 5 * 86400000;
  const ev = d.evidence.map(e => ({ ...e, t: D(e.date).getTime() })).filter(e => e.t >= pts[0].t && e.t <= x1)
    .map(e => ({ ...e, p: stepAt(line, e.t) ?? lastP.p }));
  const marks: Plot.Markish[] = [
    Plot.gridY({ stroke: C.grid, strokeOpacity: 1, ticks: [0, 0.25, 0.5, 0.75, 1] }),
    Plot.ruleY([0], { stroke: C.axis }),
  ];
  const refs: { t: number; label: string }[] = [];
  if (open && resT <= x1) refs.push({ t: resT, label: `Resolves ${fmtD(resT).replace(/, \d{4}$/, "")}` });
  if (open && asOfT < resT - 20 * 86400000 && asOfT > pts[0].t) refs.push({ t: asOfT, label: "Data cutoff" });
  for (const r of refs) marks.push(Plot.ruleX([new Date(r.t)], { stroke: C.ink2, strokeWidth: 1.5, strokeDasharray: "6,4" }));
  if (mk.length) {
    marks.push(Plot.line(mk.map(m => ({ x: new Date(m.t), y: m.p })), { x: "x", y: "y", stroke: C.ink3, strokeWidth: 1.5, curve: "step-after" }));
    marks.push(Plot.dot([mk[mk.length - 1]].map(m => ({ x: new Date(m.t), y: m.p })), { x: "x", y: "y", r: 3.5, fill: C.ink3, stroke: C.surface, strokeWidth: 2 }));
  }
  marks.push(Plot.line(line.map(p => ({ x: new Date(p.t), y: p.p })), { x: "x", y: "y", stroke: C.ink, strokeWidth: 2, curve: "step-after" }));
  if (ev.length) {
    // Evidence rug along the baseline: ▲ raises, ▼ lowers; size = strength.
    marks.push(Plot.dot(ev.map(e => ({ x: new Date(e.t), y: 0, dir: e.direction, s: e.strength })), {
      x: "x", y: "y", symbol: "triangle", r: (e: { s: number }) => 3.5 + e.s, rotate: (e: { dir: number }) => (e.dir > 0 ? 0 : 180),
      dy: -10, fill: C.ink2, stroke: C.surface, strokeWidth: 1.5,
    } as Plot.DotOptions));
  }
  const endPt = line[line.length - 1];
  marks.push(Plot.dot([{ x: new Date(endPt.t), y: endPt.p }], { x: "x", y: "y", r: 4.5, fill: C.ink, stroke: C.surface, strokeWidth: 2 }));
  const plot = Plot.plot({
    width, height: narrow ? 260 : 320, marginLeft: 40, marginRight: narrow ? 44 : 96, marginTop: narrow && clipped ? 34 : 22, marginBottom: 42,
    x: { type: "utc", domain: [new Date(x0), new Date(x1)], label: null, ticks: narrow ? 3 : 7 },
    y: { domain: [0, 1], label: null, tickFormat: (v: number) => `${Math.round(v * 100)}%`, tickSize: 0, ticks: [0, 0.25, 0.5, 0.75, 1] },
    r: { type: "identity" },
    style: baseStyle(C), marks,
  }) as unknown as PlotLike;
  host.append(plot);
  const x = plot.scale("x")!, y = plot.scale("y")!;
  if (clipped) svgText(plot, width - 4, 8, [{ text: `Resolves ${fmtD(resT)} →`, fill: C.ink2 }], "end", 11);
  for (const r of refs) svgText(plot, x.apply(new Date(r.t)), narrow && clipped ? 21 : 8, [{ text: r.label, fill: C.ink2 }], r.t === resT ? "end" : "middle", 11).setAttribute("dx", r.t === resT ? "-4" : "0");
  const ends = [{ y: y.apply(endPt.p), parts: [{ text: pct(endPt.p), weight: 700, fill: C.ink }, ...(narrow ? [] : [{ text: open ? " Forecast" : " Final", fill: C.ink2 }])] }];
  if (mk.length && !narrow) ends.push({ y: y.apply(mk[mk.length - 1].p), parts: [{ text: pct(mk[mk.length - 1].p), weight: 600, fill: C.ink2 }, { text: " Market", fill: C.ink2 }] });
  const endX = x.apply(new Date(Math.max(endPt.t, mk.length ? mk[mk.length - 1].t : 0))) + 10;
  if (!endLabels(plot, ends, endX, 16)) endLabels(plot, ends.slice(0, 1), endX);
  const xs = [...new Set([...line.map(p => p.t), ...mk.map(m => m.t), ...ev.map(e => e.t)])].sort((a, b) => a - b);
  crosshair(host, plot, xs, (i) => {
    const t = xs[i];
    const p = stepAt(line, t);
    const m = mk.length && t >= mk[0].t ? stepAt(mk, t) : null;
    const rows: TipRow[] = [{ color: C.ink, label: "Our forecast", value: pct(p), y: p }];
    if (m != null) rows.push({ color: C.ink3, label: d.marketLabel, value: pct(m), y: m });
    const note: string[] = [];
    const exact = pts.find(q => q.t === t);
    if (exact && exact.reason) note.push(exact.reason);
    for (const e of ev.filter(e => e.t === t).slice(0, 3)) note.push(`${e.direction > 0 ? "▲" : "▼"} ${e.title}`);
    return { title: fmtD(t), rows, note: note.length ? note : undefined };
  }, { label: "Forecast probability over time" });
}

// ───────────────────────── indicator fan chart ─────────────────────────
interface FanData {
  ind: IndicatorLike & { unit: string; name: string };
  obs: { date: string; value: number; note?: string; method?: string }[];
  asOf: string; names: Record<SidT, string>; short?: Record<SidT, string>; start: string; end: string;
}
function fan(host: HTMLElement, d: FanData, C: Colors) {
  const width = host.clientWidth, narrow = width < 560;
  const log = d.ind.scale === "log";
  const paths = Object.fromEntries(SIDS.map(s => [s, bandPath(d.ind, s).map(b => ({ ...b, t: D(b.date).getTime() }))])) as Record<SidT, (ReturnType<typeof bandPath>[number] & { t: number })[]>;
  if (!SIDS.some(s => paths[s].length)) return empty(host, "No scenario bands defined for this indicator yet.");
  const t0 = D(d.start).getTime(), t1 = D(d.end).getTime();
  const obs = d.obs.map(o => ({ ...o, t: D(o.date).getTime() })).filter(o => o.t >= t0 && o.t <= t1);
  const vals = [...SIDS.flatMap(s => paths[s].flatMap(b => [b.low, b.high])), ...obs.map(o => o.value), d.ind.baseline.value].filter(v => Number.isFinite(v) && (!log || v > 0));
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (log) { lo = lo / 1.12; hi = hi * 1.12; } else { const pad = (hi - lo || Math.abs(hi) || 1) * 0.08; lo -= pad; hi += pad; }
  const yt = log ? logTicks(lo, hi) : 6;
  const marks: Plot.Markish[] = [Plot.gridY({ stroke: C.grid, strokeOpacity: 1, ticks: yt })];
  if (!log && lo < 0 && hi > 0) marks.push(Plot.ruleY([0], { stroke: C.axis }));
  for (const s of SIDS) {
    const p = paths[s].map(b => ({ x: new Date(b.t), low: b.low, mid: b.mid, high: b.high }));
    marks.push(Plot.areaY(p, { className: `range-${s}`, x: "x", y1: "low", y2: "high", fill: C[s], fillOpacity: 0.13 }));
  }
  for (const s of SIDS) {
    const p = paths[s].map(b => ({ x: new Date(b.t), low: b.low, mid: b.mid, high: b.high }));
    marks.push(Plot.line(p, { className: `range-${s}`, x: "x", y: "low", stroke: C[s], strokeWidth: 1, strokeOpacity: 0.5 }));
    marks.push(Plot.line(p, { className: `range-${s}`, x: "x", y: "high", stroke: C[s], strokeWidth: 1, strokeOpacity: 0.5 }));
    marks.push(Plot.line(p, { className: `range-${s}`, x: "x", y: "mid", stroke: C[s], strokeWidth: 1.5 }));
  }
  const asOfT = D(d.asOf).getTime();
  if (asOfT >= t0 && asOfT <= t1) marks.push(Plot.ruleX([new Date(asOfT)], { stroke: C.ink2, strokeWidth: 1.5, strokeDasharray: "6,4" }));
  if (obs.length) {
    marks.push(Plot.line(obs.map(o => ({ x: new Date(o.t), y: o.value })), { x: "x", y: "y", stroke: C.ink, strokeWidth: 2, strokeLinejoin: "round" }));
    const showDots = obs.length <= 40;
    marks.push(Plot.dot((showDots ? obs : obs.slice(-1)).map(o => ({ x: new Date(o.t), y: o.value })), { x: "x", y: "y", r: 4, fill: C.ink, stroke: C.surface, strokeWidth: 2 }));
  }
  const bT = D(d.ind.baseline.date).getTime();
  marks.push(Plot.dot([{ x: new Date(bT), y: d.ind.baseline.value }], { x: "x", y: "y", r: 5, fill: C.surface, stroke: C.ink, strokeWidth: 2 }));
  const yTick = (v: number) => fmtTick(v, d.ind.unit);
  const plot = Plot.plot({
    width, height: narrow ? 300 : 420, marginLeft: 52, marginRight: narrow ? 16 : 100, marginTop: 24, marginBottom: 42,
    x: { type: "utc", domain: [new Date(t0), new Date(t1)], label: null, ticks: narrow ? 3 : 7 },
    y: { type: log ? "log" : "linear", domain: [lo, hi], label: null, tickFormat: yTick, tickSize: 0, ticks: yt },
    style: baseStyle(C), marks,
  }) as unknown as PlotLike;
  host.append(plot);
  const x = plot.scale("x")!, y = plot.scale("y")!;
  if (asOfT >= t0 && asOfT <= t1) svgText(plot, x.apply(new Date(asOfT)), 10, [{ text: "Data cutoff", fill: C.ink2 }], "middle", 11);

  if (!narrow) {
    endLabels(plot, SIDS.filter(s => paths[s].length).map(s => {
      const b = paths[s][paths[s].length - 1];
      return { y: y.apply(b.mid), parts: [{ text: (d.short ?? d.names)[s], fill: C.ink2 }] };
    }), x.apply(new Date(t1)) + 8, 14);
  }
  // Keep the selected range across redraws, including theme switches.
  const keys = Array.from(host.closest("figure")!.querySelectorAll<HTMLButtonElement>("[data-range]"));
  function highlight(selected?: string) {
    for (const key of keys) {
      const id = key.dataset.range;
      key.setAttribute("aria-pressed", String(id === selected));
      for (const mark of plot.querySelectorAll(`.range-${id}`)) {
        mark.setAttribute("opacity", selected && id !== selected ? "0.16" : "1");
      }
    }
  }
  for (const key of keys) {
    key.onclick = () => highlight(key.getAttribute("aria-pressed") === "true" ? undefined : key.dataset.range);
  }
  highlight(keys.find(key => key.getAttribute("aria-pressed") === "true")?.dataset.range);
  // crosshair stops: observations, checkpoints and a monthly grid
  const grid = new Set<number>([...obs.map(o => o.t), ...SIDS.flatMap(s => paths[s].map(b => b.t))].filter(t => t >= t0 && t <= t1));
  for (let dt = new Date(t0); dt.getTime() <= t1; dt = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 1))) grid.add(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), 1));
  const xs = [...grid].filter(t => t >= t0 && t <= t1).sort((a, b) => a - b);
  const firstBand = Math.min(...SIDS.map(s => paths[s][0]?.t ?? Infinity));
  crosshair(host, plot, xs, (i) => {
    const t = xs[i];
    const iso = new Date(t).toISOString().slice(0, 10);
    const o = obs.find(o => o.t === t);
    const rows: TipRow[] = [];
    if (o) rows.push({ color: C.ink, label: o.method === "manual" ? "Actual (manual)" : "Actual", value: fmtV(o.value, d.ind.unit), y: o.value, key: "dot" });
    if (t >= firstBand) for (const s of SIDS) {
      const b = bandAt(d.ind, s, iso);
      if (b) rows.push({ color: C[s], label: `${d.short?.[s] ?? d.names[s]} · 90% range ${fmtV(b.low, d.ind.unit)}–${fmtV(b.high, d.ind.unit)}`, value: fmtV(b.mid, d.ind.unit), y: b.mid });
    }
    if (!rows.length) rows.push({ color: C.ink3, label: "No observation", value: "–" });
    return { title: fmtD(t) + (t === bT ? " · Baseline" : ""), rows, note: o?.note };
  }, { label: `${d.ind.name}: scenario bands and actual observations` });
}

// ───────────────────────── calibration ─────────────────────────
interface CalData { bins: { bin: string; predicted: number; observed: number | null; n: number }[] }
function calibration(host: HTMLElement, d: CalData, C: Colors) {
  const pts = d.bins.filter(b => b.observed != null && b.n > 0);
  const width = Math.min(host.clientWidth, 560);
  const plot = Plot.plot({
    width, height: Math.round(width * 0.82), marginLeft: 44, marginBottom: 40, marginTop: 30, marginRight: 16,
    x: { domain: [0, 1], label: "Forecast probability →", tickFormat: (v: number) => `${Math.round(v * 100)}%`, ticks: 5, labelAnchor: "center" as const },
    y: { domain: [0, 1], label: "↑ Observed frequency", tickFormat: (v: number) => `${Math.round(v * 100)}%`, ticks: 5, tickSize: 0 },
    r: { type: "identity" },
    style: baseStyle(C),
    marks: [
      Plot.gridX({ stroke: C.grid, strokeOpacity: 1, ticks: 5 }), Plot.gridY({ stroke: C.grid, strokeOpacity: 1, ticks: 5 }),
      Plot.line([[0, 0], [1, 1]], { stroke: C.ink2, strokeWidth: 1.5, strokeDasharray: "6,4" }),
      Plot.text([[0.97, 0.97]], { text: () => "Perfect calibration", textAnchor: "end", dy: 12, dx: -4, fill: C.ink2, fontSize: 11, rotate: 0 }),
      Plot.dot(pts, { x: "predicted", y: "observed", r: (b: { n: number }) => Math.min(14, 4 + Math.sqrt(b.n) * 2.5), fill: C.accent, stroke: C.surface, strokeWidth: 2 }),
    ],
  }) as unknown as PlotLike;
  host.append(plot);
  nearestPoint(host, plot, pts.map(p => ({ x: p.predicted, y: p.observed! })), (i) => ({
    title: `Probability group ${pts[i].bin}`,
    rows: [
      { color: C.accent, label: "observed", value: pct(pts[i].observed), key: "dot" },
      { color: C.ink2, label: "average forecast", value: pct(pts[i].predicted), key: "dash" },
    ],
    note: `${pts[i].n} question${pts[i].n === 1 ? "" : "s"}`,
  }));
}

// ───────────────────────── mount ─────────────────────────
const renderers: Record<string, (host: HTMLElement, data: never, C: Colors) => void> = {
  "scenario-history": scenarioHistory as never, "question-history": questionHistory as never, fan: fan as never, calibration: calibration as never,
};
const mounted: { fig: HTMLElement; draw: () => void }[] = [];
for (const fig of document.querySelectorAll<HTMLElement>("figure[data-chart]")) {
  const type = fig.dataset.chart!;
  const host = fig.querySelector<HTMLElement>(".chart-plot");
  const raw = fig.querySelector("script.chart-data")?.textContent;
  const fn = renderers[type];
  if (!host || !raw || !fn) continue;
  const data = JSON.parse(raw);
  let lastW = -1;
  const draw = () => {
    host.replaceChildren();
    try { fn(host, data as never, colors()); } catch (e) { console.error(`chart ${type}`, e); empty(host, "This chart failed to render. The table view below has the data."); }
    lastW = host.clientWidth;
  };
  draw();
  mounted.push({ fig, draw });
  let raf = 0;
  new ResizeObserver(() => { if (Math.abs(host.clientWidth - lastW) > 4) { cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); } }).observe(host);
}
window.addEventListener("ft-themechange", () => mounted.forEach(m => m.draw()));
