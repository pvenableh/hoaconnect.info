/** What Stripe holds and books rule 28 (docs/spec-payout-clarity.md §2.4, §3). */
import { describe, expect, it } from "vitest";
import { stripeBefore, stripeHeld, type HeldAllocation, type HeldPayout, type HeldTransaction } from "#core/shared/billing/stripe-held";
import { wasTaken } from "#core/shared/billing/payout-clearing";
import { checkBooks, type BooksRows } from "#core/shared/money/books-check";
import type { PaymentDebit } from "#core/shared/funds/route-read";

const TZ = "America/New_York";
const pay = (over: Partial<HeldTransaction> = {}): HeldTransaction => ({
  id: "p1", status: "succeeded", method: null, member: "ana", amount: "253.00", net_amount: "253.00",
  stripe_fee: "7.64", platform_fee: "0.00", available_on: "2026-12-03",
  stripe_payment_intent_id: "pi_1", stripe_charge_id: "ch_1", stripe_payment_method: "card",
  date_created: "2026-12-01T15:00:00Z", ...over,
});
const payout = (over: Partial<HeldPayout> = {}): HeldPayout => ({
  id: "po1", stripe_payout_id: "po_1", amount: "245.36", status: "pending", arrival_date: "2026-12-07", date_created: "2026-12-05T15:00:00Z", ...over,
});
const held = (r: { t?: HeldTransaction[]; a?: HeldAllocation[]; po?: HeldPayout[]; debits?: PaymentDebit[]; read?: string[] }, asOf = "2026-12-10") =>
  stripeHeld({ transactions: r.t ?? [pay()], allocations: r.a ?? [], payouts: r.po ?? [], debits: r.debits, stripeRead: r.read }, { asOf, timeZone: TZ });

describe("stripeHeld (§2.4)", () => {
  it("a card payment: in = amount − Stripe's fee − the platform's", () => {
    const h = held({});
    expect(h).toMatchObject({ waitingCents: 24536, onItsWayCents: 0, withStripeNowCents: 24536, readyToSendCents: 24536 });
    expect(h.rows).toEqual([expect.objectContaining({ kind: "payment", grossCents: 25300, feesCents: 764, netCents: 24536 })]);
  });

  it("a payout made, then paid: waiting falls at creation, with Stripe now only at paid", () => {
    const made = held({ po: [payout()] });
    expect(made).toMatchObject({ waitingCents: 0, onItsWayCents: 24536, withStripeNowCents: 24536 });
    expect(made.onItsWay).toEqual([{ payoutId: "po1", cents: 24536, accountLabel: "the bank", arrivalDate: "2026-12-07" }]);
    const paid = held({ po: [payout({ status: "paid" })] });
    expect(paid).toMatchObject({ waitingCents: 0, onItsWayCents: 0, withStripeNowCents: 0 });
    expect(paid.rows.at(-1)).toMatchObject({ kind: "payout", date: "2026-12-07", netCents: -24536, reference: "po_1" });
    // Before it arrived (an asOf in the past), it is on its way.
    expect(held({ po: [payout({ status: "paid" })] }, "2026-12-06")).toMatchObject({ waitingCents: 0, onItsWayCents: 24536 });
  });

  it("a failed payout: made returns to 0 and waiting rises again, as Stripe's balance does", () => {
    const stripeBalanceBefore = 24536;
    expect(held({}).waitingCents).toBe(stripeBalanceBefore);
    const failed = held({ po: [payout({ status: "failed" })] });
    // Stripe put the money back: its balance is what it was.
    expect(failed).toMatchObject({ waitingCents: stripeBalanceBefore, onItsWayCents: 0 });
    expect(failed.rows.some((r) => r.kind === "payout")).toBe(false);
  });

  it("a refund after the payout: waiting and ready to send go below zero", () => {
    const t = pay({ status: "refunded", net_amount: "0.00" });
    const h = held({ t: [t], po: [payout({ status: "paid" })] });
    expect(h).toMatchObject({ waitingCents: -25300, readyToSendCents: -25300, withStripeNowCents: -25300 });
    // With the fresh read: the refund row's dues and the debit (fee given back) make the same out(p).
    const a: HeldAllocation[] = [{ transaction: "p1", kind: "refund", amount: "-245.00", date: "2026-12-08", refund_ref: "refund:re_1" }];
    const d: PaymentDebit[] = [{ paymentId: "p1", kind: "adjustment", cents: 800, date: "2026-12-08" }];
    const fresh = held({ t: [t], a, po: [payout({ status: "paid" })], debits: d });
    expect(fresh.waitingCents).toBe(-25300);
    expect(fresh.rows.filter((r) => r.kind === "refund").map((r) => r.netCents)).toEqual([-24500, -800]);
  });

  it("Stripe's side not read: a later refund stays in its own month", () => {
    const t = pay({ status: "refunded", net_amount: "0.00" });
    const a: HeldAllocation[] = [{ transaction: "p1", kind: "refund", amount: "-253.00", date: "2027-01-12", refund_ref: "refund:re_1" }];
    const dec = held({ t: [t], a }, "2026-12-31");
    expect(dec.rows.some((r) => r.kind === "refund")).toBe(false);
    expect(dec.waitingCents).toBe(24536);
    const jan = held({ t: [t], a }, "2027-01-31");
    expect(jan.rows.find((r) => r.kind === "refund")).toMatchObject({ date: "2027-01-12", netCents: -25300 });
  });

  it("a dispute: open takes amount + fee; lost, its rows are dues back; won, the reversal brings it back", () => {
    const t = pay({ disputed: "needs_response" });
    // Open: Stripe withdrew $253 and the $15 fee; no ledger rows yet.
    const open = held({ t: [t], debits: [{ paymentId: "p1", kind: "dispute_fee", cents: 26800, date: "2026-12-08" }] });
    expect(open.waitingCents).toBe(24536 - 26800);
    // Lost: the webhook took the dues back (`dispute:<dp>`); the debit is what is left, the fee.
    const lost = held({
      t: [pay({ status: "failed", net_amount: "0.00", disputed: "lost" })],
      a: [{ transaction: "p1", kind: "refund", amount: "-253.00", date: "2026-12-20", refund_ref: "dispute:dp_1" }],
      debits: [{ paymentId: "p1", kind: "dispute_fee", cents: 1500, date: "2026-12-08" }],
    }, "2026-12-21");
    expect(lost.waitingCents).toBe(24536 - 26800);
    expect(lost.rows.filter((r) => r.kind === "dispute").map((r) => r.netCents).sort()).toEqual([-1500, -25300].sort());
    // Won: the reversal's +$253 leaves only the fee out.
    const won = held({ t: [pay({ disputed: "won" })], debits: [{ paymentId: "p1", kind: "dispute_fee", cents: 1500, date: "2026-12-12" }] }, "2026-12-13");
    expect(won.waitingCents).toBe(24536 - 1500);
  });

  it("an ACH return: `fail:<pi>` rows are dues back, Stripe's return fee is the debit", () => {
    const t = pay({ status: "failed", net_amount: "0.00", stripe_payment_method: "us_bank_account", stripe_fee: "2.53" });
    const a: HeldAllocation[] = [{ transaction: "p1", kind: "refund", amount: "-253.00", date: "2026-12-06", refund_ref: "fail:pi_1" }];
    const h = held({ t: [t], a, debits: [{ paymentId: "p1", kind: "adjustment", cents: 400, date: "2026-12-06" }] });
    expect(h.waitingCents).toBe(25300 - 253 - 25300 - 400);
    expect(h.rows.filter((r) => r.kind === "return")).toEqual([expect.objectContaining({ netCents: -25300, reference: "pi_1" })]);
  });

  it("a bank payment still processing, or failed while clearing, is not counted", () => {
    const processing = pay({ id: "p2", status: "pending", net_amount: null, stripe_payment_method: "us_bank_account" });
    const failedClearing = pay({ id: "p3", status: "failed", net_amount: null, stripe_payment_method: "us_bank_account" });
    expect(held({ t: [pay(), processing, failedClearing] }).waitingCents).toBe(held({}).waitingCents);
    expect(wasTaken(failedClearing)).toBe(false);
    expect(wasTaken(pay({ status: "failed", net_amount: "0.00" }))).toBe(true);
  });

  it("two payments, one not released: the split is exact and dated", () => {
    const later = pay({ id: "p2", stripe_payment_intent_id: "pi_2", stripe_charge_id: "ch_2", amount: "100.00", stripe_fee: "3.20", available_on: "2026-12-12", date_created: "2026-12-09T15:00:00Z" });
    const h = held({ t: [pay(), later] });
    expect(h).toMatchObject({ waitingCents: 24536 + 9680, notYetReleasedCents: 9680, readyBy: "2026-12-12", readyToSendCents: 24536 });
  });

  it("no available_on yet: created in the last seven days, it waits seven days", () => {
    const h = held({ t: [pay({ available_on: null, date_created: "2026-12-08T15:00:00Z" })] });
    expect(h).toMatchObject({ notYetReleasedCents: 24536, readyBy: "2026-12-15", readyToSendCents: 0 });
  });

  it("Stripe's fee not read yet: estimated and named", () => {
    const h = held({ t: [pay({ stripe_fee: null })] });
    expect(h.unknownFees).toEqual(["p1"]);
    expect(h.waitingCents).toBe(25300 - (Math.round(25300 * 0.029) + 30));
  });

  it("a seeded payout (`po_seed_…`) is not counted, as a `seed_pi_…` payment is not", () => {
    const seeded = held({ po: [payout({ stripe_payout_id: "po_seed_b175f161", status: "paid" })] });
    expect(seeded).toMatchObject({ waitingCents: 24536, onItsWayCents: 0, withStripeNowCents: 24536 });
    expect(seeded.rows.some((r) => r.kind === "payout")).toBe(false);
  });

  it("leaves out offline money, QuickBooks mirrors and rows dated after asOf", () => {
    const t = [pay(), pay({ id: "x", method: "check" }), pay({ id: "y", qbo_id: "9" }), pay({ id: "z", date_created: "2026-12-11T15:00:00Z" })];
    expect(held({ t }).waitingCents).toBe(24536);
  });
});

describe("books rule 28 (§3)", () => {
  const rows = (stripe: BooksRows["stripe"], extra: Partial<BooksRows> = {}): BooksRows => ({
    community: { timezone: TZ, stripe_connect_account_id: "acct_1" },
    charges: [], transactions: [pay() as never], allocations: [], funds: [], expenses: [], transfers: [],
    members: [{ id: "ana", first_name: "Ana", last_name: "Ruiz" }],
    payouts: [payout() as never],
    stripe,
    ...extra,
  });
  const rule28 = (r: BooksRows) => checkBooks(r, { mode: "live", now: new Date("2026-12-10T15:00:00Z") }).rules.find((x) => x.rule === 28)!;
  const readAt = "2026-12-10T15:00:00Z";

  it("is green when waiting equals Stripe's balance", () => {
    expect(rule28(rows({ balanceCents: 0, debits: [], read: [], readAt }))).toMatchObject({ ok: true, checked: 1, title: "What Stripe holds matches our books" });
  });

  it("a deleted payout row fails with the difference named", () => {
    const r = rule28(rows({ balanceCents: 0, debits: [], read: [], readAt }, { payouts: [] }));
    expect(r.ok).toBe(false);
    expect(r.failures[0].message).toBe("Stripe holds $0.00; our books say $245.36 (−$245.36).");
  });

  it("names the causes it can see", () => {
    const t = [pay({ stripe_fee: null }), pay({ id: "p2", stripe_payment_intent_id: "pi_2", stripe_charge_id: "ch_2", amount: "300.00", disputed: "needs_response", date_created: "2026-12-10T14:30:00Z" })];
    const r = checkBooks(rows({ balanceCents: 1, debits: [], read: [], readAt }, { transactions: t as never }), { mode: "test" }).rules.find((x) => x.rule === 28)!;
    const words = r.failures.map((f) => f.message);
    expect(words[0]).toMatch(/^Stripe holds \$0\.01; our books say /);
    expect(words).toContain("Stripe's fee on 1 payment is not read yet: Ana Ruiz $253.00.");
    expect(words).toContain("Ana Ruiz's payment of $300.00 is disputed; its $15.00 fee may not be in our books.");
    expect(words).toContain("A payment or payout in the last hour may not have reached our books yet. Run the check again in a few minutes.");
    expect(words).toContain("A test top-up adds money our books never had.");
  });

  it("leaves out Stripe's movements from before a test-data reset (§3.5)", () => {
    const before = { from: "2026-12-04T17:00:00Z", count: 33, cents: 417731 };
    // Stripe holds the pre-reset history on top of what our books have: green once it is left out.
    expect(rule28(rows({ balanceCents: 417731, debits: [], read: [], readAt, before }))).toMatchObject({ ok: true, checked: 1 });
    // A movement after the reset that our books never had still fails, and says what was left out.
    const r = rule28(rows({ balanceCents: 417731 + 500, debits: [], read: [], readAt, before }));
    expect(r.ok).toBe(false);
    expect(r.failures[0].message).toBe(
      "Stripe holds $5.00 after leaving out 33 movements ($4,177.31) from before 2026-12-04, when these books started counting Stripe; our books say $0.00 (+$5.00).",
    );
    // Nothing before the stamp: the plain sentence.
    expect(rule28(rows({ balanceCents: 500, debits: [], read: [], readAt, before: { ...before, count: 0, cents: 0 } })).failures[0].message).toBe(
      "Stripe holds $5.00; our books say $0.00 (+$5.00).",
    );
  });

  it("is not checked without a connected account, or when Stripe cannot be asked", () => {
    expect(rule28(rows(null, { community: { timezone: TZ } }))).toMatchObject({ ok: true, checked: 0, skipped: "Not checked: the community has no Stripe account." });
    expect(rule28(rows({ failed: "timeout" }))).toMatchObject({ ok: true, checked: 0, skipped: "Not checked: Stripe could not be asked (timeout)." });
  });
});

describe("stripeBefore (§3.5)", () => {
  const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);
  it("sums only what Stripe made before the stamp, in dollars", () => {
    const from = "2026-12-16T12:00:00.000Z";
    const r = stripeBefore(
      [
        { created: at("2026-12-12T20:15:00Z"), net: 374800, currency: "usd" },
        { created: at("2026-12-14T00:27:00Z"), net: -510300, currency: "usd" },
        { created: at("2026-12-16T11:59:59Z"), net: 100, currency: "usd" },
        { created: at("2026-12-16T12:00:00Z"), net: 999, currency: "usd" },
        { created: at("2026-12-17T17:27:00Z"), net: 24245, currency: "usd" },
        { created: at("2026-12-13T00:00:00Z"), net: 7000, currency: "cad" },
      ],
      from,
    );
    expect(r).toEqual({ from, count: 3, cents: 374800 - 510300 + 100 });
  });
});
