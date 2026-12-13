/**
 * POST /api/hoa/member-units/end — End Ownership (spec-payments-desk §17.3):
 * `{ orgId, assignmentId, endDate, clientKey }`, admin only. Sets the owner
 * link's `end_date` (their last day as owner) and changes nothing else: what
 * was billed to them stays billed to them, on the home. Billing works by link
 * dates, so the next period goes to whoever owns the home then.
 *
 * Asked again with the same day it answers as it did; with another day, 409.
 */
import { readItems, updateItem } from "@directus/sdk";
import { z } from "zod";
import { isOwnerLink, refOf } from "#core/shared/money/unit-money";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    assignmentId: z.union([z.string().min(1), z.number().int()], { message: "Assignment ID is required." }),
    endDate: z.string().date("Choose the last day as owner."),
    clientKey: z.string().uuid().optional(),
  })
  .strict();

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, assignmentId, endDate } = parsed.data;
  await requireAdminAccess(event, orgId);

  const directus = getTypedDirectus();
  const [link] = ((await directus.request(
    readItems("hoa_member_units" as never, {
      filter: { id: { _eq: assignmentId }, member_id: { organization: { _eq: orgId } } } as never,
      fields: ["id", "member_type", "start_date", "end_date", "member_id"] as never,
      limit: 1,
    })
  )) ?? []) as any[];
  if (!link || !refOf(link.member_id)) throw createError({ statusCode: 404, message: "Assignment not found." });
  if (!isOwnerLink(link)) throw createError({ statusCode: 400, message: "Only an ownership is ended here." });

  const had = link.end_date ? String(link.end_date).slice(0, 10) : null;
  if (had === endDate) return { success: true, endDate };
  if (had) throw createError({ statusCode: 409, message: `This ownership already ended on ${had}.` });
  const start = link.start_date ? String(link.start_date).slice(0, 10) : null;
  if (start && endDate < start) throw createError({ statusCode: 422, message: "That day is before they became the owner." });

  await directus.request(updateItem("hoa_member_units" as never, assignmentId as never, { end_date: endDate } as never));
  return { success: true, endDate };
});
