/**
 * GET /api/org/money/schedules?orgId=&limit= — the community's recurring
 * charges, read-only, for admins and board seats (requireMoneyRead).
 *
 * One Directus request (readItemsBatch): the schedules and the memberships
 * that answer money:read (moneyAccessFrom). Nothing is returned until it passes.
 * Each schedule carries `next_due`, when it next bills (nextDueDate). A line
 * billing a fund the community no longer offers has none, and a `paused_note`
 * saying why (plan-payments-easy Decided 13).
 *
 * `quickbooks_leads` (read inside the same batch, readBatchWithLead): while
 * QuickBooks leads the community (docs/spec-quickbooks.md Decided 6), the page
 * offers no schedule editing and says why. The lock itself is on the write
 * routes (POST here, PATCH [id]).
 */
import { featureIsOn } from "#core/shared/features/feature-state";
import { nextDueDate } from "#core/shared/billing/engine";
import { pausedNote } from "#core/shared/billing/dues-plan";
import { linePaused } from "#core/shared/billing/schedule-fund";
import { readBatchWithLead } from "#core/server/utils/quickbooks";
import { liveFieldsOf } from "#core/server/utils/directus-graphql";
import { INSTALLMENT_SCHEDULE_FIELDS } from "#core/shared/billing/desk-fields";

const FIELDS = [
  "id", "title", "status", "amount", "frequency", "cadence", "start_date", "end_date",
  "last_generated_period", "total_payments_generated", "audience",
  "member.id", "member.first_name", "member.last_name",
  // The dues wizard's groups (core/shared/billing/schedule-group.ts `groupSchedules`).
  "amount_source", "split_method", "co_owner_split", "schedule_group", "fund_share_bps",
  "generate_days_ahead", "date_created", "date_updated", "fund.id", "fund.name",
];

export default defineEventHandler(async (event) => {
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) await requireMoneyRead(event); // 401, then 400
  await requireUserSession(event);
  const { read, lead } = await readBatchWithLead(
    readItemsBatch,
    {
      schedules: {
        collection: "payment_schedules",
        fields: [...FIELDS, ...liveFieldsOf("payment_schedules", INSTALLMENT_SCHEDULE_FIELDS)],
        filter: { organization: { _eq: orgId } },
        sort: ["-date_created"],
        limit: moneyLimit(event, 200),
      },
      members: orgMembersSpec(orgId),
      units: { collection: "hoa_units", fields: ["id", "unit_number"], filter: { organization: { _eq: orgId } }, limit: -1 },
      funds: { collection: "finance_funds", fields: ["id", "name", "kind", "status", "date_created"], filter: { organization: { _eq: orgId } }, limit: -1 },
      org: { collection: "hoa_organizations", fields: ["id", "modules", "feature_locks"], filter: { id: { _eq: orgId } }, limit: 1 },
    },
    orgId
  );
  await requireMoneyReadFrom(event, read.members, seatsOfMembers(read.members, orgId));
  await requireModule(event, orgId, "payments");
  // `next_due` from the engine: the worker records progress in
  // last_generated_period and never moves next_payment_date off the start date.
  const units = new Map(((read.units ?? []) as any[]).map((u) => [String(u.id), String(u.unit_number ?? "")]));
  const orgRow = ((read.org ?? []) as any[])[0] ?? null;
  const fundsOn = !!orgRow && featureIsOn({ modules: orgRow.modules, feature_locks: orgRow.feature_locks }, "funds");
  const funds = (read.funds ?? []) as any[];
  const schedules = numericMoney(read.schedules, ["amount"]).map((s: any) => {
    // One home reads by its number ("Unit 4B"), not as a count.
    const only = Array.isArray(s.audience?.units) && s.audience.units.length === 1 ? units.get(String(s.audience.units[0])) : null;
    const paused = s.status === "active" && linePaused(funds, s.fund, fundsOn);
    const fundName = funds.find((f) => String(f.id) === String(s.fund?.id ?? s.fund))?.name ?? "This fund's";
    return {
      ...s,
      next_due: paused ? null : nextDueDate(s),
      ...(paused ? { paused_note: pausedNote(fundName, orgRow?.modules) } : {}),
      ...(only ? { home_label: `Unit ${only}` } : {}),
    };
  });
  return { schedules, quickbooks_leads: lead };
});
