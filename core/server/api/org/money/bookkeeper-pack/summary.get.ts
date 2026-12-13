/**
 * GET /api/org/money/bookkeeper-pack/summary?orgId=&month=YYYY-MM — the pack's
 * totals for the Bookkeeper's Pack card (docs/spec-payments-desk.md §20.3,
 * §20.4): settled in, by fund, fees, refunds, and what has not settled, with
 * the rows each figure opens. Same gate as the download; 409 while QuickBooks leads.
 */
import { packOf, packReaderOf, readPack } from "#core/server/utils/bookkeeper-pack";

const dollars = (c: number) => Math.round(c) / 100;

export default defineEventHandler(async (event) => {
  const r = await readPack(event);
  const reader = await packReaderOf(event, r);
  await requireAnyModule(event, r.orgId, ["payments", "receivables"]);
  const pack = packOf(r);
  const t = pack.totals;
  return {
    month: pack.month,
    viewer: { bookkeeper: reader.bookkeeper, isAdmin: reader.isAdmin },
    totals: {
      settled: dollars(t.settledCents),
      settlements: t.settlements,
      unbalanced: t.unbalanced,
      byFund: t.byFund.map((f) => ({ fundId: f.fundId, fund: f.fund, class: f.class, amount: dollars(f.cents) })),
      fees: dollars(t.feesCents),
      ownerFees: dollars(t.ownerFeesCents),
      refunds: dollars(t.refundsCents),
      unidentified: dollars(t.unidentifiedCents),
      notSettledCount: t.notSettledCount,
      notSettled: dollars(t.notSettledCents),
    },
    settlements: pack.settlements.map((s) => ({
      settlement: s.settlement,
      kind: s.kind,
      settledOn: s.settledOn,
      bank: s.bank,
      amount: dollars(s.amountCents),
      difference: dollars(s.differenceCents),
    })),
    fees: pack.postings
      .filter((p) => p.kind === "fee")
      .map((p) => ({ settlement: p.settlement, household: p.household, reference: p.reference, ownerFee: dollars(p.grossCents), fee: dollars(p.feeCents) })),
    notSettled: pack.notSettled.map((n) => ({
      why: n.why,
      words: n.words,
      amount: dollars(n.amountCents),
      date: n.date,
      household: n.household,
      method: n.method,
      reference: n.reference,
    })),
  };
});
