/**
 * What the dues routes share (docs/spec-payments-desk.md §3.4, §4): the group
 * a schedule write or preview is sent, the rows both need in one batched read,
 * and the checks. The preview refuses exactly what the write refuses.
 */
import { z } from "zod";
import { scheduleLinks, type BillableLink } from "#core/shared/billing/engine";
import { billableLinksOf, firstOfMonthDay, unitFactsOf } from "#core/shared/billing/dues-plan";
import { lateFeeFundFor, scheduleFundFor } from "#core/shared/billing/schedule-fund";
import { billsMonthly, fundLinesRefusal, type GroupInput } from "#core/shared/billing/schedule-group";
import { INSTALLMENT_SCHEDULE_FIELDS } from "#core/shared/billing/desk-fields";
import { liveFieldsOf } from "#core/server/utils/directus-graphql";
import { unitAmounts, type SplitUnit } from "#core/shared/billing/split";

const id = z.string().uuid("That isn't a valid id.");
const day = z.string().date("Choose a valid date.");

export const groupSchema = z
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
    bill_monthly: z.boolean().optional(),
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
  .strict();

const refuse = (statusCode: number, message: string, reason?: string) => createError({ statusCode, message, ...(reason ? { data: { reason } } : {}) });

/** The reads a split needs, to add to a route's one batch. */
export function duesSpecs(orgId: string) {
  const org = { organization: { _eq: orgId } };
  return {
    funds: { collection: "finance_funds", filter: org, fields: ["id", "organization", "name", "kind", "status", "date_created"], limit: -1 },
    units: { collection: "hoa_units", filter: org, fields: ["id", "unit_number", "voting_weight", "status", "dues_rate"], limit: -1 },
    links: {
      collection: "hoa_member_units",
      filter: { unit_id: { organization: { _eq: orgId } } },
      fields: ["member_id", "unit_id", "start_date", "end_date", "ownership_percentage", "is_primary_unit", "member_type", "status"],
      limit: -1,
    },
    org: {
      collection: "hoa_organizations",
      filter: { id: { _eq: orgId } },
      fields: ["id", "books_start_date", "allocation_order", "late_fee_enabled", "late_fee_amount", "late_fee_kind", "late_fee_percent", "late_fee_repeat", "late_fee_cap", "payment_grace_period_days"],
      limit: 1,
    },
  };
}

export const activeMembersOf = (members: any[]): Set<string> => new Set(members.filter((m) => m.status === "active").map((m) => String(m.id)));

export const booksStartOf = (org: any): string | null => (org?.books_start_date ? String(org.books_start_date).slice(0, 10) : null);

export const BILLING_TIMEZONE = () => process.env.BILLING_TZ || "America/New_York";

/** 400 when the first bills would be due before the community's books start here (4.11). */
export function refuseBeforeBooks(org: any, startDate: string): void {
  const start = booksStartOf(org);
  if (!start || firstOfMonthDay(startDate) >= start) return;
  const words = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }).format(new Date(`${start}T00:00:00Z`));
  throw refuse(400, `Your books here start ${words}. Start dues on or after that day.`, "before_books");
}

/** Whether schedules can bill monthly installments here yet (scripts/add-installment-fields.ts has run). */
export const installmentsReady = (): boolean => liveFieldsOf("payment_schedules", INSTALLMENT_SCHEDULE_FIELDS).length === INSTALLMENT_SCHEDULE_FIELDS.length;

/** 409 when monthly installments are asked for before the field exists: the write would drop them. */
export function refuseInstallmentsBeforeField(group: GroupInput): void {
  if (billsMonthly(group) && !installmentsReady()) {
    throw refuse(409, "Monthly installments aren't turned on yet. Bill the whole amount each period for now.", "installments_not_ready");
  }
}

export interface CheckedGroup {
  links: BillableLink[];
  billed: SplitUnit[];
}

/**
 * Refuse a group that cannot be billed, naming why: the fund lines, the dates,
 * the funds, the homes, and the split (D-20) as of the first due date.
 */
export function checkGroup(
  orgId: string,
  read: { members: any[]; funds: any[]; units: any[]; links: any[] },
  group: GroupInput,
  /** The `funds` module (fundsOnFor): off, everything lands in Operating, as a one-off charge does (4.6). */
  opts: { fundsOn?: boolean; keep?: ReadonlySet<string> } = {},
): CheckedGroup {
  const lines = fundLinesRefusal(group.split_method, group.funds);
  if (lines) throw refuse(400, lines);
  if (group.end_date && group.end_date < group.start_date) throw refuse(400, "The end date is before the start date.");
  const operating = lateFeeFundFor(read.funds);
  for (const line of group.funds) {
    const target = scheduleFundFor(orgId, read.funds, line.fundId);
    if ("reason" in target) throw refuse(400, target.reason);
    // A change to existing dues keeps the lines it already has (they are paused, Decided 13).
    if (opts.fundsOn === false && target.fund && target.fund !== operating && !opts.keep?.has(target.fund)) {
      throw refuse(400, "Funds are not turned on in this community, so dues land in Operating.");
    }
  }

  const active = activeMembersOf(read.members);
  if ("member" in group.who && !active.has(group.who.member)) throw refuse(400, "That member isn't in this community.");
  if ("units" in group.who) {
    const mine = new Set(read.units.map((u) => String(u.id)));
    if (group.who.units.some((u) => !mine.has(u))) throw refuse(400, "One of those homes isn't in this community.");
  }
  // Who would be billed on the first due date (today's links for a start in the past).
  const today = new Date().toISOString().slice(0, 10);
  const asOf = group.start_date > today ? group.start_date : today;
  const links = billableLinksOf(read.links, active).filter((l) => (l.member_type ?? "owner") === "owner" && !(l.end_date && String(l.end_date).slice(0, 10) < asOf));
  const mine = scheduleLinks({ audience: "member" in group.who ? null : group.who, member: "member" in group.who ? group.who.member : null }, links);
  const facts = new Map(unitFactsOf(read.units).map((u) => [u.unitId, u]));
  const billed: SplitUnit[] = [...new Set(mine.map((l) => l.unit))].map((unitId) => {
    const u = facts.get(unitId);
    return { unitId, label: u?.label || unitId, duesRateCents: u?.duesRateCents ?? null, weight: u?.weight ?? null, links: mine.filter((l) => l.unit === unitId) };
  });
  if (!billed.length) throw refuse(422, "Nobody would be billed: no home there has an owner.", "no_owner");
  const named = (ids: string[]) => ids.map((u) => `Unit ${facts.get(u)?.label || u}`).join(", ");
  const split = unitAmounts(group.split_method, Math.round((group.funds[0]!.amount ?? 0) * 100), billed, 1);
  if ("refused" in split) {
    throw refuse(422, `Add a percentage interest to every home first. Missing: ${named(split.refused.unitIds)}.`, split.refused.reason);
  }
  if (!split.amounts.size) {
    const noRate = split.skipped.find((s) => s.reason === "no_rate");
    throw refuse(422, `Nobody would be billed: ${named(noRate?.unitIds ?? [])} have no dues rate.`, "no_rate");
  }
  return { links, billed };
}
