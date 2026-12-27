/** Site-wide behaviour: theme toggle and the [data-tip] hover/focus tooltip for HTML marks and sparklines. */
import { fillTip } from "./tooltip.ts";

const root = document.documentElement;
const mq = window.matchMedia("(prefers-color-scheme: dark)");
const effective = () => (root.dataset.theme as "light" | "dark" | undefined) ?? (mq.matches ? "dark" : "light");
function syncToggle() {
  document.querySelectorAll<HTMLButtonElement>("[data-theme-toggle]").forEach(b => {
    const next = effective() === "dark" ? "light" : "dark";
    b.textContent = next === "dark" ? "Dark" : "Light";
    b.setAttribute("aria-label", `Switch to ${next} mode`);
  });
}
document.querySelectorAll<HTMLButtonElement>("[data-theme-toggle]").forEach(b => b.addEventListener("click", () => {
  const next = effective() === "dark" ? "light" : "dark";
  root.dataset.theme = next;
  try { localStorage.setItem("ft-theme", next); } catch { /* private mode */ }
  syncToggle();
  window.dispatchEvent(new Event("ft-themechange"));
}));
mq.addEventListener("change", () => { syncToggle(); window.dispatchEvent(new Event("ft-themechange")); });
syncToggle();

// data-tip="Title|value|label" rows separated by ";;" e.g. "Mar 28, 2027;;54%|Forecast"
const tip = document.getElementById("global-tip") as HTMLElement | null;
function showFor(el: HTMLElement, cx?: number, cy?: number) {
  if (!tip) return;
  const raw = el.dataset.tip ?? "";
  const [title, ...rows] = raw.split(";;");
  const color = el.dataset.tipColor ?? getComputedStyle(el).getPropertyValue("--sc").trim() ?? "";
  fillTip(tip, {
    title,
    rows: rows.filter(Boolean).map(r => { const [value, label = ""] = r.split("|"); return { value, label, color: color || "currentColor", key: color ? "line" : "dot" }; }),
  });
  tip.style.display = "block";
  const rect = el.getBoundingClientRect();
  const x = cx ?? rect.left + rect.width / 2, y = cy ?? rect.top;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let left = x + 12; if (left + w > window.innerWidth - 8) left = x - 12 - w;
  let top = y - h - 10; if (top < 8) top = y + 18;
  tip.style.left = `${Math.max(8, left)}px`; tip.style.top = `${top}px`;
}
const hideTip = () => { if (tip) tip.style.display = "none"; };
document.addEventListener("pointermove", (e) => {
  const el = (e.target as Element | null)?.closest?.("[data-tip]") as HTMLElement | null;
  if (el) showFor(el, e.clientX, e.clientY); else hideTip();
});
document.addEventListener("focusin", (e) => {
  const el = (e.target as Element | null)?.closest?.("[data-tip]") as HTMLElement | null;
  if (el) showFor(el); else hideTip();
});
document.addEventListener("focusout", hideTip);
window.addEventListener("scroll", hideTip, { passive: true });
