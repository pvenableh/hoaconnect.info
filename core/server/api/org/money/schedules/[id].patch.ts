/**
 * PATCH /api/org/money/schedules/[id] — { orgId, status?, title?, end_date?,
 * amount?, fund_share_bps?: [{ id, bps }], wholeGroup? }
 * (docs/spec-payments-desk.md §3.4). Admin or the Treasurer (money:bill);
 * QuickBooks leads → 409. Status, title and end date apply to every schedule of
 * the group unless `wholeGroup` is false. An amount changes this row only and
 * bills from the next period not yet charged. A `unit_rate` group's shares are
 * sent for every sibling and must add up to 100%.
 */
import { updateItem, updateItems } from "@directus/sdk";
import { z } from "zod";
import { splitOf } from "#core/shared/billing/split";
import { readBatchWithLead, refuseWhileQuickbooksLeads } from "#core/server/utils/quickbooks";
import { assertUnchanged, noteSave } from "#core/server/utils/assert-unchanged";

const id = z.string().uuid("That isn't a valid id.");
const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    status: z.enum(["active", "paused", "canceled"], { message: "Pause, resume or cancel." }).optional(),
    title: z.string().trim().min(1, "Give the recurring charge a title.").max(255).optional(),
    end_date: z.string().date("Choose a valid date.").nullable().optional(),
    amount: z.number().finite().positive("Use an amount over zero.").max(100_000_000).optional(),
    fund_share_bps: z.array(z.object({ id, bps: z.number().int().min(1).max(10_000) }).strict()).max(20).optional(),
    wholeGroup: z.boolean().optional(),
    /** The save-time check (plan §3.2): the `date_updated` the editor loaded. */
    expect: z.object({ date_updated: z.string().nullable() }).strict().optional(),
  })
  .strict();

const refuse = (statusCode: number, message: string) => createError({ statusCode, message });

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const scheduleId = String(getRouterParam(event, "id") ?? "");
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw refuse(400, parsed.error.issues[0]?.message ?? "Check the form.");
  const { orgId, status, title, end_date, amount, fund_share_bps, wholeGroup, expect } = parsed.data;
  if (status === undefined && title === undefined && end_date === undefined && amount === undefined && !fund_share_bps) {
    throw refuse(400, "Nothing to change.");
  }

  const { read, lead } = await readBatchWithLead(
    readItemsBatch,
    {
      members: orgMembersSpec(orgId),
      schedules: {
        collection: "payment_schedules",
        filter: { organization: { _eq: orgId } },
        fields: ["id", "status", "amount_source", "split_method", "schedule_group"],
        limit: -1,
      },
    },
    orgId
  );
  await requireMoneyBillFrom(event, read.members, seatsOfMembers(read.members, orgId));
  await requireModule(event, orgId, "payments");
  if (lead) refuseWhileQuickbooksLeads();

  const rows = read.schedules as any[];
  const row = rows.find((s) => String(s.id) === scheduleId);
  if (!row) throw refuse(404, "That recurring charge isn't in this community.");
  if (status && status !== "canceled" && row.status === "canceled") throw refuse(409, "That recurring charge was cancelled.");

  await assertUnchanged("payment_schedules", scheduleId, expect ?? null);

  const siblings = row.schedule_group ? rows.filter((s) => s.schedule_group === row.schedule_group) : [row];
  const together = wholeGroup !== false ? siblings : [row];
  const split = splitOf(row);
  const byRate = !split.legacy && split.method === "unit_rate";
  if (amount !== undefined && byRate) throw refuse(400, "Each home's dues come from its own rate.");
  if (fund_share_bps) {
    if (!byRate || !row.schedule_group) throw refuse(400, "Only dues by unit rate are shared between funds.");
    const sent = new Set(fund_share_bps.map((s) => s.id));
    if (sent.size !== siblings.length || siblings.some((s) => !sent.has(String(s.id)))) throw refuse(400, "Send a share for every fund of these dues.");
    if (fund_share_bps.reduce((t, s) => t + s.bps, 0) !== 10_000) throw refuse(400, "The fund shares must add up to 100%.");
  }

  const directus = getTypedDirectus();
  const shared = {
    ...(status !== undefined ? { status } : {}),
    ...(title !== undefined ? { title } : {}),
    ...(end_date !== undefined ? { end_date } : {}),
  };
  if (Object.keys(shared).length) {
    await directus.request(updateItems("payment_schedules" as never, together.map((s) => s.id) as never, shared as never));
  }
  if (amount !== undefined) await directus.request(updateItem("payment_schedules" as never, row.id as never, { amount } as never));
  if (fund_share_bps) {
    await Promise.all(fund_share_bps.map((s) => directus.request(updateItem("payment_schedules" as never, s.id as never, { fund_share_bps: s.bps } as never))));
  }
  await noteSave(event, orgId, "payment_schedules", [...together.map((s) => s.id), row.id]);
  return { updated: together.map((s) => String(s.id)) };
});
