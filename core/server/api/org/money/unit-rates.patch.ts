/**
 * PATCH /api/org/money/unit-rates — { orgId, rates: [{ unitId, dues_rate }] }
 * (docs/spec-payments-desk.md §4.4). Each home's monthly dues (D-19), written
 * only here: HOA Admin has no direct update on `hoa_units.dues_rate`. Admin or
 * the Treasurer (money:bill) → module → QuickBooks → one batch write.
 */
import { updateItemsBatch } from "@directus/sdk";
import { z } from "zod";
import { readBatchWithLead, refuseWhileQuickbooksLeads } from "#core/server/utils/quickbooks";

const id = z.string().uuid("That isn't a valid id.");
const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    rates: z
      .array(
        z
          .object({
            unitId: id,
            dues_rate: z.number().finite().min(0, "Dues can't be below zero.").max(99_999_999.99).multipleOf(0.01, "Use whole cents.").nullable(),
          })
          .strict()
      )
      .min(1, "Nothing to change.")
      .max(1000),
  })
  .strict();

const refuse = (statusCode: number, message: string) => createError({ statusCode, message });

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw refuse(400, parsed.error.issues[0]?.message ?? "Check the form.");
  const { orgId, rates } = parsed.data;

  const { read, lead } = await readBatchWithLead(
    readItemsBatch,
    {
      members: orgMembersSpec(orgId),
      units: { collection: "hoa_units", filter: { organization: { _eq: orgId } }, fields: ["id"], limit: -1 },
    },
    orgId
  );
  await requireMoneyBillFrom(event, read.members, seatsOfMembers(read.members, orgId));
  await requireModule(event, orgId, "payments");
  if (lead) refuseWhileQuickbooksLeads();

  const mine = new Set((read.units as any[]).map((u) => String(u.id)));
  if (rates.some((r) => !mine.has(r.unitId))) throw refuse(400, "One of those homes isn't in this community.");

  await getTypedDirectus().request(
    updateItemsBatch("hoa_units" as never, rates.map((r) => ({ id: r.unitId, dues_rate: r.dues_rate })) as never)
  );
  return { updated: rates.length };
});
