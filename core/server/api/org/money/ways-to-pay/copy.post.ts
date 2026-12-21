/**
 * POST /api/org/money/ways-to-pay/copy — { fromOrgId, toOrgId, apply? } — use
 * one community's setup for another (docs/spec-payment-options.md §7). An admin
 * of both. Without `apply` it answers before and after and writes nothing. Bank
 * accounts, Zelle details, the payment site and QuickBooks are never copied.
 */
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { feeSettingsOf } from "#core/shared/billing/fee-settings";
import { buildPaymentMethodsChangedEntry } from "#core/shared/ledger/entries";
import { copyLines, copySetup, type CopySource, type CopyTarget } from "#core/shared/payments/communities";
import { paymentRulesOf } from "#core/shared/payments/florida";
import { METHOD_NAMES, methodProblems, PAY_METHODS, paymentOptionsOf, setupOf } from "#core/shared/payments/options";
import { activeFundRows, auditSafely, paymentContext, payToRows, type PaymentContext } from "#core/server/utils/payment-settings";

const body = z.object({ fromOrgId: z.string().min(1), toOrgId: z.string().min(1), apply: z.boolean().optional() }).strict();

const sourceOf = (org: Record<string, any>): CopySource => {
  const options = paymentOptionsOf(org);
  return { setup: setupOf(org).setup, methods: options.methods, feePayer: feeSettingsOf(org).payer, recorder: options.offline_recorder };
};

async function linkedIn(ctx: PaymentContext): Promise<boolean> {
  try {
    const { link } = await readItemsBatch({ link: { collection: "quickbooks_links", filter: { organization: { _eq: ctx.orgId }, status: { _neq: "frozen" } }, fields: ["id"], limit: 1 } });
    return !!link?.length;
  } catch {
    return false;
  }
}

/** What the target has filled in, by the same test its own Ways to pay page uses. */
function hasIn(ctx: PaymentContext, quickbooks: boolean): CopyTarget["has"] {
  const options = paymentOptionsOf(ctx.org);
  const missing = methodProblems({
    options: { ...options, methods: { zelle: true, check: true, bill_pay: true, online: true, quickbooks_link: false, external: true } },
    payTo: payToRows(ctx.payTo).filter((a) => a.status !== "archived"),
    funds: activeFundRows(ctx.funds),
    onlineReady: !!ctx.org.stripe_connect_account_id && ctx.org.connect_charges_enabled === true,
    quickbooksPayments: null,
  });
  return { zelle: !missing.zelle, check: !missing.check, external: !missing.external, online: !missing.online, quickbooks };
}

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success || parsed.data.fromOrgId === parsed.data.toOrgId) throw createError({ statusCode: 400, message: "Pick another community." });
  const { fromOrgId, toOrgId, apply } = parsed.data;
  const from = await paymentContext(event, fromOrgId, "admin");
  const to = await paymentContext(event, toOrgId, "admin", {
    write: !!apply,
    more: { autopay: { collection: "payment_methods", filter: { organization: { _eq: toOrgId }, is_autopay: { _eq: true }, status: { _eq: "active" } }, fields: ["member"], limit: -1 } },
  });

  const linked = await linkedIn(to);
  const target = { ...sourceOf(to.org), ownerCardOffered: paymentRulesOf(to.org).ownerCardFeeOffered, settled: setupOf(to.org).chosen || linked, has: hasIn(to, linked) };
  const { patch, left } = copySetup(sourceOf(from.org), target);
  const lines = copyLines(target, patch);
  if (!apply) return { lines, left, applied: false };

  if (target.methods.online && !patch.methods.online && (to.read.autopay ?? []).length) {
    throw createError({ statusCode: 409, message: "Households there have autopay on. End it before turning off online payments.", data: { reason: "autopay_active" } });
  }
  const current = paymentOptionsOf(to.org);
  await getTypedDirectus().request(
    updateItem("hoa_organizations" as never, toOrgId as never, {
      payment_options: { ...current, methods: patch.methods, offline_recorder: patch.offline_recorder, set_at: new Date().toISOString(), set_by: to.userId },
      convenience_fee_payer: patch.convenience_fee_payer,
      ...(patch.payment_setup ? { payment_setup: patch.payment_setup } : {}),
    } as never, { fields: ["id"] } as never),
  );
  const changes = PAY_METHODS.filter((k) => current.methods[k] !== patch.methods[k]).map((k) => `${METHOD_NAMES[k]} ${patch.methods[k] ? "on" : "off"}`);
  if (changes.length) {
    await auditSafely("ways-copy", async () =>
      buildPaymentMethodsChangedEntry({
        organizationId: toOrgId,
        changes,
        actor: await ledgerActorFor(toOrgId, (session.user ?? {}) as Record<string, any>),
        occurredAt: new Date().toISOString(),
      }),
    );
  }
  return { lines, left, applied: true };
});
