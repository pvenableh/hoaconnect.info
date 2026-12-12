/**
 * POST /api/org/money/schedules — { orgId, clientKey, group: GroupInput }
 * (docs/spec-payments-desk.md §3.4). Creates one schedule per fund line.
 * Admin or the Treasurer (money:bill, D-22); QuickBooks leads → 409
 * `quickbooks_leads`; each fund must be open and the community's; a split that
 * cannot bill is refused with 422 naming the units. `clientKey` is stored as
 * the group's `schedule_group`, so a replay answers the first group.
 *
 * Before the Phase 4 schema is applied (DESK_FIELDS unset) only today's
 * schedule can be made: one fund, the same amount per unit.
 */
import { z } from "zod";
import { deskFieldsOn } from "#core/shared/billing/desk-fields";
import { scheduleLinks, type BillableLink } from "#core/shared/billing/engine";
import { scheduleFundFor } from "#core/shared/billing/schedule-fund";
import { fundLinesRefusal, scheduleRows, type GroupInput } from "#core/shared/billing/schedule-group";
import { unitAmounts, type SplitUnit } from "#core/shared/billing/split";
import { createManyAs } from "#core/server/utils/create-as";
import { readBatchWithLead, refuseWhileQuickbooksLeads } from "#core/server/utils/quickbooks";

const id = z.string().uuid("That isn't a valid id.");
const day = z.string().date("Choose a valid date.");
const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    clientKey: id,
    group: z
      .object({
        title: z.string().trim().min(1, "Give the recurring charge a title.").max(255),
        who: z.union([
          z.object({ all: z.literal(true) }).strict(),
          z.object({ units: z.array(id).min(1, "Pick at least one home.").max(1000) }).strict(),
          z.object({ member: id }).strict(),
        ]),
        split_method: z.enum(["equal", "unit_rate", "percent_interest"], { message: "Pick a split method." }),
        co_owner_split: z.enum(["primary", "ownership"], { message: "Say who pays when a home has two owners." }),
        cadence: z.enum(["monthly", "quarterly", "semiannual", "annual"], { message: "Pick how often." }),
        start_date: day,
        end_date: day.nullable().optional(),
        generate_days_ahead: z.number().int().min(0).max(365).optional(),
        funds: z
          .array(
            z
              .object({
                fundId: id.nullable(),
                amount: z.number().finite().positive("Use an amount over zero.").max(100_000_000).optional(),
                bps: z.number().int().min(1).max(10_000).optional(),
              })
              .strict()
          )
          .min(1, "Pick a fund.")
          .max(20),
      })
      .strict(),
  })
  .strict();

const refuse = (statusCode: number, message: string, reason?: string) => createError({ statusCode, message, ...(reason ? { data: { reason } } : {}) });
const idOf = (v: unknown): string | null => (v == null ? null : typeof v === "object" ? String((v as { id?: unknown }).id ?? "") || null : String(v));

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw refuse(400, parsed.error.issues[0]?.message ?? "Check the form.");
  const { orgId, clientKey } = parsed.data;
  const group = parsed.data.group as GroupInput;
  const desk = deskFieldsOn();
  const org = { organization: { _eq: orgId } };

  const { read, lead } = await readBatchWithLead(
    readItemsBatch,
    {
      members: orgMembersSpec(orgId),
      funds: { collection: "finance_funds", filter: org, fields: ["id", "organization", "kind", "status", "name", "date_created"], limit: -1 },
      units: { collection: "hoa_units", filter: org, fields: ["id", "unit_number", "voting_weight", "status", ...(desk ? ["dues_rate"] : [])], limit: -1 },
      links: {
        collection: "hoa_member_units",
        filter: { unit_id: { organization: { _eq: orgId } } },
        fields: ["member_id", "unit_id", "start_date", "end_date", "ownership_percentage", "is_primary_unit", "member_type", "status"],
        limit: -1,
      },
      ...(desk
        ? { prior: { collection: "payment_schedules", filter: { ...org, schedule_group: { _eq: clientKey } }, fields: ["id", "title", "amount", "fund", "status"], limit: -1 } }
        : {}),
    },
    orgId
  );
  const who = await requireMoneyBillFrom(event, read.members, seatsOfMembers(read.members, orgId));
  await requireModule(event, orgId, "payments");
  if (lead) refuseWhileQuickbooksLeads();

  const prior = (read.prior ?? []) as any[];
  if (prior.length) return { replayed: true, schedules: numericMoney(prior, ["amount"]) };

  if (!desk && (group.split_method !== "equal" || group.funds.length > 1)) {
    throw refuse(409, "This needs the payments update that hasn't been applied yet.", "desk_fields");
  }
  const lines = fundLinesRefusal(group.split_method, group.funds);
  if (lines) throw refuse(400, lines);
  if (group.end_date && group.end_date < group.start_date) throw refuse(400, "The end date is before the start date.");
  for (const line of group.funds) {
    const target = scheduleFundFor(orgId, read.funds as any[], line.fundId);
    if ("reason" in target) throw refuse(400, target.reason);
  }

  // Who would be billed on the first due date (today's links for a start in the past).
  const activeMembers = new Set((read.members as any[]).filter((m) => m.status === "active").map((m) => String(m.id)));
  if ("member" in group.who && !activeMembers.has(group.who.member)) throw refuse(400, "That member isn't in this community.");
  const unitRows = read.units as any[];
  if ("units" in group.who) {
    const mine = new Set(unitRows.map((u) => String(u.id)));
    if (group.who.units.some((u) => !mine.has(u))) throw refuse(400, "One of those homes isn't in this community.");
  }
  const today = new Date().toISOString().slice(0, 10);
  const asOf = group.start_date > today ? group.start_date : today;
  const links: BillableLink[] = (read.links as any[])
    .filter((l) => l.status !== "archived" && !(l.end_date && String(l.end_date).slice(0, 10) < asOf))
    .filter((l) => (l.member_type ?? "owner") === "owner" && activeMembers.has(idOf(l.member_id) ?? ""))
    .map((l) => ({
      member: idOf(l.member_id)!,
      unit: idOf(l.unit_id)!,
      start_date: l.start_date,
      end_date: l.end_date,
      ownership_percentage: l.ownership_percentage == null ? null : Number(l.ownership_percentage),
      is_primary_unit: l.is_primary_unit,
      member_type: l.member_type,
    }));
  const mine = scheduleLinks(
    { audience: "member" in group.who ? null : group.who, member: "member" in group.who ? group.who.member : null },
    links
  );
  const labels = new Map(unitRows.map((u) => [String(u.id), String(u.unit_number ?? "")]));
  const billed: SplitUnit[] = [...new Set(mine.map((l) => l.unit))].map((unitId) => {
    const u = unitRows.find((x) => String(x.id) === unitId);
    return {
      unitId,
      label: labels.get(unitId) ?? unitId,
      duesRateCents: u?.dues_rate == null ? null : Math.round(Number(u.dues_rate) * 100),
      weight: u?.voting_weight == null ? null : Number(u.voting_weight),
      links: mine.filter((l) => l.unit === unitId),
    };
  });
  if (!billed.length) throw refuse(422, "Nobody would be billed: no home there has an owner.", "no_owner");
  const named = (ids: string[]) => ids.map((u) => `Unit ${labels.get(u) || u}`).join(", ");
  const split = unitAmounts(group.split_method, Math.round((group.funds[0]!.amount ?? 0) * 100), billed, 1);
  if ("refused" in split) {
    throw refuse(422, `Add a percentage interest to every home first. Missing: ${named(split.refused.unitIds)}.`, split.refused.reason);
  }
  if (!split.amounts.size) {
    const noRate = split.skipped.find((s) => s.reason === "no_rate");
    throw refuse(422, `Nobody would be billed: ${named(noRate?.unitIds ?? [])} have no dues rate.`, "no_rate");
  }

  const rows = scheduleRows(group, { orgId, userId: who.userId, groupId: clientKey, deskFields: desk });
  const made = await createManyAs("payment_schedules", rows, who.userId);
  return { replayed: false, schedules: numericMoney(made as object[], ["amount"]) };
});
