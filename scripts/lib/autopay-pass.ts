/**
 * The billing worker's autopay pass (docs/spec-payments-exact.md §4): send
 * today's notices, then charge today's runs. The plan itself is pure
 * (core/shared/billing/autopay.ts); this is the part that talks to SendGrid
 * and Stripe, with those passed in so it can be tested without either.
 *
 * - A notice is stamped on its charges only when the owner's copy went out
 *   (Reg E: a notice counts when it is given), so an unsent notice is retried
 *   on the next pass.
 * - A run is priced through the quote with the saved method's type, then one
 *   off-session PaymentIntent on the community's connected account, keyed by
 *   the run's day (or the failed run's day for a retry).
 */
import type Stripe from "stripe";
import { planAutopay, type AutopayHistory, type AutopayNotice, type AutopayRun, type PriceAutopay } from "../../core/shared/billing/autopay";
import { chargeIdsMetadata } from "../../core/shared/billing/charge-detail";
import type { ChargeLike, MethodLike } from "../../core/shared/billing/engine";
import { feeSettingsOf } from "../../core/shared/billing/fee-settings";
import { noticeDay } from "../../core/shared/billing/posted-notices";
import { oneUnit } from "../../core/shared/money/unit-money";
import { QUOTE_VERSION, directChargeApplicationFeeCents, type Quote } from "../../core/shared/billing/quote";

export interface AutopayMethod extends MethodLike {
  stripe_customer_id?: string | null;
  stripe_payment_method_id?: string | null;
  last4?: string | null;
  brand?: string | null;
}

export interface AutopayOrg {
  id: string;
  name: string | null;
  slug: string;
  is_demo?: boolean | null;
  stripe_connect_account_id?: string | null;
  connect_charges_enabled?: boolean | null;
  convenience_fee_payer?: string | null;
  convenience_fee_bank_cents?: number | null;
  convenience_fee_card_bps?: number | null;
}

export interface AutopayMember {
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null;
}

export interface AutopayCounts {
  autopayAttempted: number;
  autopaySucceeded: number;
  autopayAmount: number;
}

type IntentParams = Stripe.PaymentIntentCreateParams;
type IntentOpts = { stripeAccount: string; idempotencyKey: string };

export interface AutopayPassDeps {
  /** The quote for a run or a notice's run; null when it cannot be priced. */
  price(m: AutopayMethod, run: { member: string; charges: string[] }): Promise<Quote | null>;
  /** The same price with nothing to await, so the plan compares totals (fee included). */
  totals?: PriceAutopay;
  /** Email one notice. True when the owner's copy went out. */
  send(n: AutopayNotice, member: AutopayMember | undefined, m: AutopayMethod, q: Quote | null): Promise<boolean>;
  /** Record a sent notice on its charges. */
  stamp(n: AutopayNotice): Promise<void>;
  /** A 10-day or 3-day notice could not be emailed, so its run waits (§6.5). */
  blocked?(n: AutopayNotice): Promise<void>;
  /** The community's Stripe client for its mode; null when that mode's key is not set. */
  stripe(): { createIntent(params: IntentParams, opts: IntentOpts): Promise<{ id: string; status: string }> } | null;
  log(line: string): void;
  warn(line: string): void;
}

export interface AutopayPassInput {
  asOf: string;
  org: AutopayOrg;
  methods: AutopayMethod[];
  history: AutopayHistory;
  charges: ChargeLike[];
  members: Map<string, AutopayMember>;
  onTheirWay: Set<string>;
  /** Payment plans whose installments autopay carries (spec-payment-plans §6). */
  plansOnAutopay?: string[];
  /** --autopay: without it nothing is sent or charged. */
  enabled: boolean;
  dryRun: boolean;
  /** --autopay-member: only this member. */
  onlyMember: string | null;
  mode: "test" | "live";
}

const money = (n: number) => `$${n.toFixed(2)}`;
const addDays = (iso: string, n: number): string => {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + n)).toISOString().slice(0, 10);
};

/** The saved method as the owner knows it. */
export const methodLabel = (m: AutopayMethod): string =>
  `${m.type === "us_bank_account" ? `${m.brand || "bank account"} account` : m.brand || "card"} ending ${m.last4 ?? "????"}`;

/** What a notice's words need beyond the plan: today, the limit, and the last amount charged. */
export interface NoticeContext {
  today?: string;
  ceiling?: number | null;
  lastCents?: number | null;
}

/** "The amount went up $20.00 since the last autopay charge." (the 10-day notice says what changed). */
function changedWords(nowCents: number, lastCents: number | null | undefined): string {
  if (lastCents == null) return "This is your first autopay charge.";
  const diff = nowCents - lastCents;
  return diff === 0 ? "" : `The amount went ${diff > 0 ? "up" : "down"} ${money(Math.abs(diff) / 100)} since the last autopay charge.`;
}

/** Subject, first paragraph and button of a notice. `who` is the owner's name (the treasurer's copy). */
export function noticeCopy(
  n: AutopayNotice,
  who: string,
  label: string,
  q: Quote | null,
  orgName: string,
  retryAfterDays = 3,
  ctx: NoticeContext = {},
): { subject: string; lead: string; button: string } {
  const cents = q ? q.totalCents : n.amountCents;
  const amount = money(cents / 100);
  const fee = q && q.feeCents > 0 ? ` (${money(q.subtotalCents / 100)} plus a ${money(q.feeCents / 100)} payment fee)` : "";
  const today = ctx.today ?? n.runOn;
  const day = (d: string) => noticeDay(d, today);
  switch (n.kind) {
    case "ten_day":
      return {
        subject: `Autopay will charge ${amount} on ${day(n.runOn)}`,
        lead: [
          `On ${day(n.runOn)}, ${orgName} will charge ${amount}${fee} to your ${label} for autopay.`,
          changedWords(cents, ctx.lastCents),
          "This is a notice of the amount and date. You can turn autopay off before then from your Payments page.",
        ].filter(Boolean).join(" "),
        button: "See Autopay",
      };
    case "three_day":
      return {
        subject: `Autopay charges ${amount} ${addDays(today, 3) === n.runOn ? "in 3 days" : `on ${day(n.runOn)}`}`,
        lead: `A reminder: on ${day(n.runOn)}, ${orgName} will charge ${amount}${fee} to your ${label} for autopay.`,
        button: "See Autopay",
      };
    case "failed_retry":
      return {
        subject: `Autopay could not charge ${money(n.amountCents / 100)}`,
        lead: `${who}'s autopay charge of ${money(n.amountCents / 100)} to your ${label} didn't go through. We'll try once more on ${day(addDays(n.runOn, retryAfterDays))}. To pay another way before then, open your Payments page.`,
        button: "Pay Now",
      };
    case "over_ceiling": {
      const limit = ctx.ceiling && ctx.ceiling > 0 ? `${money(ctx.ceiling)} limit` : "limit";
      return {
        subject: `Autopay did not charge ${money(n.amountCents / 100)}: over your ${limit}`,
        lead: `${who} has ${money(n.amountCents / 100)} due, which would take this month's autopay over the limit. Nothing was charged. The charges stay open until they are paid.`,
        button: "Pay Now",
      };
    }
    case "failed_stop":
      return {
        subject: `Autopay could not charge ${money(n.amountCents / 100)}`,
        lead: `${who}'s autopay charge of ${money(n.amountCents / 100)} failed, and so did the retry. Autopay will not try these charges again; they stay open until they are paid.`,
        button: "Pay Now",
      };
  }
}

/** The PaymentIntent create call for one run, and its idempotency key. */
export function autopayIntent(org: AutopayOrg, m: AutopayMethod, run: AutopayRun, q: Quote, member: AutopayMember | undefined, unitId?: string | null): { params: IntentParams; opts: IntentOpts } {
  return {
    params: {
      amount: q.totalCents,
      currency: "usd",
      customer: m.stripe_customer_id!,
      payment_method: m.stripe_payment_method_id!,
      off_session: true,
      confirm: true,
      // Direct charge: Stripe bills the connected account, so the platform
      // keeps only what is left of the owner's fee after Stripe's cost (spec §1.4).
      application_fee_amount: directChargeApplicationFeeCents(q) || undefined,
      description: `Autopay ${run.runOn} — ${org.name ?? org.slug}`,
      receipt_email: member?.email || undefined,
      metadata: {
        app: "hoaconnect", // Hue's shared Stripe account — see core/shared/billing/stripe-app.ts
        organization_id: org.id,
        member_id: run.member,
        // Split across keys: one value holds about 13 ids (charge-detail.ts).
        ...chargeIdsMetadata(run.charges),
        // The one home these charges are billed on; absent when they span several.
        ...(unitId ? { unit_id: unitId } : {}),
        payment_method_row: m.id,
        autopay: "true",
        autopay_date: run.runOn,
        ...(run.retryOf ? { autopay_retry_of: run.retryOf } : {}),
        autopay_subtotal_cents: String(q.subtotalCents),
        ...(m.autopay_authorized_at ? { autopay_authorized_at: String(m.autopay_authorized_at) } : {}),
        connect_account_id: org.stripe_connect_account_id!,
        subtotal_cents: String(q.subtotalCents),
        convenience_fee_cents: String(q.feeCents),
        absorbed_fee_cents: String(q.absorbedFeeCents),
        fee_payer: feeSettingsOf(org).payer,
        fee_reason: q.feeReason,
        quote_version: QUOTE_VERSION,
      },
    },
    opts: {
      stripeAccount: org.stripe_connect_account_id!,
      idempotencyKey: run.retryOf ? `autopay:${org.id}:${run.member}:${run.retryOf}:retry` : `autopay:${org.id}:${run.member}:${run.runOn}`,
    },
  };
}

/** One community's autopay for the day: notices first, then the runs the plan allows today. */
export async function runAutopayPass(input: AutopayPassInput, deps: AutopayPassDeps, counts: AutopayCounts): Promise<void> {
  const { org, methods, history, charges, members } = input;
  const plan = planAutopay(input.asOf, methods, charges, history, { onTheirWay: input.onTheirWay, price: deps.totals, plansOnAutopay: input.plansOnAutopay });
  const only = (who: string) => !input.onlyMember || who === input.onlyMember;
  const runs = plan.runs.filter((r) => only(r.member));
  const notices = plan.notices.filter((n) => only(n.member));
  const methodById = new Map(methods.map((m) => [m.id, m]));
  const off = !input.enabled || input.dryRun;

  // Notices first: a changed amount moves its run, so what runs below is only what the plan allows today.
  for (const n of notices) {
    const m = methodById.get(n.method)!;
    const q = n.kind === "ten_day" || n.kind === "three_day" ? await deps.price(m, n) : null;
    if (off) {
      deps.log(`   autopay: would send ${n.kind} notice · member ${n.member} · ${money(n.amountCents / 100)} for ${n.runOn}${input.enabled ? "" : " (pass --autopay to run)"}`);
      continue;
    }
    if (await deps.send(n, members.get(n.member), m, q)) await deps.stamp(n);
    else if (n.kind === "ten_day" || n.kind === "three_day") await deps.blocked?.(n);
  }
  if (!runs.length) {
    deps.log(`   autopay: nothing to charge today (${methods.length} method(s), ${notices.length} notice(s))`);
    return;
  }

  for (const run of runs) {
    const m = methodById.get(run.method)!;
    const who = members.get(run.member);
    const label = who ? `${who.first_name ?? ""} ${who.last_name ?? ""}`.trim() || run.member : run.member;
    const line = `${label} · ${run.charges.length} charge(s) · ${money(run.total)} via ${m.id}${run.retryOf ? ` (retry of ${run.retryOf})` : ""}`;

    if (off) {
      deps.log(`   autopay: would charge ${line}${input.enabled ? "" : " (pass --autopay to run)"}`);
      continue;
    }
    if (org.is_demo) {
      deps.log(`   autopay: [demo] skipped ${line}`);
      continue;
    }
    if (!org.stripe_connect_account_id || !org.connect_charges_enabled) {
      deps.warn(`   autopay: org has no active connected account; skipped ${line}`);
      continue;
    }
    if (!m.stripe_customer_id || !m.stripe_payment_method_id) {
      deps.warn(`   autopay: method ${m.id} has no Stripe customer/payment method; skipped ${line}`);
      continue;
    }
    const stripe = deps.stripe();
    if (!stripe) {
      deps.warn(`   autopay: no ${input.mode}-mode Stripe key set; skipped ${line}`);
      continue;
    }
    const q = await deps.price(m, run);
    if (!q) {
      deps.warn(`   autopay: could not price ${line}; skipped`);
      continue;
    }
    counts.autopayAttempted++;
    let failed = false;
    try {
      const unitId = oneUnit(run.charges.map((cid) => charges.find((c) => c.id === cid)?.unit));
      const { params, opts } = autopayIntent(org, m, run, q, who, unitId);
      const pi = await stripe.createIntent(params, opts);
      if (pi.status === "succeeded" || pi.status === "processing") {
        counts.autopaySucceeded++;
        counts.autopayAmount += run.total;
        deps.log(`   autopay: ${pi.status} ${pi.id} · ${line}`);
      } else {
        failed = true;
        deps.warn(`   autopay: ${pi.status} ${pi.id} · ${line}`);
      }
    } catch (e) {
      failed = true;
      const err = e as { code?: string; type?: string; message?: string };
      deps.warn(`   autopay: FAILED ${line}: ${err.code ?? err.type ?? ""} ${err.message ?? ""}`);
    }
    // The first failure: the owner hears now, with the retry's date (§10 item 5).
    // Stamped, so the next pass (which reads the failure from Stripe) sends it
    // only if this one could not. A failed retry is the plan's failed_stop.
    if (failed && !run.retryOf) {
      const n: AutopayNotice = { kind: "failed_retry", member: run.member, method: m.id, runOn: run.runOn, amountCents: run.totalCents, charges: run.charges, to: "owner" };
      if (await deps.send(n, who, m, q)) await deps.stamp(n);
    }
  }
}
