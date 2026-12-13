/**
 * Whether one payout clears (books rule 17), for its record
 * (docs/spec-payments-desk.md §18.3). The books check reads the whole
 * community; this reads only what one payout needs: the payments its refund
 * items name, the reversals booked under their refs, and the other payouts'
 * items so one refund is not claimed twice.
 */
import { readItems } from "@directus/sdk";
import { clearPayout, clearingWords, type ClearingTx } from "#core/shared/billing/payout-clearing";
import { storedItemsOf, type PayoutItem } from "#core/shared/billing/payout-items";

type Client = { request: (cmd: any) => Promise<any> };

export async function payoutClearingOf(directus: Client, orgId: string, payout: Record<string, any>, txs: ClearingTx[]) {
  const org = { organization: { _eq: orgId } };
  const items = storedItemsOf(payout.items);
  const refunds = items.filter((i) => i.type !== "application_fee_refund" && /refund/.test(i.type));
  const charges = refunds.map((i) => i.charge).filter((x): x is string => !!x);
  const refs = refunds.map((i) => i.ref).filter((x): x is string => !!x).map((r) => `refund:${r}`);

  const [named, booked, others] = await Promise.all([
    charges.length
      ? directus.request(readItems("payment_transactions" as never, {
          filter: { ...org, stripe_charge_id: { _in: charges } },
          fields: ["id", "status", "amount", "net_amount", "stripe_charge_id", "stripe_payment_intent_id", "payout"],
          limit: -1,
        } as never))
      : [],
    refs.length
      ? directus.request(readItems("payment_allocations" as never, { filter: { ...org, refund_ref: { _in: refs } }, fields: ["refund_ref"], limit: -1 } as never))
      : [],
    charges.length
      ? directus.request(readItems("stripe_payouts" as never, {
          filter: { ...org, id: { _neq: String(payout.id) }, items_read_at: { _nnull: true } },
          fields: ["items"],
          limit: -1,
        } as never))
      : [],
  ]);

  const seen = new Set(txs.map((t) => String(t.id)));
  const all = [
    // The payments in this payout are linked by id; the read may name them by the row's `payout`.
    ...txs.map((t) => ({ ...t, payout: String(payout.id) })),
    ...((named ?? []) as ClearingTx[]).filter((t) => !seen.has(String(t.id))),
  ];
  const c = clearPayout(
    payout as never,
    all,
    new Set(((booked ?? []) as Array<{ refund_ref: string }>).map((a) => a.refund_ref)),
    ((others ?? []) as Array<{ items?: unknown }>).flatMap((p) => storedItemsOf(p.items)) as PayoutItem[],
  );
  return {
    ok: c.ok,
    expected: c.expectedCents / 100,
    paid: c.paidCents / 100,
    gap: c.gapCents / 100,
    words: c.gapCents === 0 ? null : clearingWords(c),
    problems: c.problems,
  };
}
