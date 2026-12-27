import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Indicator } from "../../core/src/index.ts";
import { HttpError } from "../src/lib/http.ts";
import type { GetText } from "../src/lib/http.ts";

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
export const fixture = (name: string) => fs.readFileSync(path.join(FIX, name), "utf8");

const band = [{ date: "2027-01-01", low: 1, mid: 2, high: 3 }, { date: "2027-12-01", low: 1, mid: 2, high: 3 }];
export function makeIndicator(over: { id?: string; transform?: string; frequency?: string; method: string; config?: Record<string, unknown> }): Indicator {
  return Indicator.parse({
    id: over.id ?? "test-indicator", name: "Test", description: "d", category: "labor", unit: "%",
    frequency: over.frequency ?? "monthly", transform: over.transform ?? "level", aiImpactDirection: "up",
    source: { name: "S", url: "https://example.com/", method: over.method, config: over.config ?? {} },
    baseline: { date: "2026-01-01", value: 1 },
    expectations: { steady: band, acceleration: band, turbulence: band }, rationale: "r",
  });
}

/** A fake GetText that serves fixtures by URL substring; unmatched URLs 404. Records calls. */
export function fakeGet(routes: [string | RegExp, string | (() => string)][]): GetText & { calls: string[] } {
  const calls: string[] = [];
  const fn = (async (url: string) => {
    calls.push(url);
    for (const [pat, body] of routes) {
      if (typeof pat === "string" ? url.includes(pat) : pat.test(url)) return typeof body === "function" ? body() : body;
    }
    throw new HttpError(404, url, "not found");
  }) as GetText & { calls: string[] };
  fn.calls = calls;
  return fn;
}
