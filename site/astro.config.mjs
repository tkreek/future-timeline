// @ts-check
import { defineConfig } from "astro/config";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");

// FT_ROOT points the core loaders at an alternate {model,data} tree (e.g. site/fixtures/root).
// npm -w runs us inside site/, so resolve a relative FT_ROOT against the directory npm was invoked from.
// Core computes its default root from import.meta.url, which is not stable once bundled, so always set it.
const invokedFrom = process.env.INIT_CWD || process.cwd();
process.env.FT_ROOT = process.env.FT_ROOT ? path.resolve(invokedFrom, process.env.FT_ROOT) : repoRoot;
process.env.FT_REPO_ROOT = repoRoot;

const base = process.env.SITE_BASE || "/";

export default defineConfig({
  site: process.env.SITE_URL || undefined,
  base,
  output: "static",
  outDir: "./dist",
  trailingSlash: "ignore",
  build: { format: "directory" },
  devToolbar: { enabled: false },
  vite: {
    server: { fs: { allow: [repoRoot] } },
  },
});
