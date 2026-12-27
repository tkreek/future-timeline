/** Base-aware internal link. href("forecasts/") → "/forecasts/" or "/future-timeline/forecasts/". */
export function href(p = ""): string {
  const base = import.meta.env.BASE_URL || "/";
  const b = base.endsWith("/") ? base : base + "/";
  return b + p.replace(/^\/+/, "");
}
