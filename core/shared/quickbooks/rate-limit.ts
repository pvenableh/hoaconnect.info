/**
 * Per-realm request limiter (plan §12 R2: 500 per minute, 10 per second per
 * realm). Sliding windows over the instants of granted calls. Pure: the clock
 * is passed in. One limiter per realm, one process; the sync lease keeps it
 * to one writer.
 */

export interface RealmLimitOpts {
  perMinute: number;
  perSecond: number;
}

export type TakeResult = { ok: true } | { ok: false; waitMs: number };

export const DEFAULT_REALM_LIMITS: RealmLimitOpts = { perMinute: 500, perSecond: 10 };
/** Intuit's throttle answer: retry after 60 s. */
export const THROTTLE_RETRY_MS = 60_000;

export function createRealmLimiter(
  opts: RealmLimitOpts = DEFAULT_REALM_LIMITS,
  now: () => number = Date.now,
): { take(): TakeResult } {
  const stamps: number[] = [];
  return {
    take() {
      const t = now();
      while (stamps.length && stamps[0]! <= t - 60_000) stamps.shift();
      let wait = 0;
      // Window (t-1000, t]: a stamp leaves it when t reaches stamp + 1000.
      const inSecond = stamps.filter((s) => s > t - 1000);
      if (inSecond.length >= opts.perSecond) {
        wait = Math.max(wait, inSecond[inSecond.length - opts.perSecond]! + 1000 - t);
      }
      if (stamps.length >= opts.perMinute) {
        wait = Math.max(wait, stamps[stamps.length - opts.perMinute]! + 60_000 - t);
      }
      if (wait > 0) return { ok: false, waitMs: wait };
      stamps.push(t);
      return { ok: true };
    },
  };
}

type HeaderBag = Record<string, string | string[] | undefined> | { get(name: string): string | null };

function header(headers: HeaderBag | undefined, name: string): string | null {
  if (!headers) return null;
  if (typeof (headers as { get?: unknown }).get === "function") return (headers as { get(n: string): string | null }).get(name);
  for (const [k, v] of Object.entries(headers as Record<string, string | string[] | undefined>)) {
    if (k.toLowerCase() === name) return Array.isArray(v) ? (v[0] ?? null) : (v ?? null);
  }
  return null;
}

/** Milliseconds to wait after a throttled answer; null when the status is not a throttle. */
export function retryAfterMs(status: number, headers?: HeaderBag): number | null {
  if (status !== 429) return null;
  const raw = header(headers, "retry-after");
  const secs = raw === null ? NaN : Number(raw);
  return Number.isFinite(secs) && secs >= 0 ? Math.round(secs * 1000) : THROTTLE_RETRY_MS;
}
