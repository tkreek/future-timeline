/** Test fixtures: in-memory model objects and on-disk {model,data} trees for CLI tests via FT_ROOT. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { Indicator, Question } from "../../core/src/schema.ts";
import type { Observation } from "../../core/src/schema.ts";

const ENGINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const band = (date: string, low: number, mid: number, high: number) => ({ date, low, mid, high });

/** Linear indicator. Baseline 2027-01-01 = 4.0; checkpoints 2027-01-31 and 2027-03-02 (30 days apart). */
export function linearIndicatorRaw(over: Record<string, unknown> = {}) {
  return {
    id: "unemployment", name: "Unemployment", description: "test", category: "labor", unit: "%", frequency: "monthly",
    scale: "linear", aiImpactDirection: "up", weight: 1,
    source: { name: "test", url: "https://example.com/u", method: "manual" },
    baseline: { date: "2027-01-01", value: 4.0 },
    expectations: {
      steady: [band("2027-01-31", 3.6, 4.0, 4.4), band("2027-03-02", 3.4, 4.0, 4.6)],
      acceleration: [band("2027-01-31", 4.0, 4.4, 4.8), band("2027-03-02", 4.2, 4.8, 5.4)],
      turbulence: [band("2027-01-31", 3.2, 3.6, 4.0), band("2027-03-02", 2.8, 3.4, 4.0)],
    },
    rationale: "test", ...over,
  };
}

/** Log-scale indicator. Baseline 2027-01-01 = 4; mids 2027-01-31: 8/16/4, 2027-03-02: 16/64/4. */
export function logIndicatorRaw(over: Record<string, unknown> = {}) {
  return {
    id: "horizon", name: "Horizon", description: "test", category: "capabilities", unit: "hours", frequency: "irregular",
    scale: "log", aiImpactDirection: "up", weight: 0.5,
    source: { name: "test", url: "https://example.com/h", method: "manual" },
    baseline: { date: "2027-01-01", value: 4 },
    expectations: {
      steady: [band("2027-01-31", 4, 8, 16), band("2027-03-02", 8, 16, 32)],
      acceleration: [band("2027-01-31", 8, 16, 32), band("2027-03-02", 32, 64, 128)],
      turbulence: [band("2027-01-31", 2, 4, 8), band("2027-03-02", 2, 4, 8)],
    },
    rationale: "test", ...over,
  };
}

export const linearIndicator = (over: Record<string, unknown> = {}) => Indicator.parse(linearIndicatorRaw(over));
export const logIndicator = (over: Record<string, unknown> = {}) => Indicator.parse(logIndicatorRaw(over));

export function questionRaw(id: string, over: Record<string, unknown> = {}) {
  return {
    id, title: `Question ${id}?`, category: "labor",
    resolution: { criteria: "test", source: "test", date: "2027-12-31" },
    pGivenScenario: { steady: 0.3, acceleration: 0.8, turbulence: 0.2 },
    createdOn: "2027-01-01", ...over,
  };
}
export const question = (id: string, over: Record<string, unknown> = {}) => Question.parse(questionRaw(id, over));

export function obs(date: string, value: number): Observation {
  return { date, value, source: "https://example.com/obs", method: "manual", recordedAt: `${date}T12:00:00Z` };
}

export const SCENARIOS_YAML = {
  scenarios: [
    { id: "steady", name: "Steady", summary: "s", prior: 0.55, narrativePath: "scenarios/s.md" },
    { id: "acceleration", name: "Acceleration", summary: "a", prior: 0.2, narrativePath: "scenarios/a.md" },
    { id: "turbulence", name: "Turbulence", summary: "t", prior: 0.25, narrativePath: "scenarios/t.md" },
  ],
};

export type Tree = { root: string; cleanup: () => void };

export function makeTree(opts: { indicators?: unknown[]; questions?: unknown[]; series?: Record<string, Observation[]> } = {}): Tree {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ft-engine-"));
  fs.mkdirSync(path.join(root, "model"), { recursive: true });
  fs.mkdirSync(path.join(root, "data", "indicators"), { recursive: true });
  fs.writeFileSync(path.join(root, "model", "scenarios.yaml"), YAML.stringify(SCENARIOS_YAML));
  fs.writeFileSync(path.join(root, "model", "indicators.yaml"), YAML.stringify({ indicators: opts.indicators ?? [linearIndicatorRaw(), logIndicatorRaw()] }));
  fs.writeFileSync(path.join(root, "model", "questions.yaml"), YAML.stringify({ questions: opts.questions ?? [questionRaw("Q001"), questionRaw("Q002", { adjustment: 0.5 })] }));
  for (const [id, points] of Object.entries(opts.series ?? {})) writeSeries(root, id, points);
  return { root, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

export function writeSeries(root: string, id: string, points: Observation[]) {
  fs.writeFileSync(path.join(root, "data", "indicators", `${id}.json`), JSON.stringify({ id, updatedAt: "2027-01-01T00:00:00Z", points }, null, 2));
}
export function writeQuestions(root: string, questions: unknown[]) {
  fs.writeFileSync(path.join(root, "model", "questions.yaml"), YAML.stringify({ questions }));
}

export function readData<T = any>(root: string, ...p: string[]): T {
  return JSON.parse(fs.readFileSync(path.join(root, "data", ...p), "utf8"));
}
export function exists(root: string, ...p: string[]): boolean { return fs.existsSync(path.join(root, "data", ...p)); }

export function runCli(root: string, name: string, args: string[] = []) {
  const r = spawnSync(process.execPath, [path.join(ENGINE, "src", "cli", `${name}.ts`), ...args], {
    env: { ...process.env, FT_ROOT: root }, encoding: "utf8",
  });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}
