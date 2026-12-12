/**
 * requireAiAccess: who may use an AI surface (docs/plan-ai-access.md §3).
 *
 * Order inside a route: authenticate, role gate, then this, so a wrong-role
 * caller gets 401/403 before any AI setting is revealed. It replaces
 * requireFeature for person-facing AI routes: the feature switch is the first
 * of its checks. Crons act for the community and keep requireFeature.
 *
 * No read of its own for a normal caller: the community row is the one
 * requireFeature read (featureOrgFor), and the caller's membership is the
 * access snapshot the role gate already read.
 */
import type { H3Event } from "h3";
import { aiAccessFor, AI_SURFACES, type AiAccess, type AiCaller, type AiSurface } from "#core/shared/ai/access";
import { boardTitleToActor, type Actor } from "#core/shared/permissions";
import { roleIdOf } from "#core/shared/ops/permissions";
import { isCurrentBoardTerm, resolveRoleContext, todayUtc, type RoleBoardTerm } from "#core/shared/roles/role-context";
import { accessSnapshot } from "./access-snapshot";
import { featureOrgFor } from "./features";
import { pickMembership, readRoleInputsOneByOne, serverRoleIds } from "./role-context";

/** The session user as the resolver sees them in `orgId`, and their stored override. */
async function aiCallerFor(event: H3Event, orgId: string): Promise<{ who: AiCaller; override: unknown }> {
  const session = await getUserSession(event);
  const userId: string | null = session?.user?.id ?? null;
  const roles = serverRoleIds();

  let membership: any = null;
  let terms: RoleBoardTerm[] = [];
  if (userId) {
    const snapshot = await accessSnapshot(event, orgId, "base");
    if (snapshot) {
      membership = pickMembership(snapshot.mine);
      const today = todayUtc();
      terms = (membership?.board_member_terms ?? []).filter((t: any) => isCurrentBoardTerm(t, today));
    } else {
      ({ membership, terms } = await readRoleInputsOneByOne(userId, orgId));
    }
  }

  const context = resolveRoleContext(membership, terms, null, {
    userId,
    globalRoleId: roleIdOf(session?.user?.role),
    roles,
    orgId,
  });

  // The hats the AI ceilings and groups ask about, as resolveActors derives them.
  const actors: Actor[] = [];
  if (context.hats.admin) actors.push("admin");
  if (context.active) {
    actors.push("member");
    const office = boardTitleToActor((terms[0]?.title ?? null) as any);
    if (office) actors.push(office);
    if (roles.propertyManager && roleIdOf(membership?.role) === roles.propertyManager) actors.push("property_manager");
  }

  return { who: { context, actors }, override: membership?.ai_access };
}

/** Every surface for the session user in `orgId`, with why. */
export async function aiAccessForEvent(event: H3Event, orgId: string): Promise<Record<AiSurface, AiAccess>> {
  const [org, { who, override }] = await Promise.all([featureOrgFor(event, orgId), aiCallerFor(event, orgId)]);
  return aiAccessFor(org, who, override);
}

/** The `ai` map the capabilities and role-context payloads carry. */
export async function aiAllowedFor(event: H3Event, orgId: string): Promise<Record<AiSurface, boolean>> {
  const access = await aiAccessForEvent(event, orgId);
  return Object.fromEntries(AI_SURFACES.map((s) => [s, access[s].allowed])) as Record<AiSurface, boolean>;
}

/** 403 `{ ai: surface, why }` unless the session user may use `surface` in `orgId`. */
export async function requireAiAccess(event: H3Event, surface: AiSurface, orgId: string): Promise<void> {
  const id = String(orgId || "").trim();
  if (!id) throw createError({ statusCode: 400, message: "orgId is required" });
  const { allowed, why } = (await aiAccessForEvent(event, id))[surface];
  if (allowed) return;
  throw createError({
    statusCode: 403,
    statusMessage: why === "feature_off" || why === "locked" ? "Feature off" : "AI not available",
    data: { ai: surface, why },
  });
}
