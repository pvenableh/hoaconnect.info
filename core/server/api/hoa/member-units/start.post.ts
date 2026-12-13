/**
 * POST /api/hoa/member-units/start — Owned Since (package PB.9b):
 * `{ orgId, assignmentId, startDate }`. The day an owner took over a home,
 * set on their owner link from the unit record. Admins, the Treasurer and the
 * Secretary (records:keep, PB.9c).
 * A day in the future, or after the ownership ended, is refused. It decides
 * what the owner sees of past years and which periods bill them; nothing
 * already billed changes. A Community Ledger line names who set it.
 */
import { readItems } from "@directus/sdk";
import { z } from "zod";
import { isOwnerLink, refOf } from "#core/shared/money/unit-money";
import { unitWords } from "#core/server/utils/my-account";
import { requireRecordsKeep } from "#core/server/utils/money-access";
import { orgToday, ownedSinceRefusal, writeOwnedSince } from "#core/server/utils/owned-since";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    assignmentId: z.union([z.string().min(1), z.number().int()], { message: "Assignment ID is required." }),
    startDate: z.string().date("Choose the day they became the owner."),
  })
  .strict();

const personName = (p: any): string => [p?.first_name, p?.last_name].filter(Boolean).join(" ") || "An owner";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, assignmentId, startDate } = parsed.data;
  const { userId } = await requireRecordsKeep(event, orgId);

  const directus = getTypedDirectus();
  const [link] = ((await directus.request(
    readItems("hoa_member_units" as never, {
      filter: { id: { _eq: assignmentId }, member_id: { organization: { _eq: orgId } } } as never,
      fields: ["id", "member_type", "start_date", "end_date", "unit_id.id", "unit_id.unit_number", "member_id.first_name", "member_id.last_name", "member_id.member_type"] as never,
      limit: 1,
    })
  )) ?? []) as any[];
  if (!link || !refOf(link.unit_id)) throw createError({ statusCode: 404, message: "Assignment not found." });
  if (!isOwnerLink({ member_type: link.member_type ?? link.member_id?.member_type ?? null } as never)) {
    throw createError({ statusCode: 400, message: "Only an ownership has a start date here." });
  }

  const [org] = ((await directus.request(readItems("hoa_organizations" as never, { filter: { id: { _eq: orgId } } as never, fields: ["id", "timezone"] as never, limit: 1 }))) ?? []) as any[];
  const end = link.end_date ? String(link.end_date).slice(0, 10) : null;
  const had = link.start_date ? String(link.start_date).slice(0, 10) : null;
  const refusal = ownedSinceRefusal(startDate, end, orgToday(org));
  if (refusal) throw createError({ statusCode: 422, message: refusal });
  if (had === startDate) return { success: true, startDate };

  const [me] = ((await directus.request(
    readItems("hoa_members" as never, { filter: { user: { _eq: userId }, organization: { _eq: orgId } } as never, fields: ["first_name", "last_name", "email"] as never, limit: 1 })
  )) ?? []) as any[];
  await writeOwnedSince({
    orgId,
    link: { id: link.id, unitId: String(refOf(link.unit_id)), unitLabel: unitWords(link.unit_id?.unit_number), ownerName: personName(link.member_id), previous: had },
    startDate,
    actor: { userId, name: me ? personName(me) : "Someone", email: me?.email ?? null },
    beforeYear: null,
  });
  return { success: true, startDate };
});
