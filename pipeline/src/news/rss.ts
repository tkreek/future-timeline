import fs from "node:fs";
import path from "node:path";
import { XMLParser } from "fast-xml-parser";
import YAML from "yaml";
import { Candidate, P, ROOT, parseWith, readJson, readJsonl, writeJson } from "../../../core/src/index.ts";
import { errMsg, getText, mapLimit } from "../lib/http.ts";
import type { GetText } from "../lib/http.ts";

export interface Feed { id: string; name: string; url: string; category?: string; cadence?: string }
export interface FeedResult { feedId: string; status: "ok" | "failed"; items: number; kept: number; message?: string }

// ───────────── URL canonicalization ─────────────
const TRACKING = /^(utm_[a-z_]+|fbclid|gclid|dclid|mc_cid|mc_eid|igshid|ref|ref_src|ref_url|cmpid|smid|sr_share|guccounter|guce_referrer|guce_referrer_sig|ncid|taid|at_medium|at_campaign|__twitter_impression|syn-[0-9a-f]+)$/i;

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

// ───────────── text cleanup ─────────────
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", mdash: "—", ndash: "–", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", copy: "©", reg: "®", trade: "™" };
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") { const cp = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(cp) && cp > 0 && cp < 0x110000 ? String.fromCodePoint(cp) : m; }
    return NAMED[e.toLowerCase()] ?? m;
  });
}
export function cleanText(s: unknown, max = 0): string {
  let t = textOf(s).replace(/<!\[CDATA\[|\]\]>/g, "");
  // Two rounds: XML-level entities first, then HTML that was escaped inside the XML (Atom type="html").
  for (let i = 0; i < 2; i++) t = decodeEntities(t).replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<\/?[a-z][^>]*>/gi, " ");
  t = t.replace(/\s+/g, " ").trim();
  if (max && t.length > max) t = t.slice(0, max - 1).replace(/\s+\S*$/, "") + "…";
  return t;
}
function textOf(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (Array.isArray(v)) return textOf(v[0]);
  if (typeof v === "object") { const o = v as Record<string, unknown>; return textOf(o["#text"] ?? o["__cdata"] ?? ""); }
  return "";
}

// ───────────── feed parsing (RSS 2.0, Atom, RSS 1.0/RDF) ─────────────
export interface FeedItem { url: string; title: string; published?: Date; snippet?: string }

const parser = new XMLParser({
  ignoreAttributes: false, attributeNamePrefix: "@_", textNodeName: "#text",
  // Entities are decoded by us (decodeEntities): fast-xml-parser's own expansion has a hard limit of
  // 1000 entities per document, which long full-content feeds exceed.
  removeNSPrefix: false, processEntities: false, htmlEntities: false, trimValues: true,
  isArray: (name) => ["item", "entry", "link"].includes(name),
});

function parseDate(v: unknown): Date | undefined {
  const s = textOf(v).trim();
  if (!s) return undefined;
  let t = Date.parse(s);
  if (Number.isNaN(t)) t = Date.parse(s.replace(/\s+(EST|EDT|PST|PDT|CST|CDT|MST|MDT)$/, m => ({ EST: " -0500", EDT: " -0400", PST: " -0800", PDT: " -0700", CST: " -0600", CDT: " -0500", MST: " -0700", MDT: " -0600" } as Record<string, string>)[m.trim()]));
  return Number.isNaN(t) ? undefined : new Date(t);
}

function atomLink(links: unknown): string {
  const arr = (Array.isArray(links) ? links : [links]).filter(Boolean) as Record<string, unknown>[];
  const pick = arr.find(l => typeof l === "object" && (!l["@_rel"] || l["@_rel"] === "alternate") && l["@_href"]) ?? arr.find(l => typeof l === "object" && l["@_href"]);
  if (pick) return decodeEntities(String(pick["@_href"])).trim();
  return decodeEntities(textOf(arr[0])).trim();
}

export function parseFeed(xml: string, baseUrl?: string): FeedItem[] {
  const doc = parser.parse(xml) as Record<string, any>;
  const resolve = (href: string) => { try { return new URL(href.trim(), baseUrl).toString(); } catch { return href.trim(); } };
  const out: FeedItem[] = [];
  if (doc.rss || doc["rdf:RDF"]) {
    const root = doc.rss?.channel ?? doc["rdf:RDF"];
    const items = (doc.rss ? root?.item : (doc["rdf:RDF"]?.item ?? root?.channel?.item)) ?? [];
    for (const it of items as Record<string, unknown>[]) {
      let link = atomLink(it.link);
      const guid = it.guid as Record<string, unknown> | string | undefined;
      if (!link && guid && (typeof guid === "string" ? /^https?:/.test(guid) : guid["@_isPermaLink"] !== "false" && /^https?:/.test(textOf(guid)))) link = decodeEntities(textOf(guid)).trim();
      if (!link) continue;
      out.push({
        url: resolve(link), title: cleanText(it.title, 300),
        published: parseDate(it.pubDate ?? it["dc:date"] ?? it["a10:updated"] ?? it.published ?? it.updated),
        snippet: cleanText(it.description ?? it["content:encoded"], 300) || undefined,
      });
    }
  } else if (doc.feed) {
    for (const e of (doc.feed.entry ?? []) as Record<string, unknown>[]) {
      const link = atomLink(e.link) || (typeof e.id === "string" && /^https?:/.test(e.id) ? decodeEntities(e.id) : "");
      if (!link) continue;
      out.push({
        url: resolve(link), title: cleanText(e.title, 300),
        published: parseDate(e.published ?? e.updated ?? e.issued),
        snippet: cleanText(e.summary ?? e.content, 300) || undefined,
      });
    }
  } else {
    throw new Error(`not an RSS/Atom document (root: ${Object.keys(doc).filter(k => k !== "?xml").join(",") || "none"})`);
  }
  return out;
}

// ───────────── sources + existing state ─────────────
export function sourcesPath(): string { return path.join(ROOT, "agent", "sources.yaml"); }

export function loadFeeds(file = sourcesPath()): Feed[] {
  if (!fs.existsSync(file)) throw new Error(`sources file not found: ${file}`);
  const doc = YAML.parse(fs.readFileSync(file, "utf8")) as { feeds?: unknown };
  const feeds = Array.isArray(doc?.feeds) ? doc.feeds : [];
  return feeds.filter((f): f is Feed => !!f && typeof f === "object" && typeof (f as Feed).url === "string" && typeof (f as Feed).id === "string")
    .map(f => ({ ...f, name: f.name ?? f.id }));
}

/** URLs already logged as evidence (raw read, tolerant of rows that fail validation). */
export function evidenceUrls(): Set<string> {
  const dir = P.data("evidence");
  const out = new Set<string>();
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).filter((f: string) => f.endsWith(".jsonl"))) {
    for (const row of readJsonl(path.join(dir, f))) {
      const u = (row as { url?: unknown })?.url;
      const c = typeof u === "string" ? canonicalUrl(u) : null;
      if (c) out.add(c);
    }
  }
  return out;
}

export function candidatesPath(): string { return P.data("inbox", "candidates.json"); }
function loadExistingCandidates(): Candidate[] {
  const raw = readJson<unknown>(candidatesPath(), []);
  const arr = Array.isArray(raw) ? raw : Array.isArray((raw as { candidates?: unknown })?.candidates) ? (raw as { candidates: unknown[] }).candidates : [];
  return arr.flatMap(r => { const p = Candidate.safeParse(r); return p.success ? [p.data] : []; });
}

// ───────────── main ─────────────
export interface RunNewsOptions {
  days?: number; cap?: number; perFeed?: number; dryRun?: boolean; get?: GetText; now?: Date; sourcesFile?: string;
  concurrency?: number; log?: (s: string) => void;
}
export interface RunNewsResult { feeds: FeedResult[]; added: number; total: number; candidates: Candidate[] }

const isoDate = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Sweep all feeds, keep items published within `days`, drop URLs already in evidence or already queued,
 * keep at most `perFeed` new items per feed, merge with still-fresh existing candidates, sort newest first, cap, write data/inbox/candidates.json
 * (a bare Candidate[] array).
 */
export async function runNews(opts: RunNewsOptions = {}): Promise<RunNewsResult> {
  const { days = 3, cap = 200, perFeed = 25, concurrency = 6 } = opts;
  const log = opts.log ?? (() => {});
  const get = opts.get ?? getText;
  const now = opts.now ?? new Date();
  const fetchedAt = now.toISOString();
  const cutoff = new Date(now.getTime() - days * 86_400_000);
  const cutoffDate = isoDate(cutoff);
  const feeds = loadFeeds(opts.sourcesFile);

  const seen = evidenceUrls();
  const existing = loadExistingCandidates().map(c => ({ ...c, url: cleanUrl(c.url) ?? c.url })).filter(c => !seen.has(canonicalUrl(c.url) ?? c.url) && (c.published ?? c.fetchedAt.slice(0, 10)) >= cutoffDate);
  const queued = new Set(existing.map(c => canonicalUrl(c.url) ?? c.url));

  const fresh: Candidate[] = [];
  const ts = new Map<Candidate, number>();
  const feedResults = await mapLimit(feeds, concurrency, async (feed): Promise<FeedResult> => {
    try {
      const xml = await get(feed.url, { headers: { Accept: "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.5" } });
      const items = parseFeed(xml, feed.url)
        .sort((a, b) => (b.published?.getTime() ?? 0) - (a.published?.getTime() ?? 0));
      let kept = 0;
      for (const it of items) {
        if (kept >= perFeed) break;
        if (!it.published || it.published < cutoff || it.published.getTime() > now.getTime() + 86_400_000) continue;
        const key = canonicalUrl(it.url), url = cleanUrl(it.url);
        if (!key || !url || seen.has(key) || queued.has(key)) continue;
        const c = Candidate.safeParse({
          url, title: it.title || url, source: feed.name, published: isoDate(it.published),
          ...(it.snippet ? { snippet: it.snippet } : {}), feedId: feed.id, fetchedAt,
        });
        if (!c.success) continue;
        queued.add(key);
        fresh.push(c.data);
        ts.set(c.data, it.published.getTime());
        kept++;
      }
      return { feedId: feed.id, status: "ok", items: items.length, kept };
    } catch (e) {
      log(`warn: feed ${feed.id} failed: ${errMsg(e)}`);
      return { feedId: feed.id, status: "failed", items: 0, kept: 0, message: errMsg(e) };
    }
  });

  const tsOf = (c: Candidate) => ts.get(c) ?? Date.parse((c.published ?? c.fetchedAt.slice(0, 10)) + "T12:00:00Z");
  const sorted = [...fresh, ...existing].sort((a, b) => tsOf(b) - tsOf(a) || a.url.localeCompare(b.url)).slice(0, cap);
  const freshSet = new Set(fresh);
  const freshKept = sorted.filter(c => freshSet.has(c)).length;
  const all = sorted.map(c => parseWith(Candidate, c, "candidate"));
  if (!opts.dryRun) writeJson(candidatesPath(), all);
  return { feeds: feedResults, added: freshKept, total: all.length, candidates: all };
}
