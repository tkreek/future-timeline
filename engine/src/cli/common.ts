import { DEFAULT_OPTIONS } from "../update.ts";
import type { UpdateOptions } from "../update.ts";
import { flagNumber } from "../util.ts";
import type { Args } from "../util.ts";

export function updateOptions(args: Args): UpdateOptions {
  const o = {
    tau: flagNumber(args, "tau", DEFAULT_OPTIONS.tau),
    floor: flagNumber(args, "floor", DEFAULT_OPTIONS.floor),
    cap: flagNumber(args, "cap", DEFAULT_OPTIONS.cap),
    sigmaFloorFrac: DEFAULT_OPTIONS.sigmaFloorFrac,
  };
  if (!(o.tau >= 0)) throw new Error("--tau must be >= 0");
  if (!(o.floor >= 0 && o.floor * 3 <= 1)) throw new Error("--floor must be in [0, 1/3]");
  if (!(o.cap > 0)) throw new Error("--cap must be > 0");
  return o;
}

export function main(fn: () => void): void {
  try { fn(); } catch (e) { console.error(`error: ${(e as Error).message}`); process.exit(1); }
}
