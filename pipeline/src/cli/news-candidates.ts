/**
 * npm run news:candidates [-- --days=3] [--cap=200] [--sources=path/to/sources.yaml] [--dry-run]
 * RSS/Atom sweep of agent/sources.yaml feeds → data/inbox/candidates.json (Candidate[], newest first).
 */
import { parseArgs, table } from "../lib/args.ts";
import { errMsg } from "../lib/http.ts";
import { candidatesPath, runNews } from "../news/rss.ts";

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  console.log("usage: npm run news:candidates -- [--days=3] [--cap=200] [--per-feed=25] [--sources=file] [--dry-run]");
  process.exit(0);
}
const days = typeof args.days === "string" ? Number(args.days) : 3;
const cap = typeof args.cap === "string" ? Number(args.cap) : 200;
const perFeed = typeof args["per-feed"] === "string" ? Number(args["per-feed"]) : 25;
if (!Number.isFinite(days) || days <= 0 || !Number.isFinite(cap) || cap <= 0) { console.error("--days and --cap must be positive numbers"); process.exit(2); }

try {
  const r = await runNews({
    days, cap, perFeed, dryRun: !!args["dry-run"], sourcesFile: typeof args.sources === "string" ? args.sources : undefined,
    log: s => console.error(s),
  });
  console.log(table(["feed", "status", "items", "new", "note"], r.feeds.map(f => [f.feedId, f.status, f.items, f.kept, f.message])));
  const okFeeds = r.feeds.filter(f => f.status === "ok").length;
  console.log(`\n${okFeeds}/${r.feeds.length} feeds ok; ${r.added} new candidates; ${r.total} total in ${args["dry-run"] ? "(dry run) " : ""}${candidatesPath()}`);
  if (r.feeds.length && okFeeds === 0) process.exit(1);
} catch (e) {
  console.error(`error: ${errMsg(e)}`);
  process.exit(1);
}
