/**
 * One write at a time for a key, in this server process: a write that reads
 * first (or that Directus selects and then updates) would otherwise pass its
 * check beside another in flight. Two server processes do not wait for each
 * other, so what is written must still make sense if both land.
 */
const queues = new Map<string, Promise<unknown>>();

export function inTurn<T>(key: string, run: () => Promise<T>): Promise<T> {
  const prev = queues.get(key) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(run);
  const tail = next.catch(() => undefined);
  queues.set(key, tail);
  tail.then(() => {
    if (queues.get(key) === tail) queues.delete(key);
  });
  return next;
}

/**
 * One save at a time per community for the `modules` map. Every write merges
 * one key into the stored map (read, then write), so two in flight together
 * would each write a map missing the other's key.
 */
export const inOrgModulesQueue = <T>(orgId: string, run: () => Promise<T>): Promise<T> => inTurn(`modules:${orgId}`, run);
