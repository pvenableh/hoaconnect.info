// The role config behind the home (docs/plan-home-hybrid.md (a), step 12):
// every role's home is the same three parts (the stack, your tiles, What's
// new); a role differs only in the SOURCES its stack reads, its tile catalog
// (ROLE_TILES in tiles.ts) and its one header action.
//
// Pure on purpose. `homeFor` reads a RoleContext (who one person is in one
// community) and returns the keys; it names content, it does not build it.
//
// Hats add, never switch: a person who is an owner and on the board gets both
// sets, deduped, the higher-priority role's first.
import type { RoleContext } from "../roles/role-context";

export type HomeRole = "admin" | "manager" | "board" | "team" | "owner" | "tenant";

/** Display order and merge priority: the widest responsibility reads first. */
export const HOME_ROLE_ORDER: readonly HomeRole[] = [
  "admin",
  "manager",
  "board",
  "team",
  "owner",
  "tenant",
];

/**
 * The stack's sources (docs/plan-home-hybrid.md (a)): what each hat reads to
 * deal its cards. The gatherer (useHomeNeeds) maps each key to a fetch and an
 * adapter in core/shared/home/need-sources.ts.
 */
export type NeedSourceKey =
  | "setup-health"
  | "approvals"
  | "decide-do"
  | "proposals"
  | "ack-tracking"
  | "form-tracking"
  | "contracts"
  | "project-dates"
  | "delegated-queue"
  | "my-tasks"
  | "area-queue"
  | "up-next"
  | "notices"
  | "forms-to-sign";

/** The one action top right of the home (the calm-shell shape rule). */
export type HeaderAction = "new-menu" | "new-request";

export interface HomeConfig {
  /** In the order the role reads them; the stack ranks across all of them. */
  sources: readonly NeedSourceKey[];
  header: HeaderAction | null;
}

/** Plan (a), role by role. The tiles each role may pick are ROLE_TILES (tiles.ts). */
export const ROLE_HOMES: Record<HomeRole, HomeConfig> = {
  admin: { sources: ["setup-health", "approvals", "decide-do", "ack-tracking", "form-tracking", "contracts", "project-dates"], header: "new-menu" },
  // Approvals only for a manager who holds money:read; the gatherer checks the capability.
  // The assistant's proposals reach a manager and the board too (the header's
  // "N waiting" counts them); an admin gets them through decide-do instead.
  manager: { sources: ["delegated-queue", "approvals", "proposals"], header: null },
  board: { sources: ["approvals", "ack-tracking", "form-tracking", "contracts", "project-dates", "proposals"], header: null },
  team: { sources: ["my-tasks", "area-queue"], header: null },
  // Up next carries dues, votes and the next meeting (RSVP).
  owner: { sources: ["up-next", "notices", "forms-to-sign"], header: "new-request" },
  // A charge only if billed: the gatherer passes up-next a tenant's charges only then.
  tenant: { sources: ["notices", "forms-to-sign", "up-next"], header: "new-request" },
};

export interface HomeBands {
  /** Every role this person holds here, in priority order. */
  roles: HomeRole[];
  /** The union of the hats' sources, first hat's order. */
  sources: NeedSourceKey[];
  /** The widest hat's header action. */
  header: HeaderAction | null;
}

/**
 * The roles a context holds. Residency gives owner or tenant; the hats give the
 * rest; a helper or committee grant is the team role. A membership that is over
 * (nothing resolved) holds none.
 */
export function homeRoles(ctx: RoleContext | null | undefined): HomeRole[] {
  if (!ctx) return [];
  const held = new Set<HomeRole>();
  if (ctx.hats.admin) held.add("admin");
  if (ctx.hats.manager) held.add("manager");
  if (ctx.hats.board) held.add("board");
  if (ctx.helps.length > 0) held.add("team");
  if (ctx.residency === "owner") held.add("owner");
  if (ctx.residency === "tenant") held.add("tenant");
  return HOME_ROLE_ORDER.filter((r) => held.has(r));
}

function union<T>(lists: readonly (readonly T[])[]): T[] {
  return [...new Set(lists.flat())];
}

/** Compose a home for a set of hats: sources deduped, first hat's order wins. */
export function homeForRoles(roles: readonly HomeRole[]): HomeBands {
  const ordered = HOME_ROLE_ORDER.filter((r) => roles.includes(r));
  return {
    roles: ordered,
    sources: union(ordered.map((r) => ROLE_HOMES[r].sources)),
    header: ordered.map((r) => ROLE_HOMES[r].header).find((h) => h !== null) ?? null,
  };
}

/** The home for one person in one community. */
export function homeFor(ctx: RoleContext | null | undefined): HomeBands {
  return homeForRoles(homeRoles(ctx));
}
