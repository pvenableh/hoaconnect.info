/**
 * POST /api/org/money/schedules — { orgId, clientKey, group: GroupInput }
 * (docs/spec-payments-desk.md §3.4). Creates one schedule per fund line.
 * Admin or the Treasurer (money:bill, D-22); QuickBooks leads → 409
 * `quickbooks_leads`; each fund must be open and the community's; a split that
 * cannot bill is refused with 422 naming the units. `clientKey` is stored as
 * the group's `schedule_group`, so a replay answers the first group; each
 * row's `dedupe_key` (`<group>:<fund>`, unique, 4.12) makes two submits at
 * once write one group.
 */
import { randomUUID } from "node:crypto";
import { readItems } from "@directus/sdk";
import { isRecordNotUnique, scheduleDedupeKey } from "#core/shared/funds/dedupe";
import { z } from "zod";
import { scheduleRows, type GroupInput } from "#core/shared/billing/schedule-group";
import { createManyAs } from "#core/server/utils/create-as";
import { checkGroup, duesSpecs, groupSchema, refuseBeforeBooks, refuseInstallmentsBeforeField } from "#core/server/utils/dues-setup";
import { readBatchWithLead, refuseWhileQuickbooksLeads } from "#core/server/utils/quickbooks";
import { fundsOnFor } from "#core/server/utils/funds";

const id = z.string().uuid("That isn't a valid id.");
const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    clientKey: id,
    group: groupSchema,
  })
  .strict();

const refuse = (statusCode: number, message: string) => createError({ statusCode, message });

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw refuse(400, parsed.error.issues[0]?.message ?? "Check the form.");
  const { orgId, clientKey } = parsed.data;
  const group = parsed.data.group as GroupInput;
  const { read, lead } = await readBatchWithLead(
    readItemsBatch,
    {
      members: orgMembersSpec(orgId),
      ...duesSpecs(orgId),
      prior: { collection: "payment_schedules", filter: { organization: { _eq: orgId }, schedule_group: { _eq: clientKey } }, fields: ["id", "title", "amount", "fund", "status"], limit: -1 },
    },
    orgId
  );
  const who = await requireMoneyBillFrom(event, read.members, seatsOfMembers(read.members, orgId));
  await requireModule(event, orgId, "payments");
  if (lead) refuseWhileQuickbooksLeads();

  const prior = (read.prior ?? []) as any[];
  if (prior.length) return { replayed: true, schedules: numericMoney(prior, ["amount"]) };

  checkGroup(orgId, read as any, group, { fundsOn: await fundsOnFor(event, orgId) });
  refuseBeforeBooks((read.org as any[])?.[0], group.start_date);
  refuseInstallmentsBeforeField(group);

  // Ids in fund-line order: rounding ties between funds go to the first id
  // (engine.ts `scheduleGroupOf`), so the preview's order is the worker's.
  const ids = group.funds.map(() => randomUUID() as string).sort();
  // Each row's replay key is unique (4.12): two submits at once write one group; the other reads it.
  const rows = scheduleRows(group, { orgId, userId: who.userId, groupId: clientKey }).map((row, i) => ({
    id: ids[i],
    ...row,
    dedupe_key: scheduleDedupeKey(clientKey, (row as { fund?: string | null }).fund),
  }));
  try {
    const made = await createManyAs("payment_schedules", rows, who.userId);
    return { replayed: false, schedules: numericMoney(made as object[], ["amount"]) };
  } catch (e) {
    if (!isRecordNotUnique(e)) throw e;
    const won = (await getTypedDirectus().request(
      readItems("payment_schedules" as never, { filter: { organization: { _eq: orgId }, schedule_group: { _eq: clientKey } }, fields: ["id", "title", "amount", "fund", "status"], limit: -1 } as never)
    )) as any[];
    return { replayed: true, schedules: numericMoney(won ?? [], ["amount"]) };
  }
});
