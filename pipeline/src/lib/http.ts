/** Small polite HTTP helper: fixed User-Agent, 20s timeout, one retry on network errors / 429 / 5xx. */
export const USER_AGENT = "future-timeline-bot/0.1";

export class HttpError extends Error {
  status: number;
  url: string;
  constructor(status: number, url: string, body: string) {
    super(`HTTP ${status} for ${url}${body ? `: ${body.slice(0, 160).replace(/\s+/g, " ")}` : ""}`);
    this.status = status;
    this.url = url;
  }
}

export interface HttpOptions {
  timeoutMs?: number;
  retries?: number;
  headers?: Record<string, string>;
}

/** Signature used by fetchers so tests can inject fixtures instead of hitting the network. */
export type GetText = (url: string, opts?: HttpOptions) => Promise<string>;

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export const getText: GetText = async (url, opts = {}) => {
  const { timeoutMs = 20_000, retries = 1, headers = {} } = opts;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(1500 * attempt);
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": USER_AGENT, "Accept": "*/*", ...headers },
        signal: AbortSignal.timeout(timeoutMs),
        redirect: "follow",
      });
      const body = await res.text();
      if (res.ok) return body;
      const err = new HttpError(res.status, url, body);
      if (res.status === 429 || res.status >= 500) { lastErr = err; continue; }
      throw err; // other 4xx: don't retry
    } catch (e) {
      if (e instanceof HttpError && e.status < 500 && e.status !== 429) throw e;
      lastErr = e;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
};

export async function getJson<T = unknown>(url: string, opts?: HttpOptions, get: GetText = getText): Promise<T> {
  const text = await get(url, { ...opts, headers: { Accept: "application/json", ...(opts?.headers ?? {}) } });
  try { return JSON.parse(text) as T; } catch { throw new Error(`invalid JSON from ${url}: ${text.slice(0, 120)}`); }
}

/** Memoizing wrapper so several indicators sharing one big CSV download it once per run. */
export function cachedGet(get: GetText = getText): GetText {
  const cache = new Map<string, Promise<string>>();
  return (url, opts) => {
    let p = cache.get(url);
    if (!p) { p = get(url, opts); cache.set(url, p); p.catch(() => cache.delete(url)); }
    return p;
  };
}

/** Run async tasks with bounded concurrency, preserving input order in the output. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  });
  await Promise.all(workers);
  return out;
}

export function errMsg(e: unknown): string {
  if (e instanceof Error) {
    const cause = (e as { cause?: unknown }).cause;
    if (e.name === "TimeoutError") return "timeout";
    return cause instanceof Error ? `${e.message} (${cause.message})` : e.message;
  }
  return String(e);
}
