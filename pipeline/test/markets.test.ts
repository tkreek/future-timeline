import { TEST_ROOT } from "./setup-root.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { MarketQuote, Question } from "../../core/src/index.ts";
import { extractManifold, quoteManifold } from "../src/markets/manifold.ts";
import { extractPolymarket, quotePolymarket } from "../src/markets/polymarket.ts";
import { extractKalshi, quoteKalshi } from "../src/markets/kalshi.ts";
import { extractMetaculus, metaculusPostId, quoteMetaculus } from "../src/markets/metaculus.ts";
import { SkipQuote } from "../src/markets/types.ts";
import { runMarkets } from "../src/markets/index.ts";
import { fakeGet, fixture } from "./helpers.ts";

const J = (f: string) => JSON.parse(fixture(f));

test("Manifold: open binary uses probability; resolved maps to 1/0", () => {
  const m = extractManifold(J("manifold_market.json"));
  assert.ok(Math.abs(m.p - 0.3487096338089931) < 1e-12);
  assert.ok(m.volume! > 0);
  assert.deepEqual(extractManifold(J("manifold_resolved.json")).p, 1);
  assert.throws(() => extractManifold({ outcomeType: "BOUNTIED_QUESTION" }), /not BINARY/);
});

test("Manifold MULTIPLE_CHOICE needs an answer selector; '|' sums answers", async () => {
  const m = J("manifold_multi.json");
  assert.throws(() => extractManifold(m), /use ref "<id>#<answer>".*30-39/);
  const byText = new Map(m.answers.map((a: { text: string; probability: number }) => [a.text, a.probability]));
  const one = extractManifold(m, ["20-29"]);
  assert.equal(one.p, byText.get("20-29"));
  const two = extractManifold(m, ["30-39", "40+"]);
  assert.ok(Math.abs(two.p - ((byText.get("30-39") as number) + (byText.get("40+") as number))) < 1e-12);
  assert.throws(() => extractManifold(m, ["50+"]), /no answer "50\+"/);
  const get = fakeGet([["/v0/market/2qy2A6LtS0", fixture("manifold_multi.json")]]);
  assert.equal((await quoteManifold("2qy2A6LtS0#30-39|40+", get)).p, two.p);
});

test("Manifold quoter: slug, id and URL refs, with 404 fallback", async () => {
  const get = fakeGet([["/v0/slug/by-2028-will-there-be-a-visible-bre", fixture("manifold_market.json")], ["/v0/market/zg7xJ5ZkJJ4wJPJDPjWO", fixture("manifold_market.json")]]);
  assert.ok((await quoteManifold("by-2028-will-there-be-a-visible-bre", get)).p > 0.3);
  assert.ok((await quoteManifold("https://manifold.markets/ScottAlexander/by-2028-will-there-be-a-visible-bre", get)).p > 0.3);
  assert.ok((await quoteManifold("zg7xJ5ZkJJ4wJPJDPjWO", get)).p > 0.3);
  assert.deepEqual(get.calls.at(-1), "https://api.manifold.markets/v0/market/zg7xJ5ZkJJ4wJPJDPjWO");
});

test("Polymarket: outcomePrices is a JSON string; YES index chosen; event with many markets errors", async () => {
  const m = extractPolymarket(J("polymarket_markets.json")[0]);
  assert.ok(m.p >= 0 && m.p <= 1 && m.volume! > 0);
  assert.equal(extractPolymarket({ outcomes: '["No","Yes"]', outcomePrices: '["0.7","0.3"]' }).p, 0.3);
  const get = fakeGet([["markets?slug=will-openai", fixture("polymarket_markets.json")], ["markets?slug=", "[]"], ["events?slug=openai-ipo", fixture("polymarket_event_multi.json")]]);
  assert.ok((await quotePolymarket("https://polymarket.com/event/will-openai-rename-itself-to-opensi", get)).p < 0.05);
  await assert.rejects(quotePolymarket("openai-ipo-closing-market-cap", get), /event with 2 markets.*cap-below-500b/);
});

test("Kalshi: dollar-string fields, legacy cent fields, settled results", async () => {
  const live = extractKalshi(J("kalshi_market.json").market);   // bid 0, ask 0.10, last 0.09
  assert.equal(live.p, 0.09);
  assert.equal(live.note, "last");
  const legacy = extractKalshi(J("kalshi_market_legacy.json").market);
  assert.equal(legacy.p, 0.43);
  assert.equal(legacy.volume, 1200);
  assert.equal(extractKalshi(J("kalshi_market_settled.json").market).p, 0);
  const get = fakeGet([["/markets/KXU3-26DEC-T5.0", fixture("kalshi_market.json")], ["/events/KXONE", JSON.stringify({ markets: [J("kalshi_market_legacy.json").market] })]]);
  assert.equal((await quoteKalshi("kxu3-26dec-t5.0", get)).p, 0.09);
  assert.equal((await quoteKalshi("KXONE", get)).p, 0.43);
});

test("Metaculus: hidden CP → SkipQuote; CP center extracted; post ids parsed", async () => {
  assert.throws(() => extractMetaculus(J("metaculus_post_anonymous.json")), SkipQuote);
  const cp = extractMetaculus(J("metaculus_post_with_cp.json"));
  assert.equal(cp.p, 0.27);
  assert.equal(cp.volume, 321);
  assert.equal(metaculusPostId("https://www.metaculus.com/questions/42744/some-slug/"), "42744");
  assert.equal(metaculusPostId("42744"), "42744");
  await assert.rejects(quoteMetaculus("12345", fakeGet([])), /HTTP 404/);
  const group = J("metaculus_group.json");
  assert.throws(() => extractMetaculus(group), /question group.*Before 2028 \[30132\]/);
  assert.equal(extractMetaculus(group, ["before 2030"]).p, 0.35);
  assert.equal((await quoteMetaculus("https://www.metaculus.com/questions/30333/x/#30132", fakeGet([["/posts/30333/", fixture("metaculus_group.json")]]))).p, 0.12);
});

const q = (id: string, markets: unknown[]) => Question.parse({
  id, title: "t?", category: "labor", resolution: { criteria: "c", source: "s", date: "2027-12-31" },
  pGivenScenario: { steady: 0.1, acceleration: 0.2, turbulence: 0.3 }, createdOn: "2026-12-27", markets,
});

test("runMarkets writes latest.json + history.jsonl, carries forward a failed market's previous quote", async () => {
  const latest = path.join(TEST_ROOT, "data", "markets", "latest.json");
  fs.mkdirSync(path.dirname(latest), { recursive: true });
  const old = { questionId: "Q002", platform: "kalshi", ref: "KXGONE", url: "https://kalshi.com/x", p: 0.5, fetchedAt: "2026-12-20T00:00:00.000Z" };
  const dropped = { ...old, questionId: "Q999", ref: "REMOVED" };
  fs.writeFileSync(latest, JSON.stringify({ fetchedAt: old.fetchedAt, quotes: [old, dropped] }));
  const questions = [
    q("Q001", [
      { platform: "manifold", ref: "by-2028-will-there-be-a-visible-bre", url: "https://manifold.markets/a/b", comparability: "loose" },
      { platform: "metaculus", ref: "42744", url: "https://www.metaculus.com/questions/42744/", comparability: "close" },
    ]),
    q("Q002", [{ platform: "kalshi", ref: "KXGONE", url: "https://kalshi.com/x", comparability: "exact" }]),
  ];
  const get = fakeGet([["/v0/slug/by-2028", fixture("manifold_market.json")], ["/api/posts/42744/", fixture("metaculus_post_anonymous.json")]]);
  const now = "2026-12-27T12:00:00.000Z";
  const res = await runMarkets(questions, { get, now });
  assert.deepEqual(res.map(r => r.status), ["ok", "skipped", "failed"]);
  const file = JSON.parse(fs.readFileSync(latest, "utf8"));
  assert.equal(file.fetchedAt, now);
  assert.deepEqual(file.quotes.map((x: MarketQuote) => [x.questionId, x.platform, x.fetchedAt]), [["Q001", "manifold", now], ["Q002", "kalshi", old.fetchedAt]]);
  file.quotes.forEach((x: unknown) => MarketQuote.parse(x));
  const hist = fs.readFileSync(path.join(TEST_ROOT, "data", "markets", "history.jsonl"), "utf8").trim().split("\n");
  assert.equal(hist.length, 1);
  assert.equal(JSON.parse(hist[0]).p, 0.3487);
});
