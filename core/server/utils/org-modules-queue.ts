/**
 * One save at a time per community for the `modules` map. Every write merges
 * one key into the stored map (read, then write), so two in flight together
 * would each write a map missing the other's key.
 */
const saveQueue = new Map<string, Promise<unknown>>();

export function inOrgModulesQueue<T>(orgId: string, run: () => Promise<T>): Promise<T> {
  const prev = saveQueue.get(orgId) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(run);
  const tail = next.catch(() => undefined);
  saveQueue.set(orgId, tail);
  tail.then(() => {
    if (saveQueue.get(orgId) === tail) saveQueue.delete(orgId);
  });
  return next;
}
