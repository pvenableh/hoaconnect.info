/**
 * The reads and refusals behind a priced online payment
 * (docs/spec-payments-exact.md §1.2, §1.3), shared by
 * `POST /api/org/money/quote` and `POST /api/stripe/paymentintent`.
 *
 * One batched read (with the QuickBooks lead link inside it): the member's
 * open charges in this community, their credit-side allocation rows, the
 * operating fund and the org's order, state, fee and Connect fields.
 */
import { createHash } from "node:crypto";
import { unappliedCredit } from "#core/shared/funds/balances";
import { readBatchWithLead, refuseWhileQuickbooksLeads } from "#core/server/utils/quickbooks";
import { ownerOfManagedCharge } from "#core/server/utils/managed-billing";
import { cents } from "#core/shared/money/charge-corrections";
import { feeSettingsOf, type FeeSettings } from "#core/shared/billing/fee-settings";
import { QUOTE_VERSION, QuoteError, quote, type PayMethod, type QuoteCharge, type QuoteInput, type Quote, type CardFunding } from "#core/shared/billing/quote";
import { asApplyOrder, type ApplyOrder } from "#core/shared/funds/allocate";
import { chargesOnTheirWay, PENDING_TX_FIELDS } from "#core/shared/billing/pending-payments";
import { chargeIdsMetadata } from "#core/shared/billing/charge-detail";

const OPEN_STATUSES = ["active", "overdue", "partially_paid"];

/** Org fields the quote reads; a null fee field means the platform default (fee-settings.ts). */
const ORG_FIELDS = ["id", "allocation_order", "state", "stripe_connect_account_id", "connect_charges_enabled", "payment_instructions"];
export const FEE_FIELDS = ["convenience_fee_payer", "convenience_fee_bank_cents", "convenience_fee_card_bps"];

export interface PayContext {
  charges: QuoteCharge[];
  heldCreditCents: number;
  order: ApplyOrder;
  fee: FeeSettings;
  state: string | null;
  operatingFundId: string | null;
  connectAccountId: string | null;
  connectChargesEnabled: boolean;
  /** The no-fee way to pay (a cheque), as the community wrote it. */
  paymentInstructions?: string | null;
  /** Charges with a bank payment on its way: never paid a second time (spec §3). */
  onTheirWay?: Set<string>;
}

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

/** Read everything a quote needs for one member, refusing while QuickBooks leads (409 `quickbooks_leads`). */
export async function readPayContext(orgId: string, memberId: string): Promise<PayContext> {
  const { read, lead } = await readBatchWithLead(
    readItemsBatch,
    {
      charges: {
        collection: "payment_requests",
        filter: { _and: [{ organization: { _eq: orgId } }, { member: { _eq: memberId } }, { status: { _in: OPEN_STATUSES } }] },
        fields: ["id", "title", "status", "source", "amount", "amount_paid", "due_date", "request_type", "date_created", "fund"],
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
        fields: [...ORG_FIELDS, ...FEE_FIELDS],
        limit: 1,
      },
    },
    orgId,
  );
  if (lead) refuseWhileQuickbooksLeads();

  const org = ((read.org ?? [])[0] ?? {}) as Record<string, unknown>;
  const charges: QuoteCharge[] = ((read.charges ?? []) as any[]).map((c) => ({
    id: String(c.id),
    fundId: idOf(c.fund),
    remainingCents: Math.max(0, cents(c.amount) - cents(c.amount_paid)),
    dueDate: c.due_date ?? null,
    requestType: c.request_type ?? null,
    createdAt: c.date_created ?? null,
    title: String(c.title ?? ""),
    source: c.source ?? null,
  }));
  return {
    charges,
    heldCreditCents: unappliedCredit((read.allocations ?? []) as any[]).get(memberId) ?? 0,
    order: asApplyOrder(org.allocation_order),
    fee: feeSettingsOf(org),
    state: (org.state as string | null | undefined) ?? null,
    operatingFundId: idOf(((read.operating ?? [])[0] as { id?: string } | undefined)?.id),
    connectAccountId: (org.stripe_connect_account_id as string | null | undefined) ?? null,
    connectChargesEnabled: org.connect_charges_enabled === true,
    paymentInstructions: typeof org.payment_instructions === "string" && org.payment_instructions.trim() ? org.payment_instructions.trim() : null,
    onTheirWay: chargesOnTheirWay((read.pending ?? []) as any[]),
  };
}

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
