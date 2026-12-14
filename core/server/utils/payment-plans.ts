/**
 * Payment plans on the server (docs/spec-payment-plans.md §5): who may ask,
 * what a plan would cover and how it would be billed, the ask, its withdrawal,
 * the board's reschedule and end ask, and the plan as the approvals screen and
 * the desk read it. The decision is carried out by money-approvals.ts
 * `settlePlan`; the daily changes (held, late, paid off, sold) by the billing
 * worker. The rules are pure, in core/shared/billing/payment-plan*.ts.
 *
 * Reads and writes use the app's token, always filtered by the community; no
 * Directus policy reaches `payment_plans`.
 */
import { createItem, readItems, updateItem } from "@directus/sdk";
import type { H3Event } from "h3";
import {
  coveredCharges,
  defaultFirstDue,
  planInstallments,
  planLines,
  planRulesOf,
  addDays,
  FIRST_DUE_MAX_DAYS,
  FIRST_DUE_MIN_DAYS,
  MIN_INSTALLMENTS,
  type OpenAsk,
  type PlanInstallment,
  type PlanRules,
  type PlanChargeLike,
} from "#core/shared/billing/payment-plan";
import { planOpenKey, planPaymentsPhrase, planRowOf, planStepOf, planViewOf, soldOn, PLAN_FIELDS, type PlanRow, type PlanView } from "#core/shared/billing/payment-plan-run";
import { chargesOnTheirWay, PENDING_TX_FIELDS } from "#core/shared/billing/pending-payments";
import { heldHomes, isHeldCharge } from "#core/shared/money/paid-ahead";
import { asApplyOrder } from "#core/shared/funds/allocate";
import { capabilitiesFor } from "#core/shared/permissions";
import { dayInZone } from "#core/shared/billing/dues-plan";
import { approvalClientKey, isRecordNotUnique } from "#core/shared/funds/dedupe";
import { isCurrentLink } from "#core/shared/members/residency";
import { formatMoney } from "#core/shared/ledger/entries";
import { BILLING_TIMEZONE } from "#core/server/utils/dues-setup";
import { interestToDate, previewInterest } from "#core/server/utils/interest-to-date";
import { billingLinksSpec, readManagedOwners } from "#core/server/utils/managed-billing";
import { requireNoAccountingLead } from "#core/server/utils/quickbooks";
import { isDemoOrg } from "#core/server/utils/demo";
import { approvalByClientKey, chargeHousehold, hoaAdminIdsOf, loadCurrentSeats, notifyApprovers, openApproval, OPEN_STATES, supersede, loadApprovals } from "#core/server/utils/money-approvals";

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;
const rows = async (collection: string, query: Record<string, unknown>): Promise<any[]> =>
  ((await getTypedDirectus().request((readItems as any)(collection, query))) ?? []) as any[];
const cents = (v: unknown) => Math.round((Number(v) || 0) * 100);

/** The day plans are asked and judged: the billing worker's. */
export const planToday = () => dayInZone(BILLING_TIMEZONE());

export const unitLabelOf = (n: unknown): string => {
  const s = String(n ?? "").trim();
  return !s ? "Unit" : /^unit\b/i.test(s) ? s : `Unit ${s}`;
};

export async function loadPlan(orgId: string, id: string): Promise<PlanRow> {
  const [row] = await rows("payment_plans", { filter: { organization: { _eq: orgId }, id: { _eq: id } }, fields: [...PLAN_FIELDS], limit: 1 });
  if (!row) throw createError({ statusCode: 404, message: "No such payment plan in this community." });
  return planRowOf(row);
}

export async function loadPlans(orgId: string, filter: Record<string, unknown> = {}): Promise<PlanRow[]> {
  return (await rows("payment_plans", { filter: { organization: { _eq: orgId }, ...filter }, fields: [...PLAN_FIELDS], sort: ["-date_created"], limit: -1 })).map(planRowOf);
}

// ── Who may ask ───────────────────────────────────────────────────────────

export interface PlanAsker {
  userId: string;
  /** The household the plan is for. */
  memberId: string;
  /** Asked by the owner or their representative (the community's `owners_may_ask` applies). */
  asOwner: boolean;
}

/**
 * The owner asks for themselves (or their representative with billing on for
 * the unit); an admin or a board seat may ask on an owner's behalf. 401
 * without a session, 403 otherwise.
 */
export async function requirePlanAsker(event: H3Event, orgId: string, unitId: string, memberId?: string | null): Promise<PlanAsker> {
  const session = await requireUserSession(event);
  const userId = String((session.user as { id?: unknown } | undefined)?.id ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const own = (await requireMembership(event, orgId)) as { memberId?: string | null };
  const ownId = own.memberId ? String(own.memberId) : null;
  if (ownId && (!memberId || memberId === ownId)) return { userId, memberId: ownId, asOwner: true };
  if (!memberId) throw createError({ statusCode: 400, message: "Choose the household." });
  const [admin, seat] = await Promise.all([checkAdminAccess(event, orgId), getBoardSeatActor(event, orgId)]);
  if (admin.isAdmin || (!!seat && capabilitiesFor([seat]).includes("money:enter"))) return { userId, memberId, asOwner: false };
  if (ownId) {
    const { collection, ...query } = billingLinksSpec(orgId, ownId);
    const links = await rows(collection, query);
    const owners = await readManagedOwners(orgId, ownId, links as never);
    const owner = owners.find((o) => o.memberId === memberId);
    if (owner && owner.units.some((u) => u.id === unitId)) return { userId, memberId, asOwner: true };
  }
  throw createError({ statusCode: 403, message: "You can only ask for a payment plan for your own home." });
}

/** Rule 6's writes, after the caller's role and Payments: QuickBooks, then the demo. */
export async function refusePlanWrite(orgId: string): Promise<void> {
  await requireNoAccountingLead(orgId);
  if (await isDemoOrg(orgId)) throw createError({ statusCode: 403, message: "Payment plans are read only in the demo." });
}

// ── What a plan would cover and bill ──────────────────────────────────────

export interface PlanContext {
  today: string;
  rules: PlanRules;
  org: Record<string, any>;
  member: Record<string, any> | null;
  unit: Record<string, any> | null;
  /** The member owns this home now. */
  owns: boolean;
  charges: PlanChargeLike[];
  onTheirWay: Set<string>;
  openAsks: OpenAsk[];
  /** This household's plans on this home. */
  plans: PlanRow[];
  funds: Array<Record<string, any>>;
  autopay: { hasMethod: boolean; ceilingCents: number | null };
}

export async function readPlanContext(orgId: string, memberId: string, unitId: string, today = planToday()): Promise<PlanContext> {
  const org = { organization: { _eq: orgId } };
  const read = await readItemsBatch({
    org: {
      collection: "hoa_organizations",
      filter: { id: { _eq: orgId } },
      fields: ["id", "name", "allocation_order", "payment_grace_period_days", "payment_plan_rules"],
      limit: 1,
    },
    member: { collection: "hoa_members", filter: { id: { _eq: memberId }, ...org }, fields: ["id", "first_name", "last_name", "email", "user", "status", "member_type"], limit: 1 },
    unit: { collection: "hoa_units", filter: { id: { _eq: unitId }, ...org }, fields: ["id", "unit_number"], limit: 1 },
    links: { collection: "hoa_member_units", filter: { member_id: { _eq: memberId } }, fields: ["member_id", "unit_id", "member_type", "end_date", "is_primary_unit"], limit: 200 },
    charges: {
      collection: "payment_requests",
      filter: { ...org, member: { _eq: memberId }, status: { _nin: ["draft", "canceled"] } },
      fields: ["id", "member", "unit", "title", "request_type", "status", "amount", "amount_paid", "amount_remaining", "due_date", "source", "source_id", "metadata", "fund", "date_created"],
      limit: -1,
    },
    pending: { collection: "payment_transactions", filter: { ...org, member: { _eq: memberId }, status: { _eq: "pending" } }, fields: [...PENDING_TX_FIELDS], limit: -1 },
    held: {
      collection: "opening_adjustments",
      filter: { ...org, member: { _eq: memberId }, kind: { _eq: "owner" }, status: { _eq: "proposed" } },
      fields: ["id", "kind", "status", "amount", "member", "unit", "approval.lines"],
      limit: -1,
    },
    asks: {
      collection: "money_approvals",
      filter: { ...org, kind: { _in: ["waive", "move"] }, state: { _in: [...OPEN_STATES] }, charge: { member: { _eq: memberId } } },
      fields: ["id", "kind", "charge"],
      limit: -1,
    },
    plans: { collection: "payment_plans", filter: { ...org, member: { _eq: memberId }, unit: { _eq: unitId } }, fields: [...PLAN_FIELDS], sort: ["-date_created"], limit: -1 },
    funds: { collection: "finance_funds", filter: org, fields: ["id", "name", "kind", "status", "date_created"], limit: -1 },
    methods: { collection: "payment_methods", filter: { ...org, member: { _eq: memberId }, is_autopay: { _eq: true }, status: { _eq: "active" } }, fields: ["id", "autopay_ceiling"], limit: 1 },
  });
  const orgRow = (read.org?.[0] ?? {}) as Record<string, any>;
  const member = (read.member?.[0] ?? null) as Record<string, any> | null;
  const unit = (read.unit?.[0] ?? null) as Record<string, any> | null;
  const links = (read.links ?? []) as any[];
  // A charge naming no unit sits on the home unit (chargeHome's rule).
  const current = links.filter((l) => isCurrentLink(l, new Date(`${today}T00:00:00Z`)));
  const home = current.find((l) => l.is_primary_unit) ?? (current.length === 1 ? current[0] : null);
  const homeId = home ? idOf(home.unit_id) : null;
  const charges = ((read.charges ?? []) as any[]).map((c) => ({
    ...c,
    id: String(c.id),
    member: idOf(c.member)!,
    unit: idOf(c.unit) ?? (homeId === unitId ? unitId : null),
    fund: idOf(c.fund),
    amount: c.amount == null ? null : Number(c.amount),
    amount_remaining: c.amount_remaining == null ? null : Number(c.amount_remaining),
  })) as PlanChargeLike[];
  const onTheirWay = chargesOnTheirWay((read.pending ?? []) as any[], charges);
  const held = heldHomes((read.held ?? []) as any[]);
  for (const c of charges) if (isHeldCharge(c, held)) onTheirWay.add(c.id);
  const method = (read.methods?.[0] ?? null) as { autopay_ceiling?: unknown } | null;
  return {
    today,
    rules: planRulesOf(orgRow.payment_plan_rules),
    org: orgRow,
    member,
    unit,
    owns: !!member && soldOn({ member, memberId, unitId, links, today }) === null,
    charges,
    onTheirWay,
    openAsks: ((read.asks ?? []) as any[]).map((a) => ({ charge: String(idOf(a.charge)), kind: a.kind })),
    plans: ((read.plans ?? []) as any[]).map(planRowOf),
    funds: (read.funds ?? []) as any[],
    autopay: { hasMethod: !!method, ceilingCents: method?.autopay_ceiling ? cents(method.autopay_ceiling) : null },
  };
}

/** The household's own login: excluded from deciding its plan's approvals. */
export const householdUsers = (member: Record<string, any> | null | undefined): string[] => {
  const user = idOf(member?.user);
  return user ? [user] : [];
};

async function planMemberRow(orgId: string, memberId: string | null): Promise<Record<string, any> | null> {
  if (!memberId) return null;
  const [m] = await rows("hoa_members", { filter: { id: { _eq: memberId }, organization: { _eq: orgId } }, fields: ["id", "user"], limit: 1 });
  return m ?? null;
}

export const openPlanOf = (plans: readonly PlanRow[]): PlanRow | null => plans.find((p) => p.status === "asked" || p.status === "active") ?? null;

/** Why nothing can be asked at all, or null; `status` is the ask route's. */
export function planAskRefusal(ctx: PlanContext, asOwner: boolean): { status: number; message: string } | null {
  if (!ctx.member || !ctx.unit) return { status: 404, message: "No such household or home in this community." };
  if (asOwner && !ctx.rules.ownersMayAsk) return { status: 403, message: "This community takes payment plan asks through the board or office. Ask them." };
  const open = openPlanOf(ctx.plans);
  if (open) return { status: 409, message: open.status === "asked" ? "A payment plan is already asked for this home. The board is deciding." : "A payment plan is already running on this home." };
  if (!ctx.owns) return { status: 422, message: "Only the owner of this home can have a payment plan on it." };
  return null;
}

export interface PlanOffer {
  totalCents: number;
  covered: PlanChargeLike[];
}

export const planCovered = (ctx: PlanContext, memberId: string, unitId: string) =>
  coveredCharges({ charges: ctx.charges, member: memberId, unit: unitId, today: ctx.today, onTheirWay: ctx.onTheirWay, openAsks: ctx.openAsks });

/** The most payments the total allows under the community's limits; 0 when fewer than the minimum. */
export function maxCountFor(totalCents: number, rules: PlanRules): number {
  if (totalCents < rules.minTotalCents) return 0;
  const most = Math.min(rules.maxInstallments, Math.floor(totalCents / rules.minInstallmentCents));
  return most >= MIN_INSTALLMENTS ? most : 0;
}

/** The unit's most recent day of dues: what a plan payment would share an autopay run with (§6). */
export function nextDuesCentsOf(charges: readonly PlanChargeLike[], unitId: string): number {
  const dues = charges.filter((c) => c.unit === unitId && c.request_type === "monthly_dues" && c.source !== "plan" && !!c.due_date);
  const last = dues.map((c) => String(c.due_date).slice(0, 10)).sort().at(-1);
  return dues.filter((c) => String(c.due_date).slice(0, 10) === last).reduce((s, c) => s + cents(c.amount), 0);
}

const coveredRow = (c: PlanChargeLike) => ({ id: c.id, title: c.title ?? null, dueDate: c.due_date ? String(c.due_date).slice(0, 10) : null, amountCents: cents(c.amount_remaining) });

/**
 * The schedule before the ask (§5.1): nothing written. Interest the ask would
 * post today is added to what is covered, as lines not posted yet.
 */
export async function previewPlan(input: { orgId: string; memberId: string; unitId: string; count?: number; firstDue?: string; asOwner: boolean }) {
  const ctx = await readPlanContext(input.orgId, input.memberId, input.unitId);
  const { drafts, inputs } = await previewInterest(input.orgId, input.memberId, ctx.today);
  const unitOf = new Map(ctx.charges.map((c) => [c.id, c.unit]));
  const extra = drafts.map(
    (d) =>
      ({
        id: d.key,
        member: input.memberId,
        unit: unitOf.get(d.parent) ?? null,
        title: "Interest",
        request_type: "interest",
        status: "active",
        source: "interest",
        source_id: d.parent,
        amount: d.cents / 100,
        amount_remaining: d.cents / 100,
        due_date: ctx.today,
        fund: inputs?.operatingFundId ?? null,
      }) as unknown as PlanChargeLike,
  );
  const priced: PlanContext = { ...ctx, charges: [...ctx.charges, ...extra] };
  const refusal = planAskRefusal(priced, input.asOwner);
  const open = openPlanOf(ctx.plans);
  const found = planCovered(priced, input.memberId, input.unitId);
  const covered = "refused" in found ? [] : found.covered;
  const totalCents = "refused" in found ? 0 : found.totalCents;
  const maxCount = maxCountFor(totalCents, ctx.rules);
  const firstDue = input.firstDue ?? defaultFirstDue(ctx.today);
  const count = input.count ?? Math.min(6, Math.max(MIN_INSTALLMENTS, maxCount));
  let installments: PlanInstallment[] | null = null;
  let scheduleRefused: string | null = null;
  let lines: ReturnType<typeof planLines> | null = null;
  if (covered.length) {
    const schedule = planInstallments({ totalCents, count, firstDue, rules: ctx.rules, today: ctx.today });
    if ("refused" in schedule) scheduleRefused = schedule.refused;
    else {
      installments = schedule.installments;
      lines = planLines({ covered, installments, order: asApplyOrder(ctx.org.allocation_order) });
    }
  }
  return {
    memberId: input.memberId,
    unitId: input.unitId,
    unit: unitLabelOf(ctx.unit?.unit_number),
    household: chargeHousehold(ctx.member),
    rules: ctx.rules,
    today: ctx.today,
    firstDue: { chosen: firstDue, default: defaultFirstDue(ctx.today), from: addDays(ctx.today, FIRST_DUE_MIN_DAYS), to: addDays(ctx.today, FIRST_DUE_MAX_DAYS) },
    count,
    maxCount,
    totalCents,
    covered: covered.map(coveredRow),
    installments,
    lines: lines?.map((l) => ({ n: l.n, requestType: l.requestType, fund: l.fund, part: l.part, cents: l.cents, from: l.from })) ?? null,
    refused: refusal?.message ?? ("refused" in found ? found.refused : !maxCount ? `This is too little to split: a plan needs at least ${formatMoney(ctx.rules.minTotalCents / 100)}.` : null),
    scheduleRefused,
    existing: open ? { id: open.id, status: open.status } : null,
    autopay: { ...ctx.autopay, nextDuesCents: nextDuesCentsOf(ctx.charges, input.unitId) },
  };
}

// ── The ask ───────────────────────────────────────────────────────────────

/** "Unit 12 asks to pay $1,236.40 in 6 monthly payments of $206.06". */
export const planAskPhrase = (unit: unknown, totalCents: number, installments: readonly PlanInstallment[]) =>
  `${unitLabelOf(unit)} asks to pay ${formatMoney(totalCents / 100)} in ${planPaymentsPhrase(installments)}`;

export interface AskResult {
  plan: { id: string; status: string; totalCents: number; installments: PlanInstallment[] };
  approval: { id: string; state: string; needed: number | null } | null;
  replayed: boolean;
}

const askResult = async (orgId: string, planId: string, replayed: boolean): Promise<AskResult> => {
  const plan = await loadPlan(orgId, planId);
  const [approval] = plan.approval ? await loadApprovals(orgId, { id: { _eq: plan.approval } }) : [];
  return {
    plan: { id: plan.id, status: plan.status, totalCents: plan.total_cents, installments: plan.installments },
    approval: approval ? { id: approval.id, state: approval.state, needed: approval.needed } : null,
    replayed,
  };
};

export async function askPlan(input: {
  orgId: string;
  asker: PlanAsker;
  unitId: string;
  count: number;
  firstDue: string;
  autopay: boolean;
  note: string | null;
  clientKey: string;
  origin?: string | null;
}): Promise<AskResult> {
  const { orgId, asker, unitId } = input;
  const key = approvalClientKey("plan", orgId, input.clientKey);
  const prior = await approvalByClientKey(orgId, key);
  if (prior?.payment_plan) return askResult(orgId, prior.payment_plan, true);

  // Interest to the ask day is owed before the plan counts it (§2.2), as before a quote.
  await interestToDate(orgId, asker.memberId, [], planToday());
  const ctx = await readPlanContext(orgId, asker.memberId, unitId);
  const refusal = planAskRefusal(ctx, asker.asOwner);
  if (refusal) throw createError({ statusCode: refusal.status, message: refusal.message });
  const found = planCovered(ctx, asker.memberId, unitId);
  if ("refused" in found) throw createError({ statusCode: found.refused.startsWith("The board is deciding") ? 409 : 422, message: found.refused });
  const schedule = planInstallments({ totalCents: found.totalCents, count: input.count, firstDue: input.firstDue, rules: ctx.rules, today: ctx.today });
  if ("refused" in schedule) throw createError({ statusCode: 422, message: schedule.refused });

  const directus = getTypedDirectus();
  let created: { id: string };
  try {
    created = (await directus.request(
      createItem("payment_plans" as any, {
        organization: orgId,
        member: asker.memberId,
        member_name: chargeHousehold(ctx.member),
        unit: unitId,
        status: "asked",
        open_key: planOpenKey(orgId, asker.memberId, unitId),
        total_cents: found.totalCents,
        installments: schedule.installments,
        covered: found.covered.map((c) => c.id),
        autopay: input.autopay,
        note: input.note,
        requested_by: asker.userId,
      } as any),
    )) as unknown as { id: string };
  } catch (e) {
    if (!isRecordNotUnique(e)) throw e;
    // The same ask twice at once: answer the one that won.
    const raced = await approvalByClientKey(orgId, key);
    if (raced?.payment_plan) return askResult(orgId, raced.payment_plan, true);
    throw createError({ statusCode: 409, message: "A payment plan is already asked or running on this home." });
  }
  const planId = String(created.id);
  let opened: Awaited<ReturnType<typeof openApproval>>;
  try {
    opened = await openApproval({
      orgId,
      kind: "plan",
      paymentPlan: planId,
      round: 1,
      requestedBy: asker.userId,
      // The household never decides its own plan, even when staff asked for it (7.3).
      excluded: householdUsers(ctx.member),
      reason: input.note,
      member: asker.memberId,
      amount: found.totalCents / 100,
      lines: { action: "ask" },
      clientKey: input.clientKey,
      seats: await loadCurrentSeats(orgId),
    });
  } catch (e) {
    // No approval, no plan: an orphan would hold the charges from late fees with nobody to decide.
    await directus.request(updateItem("payment_plans" as any, planId, { status: "withdrawn", open_key: null } as any)).catch(() => {});
    throw e;
  }
  if (opened.replayed && opened.approval.payment_plan && opened.approval.payment_plan !== planId) {
    await directus.request(updateItem("payment_plans" as any, planId, { status: "withdrawn", open_key: null } as any));
    return askResult(orgId, opened.approval.payment_plan, true);
  }
  await directus.request(updateItem("payment_plans" as any, planId, { approval: opened.approval.id } as any));
  await notifyApprovers({
    orgId,
    approval: opened.approval,
    view: opened.view,
    asked: { phrase: planAskPhrase(ctx.unit?.unit_number, found.totalCents, schedule.installments) },
    origin: input.origin ?? null,
  });
  return {
    plan: { id: planId, status: "asked", totalCents: found.totalCents, installments: schedule.installments },
    approval: { id: opened.approval.id, state: opened.view.state, needed: opened.view.needed },
    replayed: false,
  };
}

// ── Withdraw, reschedule, end ─────────────────────────────────────────────

/** The owner (or whoever asked) takes back an asked plan; the hold ends with it. */
export async function withdrawPlan(orgId: string, plan: PlanRow): Promise<void> {
  if (plan.status !== "asked") {
    throw createError({ statusCode: 409, message: plan.status === "active" ? "A running plan can't be withdrawn: pay it off instead." : "This plan is no longer waiting on the board." });
  }
  const now = new Date().toISOString();
  await getTypedDirectus().request(updateItem("payment_plans" as any, plan.id, { status: "withdrawn", open_key: null, ended_at: now } as any));
  for (const a of await loadApprovals(orgId, { payment_plan: { _eq: plan.id }, state: { _in: [...OPEN_STATES] } })) await supersede(a, now);
}

/**
 * The board changes the count or first date of an ask before deciding (§5.2):
 * never the total. The open round closes and the next one opens, with whoever
 * changed it unable to decide.
 */
export async function reschedulePlan(input: { orgId: string; plan: PlanRow; userId: string; count: number; firstDue: string; origin?: string | null }) {
  const { orgId, plan } = input;
  if (plan.status !== "asked") throw createError({ statusCode: 409, message: "This plan is no longer waiting on the board." });
  const today = planToday();
  const [org] = await rows("hoa_organizations", { filter: { id: { _eq: orgId } }, fields: ["id", "payment_plan_rules"], limit: 1 });
  const schedule = planInstallments({ totalCents: plan.total_cents, count: input.count, firstDue: input.firstDue, rules: planRulesOf(org?.payment_plan_rules), today });
  if ("refused" in schedule) throw createError({ statusCode: 422, message: schedule.refused });
  const [open] = await loadApprovals(orgId, { payment_plan: { _eq: plan.id }, state: { _in: [...OPEN_STATES] } });
  if (!open) throw createError({ statusCode: 409, message: "The board has already answered this ask." });
  await supersede(open, new Date().toISOString());
  const { approval, view } = await openApproval({
    orgId,
    kind: "plan",
    paymentPlan: plan.id,
    round: open.round + 1,
    requestedBy: open.requested_by ?? input.userId,
    excluded: [...open.excluded, input.userId, ...householdUsers(await planMemberRow(orgId, plan.member))],
    reason: open.reason,
    member: plan.member,
    amount: plan.total_cents / 100,
    lines: { action: "ask" },
    seats: await loadCurrentSeats(orgId),
  });
  await getTypedDirectus().request(updateItem("payment_plans" as any, plan.id, { installments: schedule.installments, approval: approval.id } as any));
  const [unit] = plan.unit ? await rows("hoa_units", { filter: { id: { _eq: plan.unit }, organization: { _eq: orgId } }, fields: ["id", "unit_number"], limit: 1 }) : [];
  await notifyApprovers({ orgId, approval, view, asked: { phrase: planAskPhrase(unit?.unit_number, plan.total_cents, schedule.installments) }, origin: input.origin ?? null });
  return { approval: { id: approval.id, state: view.state, needed: view.needed, round: open.round + 1 }, installments: schedule.installments };
}

/** The board asks to end a running plan early (§5.4): the rule decides. */
export async function askPlanEnd(input: { orgId: string; plan: PlanRow; userId: string; reason: string; clientKey?: string | null; origin?: string | null }) {
  const { orgId, plan } = input;
  if (input.clientKey) {
    const prior = await approvalByClientKey(orgId, approvalClientKey("plan", orgId, input.clientKey));
    if (prior) return { approval: { id: prior.id, state: prior.state, needed: prior.needed }, replayed: true };
  }
  if (plan.status !== "active") throw createError({ statusCode: 409, message: "Only a running plan can be ended." });
  const open = await loadApprovals(orgId, { payment_plan: { _eq: plan.id }, state: { _in: [...OPEN_STATES] } });
  if (open.length) throw createError({ statusCode: 409, message: "The board is already deciding whether to end this plan." });
  const { approval, view, replayed } = await openApproval({
    orgId,
    kind: "plan",
    paymentPlan: plan.id,
    round: 1,
    requestedBy: input.userId,
    excluded: householdUsers(await planMemberRow(orgId, plan.member)),
    reason: input.reason,
    member: plan.member,
    lines: { action: "end" },
    clientKey: input.clientKey ?? null,
    seats: await loadCurrentSeats(orgId),
  });
  if (!replayed) {
    const [unit] = plan.unit ? await rows("hoa_units", { filter: { id: { _eq: plan.unit }, organization: { _eq: orgId } }, fields: ["id", "unit_number"], limit: 1 }) : [];
    await notifyApprovers({ orgId, approval, view, asked: { phrase: planEndPhrase(unit?.unit_number) }, origin: input.origin ?? null });
  }
  return { approval: { id: approval.id, state: view.state, needed: view.needed }, replayed: !!replayed };
}

export const planEndPhrase = (unit: unknown) => `Ending ${unitLabelOf(unit)}'s payment plan now, with the rest due at once`;

/** What a `plan` approval asks: the ask itself, or ending it early. */
export const planActionOf = (lines: unknown): "ask" | "end" =>
  lines && typeof lines === "object" && (lines as { action?: unknown }).action === "end" ? "end" : "ask";

// ── As the approvals screen reads it ──────────────────────────────────────

export interface PlanApprovalSubject {
  type: "plan";
  action: "ask" | "end";
  id: string;
  unit: string;
  unitId: string | null;
  household: string | null;
  memberId: string | null;
  /** The headline. */
  phrase: string;
  amount: number;
  status: string;
  installments: PlanInstallment[];
  note: string | null;
  autopay: boolean;
  covered: Array<{ id: string; title: string | null; amount: number }>;
  /** The most payments the community's limits allow for the total: the board's reschedule. */
  maxCount: number;
  /** Other plans this home has had. */
  past: Array<{ id: string; status: string; totalCents: number; askedAt: string | null; endedAt: string | null; endReason: string | null }>;
}

/** The subject of each `plan` approval, by approval id: two reads, only when there is one. */
export async function planSubjectsFor(
  orgId: string,
  approvals: ReadonlyArray<{ id: string; kind: string; payment_plan?: string | null; lines?: unknown }>,
): Promise<Map<string, PlanApprovalSubject>> {
  const mine = approvals.filter((a) => a.kind === "plan" && a.payment_plan);
  const out = new Map<string, PlanApprovalSubject>();
  if (!mine.length) return out;
  const plans = await loadPlans(orgId, { id: { _in: [...new Set(mine.map((a) => a.payment_plan!))] } });
  const byId = new Map(plans.map((p) => [p.id, p]));
  const units = [...new Set(plans.map((p) => p.unit).filter(Boolean))] as string[];
  const covered = [...new Set(plans.flatMap((p) => p.covered))];
  const read = await readItemsBatch({
    units: { collection: "hoa_units", filter: { organization: { _eq: orgId }, id: { _in: units } }, fields: ["id", "unit_number"], limit: -1 },
    charges: { collection: "payment_requests", filter: { organization: { _eq: orgId }, id: { _in: covered } }, fields: ["id", "title", "amount_remaining"], limit: -1 },
    past: { collection: "payment_plans", filter: { organization: { _eq: orgId }, unit: { _in: units } }, fields: [...PLAN_FIELDS], sort: ["-date_created"], limit: -1 },
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "payment_plan_rules"], limit: 1 },
  });
  const rules = planRulesOf((read.org?.[0] as { payment_plan_rules?: unknown } | undefined)?.payment_plan_rules);
  const unitNo = new Map(((read.units ?? []) as any[]).map((u) => [String(u.id), u.unit_number]));
  const charge = new Map(((read.charges ?? []) as any[]).map((c) => [String(c.id), c]));
  const past = ((read.past ?? []) as any[]).map(planRowOf);
  for (const a of mine) {
    const p = byId.get(a.payment_plan!);
    if (!p) continue;
    const action = planActionOf(a.lines);
    const unit = unitLabelOf(p.unit ? unitNo.get(p.unit) : null);
    // What the charges of an ask that was approved moved, else what they owe now.
    const moved = new Map(p.moved.map((m) => [String(m.charge), m.cents]));
    out.set(a.id, {
      type: "plan",
      action,
      id: p.id,
      unit,
      unitId: p.unit,
      household: p.member_name,
      memberId: p.member,
      phrase:
        action === "end"
          ? planEndPhrase(unit)
          : `Payment plan for ${unit} — ${formatMoney(p.total_cents / 100)} in ${p.installments.length} payments`,
      amount: p.total_cents / 100,
      status: p.status,
      installments: p.installments,
      note: p.note,
      autopay: p.autopay,
      maxCount: maxCountFor(p.total_cents, rules),
      covered: p.covered.map((id) => ({
        id,
        title: charge.get(id)?.title ?? null,
        amount: (moved.get(id) ?? cents(charge.get(id)?.amount_remaining)) / 100,
      })),
      past: past
        .filter((x) => x.unit === p.unit && x.id !== p.id)
        .map((x) => ({ id: x.id, status: x.status, totalCents: x.total_cents, askedAt: x.date_created, endedAt: x.ended_at, endReason: x.end_reason })),
    });
  }
  return out;
}

/** A `plan` approval's phrase and amount for the approvers' notice and the Ledger; null when its plan is gone. */
export async function planAskedSubjectOf(
  orgId: string,
  approval: { payment_plan?: string | null; lines?: unknown },
): Promise<{ phrase: string; amount: number; memberId: string | null } | null> {
  if (!approval.payment_plan) return null;
  const [p] = await loadPlans(orgId, { id: { _eq: approval.payment_plan } });
  if (!p) return null;
  const [unit] = p.unit ? await rows("hoa_units", { filter: { id: { _eq: p.unit }, organization: { _eq: orgId } }, fields: ["id", "unit_number"], limit: 1 }) : [];
  const phrase = planActionOf(approval.lines) === "end" ? planEndPhrase(unit?.unit_number) : planAskPhrase(unit?.unit_number, p.total_cents, p.installments);
  return { phrase, amount: p.total_cents / 100, memberId: p.member };
}

// ── As the screens read it ────────────────────────────────────────────────

/** Each plan with its state from the plan charges among `charges`. */
export const planViews = (
  plans: readonly PlanRow[],
  charges: ReadonlyArray<Record<string, any>>,
  opts: { today: string; graceDays: number; onTheirWay?: Iterable<string> },
): PlanView[] => plans.map((p) => planViewOf(p, charges as never, opts));

/** The community's HOA Admins and board seats: who hears a plan ended on its own. */
export async function planBoardUserIds(orgId: string): Promise<string[]> {
  const [seats, members] = await Promise.all([
    loadCurrentSeats(orgId),
    rows("hoa_members", { filter: { organization: { _eq: orgId }, status: { _in: ["active", "pending"] } }, fields: ["user", "role", "status"], limit: -1 }),
  ]);
  return [...new Set([...seats.map((s) => s.userId), ...hoaAdminIdsOf(members)])];
}

// ── After a payment or a refund ───────────────────────────────────────────

/**
 * The plans of these charges, brought up to date with what was just paid or
 * given back (§4.3, §7): paid off, or running again. Late notices stay the
 * billing worker's.
 */
export async function syncPlansOfCharges(orgId: string, chargeIds: readonly string[]): Promise<void> {
  const touched = await rows("payment_requests", {
    filter: { organization: { _eq: orgId }, id: { _in: [...chargeIds] }, source: { _eq: "plan" } },
    fields: ["source_id"],
    limit: -1,
  });
  const ids = [...new Set(touched.map((c) => String(c.source_id ?? "")).filter(Boolean))];
  if (!ids.length) return;
  const plans = await loadPlans(orgId, { id: { _in: ids }, status: { _in: ["active", "paid_off"] } });
  if (!plans.length) return;
  const charges = await rows("payment_requests", {
    filter: { organization: { _eq: orgId }, source: { _eq: "plan" }, source_id: { _in: plans.map((p) => p.id) } },
    fields: ["id", "source", "source_id", "status", "amount", "amount_remaining", "due_date", "metadata"],
    limit: -1,
  });
  const directus = getTypedDirectus();
  const now = new Date().toISOString();
  for (const plan of plans) {
    const step = planStepOf(plan, charges as never, { today: planToday(), graceDays: 0, now });
    const status = step.patch?.status;
    if (!status) continue;
    const patch = { ...step.patch, notices: [...plan.notices, { kind: status === "paid_off" ? ("paid_off" as const) : ("reopened" as const), at: now }] };
    if (status === "active") delete patch.late_since;
    try {
      await directus.request(updateItem("payment_plans" as any, plan.id, patch as any));
    } catch (e) {
      // Another plan is open on the home by now: this one runs again without the key.
      if (!isRecordNotUnique(e)) throw e;
      await directus.request(updateItem("payment_plans" as any, plan.id, { ...patch, open_key: null } as any));
    }
    if (!plan.member) continue;
    const [member] = await rows("hoa_members", { filter: { id: { _eq: plan.member }, organization: { _eq: orgId } }, fields: ["id", "user"], limit: 1 });
    const userId = idOf(member?.user);
    if (!userId) continue;
    await notifyUsers({
      organizationId: orgId,
      recipientUserIds: [userId],
      category: "payment",
      subject: status === "paid_off" ? "Your payment plan is paid off" : "Your payment plan is running again",
      message:
        status === "paid_off"
          ? "Your payment plan is paid off."
          : "A payment on your plan was returned or refunded, so the plan is running again. Check what is due.",
      collection: "payment_requests",
      item: chargeIds[0]!,
      path: "/payments",
    }).catch((e) => console.error("[payment-plans] owner notice failed:", e));
  }
}
