/**
 * POST /api/org/my-account/earlier-history/notes — multipart: orgId, year,
 * unit, note, and optionally file (a photo of a cheque or a bank
 * confirmation). Something Looks Wrong (package PB.7a, plan §2.7).
 *
 * Only on a shared year of the caller's own home, inside their ownership. It
 * reaches the board as an item on that year in Past Years and changes no
 * figure. Nothing is emailed to anyone.
 */
import { leaveNote } from "#core/server/utils/earlier-history";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parts = (await readMultipartFormData(event)) ?? [];
  const field = (name: string) => parts.find((p) => p.name === name && !p.filename)?.data.toString("utf8").trim() ?? "";
  const orgId = field("orgId");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const { memberId } = (await requireMembership(event, orgId)) as { memberId?: string | null };
  if (!memberId) throw createError({ statusCode: 403, message: "Members of this community only." });
  await requireAnyModule(event, orgId, ["payments", "funds"]);
  const year = Number(field("year"));
  if (!Number.isInteger(year) || year < 1990 || year > 2100) throw createError({ statusCode: 400, message: "Choose a year." });
  const unitId = field("unit");
  if (!unitId) throw createError({ statusCode: 400, message: "Choose the home." });
  const file = parts.find((p) => p.name === "file" && p.filename && p.data?.length);
  const userId = String((session.user as { id?: string } | undefined)?.id ?? "");
  return leaveNote({
    orgId,
    memberId: String(memberId),
    userId,
    year,
    unitId,
    note: field("note"),
    photo: file ? { filename: file.filename, type: file.type, data: file.data } : null,
  });
});
