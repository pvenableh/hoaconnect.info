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
}

// `feature_locks` is added by P3b's schema script. Until it exists a read that
// names it fails; fall back to `modules` only and remember not to ask again.
let locksFieldMissing = false;

export async function loadFeatureOrg(orgId: string): Promise<FeatureOrg> {
  const admin = getTypedDirectus();
  if (!locksFieldMissing) {
    try {
      return ((await admin.request(readItem("hoa_organizations", orgId, { fields: ["modules", "feature_locks"] } as any))) ||
        {}) as FeatureOrg;
    } catch (err: any) {
      const status = err?.response?.status ?? err?.statusCode;
      if (status !== 400 && status !== 403) throw err;
      locksFieldMissing = true;
    }
  }
  return ((await admin.request(readItem("hoa_organizations", orgId, { fields: ["modules"] } as any))) || {}) as FeatureOrg;
}

/**
 * Org rows for a cron loop, with the feature fields in the SAME read (no second
 * read per org). Same fallback as loadFeatureOrg while `feature_locks` is absent.
 */
export async function readOrgsWithFeatures(filter: Record<string, unknown>, fields: string[]): Promise<any[]> {
  const admin = getTypedDirectus();
  const run = (f: string[]) =>
    admin.request(readItems("hoa_organizations", { filter, fields: f, limit: -1 } as any)) as Promise<any[]>;
  if (!locksFieldMissing) {
    try {
      return (await run([...fields, "modules", "feature_locks"])) || [];
    } catch (err: any) {
      const status = err?.response?.status ?? err?.statusCode;
      if (status !== 400 && status !== 403) throw err;
      locksFieldMissing = true;
    }
  }
  return (await run([...fields, "modules"])) || [];
}

/** Tests only: forget that the locks field was missing. */
export function __resetFeatureLocksProbe() {
  locksFieldMissing = false;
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

/**
 * The org's name and parsed locks for the operator route. Unlike the read path,
 * a missing `feature_locks` field is an error here: a lock that cannot be stored
 * must not look like it worked.
 */
export async function loadFeatureLocks(
  orgId: string,
): Promise<{ name: string; locks: Record<string, { reason: string; locked_at: string; by?: string }> }> {
  const row = (await getTypedDirectus()
    .request(readItem("hoa_organizations", orgId, { fields: ["id", "name", "feature_locks"] } as any))
    .catch((err: any) => {
      const status = err?.response?.status ?? err?.statusCode;
      if (status === 404) throw createError({ statusCode: 404, message: "Community not found" });
      throw createError({
        statusCode: 409,
        message: "The feature_locks field has not been created yet. Run scripts/add-org-feature-locks-field.ts first.",
      });
    })) as any;
  const raw = row?.feature_locks;
  return { name: row?.name ?? orgId, locks: raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {} };
}
