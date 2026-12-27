/** Tiny flag parser: --flag, --key=value, --key value. */
export function parseArgs(argv: string[]): Record<string, string | true> {
  const out: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const eq = a.indexOf("=");
    if (eq > 0) out[a.slice(2, eq)] = a.slice(eq + 1);
    else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith("--") && !["dry-run", "skip-markets", "skip-indicators", "help"].includes(a.slice(2))) out[a.slice(2)] = argv[++i];
    else out[a.slice(2)] = true;
  }
  return out;
}

/** Render rows as a plain fixed-width table. */
export function table(headers: string[], rows: (string | number | undefined)[][]): string {
  const cells = [headers, ...rows.map(r => r.map(c => (c === undefined ? "" : String(c))))];
  const w = headers.map((_, i) => Math.min(60, Math.max(...cells.map(r => (r[i] ?? "").length))));
  const fmt = (r: string[]) => r.map((c, i) => (c.length > w[i] ? c.slice(0, w[i] - 1) + "…" : c.padEnd(w[i]))).join("  ").trimEnd();
  return [fmt(cells[0]), w.map(n => "-".repeat(n)).join("  "), ...cells.slice(1).map(fmt)].join("\n");
}
