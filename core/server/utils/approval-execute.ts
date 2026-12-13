/**
 * Carrying out an approved money approval (package 4.4a,
 * docs/spec-payments-desk.md §6.3, §6.4; D-28, D-29, D-30). The decide route
 * (through `settleApproval`), the retry route and the daily settle all come
 * here, so each kind is carried out one way:
 *
 *   credit   one `credit_memo` transaction `credit_<approval id>` (unique: a
 *            second run books nothing) held as one `credit` allocation in
 *            Operating, then, when asked, applied to what the household owes
 *            now (`applyCreditNow`); else the worker applies it next run
 *   refund   a Stripe refund on the account that took the payment, test or
 *            live by the community (`getStripeFor`), idempotency key
 *            `refund:<approval id>`; the webhook books it by the lines in its
 *            metadata. A failure is kept on the approval (`execution.error`),
 *            which stays approved, and the requester and treasurer are told
 *   opening  4.11's `opening-post.ts`, unchanged
 *
 * `executed_at` says it was carried out; `execution` keeps what happened.
 */
import { createItem, createItems, readItems, updateItem } from "@directus/sdk";
import type Stripe from "stripe";
import type { LedgerActor } from "#core/shared/ledger/entry";
import type { Seat } from "#core/shared/money/approval-rule";
import { formatMoney } from "#core/shared/ledger/entries";
import { asApplyOrder } from "#core/shared/funds/allocate";
import { operatingFundOf } from "#core/shared/funds/balances";
import { localIsoDate, orgTimeZone } from "#core/shared/org-timezone";
import { planLineRefund, refundMetadata, type RefundLineAsk } from "#core/shared/billing/refund-lines";
import { TEST_MODE_NOTICE } from "#core/shared/billing/stripe-mode";
import { allocationRows, applyCreditNow } from "./allocations";
import { closeWaiversOfPaidCharge, normaliseApproval, supersede, type ApprovalRow, type ApprovalView, type DecisionRow, type SettleResult } from "./money-approvals";
import { paymentStaffUserIds } from "./payment-notify";
import { paidAheadBatchOf, postPaidAheadBatch } from "./paid-ahead";
import { postOpeningAdjustment, settleOpening } from "./opening-post";

const rows = async (collection: string, query: Record<string, unknown>): Promise<any[]> =>
  ((await getTypedDirectus().request((readItems as any)(collection, query))) ?? []) as any[];
const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;
const cents = (v: unknown) => Math.round((Number(v) || 0) * 100);
const nameOf = (m: any) => [m?.first_name, m?.last_name].filter(Boolean).join(" ").trim() || m?.email || "a household";

// ── The ask, as stored ──────────────────────────────────────────────────────

/** A credit's ask, in `money_approvals.lines`. */
export interface CreditAsk {
  applyNow: boolean;
  clientKey?: string | null;
}

/** A refund's ask, in `money_approvals.lines`. */
export interface RefundAsk {
  lines: RefundLineAsk[];
  feeCents: number;
  clientKey?: string | null;
}

export function creditAskOf(raw: unknown): CreditAsk {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return { applyNow: o.applyNow !== false, clientKey: typeof o.clientKey === "string" ? o.clientKey : null };
}

export function refundAskOf(raw: unknown): RefundAsk | null {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!o || !Array.isArray(o.lines)) return null;
  const lines = (o.lines as any[])
    .map((l) => ({ chargeId: l?.chargeId ? String(l.chargeId) : null, cents: Number(l?.cents) }))
    .filter((l) => Number.isInteger(l.cents) && l.cents > 0);
  const feeCents = Number(o.feeCents ?? 0);
  return { lines, feeCents: Number.isInteger(feeCents) && feeCents > 0 ? feeCents : 0, clientKey: typeof o.clientKey === "string" ? o.clientKey : null };
}

/** The credit's transaction id: one per approval, so a second run books nothing. */
export const creditIntentId = (approvalId: string) => `credit_${approvalId}`;
/** The refund's Stripe idempotency key: a retry is the same refund. */
/**
 * One key per attempt: a retry after Stripe refused (no application fee, say)
 * must not replay the refusal. A retry after a lost answer is safe because
 * executeRefund first adopts any refund Stripe already made for the approval.
 */
export const refundIdempotencyKey = (approvalId: string, attempt = 1) => `refund:${approvalId}:${attempt}`;

export const REFUND_TX_FIELDS = [
  "id", "organization", "member", "status", "method", "amount", "net_amount", "convenience_fee", "fee_refunded", "disputed",
  "stripe_payment_intent_id", "stripe_charge_id", "stripe_payment_method", "last4", "metadata", "date_created", "received_on", "livemode",
] as const;

// ── Phrases ─────────────────────────────────────────────────────────────────

/** "Credit $50.00 to Olive Owner" / "Refund $339.50 of Olive Owner's $350.00 card payment". */
export function creditPhrase(amountCents: number, household: string): string {
  return `Credit ${formatMoney(amountCents / 100)} to ${household}`;
}

export function refundPhrase(totalCents: number, household: string, tx: { amount?: unknown; stripe_payment_method?: string | null; last4?: string | null }): string {
  const how = tx.stripe_payment_method === "us_bank_account" ? "bank" : tx.stripe_payment_method === "card" ? "card" : "online";
  return `Refund ${formatMoney(totalCents / 100)} of ${household}'s ${formatMoney(Number(tx.amount) || 0)} ${how} payment${tx.last4 ? ` (••${tx.last4})` : ""}`;
}

/** A credit's or refund's phrase and amount for the approvers' notice, the Ledger and the queue. */
export async function askedSubjectOf(
  orgId: string,
  approval: Pick<ApprovalRow, "kind" | "amount" | "member" | "transaction" | "lines">,
): Promise<{ phrase: string; amount: number; memberId: string | null; transactionId: string | null } | null> {
  if (approval.kind === "credit") {
    if (!approval.member) return null;
    const [m] = await rows("hoa_members", { filter: { id: { _eq: approval.member }, organization: { _eq: orgId } }, fields: ["id", "first_name", "last_name", "email"], limit: 1 });
    if (!m) return null;
    const c = cents(approval.amount);
    return { phrase: creditPhrase(c, nameOf(m)), amount: c / 100, memberId: approval.member, transactionId: null };
  }
  if (approval.kind === "refund") {
    if (!approval.transaction) return null;
    const [t] = await rows("payment_transactions", {
      filter: { id: { _eq: approval.transaction }, organization: { _eq: orgId } },
      fields: ["id", "amount", "stripe_payment_method", "last4", "member.id", "member.first_name", "member.last_name", "member.email"],
      limit: 1,
    });
    if (!t) return null;
    const c = cents(approval.amount);
    return { phrase: refundPhrase(c, nameOf(t.member), t), amount: c / 100, memberId: idOf(t.member), transactionId: String(t.id) };
  }
  return null;
}

// ── Settling ────────────────────────────────────────────────────────────────

interface SettleInput {
  orgId: string;
  approval: ApprovalRow;
  view: ApprovalView;
  decisions: readonly DecisionRow[];
  seats: readonly Seat[];
  actor: LedgerActor;
  now: string;
  origin?: string | null;
}

/**
 * A credit, refund or opening approval the rule decided. Opening: 4.11's
 * `settleOpening`. Credit and refund: the state is stored, an approval
 * carried out (`executeApproval`), and whoever asked is told the outcome.
 */
export async function settleExecutable(input: SettleInput): Promise<SettleResult> {
  const { orgId, approval, view, now } = input;
  if (approval.kind === "opening") return settleOpening(input);
  const subject = await askedSubjectOf(orgId, approval).catch(() => null);
  if (!subject) {
    await supersede(approval, now);
    return { state: "superseded", ledger: null };
  }
  await getTypedDirectus().request(
    updateItem("money_approvals" as any, approval.id, { state: view.state, mode: view.mode, needed: view.needed, decided_at: now } as any),
  );
  const approved = view.state === "approved";
  let outcome: ExecuteResult | null = null;
  if (approved) {
    outcome = await executeApproval({ orgId, approval: { ...approval, state: "approved" }, actor: input.actor, now, origin: input.origin ?? null }).catch((e) => {
      console.error(`[approval-execute] ${approval.kind} ${approval.id} failed:`, e);
      return { done: false, error: String((e as Error)?.message ?? e) } as ExecuteResult;
    });
  }
  if (approval.requested_by) {
    const noun = approval.kind === "credit" ? "Credit" : "Refund";
    const said = !approved
      ? `The board rejected "${subject.phrase}". Nothing was booked.`
      : outcome?.done
        ? approval.kind === "credit"
          ? `The board approved "${subject.phrase}". It is on their account${outcome.appliedCents ? `, and ${formatMoney(outcome.appliedCents / 100)} of it paid what they owed` : ""}.`
          : `The board approved "${subject.phrase}". Stripe is sending it back.`
        : `The board approved "${subject.phrase}", but it did not go through: ${outcome?.error ?? "unknown error"}.`;
    await notifyUsers({
      organizationId: orgId,
      recipientUserIds: [approval.requested_by],
      category: "payment",
      subject: `${noun} ${approved ? "approved" : "rejected"}`,
      message: said,
      collection: "money_approvals",
      item: approval.id,
      path: "/approvals",
      origin: input.origin ?? null,
      excludeUserId: input.actor.userId,
    }).catch((e: unknown) => console.error("[approval-execute] outcome notice failed:", e));
  }
  return { state: view.state, ledger: null };
}

// ── Executing ───────────────────────────────────────────────────────────────

export interface ExecuteResult {
  done: boolean;
  /** Already carried out before this call. */
  already?: boolean;
  error?: string;
  transactionId?: string | null;
  appliedCents?: number;
  stripeRefundId?: string | null;
}

/**
 * Carry out one approved credit, refund or opening approval. Safe to call
 * again: a credit finds its transaction and allocation, a refund reuses its
 * idempotency key, an opening re-posts as 4.11 does.
 */
export async function executeApproval(input: {
  orgId: string;
  approval: ApprovalRow;
  actor: LedgerActor;
  now?: string;
  origin?: string | null;
}): Promise<ExecuteResult> {
  const { approval } = input;
  const now = input.now ?? new Date().toISOString();
  if (approval.state !== "approved") return { done: false, error: "This approval is not approved." };
  if (approval.kind === "credit") return executeCredit({ ...input, now });
  if (approval.kind === "refund") return executeRefund({ ...input, now });
  if (approval.kind === "opening") {
    if (paidAheadBatchOf(approval.lines)) {
      const r = await postPaidAheadBatch(input.orgId, approval.id, input.actor, now);
      return { done: true, already: r.posted === 0 };
    }
    if (!approval.opening_adjustment) return { done: false, error: "No adjustment." };
    const r = await postOpeningAdjustment(input.orgId, approval.opening_adjustment, input.actor, now);
    return { done: r.posted, transactionId: r.transactionId ?? null };
  }
  return { done: false, error: `A ${approval.kind} approval has nothing to carry out.` };
}

async function stampExecution(approvalId: string, patch: { executed_at?: string | null; execution: Record<string, unknown> }) {
  await getTypedDirectus().request(updateItem("money_approvals" as any, approvalId, patch as any));
}

async function executeCredit(input: { orgId: string; approval: ApprovalRow; actor: LedgerActor; now: string; origin?: string | null }): Promise<ExecuteResult> {
  const { orgId, approval, now } = input;
  const d = getTypedDirectus();
  const intent = creditIntentId(approval.id);
  const read = await readItemsBatch({
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "timezone", "allocation_order", "payments_test_mode"], limit: 1 },
    member: { collection: "hoa_members", filter: { id: { _eq: approval.member ?? "" }, organization: { _eq: orgId } }, fields: ["id", "first_name", "last_name", "email", "user"], limit: 1 },
    funds: { collection: "finance_funds", filter: { organization: { _eq: orgId } }, fields: ["id", "kind", "status", "date_created"], limit: -1 },
    tx: { collection: "payment_transactions", filter: { organization: { _eq: orgId }, stripe_payment_intent_id: { _eq: intent } }, fields: ["id"], limit: 1 },
  });
  const org = read.org?.[0] as { timezone?: string | null; allocation_order?: string | null } | undefined;
  const member = read.member?.[0];
  const operating = operatingFundOf((read.funds ?? []) as any[]);
  const amountCents = cents(approval.amount);
  if (!org || !member || !operating || amountCents <= 0) {
    const error = !member ? "That household is no longer this community's." : !operating ? "This community has no Operating fund." : "The amount is not more than zero.";
    await stampExecution(approval.id, { execution: { ...(approval.execution ?? {}), error, attempts: Number(approval.execution?.attempts ?? 0) + 1 } });
    return { done: false, error };
  }
  const day = localIsoDate(orgTimeZone(org), new Date(now));
  const ask = creditAskOf(approval.lines);

  let transactionId: string | null = read.tx?.[0]?.id ? String(read.tx[0].id) : null;
  const already = !!transactionId && !!approval.executed_at;
  if (!transactionId) {
    try {
      const made = (await d.request(
        createItem("payment_transactions" as any, {
          organization: orgId,
          member: String(member.id),
          amount: amountCents / 100,
          currency: "usd",
          method: "credit_memo",
          status: "succeeded",
          stripe_payment_intent_id: intent,
          received_on: day,
          recorded_by: approval.requested_by,
          description: "Credit",
          notes: approval.reason ?? null,
        } as any),
      )) as any;
      transactionId = made?.id ? String(made.id) : null;
    } catch (e) {
      // A run racing this one made it (the intent id is unique): use its row.
      const [t] = await rows("payment_transactions", { filter: { organization: { _eq: orgId }, stripe_payment_intent_id: { _eq: intent } }, fields: ["id"], limit: 1 });
      if (!t) throw e;
      transactionId = String(t.id);
    }
  }
  if (!transactionId) throw new Error("The credit's transaction was not written.");

  const have = await rows("payment_allocations", { filter: { organization: { _eq: orgId }, transaction: { _eq: transactionId } }, fields: ["id"], limit: 1 });
  if (!have.length) {
    await d
      .request(
        createItems(
          "payment_allocations" as any,
          allocationRows([{ kind: "credit", chargeId: null, fundId: operating, amountCents }], { orgId, transactionId, memberId: String(member.id), date: day }) as any,
        ),
      )
      .catch(async (e: unknown) => {
        const again = await rows("payment_allocations", { filter: { organization: { _eq: orgId }, transaction: { _eq: transactionId } }, fields: ["id"], limit: 1 });
        if (!again.length) throw e;
      });
  }

  let appliedCents = 0;
  if (ask.applyNow) {
    const r = await applyCreditNow(d as never, { orgId, transactionId, memberId: String(member.id), date: day, operatingFundId: operating, order: asApplyOrder(org.allocation_order) });
    appliedCents = r.appliedCents;
    for (const id of r.paidChargeIds) await closeWaiversOfPaidCharge(orgId, id, input.origin ?? null);
  }
  await stampExecution(approval.id, {
    executed_at: approval.executed_at ?? now,
    execution: { transactionId, appliedCents, attempts: Number(approval.execution?.attempts ?? 0) + 1 },
  });

  if (!already) {
    const userId = idOf(member.user);
    if (userId) {
      const amount = formatMoney(amountCents / 100);
      const lead = `A ${amount} credit was added to your account.`;
      const applied = appliedCents ? ` ${formatMoney(appliedCents / 100)} of it paid what you owed.` : " It will go toward your next bill.";
      const test = (read.org?.[0] as any)?.payments_test_mode ? `${TEST_MODE_NOTICE} ` : "";
      await notifyUsers({
        organizationId: orgId,
        recipientUserIds: [userId],
        category: "payment",
        notice: "credit_issued",
        subject: `A ${amount} credit was added to your account`,
        message: `${test}${lead}${applied}${approval.reason ? ` Reason: ${approval.reason}` : ""}`,
        path: "/payments",
        origin: input.origin ?? null,
      }).catch((e: unknown) => console.error("[approval-execute] credit notice failed:", e));
    }
  }
  return { done: true, already, transactionId, appliedCents };
}

/** Whether the payment was a direct charge on the community's account (D-1), or a legacy destination charge on the platform. */
/**
 * Where the payment lives and whether it carried an application fee: a
 * direct charge (D-1) on the connected account, a legacy destination charge
 * on the platform (refunded with reverse_transfer). Stripe refuses
 * refund_application_fee on a charge with none (an absorbed fee), so it is
 * asked only when there is one.
 */
async function chargeAccountOf(stripe: Stripe, tx: any, connectAccountId: string | null): Promise<{ direct: boolean; stripeAccount: string | null; pi: Stripe.PaymentIntent }> {
  const id = String(tx.stripe_payment_intent_id);
  if (connectAccountId) {
    try {
      const pi = await stripe.paymentIntents.retrieve(id, {}, { stripeAccount: connectAccountId });
      return { direct: true, stripeAccount: connectAccountId, pi };
    } catch (e) {
      if ((e as { code?: string })?.code !== "resource_missing") throw e;
    }
  }
  return { direct: false, stripeAccount: null, pi: await stripe.paymentIntents.retrieve(id) };
}

/** A refund Stripe already made for this approval (an earlier attempt whose answer was lost). */
async function madeRefundOf(stripe: Stripe, paymentIntentId: string, approvalId: string, opts: Stripe.RequestOptions): Promise<Stripe.Refund | null> {
  const list = await stripe.refunds.list({ payment_intent: paymentIntentId, limit: 100 }, opts);
  return list.data.find((r) => r.metadata?.approval_id === approvalId && r.status !== "failed" && r.status !== "canceled") ?? null;
}

async function executeRefund(input: { orgId: string; approval: ApprovalRow; actor: LedgerActor; now: string; origin?: string | null }): Promise<ExecuteResult> {
  const { orgId, approval, now } = input;
  const attempts = Number(approval.execution?.attempts ?? 0) + 1;
  const prior = typeof approval.execution?.stripeRefundId === "string" ? (approval.execution.stripeRefundId as string) : null;
  if (prior) {
    if (!approval.executed_at) await stampExecution(approval.id, { executed_at: now, execution: { ...approval.execution } });
    return { done: true, already: true, stripeRefundId: prior };
  }
  const ask = refundAskOf(approval.lines);
  const read = await readItemsBatch({
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "stripe_connect_account_id", "payments_test_mode"], limit: 1 },
    tx: { collection: "payment_transactions", filter: { id: { _eq: approval.transaction ?? "" }, organization: { _eq: orgId } }, fields: [...REFUND_TX_FIELDS, "member.user", "member.first_name", "member.last_name"], limit: 1 },
    allocs: { collection: "payment_allocations", filter: { organization: { _eq: orgId }, transaction: { _eq: approval.transaction ?? "" } }, fields: ["kind", "amount", "payment_request", "fund"], limit: -1 },
  });
  const org = read.org?.[0] as { stripe_connect_account_id?: string | null; payments_test_mode?: boolean | null } | undefined;
  const tx = read.tx?.[0];
  const fail = async (error: string): Promise<ExecuteResult> => {
    await stampExecution(approval.id, { execution: { ...(approval.execution ?? {}), error, attempts } });
    await tellRefundFailed(orgId, approval, error, input.origin ?? null);
    return { done: false, error };
  };
  if (!org || !tx || !ask) return fail(!tx ? "The payment is no longer this community's." : "The refund's lines are missing.");
  // Checked again now: a refund made since (in Stripe's dashboard, say) may have taken a line.
  const checked = planLineRefund({ tx: { ...tx, id: String(tx.id) }, rows: read.allocs ?? [], lines: ask.lines, feeCents: ask.feeCents, now: new Date(now) });
  if (checked.refusal) return fail(checked.refusal.message);
  if (checked.plan.totalCents !== cents(approval.amount)) return fail("The payment changed since the board approved this refund. Ask again.");

  let refund: Stripe.Refund;
  try {
    const { stripe } = await getStripeFor(orgId);
    const where = await chargeAccountOf(stripe, tx, org.stripe_connect_account_id ?? null);
    const on: Stripe.RequestOptions = where.stripeAccount ? { stripeAccount: where.stripeAccount } : {};
    refund =
      (attempts > 1 ? await madeRefundOf(stripe, where.pi.id, approval.id, on) : null) ??
      (await stripe.refunds.create(
        {
          payment_intent: where.pi.id,
          amount: checked.plan.totalCents,
          ...(Number(where.pi.application_fee_amount ?? 0) > 0 ? { refund_application_fee: true } : {}),
          ...(where.direct ? {} : { reverse_transfer: true }),
          metadata: refundMetadata({ approvalId: approval.id, orgId, lines: checked.plan.lines, feeCents: checked.plan.feeCents }),
        },
        { ...on, idempotencyKey: refundIdempotencyKey(approval.id, attempts) },
      ));
  } catch (e) {
    return fail(String((e as { message?: string })?.message ?? e));
  }
  await stampExecution(approval.id, {
    executed_at: now,
    execution: { stripeRefundId: refund.id, transactionId: String(tx.id), attempts, status: refund.status ?? null },
  });

  const userId = idOf(tx.member?.user);
  if (userId) {
    const amount = formatMoney(checked.plan.totalCents / 100);
    const brand = (tx.metadata && typeof tx.metadata === "object" ? (tx.metadata as Record<string, unknown>).method_brand : null) as string | null;
    const to = brand ? `${brand[0]!.toUpperCase()}${brand.slice(1)}${tx.last4 ? ` ••${tx.last4}` : ""}` : tx.last4 ? `••${tx.last4}` : "the card or bank you paid with";
    const test = org.payments_test_mode ? `${TEST_MODE_NOTICE} ` : "";
    await notifyUsers({
      organizationId: orgId,
      recipientUserIds: [userId],
      category: "payment",
      notice: "payment_refunded",
      subject: `We refunded ${amount}`,
      message: `${test}We refunded ${amount} to ${to}.${approval.reason ? ` Reason: ${approval.reason}` : ""}`,
      path: "/payments",
      origin: input.origin ?? null,
    }).catch((e: unknown) => console.error("[approval-execute] refund notice failed:", e));
  }
  return { done: true, stripeRefundId: refund.id, transactionId: String(tx.id) };
}

/** An approved refund that did not go through: whoever asked and the treasurer are told, with Retry Refund on the approval. */
async function tellRefundFailed(orgId: string, approval: ApprovalRow, error: string, origin: string | null): Promise<void> {
  try {
    const staff = await paymentStaffUserIds(getTypedDirectus() as never, orgId, "treasurer");
    const to = [...new Set([...(approval.requested_by ? [approval.requested_by] : []), ...staff])];
    await notifyUsers({
      organizationId: orgId,
      recipientUserIds: to,
      category: "payment",
      subject: "An approved refund did not go through",
      message: `Stripe did not send the refund of ${formatMoney(cents(approval.amount) / 100)}: ${error} An administrator can retry it from the approval.`,
      collection: "money_approvals",
      item: approval.id,
      path: "/approvals",
      origin,
    });
  } catch (e) {
    console.error("[approval-execute] refund-failed notice failed:", e);
  }
}

/**
 * The daily settle's sweep (4.4a): approved credits and refunds not yet
 * carried out and with no error kept (the run stopped after the decision).
 * A refund that failed at Stripe waits for an administrator's Retry Refund.
 */
export async function executeApprovedPending(actor: LedgerActor): Promise<{ executed: number }> {
  const pending = await rows("money_approvals", {
    filter: { kind: { _in: ["credit", "refund"] }, state: { _eq: "approved" }, executed_at: { _null: true } },
    fields: ["id", "organization", "kind", "state", "amount", "reason", "member", "transaction", "lines", "requested_by", "executed_at", "execution"],
    limit: -1,
  });
  let executed = 0;
  for (const raw of pending) {
    if (raw.execution && typeof raw.execution === "object" && raw.execution.error) continue;
    const orgId = String(idOf(raw.organization) ?? "");
    try {
      const r = await executeApproval({ orgId, approval: normaliseApproval(raw), actor });
      if (r.done && !r.already) executed++;
    } catch (e) {
      console.error(`[approval-execute] settle failed for ${raw.id}:`, e);
    }
  }
  return { executed };
}
