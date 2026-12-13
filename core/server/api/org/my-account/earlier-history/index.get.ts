/**
 * GET /api/org/my-account/earlier-history?orgId=&unit= — the caller's Earlier
 * history (package PB.7a, docs/spec-past-books.md §10, §13; plan §2.7).
 *
 * Only years the board shared and has not taken back; only homes the caller
 * owns or owned, cut to the days they owned each one; only lines a person
 * confirmed. Months, owed, paid, the day and the method word; never the bank's
 * wording, the payer, the account or a note. Plus the caller's own Something
 * Looks Wrong notes and the board's answers. Tenants and representatives get
 * nothing. Reference only: no balance reads it.
 */
import { ownerHistory } from "#core/server/utils/earlier-history";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const q = getQuery(event);
  const orgId = String(q.orgId || "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const { memberId } = (await requireMembership(event, orgId)) as { memberId?: string | null };
  if (!memberId) throw createError({ statusCode: 403, message: "Members of this community only." });
  await requireAnyModule(event, orgId, ["payments", "funds"]);
  const unit = typeof q.unit === "string" && q.unit.trim() ? q.unit.trim() : null;
  return ownerHistory(orgId, String(memberId), unit);
});
