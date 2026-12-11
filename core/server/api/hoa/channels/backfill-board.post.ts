import { enrollOrgChannelMembers } from "../../../utils/channel-enrollment";

/**
 * Backfill board/admin enrollment into existing channels (Phase 8, Track A).
 *
 * Seating a board member (POST /api/org/board-terms) now enrolls them; this
 * admin-triggered endpoint remains for terms that began later or were seated
 * before that, and enrolls every current admin + active board member into every
 * NON-PRIVATE channel of the org they're missing from. Idempotent — existing
 * memberships are skipped.
 *
 * Body: { organization }
 */
export default defineEventHandler(async (event) => {
  const body = await readBody(event);
  const organization = body?.organization;
  if (!organization) {
    throw createError({ statusCode: 400, message: "organization is required" });
  }

  const { userId } = await requireAuthenticatedUser(event);
  // Admin-only maintenance action.
  await requireAdminAccess(event, organization);

  return enrollOrgChannelMembers(getTypedDirectus(), organization, userId);
});
