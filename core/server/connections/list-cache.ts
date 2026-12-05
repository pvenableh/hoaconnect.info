/**
 * The 30-second list cache (docs/spec-connections.md, "Pass-through, not
 * stored"): events, people, doors and cameras, per community and connection, so a page
 * that re-renders or pages back does not call the provider each time. Never
 * photos or snapshots.
 *
 * In memory only: it dies with the server instance and is never written
 * anywhere. A hit still logs the view (the route does that, not this file):
 * the log records who looked, not who made the provider answer.
 *
 * Entries are cleared when an admin replaces a connection's credentials,
 * pauses or deletes it, or when an add-on change pauses it. Another server
 * instance does not hear about those, so:
 *   - every key carries a fingerprint of the sealed secret the route read, so
 *     replaced credentials miss the old entries on every instance;
 *   - a route checks the row's status before it looks here, so a paused
 *     connection is never answered from the cache.
 */
import { createHash } from "node:crypto";

/** How long a list answer is reused. */
export const LIST_CACHE_TTL_MS = 30_000;

/** At most this many entries per server instance; the oldest go first. */
export const LIST_CACHE_MAX_ENTRIES = 500;

/** `units`: the door system's person → unit map, read beside events. */
export const LIST_CACHE_KINDS = ["events", "people", "doors", "cameras", "units"] as const;
export type ListCacheKind = (typeof LIST_CACHE_KINDS)[number];

interface Entry {
  readonly orgId: string;
  readonly connectionId: string;
  readonly expires: number;
  readonly value: unknown;
}

const entries = new Map<string, Entry>();

export interface ListCacheKey {
  readonly orgId: string;
  readonly connectionId: string;
  /** The sealed secret as read: its fingerprint ties an entry to these credentials. */
  readonly secret: string | null | undefined;
  readonly kind: ListCacheKind;
  /** The request's own parameters (cursor, page size, filters). */
  readonly params?: Record<string, unknown>;
}

function fingerprint(secret: string | null | undefined): string {
  return createHash("sha256").update(String(secret ?? "")).digest("base64url").slice(0, 16);
}

function keyOf(k: ListCacheKey): string {
  const params = Object.entries(k.params ?? {})
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return JSON.stringify([k.orgId, k.connectionId, fingerprint(k.secret), k.kind, params]);
}

/**
 * The cached answer for `key`, or `load()`'s, kept for 30 seconds. A load that
 * throws is not kept.
 */
export async function cachedList<T>(key: ListCacheKey, load: () => Promise<T>, now: () => number = Date.now): Promise<T> {
  const k = keyOf(key);
  const at = now();
  const hit = entries.get(k);
  if (hit && hit.expires > at) return hit.value as T;
  if (hit) entries.delete(k);

  const value = await load();
  entries.set(k, { orgId: key.orgId, connectionId: key.connectionId, expires: now() + LIST_CACHE_TTL_MS, value });
  while (entries.size > LIST_CACHE_MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }
  return value;
}

/** Forget every entry of these connections (credentials replaced, paused, deleted). */
export function clearConnectionCache(connectionIds: readonly string[]): number {
  const ids = new Set(connectionIds.filter(Boolean));
  if (!ids.size) return 0;
  let n = 0;
  for (const [k, e] of entries) {
    if (ids.has(e.connectionId)) {
      entries.delete(k);
      n++;
    }
  }
  return n;
}

/** How many entries are held (tests). */
export function listCacheSize(): number {
  return entries.size;
}

/** Forget everything (tests). */
export function resetListCache(): void {
  entries.clear();
}
