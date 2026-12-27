/** Shared helpers for core CLIs (validate, evidence:add). */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";

/** Parse `--key=value`, `--flag`, and `--key value` style arguments. */
export function parseArgs(argv: string[]): Record<string, string | true> {
  const out: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const eq = a.indexOf("=");
    if (eq > 0) { out[a.slice(2, eq)] = a.slice(eq + 1); continue; }
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--") && ["file", "run", "today", "lock-date", "root"].includes(a.slice(2))) { out[a.slice(2)] = next; i++; }
    else out[a.slice(2)] = true;
  }
  return out;
}

/** Local calendar date YYYY-MM-DD (override with FT_TODAY for tests / backfills). */
export function todayIso(): string {
  if (process.env.FT_TODAY && /^\d{4}-\d{2}-\d{2}$/.test(process.env.FT_TODAY)) return process.env.FT_TODAY;
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function addDays(iso: string, days: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// ───────────── URL canonicalization ─────────────
// Mirrors pipeline/src/news/rss.ts (canonicalUrl/cleanUrl) so RSS dedupe and evidence ids agree.
// TODO(contract): move both into core/src so there's a single implementation.
const TRACKING = /^(utm_[a-z_]+|fbclid|gclid|dclid|mc_cid|mc_eid|igshid|ref|ref_src|ref_url|cmpid|smid|sr_share|guccounter|guce_referrer|guce_referrer_sig|ncid|taid|at_medium|at_campaign|__twitter_impression)$/i;

/** Clean URL for storage: drops tracking params and the #fragment, keeps host/protocol as published. */
export function cleanUrl(raw: string): string | null {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  u.hash = "";
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  return u.toString();
}

/** Canonical dedupe key: cleanUrl + https + lowercase host without www + sorted query + no trailing slash. */
export function canonicalUrl(raw: string): string | null {
  const c = cleanUrl(raw);
  if (!c) return null;
  const u = new URL(c);
  u.protocol = "https:";
  u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
  u.port = "";
  u.searchParams.sort();
  let s = u.toString();
  if (u.pathname.length > 1 && s.endsWith("/") && !u.search) s = s.slice(0, -1);
  return s;
}

/** Evidence id: "ev-" + first 12 hex chars of sha256(canonical url). */
export function evidenceId(url: string): string {
  const key = canonicalUrl(url) ?? url.trim();
  return "ev-" + createHash("sha256").update(key).digest("hex").slice(0, 12);
}

// ───────────── misc ─────────────
export function sumProbs(p: Record<string, number>): number {
  return Object.values(p).reduce((a, b) => a + b, 0);
}

/** Deep equality for plain JSON-ish values (numbers compared with a tiny tolerance). */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) < 1e-12;
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === undefined && b === undefined;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  const ao = a as Record<string, unknown>, bo = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(ao), ...Object.keys(bo)]);
  for (const k of keys) {
    if (ao[k] === undefined && bo[k] === undefined) continue;
    if (!deepEqual(ao[k], bo[k])) return false;
  }
  return true;
}

// ───────────── git ─────────────
export type Git = {
  /** Absolute path of the work tree root, or null when not inside a git repo / git missing. */
  toplevel: string | null;
  /** Latest commit on HEAD at or before `${date} 23:59:59` (local time), or null. */
  commitAtOrBefore(date: string): string | null;
  /** File content at a commit (path relative to the repo top level), or null if absent. */
  show(sha: string, relPath: string): string | null;
};

export function gitFor(cwd: string): Git {
  const run = (args: string[]): string | null => {
    try {
      return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
    } catch { return null; }
  };
  const top = run(["rev-parse", "--show-toplevel"]);
  const toplevel = top ? top.trim() : null;
  return {
    toplevel,
    commitAtOrBefore(date) {
      if (!toplevel) return null;
      const out = run(["rev-list", "-1", `--before=${date} 23:59:59`, "HEAD"]);
      return out && out.trim() ? out.trim() : null;
    },
    show(sha, relPath) {
      if (!toplevel) return null;
      return run(["show", `${sha}:${relPath.split("\\").join("/")}`]);
    },
  };
}
