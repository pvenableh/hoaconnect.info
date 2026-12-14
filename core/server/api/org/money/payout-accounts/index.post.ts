/**
 * POST /api/org/money/payout-accounts — { orgId, token, bankAccountId? }:
 * add a bank account for payouts (docs/spec-fund-routing.md §5, D-174).
 * Admin only.
 *
 * The browser turned the routing and account numbers into a Stripe bank
 * token (`btok_…`) with Stripe.js; this route takes only that token (the body
 * is strict: any other field, an account number among them, is refused) and
 * hands it to `accounts.createExternalAccount` on the community's own Connect
 * account, never as the default. What we keep is what Stripe answers: last 4,
 * bank name, status. Nothing of the body is logged.
 *
 * `bankAccountId` links the bank feed's row for the same account, so a payout
 * matches its bank row. Live mode is refused unless `FUND_ROUTING_LIVE=1`
 * (D-177: payouts to new accounts stay in test mode until Peter says).
 */
import { readItems } from "@directus/sdk";
import { z } from "zod";
import { isUsdBankAccount, payoutAccountLabel, statusOfStripeBank } from "#core/shared/funds/payout-accounts";
import { buildPayoutAccountsChangedEntry } from "#core/shared/ledger/entries";

const body = z
  .object({
    orgId: z.string().uuid("orgId is required"),
    token: z.string().regex(/^btok_[A-Za-z0-9_]{6,}$/, "Enter the bank account again."),
    bankAccountId: z.string().uuid().nullable().optional(),
  })
  .strict();

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) {
    // Never echo the body: a stray field could be an account number.
    const extra = parsed.error.issues.some((i) => i.code === "unrecognized_keys");
    throw createError({ statusCode: 400, message: extra ? "Send only the bank token; the account number goes to Stripe." : (parsed.error.issues[0]?.message ?? "Check the form.") });
  }
  const { orgId, token, bankAccountId } = parsed.data;
  const caller = await guardPayoutAccounts(event, orgId, { write: true });

  const directus = getTypedDirectus();
  const [org] = ((await directus.request(
    readItems("hoa_organizations" as never, { filter: { id: { _eq: orgId } } as never, fields: [...ORG_ROUTING_FIELDS] as never, limit: 1 })
  )) ?? []) as any[];
  if (!org) throw createError({ statusCode: 404, message: "Community not found." });
  if (!org.stripe_connect_account_id) {
    throw createError({ statusCode: 409, message: "Set up payments first: the bank accounts go on the community's Stripe account.", data: { reason: "no_connect_account" } });
  }
  if (bankAccountId) {
    const [bank] = ((await directus.request(
      readItems("bank_accounts" as never, { filter: { id: { _eq: bankAccountId }, organization: { _eq: orgId } } as never, fields: ["id"] as never, limit: 1 })
    )) ?? []) as any[];
    if (!bank) throw createError({ statusCode: 400, message: "That bank account isn't in this community." });
  }

  const { stripe, mode } = await getStripeFor(orgId);
  if (mode === "live" && process.env.FUND_ROUTING_LIVE !== "1") {
    throw createError({ statusCode: 409, message: "Payout accounts can be added in test mode only for now.", data: { reason: "live_mode" } });
  }

  let ba: any;
  try {
    ba = await stripe.accounts.createExternalAccount(
      org.stripe_connect_account_id,
      // No `default_for_currency`: Stripe refuses an explicit false, and leaving it out keeps the new bank
      // non-default (the existing default stays).
      { external_account: token, metadata: { organization_id: orgId } } as any,
      { idempotencyKey: `payout-account:${orgId}:${token}` }
    );
  } catch (e: any) {
    console.warn(`[payout-accounts] Stripe refused a bank token for ${orgId}: ${e?.code ?? e?.type ?? "error"}`);
    throw createError({ statusCode: 400, message: e?.type === "StripeInvalidRequestError" && e?.message ? `Stripe refused that bank account: ${e.message}` : "Stripe couldn't add that bank account. Check the numbers and try again.", data: { reason: "stripe_refused" } });
  }
  if (!isUsdBankAccount(ba)) {
    throw createError({ statusCode: 400, message: "Add a US bank account in dollars.", data: { reason: "not_usd_bank" } });
  }

  const row = await upsertPayoutAccount(directus, orgId, ba, { livemode: mode === "live", createdBy: caller.userId, bankAccountId: bankAccountId ?? null });
  console.log(`[payout-accounts] ${orgId} added ${ba.id} (${ba.status ?? "?"})`);

  const label = payoutAccountLabel({ last4: ba.last4, bank_name: ba.bank_name });
  try {
    await writeAuditEntry(
      buildPayoutAccountsChangedEntry({
        organizationId: orgId,
        organizationName: org.name ?? null,
        change: `${label} added for payouts`,
        action: "added",
        values: { payout_account: row?.id ?? null, last4: ba.last4 ?? null, bank_name: ba.bank_name ?? null },
        actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
        occurredAt: new Date().toISOString(),
      })
    );
  } catch (e) {
    console.error("[payout-accounts] ledger write failed:", e);
  }
  return { account: { id: row?.id ?? null, last4: ba.last4 ?? null, bankName: ba.bank_name ?? null, status: statusOfStripeBank(ba.status), label } };
});

