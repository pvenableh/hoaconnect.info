/**
 * featureState — one answer to "is this feature on for this community?".
 *
 * Two layers: the org admin's toggle (`modules`) and the platform operator's
 * lock (`feature_locks`, with a reason). A lock beats the toggle and always
 * reads as off (spec §7 Q1). A child key (`ai_ask`...) is off when its parent
 * is off or locked; a parent switched back on restores each child's own
 * stored value. The finance level ceiling stays authoritative for its keys.
 *
 * Pure: no Vue, no Directus, no clock.
 */
import { FINANCE_FEATURES, featureOn } from "../finance/levels";

export type FeatureKey =
  | "feed" | "meetings" | "polls" | "ideas" | "requests" | "projects" | "moderation"
  | "documents" | "files" | "rules" | "governing" | "directory" | "vendors" | "pets"
  | "vehicles" | "leases" | "payments" | "expenses" | "funds" | "financial_reports"
  | "email" | "board" | "channels" | "responsibilities" | "spaces" | "pages" | "security"
  | "attention" | "ai" | "ai_ask" | "ai_draft" | "ai_notices" | "ai_director";

export interface FeatureLock {
  reason: string;
  locked_at: string;
  by?: string;
}
export type FeatureLocks = Record<string, FeatureLock>;

export type FeatureState =
  | { state: "on" }
  | { state: "off"; via?: FeatureKey }
  | { state: "locked"; reason: string; lockedAt: string; by?: string; via?: FeatureKey };

export const FEATURE_PARENTS: Readonly<Record<string, FeatureKey>> = {
  ai_ask: "ai",
  ai_draft: "ai",
  ai_notices: "ai",
  ai_director: "ai",
};

/** Core apps are never toggleable or lockable. */
const ALWAYS_ON = ["dashboard", "home", "settings"];

function lockOf(locks: unknown, key: string): FeatureLock | null {
  if (!locks || typeof locks !== "object") return null;
  const l = (locks as Record<string, unknown>)[key];
  if (!l || typeof l !== "object") return null;
  const o = l as Record<string, unknown>;
  return {
    reason: typeof o.reason === "string" ? o.reason : "",
    locked_at: typeof o.locked_at === "string" ? o.locked_at : "",
    by: typeof o.by === "string" ? o.by : undefined,
  };
}

function asLocked(l: FeatureLock, via?: FeatureKey): FeatureState {
  return {
    state: "locked",
    reason: l.reason,
    lockedAt: l.locked_at,
    ...(l.by ? { by: l.by } : {}),
    ...(via ? { via } : {}),
  };
}

export function featureState(
  org: { modules?: unknown; feature_locks?: unknown } | null | undefined,
  key: FeatureKey | string,
): FeatureState {
  if (ALWAYS_ON.includes(key)) return { state: "on" };
  const modules = org?.modules;
  const locks = org?.feature_locks;

  const own = lockOf(locks, key);
  if (own) return asLocked(own);

  const parent = FEATURE_PARENTS[key];
  if (parent) {
    const parentLock = lockOf(locks, parent);
    if (parentLock) return asLocked(parentLock, parent);
    if (!featureOn(modules, parent)) return { state: "off", via: parent };
  }

  return featureOn(modules, key) ? { state: "on" } : { state: "off" };
}

export const featureIsOn = (org: Parameters<typeof featureState>[0], key: string): boolean =>
  featureState(org, key).state === "on";

/** Any money surface on, locks included: whether residents may read the money record. */
export const anyFinanceIsOn = (org: Parameters<typeof featureState>[0]): boolean =>
  FINANCE_FEATURES.some((f) => featureIsOn(org, f));

/**
 * Client view: the public org payload carries `locked_keys` (no reasons, Q5).
 * Reads as the same resolver with reason-less locks.
 */
export function orgWithLockedKeys(
  org: { modules?: unknown; locked_keys?: unknown } | null | undefined,
): { modules?: unknown; feature_locks?: unknown } {
  const keys = Array.isArray(org?.locked_keys) ? (org!.locked_keys as unknown[]).filter((k): k is string => typeof k === "string") : [];
  const feature_locks: FeatureLocks = {};
  for (const k of keys) feature_locks[k] = { reason: "", locked_at: "" };
  return { modules: org?.modules, feature_locks };
}
