/**
 * PATCH /api/org/money/payout-accounts/[id] — { orgId, isDefault?: true,
 * bankAccountId?: uuid | null } (docs/spec-fund-routing.md §4.1, §5). Admin
 * only.
 *
 * `isDefault: true` makes this account Stripe's default for USD (where
 * Operating's money and any unmapped fund's go); only an `active` account.
 * Stripe answers with `default_for_currency` and the rows follow it (the
 * webhook says the same again). `bankAccountId` links the bank feed's row for
 * the same account. Each change audited.
 */
import { readItems, updateItem } from "@directus/sdk";
import { z } from "zod";
import { buildPayoutAccountsChangedEntry } from "#core/shared/ledger/entries";

const body = z
  .object({
    orgId: z.string().uuid("orgId is required"),
    isDefault: z.literal(true).optional(),
    bankAccountId: z.string().uuid().nullable().optional(),
  })
  .strict()
  .refine((b) => b.isDefault !== undefined || b.bankAccountId !== undefined, "Nothing to change.");

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const id = String(getRouterParam(event, "id") ?? "");
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, isDefault, bankAccountId } = parsed.data;
  await guardPayoutAccounts(event, orgId, { write: true });

  const ctx = await readPayoutContext(orgId);
  const account = ctx.accounts.find((a) => a.id === id && a.status !== "removed");
  if (!account) throw createError({ statusCode: 404, message: "That bank account isn't in this community." });
  const directus = getTypedDirectus();
  const actor = await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>);
  const audit = async (change: string, action: "default" | "linked", values: Record<string, unknown>) => {
    try {
      await writeAuditEntry(buildPayoutAccountsChangedEntry({ organizationId: orgId, organizationName: ctx.org.name ?? null, change, action, values, actor, occurredAt: new Date().toISOString() }));
    } catch (e) {
      console.error("[payout-accounts] ledger write failed:", e);
    }
  };

  if (bankAccountId !== undefined && bankAccountId !== (account.bank_account ?? null)) {
    if (bankAccountId) {
      const [bank] = ((await directus.request(
        readItems("bank_accounts" as never, { filter: { id: { _eq: bankAccountId }, organization: { _eq: orgId } } as never, fields: ["id"] as never, limit: 1 })
      )) ?? []) as any[];
      if (!bank) throw createError({ statusCode: 400, message: "That bank account isn't in this community." });
    }
    await directus.request(updateItem("payout_accounts" as never, id as never, { bank_account: bankAccountId } as never));
    await audit(`${payoutRowLabel(account)} ${bankAccountId ? "matched to its bank feed" : "no longer matched to a bank feed"}`, "linked", { payout_account: id, bank_account: bankAccountId });
  }

  if (isDefault && !account.is_default) {
    if (account.status !== "active") throw createError({ statusCode: 409, message: "Only an account in use can be the default.", data: { reason: "not_active" } });
    if (!ctx.org.stripe_connect_account_id) throw createError({ statusCode: 409, message: "Set up payments first.", data: { reason: "no_connect_account" } });
    const { stripe, mode } = await getStripeFor(orgId);
    if (mode === "live" && process.env.FUND_ROUTING_LIVE !== "1") {
      throw createError({ statusCode: 409, message: "The default payout account can be changed here in test mode only for now.", data: { reason: "live_mode" } });
    }
    const ba = await stripe.accounts.updateExternalAccount(ctx.org.stripe_connect_account_id, account.stripe_external_account_id, { default_for_currency: true } as any);
    await upsertPayoutAccount(directus, orgId, ba as any, { livemode: mode === "live" });
    await audit(`${payoutRowLabel(account)} is now where payouts go by default`, "default", { payout_account: id });
  }
  return { ok: true };
});
