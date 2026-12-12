/**
 * requireFeature — the server side of "off means off".
 *
 * Order inside a route: authenticate, role gate, then requireFeature, so a
 * wrong-role caller gets 401/403 before the feature state is revealed.
 *
 * Reads `modules` and `feature_locks` from hoa_organizations once per request
 * and caches on event.context.__features (Directus reads serialize, ~40 ms
 * each). A route that already loaded the org passes it via `seedFeatureOrg`.
 */
import type { H3Event } from "h3";
import { readItem, readItems } from "@directus/sdk";
import { featureState, type FeatureKey } from "#core/shared/features/feature-state";

export interface FeatureOrg {
  modules?: unknown;
  feature_locks?: unknown;
  ai_access?: unknown;
  /** "Help improve the assistant" (docs/plan-ai-access.md §2.17); false stores no text of a turn. */
  ai_improve_opt_in?: boolean | null;
}

// The org's switches, the operator's locks and the AI audience, in one read. A failed read
// rejects: with a lock in play, "could not read" must never mean "no locks".
export async function loadFeatureOrg(orgId: string): Promise<FeatureOrg> {
  return ((await getTypedDirectus().request(
    readItem("hoa_organizations", orgId, { fields: ["modules", "feature_locks", "ai_access", "ai_improve_opt_in"] } as any),
  )) || {}) as FeatureOrg;
}

/**
 * Org rows for a cron loop, with the feature fields in the SAME read (no second
 * read per org).
 */
export async function readOrgsWithFeatures(filter: Record<string, unknown>, fields: string[]): Promise<any[]> {
  return ((await getTypedDirectus().request(
    readItems("hoa_organizations", { filter, fields: [...fields, "modules", "feature_locks"], limit: -1 } as any),
  )) || []) as any[];
}

type Cache = Map<string, Promise<FeatureOrg>>;

/** Hand over an org row the route already read, so no second read happens. */
export function seedFeatureOrg(event: H3Event, orgId: string, org: FeatureOrg) {
  const ctx = event.context as any;
  (ctx.__features ||= new Map() as Cache).set(orgId, Promise.resolve(org));
}

export function featureOrgFor(event: H3Event, orgId: string): Promise<FeatureOrg> {
  const ctx = event.context as any;
  const cache: Cache = (ctx.__features ||= new Map());
  let hit = cache.get(orgId);
  if (!hit) {
    hit = loadFeatureOrg(orgId);
    cache.set(orgId, hit);
  }
  return hit;
}

function routeOrgId(event: H3Event): string {
  const p = (getRouterParam(event, "orgId") || getRouterParam(event, "hoa") || "").trim();
  if (p) return p;
  return String(getQuery(event).orgId || "").trim();
}

export async function requireFeature(event: H3Event, key: FeatureKey, orgId?: string): Promise<void> {
  const id = (orgId || routeOrgId(event)).trim();
  if (!id) throw createError({ statusCode: 400, message: "orgId is required" });
  const org = await featureOrgFor(event, id);
  const s = featureState(org, key);
  if (s.state === "on") return;
  throw createError({
    statusCode: 403,
    statusMessage: "Feature off",
    data: { feature: key, state: s.state, ...(s.state === "locked" ? { reason: s.reason } : {}) },
  });
}

export { featureIsOn } from "#core/shared/features/feature-state";

/** The org's name and parsed locks for the operator route. */
export async function loadFeatureLocks(
  orgId: string,
): Promise<{ name: string; locks: Record<string, { reason: string; locked_at: string; by?: string }> }> {
  const row = (await getTypedDirectus()
    .request(readItem("hoa_organizations", orgId, { fields: ["id", "name", "feature_locks"] } as any))
    .catch((err: any) => {
      if ((err?.response?.status ?? err?.statusCode) === 404) throw createError({ statusCode: 404, message: "Community not found" });
      throw err;
    })) as any;
  const raw = row?.feature_locks;
  return { name: row?.name ?? orgId, locks: raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {} };
}
