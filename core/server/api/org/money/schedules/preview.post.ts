/**
 * POST /api/org/money/schedules/preview — { orgId, group: GroupInput,
 * scheduleId? } (docs/spec-payments-desk.md §3.4, §4.3). The exact charges of
 * the first billing run, per home and fund, the homes left out, and the credit
 * each will take (PB.A's paid ahead, and any other held credit). Writes
 * nothing.
 *
 * With `scheduleId` it previews a change to that schedule's group: the group's
 * rows as saved, with the sent title, end date, amounts and shares over them.
 *
 * Guards as the write's: admin or the Treasurer (money:bill) → module →
 * QuickBooks → the split's own refusals (422).
 */
import { z } from "zod";
import { existingScheduleKeys, installmentCount, nextDueDate, splitsByOwner } from "#core/shared/billing/engine";
import { billableLinksOf, dayInZone, firstOfMonthDay, firstRunDay, planDuesRun, previewAsOf, unitFactsOf } from "#core/shared/billing/dues-plan";
import { scheduleRows, type GroupInput } from "#core/shared/billing/schedule-group";
import { linePaused } from "#core/shared/billing/schedule-fund";
import { creditFromRows, type OpenChargeRow } from "#core/shared/billing/dues-credit";
import { activeMembersOf, BILLING_TIMEZONE, checkGroup, duesSpecs, groupSchema, refuseBeforeBooks } from "#core/server/utils/dues-setup";
import { readBatchWithLead, refuseWhileQuickbooksLeads } from "#core/server/utils/quickbooks";
import { fundsOnFor } from "#core/server/utils/funds";
import { liveFieldsOf } from "#core/server/utils/directus-graphql";
import { INSTALLMENT_SCHEDULE_FIELDS } from "#core/shared/billing/desk-fields";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    group: groupSchema,
    scheduleId: z.string().uuid("That isn't a valid id.").optional(),
  })
  .strict();

const refuse = (statusCode: number, message: string) => createError({ statusCode, message });

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw refuse(400, parsed.error.issues[0]?.message ?? "Check the form.");
  const { orgId, scheduleId } = parsed.data;
  const group = parsed.data.group as GroupInput;
  const org = { organization: { _eq: orgId } };

  const { read, lead } = await readBatchWithLead(
    readItemsBatch,
    {
      members: { ...orgMembersSpec(orgId) },
      names: { collection: "hoa_members", filter: org, fields: ["id", "first_name", "last_name"], limit: -1 },
      ...duesSpecs(orgId),
      schedules: {
        collection: "payment_schedules",
        filter: org,
        fields: ["id", "title", "amount", "frequency", "cadence", "amount_source", "split_method", "co_owner_split", "schedule_group", "fund_share_bps", "audience", "member", "fund", "start_date", "end_date", "generate_days_ahead", "last_generated_period", "status", ...liveFieldsOf("payment_schedules", INSTALLMENT_SCHEDULE_FIELDS)],
        limit: -1,
      },
      charges: {
        collection: "payment_requests",
        filter: { ...org, status: { _neq: "canceled" } },
        fields: ["id", "member", "unit", "status", "amount", "amount_paid", "due_date", "request_type", "fund", "date_created", "source", "source_id", "period_start", "metadata"],
        limit: -1,
      },
      credit: { collection: "payment_allocations", filter: { ...org, payment_request: { _null: true } }, fields: ["transaction", "member", "payment_request", "amount", "date"], limit: -1 },
      waiting: { collection: "opening_adjustments", filter: { ...org, kind: { _eq: "owner" }, status: { _eq: "proposed" } }, fields: ["member", "amount"], limit: -1 },
    },
    orgId
  );
  const who = await requireMoneyBillFrom(event, read.members, seatsOfMembers(read.members, orgId));
  await requireModule(event, orgId, "payments");
  if (lead) refuseWhileQuickbooksLeads();

  const fundsOn = await fundsOnFor(event, orgId);
  // A change to existing dues may keep a fund line that funds-off has paused.
  const saved = (read.schedules as any[]).find((s) => String(s.id) === scheduleId);
  const keep = new Set<string>(
    saved
      ? (read.schedules as any[])
          .filter((s) => s.id === saved.id || (saved.schedule_group && s.schedule_group === saved.schedule_group))
          .map((s) => String(s.fund?.id ?? s.fund ?? ""))
      : []
  );
  const { links: ownerLinks } = checkGroup(orgId, read as any, group, { fundsOn, keep });
  const active = activeMembersOf(read.members as any[]);
  const today = dayInZone(BILLING_TIMEZONE());

  let rows: any[];
  if (scheduleId) {
    const all = read.schedules as any[];
    const row = all.find((s) => String(s.id) === scheduleId);
    if (!row) throw refuse(404, "That recurring charge isn't in this community.");
    const siblings = row.schedule_group ? all.filter((s) => s.schedule_group === row.schedule_group) : [row];
    const sent = scheduleRows(group, { orgId, userId: who.userId, groupId: row.schedule_group ?? row.id });
    rows = siblings.map((s) => {
      const fund = s.fund?.id ?? s.fund ?? null;
      const change = sent.find((r) => (r.fund ?? null) === fund) ?? (siblings.length === 1 ? sent[0] : null);
      return change ? { ...s, title: change.title, end_date: change.end_date, amount: change.amount, fund_share_bps: change.fund_share_bps } : s;
    });
  } else {
    refuseBeforeBooks((read.org as any[])?.[0], group.start_date);
    // Placeholder ids in fund-line order, as the write's ids will sort.
    rows = scheduleRows(group, { orgId, userId: who.userId, groupId: "preview" }).map((r, i) => ({ ...r, id: `preview-${String(i).padStart(3, "0")}` }));
  }

  const billing = rows.find((r) => !linePaused(read.funds as any[], r.fund, fundsOn)) ?? rows[0];
  const firstDue = scheduleId ? nextDueDate({ ...billing, status: "active" }) : firstOfMonthDay(group.start_date);
  const daysAhead = Number(rows[0]?.generate_days_ahead ?? 14);
  const postsOn = firstDue ? firstRunDay(firstDue, daysAhead, today) : today;

  const units = unitFactsOf(read.units as any[]);
  const ids = new Set(rows.map((r) => String(r.id)));
  const charged = (read.charges as any[]).filter((c) => ids.has(String(c.source_id ?? "")));
  const byOwner = new Map(rows.map((r) => [String(r.id), splitsByOwner(r)]));
  // As the worker reads them: every active member's links, ended ones included (the engine keeps each period's).
  // Monthly installments (PB.9a): the preview runs through the whole first cycle.
  const asOf = firstDue ? previewAsOf(firstDue, installmentCount(billing), daysAhead, postsOn) : postsOn;
  const plan = planDuesRun(orgId, rows, units, billableLinksOf(read.links as any[], active), read.funds as any[], asOf, existingScheduleKeys(charged, (sid) => byOwner.get(sid) === true), fundsOn);
  if (plan.refused) throw createError({ statusCode: 422, message: "Add a percentage interest to every home first.", data: { reason: plan.refused.reason } });

  const credit = creditFromRows({
    plan,
    open: read.charges as OpenChargeRow[],
    creditRows: read.credit as any[],
    waitingRows: read.waiting as any[],
    funds: read.funds as any[],
    order: (read.org as any[])?.[0]?.allocation_order,
  });

  const names = new Map((read.names as any[]).map((m) => [String(m.id), [m.first_name, m.last_name].filter(Boolean).join(" ")]));
  const people = new Set([...plan.periods.flatMap((p) => p.charges.map((c) => c.memberId)), ...ownerLinks.map((l) => l.member)]);
  return {
    postsOn,
    firstDue: plan.periods[0]?.due ?? firstDue,
    plan,
    credit,
    units: Object.fromEntries(units.map((u) => [u.unitId, u.label])),
    members: Object.fromEntries([...people].map((id) => [id, names.get(id) || "Owner"])),
    funds: Object.fromEntries((read.funds as any[]).map((f) => [String(f.id), String(f.name ?? "")])),
  };
});
