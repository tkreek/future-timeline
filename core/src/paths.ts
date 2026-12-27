import { fileURLToPath } from "node:url";
import path from "node:path";
/** Repo root. Override with FT_ROOT (used by tests and site fixtures) to point at another {model,data} tree. */
export const ROOT = process.env.FT_ROOT
  ? path.resolve(process.env.FT_ROOT)
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** The real repository root (for reading deep-dives/, scenarios/, research/ markdown). */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const P = {
  model: (f: string) => path.join(ROOT, "model", f),
  data: (...f: string[]) => path.join(ROOT, "data", ...f),
};
