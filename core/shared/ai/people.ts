/**
 * A community's people as the AI access settings see them
 * (docs/plan-ai-access.md §4 P3): the server builds one `AiPerson` per member,
 * and the settings screen runs the same resolver over them, so "reaches N
 * people" and each person's why follow a change before it is saved.
 *
 * Pure: no Vue, no Directus, no clock.
 */
import { boardTitleToActor, type Actor } from "../permissions";
import { roleIdOf } from "../ops/permissions";
import { resolveRoleContext, type RoleBoardTerm, type RoleIds, type RoleMembership } from "../roles/role-context";
import { featureState } from "../features/feature-state";
import {
  AI_GROUPS,
  AI_SURFACE_FEATURE,
  aiAccessFor,
  inAiGroup,
  normalizeOverride,
  normalizePolicy,
  surfacesForRole,
  type AiCaller,
  type AiGroup,
  type AiOrg,
  type AiOverride,
  type AiSurface,
} from "./access";

export const AI_SURFACE_LABELS: Readonly<Record<AiSurface, { label: string; description: string }>> = {
  ask: { label: "Ask the HOA", description: "Questions about the rules and records, answered. It never acts." },
  assistant: { label: "Staff assistant", description: "The chat panel that can propose actions." },
  draft: { label: "Draft with AI", description: "Writing emails, notices and pages." },
  notices: { label: "Suggested actions", description: "Things the assistant spots and offers to do." },
  director: { label: "Director", description: "Plans and briefings for the board." },
};

export const AI_GROUP_LABELS: Readonly<Record<AiGroup, string>> = {
  officers: "Officers",
  board: "Board",
  management: "Management",
  owners: "Owners",
  tenants: "Tenants",
  everyone: "Everyone",
};

/** A membership row and its current board terms, as the resolver sees the person. */
export function aiCallerFrom(
  membership: RoleMembership | null,
  terms: readonly RoleBoardTerm[],
  opts: { userId: string | null; globalRoleId: string | null; roles: RoleIds; orgId: string },
): AiCaller {
  const context = resolveRoleContext(membership, [...terms], null, opts);
  // The hats the AI ceilings and groups ask about, as resolveActors derives them.
  const actors: Actor[] = [];
  if (context.hats.admin) actors.push("admin");
  if (context.active) {
    actors.push("member");
    const office = boardTitleToActor((terms[0]?.title ?? null) as any);
    if (office) actors.push(office);
    if (opts.roles.propertyManager && roleIdOf(membership?.role) === opts.roles.propertyManager) actors.push("property_manager");
  }
  return { context, actors };
}

export interface AiPerson {
  id: string;
  name: string;
  /** Residency and units, e.g. "Owner · Unit 4". */
  detail: string;
  admin: boolean;
  who: AiCaller;
  override: AiOverride;
}

/** The person as sent to the client: only what the resolver reads. */
export function aiPersonOf(id: string, name: string, detail: string, caller: AiCaller, override: unknown): AiPerson {
  const { membershipId, active, residency, hats } = caller.context;
  return {
    id,
    name,
    detail,
    admin: hats.admin,
    who: { context: { membershipId, active, residency, hats }, actors: caller.actors },
    override: normalizeOverride(override),
  };
}

export function groupCounts(people: readonly AiPerson[]): Record<AiGroup, number> {
  return Object.fromEntries(
    AI_GROUPS.map((g) => [g, people.filter((p) => inAiGroup(g, p.who)).length]),
  ) as Record<AiGroup, number>;
}

/** How many people may use a surface right now. */
export function reachOf(surface: AiSurface, org: AiOrg, people: readonly AiPerson[]): number {
  return people.filter((p) => aiAccessFor(org, p.who, p.override)[surface].allowed).length;
}

export interface AiAccessLine {
  surface: AiSurface;
  allowed: boolean;
  /** Why, in a few words. */
  reason: string;
}

/** The surfaces that are switched on and that the person's role can hold, with why. */
export function accessLines(org: AiOrg, person: AiPerson): AiAccessLine[] {
  const access = aiAccessFor(org, person.who, person.override);
  const { audiences } = normalizePolicy(org.ai_access);
  return surfacesForRole(person.who)
    .filter((s) => featureState(org, AI_SURFACE_FEATURE[s]).state === "on")
    .map((surface) => {
      const { allowed, why } = access[surface];
      let reason: string;
      if (why === "denied") reason = "blocked for them";
      else if (!allowed) reason = "not in a chosen group";
      else if (person.admin) reason = "admin";
      else if (person.override["*"] === "allow" || person.override[surface] === "allow") reason = "added for them";
      else reason = audiences[surface].filter((g) => inAiGroup(g, person.who)).map((g) => AI_GROUP_LABELS[g]).join(", ");
      return { surface, allowed, reason };
    });
}

/**
 * The override to save: the person's choices for surfaces their role can hold
 * and `*`. A choice left on default, and one their role has outgrown, is
 * dropped (the server refuses the latter).
 */
export function overrideToSave(person: AiPerson, choices: AiOverride): AiOverride {
  const out: AiOverride = {};
  const keys = ["*", ...surfacesForRole(person.who)] as const;
  for (const key of keys) if (choices[key]) out[key] = choices[key];
  return out;
}
