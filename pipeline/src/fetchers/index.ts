import { fetchFred } from "./fred.ts";
import { fetchIndeed } from "./indeed.ts";
import { fetchZillow } from "./zillow.ts";
import type { Fetcher } from "./types.ts";

/** Implemented source methods. Anything else (manual, epoch, census-btos, nyfed) is skipped. */
export const FETCHERS: Record<string, Fetcher> = { fred: fetchFred, indeed: fetchIndeed, zillow: fetchZillow };
