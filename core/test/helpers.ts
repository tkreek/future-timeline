/** Test fixtures: a minimal, valid {model,data} tree in a temp dir (point FT_ROOT at it). */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import YAML from "yaml";

export const CLI_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/cli");

export const scenariosDoc = () => ({
  scenarios: [
    { id: "steady", name: "Steady", summary: "s", prior: 0.55, narrativePath: "scenarios/steady-compounding.md" },
    { id: "acceleration", name: "Acceleration", summary: "a", prior: 0.2, narrativePath: "scenarios/acceleration.md" },
    { id: "turbulence", name: "Turbulence", summary: "t", prior: 0.25, narrativePath: "scenarios/turbulence.md" },
  ],
});

const band = (date: string, low: number, mid: number, high: number) => ({ date, low, mid, high });
export const indicatorsDoc = () => ({
  indicators: [
    {
      id: "unemployment-rate", name: "Unemployment rate", description: "U-3", category: "labor", unit: "%",
      frequency: "monthly", scale: "linear", transform: "level", aiImpactDirection: "up", weight: 0.5,
      source: { name: "FRED", url: "https://fred.stlouisfed.org/series/UNRATE", method: "fred", config: { seriesId: "UNRATE" } },
      baseline: { date: "2026-11-01", value: 4.0 },
      expectations: {
        steady: [band("2027-01-01", 3.8, 4.0, 4.3), band("2027-12-01", 3.8, 4.3, 4.9)],
        acceleration: [band("2027-01-01", 3.8, 4.1, 4.4), band("2027-12-01", 4.0, 4.8, 5.8)],
        turbulence: [band("2027-01-01", 3.9, 4.2, 4.5), band("2027-12-01", 4.2, 5.0, 6.0)],
      },
      rationale: "test", relatedQuestions: ["Q001"],
    },
    {
      id: "metr-time-horizon", name: "METR horizon", description: "hours", category: "capabilities", unit: "hours",
      frequency: "irregular", scale: "log", transform: "level", aiImpactDirection: "up", weight: 0.5,
      source: { name: "METR", url: "https://metr.org/", method: "manual", config: {} },
      baseline: { date: "2026-12-01", value: 8 },
      expectations: {
        steady: [band("2027-01-01", 6, 9, 13), band("2027-12-01", 12, 24, 48)],
        acceleration: [band("2027-01-01", 7, 10, 15), band("2027-12-01", 24, 60, 160)],
        turbulence: [band("2027-01-01", 6, 9, 12), band("2027-12-01", 10, 18, 36)],
      },
      rationale: "test", relatedQuestions: [],
    },
  ],
});

export const questionsDoc = () => ({
  questions: [
    {
      id: "Q001", title: "Will US unemployment reach 5% in 2027?", category: "labor",
      resolution: { criteria: "UNRATE >= 5.0 for any month of 2027", source: "BLS", date: "2027-12-31" },
      pGivenScenario: { steady: 0.1, acceleration: 0.3, turbulence: 0.45 },
      adjustment: 0, indicators: ["unemployment-rate"], markets: [], status: "open",
      createdOn: "2026-12-28", lockedOn: "2027-01-07",
    },
    {
      id: "Q002", title: "Will METR measure a 24h+ horizon by 2027-06-30?", category: "capabilities",
      resolution: { criteria: "METR publishes >= 24h", source: "METR", date: "2027-06-30" },
      pGivenScenario: { steady: 0.2, acceleration: 0.6, turbulence: 0.15 },
      adjustment: 0, indicators: ["metr-time-horizon"], markets: [], status: "open",
      createdOn: "2026-12-28", lockedOn: "2027-01-07",
    },
  ],
});

export const evidenceRow = (over: Record<string, unknown> = {}) => ({
  id: "ev-000000000000", date: "2027-01-02", addedAt: "2027-01-02T12:00:00.000Z",
  url: "https://example.com/a", title: "A", source: "Example", summary: "Summary.",
  categories: ["labor"], impacts: [{ target: "question:Q001", direction: 1, strength: 1, rationale: "r" }],
  runId: "daily-2027-01-02", ...over,
});

export type Tree = { root: string; write(rel: string, content: unknown): void; read(rel: string): string; exists(rel: string): boolean; rm(rel: string): void };

/** Create a temp tree with scenarios/indicators/questions (pass `minimal: true` for scenarios only). */
const created: string[] = [];
process.on("exit", () => { for (const d of created) fs.rmSync(d, { recursive: true, force: true }); });

export function makeTree(opts: { minimal?: boolean } = {}): Tree {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ft-test-"));
  created.push(root);
  const write = (rel: string, content: unknown) => {
    const f = path.join(root, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const text = typeof content === "string" ? content
      : rel.endsWith(".yaml") ? YAML.stringify(content)
      : rel.endsWith(".jsonl") ? (content as unknown[]).map(r => JSON.stringify(r)).join("\n") + "\n"
      : JSON.stringify(content, null, 2) + "\n";
    fs.writeFileSync(f, text);
  };
  write("model/scenarios.yaml", scenariosDoc());
  if (!opts.minimal) {
    write("model/indicators.yaml", indicatorsDoc());
    write("model/questions.yaml", questionsDoc());
  }
  return {
    root, write,
    read: rel => fs.readFileSync(path.join(root, rel), "utf8"),
    exists: rel => fs.existsSync(path.join(root, rel)),
    rm: rel => fs.rmSync(path.join(root, rel), { force: true, recursive: true }),
  };
}

/** Populate every optional data/ file with valid content. */
export function fillData(t: Tree, evidenceId = "ev-000000000000") {
  const probs = { steady: 0.55, acceleration: 0.2, turbulence: 0.25 };
  t.write("data/indicators/unemployment-rate.json", {
    id: "unemployment-rate", updatedAt: "2027-01-02T00:00:00.000Z",
    points: [{ date: "2026-12-01", value: 4.1, source: "https://fred.stlouisfed.org/series/UNRATE", method: "fetch", recordedAt: "2027-01-02T00:00:00.000Z" }],
  });
  t.write("data/scenarios/history.json", [{ date: "2027-01-07", kind: "prior", probs, drivers: [], note: "lock" }]);
  t.write("data/scenarios/nowcast.json", {
    date: "2027-01-08", generatedAt: "2027-01-08T12:00:00.000Z", official: probs, provisional: probs,
    questions: [{ id: "Q001", official: 0.2, provisional: 0.21 }],
    indicatorStatus: [{ indicatorId: "unemployment-rate", zScores: {} }],
  });
  t.write("data/forecasts/history.json", [{ date: "2027-01-07", questionId: "Q001", p: 0.2, kind: "initial", scenarioProbs: probs, adjustment: 0, reason: "lock", evidence: [evidenceId] }]);
  t.write("data/forecasts/latest.json", { date: "2027-01-07", forecasts: [{ id: "Q001", p: 0.2 }] });
  t.write("data/markets/latest.json", { fetchedAt: "2027-01-02T00:00:00.000Z", quotes: [] });
  t.write("data/evidence/2027-01.jsonl", [evidenceRow({ id: evidenceId })]);
  t.write("data/inbox/candidates.json", [{ url: "https://example.com/c", title: "C", source: "Ex", feedId: "x", fetchedAt: "2027-01-02T00:00:00.000Z" }]);
  t.write("data/briefs/daily/2027-01-08.md", `---\ndate: "2027-01-08"\nheadline: Test\nevidence: [${evidenceId}]\nscenarioNowcast: { steady: 0.55, acceleration: 0.2, turbulence: 0.25 }\n---\n\n# Brief\n`);
  t.write("data/reviews/weekly/2027-W02.md", `---\nweek: 2027-W02\ndate: "2027-01-10"\nheadline: Test\nscenariosBefore: { steady: 0.55, acceleration: 0.2, turbulence: 0.25 }\nscenariosAfter: { steady: 0.5, acceleration: 0.25, turbulence: 0.25 }\nquestionChanges: [{ id: Q001, from: 0.2, to: 0.22, reason: r }]\n---\n\n# Review\n`);
  t.write("data/runs.jsonl", [{ runId: "daily-2027-01-08", kind: "daily", startedAt: "2027-01-08T12:00:00.000Z", steps: [{ name: "fetch", ok: true }] }]);
  t.write("data/track-record.json", { generatedAt: "2027-01-10T00:00:00.000Z", resolvedCount: 0, brier: { model: null, noChangeBaseline: null, markets: null }, calibration: [], perQuestion: [] });
  t.write("model/calendar.yaml", { releases: [{ date: "2027-01-08", name: "Employment Situation (Dec 2026)", source: "BLS", url: "https://www.bls.gov/news.release/empsit.htm", indicators: ["unemployment-rate"], questions: ["Q001"] }] });
}

export function runCli(script: string, args: string[], opts: { root: string; today?: string; input?: string; env?: Record<string, string> }) {
  const r = spawnSync(process.execPath, [path.join(CLI_DIR, script), ...args], {
    encoding: "utf8", input: opts.input ?? "",
    env: { ...process.env, FT_ROOT: opts.root, FT_TODAY: opts.today ?? "2027-01-08", ...(opts.env ?? {}) },
  });
  return { code: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") };
}

/** Commit everything in `root` with author+committer date `date` (YYYY-MM-DDTHH:MM:SS). Initializes the repo if needed. */
export function commitAt(root: string, date: string, msg = "commit") {
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], {
    cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
  });
  if (!fs.existsSync(path.join(root, ".git"))) git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "--allow-empty", "-m", msg);
}
