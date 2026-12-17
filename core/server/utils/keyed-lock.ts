/**
 * Run work one at a time per key, in the order it arrives, inside this server
 * instance. A read-merge-write on one row (a person's app_prefs) loses the
 * first writer's key when a second request reads before the first has written;
 * queued here, the second reads what the first wrote. It cannot reach a
 * request that lands on another instance: Directus has no atomic JSON merge.
 */
const tails = new Map<string, Promise<unknown>>();

export async function withKeyedLock<T>(key: string, work: () => Promise<T>): Promise<T> {
  const before = tails.get(key) ?? Promise.resolve();
  const run = before.then(work, work);
  const tail = run.catch(() => {});
  tails.set(key, tail);
  try {
    return await run;
  } finally {
    if (tails.get(key) === tail) tails.delete(key);
  }
}
