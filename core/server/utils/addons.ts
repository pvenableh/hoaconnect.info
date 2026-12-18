/**
 * The server's add-on and module checks (docs/spec-connections.md, "Paid
 * add-on and the server check"; Decided 5). Built once, here, by the first
 * paid block; every later paid block uses them.
 *
 *   requireAddon(event, orgId, key)   402 `addon_required` unless the
 *                                     community's `active_addons` has it on
 *   requireModule(event, orgId, key)  404 `module_off` when the community
 *                                     turned the module off (a missing key is
 *                                     on, as useModules reads it)
 *
 * Neither makes a read of its own. The route adds `orgGateSpecs(orgId)` to the
 * getRoleContextWith batch it already makes and hands the rows to
 * `rememberOrgGate`; the checks then answer from that one row. A route that
 * never batched it gets one read here, kept for the rest of the request.
 *
 * Order matters: a route decides who the caller is first (a member gets 404
 * from the access gate), then asks these, so a 402 never tells a member that a
 * community has, or lacks, anything.
 */
import type { H3Event } from "h3";
import type { BatchSpec } from "./directus-graphql";
import { featureOn } from "#core/shared/finance/levels";
import { featureIsOn } from "#core/shared/features/feature-state";
import { ADDONS, hasAddon, type AddonKey } from "#core/shared/billing/addons";

/** The batch key the org gate rides under. */
export const ORG_GATE_KEY = "org_gate";

/** What the checks read from hoa_organizations. */
/** `feature_locks`: HOA Connect's locks, so a locked feature is off here as it is in the dock. */
export const ORG_GATE_FIELDS = ["id", "active_addons", "modules", "feature_locks", "is_demo"] as const;

export interface OrgGateRow {
  readonly id?: string | null;
  readonly active_addons?: unknown;
  readonly modules?: unknown;
  readonly feature_locks?: unknown;
  readonly is_demo?: boolean | null;
}

/** The spec to add to a route's role-context batch. */
export function orgGateSpecs(orgId: string): Record<typeof ORG_GATE_KEY, BatchSpec> {
  return {
    [ORG_GATE_KEY]: {
      collection: "hoa_organizations",
      filter: { id: { _eq: orgId } },
      fields: ORG_GATE_FIELDS,
      limit: 1,
    },
  };
}

type GateCache = Record<string, OrgGateRow | null>;

function cacheOf(event: H3Event): GateCache {
  const context = ((event as { context?: Record<string, unknown> }).context ??= {}) as Record<string, unknown>;
  return (context.orgGate ??= {}) as GateCache;
}

/** Keep the gate row the route's batch read, for the checks below. */
export function rememberOrgGate(event: H3Event, orgId: string, rows: Partial<Record<string, any[]>>): OrgGateRow | null {
  const row = (rows[ORG_GATE_KEY]?.[0] ?? null) as OrgGateRow | null;
  cacheOf(event)[orgId] = row;
  return row;
}

/** The gate row: the remembered one, or one read now (and remembered). */
export async function orgGateOf(event: H3Event, orgId: string): Promise<OrgGateRow | null> {
  const cache = cacheOf(event);
  if (orgId in cache) return cache[orgId] ?? null;
  const rows = await readItemsBatch(orgGateSpecs(orgId));
  return rememberOrgGate(event, orgId, rows);
}

// ── Pure answers ────────────────────────────────────────────────────────────

/**
 * Whether the module is on in a `modules` map: a missing or null key is on. A
 * finance feature also needs its level (core/shared/finance/levels.ts).
 */
export function moduleOn(modules: unknown, key: string): boolean {
  return featureOn(modules, key);
}

/**
 * Whether the module is on for the community, as the dock reads it: its switch,
 * its finance level, its parent and HOA Connect's lock (feature-state.ts). Use
 * this, not `moduleOn`, wherever the gate row is at hand.
 */
export function gateOn(org: OrgGateRow | null | undefined, key: string): boolean {
  if (!org) return false;
  return featureIsOn({ modules: org.modules, feature_locks: org.feature_locks }, key);
}

/** Whether the community has the add-on on. */
export function addonOn(org: OrgGateRow | null | undefined, key: AddonKey): boolean {
  return hasAddon(org?.active_addons, key);
}

// ── Checks ──────────────────────────────────────────────────────────────────

/** 402 `addon_required` unless the community has `key` on. */
export async function requireAddon(event: H3Event, orgId: string, key: AddonKey): Promise<void> {
  const org = await orgGateOf(event, orgId);
  if (addonOn(org, key)) return;
  throw createError({
    statusCode: 402,
    statusMessage: `This needs the ${ADDONS[key].name} add-on. An admin can turn it on in Setup.`,
    data: { reason: "addon_required", addon: key },
  });
}

/** 404 `module_off` when the community turned the module off. */
export async function requireModule(event: H3Event, orgId: string, key: string): Promise<void> {
  await requireAnyModule(event, orgId, [key]);
}

/** 404 `module_off` when the community has every one of `keys` off or locked. */
export async function requireAnyModule(event: H3Event, orgId: string, keys: readonly string[]): Promise<void> {
  const org = await orgGateOf(event, orgId);
  if (org && keys.some((k) => gateOn(org, k))) return;
  throw createError({ statusCode: 404, statusMessage: "Not found", data: { reason: "module_off", module: keys[0] } });
}
