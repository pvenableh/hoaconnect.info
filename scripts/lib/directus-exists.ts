/**
 * "Does this collection, field or relation exist?" for the idempotent schema
 * scripts, answered only when Directus actually answered.
 *
 * The scripts' old check treated ANY failure as "absent": a 503 ("Under
 * pressure"), a timeout or a dropped connection made an existing field look
 * missing, and the script went on to create it. Here:
 *
 *   2xx           exists
 *   403, 404      absent (an admin token gets 403 for a collection, field or
 *                 relation that does not exist: Directus does not say which)
 *   429, 5xx,     retried with backoff, then the run stops with an error
 *   network error
 *   anything else the run stops (a 401 is a bad token, not an absent field)
 *
 * Only reads retry. A write that fails stops the run; the scripts are
 * idempotent, so the operator reruns.
 */

export interface ExistsOptions {
  readonly baseUrl: string;
  readonly token: string;
  /** Tries in all, the first included. */
  readonly attempts?: number;
  /** First backoff; doubles each retry. */
  readonly baseDelayMs?: number;
  readonly fetchImpl?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
  /** Told about each retry, for the script's log. */
  readonly onRetry?: (info: { endpoint: string; attempt: number; reason: string; waitMs: number }) => void;
}

export class DirectusProbeError extends Error {
  constructor(
    readonly endpoint: string,
    readonly reason: string
  ) {
    super(`Could not tell whether ${endpoint} exists (${reason}). Nothing was assumed; rerun when Directus answers.`);
    this.name = "DirectusProbeError";
  }
}

const RETRYABLE = new Set([429, 500, 502, 503, 504]);
const ABSENT = new Set([403, 404]);

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function directusExists(endpoint: string, options: ExistsOptions): Promise<boolean> {
  const attempts = Math.max(1, options.attempts ?? 5);
  const baseDelay = options.baseDelayMs ?? 1000;
  const doFetch = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? realSleep;
  let reason = "no answer";

  for (let attempt = 1; attempt <= attempts; attempt++) {
    let status: number | null = null;
    try {
      const res = await doFetch(`${options.baseUrl}${endpoint}`, {
        headers: { Authorization: `Bearer ${options.token}` },
      });
      status = res.status;
      // Drain the body so the connection is reused.
      await res.text().catch(() => undefined);
    } catch (e) {
      reason = `network error: ${e instanceof Error ? e.message : String(e)}`;
    }

    if (status !== null) {
      if (status >= 200 && status < 300) return true;
      if (ABSENT.has(status)) return false;
      if (!RETRYABLE.has(status)) throw new DirectusProbeError(endpoint, `HTTP ${status}`);
      reason = `HTTP ${status}`;
    }

    if (attempt < attempts) {
      const waitMs = baseDelay * 2 ** (attempt - 1);
      options.onRetry?.({ endpoint, attempt, reason, waitMs });
      await sleep(waitMs);
    }
  }
  throw new DirectusProbeError(endpoint, `${reason} after ${attempts} tries`);
}
