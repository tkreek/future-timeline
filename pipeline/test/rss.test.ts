import { TEST_ROOT } from "./setup-root.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Candidate } from "../../core/src/index.ts";
import { canonicalUrl, cleanText, cleanUrl, parseFeed, runNews } from "../src/news/rss.ts";
import { fakeGet, fixture } from "./helpers.ts";

test("canonicalUrl strips tracking, hash, www, trailing slash; cleanUrl keeps host", () => {
  assert.equal(canonicalUrl("http://WWW.Example.com/a/?utm_source=x&b=2&a=1#frag"), "https://example.com/a/?a=1&b=2");
  assert.equal(canonicalUrl("https://example.com/posts/x/"), "https://example.com/posts/x");
  assert.equal(canonicalUrl("https://news.ycombinator.com/item?id=1"), "https://news.ycombinator.com/item?id=1");
  assert.equal(cleanUrl("https://www.example.com/p?utm_medium=rss&id=3#c"), "https://www.example.com/p?id=3");
  assert.equal(canonicalUrl("mailto:a@b.c"), null);
  assert.equal(cleanUrl("https://www.ft.com/content/abc?syn-25a6b1a6=1"), "https://www.ft.com/content/abc");
});

test("cleanText strips HTML and decodes entities", () => {
  assert.equal(cleanText("<p>A&nbsp;&amp;&#8217;B &mdash; <b>C</b></p>"), "A &’B — C");
});

test("RSS 2.0: real HN feed (CDATA, guid isPermaLink=false)", () => {
  const items = parseFeed(fixture("hn_rss2.xml"));
  assert.equal(items.length, 5);
  for (const it of items) {
    assert.match(it.url, /^https?:\/\//);
    assert.ok(it.title.length > 0 && !it.title.includes("CDATA"));
    assert.ok(it.published instanceof Date && !Number.isNaN(it.published.getTime()));
  }
  assert.ok(!items[0].snippet!.includes("<p>"));
});

test("RSS 2.0: entities, guid-only links, dc:date, timezone abbreviations, undated items", () => {
  const items = parseFeed(fixture("blog_rss2.xml"));
  assert.equal(items[0].title, "Lab’s new model & agents");
  assert.equal(items[0].snippet, "The model scores 80% on GDPval — up from 70%.");
  assert.equal(items[1].url, "https://example.com/posts/guid-only");
  assert.equal(items[1].published?.toISOString(), "2026-12-25T08:00:00.000Z");
  assert.equal(items[3].published, undefined);
  assert.equal(items[4].published?.toISOString(), "2026-12-26T14:00:00.000Z"); // EST = -0500
});

test("feeds with more than 1000 entities parse (no parser entity-expansion limit)", () => {
  const body = "Tom &amp; Jerry &lt;b&gt;x&lt;/b&gt; ".repeat(400);
  const xml = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><entry><title>A &amp; B</title>` +
    `<link href="https://e.com/?a=1&amp;b=2"/><updated>2026-12-26T00:00:00Z</updated><content type="html">${body}</content></entry></feed>`;
  const [it] = parseFeed(xml);
  assert.equal(it.title, "A & B");
  assert.equal(it.url, "https://e.com/?a=1&b=2");
  assert.ok(it.snippet!.startsWith("Tom & Jerry x Tom"));
});

test("Atom: alternate link preferred, relative hrefs resolved, published or updated", () => {
  const lab = parseFeed(fixture("lab_atom.xml"), "https://lab.example.org/feed.xml");
  assert.equal(lab[0].url, "https://lab.example.org/research/agents");
  assert.equal(lab[0].title, "Scaling agents to week-long tasks");
  assert.equal(lab[0].snippet, "Time horizon doubled again.");
  assert.equal(lab[0].published?.toISOString(), "2026-12-26T10:30:00.000Z");
  assert.equal(lab[1].published?.toISOString(), "2026-12-25T00:00:00.000Z");
  const gh = parseFeed(fixture("github_atom.xml"));
  assert.equal(gh.length, 4);
  assert.match(gh[0].url, /^https:\/\/github\.com\/hiring-lab\/job_postings_tracker\/commit\//);
  assert.throws(() => parseFeed("<html><body>hi</body></html>"), /not an RSS\/Atom/);
});

test("runNews: window, dedupe vs evidence + existing candidates, per-feed failure non-fatal, newest first", async () => {
  fs.mkdirSync(path.join(TEST_ROOT, "agent"), { recursive: true });
  fs.writeFileSync(path.join(TEST_ROOT, "agent", "sources.yaml"), [
    "version: 1",
    "feeds:",
    "  - { id: blog, name: Example Blog, url: 'https://feeds.example.com/blog.xml', category: capabilities, cadence: daily }",
    "  - { id: lab, name: Example Lab, url: 'https://lab.example.org/feed.xml', category: capabilities, cadence: weekly }",
    "  - { id: down, name: Down, url: 'https://down.example.net/rss', category: labor, cadence: daily }",
    "searches: [ignored]",
  ].join("\n"));
  fs.mkdirSync(path.join(TEST_ROOT, "data", "evidence"), { recursive: true });
  fs.writeFileSync(path.join(TEST_ROOT, "data", "evidence", "2026-12.jsonl"), JSON.stringify({ id: "ev-1", url: "https://www.example.com/posts/logged/" }) + "\n");
  fs.mkdirSync(path.join(TEST_ROOT, "data", "inbox"), { recursive: true });
  const prior = [
    { url: "https://example.com/posts/queued", title: "Queued", source: "X", published: "2026-12-26", feedId: "blog", fetchedAt: "2026-12-26T00:00:00.000Z" },
    { url: "https://example.com/posts/stale", title: "Stale", source: "X", published: "2026-12-01", feedId: "blog", fetchedAt: "2026-12-01T00:00:00.000Z" },
  ];
  fs.writeFileSync(path.join(TEST_ROOT, "data", "inbox", "candidates.json"), JSON.stringify(prior));

  const get = fakeGet([["blog.xml", fixture("blog_rss2.xml")], ["lab.example.org", fixture("lab_atom.xml")]]);
  const logs: string[] = [];
  const r = await runNews({ days: 3, get, now: new Date("2026-12-27T06:00:00Z"), log: s => logs.push(s) });
  assert.deepEqual(r.feeds.map(f => [f.feedId, f.status]), [["blog", "ok"], ["lab", "ok"], ["down", "failed"]]);
  assert.ok(logs.some(l => l.includes("down")));
  const saved: Candidate[] = JSON.parse(fs.readFileSync(path.join(TEST_ROOT, "data", "inbox", "candidates.json"), "utf8"));
  saved.forEach(c => Candidate.parse(c));
  assert.deepEqual(saved.map(c => c.url), [
    "https://www.example.com/posts/new-model/",   // 2026-12-26 15:00 (tracking + hash removed)
    "https://example.com/posts/queued",           // existing, 2026-12-26 (date only → noon assumed)
    "https://lab.example.org/research/agents",    // 2026-12-26 10:30
    "https://example.com/posts/guid-only",        // 2026-12-25 08:00
    "https://lab.example.org/research/updated-only", // 2026-12-25 00:00
  ]);
  assert.equal(r.added, 4);
  assert.equal(saved[0].source, "Example Blog");
  assert.equal(saved[0].feedId, "blog");

  // second run: nothing new, nothing duplicated
  const r2 = await runNews({ days: 3, get, now: new Date("2026-12-27T07:00:00Z") });
  assert.equal(r2.added, 0);
  assert.equal(r2.total, 5);
  // cap
  const r3 = await runNews({ days: 3, cap: 2, get, dryRun: true, now: new Date("2026-12-27T07:00:00Z") });
  assert.equal(r3.candidates.length, 2);
});
