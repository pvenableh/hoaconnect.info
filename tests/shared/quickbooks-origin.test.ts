/**
 * `originOf` (core/shared/quickbooks/origin.ts) and what an owner's balance
 * counts in B and C (core/shared/quickbooks/owner-view.ts;
 * docs/spec-quickbooks-push.md §2.4, §4.1).
 */
import { describe, expect, it } from "vitest";
import { originOf } from "#core/shared/quickbooks/origin";
import { countsInBalance, creditRowsFor, payableOnline, type OwnerView } from "#core/shared/quickbooks/owner-view";

const link = { push_from: "2027-01-01" };

describe("originOf", () => {
  it("the stored value wins", () => {
    expect(originOf({ origin: "app", source: "quickbooks" }, link)).toBe("app");
    expect(originOf({ origin: "quickbooks", day: "2027-02-01" }, link)).toBe("quickbooks");
  });
  it("quickbooks when source is quickbooks or the intent id starts qbo_", () => {
    expect(originOf({ source: "quickbooks", day: "2027-02-01" }, link)).toBe("quickbooks");
    expect(originOf({ stripe_payment_intent_id: "qbo_9130_Payment_250", received_on: "2027-02-01" }, link)).toBe("quickbooks");
  });
  it("app when dated on or after push_from, by day, received_on or date_created", () => {
    expect(originOf({ source: "schedule", day: "2027-01-01" }, link)).toBe("app");
    expect(originOf({ stripe_payment_intent_id: "pi_1", received_on: "2027-01-02" }, link)).toBe("app");
    expect(originOf({ date_created: "2027-03-04T10:00:00Z" }, link)).toBe("app");
  });
  it("null before push_from, or with no push_from", () => {
    expect(originOf({ source: "schedule", day: "2026-12-31" }, link)).toBeNull();
    expect(originOf({ source: "schedule", day: "2027-02-01" }, { push_from: null })).toBeNull();
    expect(originOf({ source: "schedule", day: "2027-02-01" }, null)).toBeNull();
    expect(originOf({ source: "schedule" }, link)).toBeNull();
  });
});

describe("owner balance, B and C", () => {
  const copied = { source: "quickbooks", qbo_id: "130" };
  const ours = { source: "schedule", qbo_id: null };
  const mirrorCredit = { refund_ref: "qbo:9130:Payment:250:v1", transaction: "t-mirror" };
  const oldCredit = { refund_ref: null, transaction: { stripe_payment_intent_id: "pi_old", date_created: "2026-11-02T00:00:00Z" } };
  // An online payment of ours, not yet stamped: no origin, dated after push_from.
  const unstamped = { refund_ref: null, transaction: { stripe_payment_intent_id: "pi_new", origin: null, date_created: "2027-01-15T12:00:00Z" } };
  const stamped = { refund_ref: null, transaction: { stripe_payment_intent_id: "pi_new2", origin: "app", received_on: "2027-01-20" } };
  const asId = { refund_ref: null, transaction: "t-new" };

  const B: OwnerView = { mode: "app_leads", link };
  const C: OwnerView = { mode: "quickbooks_leads", link, onlineOn: true };

  it("B: the app's own books, everything counts and any charge is payable", () => {
    expect(countsInBalance(B, ours)).toBe(true);
    expect(countsInBalance(B, copied)).toBe(true);
    expect(creditRowsFor(B, [mirrorCredit, oldCredit, unstamped])).toHaveLength(3);
    expect(payableOnline(B, ours)).toBe(true);
  });

  it("C: copied charges count, the app's from before are listed and not counted", () => {
    expect(countsInBalance(C, copied)).toBe(true);
    expect(countsInBalance(C, { source: "schedule", origin: "quickbooks" })).toBe(true);
    expect(countsInBalance(C, ours)).toBe(false);
  });

  it("C: credits are the mirror's, or from a payment of ours since push_from, stamped or not", () => {
    expect(creditRowsFor(C, [mirrorCredit, oldCredit, unstamped, stamped, asId])).toEqual([mirrorCredit, unstamped, stamped]);
  });

  it("C: a copied charge with a qbo_id is payable online when a method is on and writing started", () => {
    expect(payableOnline(C, copied)).toBe(true);
    expect(payableOnline(C, { source: "quickbooks", qbo_id: null })).toBe(false);
    expect(payableOnline(C, ours)).toBe(false);
    expect(payableOnline({ ...C, onlineOn: false }, copied)).toBe(false);
    expect(payableOnline({ ...C, link: { push_from: null } }, copied)).toBe(false);
  });

  it("flag off: the boolean behaves exactly as before", () => {
    // leads = true
    expect(countsInBalance(true, copied)).toBe(true);
    expect(countsInBalance(true, ours)).toBe(false);
    expect(creditRowsFor(true, [mirrorCredit, oldCredit, unstamped])).toEqual([mirrorCredit]);
    expect(payableOnline(true, copied)).toBe(false);
    expect(payableOnline(true, ours)).toBe(false);
    // leads = false
    expect(countsInBalance(false, ours)).toBe(true);
    expect(creditRowsFor(false, [mirrorCredit, oldCredit])).toHaveLength(2);
    expect(payableOnline(false, ours)).toBe(true);
    expect(payableOnline(false, copied)).toBe(false);
  });

  it("no link in force: as without QuickBooks", () => {
    const none: OwnerView = { mode: null, link: null };
    expect(countsInBalance(none, ours)).toBe(true);
    expect(payableOnline(none, copied)).toBe(false);
  });
});
