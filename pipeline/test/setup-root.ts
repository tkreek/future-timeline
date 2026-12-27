/**
 * Import this FIRST in every test file: points FT_ROOT at a fresh temp dir before core/src/paths.ts
 * evaluates (ESM evaluates imports in order), so tests never touch the real model/ or data/.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const TEST_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "ft-pipeline-test-"));
process.env.FT_ROOT = TEST_ROOT;
fs.mkdirSync(path.join(TEST_ROOT, "model"), { recursive: true });
fs.mkdirSync(path.join(TEST_ROOT, "data"), { recursive: true });
process.on("exit", () => fs.rmSync(TEST_ROOT, { recursive: true, force: true }));
