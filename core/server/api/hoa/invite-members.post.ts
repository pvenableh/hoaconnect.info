import { readItems } from "@directus/sdk";
import { issueInvitations } from "#core/server/utils/invitations";
import { assertAssignableRole } from "#core/server/utils/member-roles";
import { blockedEmails, checkMemberRows, MAX_BULK_MEMBERS, type RawMemberRow } from "#core/shared/members/bulk-members";

/**
 * Invite many members at once — admin of that community only
 * (docs/plan-operate-first-ux.md Session 4).
 *
 * Body: `{ organizationId, rows: [{ line, firstName, lastName, email, unit, type }] }`.
 * The same invitation the single invite makes (the Member role, the same row
 * in `hoa_invitations`, the same email, the demo guardrail), refused for the
 * same reasons (inviteGateFor, a pending invitation), checked again here with
 * the sheet's own function. Three reads for the whole list, then one create.
 * Answers per row: invited (with the invitation id) or skipped, with the reason.
 */
export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const body = await readBody(event);
  const organizationId = body?.organizationId;
  const input = Array.isArray(body?.rows) ? body.rows : null;

  if (!organizationId) throw createError({ statusCode: 400, message: "Organization ID is required" });
  if (!input || input.length === 0) throw createError({ statusCode: 400, message: "No members to invite" });
  if (input.length > MAX_BULK_MEMBERS) {
    throw createError({ statusCode: 400, message: `Invite at most ${MAX_BULK_MEMBERS} members at a time` });
  }

  const admin = await requireAdminAccess(event, organizationId);
  const roleId = String(useRuntimeConfig().public.directusRoleMember || "");
  assertAssignableRole(roleId, admin);

  const raw: RawMemberRow[] = input.map((r: any, i: number) => ({
    line: Number.isInteger(r?.line) ? r.line : i + 1,
    firstName: String(r?.firstName ?? ""),
    lastName: String(r?.lastName ?? ""),
    email: String(r?.email ?? ""),
    unit: String(r?.unit ?? ""),
    type: String(r?.type ?? r?.memberType ?? ""),
  }));
  const emails = [...new Set(raw.map((r) => r.email.trim().toLowerCase()).filter(Boolean))];

  const directus = getTypedDirectus();
  const [units, members, pending] = await Promise.all([
    directus.request(
      readItems("hoa_units", {
        filter: { organization: { _eq: organizationId } },
        fields: ["id", "unit_number"],
        limit: -1,
      })
    ),
    emails.length
      ? directus.request(
          readItems("hoa_members", {
            filter: { organization: { _eq: organizationId }, email: { _in: emails } },
            fields: ["id", "status", "user", "first_name", "last_name", "email"],
            limit: -1,
          })
        )
      : [],
    emails.length
      ? directus.request(
          readItems("hoa_invitations", {
            filter: {
              organization: { _eq: organizationId },
              email: { _in: emails },
              invitation_status: { _eq: "pending" },
              expires_at: { _gt: new Date().toISOString() } as any,
            },
            fields: ["email"],
            limit: -1,
          })
        )
      : [],
  ]);

  const rows = checkMemberRows(raw, {
    units: (units || []) as any[],
    blocked: blockedEmails((members || []) as any[], ((pending || []) as any[]).map((p) => p.email)),
  });
  const valid = rows.filter((r) => !r.error);

  let issued: { id: string }[] = [];
  if (valid.length) {
    try {
      issued = await issueInvitations(
        {
          organizationId,
          roleId,
          invitedByUserId: session.user.id,
          inviterName: `${session.user.firstName || ""} ${session.user.lastName || ""}`.trim() || "Admin",
          managerPermissions: null,
        },
        valid.map((r) => ({
          email: r.email,
          firstName: r.firstName,
          lastName: r.lastName,
          memberType: r.memberType,
          unitId: r.unitId,
        }))
      );
    } catch (error: any) {
      console.error("Bulk invitation error:", error);
      throw createError({ statusCode: error?.statusCode || 400, message: error?.message || "Failed to send invitations" });
    }
  }
  const idByEmail = new Map(valid.map((r, i) => [r.email, issued[i]?.id ?? null]));

  return {
    success: true,
    created: valid.length,
    skipped: rows.length - valid.length,
    results: rows.map((r) => ({
      line: r.line,
      name: `${r.firstName} ${r.lastName}`.trim(),
      email: r.email,
      unit: r.unit,
      memberType: r.memberType,
      invitationId: r.error ? null : idByEmail.get(r.email) ?? null,
      error: r.error,
    })),
  };
});
