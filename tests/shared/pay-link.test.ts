import { describe, expect, it } from "vitest";
import { billsOf, type BillCharge } from "#core/shared/billing/bills";
import {
  canResend,
  cardPausedFor,
  linkAmountFloorCents,
  payLinkBalance,
  payLinkGate,
  toPayLinkBill,
  type PayLinkBillInput,
} from "#core/shared/billing/pay-link";
import type { Quote } from "#core/shared/billing/quote";

const now = new Date("2026-12-13T12:00:00.000Z");
const exp = Math.floor(now.getTime() / 1000) + 30 * 86_400;
const row = { revoked_at: null, expires_at: new Date(exp * 1000).toISOString() };

const charge = (over: Partial<BillCharge>): BillCharge => ({
  id: "c1",
  title: "December dues",
  requestType: "monthly_dues",
  fundId: "op",
  fundName: "Operating",
  unitId: "u1",
  unitLabel: "Unit 201",
  dueDate: "2026-12-01",
  remainingCents: 32000,
  creditCoversCents: 0,
  status: "active",
  payable: true,
  onItsWay: false,
  ...over,
});

const quote = (total: number): Quote => ({
  lines: [{ chargeId: "c1", fundId: "op", title: "December dues", cents: 32000, kind: "charge" as any, owesCents: 32000 }],
  creditUsedCents: 0,
  subtotalCents: 32000,
  feeCents: total - 32000,
  absorbedFeeCents: 0,
  totalCents: total,
  stripeCostEstimateCents: 100,
  applicationFeeCents: 200,
  associationNetCents: 31900,
  feeReason: "owner_pays",
});

function input(): PayLinkBillInput {
  const book = billsOf([charge({}), charge({ id: "c2", title: "Roof assessment", requestType: "assessment", fundId: "res", fundName: "Reserve", dueDate: "2027-01-15", remainingCents: 25000 })], {
    today: "2026-12-13",
    payerKey: "self",
    order: "due_date_then_type",
    creditCents: 0,
    home: { id: "u1", label: "Unit 201" },
  });
  return {
    community: { name: "Oak Court HOA", logoUrl: null, accent: "#336699", slug: "oak-court" },
    testMode: true,
    units: ["Unit 201"],
    book,
    fundNames: new Map([["c1", "Operating"], ["c2", "Reserve"]]),
    balance: { postedCents: 57000, onItsWayCents: 0, creditCents: 0, leftCents: 57000 },
    quotes: { us_bank_account: quote(32300), card: quote(32960) },
    feeFree: { us_bank_account: false, card: false },
    cardPercentBps: 300,
    cardPaused: false,
    otherWays: "Check to the HOA",
    connectAccountId: "acct_1",
    livemode: false,
    receiptOnFile: true,
    hasAccount: false,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

/** Every key path of a JSON value: arrays collapse to `[]`. */
function keyPaths(v: unknown, at = ""): string[] {
  if (Array.isArray(v)) return [...new Set([`${at}[]`, ...v.flatMap((x) => keyPaths(x, `${at}[]`))])];
  if (v && typeof v === "object") return Object.entries(v).flatMap(([k, x]) => [`${at}${at ? "." : ""}${k}`, ...keyPaths(x, `${at}${at ? "." : ""}${k}`)]);
  return [];
}

describe("toPayLinkBill (§3.6)", () => {
  it("answers exactly the allowlisted keys, recursively", () => {
    const keys = keyPaths(toPayLinkBill(input())).sort();
    expect(keys).toEqual(
      [
        "community", "community.name", "community.logoUrl", "community.accent", "community.slug",
        "testMode", "units", "units[]",
        "bills", "bills[]", "bills[].key", "bills[].title", "bills[].unitLabel", "bills[].dueDate", "bills[].state", "bills[].ticked",
        "bills[].lines", "bills[].lines[]", "bills[].lines[].chargeId", "bills[].lines[].title", "bills[].lines[].fundName", "bills[].lines[].cents", "bills[].lines[].payable",
        "balance", "balance.postedCents", "balance.onItsWayCents", "balance.creditCents", "balance.leftCents",
        "quotes", "quotes.us_bank_account", "quotes.us_bank_account.subtotalCents", "quotes.us_bank_account.creditUsedCents", "quotes.us_bank_account.feeCents", "quotes.us_bank_account.totalCents",
        "quotes.card", "quotes.card.subtotalCents", "quotes.card.creditUsedCents", "quotes.card.feeCents", "quotes.card.totalCents",
        "feeFree", "feeFree.us_bank_account", "feeFree.card",
        "cardPercentBps", "cardPaused", "otherWays", "connectAccountId", "livemode", "receiptOnFile", "hasAccount", "expiresAt",
      ].sort(),
    );
  });

  it("drops anything extra a caller passes in", () => {
    const i = input() as any;
    i.community.email = "owner@example.com";
    i.memberId = "m1";
    i.book.groups[0].bills[0].payerKey = "jane@example.com";
    const json = JSON.stringify(toPayLinkBill(i));
    expect(json).not.toContain("owner@example.com");
    expect(json).not.toContain("jane@example.com");
    expect(json).not.toContain("memberId");
    expect(json).not.toContain("payerKey");
  });

  it("groups the bill, ticks what is due, and leaves the upcoming bill unticked", () => {
    const bill = toPayLinkBill(input());
    expect(bill.bills.map((b) => [b.title, b.state, b.ticked])).toEqual([
      ["December dues", "overdue", true],
      ["Roof assessment", "upcoming", false],
    ]);
    expect(bill.bills[1]!.lines).toEqual([{ chargeId: "c2", title: "Roof assessment", fundName: "Reserve", cents: 25000, payable: true }]);
    expect(bill.quotes.us_bank_account).toEqual({ subtotalCents: 32000, creditUsedCents: 0, feeCents: 300, totalCents: 32300 });
  });
});

describe("payLinkGate (§3.4 rows 3–6, in order)", () => {
  const gate = (over: Partial<Parameters<typeof payLinkGate>[0]>) => payLinkGate({ row, tokenExp: exp, modules: {}, now, ...over });
  it("passes a live link in a community that takes payments", () => {
    expect(gate({})).toBeNull();
  });
  it("refuses no row and a revoked row alike (D-111), told apart only in the log", () => {
    expect(gate({ row: null })).toEqual({ statusCode: 404, reason: "invalid", log: "unknown" });
    expect(gate({ row: { ...row, revoked_at: "2026-12-01T00:00:00Z" } })).toEqual({ statusCode: 404, reason: "invalid", log: "revoked" });
  });
  it("refuses a token whose expiry disagrees with the row's", () => {
    expect(gate({ tokenExp: exp + 1 })).toMatchObject({ statusCode: 404, reason: "invalid", log: "malformed_expiry" });
  });
  it("refuses an expired row with 410", () => {
    expect(gate({ now: new Date(exp * 1000) })).toMatchObject({ statusCode: 410, reason: "expired" });
  });
  it("refuses a switched-off community before the module check", () => {
    expect(gate({ modules: { pay_links: false, payments: false } })).toMatchObject({ statusCode: 410, reason: "links_off" });
  });
  it("refuses Records level and payments off as module_off", () => {
    expect(gate({ modules: { payments: false } })).toMatchObject({ statusCode: 404, reason: "module_off" });
    expect(gate({ modules: { finance_level: "records" } })).toMatchObject({ statusCode: 404, reason: "module_off" });
  });
  it("revocation wins over the switch: a revoked link is invalid even when links are off", () => {
    expect(gate({ row: { ...row, revoked_at: "2026-12-01T00:00:00Z" }, modules: { pay_links: false } })).toMatchObject({ reason: "invalid" });
  });
});

describe("canResend (§2.6)", () => {
  it("offers a resend for an unrevoked link expired under 365 days ago", () => {
    expect(canResend({ revoked_at: null, expires_at: "2026-12-01T00:00:00Z" }, now)).toBe(true);
    expect(canResend({ revoked_at: null, expires_at: "2025-12-01T00:00:00Z" }, now)).toBe(false);
    expect(canResend({ revoked_at: "2026-12-02T00:00:00Z", expires_at: "2026-12-01T00:00:00Z" }, now)).toBe(false);
    expect(canResend(null, now)).toBe(false);
  });
});

describe("card testing (D-110)", () => {
  it("floors a different amount at $10 or the smallest line, capped at what is due", () => {
    expect(linkAmountFloorCents([32000, 25000], 57000)).toBe(25000);
    expect(linkAmountFloorCents([500, 32000], 32500)).toBe(1000);
    expect(linkAmountFloorCents([500], 500)).toBe(500);
    expect(linkAmountFloorCents([], 0)).toBe(0);
  });
  it("pauses cards after three failures in 24 hours", () => {
    const at = (h: number) => ({ at: new Date(now.getTime() - h * 3_600_000).toISOString() });
    expect(cardPausedFor([at(1), at(2)], now)).toBe(false);
    expect(cardPausedFor([at(1), at(2), at(3)], now)).toBe(true);
    expect(cardPausedFor([at(1), at(2), at(25)], now)).toBe(false);
    expect(cardPausedFor(null, now)).toBe(false);
    expect(cardPausedFor([{ at: "nonsense" }, at(1), at(1)], now)).toBe(false);
  });
});

describe("payLinkBalance", () => {
  it("is posted, on its way, credit and what is left", () => {
    expect(payLinkBalance([{ id: "a", remainingCents: 30000 }, { id: "b", remainingCents: 10000 }], new Set(["b"]), 5000)).toEqual({
      postedCents: 40000,
      onItsWayCents: 10000,
      creditCents: 5000,
      leftCents: 25000,
    });
  });
});
