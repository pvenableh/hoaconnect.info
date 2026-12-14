/**
 * GET /api/org/money/autopay?orgId= — the caller's own autopay
 * (docs/spec-payments-owner.md §4.2): whether they may turn it on, what is on,
 * what it will charge next and what it charged last. Own member only: a
 * representative sees their own autopay, never the owner's.
 *
 * Guards: membership, then `requireModule('payments')`; one batched read. The
 * record of past runs is Stripe's (a PaymentIntent search on the community's
 * account), read only while autopay is on.
 */
import { autopayEligible, readAutopay, type AutopayReadMethod } from "#core/server/utils/autopay-read";
import {
  attemptsFromIntents,
  autopayQuote,
  nextAutopayRun,
  noticesFromCharges,
  RETRY_AFTER_DAYS,
  type AutopayAttempt,
} from "#core/shared/billing/autopay";
import { feeSettingsOf } from "#core/shared/billing/fee-settings";
import type { CardFunding } from "#core/shared/billing/quote";
import { savedMethodName } from "#core/shared/billing/saved-methods";
import { autopayFeeWords } from "#core/shared/billing/autopay-fee-words";
import { chargesOnTheirWay } from "#core/shared/billing/pending-payments";
import { asApplyOrder } from "#core/shared/funds/allocate";
import { heldByPlans, plansOnAutopayOf } from "#core/shared/billing/payment-plan-run";

const nameOf = (m: AutopayReadMethod) => savedMethodName({ type: m.type === "us_bank_account" ? "us_bank_account" : "card", brand: m.brand ?? null, last4: m.last4 ?? null });
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export default defineEventHandler(async (event) => {
  const orgId = String(getQuery(event).orgId || "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const { memberId } = (await requireMembership(event, orgId)) as { memberId?: string | null };
  await requireModule(event, orgId, "payments");
  if (!memberId) return { eligible: false, on: false };

  const r = await readAutopay(orgId, memberId);
  const eligible = autopayEligible(r);
  const current = r.methods.find((m) => m.is_autopay && m.autopay_authorized_at) ?? null;
  // Never in the demo or while QuickBooks leads, on or off.
  if (r.lead || r.org.is_demo || (!eligible && !current)) return { eligible: false, on: false };

  const account = r.org.stripe_connect_account_id ?? null;
  const stripe = account ? (await getStripeFor(orgId)).stripe : null;
  const funding = new Map<string, CardFunding>();
  const customer = r.methods.find((m) => m.stripe_customer_id)?.stripe_customer_id;
  if (stripe && customer && r.methods.some((m) => m.type !== "us_bank_account")) {
    try {
      const cards = await stripe.paymentMethods.list({ customer, type: "card", limit: 20 }, { stripeAccount: account! });
      for (const pm of cards.data) funding.set(pm.id, (pm.card?.funding as CardFunding | undefined) ?? "unknown");
    } catch {
      /* unknown funding prices like a credit card */
    }
  }
  const fee = feeSettingsOf(r.org);
  const state = r.org.state ?? null;
  const words = (type: "card" | "us_bank_account", f?: CardFunding) => autopayFeeWords(type, f, { fee, communityState: state });
  const methods = r.methods
    .map((m) => ({
      id: m.id,
      type: (m.type === "us_bank_account" ? "us_bank_account" : "card") as "card" | "us_bank_account",
      label: nameOf(m),
      brand: m.brand ?? null,
      last4: m.last4 ?? null,
      fee: words(m.type === "us_bank_account" ? "us_bank_account" : "card", funding.get(m.stripe_payment_method_id ?? "")),
      used: Date.parse(m.date_updated ?? m.date_created ?? "") || 0,
    }))
    .sort((a, b) => Number(b.type === "us_bank_account") - Number(a.type === "us_bank_account") || b.used - a.used);

  const base = {
    eligible,
    memberId,
    orgName: r.org.name ?? null,
    methods,
    newFees: { us_bank_account: words("us_bank_account"), card: words("card") },
  };
  if (!current) {
    return { ...base, on: false, method: null, scope: "dues" as const, ceilingCents: null, authorizedAt: null, authorizationText: null, next: null, held: null, lastRun: null };
  }

  let attempts: AutopayAttempt[] = [];
  if (stripe) {
    try {
      const found = await stripe.paymentIntents.search(
        { query: `metadata['autopay']:'true' AND metadata['organization_id']:'${orgId}' AND metadata['member_id']:'${memberId}'`, limit: 100 },
        { stripeAccount: account! },
      );
      attempts = attemptsFromIntents(found.data as any);
    } catch (e) {
      console.warn("[autopay] past runs not read:", (e as Error).message);
    }
  }

  const ceiling = current.autopay_ceiling == null ? null : Number(current.autopay_ceiling);
  const type = current.type === "us_bank_account" ? "us_bank_account" : "card";
  // The billing worker's day (scripts/billing-worker.ts).
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: process.env.BILLING_TZ || "America/New_York" }).format(new Date());
  const next = nextAutopayRun(
    [{ id: current.id, member: memberId, is_autopay: true, status: "active", type, autopay_scope: current.autopay_scope ?? "dues", autopay_ceiling: ceiling, autopay_authorized_at: current.autopay_authorized_at }],
    r.charges,
    { attempts, notices: noticesFromCharges(r.charges) },
    today,
    (m, charges) =>
      autopayQuote(charges, m.type, {
        cardFunding: funding.get(current.stripe_payment_method_id ?? ""),
        communityState: state,
        fee,
        order: asApplyOrder(r.org.allocation_order),
        operatingFundId: r.operatingFundId,
      }),
    r.billingSchedules,
    new Set([...chargesOnTheirWay(r.pending), ...heldByPlans(r.plans)]),
    plansOnAutopayOf(r.plans),
  );

  // A run dated after today never happened: a test-mode worker run with its clock moved ahead left one (8.3's walk).
  const last = attempts.filter((a) => a.date <= today).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : Number(!!a.retryOf) - Number(!!b.retryOf))).at(-1);
  const { held = null, ...nextRun } = next ?? {};
  return {
    ...base,
    on: true,
    method: { id: current.id, type, label: nameOf(current) },
    scope: current.autopay_scope ?? "dues",
    ceilingCents: ceiling && ceiling > 0 ? Math.round(ceiling * 100) : null,
    authorizedAt: current.autopay_authorized_at ?? null,
    authorizationText: current.autopay_authorization_text ?? null,
    next: next ? nextRun : null,
    held,
    lastRun: last
      ? {
          date: last.date,
          status: last.status,
          totalCents: last.amountCents,
          // A first failure is tried once more (§10 item 5); a failed retry is not.
          retryOn: last.status === "failed" && !last.retryOf ? addDays(last.date, RETRY_AFTER_DAYS) : null,
        }
      : null,
  };
});
