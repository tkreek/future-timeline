import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import type { z } from "zod";

export function readJson<T>(file: string, fallback?: T): T {
  if (!fs.existsSync(file)) { if (fallback !== undefined) return fallback; throw new Error(`missing ${file}`); }
  return JSON.parse(fs.readFileSync(file, "utf8")) as T;
}
/** Stable, pretty JSON with trailing newline (keeps git diffs clean). */
export function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
}
export function readYaml(file: string): unknown { return YAML.parse(fs.readFileSync(file, "utf8")); }
export function readJsonl(file: string): unknown[] {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split("\n").filter(l => l.trim()).map(l => JSON.parse(l));
}
export function appendJsonl(file: string, rows: unknown[]): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, rows.map(r => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));
}
/** Parse with a zod schema, prefixing errors with the file name. */
export function parseWith<S extends z.ZodTypeAny>(schema: S, value: unknown, label: string): z.infer<S> {
  const r = schema.safeParse(value);
  if (!r.success) throw new Error(`${label}: ${r.error.issues.map(i => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  return r.data;
}
/** Split "---\nyaml\n---\nbody" markdown. */
export function readFrontmatter(file: string): { meta: unknown; body: string } {
  const text = fs.readFileSync(file, "utf8");
  const m = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  return m ? { meta: YAML.parse(m[1]), body: m[2] } : { meta: {}, body: text };
}
