// The one dues intent builder (docs/spec-pay-link.md §3.3, D-108, S8).
import { describe, expect, it } from "vitest";
import { buildDuesIntent, type DuesIntentInput } from "#core/server/utils/dues-intent";
import { feeSettingsOf } from "#core/shared/billing/fee-settings";
import type { PayContext } from "#core/server/utils/pay-quote";
import type { Quote } from "#core/shared/billing/quote";

const ORG = "11111111-1111-4111-8111-111111111111";
const MEMBER = "22222222-2222-4222-8222-222222222222";
const LINK = "44444444-4444-4444-8444-444444444444";
const C1 = "33333333-3333-4333-8333-333333333333";

const ctx: PayContext = {
  charges: [{ id: C1, fundId: "op", remainingCents: 25000, dueDate: "2026-12-01", requestType: "dues", createdAt: null, title: "December dues", source: null }],
  chargeUnits: { [C1]: "unit-1" },
  heldCreditCents: 0,
  order: "due_date_then_type",
  fee: feeSettingsOf({}),
  state: "OR",
  operatingFundId: "op",
  connectAccountId: "acct_org",
  connectChargesEnabled: true,
};

const q: Quote = {
  lines: [{ chargeId: C1, fundId: "op", title: "December dues", cents: 25000, kind: "charge" as any, owesCents: 25000 }],
  creditUsedCents: 0,
  subtotalCents: 25000,
  feeCents: 300,
  absorbedFeeCents: 0,
  totalCents: 25300,
  stripeCostEstimateCents: 80,
  applicationFeeCents: 220,
  associationNetCents: 25000,
  feeReason: "owner_pays",
};

const base: Omit<DuesIntentInput, "payer" | "idempotencyExtra"> = {
  orgId: ORG,
  memberId: MEMBER,
  ctx,
  quote: q,
  chargeIds: [C1],
  method: "us_bank_account",
  sheetId: "55555555-5555-4555-8555-555555555555",
  currency: "usd",
  statementDescriptor: "HOA Connect",
  now: Date.UTC(2026, 11, 13),
};

const member = buildDuesIntent({ ...base, payer: { kind: "member", callerId: MEMBER, paidBy: {} }, receiptEmail: "owner@example.com", idempotencyExtra: "m" });
const link = buildDuesIntent({ ...base, payer: { kind: "pay_link", linkId: LINK, receiptTo: "extra@example.com" }, idempotencyExtra: "l" });

describe("buildDuesIntent", () => {
  it("makes the same metadata on both paths, except who paid", () => {
    const strip = (md: Record<string, string>) => {
      const { paid_via: _v, pay_link_id: _l, receipt_to: _r, paid_by_member_id: _m, paid_by_name: _n, ...rest } = md;
      return rest;
    };
    expect(strip(link.options.metadata as Record<string, string>)).toEqual(strip(member.options.metadata as Record<string, string>));
    expect(link.options.metadata).toMatchObject({ paid_via: "pay_link", pay_link_id: LINK, receipt_to: "extra@example.com" });
    expect(Object.keys(link.options.metadata!).filter((k) => k.startsWith("paid_by"))).toEqual([]);
  });

  it("is a direct charge on the community's account with the same fee on both paths", () => {
    for (const p of [member, link]) {
      expect(p.connected).toEqual({ stripeAccount: "acct_org" });
      expect(p.options.amount).toBe(25300);
      expect(p.options.application_fee_amount).toBe(220);
      expect(p.options).not.toHaveProperty("transfer_data");
      expect(p.options.metadata).toMatchObject({ organization_id: ORG, member_id: MEMBER, charge_ids: C1, connect_account_id: "acct_org", charge_type: "direct", unit_id: "unit-1", app: expect.any(String) });
    }
  });

  it("never sets Stripe's receipt_email, a customer or saving on a link", () => {
    expect(link.options).not.toHaveProperty("receipt_email");
    expect(link.options).not.toHaveProperty("customer");
    expect(link.options).not.toHaveProperty("setup_future_usage");
    expect(member.options.receipt_email).toBe("owner@example.com");
  });

  it("keys the two paths apart through the extra, with the same shape", () => {
    expect(member.idempotencyKey).toMatch(new RegExp(`^pay:${ORG}:${MEMBER}:[0-9a-f]{40}:\\d+$`));
    expect(link.idempotencyKey).toMatch(new RegExp(`^pay:${ORG}:${MEMBER}:[0-9a-f]{40}:\\d+$`));
    expect(link.idempotencyKey).not.toBe(member.idempotencyKey);
  });

  it("names a representative on the member path", () => {
    const rep = buildDuesIntent({ ...base, payer: { kind: "member", callerId: "rep", paidBy: { paid_by_member_id: "rep", paid_by_name: "Pat Rep" } }, idempotencyExtra: "m" });
    expect(rep.options.metadata).toMatchObject({ paid_by_member_id: "rep", paid_by_name: "Pat Rep" });
    expect(rep.options.metadata).not.toHaveProperty("paid_via");
  });
});
