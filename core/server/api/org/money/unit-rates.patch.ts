/**
 * PATCH /api/org/money/unit-rates — { orgId, rates: [{ unitId, dues_rate }] }
 * (docs/spec-payments-desk.md §4.4). Each home's monthly dues (D-19), written
 * only here: HOA Admin has no direct update on `hoa_units.dues_rate`. Admin or
 * the Treasurer (money:bill) → module → QuickBooks → save check → one batch write.
 * A rate may carry `expect: { date_updated }`; a home changed since answers 409.
 */
import { updateItemsBatch } from "@directus/sdk";
import { z } from "zod";
import { readBatchWithLead, refuseWhileQuickbooksLeads } from "#core/server/utils/quickbooks";
import { assertUnchanged, noteSave } from "#core/server/utils/assert-unchanged";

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
            /** The save-time check (docs/spec-presence.md §3): the home's `date_updated` the editor loaded. */
            expect: z.object({ date_updated: z.string().nullable() }).strict().optional(),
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
  // One read per rate that asked for the check (the unit's Edit sheet sends one; the wizard none).
  for (const r of rates) if (r.expect) await assertUnchanged("hoa_units", r.unitId, r.expect);

  const saved = (await getTypedDirectus().request(
    updateItemsBatch("hoa_units" as never, rates.map((r) => ({ id: r.unitId, dues_rate: r.dues_rate })) as never, { fields: ["id", "date_updated"] } as never)
  )) as Array<{ id: string; date_updated?: string | null }> | undefined;
  await noteSave(event, orgId, "hoa_units", rates.map((r) => r.unitId));
  // One home saved: its new stamp, so the editor can save again without a false conflict.
  const date_updated = rates.length === 1 ? ((saved ?? []).find((u) => String(u.id) === rates[0]!.unitId)?.date_updated ?? null) : null;
  return { updated: rates.length, date_updated };
});
