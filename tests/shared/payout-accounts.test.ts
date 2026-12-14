/**
 * Payout accounts, the pure rules (docs/spec-fund-routing.md §4.1, §5,
 * package 6.2a): Stripe's bank status in our words, the fields we keep (never
 * a number), when an account may be removed, and when routed payouts may be
 * turned on or off (from `planRoutes`, not re-derived).
 */
import { describe, it, expect } from "vitest";
import {
  isUsdBankAccount,
  payoutAccountFieldsOf,
  payoutAccountLabel,
  distinctPayoutLabels,
  removalRefusal,
  routingOffRefusal,
  routingOnRefusal,
  statusOfStripeBank,
} from "#core/shared/funds/payout-accounts";

const OP = "f-op";
const RES = "f-res";
const ROOF = "f-roof";

describe("Stripe's bank account in our row", () => {
  it("reads new, validated and verified as in use; refused ones as failing", () => {
    expect(statusOfStripeBank("new")).toBe("active");
    expect(statusOfStripeBank("validated")).toBe("active");
    expect(statusOfStripeBank("verified")).toBe("active");
    expect(statusOfStripeBank("verification_failed")).toBe("failing");
    expect(statusOfStripeBank("errored")).toBe("failing");
    expect(statusOfStripeBank(null)).toBe("pending");
  });

  it("keeps last 4, bank name, default and status, never more", () => {
    const fields = payoutAccountFieldsOf({
      id: "ba_1",
      object: "bank_account",
      last4: "6789",
      bank_name: "Truist",
      default_for_currency: true,
      status: "errored",
      // What a sloppy caller might pass along: never kept.
      ...({ routing_number: "110000000", account_number: "000123456789", fingerprint: "fp" } as object),
    });
    expect(fields).toEqual({
      stripe_external_account_id: "ba_1",
      last4: "6789",
      bank_name: "Truist",
      is_default: true,
      status: "failing",
      failure_message: "The bank refused the last payout to this account.",
    });
  });

  it("only USD bank accounts are payout accounts", () => {
    expect(isUsdBankAccount({ object: "bank_account", currency: "usd" })).toBe(true);
    expect(isUsdBankAccount({ object: "bank_account", currency: "cad" })).toBe(false);
    expect(isUsdBankAccount({ object: "card", currency: "usd" })).toBe(false);
  });

  it("names an account in plain words", () => {
    expect(payoutAccountLabel({ last4: "6789", bank_name: "Truist" }, "Reserve savings")).toBe("Reserve savings ••6789 (Truist)");
    expect(payoutAccountLabel({ last4: "4321" })).toBe("Bank account ••4321");
  });
});

describe("removing", () => {
  const acc = { id: "pa-1", status: "active", is_default: false };
  it("never the default, never a removed one", () => {
    expect(removalRefusal({ account: { ...acc, is_default: true }, mappedFundIds: [], owedCents: 0 })).toBe("default");
    expect(removalRefusal({ account: { ...acc, status: "removed" }, mappedFundIds: [], owedCents: 0 })).toBe("removed");
  });
  it("not while a fund maps to it or anything (either way) is owed to it", () => {
    expect(removalRefusal({ account: acc, mappedFundIds: [RES], owedCents: 0 })).toBe("mapped");
    expect(removalRefusal({ account: acc, mappedFundIds: [RES], owedCents: 10667 })).toBe("owed");
    expect(removalRefusal({ account: acc, mappedFundIds: [], owedCents: -500 })).toBe("owed");
    expect(removalRefusal({ account: acc, mappedFundIds: [], owedCents: 0 })).toBeNull();
  });
});

describe("turning routed payouts on", () => {
  const accounts = [
    { id: "pa-def", isDefault: true, status: "active" },
    { id: "pa-sav", isDefault: false, status: "active" },
  ];
  const funds = (over: Partial<Record<string, string | null>> = {}) => [
    { id: OP, kind: "operating", status: "active", payoutAccountId: over[OP] ?? null },
    { id: RES, kind: "reserve", status: "active", payoutAccountId: over[RES] === undefined ? "pa-sav" : over[RES] },
  ];

  it("passes when every active fund has an active account (Operating on the default)", () => {
    expect(routingOnRefusal({ operatingFundId: OP, funds: funds(), accounts })).toBeNull();
  });

  it("refuses an unmapped active fund — planRoutes' own unmapped list", () => {
    expect(routingOnRefusal({ operatingFundId: OP, funds: funds({ [RES]: null }), accounts })).toEqual({ code: "unmapped_fund", fundIds: [RES] });
  });

  it("a closed fund needs no account; a fund mapped to a removed account is unmapped", () => {
    const withClosed = [...funds(), { id: ROOF, kind: "special_assessment", status: "closed", payoutAccountId: null }];
    expect(routingOnRefusal({ operatingFundId: OP, funds: withClosed, accounts })).toBeNull();
    const removed = accounts.map((a) => (a.id === "pa-sav" ? { ...a, status: "removed" } : a));
    expect(routingOnRefusal({ operatingFundId: OP, funds: funds(), accounts: removed })?.code).toBe("unmapped_fund");
  });

  it("refuses an account not in use, and no default", () => {
    const pending = accounts.map((a) => (a.id === "pa-sav" ? { ...a, status: "pending" } : a));
    expect(routingOnRefusal({ operatingFundId: OP, funds: funds(), accounts: pending })).toEqual({ code: "account_not_active", fundIds: [RES] });
    const failingDefault = accounts.map((a) => (a.isDefault ? { ...a, status: "failing" } : a));
    expect(routingOnRefusal({ operatingFundId: OP, funds: funds(), accounts: failingDefault })).toEqual({ code: "account_not_active", fundIds: [OP] });
    const noDefault = accounts.map((a) => ({ ...a, isDefault: false }));
    expect(routingOnRefusal({ operatingFundId: OP, funds: funds({ [OP]: "pa-sav" }), accounts: noDefault })).toEqual({ code: "no_default_account" });
  });
});

describe("turning routed payouts off", () => {
  const base = {
    operatingFundId: OP,
    funds: [
      { id: OP, kind: "operating", status: "active", payoutAccountId: null },
      { id: RES, kind: "reserve", status: "active", payoutAccountId: "pa-sav" },
    ],
    accounts: [
      { id: "pa-def", isDefault: true, status: "active" },
      { id: "pa-sav", isDefault: false, status: "active" },
    ],
    payments: [{ id: "p1", availableOn: "2026-12-05", convenienceFeeCents: 0, stripeFeeCents: 0, platformFeeCents: 0 }],
    allocations: [
      { paymentId: "p1", fundId: OP, kind: "payment", cents: 42666, date: "2026-12-02" },
      { paymentId: "p1", fundId: RES, kind: "payment", cents: 10667, date: "2026-12-02" },
    ],
    availableCents: 0,
    today: "2026-12-08",
  };
  it("refuses while available money is owed; passes once it is sent; nothing before routing", () => {
    expect(routingOffRefusal(base)).toEqual({ code: "still_owed", cents: 53333 });
    const sent = [
      { accountId: "pa-def", status: "paid", lines: [{ fundId: OP, cents: 42666 }] },
      { accountId: "pa-sav", status: "paid", lines: [{ fundId: RES, cents: 10667 }] },
    ];
    expect(routingOffRefusal({ ...base, sent })).toBeNull();
    expect(routingOffRefusal({ ...base, sent: [{ ...sent[0]!, status: "failed" }, sent[1]!] })).toEqual({ code: "still_owed", cents: 42666 });
    expect(routingOffRefusal(null)).toBeNull();
  });
});

describe("distinctPayoutLabels (6.5: two banks that read the same)", () => {
  it("leaves distinct labels alone and tells alike ones apart: default, then the day added, then the order", () => {
    const same = "Bank account ••6789 (STRIPE TEST BANK)";
    const out = distinctPayoutLabels([
      { id: "a", label: same, isDefault: true, dateCreated: "2026-12-01T10:00:00Z" },
      { id: "b", label: same, isDefault: false, dateCreated: "2026-12-14T10:00:00Z" },
      { id: "c", label: "Bank account ••4321 (Truist)", isDefault: false, dateCreated: "2026-12-14T10:00:00Z" },
    ]);
    // The shared bank name is dropped so the part that differs survives a narrow picker.
    expect(out.get("a")).toBe("Bank account ••6789 · default");
    expect(out.get("b")).toBe("Bank account ••6789 · added Dec 14");
    expect(out.get("c")).toBe("Bank account ••4321 (Truist)");
    const twins = distinctPayoutLabels([
      { id: "x", label: same, dateCreated: "2026-12-14T09:00:00Z" },
      { id: "y", label: same, dateCreated: "2026-12-14T11:00:00Z" },
    ]);
    expect(twins.get("x")).toBe("Bank account ••6789 · added Dec 14 #1");
    expect(twins.get("y")).toBe("Bank account ••6789 · added Dec 14 #2");
    expect(new Set(twins.values()).size).toBe(2);
  });
});
