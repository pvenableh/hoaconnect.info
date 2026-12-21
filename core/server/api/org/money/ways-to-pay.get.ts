/**
 * GET /api/org/money/ways-to-pay?orgId= — the Ways to pay settings page
 * (docs/spec-payment-options.md §5, §6.1). Admins, managers with billing and
 * board seats. One batched read; nothing is written.
 */
import { methodProblems, liveMethods, paymentOptionsOf, setupOf } from "#core/shared/payments/options";
import { lateFeeRefusal, paymentRulesOf } from "#core/shared/payments/florida";
import { activeFundRows, payToRows, paymentContext } from "#core/server/utils/payment-settings";
import { feeExamplesOf } from "#core/shared/payments/fee-examples";
import { feeSettingsOf } from "#core/shared/billing/fee-settings";

export default defineEventHandler(async (event) => {
  const orgId = String(getQuery(event).orgId ?? "");
  const ctx = await paymentContext(event, orgId, "read", {
    more: {
      lateFee: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["late_fee_enabled", "late_fee_kind", "late_fee_amount", "late_fee_percent", "late_fee_repeat"], limit: 1 },
    },
  });
  const { org } = ctx;
  const options = paymentOptionsOf(org);
  const { setup, chosen } = setupOf(org);
  const payTo = payToRows(ctx.payTo);
  const funds = activeFundRows(ctx.funds);
  const onlineReady = !!org.stripe_connect_account_id && org.connect_charges_enabled === true;
  const input = { options, payTo: payTo.filter((a) => a.status !== "archived"), funds, onlineReady, quickbooksPayments: null };
  const rules = paymentRulesOf(org);
  const fee = feeSettingsOf(org);
  const late = ctx.read.lateFee?.[0] ?? {};
  return {
    setup,
    chosen,
    next: org.payment_setup_next ?? null,
    options,
    problems: methodProblems(input),
    live: liveMethods(input),
    payTo,
    funds: funds.map((f) => ({ id: f.id, name: f.name, kind: f.kind, payTo: f.pay_to })),
    ...(ctx.bankAccounts.length ? { bankAccounts: ctx.bankAccounts.map((b) => ({ id: b.id, name: b.name, mask: b.mask })) } : {}),
    onlineReady,
    feePayer: fee.payer,
    feeExamples: feeExamplesOf(fee, org.default_monthly_dues, org.state),
    instructions: org.payment_instructions ?? null,
    rules,
    lateFeeProblem: lateFeeRefusal(rules, {
      enabled: late.late_fee_enabled === true,
      kind: late.late_fee_kind ?? null,
      amount: late.late_fee_amount == null ? null : Number(late.late_fee_amount),
      percent: late.late_fee_percent == null ? null : Number(late.late_fee_percent),
      repeat: late.late_fee_repeat ?? null,
    }),
    access: ctx.access,
  };
});
