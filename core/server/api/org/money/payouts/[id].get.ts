/**
 * GET /api/org/money/payouts/:id?orgId — one payout's record
 * (docs/spec-payments-desk.md §7.3): the payments inside it, the other items,
 * what each fund received, and its bank row or candidates. Once its items are
 * read, `clearing` says whether our books add up to it (books rule 17, §18.3).
 *
 * A paid automatic payout whose listing was never read is read from Stripe
 * here (§7.2, "on demand"); a failure answers `itemsError` and the record says
 * so. Who and module as the list.
 */
import { readItems } from "@directus/sdk";
import { requireModule } from "#core/server/utils/addons";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { itemisePayout } from "#core/server/utils/payouts";
import { getStripeFor } from "#core/server/utils/stripe";
import { PAYOUT_FIELDS, payoutBankSpecs, payoutOut, payoutPayments } from "#core/server/utils/payout-view";
import { bankNum, bankOrgId, bankSpecs, bankViewerFrom, guardBank } from "#core/server/utils/bank";
import { DESTINATION_PAYMENT, storedItemsOf } from "#core/shared/billing/payout-items";
import { payoutClearingOf as clearingOf } from "#core/server/utils/payout-clearing-read";
import { postLedgerSafely } from "#core/server/utils/ledger-post";

export default defineEventHandler(async (event) => {
  const orgId = await bankOrgId(event, getQuery(event).orgId);
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const org = { organization: { _eq: orgId } };
  const read = (await guardBank(() =>
    readItemsBatch({
      ...bankSpecs(orgId),
      ...payoutBankSpecs(orgId),
      payout: { collection: "stripe_payouts", fields: [...PAYOUT_FIELDS], filter: { ...org, id: { _eq: id } }, limit: 1 },
    } as any),
  )) as Record<string, any[]>;
  const { access } = await bankViewerFrom(event, orgId, read);
  if (!access.canReadFeed && !access.canMatchDeposits) throw createError({ statusCode: 403, statusMessage: "Payouts are for the board and admins." });
  await requireModule(event, orgId, "payments");
  let payout = read.payout?.[0];
  if (!payout) throw createError({ statusCode: 404, statusMessage: "No such payout in this community." });

  const directus = getTypedDirectus();
  let itemsError = false;
  if (!payout.items_read_at && payout.automatic && payout.status === "paid" && payout.stripe_account) {
    try {
      const { stripe } = await getStripeFor(orgId);
      const got = await itemisePayout({ directus, stripe, orgId, rowId: String(payout.id), payoutId: payout.stripe_payout_id, account: payout.stripe_account });
      await postLedgerSafely(orgId);
      payout = { ...payout, gross: got.gross, fees: got.fees, refunds: got.refunds, other: got.other, items: got.items, items_read_at: new Date().toISOString() };
    } catch (e) {
      console.error(`[payouts] could not list ${payout.stripe_payout_id}:`, (e as Error).message);
      itemsError = true;
    }
  }

  const txs = (await directus.request(
    readItems("payment_transactions" as any, {
      filter: { ...org, payout: { _eq: String(payout.id) } },
      fields: [
        "id", "amount", "stripe_fee", "platform_fee", "member.first_name", "member.last_name", "unit.unit_number",
        "status", "net_amount", "stripe_charge_id", "stripe_payment_intent_id", "payout",
      ],
      sort: ["date_created"],
      limit: -1,
    } as any),
  )) as Array<Record<string, any>>;
  const allocations = txs.length
    ? ((await directus.request(
        readItems("payment_allocations" as any, {
          filter: { ...org, transaction: { _in: txs.map((t) => t.id) }, kind: { _in: ["payment", "credit"] } },
          fields: ["transaction", "kind", "amount", "fund.id", "fund.name", "payment_request.title"],
          limit: -1,
        } as any),
      )) as Array<Record<string, any>>)
    : [];

  const clearing = payout.items_read_at ? await clearingOf(directus, orgId, payout, txs as never) : null;

  const out = payoutOut(payout, read);
  const routed = payoutPayments(txs, allocations);
  return {
    clearing,
    canMatch: access.canMatchDeposits,
    itemsError,
    payout: out,
    totals: {
      gross: bankNum(payout.gross),
      fees: bankNum(payout.fees),
      refunds: bankNum(payout.refunds),
      other: bankNum(payout.other),
    },
    // The destination-charge marker is rule 17's, worth nothing: not an item to read.
    items: storedItemsOf(payout.items)
      .filter((i) => i.type !== DESTINATION_PAYMENT)
      .map((i) => ({ type: i.type, amount: i.amount, ref: i.ref })),
    // A routed payout carries no payments of its own: what it sent each fund is its lines (6.2b).
    ...(out.routed ? { payments: routed.payments, funds: out.lines.map((l) => ({ name: l.name, amount: l.amount })) } : routed),
  };
});
