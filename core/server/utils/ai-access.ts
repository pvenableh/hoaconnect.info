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
import { readItems } from "@directus/sdk";
import { aiAccessFor, AI_SURFACES, normalizePolicy, type AiAccess, type AiCaller, type AiSurface } from "#core/shared/ai/access";
import { aiCallerFrom } from "#core/shared/ai/people";
import { roleIdOf } from "#core/shared/ops/permissions";
import { isCurrentBoardTerm, todayUtc, type RoleBoardTerm } from "#core/shared/roles/role-context";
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

  const who = aiCallerFrom(membership, terms, {
    userId,
    globalRoleId: roleIdOf(session?.user?.role),
    roles,
    orgId,
  });

  return { who, override: membership?.ai_access };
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

/**
 * 402 `{ error: "member_cap" }` once the session user has spent the community's
 * per-person monthly cap (§2.10). The period is the allowance's: the calendar
 * month, UTC. One read, and only in a community that set a cap.
 */
async function requireUnderMemberCap(event: H3Event, orgId: string): Promise<void> {
  const cap = normalizePolicy((await featureOrgFor(event, orgId)).ai_access).member_monthly_credits;
  if (cap === null) return;
  const session = await getUserSession(event);
  const userId = session?.user?.id;
  if (!userId) return;
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const debits = (await getTypedDirectus().request(
    readItems("ai_transactions" as any, {
      filter: { organization: { _eq: orgId }, user: { _eq: userId }, type: { _eq: "debit" }, date_created: { _gte: monthStart } },
      fields: ["credits"],
      limit: -1,
    } as any),
  )) as Array<{ credits?: number | null }>;
  if (debits.reduce((sum, d) => sum + Number(d.credits ?? 0), 0) < cap) return;
  throw createError({ statusCode: 402, statusMessage: "Monthly limit reached", data: { error: "member_cap" } });
}

/**
 * 403 `{ ai: surface, why }` unless the session user may use `surface` in
 * `orgId`. A route that calls a model passes `spends`: it also gets the
 * per-person cap.
 */
export async function requireAiAccess(
  event: H3Event,
  surface: AiSurface,
  orgId: string,
  opts: { spends?: boolean } = {},
): Promise<void> {
  const id = String(orgId || "").trim();
  if (!id) throw createError({ statusCode: 400, message: "orgId is required" });
  const { allowed, why } = (await aiAccessForEvent(event, id))[surface];
  if (allowed) {
    if (opts.spends) await requireUnderMemberCap(event, id);
    return;
  }
  throw createError({
    statusCode: 403,
    statusMessage: why === "feature_off" || why === "locked" ? "Feature off" : "AI not available",
    data: { ai: surface, why },
  });
}
