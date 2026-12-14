/**
 * PATCH /api/org/money/payout-accounts/map — { orgId, fundId, payoutAccountId }
 * (docs/spec-fund-routing.md §4.1, §5): the bank account a fund's money goes
 * to. Admin only. `payoutAccountId: null` sends the fund with the default
 * account (§4.8's "Send With Operating"). The account must be the
 * community's and not removed; a failing one is refused (nothing is routed
 * to it, D-175); in live mode refused unless FUND_ROUTING_LIVE=1. A closed fund keeps its account (§4.1: until what it is owed
 * is zero), so a closed fund is refused here. The only writer of
 * `finance_funds.payout_account`; each change audited.
 */
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { buildPayoutAccountsChangedEntry } from "#core/shared/ledger/entries";

const body = z
  .object({
    orgId: z.string().uuid("orgId is required"),
    fundId: z.string().uuid("Pick a fund."),
    payoutAccountId: z.string().uuid("Pick a bank account.").nullable(),
  })
  .strict();

const idOf = (v: unknown): string | null => (v == null ? null : typeof v === "object" ? String((v as any).id ?? "") || null : String(v));

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, fundId, payoutAccountId } = parsed.data;
  await guardPayoutAccounts(event, orgId, { write: true });

  const ctx = await readPayoutContext(orgId);
  const fund = ctx.funds.find((f) => f.id === fundId);
  if (!fund) throw createError({ statusCode: 404, message: "That fund isn't in this community." });
  if (fund.status === "closed") throw createError({ statusCode: 409, message: "A closed fund keeps its account until what it is owed is paid out.", data: { reason: "closed" } });
  const account = payoutAccountId ? ctx.accounts.find((a) => a.id === payoutAccountId) : null;
  if (payoutAccountId && (!account || account.status === "removed")) {
    throw createError({ statusCode: 400, message: "That bank account isn't in this community." });
  }
  if (account?.status === "failing") {
    throw createError({ statusCode: 409, message: "The bank refused the last payout to that account. Fix it first.", data: { reason: "failing" } });
  }
  const before = idOf(fund.payout_account);
  if (before === (payoutAccountId ?? null)) return { fundId, payoutAccountId, unchanged: true };
  // Where a fund's money goes is held in live mode as adding a bank and the default are (D-177, 6.5).
  const { mode } = await getStripeFor(orgId);
  if (mode === "live" && process.env.FUND_ROUTING_LIVE !== "1") {
    throw createError({ statusCode: 409, message: "Where a fund's money goes can be changed in test mode only for now.", data: { reason: "live_mode" } });
  }

  await getTypedDirectus().request(updateItem("finance_funds" as never, fundId as never, { payout_account: payoutAccountId } as never));

  const def = ctx.accounts.find((a) => a.is_default && a.status !== "removed");
  const where = account ? payoutRowLabel(account) : def ? `the default account, ${payoutRowLabel(def)}` : "the default account";
  try {
    await writeAuditEntry(
      buildPayoutAccountsChangedEntry({
        organizationId: orgId,
        organizationName: ctx.org.name ?? null,
        change: `${fund.name}'s money now goes to ${where}`,
        action: "mapped",
        values: { fund: fundId, payout_account: payoutAccountId, before },
        actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
        occurredAt: new Date().toISOString(),
      })
    );
  } catch (e) {
    console.error("[payout-accounts] ledger write failed:", e);
  }
  return { fundId, payoutAccountId, unchanged: false };
});
