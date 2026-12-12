/**
 * What the AI access settings routes share (docs/plan-ai-access.md §4 P3): who
 * may call them, and the community's people as ONE batched read with the
 * caller's own standing (Directus reads serialize).
 *
 * Admins and the billing account owner only; a property manager is neither.
 */
import type { H3Event } from "h3";
import { aiCallerFrom, aiPersonOf, type AiPerson } from "#core/shared/ai/people";
import { roleIdOf } from "#core/shared/ops/permissions";
import { isCurrentBoardTerm, todayUtc, type RoleBoardTerm } from "#core/shared/roles/role-context";
import { RESIDENCY_LABEL_FIELDS, residencyLabel } from "#core/shared/members/residency";
import { checkAdminAccess } from "./admin-auth";
import type { BatchSpec } from "./directus-graphql";
import { getRoleContextWith, ROLE_MEMBERSHIP_FIELDS, serverRoleIds } from "./role-context";

/** 401 without a session, 403 unless an admin or the billing account owner. Returns `extra`'s rows. */
export async function readAsAiAdmin<K extends string>(
  event: H3Event,
  orgId: string,
  extra: Record<K, BatchSpec>,
): Promise<Record<K, any[]>> {
  await requireUserSession(event);
  const { context, rows } = await getRoleContextWith(event, orgId, extra);
  // Answers from the snapshot the batch above read.
  const admin = await checkAdminAccess(event, orgId);
  if (!admin.isAdmin && !context.isAccountOwner) {
    throw createError({ statusCode: 403, message: "Only an administrator or the billing account owner can change who uses the assistant." });
  }
  return rows;
}

/** The community's active members, or one member of it by id whatever their status. */
export function aiPeopleSpecs(orgId: string, memberId?: string): Record<"ai_members" | "ai_terms", BatchSpec> {
  const today = todayUtc();
  return {
    ai_members: {
      collection: "hoa_members",
      filter: { organization: { _eq: orgId }, ...(memberId ? { id: { _eq: memberId } } : { status: { _eq: "active" } }) },
      fields: [
        ...new Set([
          ...ROLE_MEMBERSHIP_FIELDS,
          ...RESIDENCY_LABEL_FIELDS,
          "first_name", "last_name", "email", "user.id", "user.role", "units.unit_id.unit_number",
        ]),
      ],
      limit: -1,
    },
    ai_terms: {
      collection: "hoa_board_members",
      filter: {
        _and: [
          { hoa_member: memberId ? { id: { _eq: memberId }, organization: { _eq: orgId } } : { organization: { _eq: orgId } } },
          { status: { _eq: "published" } },
          { _or: [{ term_start: { _lte: today } }, { term_start: { _null: true } }] },
          { _or: [{ term_end: { _gte: today } }, { term_end: { _null: true } }] },
        ],
      },
      fields: ["title", "hoa_member", "status", "term_start", "term_end"],
      sort: ["sort"],
      limit: -1,
    },
  };
}

/** `aiPeopleSpecs`' rows as people, by name. */
export function aiPeopleFrom(orgId: string, rows: { ai_members?: any[]; ai_terms?: any[] }): AiPerson[] {
  const roles = serverRoleIds();
  const today = todayUtc();
  const terms = new Map<string, RoleBoardTerm[]>();
  for (const term of rows.ai_terms ?? []) {
    const id = roleIdOf(term.hoa_member);
    if (!id || !isCurrentBoardTerm(term, today)) continue;
    terms.set(id, [...(terms.get(id) ?? []), { title: term.title } as RoleBoardTerm]);
  }
  return (rows.ai_members ?? [])
    .map((m) => {
      const user = m.user && typeof m.user === "object" ? m.user : null;
      const caller = aiCallerFrom(m, terms.get(String(m.id)) ?? [], {
        userId: roleIdOf(m.user),
        globalRoleId: roleIdOf(user?.role),
        roles,
        orgId,
      });
      const units = ((m.units ?? []) as any[]).map((l) => l?.unit_id?.unit_number).filter(Boolean);
      const detail = [residencyLabel(m), units.length ? `Unit ${units.join(", ")}` : ""].filter(Boolean).join(" · ");
      const name = [m.first_name, m.last_name].filter(Boolean).join(" ").trim() || m.email || "Member";
      return aiPersonOf(String(m.id), name, detail, caller, m.ai_access);
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The org switches as the client resolver needs them: a lock's reason, nothing else about it. */
export function aiOrgView(org: { modules?: unknown; feature_locks?: unknown }) {
  const locks = org.feature_locks && typeof org.feature_locks === "object" ? (org.feature_locks as Record<string, any>) : {};
  return {
    modules: org.modules ?? {},
    feature_locks: Object.fromEntries(Object.entries(locks).map(([k, v]) => [k, { reason: v?.reason ?? "" }])),
  };
}
