/**
 * Who may use each AI surface (docs/plan-ai-access.md §3).
 *
 * Three checks, all required: the role ceiling, the feature switch and the
 * community's audience. The audience only narrows inside the ceiling; no
 * setting hands anyone more than their role can hold.
 *
 * Pure: no Vue, no Directus, no clock.
 */
import { featureState, type FeatureKey } from "../features/feature-state";
import type { Actor } from "../permissions";
import type { RoleContext } from "../roles/role-context";

export const AI_SURFACES = ["ask", "assistant", "draft", "notices", "director"] as const;
export type AiSurface = (typeof AI_SURFACES)[number];

/** Preset groups. An audience is a set of them; admins are always in. */
export const AI_GROUPS = ["officers", "board", "management", "owners", "tenants", "everyone"] as const;
export type AiGroup = (typeof AI_GROUPS)[number];

/** The org switch each surface sits behind. */
export const AI_SURFACE_FEATURE: Readonly<Record<AiSurface, FeatureKey>> = {
  ask: "ai_ask",
  assistant: "ai_ask",
  draft: "ai_draft",
  notices: "ai_notices",
  director: "ai_director",
};

/** `hoa_organizations.ai_access`. */
export interface AiPolicy {
  v: 1;
  audiences: Record<AiSurface, AiGroup[]>;
  member_monthly_credits: number | null;
}

/** `hoa_members.ai_access`: null inherits; `*` covers every surface. */
export type AiOverride = Partial<Record<AiSurface | "*", "allow" | "deny">>;

/** What an unset policy means: today's behaviour (§2.5). */
export const AI_DEFAULT_AUDIENCES: Readonly<Record<AiSurface, readonly AiGroup[]>> = {
  ask: ["everyone"],
  assistant: ["board", "management"],
  draft: ["board", "management"],
  notices: ["board", "management"],
  director: ["board"],
};

/**
 * Hats that can hold the composing surfaces (staff chat, drafting). Also the
 * gate `requireOrgComposeAccess` applies, so the two cannot drift.
 */
export const COMPOSE_ACTORS: ReadonlySet<Actor> = new Set<Actor>([
  "admin",
  "board_president",
  "board_vp",
  "board_treasurer",
  "board_secretary",
  "board_member",
  "property_manager",
]);

export const OFFICER_ACTORS: readonly Actor[] = ["board_president", "board_vp", "board_treasurer", "board_secretary"];

/** The caller, as the server already resolves them: role context and actor hats. */
export interface AiCaller {
  context: Pick<RoleContext, "membershipId" | "active" | "residency" | "hats">;
  actors: readonly Actor[];
}

export interface AiOrg {
  modules?: unknown;
  feature_locks?: unknown;
  ai_access?: unknown;
}

export type AiWhy = "on" | "feature_off" | "locked" | "not_in_audience" | "denied" | "role";
export interface AiAccess {
  allowed: boolean;
  why: AiWhy;
}

/** A plain object from a JSON column (or its string form); null for anything else. */
function jsonObject(input: unknown): Record<string, unknown> | null {
  let value = input;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/**
 * A stored policy, made safe. Nothing stored (or unreadable JSON) is the
 * defaults. A surface the policy does not mention keeps its default; one it
 * mentions gets only the groups we know, so junk narrows to admins and never
 * widens.
 */
export function normalizePolicy(input: unknown): AiPolicy {
  const raw = jsonObject(input);
  const stored = jsonObject(raw?.audiences) ?? {};
  const audiences = Object.fromEntries(
    AI_SURFACES.map((surface) => {
      if (!Object.hasOwn(stored, surface) || stored[surface] === null) {
        return [surface, [...AI_DEFAULT_AUDIENCES[surface]]];
      }
      const groups = Array.isArray(stored[surface]) ? (stored[surface] as unknown[]) : [];
      return [surface, AI_GROUPS.filter((g) => groups.includes(g))];
    }),
  ) as Record<AiSurface, AiGroup[]>;
  const cap = raw?.member_monthly_credits;
  return {
    v: 1,
    audiences,
    member_monthly_credits: typeof cap === "number" && Number.isInteger(cap) && cap >= 0 ? cap : null,
  };
}

/** A stored member override, with unknown keys and values dropped. */
export function normalizeOverride(input: unknown): AiOverride {
  const raw = jsonObject(input) ?? {};
  const out: AiOverride = {};
  for (const key of ["*", ...AI_SURFACES] as const) {
    const value = raw[key];
    if (value === "allow" || value === "deny") out[key] = value;
  }
  return out;
}

function isAdmin(who: AiCaller): boolean {
  return who.context.hats.admin || who.actors.includes("admin");
}

/** What the caller's role can hold at all, whatever the community sets. */
function withinCeiling(surface: AiSurface, who: AiCaller): boolean {
  // An active membership, or the platform App Admin, who needs none. A pending,
  // inactive or archived row has no AI, admin hat or not.
  const live = who.context.active || (!who.context.membershipId && isAdmin(who));
  if (!live) return false;
  // `notices` and `director` are wider than the §3.3 table: board and managers
  // work the action queue today, and seated board members use the Director
  // (§2.5 wins). Each route's own role gate still applies on top.
  switch (surface) {
    case "ask":
      return true;
    case "assistant":
    case "draft":
    case "notices":
      return isAdmin(who) || who.actors.some((a) => COMPOSE_ACTORS.has(a));
    case "director":
      return isAdmin(who) || who.context.hats.board;
  }
}

/** What the person's role can hold, whatever the community sets or switches. */
export function surfacesForRole(who: AiCaller): AiSurface[] {
  return AI_SURFACES.filter((surface) => withinCeiling(surface, who));
}

/**
 * The groups worth offering for a surface: those whose people can hold it at
 * all. An owner group on a staff surface would reach nobody new.
 */
export function groupsForSurface(surface: AiSurface): AiGroup[] {
  if (surface === "ask") return [...AI_GROUPS];
  return surface === "director" ? ["officers", "board"] : ["officers", "board", "management"];
}

export function inAiGroup(group: AiGroup, who: AiCaller): boolean {
  switch (group) {
    case "everyone":
      return who.context.active;
    case "officers":
      return who.actors.some((a) => OFFICER_ACTORS.includes(a));
    case "board":
      return who.context.hats.board;
    case "management":
      return who.context.hats.manager || who.actors.includes("property_manager");
    case "owners":
      return who.context.residency === "owner";
    case "tenants":
      return who.context.residency === "tenant";
  }
}

/**
 * Each surface for one person in one community, in order: feature off or
 * locked, role ceiling, admin, member deny, member allow, audience. A deny on
 * `*` or on the surface wins over an allow on the other.
 */
export function aiAccessFor(org: AiOrg | null | undefined, who: AiCaller, override?: unknown): Record<AiSurface, AiAccess> {
  const { audiences } = normalizePolicy(org?.ai_access);
  const own = normalizeOverride(override);

  const resolve = (surface: AiSurface): AiWhy => {
    const feature = featureState(org, AI_SURFACE_FEATURE[surface]).state;
    if (feature === "locked") return "locked";
    if (feature === "off") return "feature_off";
    if (!withinCeiling(surface, who)) return "role";
    // Admins are always in (§2.3, §5): a stored deny from before they were one does not apply.
    if (isAdmin(who)) return "on";
    if (own["*"] === "deny" || own[surface] === "deny") return "denied";
    if (own["*"] === "allow" || own[surface] === "allow") return "on";
    return audiences[surface].some((g) => inAiGroup(g, who)) ? "on" : "not_in_audience";
  };

  return Object.fromEntries(
    AI_SURFACES.map((surface) => {
      const why = resolve(surface);
      return [surface, { allowed: why === "on", why }];
    }),
  ) as Record<AiSurface, AiAccess>;
}
