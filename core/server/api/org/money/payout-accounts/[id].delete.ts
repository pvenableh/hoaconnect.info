/**
 * DELETE /api/org/money/payout-accounts/[id]?orgId — remove a payout account
 * (docs/spec-fund-routing.md §5). Admin only. Refused (409) for the default
 * account, while any fund maps to it, or while routed payouts owe it anything
 * (`planRoutes`' owed for the account, a carried refund included). Removes the
 * account from the Connect account in Stripe, then marks the row `removed`
 * (kept: routed payouts point at it).
 */
import { planRoutes } from "#core/shared/funds/routing";
import { REMOVAL_MESSAGE, removalRefusal } from "#core/shared/funds/payout-accounts";
import { buildPayoutAccountsChangedEntry } from "#core/shared/ledger/entries";

const idOf = (v: unknown): string | null => (v == null ? null : typeof v === "object" ? String((v as any).id ?? "") || null : String(v));

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const orgId = String(getQuery(event).orgId ?? "");
  const id = String(getRouterParam(event, "id") ?? "");
  await guardPayoutAccounts(event, orgId, { write: true });

  const ctx = await readPayoutContext(orgId);
  const account = ctx.accounts.find((a) => a.id === id);
  if (!account) throw createError({ statusCode: 404, message: "That bank account isn't in this community." });

  const owedCents = ctx.input ? (planRoutes(ctx.input).owedByAccount[id] ?? 0) : 0;
  const refusal = removalRefusal({
    account,
    mappedFundIds: ctx.funds.filter((f) => idOf(f.payout_account) === id).map((f) => String(f.id)),
    owedCents,
  });
  if (refusal) throw createError({ statusCode: 409, message: REMOVAL_MESSAGE[refusal], data: { reason: refusal, owedCents } });

  if (ctx.org.stripe_connect_account_id && account.stripe_external_account_id) {
    const { stripe } = await getStripeFor(orgId);
    try {
      await stripe.accounts.deleteExternalAccount(ctx.org.stripe_connect_account_id, account.stripe_external_account_id);
    } catch (e: any) {
      // Already gone in Stripe: mark it removed here too.
      if (e?.code !== "resource_missing") {
        console.warn(`[payout-accounts] Stripe kept ${account.stripe_external_account_id}: ${e?.code ?? e?.message}`);
        throw createError({ statusCode: 502, message: e?.message ? `Stripe didn't remove it: ${e.message}` : "Stripe didn't remove it. Try again." });
      }
    }
  }
  await markPayoutAccountRemoved(getTypedDirectus(), id);

  try {
    await writeAuditEntry(
      buildPayoutAccountsChangedEntry({
        organizationId: orgId,
        organizationName: ctx.org.name ?? null,
        change: `${payoutRowLabel(account)} removed from payouts`,
        action: "removed",
        values: { payout_account: id, last4: account.last4 ?? null },
        actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
        occurredAt: new Date().toISOString(),
      })
    );
  } catch (e) {
    console.error("[payout-accounts] ledger write failed:", e);
  }
  return { removed: id };
});
