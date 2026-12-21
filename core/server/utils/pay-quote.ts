/**
 * The reads and refusals behind a priced online payment
 * (docs/spec-payments-exact.md §1.2, §1.3), shared by
 * `POST /api/org/money/quote` and `POST /api/stripe/paymentintent`.
 *
 * One batched read (with the QuickBooks lead link inside it): the member's
 * open charges in this community, their credit-side allocation rows, the
 * operating fund and the org's order, state, fee and Connect fields.
 */
import { featureIsOn } from "#core/shared/features/feature-state";
import { createHash } from "node:crypto";
import { unappliedCredit } from "#core/shared/funds/balances";
import { quickbooksPushOn, readBatchWithOwners, refuseNotOurs } from "#core/server/utils/quickbooks";
import { payableOnline } from "#core/shared/quickbooks/owner-view";
import { ownerOfManagedCharge } from "#core/server/utils/managed-billing";
import { cents } from "#core/shared/money/charge-corrections";
import { feeSettingsOf, type FeeSettings } from "#core/shared/billing/fee-settings";
import { QUOTE_VERSION, QuoteError, quote, type PayMethod, type QuoteCharge, type QuoteInput, type Quote, type CardFunding } from "#core/shared/billing/quote";
import { asApplyOrder, chargePartOf, type ApplyOrder } from "#core/shared/funds/allocate";
import { chargesOnTheirWay, PENDING_TX_FIELDS } from "#core/shared/billing/pending-payments";
import { chargeIdsMetadata } from "#core/shared/billing/charge-detail";
import {
  aheadKeysOnTheirWay,
  aheadOffered,
  aheadQuoteCharges,
  aheadWindow,
  isAheadMonths,
  payAheadMetadata,
  planPayAhead,
  PAY_AHEAD_MONTHS,
  type AheadCharge,
  type AheadMonths,
  type PlanPayAheadInput,
} from "#core/shared/billing/pay-ahead";
import type { BillableLink, UnitFacts } from "#core/shared/billing/engine";
import { DESK_SCHEDULE_FIELDS, INSTALLMENT_SCHEDULE_FIELDS } from "#core/shared/billing/desk-fields";
import { liveFieldsOf } from "#core/server/utils/directus-graphql";
import { paymentOptionsOn } from "#core/server/utils/payment-options";
import { paymentOptionsOf } from "#core/shared/payments/options";

const OPEN_STATUSES = ["active", "overdue", "partially_paid"];

/** Org fields the quote reads; a null fee field means the platform default (fee-settings.ts). */
const ORG_FIELDS = ["id", "allocation_order", "state", "stripe_connect_account_id", "connect_charges_enabled", "payment_instructions", "modules", "feature_locks"];
export const FEE_FIELDS = ["convenience_fee_payer", "convenience_fee_bank_cents", "convenience_fee_card_bps"];

export interface PayContext {
  charges: QuoteCharge[];
  /** Open charge id → its unit, for `unit_id` on the payment. */
  chargeUnits?: Record<string, string | null>;
  heldCreditCents: number;
  order: ApplyOrder;
  fee: FeeSettings;
  state: string | null;
  operatingFundId: string | null;
  connectAccountId: string | null;
  connectChargesEnabled: boolean;
  /** The no-fee way to pay (a check), as the community wrote it. */
  paymentInstructions?: string | null;
  /** Charges with a bank payment on its way: never paid a second time (spec §3). */
  onTheirWay?: Set<string>;
  /** Pay ahead's facts (spec-payments-owner §2.9), read only when asked for. */
  ahead?: Omit<PlanPayAheadInput, "months">;
  /** The caller's own `extra` specs' rows, read in the same batch (D-107), with the raw open charge rows. */
  extra?: Record<string, any[]> & { charges: any[] };
}

/** The keys the quote's own batch uses: an `extra` spec may not take one. */
const OWN_KEYS = new Set(["charges", "allocations", "pending", "operating", "org", "schedules", "units", "funds", "links", "windowCharges"]);

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

/** The rows pay ahead reads (§2.9.3), in the quote's one batch. */
function aheadSpecs(orgId: string, today: string) {
  const win = aheadWindow(today, Math.max(...PAY_AHEAD_MONTHS));
  return {
    schedules: {
      collection: "payment_schedules",
      filter: { organization: { _eq: orgId }, status: { _eq: "active" } },
      fields: ["id", "title", "amount", "frequency", "cadence", "amount_source", "audience", "generate_days_ahead", "start_date", "end_date", "last_generated_period", "status", "member", "fund", ...DESK_SCHEDULE_FIELDS, ...liveFieldsOf("payment_schedules", INSTALLMENT_SCHEDULE_FIELDS)],
      limit: 200,
    },
    units: {
      collection: "hoa_units",
      filter: { organization: { _eq: orgId } },
      fields: ["id", "unit_number", "voting_weight", "dues_rate"],
      limit: -1,
    },
    funds: {
      collection: "finance_funds",
      filter: { organization: { _eq: orgId } },
      fields: ["id", "organization", "kind", "status", "date_created"],
      limit: 200,
    },
    links: {
      collection: "hoa_member_units",
      filter: { unit_id: { organization: { _eq: orgId } } },
      fields: ["member_id.id", "member_id.status", "unit_id.id", "start_date", "end_date", "ownership_percentage", "is_primary_unit", "member_type", "status"],
      limit: -1,
    },
    windowCharges: {
      collection: "payment_requests",
      filter: { _and: [{ organization: { _eq: orgId } }, { source: { _eq: "schedule" } }, { status: { _neq: "canceled" } }, { period_start: { _gte: win.start } }] },
      fields: ["id", "member", "unit", "source", "source_id", "period_start", "status"],
      limit: -1,
    },
  };
}

/** The units as the split reads them (billing/split.ts). */
function unitFacts(rows: any[]): UnitFacts[] {
  return rows.map((u) => ({
    unitId: String(u.id),
    label: String(u.unit_number ?? ""),
    duesRateCents: u.dues_rate == null ? null : cents(Number(u.dues_rate)),
    weight: u.voting_weight == null ? null : Number(u.voting_weight),
  }));
}

/** Links as the worker reads them: archived links and inactive members left out. */
function billableLinks(rows: any[]): BillableLink[] {
  return rows
    .filter((l) => l.status !== "archived" && idOf(l.member_id) && idOf(l.unit_id) && (typeof l.member_id !== "object" || l.member_id?.status == null || l.member_id.status === "active"))
    .map((l) => ({
      member: idOf(l.member_id)!,
      unit: idOf(l.unit_id)!,
      start_date: l.start_date ?? null,
      end_date: l.end_date ?? null,
      ownership_percentage: l.ownership_percentage == null ? null : Number(l.ownership_percentage),
      is_primary_unit: l.is_primary_unit ?? null,
      member_type: l.member_type ?? null,
    }));
}

/** Read everything a quote needs for one member, refusing while QuickBooks leads (409 `quickbooks_leads`). */
export async function readPayContext(
  orgId: string,
  memberId: string,
  opts: { ahead?: boolean; today?: string; extra?: Record<string, Record<string, unknown>> } = {},
): Promise<PayContext> {
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  const extraKeys = Object.keys(opts.extra ?? {});
  for (const k of extraKeys) if (OWN_KEYS.has(k)) throw new Error(`readPayContext: extra spec "${k}" clashes with the quote's own`);
  const pushOn = quickbooksPushOn();
  const { read, owners, link } = await readBatchWithOwners(
    readItemsBatch,
    {
      ...(opts.extra ?? {}),
      ...(opts.ahead ? aheadSpecs(orgId, today) : {}),
      charges: {
        collection: "payment_requests",
        filter: { _and: [{ organization: { _eq: orgId } }, { member: { _eq: memberId } }, { status: { _in: OPEN_STATUSES } }] },
        fields: ["id", "title", "status", "source", "amount", "amount_paid", "due_date", "request_type", "date_created", "fund", "source_id", "unit", "period_start", "member", "metadata", ...(pushOn ? ["qbo_id"] : [])],
        limit: 500,
      },
      allocations: {
        collection: "payment_allocations",
        filter: { organization: { _eq: orgId }, member: { _eq: memberId }, payment_request: { _null: true } },
        fields: ["member", "payment_request", "amount"],
        limit: 2000,
      },
      pending: {
        collection: "payment_transactions",
        filter: { organization: { _eq: orgId }, member: { _eq: memberId }, status: { _eq: "pending" } },
        fields: [...PENDING_TX_FIELDS],
        limit: 200,
      },
      operating: {
        collection: "finance_funds",
        filter: { organization: { _eq: orgId }, kind: { _eq: "operating" } },
        fields: ["id"],
        limit: 1,
      },
      org: {
        collection: "hoa_organizations",
        filter: { id: { _eq: orgId } },
        fields: [...ORG_FIELDS, ...FEE_FIELDS, ...(paymentOptionsOn() ? ["payment_options"] : [])],
        limit: 1,
      },
    },
    orgId,
  );
  refuseNotOurs(owners.online_payment, "online_payment");
  // Setup C (spec-quickbooks-push.md §4.1, §6): only charges copied from
  // QuickBooks are paid online; the app's own from before connecting are not.
  const view = pushOn && link?.status !== "frozen" && link?.status !== "confirming" && link?.mode === "quickbooks_leads"
    ? { mode: "quickbooks_leads" as const, link: { push_from: link.push_from ?? null }, onlineOn: true }
    : null;
  const openRows = ((read.charges ?? []) as any[]).filter((c) => !view || payableOnline(view, c));

  const org = ((read.org ?? [])[0] ?? {}) as Record<string, unknown>;
  // The one place online payment closes (spec-payment-options §5): intent, pay link, pay ahead and wallets.
  if (paymentOptionsOn() && !paymentOptionsOf(org).methods.online) {
    const message = "Online payment is off for this community. See Ways to pay on your bill.";
    throw createError({ statusCode: 409, statusMessage: message, message, data: { reason: "online_off" } });
  }
  const charges: QuoteCharge[] = openRows.map((c) => ({
    id: String(c.id),
    fundId: idOf(c.fund),
    remainingCents: Math.max(0, cents(c.amount) - cents(c.amount_paid)),
    dueDate: c.due_date ?? null,
    requestType: c.request_type ?? null,
    part: chargePartOf(c.metadata),
    createdAt: c.date_created ?? null,
    title: String(c.title ?? ""),
    source: c.source ?? null,
  }));
  return {
    charges,
    // Which home each open charge is billed on (§17.2): the payment takes it.
    chargeUnits: Object.fromEntries(openRows.map((c) => [String(c.id), idOf(c.unit)])),
    heldCreditCents: unappliedCredit((read.allocations ?? []) as any[]).get(memberId) ?? 0,
    order: asApplyOrder(org.allocation_order),
    fee: feeSettingsOf(org),
    state: (org.state as string | null | undefined) ?? null,
    operatingFundId: idOf(((read.operating ?? [])[0] as { id?: string } | undefined)?.id),
    connectAccountId: (org.stripe_connect_account_id as string | null | undefined) ?? null,
    connectChargesEnabled: org.connect_charges_enabled === true,
    paymentInstructions: typeof org.payment_instructions === "string" && org.payment_instructions.trim() ? org.payment_instructions.trim() : null,
    // A month a pay-ahead bank payment is paying, once posted, is on its way too (§2.9.6).
    onTheirWay: chargesOnTheirWay((read.pending ?? []) as any[], (read.charges ?? []) as any[]),
    ...(opts.extra
      ? { extra: { ...Object.fromEntries(extraKeys.map((k) => [k, ((read as Record<string, any[]>)[k] ?? []) as any[]])), charges: (read.charges ?? []) as any[] } }
      : {}),
    ...(opts.ahead
      ? {
          ahead: {
            orgId,
            memberId,
            today,
            schedules: ((read.schedules ?? []) as any[]).map((r) => ({ ...r, amount: Number(r.amount) || 0 })),
            funds: (read.funds ?? []) as any[],
            links: billableLinks((read.links ?? []) as any[]),
            charges: (read.windowCharges ?? []) as any[],
            units: unitFacts((read.units ?? []) as any[]),
            fundsOn: featureIsOn({ modules: org.modules, feature_locks: org.feature_locks }, "funds"),
            onTheirWayKeys: aheadKeysOnTheirWay((read.pending ?? []) as any[]),
          },
        }
      : {}),
  };
}

/** What a quote's pay ahead is: the months it makes, and the choices offered. */
export interface AheadPick {
  months: AheadMonths | null;
  charges: AheadCharge[];
  offered: AheadMonths[];
}

/**
 * The months `aheadMonths` would make (§2.9). Refused: a representative's
 * (403, the payer's own dues only), with a different amount (400
 * `ahead_in_full`), or when it makes no month (422 `nothing_ahead`).
 */
export function pickAhead(ctx: PayContext, req: { aheadMonths?: number | null; amountCents?: number | null; forSelf: boolean }): AheadPick {
  const offered = ctx.ahead && req.forSelf ? aheadOffered(ctx.ahead) : [];
  if (req.aheadMonths == null) return { months: null, charges: [], offered };
  if (!req.forSelf) throw createError({ statusCode: 403, message: "You can pay ahead only your own dues.", data: { reason: "ahead_not_yours" } });
  if (req.amountCents != null) {
    const message = "Paying ahead pays the months in full.";
    throw createError({ statusCode: 400, statusMessage: message, message, data: { reason: "ahead_in_full" } });
  }
  const charges = isAheadMonths(req.aheadMonths) && ctx.ahead ? planPayAhead({ ...ctx.ahead, months: req.aheadMonths }) : [];
  if (!charges.length) {
    const message = "There are no dues to pay ahead.";
    throw createError({ statusCode: 422, statusMessage: message, message, data: { reason: "nothing_ahead" } });
  }
  return { months: req.aheadMonths as AheadMonths, charges, offered };
}

/** The context with the months added as charges the quote prices (one fee on the whole payment). */
export function withAhead(ctx: PayContext, pick: AheadPick): { ctx: PayContext; ids: string[] } {
  if (!pick.charges.length) return { ctx, ids: [] };
  const virtual = aheadQuoteCharges(pick.charges);
  const units = { ...ctx.chargeUnits, ...Object.fromEntries(virtual.map((c, i) => [c.id, pick.charges[i]!.unitId])) };
  return { ctx: { ...ctx, charges: [...ctx.charges, ...virtual], chargeUnits: units }, ids: virtual.map((c) => c.id) };
}

/** The answer's `payAhead`: the choices, and the months chosen as lines. */
export function aheadAnswer(pick: AheadPick) {
  return {
    offered: pick.offered,
    months: pick.months,
    cents: pick.charges.reduce((s, c) => s + c.cents, 0),
    lines: pick.charges.map((c) => ({ title: c.title, fundId: c.fundId, periodStart: c.periodStart, periodEnd: c.periodEnd, cents: c.cents })),
  };
}

/** The intent metadata for the months (`ahead_*`, §2.9.2). */
export const aheadMetadata = (pick: AheadPick): Record<string, string> => (pick.months ? payAheadMetadata(pick.months, pick.charges) : {});

/**
 * The member whose charges these are: the caller's own, or the unit owner's
 * when the caller manages that owner's billing for every named charge
 * (core/shared/billing/managed.ts). 403 otherwise.
 */
export async function payingMemberFor(orgId: string, callerId: string | null | undefined, bodyMemberId: string | null | undefined, chargeIds: string[]): Promise<string> {
  if (!callerId) throw createError({ statusCode: 403, message: "You can only pay your own charges." });
  if (!bodyMemberId || bodyMemberId === callerId) return callerId;
  if (!chargeIds.length) throw createError({ statusCode: 403, message: "You can only pay your own charges." });
  for (const id of new Set(chargeIds)) {
    const owner = await ownerOfManagedCharge(orgId, callerId, id);
    if (owner?.memberId !== bodyMemberId) throw createError({ statusCode: 403, message: "You can only pay your own charges." });
  }
  return bodyMemberId;
}

/** Price with the context; a QuoteError becomes the route's refusal (404 foreign, 409 QuickBooks, 400 otherwise). */
export function priceOrRefuse(ctx: PayContext, req: { chargeIds: string[]; amountCents?: number | null; method: PayMethod; cardFunding?: CardFunding }): Quote {
  const clearing = req.chargeIds.find((id) => ctx.onTheirWay?.has(id));
  if (clearing) {
    const message = "A payment for this charge is already on its way.";
    throw createError({ statusCode: 409, statusMessage: message, message, data: { reason: "on_its_way", chargeId: clearing } });
  }
  const input: QuoteInput = {
    charges: ctx.charges,
    chargeIds: req.chargeIds,
    amountCents: req.amountCents ?? null,
    heldCreditCents: ctx.heldCreditCents,
    method: req.method,
    cardFunding: req.cardFunding,
    communityState: ctx.state,
    fee: ctx.fee,
    order: ctx.order,
    operatingFundId: ctx.operatingFundId,
    unpayableIds: ctx.onTheirWay,
  };
  try {
    return quote(input);
  } catch (e) {
    if (!(e instanceof QuoteError)) throw e;
    const statusCode = e.code === "foreign_charge" ? 404 : e.code === "quickbooks_charge" ? 409 : e.code === "pinned_missing" ? 422 : 400;
    const reason = e.code === "quickbooks_charge" ? "quickbooks_mirrored" : e.code;
    throw createError({ statusCode, statusMessage: e.message, message: e.message, data: { reason, chargeId: e.chargeId } });
  }
}

/**
 * Stripe idempotency key for one priced payment (§1.3): the same body inside
 * the same 10 minutes makes the same intent, not a second one. `extra` carries
 * the other create parameters the body can change (save the card, receipt
 * email, description): Stripe refuses a reused key with different parameters.
 */
export function payIdempotencyKey(input: {
  orgId: string;
  memberId: string;
  chargeIds: string[];
  amountCents: number;
  method: PayMethod;
  extra?: string;
  now?: number;
}): string {
  const ids = [...new Set(input.chargeIds.map(String))].sort().join(",");
  const hash = createHash("sha1").update(`${ids}|${input.amountCents}|${input.method}${input.extra ? `|${input.extra}` : ""}`).digest("hex");
  const bucket = Math.floor((input.now ?? Date.now()) / 600_000);
  return `pay:${input.orgId}:${input.memberId}:${hash}:${bucket}`;
}

/**
 * Intent metadata the webhook books from (§1.3). Stripe metadata values are
 * strings of at most 500 characters: the charge ids spread over
 * `charge_ids`, `charge_ids_2`… (charge-detail.ts `chargeIdsMetadata`).
 */
export function quoteMetadata(q: Quote, fee: FeeSettings, chargeIds: string[]): Record<string, string> {
  return {
    ...chargeIdsMetadata(chargeIds),
    subtotal_cents: String(q.subtotalCents),
    convenience_fee_cents: String(q.feeCents),
    absorbed_fee_cents: String(q.absorbedFeeCents),
    fee_payer: fee.payer,
    fee_reason: q.feeReason,
    quote_version: QUOTE_VERSION,
  };
}
