/** Crosshair + tooltip layer for Plot time charts, and a nearest-point hover for scatter. */

export interface TipRow { color: string; label: string; value: string; y?: number | null; key?: "line" | "dash" | "dot" }
export interface TipContent { title: string; rows: TipRow[]; note?: string | string[] }

interface ScaleLike { apply(v: unknown): number; invert?(v: number): unknown; range?: number[] }
export interface PlotLike extends Element { scale(name: string): ScaleLike | undefined }

export function fillTip(tip: HTMLElement, c: TipContent) {
  tip.replaceChildren();
  const t = document.createElement("div");
  t.className = "tt-title"; t.textContent = c.title; tip.append(t);
  for (const r of c.rows) {
    const row = document.createElement("div"); row.className = "tt-row";
    const k = document.createElement("span"); k.className = "tt-key" + (r.key === "dash" ? " dash" : r.key === "dot" ? " dot" : "");
    if (r.key === "dot") k.style.background = r.color; else k.style.borderTopColor = r.color;
    const v = document.createElement("span"); v.className = "tt-val"; v.textContent = r.value;
    const l = document.createElement("span"); l.className = "tt-lab"; l.textContent = r.label;
    row.append(k, v, l); tip.append(row);
  }
  const notes = c.note == null ? [] : Array.isArray(c.note) ? c.note : [c.note];
  if (notes.length) {
    const n = document.createElement("div"); n.className = "tt-note";
    notes.forEach((s, i) => { if (i) n.append(document.createElement("br")); n.append(document.createTextNode(s)); });
    tip.append(n);
  }
}

function place(host: HTMLElement, tip: HTMLElement, x: number, top: number) {
  tip.style.display = "block";
  const w = tip.offsetWidth, hw = host.clientWidth;
  let left = x + 14;
  if (left + w > hw) left = x - 14 - w;
  if (left < 0) left = Math.max(0, Math.min(hw - w, x - w / 2));
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}

/** Vertical crosshair that snaps to the nearest x in `xs` (ms timestamps). */
export function crosshair(host: HTMLElement, plot: PlotLike, xs: number[], render: (i: number) => TipContent, opts: { label?: string } = {}) {
  const x = plot.scale("x"), y = plot.scale("y");
  if (!x || !y || !xs.length) return;
  const yr = y.range ?? [0, 0];
  const top = Math.min(...yr), bottom = Math.max(...yr);
  const pxs = xs.map(t => x.apply(new Date(t)));
  const line = document.createElement("div"); line.className = "ch-line";
  line.style.top = `${top}px`; line.style.height = `${bottom - top}px`;
  const tip = document.createElement("div"); tip.className = "tooltip"; tip.setAttribute("role", "status");
  const dots: HTMLElement[] = [];
  host.append(line, tip);
  let cur = -1;

  function show(i: number) {
    cur = i;
    const px = pxs[i];
    line.style.left = `${px}px`; line.style.display = "block";
    const c = render(i);
    fillTip(tip, c);
    c.rows.forEach((r, k) => {
      let d = dots[k];
      if (!d) { d = document.createElement("div"); d.className = "ch-dot"; host.append(d); dots[k] = d; }
      if (r.y == null || !Number.isFinite(r.y)) { d.style.display = "none"; return; }
      d.style.display = "block"; d.style.background = r.color;
      d.style.left = `${px}px`; d.style.top = `${y!.apply(r.y)}px`;
    });
    for (let k = c.rows.length; k < dots.length; k++) dots[k].style.display = "none";
    place(host, tip, px, top + 4);
  }
  function hide() { line.style.display = "none"; tip.style.display = "none"; dots.forEach(d => (d.style.display = "none")); }
  function nearest(mx: number) {
    let best = 0, bd = Infinity;
    for (let i = 0; i < pxs.length; i++) { const d = Math.abs(pxs[i] - mx); if (d < bd) { bd = d; best = i; } }
    return best;
  }
  plot.addEventListener("pointermove", (e) => {
    const r = (plot as Element).getBoundingClientRect();
    const mx = (e as PointerEvent).clientX - r.left;
    show(nearest(mx));
  });
  plot.addEventListener("pointerleave", hide);
  host.tabIndex = 0;
  if (opts.label) host.setAttribute("aria-label", opts.label + ". Use left and right arrow keys to read values.");
  host.onkeydown = (e) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const n = cur < 0 ? pxs.length - 1 : Math.max(0, Math.min(pxs.length - 1, cur + (e.key === "ArrowRight" ? 1 : -1)));
      show(n);
    } else if (e.key === "Escape") hide();
  };
  host.onfocus = () => show(cur < 0 ? pxs.length - 1 : cur);
  host.onblur = hide;
}

/** Nearest-point hover for scatter-like charts. Hit radius 24px. */
export function nearestPoint(host: HTMLElement, plot: PlotLike, pts: { x: number; y: number }[], render: (i: number) => TipContent) {
  const x = plot.scale("x"), y = plot.scale("y");
  if (!x || !y || !pts.length) return;
  const px = pts.map(p => [x.apply(p.x), y.apply(p.y)] as const);
  const tip = document.createElement("div"); tip.className = "tooltip"; tip.setAttribute("role", "status");
  host.append(tip);
  let cur = -1;
  const show = (i: number) => { cur = i; fillTip(tip, render(i)); place(host, tip, px[i][0], Math.max(0, px[i][1] - 20)); };
  const hide = () => { tip.style.display = "none"; };
  plot.addEventListener("pointermove", (e) => {
    const r = (plot as Element).getBoundingClientRect();
    const mx = (e as PointerEvent).clientX - r.left, my = (e as PointerEvent).clientY - r.top;
    let best = -1, bd = 24 * 24;
    px.forEach(([a, b], i) => { const d = (a - mx) ** 2 + (b - my) ** 2; if (d < bd) { bd = d; best = i; } });
    if (best >= 0) show(best); else hide();
  });
  plot.addEventListener("pointerleave", hide);
  host.tabIndex = 0;
  host.onkeydown = (e) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); show(cur < 0 ? 0 : (cur + (e.key === "ArrowRight" ? 1 : pts.length - 1)) % pts.length); }
    else if (e.key === "Escape") hide();
  };
  host.onfocus = () => show(cur < 0 ? 0 : cur);
  host.onblur = hide;
}
