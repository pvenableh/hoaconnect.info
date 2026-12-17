import { describe, it, expect } from "vitest";
import { checkBooks, heldByPayment, booksReadSpecs, type BooksRows } from "#core/shared/money/books-check";

// A clean community: Operating and Reserve, two households.
//  - Ann: $250 dues (Operating) paid by card with a $7.75 fee; $100 reserve
//    assessment half paid by check; $20 overpaid, held as credit.
//  - Ben: $250 dues partly refunded ($50 of a $250 bank payment); a pending
//    ACH payment of $100 on a $100 charge; a fully refunded $103 card payment
//    on a $100 charge (fee $3 returned last).
function clean(): BooksRows {
  return {
    funds: [
      { id: "op", name: "Operating", kind: "operating", status: "active", opening_balance: "1000.00", opening_balance_date: "2026-01-01", date_created: "2026-01-01" },
      { id: "res", name: "Reserve", kind: "reserve", status: "active", opening_balance: "5000.00", opening_balance_date: "2026-01-01", date_created: "2026-01-01" },
    ],
    members: [
      { id: "ann", first_name: "Ann", last_name: "Lee" },
      { id: "ben", first_name: "Ben", last_name: "Ode" },
    ],
    charges: [
      { id: "c1", title: "Dues", status: "paid", member: "ann", fund: null, amount: "250.00", amount_paid: "250.00", amount_remaining: "0.00", due_date: "2026-11-01" },
      { id: "c2", title: "Roof", status: "partially_paid", member: "ann", fund: "res", amount: "100.00", amount_paid: "50.00", amount_remaining: "50.00", due_date: "2026-11-01" },
      { id: "c3", title: "Dues", status: "partially_paid", member: "ben", fund: "op", amount: "250.00", amount_paid: "200.00", amount_remaining: "50.00", due_date: "2026-11-01" },
      { id: "c4", title: "Dues Dec", status: "active", member: "ben", fund: "op", amount: "100.00", amount_paid: "0.00", amount_remaining: "100.00", due_date: "2026-12-01" },
      { id: "c5", title: "Fine", status: "active", member: "ben", fund: "op", amount: "100.00", amount_paid: "0.00", amount_remaining: "100.00", due_date: "2026-12-01" },
      { id: "c6", title: "Old", status: "canceled", member: "ben", fund: "op", amount: "40.00", amount_paid: "0.00", amount_remaining: "40.00", due_date: "2026-10-01" },
    ],
    transactions: [
      { id: "t1", status: "succeeded", member: "ann", amount: "257.75", net_amount: null, convenience_fee: "7.75", platform_fee: "0.27", stripe_fee: "7.48", livemode: true, stripe_payment_intent_id: "pi_1" },
      { id: "t2", status: "succeeded", member: "ann", amount: "70.00", net_amount: null, convenience_fee: null, platform_fee: null, livemode: null },
      { id: "t3", status: "succeeded", member: "ben", amount: "250.00", net_amount: "200.00", convenience_fee: null, platform_fee: "0.00", absorbed_fee: "2.00", stripe_fee: "2.00", livemode: true },
      { id: "t4", status: "pending", member: "ben", amount: "100.00", net_amount: null, livemode: true },
      { id: "t5", status: "refunded", member: "ben", amount: "103.00", net_amount: "0.00", convenience_fee: "3.00", platform_fee: "0.00", stripe_fee: "3.29", livemode: true },
      { id: "t6", status: "failed", member: "ben", amount: "100.00", livemode: true },
    ],
    allocations: [
      { id: "a1", kind: "payment", amount: "250.00", date: "2026-11-02", transaction: "t1", payment_request: "c1", fund: "op", member: "ann" },
      { id: "a2", kind: "payment", amount: "50.00", date: "2026-11-03", transaction: "t2", payment_request: "c2", fund: "res", member: "ann" },
      { id: "a3", kind: "credit", amount: "20.00", date: "2026-11-03", transaction: "t2", payment_request: null, fund: "op", member: "ann" },
      { id: "a4", kind: "payment", amount: "250.00", date: "2026-11-04", transaction: "t3", payment_request: "c3", fund: "op", member: "ben" },
      { id: "a5", kind: "refund", amount: "-50.00", date: "2026-11-10", transaction: "t3", payment_request: "c3", fund: "op", member: "ben" },
      { id: "a6", kind: "payment", amount: "100.00", date: "2026-11-05", transaction: "t5", payment_request: "c5", fund: "op", member: "ben" },
      { id: "a7", kind: "refund", amount: "-100.00", date: "2026-11-06", transaction: "t5", payment_request: "c5", fund: "op", member: "ben" },
    ],
    expenses: [{ id: "e1", fund: "op", status: "paid", amount: "300.00", paid_date: "2026-11-15" }],
    transfers: [{ id: "x1", from_fund: "op", to_fund: "res", amount: "200.00", status: "done", date: "2026-11-20", kind: "fund_move" }],
  };
}

const failing = (rows: BooksRows, mode: "live" | "test" = "test") =>
  checkBooks(rows, { mode }).rules.filter((r) => !r.ok).map((r) => r.rule);
const failureOf = (rows: BooksRows, rule: number, mode: "live" | "test" = "test") =>
  checkBooks(rows, { mode }).rules.find((r) => r.rule === rule)!.failures;
const ids = (f: { rows: Array<{ id: string }> }[]) => f.flatMap((x) => x.rows.map((r) => r.id));

describe("checkBooks", () => {
  it("passes a clean community, every rule green", () => {
    const r = checkBooks(clean(), { mode: "live" });
    expect(r.rules.filter((x) => !x.ok)).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.rules.map((x) => x.rule)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28]);
  });

  it("rule 13: a charge aging counts and the desk does not is named", () => {
    const rows = clean();
    // No remaining written: aging works it out from paid, the summary reads nothing owed.
    rows.charges.push({ id: "c13", status: "active", member: "ann", fund: "op", amount: "40.00", amount_paid: "0.00", amount_remaining: null, due_date: "2026-12-01" });
    const found = checkBooks(rows, { mode: "live", now: new Date("2026-12-12T12:00:00Z") }).rules.find((x) => x.rule === 13)!;
    expect(found.ok).toBe(false);
    expect(found.failures[0]!.message).toMatch(/aging says/);
  });

  it("handles a pending payment: it books nothing and rule 1 skips it", () => {
    const r = checkBooks(clean(), { mode: "test" });
    expect(r.rules.find((x) => x.rule === 6)!.checked).toBe(1);
    expect(r.rules.find((x) => x.rule === 1)!.checked).toBe(5);
  });

  it("handles a refunded fee: returned last, so a full refund leaves allocations at zero", () => {
    expect(heldByPayment({ id: "t", status: "refunded", amount: "103.00", net_amount: "0.00", convenience_fee: "3.00" })).toEqual({
      grossCents: 10300, refundedCents: 10300, feeKeptCents: 0, allocExpectedCents: 0,
    });
    // A $50 refund of a $103 payment comes off the allocations; the fee stays.
    expect(heldByPayment({ id: "t", status: "succeeded", amount: "103.00", net_amount: "53.00", convenience_fee: "3.00" }).allocExpectedCents).toBe(5000);
    // A $101.50 refund takes every allocation and half the fee.
    expect(heldByPayment({ id: "t", status: "succeeded", amount: "103.00", net_amount: "1.50", convenience_fee: "3.00" })).toMatchObject({ feeKeptCents: 150, allocExpectedCents: 0 });
  });

  it("rule 10: My account closes where the statement does, waivers and pending payments included", () => {
    const rows = clean();
    const now = new Date("2026-12-12");
    const rule = () => checkBooks(rows, { mode: "test", now }).rules.find((x) => x.rule === 10)!;
    // Ann's roof charge was cut from $100 to $80 by a waiver; the books still agree.
    rows.charges[1] = { ...rows.charges[1]!, amount: "80.00", amount_remaining: "30.00" };
    rows.waivers = [{ charge: "c2", kind: "waive", state: "approved", amount: "20.00", decided_at: "2026-11-25T10:00:00Z" }];
    expect(rule()).toMatchObject({ ok: true, checked: 2 });
    // Seeded mismatch: a waiver dated past today leaves the charge at its old amount, with no line taking it off.
    rows.waivers = [{ ...rows.waivers[0]!, decided_at: "2027-03-01T00:00:00Z" }];
    expect(rule().ok).toBe(false);
    expect(rule().failures[0]!.message).toContain("Ann Lee: My account closes at");
  });

  it("rule 1: allocations that do not add up to the payment", () => {
    const rows = clean();
    rows.allocations[0].amount = "257.75"; // the fee allocated too
    rows.charges[0].amount_paid = "257.75";
    rows.charges[0].amount_remaining = "-7.75";
    expect(failing(rows)).toContain(1);
    expect(ids(failureOf(rows, 1))).toEqual(["t1", "a1"]);
  });

  it("rule 1: a failed payment still holding allocations", () => {
    const rows = clean();
    rows.allocations.push({ id: "a9", kind: "credit", amount: "100.00", date: "2026-11-07", transaction: "t6", payment_request: null, fund: "op", member: "ben" });
    expect(ids(failureOf(rows, 1))).toEqual(["t6", "a9"]);
  });

  it("rule 2: a charge's paid that its allocations do not carry", () => {
    const rows = clean();
    rows.charges[3].amount_paid = "40.00";
    rows.charges[3].amount_remaining = "60.00";
    expect(ids(failureOf(rows, 2))).toEqual(["c4"]);
  });

  it("rule 2: remaining that is not amount less paid", () => {
    const rows = clean();
    rows.charges[1].amount_remaining = "45.00";
    expect(failureOf(rows, 2)[0].message).toMatch(/remaining \$45\.00, amount less paid \$50\.00/);
  });

  it("rule 3: statement and aging part ways for a household", () => {
    const rows = clean();
    // Ann's check toward her own charge, booked to Ben's household: his statement takes it off what he owes.
    rows.allocations[1].member = "ben";
    const f = failureOf(rows, 3);
    expect(f.map((x) => x.rows[0].id)).toEqual(["ben"]);
    expect(f[0].message).toMatch(/statement .* aging .* open charges/);
  });

  it("rule 4: an allocation in a fund the community does not have", () => {
    const rows = clean();
    rows.allocations[2].fund = "gone";
    expect(ids(failureOf(rows, 4))).toEqual(["a3"]);
  });

  it("rule 4: a credit_applied pair that does not net to zero", () => {
    const rows = clean();
    rows.allocations.push(
      { id: "a10", kind: "credit_applied", amount: "20.00", date: "2026-11-08", transaction: "t2", payment_request: "c2", fund: "res", member: "ann" },
      { id: "a11", kind: "credit_applied", amount: "-15.00", date: "2026-11-08", transaction: "t2", payment_request: null, fund: "op", member: "ann" },
    );
    expect(ids(failureOf(rows, 4))).toEqual(["a10", "a11"]);
  });

  it("rule 5: a credit line equal to the processing fee (the D2 signature)", () => {
    const rows = clean();
    rows.allocations.push({ id: "a12", kind: "credit", amount: "7.75", date: "2026-11-02", transaction: "t1", payment_request: null, fund: "op", member: "ann" });
    expect(ids(failureOf(rows, 5))).toEqual(["t1", "a12"]);
  });

  it("rule 6: a pending payment that booked allocations", () => {
    const rows = clean();
    rows.allocations.push({ id: "a13", kind: "payment", amount: "100.00", date: "2026-11-09", transaction: "t4", payment_request: "c4", fund: "op", member: "ben" });
    expect(ids(failureOf(rows, 6))).toEqual(["t4", "a13"]);
  });

  it("rule 7: a test payment in a live community, not in a test one", () => {
    expect(ids(failureOf(clean(), 7, "live"))).toEqual([]);
    const rows = clean();
    rows.transactions[1].livemode = false;
    expect(failureOf(rows, 7, "test")).toEqual([]);
    expect(ids(failureOf(rows, 7, "live"))).toEqual(["t2"]);
  });

  it("rule 7: a live community with test rows fails; null (written before the field) passes", () => {
    const rows = clean();
    for (const t of rows.transactions) t.livemode = t.id === "t1" ? false : null;
    expect(ids(failureOf(rows, 7, "live"))).toEqual(["t1"]);
  });

  it("rule 8: a bank payment over $375 keeps Stripe's cost (owner's fee + the absorbed gap) with no stripe_fee yet: clean", () => {
    const rows = clean();
    Object.assign(rows.transactions[1], { convenience_fee: "3.00", absorbed_fee: "2.00", platform_fee: "5.00", stripe_fee: null });
    expect(failing(rows)).not.toContain(8);
  });

  describe("rule 8: a version-2 bank payment's fee covers Stripe's cost (spec-payout-clarity §8.4)", () => {
    const bank = (stripeFee: string, version = "2") => {
      const rows = clean();
      Object.assign(rows.transactions[1], {
        amount: "73.03",
        convenience_fee: "3.03",
        platform_fee: "0.00",
        stripe_fee: stripeFee,
        stripe_payment_method: "us_bank_account",
        stripe_payment_intent_id: "pi_bank",
        metadata: { quote_version: version },
      });
      return rows;
    };
    it("Stripe took what the owner paid: clean", () => {
      expect(failing(bank("3.03"))).not.toContain(8);
    });
    it("Stripe took more: names the payment and both figures", () => {
      const f = failureOf(bank("3.04"), 8);
      expect(f.map((x) => x.message)).toEqual([
        "Payment pi_bank: Stripe took $3.04 for the bank transfer, the owner paid $3.03. Stripe's bank price may have changed.",
      ]);
      expect(ids(f)).toEqual(["t2"]);
    });
    it("a version-1 quote made no such promise", () => {
      expect(failing(bank("3.04", "1"))).not.toContain(8);
    });
  });

  it("rule 8: dues money in the platform fee (the old 2%)", () => {
    const rows = clean();
    rows.transactions[1].platform_fee = "1.40"; // 2% of a $70 check-sized payment with no fee at all
    expect(ids(failureOf(rows, 8))).toEqual(["t2"]);
  });

  it("names the rows of each failure and nothing else fails with them", () => {
    const rows = clean();
    rows.transactions[1].platform_fee = "1.40";
    expect(failing(rows)).toEqual([8]);
  });
});

describe("booksReadSpecs", () => {
  it("reads the fee and mode fields", () => {
    expect(booksReadSpecs("o").transactions.fields).toEqual(expect.arrayContaining(["convenience_fee", "platform_fee", "stripe_fee", "livemode", "balance_transaction"]));
    expect(booksReadSpecs("o").org.fields).toContain("payments_test_mode");
    // Rule 20(a) dates a fund opened later than the books from when they were opened (4.6).
    expect(booksReadSpecs("o").opening!.fields).toContain("opened_at");
  });
});

// Rule 9 (spec-payments-owner §3.3): a card fee charged on a debit card is refunded within 7 days.
describe("rule 9: a card fee on a debit card", () => {
  const NOW = new Date("2026-12-20T00:00:00Z");
  const withDebitFee = (over: Record<string, unknown>) => {
    const rows = clean();
    rows.transactions[0] = { ...rows.transactions[0]!, metadata: { fee_on_debit: "1" }, date_created: "2026-12-01T00:00:00Z", ...over };
    return rows;
  };
  const rule9 = (rows: BooksRows) => checkBooks(rows, { mode: "test", now: NOW }).rules.find((r) => r.rule === 9)!;

  it("fails when the fee is still kept after 7 days", () => {
    const r = rule9(withDebitFee({}));
    expect(r.ok).toBe(false);
    expect(r.checked).toBe(1);
    expect(ids(r.failures)).toEqual(["t1"]);
    expect(r.failures[0]!.message).toContain("$7.75 card fee on a debit card is not refunded after 19 days");
  });
  it("passes inside the 7 days", () => {
    expect(rule9(withDebitFee({ date_created: "2026-12-15T00:00:00Z" })).ok).toBe(true);
  });
  it("passes once at least the fee has been refunded", () => {
    expect(rule9(withDebitFee({ net_amount: "250.00" })).ok).toBe(true);
  });
  it("reads metadata stored as a string, and skips rows without the mark", () => {
    expect(rule9(withDebitFee({ metadata: JSON.stringify({ fee_on_debit: "1" }) })).ok).toBe(false);
    expect(rule9(clean()).checked).toBe(0);
  });
  it("reads the metadata and date the rule needs", () => {
    expect(booksReadSpecs("org").transactions.fields).toEqual(expect.arrayContaining(["metadata", "date_created"]));
  });
});

// Rule 21 (package 3.2, docs/spec-pay-link.md §10): a payment made from a pay
// link is booked to the household the link was for.
describe("rule 21: a pay link's payment is its household's", () => {
  const paid = (payLinks: BooksRows["payLinks"], over: Record<string, unknown> = {}) => {
    const rows = clean();
    rows.payLinks = payLinks;
    rows.transactions[0] = { ...rows.transactions[0]!, metadata: { paid_via: "pay_link", pay_link_id: "l1" }, ...over };
    return rows;
  };
  const rule21 = (rows: BooksRows) => checkBooks(rows, { mode: "test" }).rules.find((r) => r.rule === 21);

  it("passes a payment on the link's own household", () => {
    expect(rule21(paid([{ id: "l1", member: "ann" }]))).toMatchObject({ ok: true, checked: 1 });
    expect(rule21(paid([{ id: "l1", member: { id: "ann" } }], { metadata: JSON.stringify({ paid_via: "pay_link", pay_link_id: "l1" }) }))!.ok).toBe(true);
  });
  it("fails a missing link, another household's link, and money on another household", () => {
    expect(ids(rule21(paid([]))!.failures)).toContain("t1");
    expect(ids(rule21(paid([{ id: "l1", member: "ben" }]))!.failures)).toContain("t1");
    const stray = paid([{ id: "l1", member: "ann" }]);
    stray.allocations[0] = { ...stray.allocations[0]!, payment_request: "c3" };
    expect(rule21(stray)!.ok).toBe(false);
  });
  it("checks nothing for other payments, and is left out when the links were not read", () => {
    expect(rule21(paid([], { metadata: null }))!.checked).toBe(0);
    expect(rule21(paid([], { status: "pending" }))!.checked).toBe(0);
    expect(rule21(clean())?.checked ?? 0).toBe(0);
  });
  it("reads the links' households", () => {
    expect(booksReadSpecs("o").payLinks).toMatchObject({ collection: "pay_links", fields: ["id", "member"] });
  });
});

// Rule 22 (package 3.5, docs/spec-pay-link.md §10.1): every online payment
// booked since the build day came through its community's connected account.
describe("rule 22: every online payment came through its community's account", () => {
  const ACCT = "acct_oak";
  const withAccount = (md: unknown, date = "2026-12-14T10:00:00Z", account: string | null = ACCT) => {
    const rows = clean();
    rows.community = { stripe_connect_account_id: account };
    rows.transactions[0] = { ...rows.transactions[0]!, metadata: md, date_created: date };
    return rows;
  };
  const rule22 = (rows: BooksRows) => checkBooks(rows, { mode: "test" }).rules.find((r) => r.rule === 22)!;

  it("passes a payment charged on the community's account", () => {
    const r = rule22(withAccount({ connect_account_id: ACCT, charge_type: "direct" }));
    expect(r).toMatchObject({ ok: true, checked: 1 });
  });
  it("fails a payment charged on another account, or on none", () => {
    const other = rule22(withAccount({ connect_account_id: "acct_evil" }));
    expect(other.ok).toBe(false);
    expect(ids(other.failures)).toEqual(["t1"]);
    expect(other.failures[0]!.message).toBe("Payment pi_1: charged on account acct_evil, but the community's account is acct_oak");
    expect(rule22(withAccount({})).failures[0]!.message).toContain("charged on no connected account");
    expect(rule22(withAccount(JSON.stringify({ connect_account_id: ACCT }))).ok).toBe(true);
  });
  it("fails when the community has no account", () => {
    expect(rule22(withAccount({ connect_account_id: ACCT }, undefined, null)).failures[0]!.message).toContain("account is not set");
  });
  it("checks only payments booked from Stripe since the build day, and only succeeded ones", () => {
    expect(rule22(withAccount({}, "2026-12-12T23:59:59Z")).checked).toBe(0);
    const rows = withAccount({});
    rows.transactions[0] = { ...rows.transactions[0]!, status: "refunded" };
    expect(rule22(rows).checked).toBe(0);
    // A check recorded by hand (no intent) is not an online payment.
    const offline = withAccount({});
    offline.transactions[0] = { ...offline.transactions[0]!, stripe_payment_intent_id: null };
    expect(rule22(offline).checked).toBe(0);
    for (const ref of ["offline_1", "credit_1", "opening_1"]) {
      const booked = withAccount({});
      booked.transactions[0] = { ...booked.transactions[0]!, stripe_payment_intent_id: ref };
      expect(rule22(booked).checked).toBe(0);
    }
    expect(checkBooks(withAccount({}, "2026-12-12T00:00:00Z"), { mode: "test", accountRuleFrom: "2026-12-01" }).rules.find((r) => r.rule === 22)!.ok).toBe(false);
  });
  it("reads the community's account", () => {
    expect(booksReadSpecs("o").org.fields).toContain("stripe_connect_account_id");
  });
});

// Rule 20 (package 4.11, docs/spec-payments-desk.md §21.7): the opening holds.
// Books opened Jan 1 on $7,000 of statements: Operating $1,000, Reserve
// $5,000, $1,000 under review; then $200 of it moved to Reserve, approved.
function opened(): BooksRows {
  const rows = clean();
  rows.funds[1]!.opening_balance = "5200.00";
  rows.opening = {
    startDate: "2026-01-01",
    record: {
      id: "bo1", state: "open", statement_total: "7000.00", under_review_opening: "1000.00",
      statement_lines: [{ label: "Checking", endingCents: 700000, unclearedCents: 0, inTransitCents: 0 }],
      fund_lines: [{ fundId: "op", cents: 100000 }, { fundId: "res", cents: 500000 }],
      files: ["f1"],
    },
    adjustments: [{ id: "oa1", kind: "fund", fund: "res", amount: "200.00", status: "posted", document: "d1", posted_at: "2026-02-01T00:00:00Z" }],
    approvals: [{ id: "ap1", state: "approved", amount: "200.00", opening_adjustment: "oa1" }],
  };
  return rows;
}

describe("rule 20: the opening holds", () => {
  it("passes an opened community with an approved adjustment", () => {
    const r = checkBooks(opened(), { mode: "test" }).rules.find((x) => x.rule === 20)!;
    expect(r.failures).toEqual([]);
    expect(r.ok).toBe(true);
  });

  it("checks nothing before the books open", () => {
    expect(checkBooks(clean(), { mode: "test" }).rules.find((x) => x.rule === 20)!.checked).toBe(0);
  });

  it("catches a fund opening edited directly", () => {
    const rows = opened();
    rows.funds[1]!.opening_balance = "5300.00";
    const f = failureOf(rows, 20);
    expect(f.map((x) => x.message).join(" | ")).toMatch(/Reserve opens at \$5,300\.00, but its entered \$5,000\.00 and posted adjustments of \$200\.00 make \$5,200\.00/);
    expect(ids(f)).toContain("res");
  });

  it("catches an adjustment posted with no approval", () => {
    const rows = opened();
    rows.opening!.approvals = [];
    expect(ids(failureOf(rows, 20))).toContain("oa1");
  });

  it("catches an open charge due before the start", () => {
    const rows = opened();
    rows.charges.push({ id: "c9", title: "Old dues", status: "active", member: "ann", fund: "op", amount: "10.00", amount_paid: "0.00", amount_remaining: "10.00", due_date: "2025-12-01" });
    expect(ids(failureOf(rows, 20))).toContain("c9");
  });

  it("keeps a balance brought forward whole after a waiver lowered or canceled a charge (4.6)", () => {
    const rows = opened();
    rows.opening!.adjustments.push({ id: "bf1", kind: "owner", amount: "300.00", fees_amount: "0", member: "ann", status: "posted", document: "f1", approval: "ap3", posted_at: "2026-01-02T00:00:00Z" } as any);
    rows.opening!.approvals.push({ id: "ap3", state: "approved", amount: "300.00", opening_adjustment: "bf1" });
    const bf = (id: string, amount: string, status: string) =>
      ({ id, title: "Balance brought forward", status, member: "ann", fund: "op", amount, amount_paid: "0.00", amount_remaining: status === "canceled" ? "0.00" : amount, due_date: "2026-01-02", request_type: "balance_forward", source_id: "bf1" }) as any;
    rows.charges.push(bf("b1", "150.00", "active"), bf("b2", "100.00", "canceled"));
    const bfFailures = () => failureOf(rows, 20).filter((f) => /brought forward of/.test(f.message));
    expect(bfFailures()).toHaveLength(1);
    rows.waivers = [
      { charge: "b1", kind: "waive", state: "approved", amount: "50.00", decided_at: "2026-03-01T00:00:00Z" },
      { charge: "b2", kind: "waive", state: "approved", amount: null, decided_at: "2026-03-01T00:00:00Z" },
    ];
    expect(bfFailures()).toEqual([]);
  });

  it("keeps a balance brought forward whole after a payment plan cut or canceled it (spec-payment-plans §3.5)", () => {
    const rows = opened();
    rows.opening!.adjustments.push({ id: "bf1", kind: "owner", amount: "300.00", fees_amount: "0", member: "ann", status: "posted", document: "f1", approval: "ap3", posted_at: "2026-01-02T00:00:00Z" } as any);
    rows.opening!.approvals.push({ id: "ap3", state: "approved", amount: "300.00", opening_adjustment: "bf1" });
    const bf = (id: string, amount: string, status: string, paid: string) =>
      ({ id, title: "Balance brought forward", status, member: "ann", fund: "op", amount, amount_paid: paid, amount_remaining: "0.00", due_date: "2026-01-02", request_type: "balance_forward", source_id: "bf1", metadata: { plan: "p1" } }) as any;
    // b1 ($200.00, nothing paid) canceled at its amount; b2 ($100.00, $30.00 paid) cut by the $70.00 the plan moved.
    rows.charges.push(bf("b1", "200.00", "canceled", "0.00"), bf("b2", "30.00", "paid", "30.00"));
    const bfFailures = () => failureOf(rows, 20).filter((f) => /brought forward of/.test(f.message));
    expect(bfFailures()).toHaveLength(1);
    rows.plans = [{ id: "p1", status: "active", member: "ann", moved: [{ charge: "b1", cents: 20000, amount_before: 200 }, { charge: "b2", cents: 7000, amount_before: 100 }], approved_at: "2026-03-01T00:00:00Z" }];
    expect(bfFailures()).toEqual([]);
  });

  it("reads a balance brought forward's posting day on the community's clock, not UTC", () => {
    const withPosted = (postedAt: string) => {
      const rows = opened();
      rows.community = { ...(rows.community ?? {}), timezone: "America/New_York" } as any;
      rows.opening!.adjustments.push({ id: "bf2", kind: "owner", amount: "10.00", fees_amount: "0", member: "ann", status: "posted", document: "f1", approval: "ap4", posted_at: postedAt } as any);
      rows.opening!.approvals.push({ id: "ap4", state: "approved", amount: "10.00", opening_adjustment: "bf2" });
      rows.charges.push({ id: "c11", title: "Balance brought forward", status: "active", member: "ann", fund: "op", amount: "10.00", amount_paid: "0.00", amount_remaining: "10.00", due_date: "2026-12-13", request_type: "balance_forward", source_id: "bf2" } as any);
      return failureOf(rows, 20).filter((f) => /before it was posted/.test(f.message));
    };
    // 7:30 pm in New York on Dec 13 is Dec 14 in UTC: the same day, not late.
    expect(withPosted("2026-12-14T00:30:00Z")).toEqual([]);
    // 1 am in New York on Dec 14: posted the day after it fell due.
    expect(withPosted("2026-12-14T06:00:00Z").map((f) => f.message)).toEqual(["Balance brought forward is due 2026-12-13, before it was posted on 2026-12-14"]);
  });

  it("catches a balance brought forward with no posted adjustment behind it", () => {
    const rows = opened();
    rows.charges.push({ id: "c10", title: "Balance brought forward", status: "active", member: "ann", fund: "op", amount: "10.00", amount_paid: "0.00", amount_remaining: "10.00", due_date: "2026-02-01", request_type: "balance_forward", source_id: "nope" } as any);
    expect(ids(failureOf(rows, 20))).toContain("c10");
  });
});

describe("rule 20: a paid-ahead list (PB.A)", () => {
  // Two homes paid ahead, one approval for both; each posted as a credit memo.
  function batch(): BooksRows {
    const rows = opened();
    const items = [
      { adjustmentId: "pa1", memberId: "ann", unitId: "u1", cents: 42000 },
      { adjustmentId: "pa2", memberId: "ben", unitId: "u2", cents: 40000 },
    ];
    rows.opening!.adjustments.push(
      { id: "pa1", kind: "owner", amount: "-420.00", fees_amount: "0", member: "ann", status: "posted", document: "f1", approval: "ap2", posted_at: "2026-01-02T00:00:00Z" },
      { id: "pa2", kind: "owner", amount: "-400.00", fees_amount: "0", member: "ben", status: "posted", document: "f1", approval: "ap2", posted_at: "2026-01-02T00:00:00Z" },
    );
    rows.opening!.approvals.push({ id: "ap2", state: "approved", amount: "-820.00", opening_adjustment: "pa1", lines: { paidAhead: true, hold: true, items } });
    rows.transactions.push(
      { id: "tpa1", member: "ann", amount: "420.00", status: "succeeded", method: "credit_memo", stripe_payment_intent_id: "opening_pa1" } as any,
      { id: "tpa2", member: "ben", amount: "400.00", status: "succeeded", method: "credit_memo", stripe_payment_intent_id: "opening_pa2" } as any,
    );
    return rows;
  }

  it("traces each line to its item of the one approval", () => {
    expect(failureOf(batch(), 20)).toEqual([]);
  });

  it("catches a line whose item is missing, or items that do not add up to the approval", () => {
    const rows = batch();
    (rows.opening!.approvals[1]!.lines as any).items.pop();
    expect(ids(failureOf(rows, 20))).toContain("pa2");
    const other = batch();
    other.opening!.approvals[1]!.amount = "-800.00";
    expect(ids(failureOf(other, 20))).toEqual(expect.arrayContaining(["pa1", "pa2"]));
  });
});

describe("rule 20: funds made before the books opened", () => {
  it("opens a fund made after the start date but before opening day on the start, like the rest", () => {
    const rows = opened();
    rows.opening!.record!.opened_at = "2026-03-01T10:00:00Z";
    rows.funds.push({ id: "spa", name: "Spa", kind: "other", status: "active", opening_balance: "0.00", opening_balance_date: "2026-01-01", date_created: "2026-02-01" });
    expect(failureOf(rows, 20)).toEqual([]);
    rows.funds[rows.funds.length - 1]!.date_created = "2026-04-01";
    expect(ids(failureOf(rows, 20))).toContain("spa");
  });
});

// 4.4a: a credit approved by the board, applied to dues; a line refund of a card payment.
function withCreditAndRefund(): BooksRows {
  const rows = clean();
  // Ann: an approved $30 credit (credit_ap1), $30 of it applied to the reserve assessment.
  rows.charges = rows.charges.map((c) => (c.id === "c2" ? { ...c, amount_paid: "80.00", amount_remaining: "20.00" } : c));
  rows.transactions.push({ id: "t7", status: "succeeded", method: "credit_memo", member: "ann", amount: "30.00", net_amount: null, stripe_payment_intent_id: "credit_ap1", livemode: null });
  rows.allocations.push(
    { id: "a8", kind: "credit", amount: "30.00", date: "2026-12-01", transaction: { id: "t7", method: "credit_memo" } as never, payment_request: null, fund: "op", member: "ann" },
    { id: "a9", kind: "credit_applied", amount: "-30.00", date: "2026-12-01", transaction: { id: "t7", method: "credit_memo" } as never, payment_request: null, fund: "op", member: "ann" },
    { id: "a10", kind: "credit_applied", amount: "30.00", date: "2026-12-01", transaction: { id: "t7", method: "credit_memo" } as never, payment_request: "c2", fund: "res", member: "ann" },
  );
  // Ann's card payment t1 ($250 dues + $7.75 fee): $100 of the dues line and $3.10 of fee refunded in-app.
  rows.transactions = rows.transactions.map((t) => (t.id === "t1" ? { ...t, net_amount: "154.65", fee_refunded: "3.10" } : t));
  rows.charges = rows.charges.map((c) => (c.id === "c1" ? { ...c, status: "partially_paid", amount_paid: "150.00", amount_remaining: "100.00" } : c));
  rows.allocations.push({ id: "a11", kind: "refund", amount: "-100.00", date: "2026-12-02", transaction: "t1", payment_request: "c1", fund: "op", member: "ann", refund_ref: "refund:re_1" });
  rows.moneyApprovals = [
    { id: "ap1", kind: "credit", state: "approved", amount: "30.00", member: "ann", executed_at: "2026-12-01T10:00:00Z", execution: { transactionId: "t7" } },
    {
      id: "ap2", kind: "refund", state: "approved", amount: "103.10", transaction: "t1",
      lines: { lines: [{ chargeId: "c1", cents: 10000 }], feeCents: 310 }, executed_at: "2026-12-02T10:00:00Z", execution: { stripeRefundId: "re_1" },
    },
  ];
  return rows;
}

describe("rules 11 and 12: credits and refunds made here (4.4a)", () => {
  it("passes an approved credit applied to dues and an approved line refund", () => {
    const r = checkBooks(withCreditAndRefund(), { mode: "live" });
    expect(r.rules.filter((x) => !x.ok)).toEqual([]);
    expect(r.rules.find((x) => x.rule === 11)!.checked).toBe(1);
    expect(r.rules.find((x) => x.rule === 12)!.checked).toBe(2);
  });

  it("rule 1 reads fee_refunded: the fee given back ahead of the lines still adds up", () => {
    const t1 = withCreditAndRefund().transactions.find((t) => t.id === "t1")!;
    expect(heldByPayment(t1)).toMatchObject({ refundedCents: 10310, feeKeptCents: 465, allocExpectedCents: 15000 });
  });

  it("rule 11: a credit with no approval, or not the approved amount", () => {
    const none = withCreditAndRefund();
    none.moneyApprovals = none.moneyApprovals!.filter((a) => a.id !== "ap1");
    expect(failing(none, "live")).toEqual([11]);
    const more = withCreditAndRefund();
    more.moneyApprovals = more.moneyApprovals!.map((a) => (a.id === "ap1" ? { ...a, amount: "20.00" } : a));
    expect(failureOf(more, 11, "live")[0]!.message).toContain("the board approved $20.00");
    const rejected = withCreditAndRefund();
    rejected.moneyApprovals = rejected.moneyApprovals!.map((a) => (a.id === "ap1" ? { ...a, state: "rejected" } : a));
    expect(failing(rejected, "live")).toEqual([11]);
  });

  it("rule 12: a refund with no executed approval, a line over what was approved, a fee given back twice", () => {
    const none = withCreditAndRefund();
    none.moneyApprovals = none.moneyApprovals!.map((a) => (a.id === "ap2" ? { ...a, executed_at: null } : a));
    expect(failing(none, "live")).toEqual([12]);
    const over = withCreditAndRefund();
    over.moneyApprovals = over.moneyApprovals!.map((a) => (a.id === "ap2" ? { ...a, lines: { lines: [{ chargeId: "c1", cents: 5000 }], feeCents: 310 } } : a));
    expect(failureOf(over, 12, "live")[0]!.rows.map((x) => x.id)).toEqual(["c1", "a11"]);
    const fee = withCreditAndRefund();
    fee.transactions = fee.transactions.map((t) => (t.id === "t5" ? { ...t, fee_refunded: "4.00" } : t));
    expect(failureOf(fee, 12, "live").map((f) => f.message)).toEqual([expect.stringContaining("more than its $3.00 fee")]);
  });

  it("reads the approvals, the refund refs and fee_refunded", () => {
    const specs = booksReadSpecs("org1");
    expect(specs.moneyApprovals.filter).toMatchObject({ kind: { _in: ["credit", "refund"] } });
    expect(specs.allocations.fields).toContain("refund_ref");
    expect(specs.transactions.fields).toContain("fee_refunded");
  });
});

describe("rule 15: every money row has its home", () => {
  const homed = (): BooksRows => {
    const rows = clean();
    const m = String((rows.charges[0]!.member as any)?.id ?? rows.charges[0]!.member);
    for (const c of rows.charges) c.unit = "u1";
    for (const t of rows.transactions) t.unit = "u1";
    rows.links = [{ member_id: m, unit_id: "u1", member_type: "owner" }];
    return rows;
  };
  const rule = (rows: BooksRows) => checkBooks(rows, { mode: "test" }).rules.find((r) => r.rule === 15)!;

  it("passes when every row names its home, and is unused without homes", () => {
    expect(rule(homed()).failures).toEqual([]);
    expect(rule(homed()).checked).toBeGreaterThan(0);
    expect(rule(clean()).checked).toBe(0);
  });

  it("names a charge with no home, but not one QuickBooks made", () => {
    const rows = homed();
    rows.charges[0]!.unit = null;
    expect(ids(rule(rows).failures)).toContain(rows.charges[0]!.id);
    rows.charges[0]!.source = "quickbooks";
    expect(ids(rule(rows).failures)).not.toContain(rows.charges[0]!.id);
  });

  it("names a payment with the wrong home, or none when it paid one home's charges", () => {
    const paid = new Set(homed().allocations.filter((a) => a.kind === "payment").map((a) => String((a.transaction as any)?.id ?? a.transaction)));
    const wrong = homed();
    const t = wrong.transactions.find((x) => x.status === "succeeded" && paid.has(x.id))!;
    t.unit = "u2";
    expect(ids(rule(wrong).failures)).toContain(t.id);
    t.unit = null;
    expect(ids(rule(wrong).failures)).toContain(t.id);
  });
});

describe("rule 14: each Stripe payout's listing adds up (4.5a)", () => {
  const payout = {
    id: "po-row",
    stripe_payout_id: "po_1",
    amount: "238.40",
    automatic: true,
    items_read_at: "2026-12-12T10:00:00Z",
    gross: "257.75",
    fees: "8.35",
    refunds: "-11.00",
    other: "0.00",
    items: [{ type: "refund", amount: -11, cents: -1100, ref: "re_1", bt: "txn_r" }],
  };
  it("a whole payout passes; one not read yet is not checked", () => {
    const r = checkBooks({ ...clean(), payouts: [payout, { id: "later", amount: "5.00", automatic: true, items_read_at: null }] }, { mode: "live" }).rules.find((x) => x.rule === 14)!;
    expect(r).toMatchObject({ ok: true, checked: 1 });
  });
  it("names a payout Stripe's listing does not add up to", () => {
    const rows = { ...clean(), payouts: [{ ...payout, amount: "239.20" }] };
    // Rule 17 too: no row of ours is linked to this payout.
    expect(failing(rows, "live")).toEqual([14, 17]);
    const [f] = failureOf(rows, 14, "live");
    expect(f!.message).toContain("Payout po_1");
    expect(f!.rows).toEqual([{ collection: "stripe_payouts", id: "po-row" }]);
  });
  it("reads the payouts", () => {
    expect(booksReadSpecs("org").payouts).toMatchObject({ collection: "stripe_payouts", filter: { organization: { _eq: "org" } } });
    expect(booksReadSpecs("org").payouts.fields).toEqual(expect.arrayContaining(["items", "items_read_at", "gross", "fees", "refunds", "other", "automatic"]));
  });
});

describe("rule 16: money nobody has named holds nothing (4.8)", () => {
  const unnamed = { id: "u1", status: "succeeded", member: null, amount: "400.00", method: "check", unidentified: true, stripe_payment_intent_id: "offline_u1" };
  const withRow = (over: Record<string, unknown> = {}) => {
    const rows = clean();
    rows.transactions.push({ ...unnamed, ...over });
    return rows;
  };
  it("passes an unnamed check, which rule 1 skips", () => {
    expect(failing(withRow())).toEqual([]);
  });
  it("names an unnamed row with a household, allocations, or an online method", () => {
    expect(failureOf(withRow({ member: "ann" }), 16)[0]!.message).toContain("it has a household");
    const rows = withRow();
    rows.allocations.push({ id: "a16", kind: "credit", amount: "400.00", date: "2026-11-09", transaction: "u1", payment_request: null, fund: "op", member: "ann" });
    expect(ids(failureOf(rows, 16))).toEqual(["u1", "a16"]);
    expect(failureOf(withRow({ method: "online" }), 16)[0]!.message).toContain("outside the app");
  });
  it("passes one sent back before anyone named it, and names one refunded that still holds money", () => {
    expect(failing(withRow({ status: "refunded", net_amount: "0.00" }))).toEqual([]);
    expect(failureOf(withRow({ status: "refunded", net_amount: "400.00" }), 16)[0]!.message).toContain("it is refunded");
    expect(failureOf(withRow({ status: "refunded" }), 16)[0]!.message).toContain("it is refunded");
  });
  it("names a payment received outside the app with no household that is not marked unnamed", () => {
    expect(failureOf(withRow({ unidentified: false }), 16)[0]!.message).toContain("no household");
  });
  it("names an assigned payment with no allocations", () => {
    const f = failureOf(withRow({ unidentified: false, member: "ann", assigned_at: "2026-11-20T00:00:00Z" }), 16);
    expect(f[0]!.message).toContain("no allocations");
  });
});

describe("rule 17: each payout clears to the cent (4.8)", () => {
  const rowsWith = (amount: string) => {
    const rows = clean();
    rows.transactions[0]!.payout = "po-row";
    rows.bankAccounts = [{ id: "chk", name: "Checking", mask: "1234" }];
    rows.payouts = [{ id: "po-row", stripe_payout_id: "po_1", amount, bank_account: "chk", items_read_at: "2026-12-12T10:00:00Z", items: [] } as any];
    return rows;
  };
  const rule = (amount: string) => checkBooks(rowsWith(amount), { mode: "live" }).rules.find((x) => x.rule === 17)!;
  // t1: $257.75 less Stripe's $7.48 and the platform's $0.27.
  it("passes a payout that adds up", () => {
    expect(rule("250.00")).toMatchObject({ ok: true, checked: 1 });
  });
  it("names one that does not, with its account and the gap", () => {
    const f = rule("249.20").failures;
    expect(f[0]!.message).toBe("Payout po_1 to Checking ••1234: our books say $250.00, Stripe paid $249.20 (−$0.80)");
    expect(f[0]!.rows).toEqual([{ collection: "stripe_payouts", id: "po-row" }, { collection: "payment_transactions", id: "t1" }]);
  });
  it("reads what it needs", () => {
    const specs = booksReadSpecs("o");
    expect(specs.transactions.fields).toEqual(expect.arrayContaining(["unidentified", "assigned_at", "payout", "stripe_charge_id"]));
    expect(specs.bankAccounts).toMatchObject({ collection: "bank_accounts" });
  });
});

describe("rule 19: each month's bookkeeper's pack returns to zero (4.10)", () => {
  // t1 ($257.75, Stripe $7.48, platform $0.27) in a payout that arrived Nov 5; t2 (a $70 check) in a deposit closed Nov 9.
  const settled = (payoutAmount: string): BooksRows => {
    const rows = clean();
    rows.transactions[0]!.payout = "po-row";
    rows.transactions[1]!.deposit = "dep-1";
    rows.transactions[1]!.method = "check";
    rows.payouts = [{ id: "po-row", stripe_payout_id: "po_1", amount: payoutAmount, status: "paid", arrival_date: "2026-11-05", items_read_at: "2026-11-05T10:00:00Z", items: [] } as any];
    rows.deposits = [{ id: "dep-1", status: "closed", deposit_date: "2026-11-09" }];
    return rows;
  };
  const rule = (rows: BooksRows) => checkBooks(rows, { mode: "live" }).rules.find((x) => x.rule === 19)!;

  it("passes a month whose payout and deposit return to zero", () => {
    expect(rule(settled("250.00"))).toMatchObject({ ok: true, checked: 1 });
  });

  it("names a settlement whose rows do not make what reached the bank", () => {
    expect(rule(settled("249.20")).failures.map((f) => f.message)).toEqual(["2026-11 po_1: $249.20 settled, its rows make $250.00 (−$0.80)"]);
  });

  it("reads deposits and what the pack prints", () => {
    const specs = booksReadSpecs("o");
    expect(specs.deposits).toMatchObject({ collection: "payment_deposits" });
    expect(specs.transactions.fields).toEqual(expect.arrayContaining(["deposit", "received_on", "reference", "disputed"]));
    expect(specs.payouts.fields).toEqual(expect.arrayContaining(["status", "arrival_date"]));
  });
});

describe("rule 18: interest and late fees follow the rules (4.9a)", () => {
  // Ben's $100 December dues (c4), due Dec 1, unpaid: 18% from Dec 1; a greater-of late fee.
  const withLines = (over: { interest?: Record<string, unknown>; fee?: Record<string, unknown>; extra?: any[] } = {}): BooksRows => {
    const rows = clean();
    rows.community = { late_fee_kind: "greater_of", late_fee_amount: "25.00", late_fee_percent: "5.00", late_fee_cap: null, interest_rate_history: [{ from: "2026-01-01", rate: 18 }] };
    // Dec 2–31 on $100 at 18%: 10000 × 1800 × 30 / 3650000 = 147.9 → $1.48.
    rows.charges.push(
      { id: "i1", title: "Interest on Dues Dec, Dec 2–31", status: "active", member: "ben", fund: "op", amount: "1.48", amount_paid: "0.00", amount_remaining: "1.48", due_date: "2027-01-01", request_type: "interest", source: "interest", source_id: "c4", period_start: "2026-12-02", period_end: "2026-12-31", date_created: "2027-01-01T11:00:00Z", ...over.interest },
      { id: "f1", title: "Late fee", status: "active", member: "ben", fund: "op", amount: "25.00", amount_paid: "0.00", amount_remaining: "25.00", due_date: "2026-12-17", request_type: "late_fee", source: "late_fee", source_id: "c4", ...over.fee },
      { id: "k1", title: "Collection costs", status: "active", member: "ben", fund: "op", amount: "150.00", amount_paid: "0.00", amount_remaining: "150.00", due_date: "2026-12-05", request_type: "collection_cost", source: "manual" },
      ...(over.extra ?? []),
    );
    rows.charges.find((c) => c.id === "c4")!.request_type = "monthly_dues";
    return rows;
  };

  it("passes interest, late-fee and collection-cost lines made by the rules; rules 1–3 accept them", () => {
    expect(failing(withLines(), "live")).toEqual([]);
    expect(checkBooks(withLines(), { mode: "live" }).rules.find((r) => r.rule === 18)!.checked).toBe(2);
  });

  it("names an interest line whose amount the rows do not make", () => {
    expect(failureOf(withLines({ interest: { amount: "1.50", amount_remaining: "1.50" } }), 18).map((f) => f.message)).toEqual([
      '"Interest on Dues Dec, Dec 2–31": $1.50, but the rows make $1.48',
    ]);
  });

  it("counts only what was recorded before the line was posted", () => {
    const rows = withLines();
    // A check dated Dec 10 recorded after the line: the line stands as posted.
    rows.allocations.push({ id: "a9", kind: "payment", amount: "0.00", date: "2026-12-10", transaction: "t2", payment_request: "c4", fund: "op", member: "ben", date_created: "2027-01-02T00:00:00Z" });
    expect(failureOf(rows, 18)).toEqual([]);
  });

  it("works a line from the amount before a later waiver, and a line waived in part at what it was posted (4.6)", () => {
    const rows = withLines({ interest: { amount: "1.00", amount_remaining: "1.00" } });
    const dues = rows.charges.find((c) => c.id === "c4")!;
    Object.assign(dues, { amount: "60.00", amount_remaining: "60.00" });
    // Without the waivers the lowered rows read wrong.
    expect(failureOf(rows, 18)).toHaveLength(1);
    rows.waivers = [
      { charge: "c4", kind: "waive", state: "approved", amount: "40.00", decided_at: "2027-01-05T00:00:00Z" },
      { charge: "i1", kind: "waive", state: "approved", amount: "0.48", decided_at: "2027-01-05T00:00:00Z" },
    ];
    expect(failureOf(rows, 18)).toEqual([]);
  });

  it("names overlapping ranges and interest on a fee", () => {
    const overlap = withLines({ extra: [{ id: "i2", title: "Interest again", status: "active", member: "ben", amount: "0.05", amount_paid: "0.00", amount_remaining: "0.05", due_date: "2027-01-01", request_type: "interest", source: "interest", source_id: "c4", period_start: "2026-12-31", period_end: "2026-12-31" }] });
    expect(failureOf(overlap, 18).some((f) => /overlap/.test(f.message))).toBe(true);
    const onFee = withLines({ interest: { source_id: "f1" } });
    expect(failureOf(onFee, 18)[0]!.message).toMatch(/does not earn interest/);
  });

  it("names a greater-of late fee over the rule, and a late fee on collection costs", () => {
    expect(failureOf(withLines({ fee: { amount: "30.00", amount_remaining: "30.00" } }), 18)[0]!.message).toMatch(/more than the greater of the fee and its percent, \$25\.00/);
    expect(failureOf(withLines({ fee: { source_id: "k1" } }), 18)[0]!.message).toMatch(/never earns one/);
  });

  describe("each fee against the setting of its own day (4.12)", () => {
    // $25 flat until Dec 20, then $40 flat from Dec 20 (the setting now).
    const changed = (fees: Array<[string, string, string?]>) => {
      const rows = withLines();
      rows.charges = rows.charges.filter((c) => c.id !== "f1");
      rows.community = {
        ...rows.community,
        late_fee_kind: "flat",
        late_fee_amount: "40.00",
        late_fee_percent: null,
        late_fee_history: [
          { from: "2026-03-04", enabled: true, kind: "flat", amount: 25, percent: null, repeat: "monthly", cap: null, graceDays: 15 },
          { from: "2026-12-20", enabled: true, kind: "flat", amount: 40, percent: null, repeat: "monthly", cap: null, graceDays: 15 },
        ],
      };
      for (const [id, amount, due, source = "late_fee"] of fees.map(([a, b, c, d]) => [a, b, c, d] as const)) {
        rows.charges.push({ id, title: `Late fee ${id}`, status: "active", member: "ben", fund: "op", amount, amount_paid: "0.00", amount_remaining: amount, due_date: due, request_type: "late_fee", source, source_id: "c4" } as any);
      }
      return rows;
    };

    it("passes fees posted under the old setting after it changed", () => {
      expect(failureOf(changed([["f1", "25.00", "2026-12-17"], ["f2", "40.00", "2027-01-17"]]), 18)).toEqual([]);
    });

    it("fails a fee posted below the setting of its day, and one above it", () => {
      expect(failureOf(changed([["f1", "25.00", "2026-12-17"], ["f2", "25.00", "2027-01-17"]]), 18).map((f) => f.message)).toEqual([
        '"Late fee f2": $25.00 is less than the setting of 2027-01-17, $40.00',
      ]);
      expect(failureOf(changed([["f1", "40.00", "2026-12-17"]]), 18).map((f) => f.message)).toEqual([
        '"Late fee f1": $40.00 is more than the setting of 2026-12-17 allows, $25.00',
      ]);
    });

    it("lets the cap take the last fee down, and a waiver count at what was posted", () => {
      const capped = changed([["f1", "25.00", "2026-12-17"], ["f2", "15.00", "2027-01-17"]]);
      (capped.community!.late_fee_history as any[])[1].cap = 40;
      expect(failureOf(capped, 18)).toEqual([]);
      const waived = changed([["f1", "10.00", "2026-12-17"]]);
      waived.waivers = [{ charge: "f1", kind: "waive", state: "approved", amount: "15.00", decided_at: "2027-01-05T00:00:00Z" }];
      expect(failureOf(waived, 18)).toEqual([]);
    });

    it("leaves a fee entered by hand alone below the setting", () => {
      expect(failureOf(changed([["f1", "5.00", "2026-12-17", "manual"]]), 18)).toEqual([]);
    });

    it("reads the setting now when a community has no history", () => {
      const rows = changed([["f1", "40.00", "2026-12-17"]]);
      rows.community!.late_fee_history = null;
      expect(failureOf(rows, 18)).toEqual([]);
    });
  });
});
