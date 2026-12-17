// The server's price for an online payment (docs/spec-payments-exact.md §1.1, §1.4).
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { ORDER_RULES } from "#core/shared/funds/allocate";
import {
  QuoteError,
  bankFeeRise,
  cardCostOnTotalCents,
  directChargeApplicationFeeCents,
  estimateStripeCostCents,
  quote,
  type QuoteCharge,
  type QuoteInput,
} from "#core/shared/billing/quote";
import { DEFAULT_FEE_SETTINGS, feeSettingsOf } from "#core/shared/billing/fee-settings";
import { stateCode, stateDisallowsFee, SURCHARGE_RULES } from "#core/shared/billing/surcharge-rules";

const charge = (id: string, cents: number, over: Partial<QuoteCharge> = {}): QuoteCharge => ({
  id,
  fundId: null,
  remainingCents: cents,
  dueDate: "2026-12-01",
  requestType: "dues",
  createdAt: "2026-11-01T00:00:00Z",
  title: `Charge ${id}`,
  source: null,
  ...over,
});

const DUES = charge("dues", 25000, { fundId: "op" });
const ROOF = charge("roof", 40000, { fundId: "reserve", dueDate: "2026-11-15", requestType: "special_assessment", title: "Roof assessment" });
const LATE = charge("late", 2500, { fundId: "op", dueDate: "2026-12-01", requestType: "late_fee" });
const QBO = charge("qbo", 10000, { source: "quickbooks" });

const base = (over: Partial<QuoteInput> = {}): QuoteInput => ({
  charges: [DUES, ROOF, LATE, QBO],
  chargeIds: ["dues"],
  heldCreditCents: 0,
  method: "us_bank_account",
  fee: DEFAULT_FEE_SETTINGS,
  order: "due_date_then_type",
  operatingFundId: "op",
  ...over,
});

const code = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (e) {
    return e instanceof QuoteError ? e.code : `not a QuoteError: ${(e as Error).message}`;
  }
  return undefined;
};

describe("Stripe cost estimate", () => {
  it("bank is 0.8% capped at $5.00", () => {
    expect(estimateStripeCostCents("us_bank_account", 25000)).toBe(200);
    expect(estimateStripeCostCents("us_bank_account", 37500)).toBe(300);
    expect(estimateStripeCostCents("us_bank_account", 100000)).toBe(500);
  });
  it("card is 2.9% + 30¢, half-up", () => {
    expect(estimateStripeCostCents("card", 10000)).toBe(320);
    expect(estimateStripeCostCents("card", 1050)).toBe(60); // 30.45 → 30, + 30
    expect(estimateStripeCostCents("card", 1052)).toBe(61); // 30.508 → 31, + 30
  });
  it("the card cost on its own total is a fixed point", () => {
    const f = cardCostOnTotalCents(1_000_000);
    expect(estimateStripeCostCents("card", 1_000_000 + f)).toBe(f);
  });
});

describe("what is paid", () => {
  it("one charge in full, bank: $3.00 flat on top", () => {
    const q = quote(base());
    expect(q.lines).toEqual([{ chargeId: "dues", fundId: "op", title: "Charge dues", cents: 25000, kind: "charge", owesCents: 25000 }]);
    expect(q).toMatchObject({ subtotalCents: 25000, feeCents: 300, totalCents: 25300, feeReason: "owner_pays", creditUsedCents: 0 });
  });

  it("several charges across funds, in the community's order", () => {
    const q = quote(base({ chargeIds: ["late", "dues", "roof"] }));
    expect(q.lines.map((l) => [l.chargeId, l.fundId, l.cents])).toEqual([
      ["roof", "reserve", 40000],
      ["dues", "op", 25000],
      ["late", "op", 2500],
    ]);
    expect(q.subtotalCents).toBe(67500);
    expect(q.totalCents).toBe(68000); // the bank fee follows Stripe's cost to its $5.00 cap
  });

  it("a partial amount fills oldest due first", () => {
    const q = quote(base({ chargeIds: ["dues", "roof"], amountCents: 50000 }));
    expect(q.lines.map((l) => [l.chargeId, l.cents])).toEqual([
      ["roof", 40000],
      ["dues", 10000],
    ]);
    expect(q.subtotalCents).toBe(50000);
  });

  it("a charge with no fund lands in Operating", () => {
    const q = quote(base({ charges: [charge("x", 1000)], chargeIds: ["x"] }));
    expect(q.lines[0]!.fundId).toBe("op");
  });

  it("a ticked id twice counts once", () => {
    expect(quote(base({ chargeIds: ["dues", "dues"] })).subtotalCents).toBe(25000);
  });
});

describe("held credit", () => {
  it("covers part: the owner is asked only for the rest", () => {
    const q = quote(base({ charges: [DUES], heldCreditCents: 5000 }));
    expect(q.creditUsedCents).toBe(5000);
    expect(q.subtotalCents).toBe(20000);
    expect(q.lines[0]!.cents).toBe(20000);
  });

  it("spreads in the community's order across all open charges, as the worker will", () => {
    // Credit goes to the roof (due first) before the ticked dues.
    const q = quote(base({ heldCreditCents: 45000 }));
    expect(q.creditUsedCents).toBe(5000);
    expect(q.subtotalCents).toBe(20000);
  });

  it("covers all: nothing due", () => {
    expect(code(() => quote(base({ charges: [DUES], heldCreditCents: 25000 })))).toBe("nothing_due");
  });

  it("a partial amount may not pass what credit leaves", () => {
    expect(code(() => quote(base({ charges: [DUES], heldCreditCents: 5000, amountCents: 20001 })))).toBe("over_balance");
  });
});

describe("refusals", () => {
  it("a charge that is not in the member's open charges", () => {
    expect(code(() => quote(base({ chargeIds: ["dues", "someone-elses"] })))).toBe("foreign_charge");
  });
  it("a QuickBooks charge", () => {
    expect(code(() => quote(base({ chargeIds: ["qbo"] })))).toBe("quickbooks_charge");
  });
  it("no charges", () => {
    expect(code(() => quote(base({ chargeIds: [] })))).toBe("nothing_due");
  });
  it("an amount over what the charges owe (no overpaying online)", () => {
    expect(code(() => quote(base({ amountCents: 25001 })))).toBe("over_balance");
  });
  it("an amount under 50¢, or not whole cents", () => {
    expect(code(() => quote(base({ amountCents: 49 })))).toBe("below_minimum");
    expect(code(() => quote(base({ amountCents: 100.5 })))).toBe("below_minimum");
  });
  it("a total under Stripe's minimum", () => {
    const tiny = charge("tiny", 30);
    expect(code(() => quote(base({ charges: [tiny], chargeIds: ["tiny"], fee: { ...DEFAULT_FEE_SETTINGS, payer: "community" } })))).toBe("below_minimum");
  });
});

describe("the fee", () => {
  it("card vs bank: 3% vs $3.00 flat", () => {
    const card = quote(base({ method: "card", cardFunding: "credit" }));
    expect(card).toMatchObject({ feeCents: 750, totalCents: 25750, feeReason: "owner_pays" });
    const bank = quote(base());
    expect(bank).toMatchObject({ feeCents: 300, totalCents: 25300 });
  });

  it("card fee is capped at Stripe's cost on the total", () => {
    // 3% of $5,000 = $150; Stripe's cost on $5,000 + fee ≈ $149.79: the cap wins.
    const big = charge("big", 500_000);
    const q = quote(base({ charges: [big], chargeIds: ["big"], method: "card" }));
    expect(q.feeCents).toBeLessThan(15000);
    expect(q.feeCents).toBe(estimateStripeCostCents("card", q.totalCents));
    // The platform keeps nothing; the association gets all the dues.
    expect(q.applicationFeeCents).toBe(0);
    expect(q.associationNetCents).toBe(500_000);
  });

  it("card below the crossover: 3% is under cost, so the gap comes off the association", () => {
    const q = quote(base({ method: "card" }));
    // fee 750, cost on 25750 = 747 + 30 = 777
    expect(q.stripeCostEstimateCents).toBe(777);
    expect(q.applicationFeeCents).toBe(0);
    expect(q.absorbedFeeCents).toBe(27);
    expect(q.associationNetCents).toBe(25000 - 27);
  });

  it("bank: the platform keeps the fee less Stripe's cost; over $372.63 the owner's fee follows Stripe's cost", () => {
    const small = quote(base());
    expect(small).toMatchObject({ stripeCostEstimateCents: 202, applicationFeeCents: 98, absorbedFeeCents: 0, associationNetCents: 25000 });
    const big = quote(base({ charges: [charge("big", 100_000)], chargeIds: ["big"] }));
    expect(big).toMatchObject({ feeCents: 500, stripeCostEstimateCents: 500, applicationFeeCents: 0, absorbedFeeCents: 0, associationNetCents: 100_000 });
  });

  describe("the owner's bank fee is $3.00 or Stripe's cost, whichever is more (spec-payout-clarity §8.2)", () => {
    const bankAt = (dues: number, fee = DEFAULT_FEE_SETTINGS) => quote(base({ charges: [charge("d", dues)], chargeIds: ["d"], fee }));
    it.each([
      [37_262, 300, 37_562],
      [37_263, 301, 37_564],
      [37_500, 302, 37_802],
      [37_600, 303, 37_903],
      [62_500, 500, 63_000],
      [200_000, 500, 200_500],
    ])("dues %i¢: fee %i¢, total %i¢, Stripe's cost the fee, the association the dues", (dues, fee, total) => {
      const q = bankAt(dues);
      expect(q).toMatchObject({ feeCents: fee, totalCents: total, stripeCostEstimateCents: fee, absorbedFeeCents: 0, applicationFeeCents: 0, associationNetCents: dues });
    });
    it("with 50¢ over cost, $625 pays $5.50 and the platform keeps 50¢", () => {
      const q = bankAt(62_500, { ...DEFAULT_FEE_SETTINGS, bankOverCostCents: 50 });
      expect(q).toMatchObject({ feeCents: 550, totalCents: 63_050, stripeCostEstimateCents: 500, applicationFeeCents: 50, absorbedFeeCents: 0, associationNetCents: 62_500 });
    });
    it("below the break the platform keeps $3.00 less Stripe's cost", () => {
      expect(bankAt(37_262)).toMatchObject({ applicationFeeCents: 0 });
      expect(bankAt(10_000)).toMatchObject({ feeCents: 300, stripeCostEstimateCents: 82, applicationFeeCents: 218 });
    });
    it("the rule waits on the owner paying: the community, a ban and a zero fee are unchanged", () => {
      expect(bankAt(62_500, { ...DEFAULT_FEE_SETTINGS, payer: "community" })).toMatchObject({ feeCents: 0, absorbedFeeCents: 500 });
      expect(quote(base({ charges: [charge("d", 62_500)], chargeIds: ["d"], communityState: "CT" }))).toMatchObject({ feeCents: 0, feeReason: "state_disallows" });
      expect(bankAt(62_500, { ...DEFAULT_FEE_SETTINGS, bankFlatCents: 0 })).toMatchObject({ feeCents: 0, feeReason: "none" });
    });
    it("bankFeeRise names where it starts and how high it goes", () => {
      expect(bankFeeRise(DEFAULT_FEE_SETTINGS)).toEqual({ fromCents: 37_263, upToCents: 500 });
      expect(bankFeeRise({ ...DEFAULT_FEE_SETTINGS, bankOverCostCents: 50 })?.upToCents).toBe(550);
      expect(bankFeeRise({ ...DEFAULT_FEE_SETTINGS, bankFlatCents: 0 })).toBeNull();
      expect(bankFeeRise({ ...DEFAULT_FEE_SETTINGS, bankFlatCents: 500 })).toBeNull();
    });
  });

  it("community absorbs: no fee; the association bears Stripe's cost", () => {
    const q = quote(base({ fee: { ...DEFAULT_FEE_SETTINGS, payer: "community" }, method: "card" }));
    expect(q).toMatchObject({ feeCents: 0, totalCents: 25000, feeReason: "community_pays" });
    expect(q.absorbedFeeCents).toBe(estimateStripeCostCents("card", 25000));
    expect(q.applicationFeeCents).toBe(0);
    expect(q.associationNetCents).toBe(25000 - q.absorbedFeeCents);
  });

  it("debit and prepaid cards are not surcharged", () => {
    for (const cardFunding of ["debit", "prepaid"] as const) {
      const q = quote(base({ method: "card", cardFunding }));
      expect(q).toMatchObject({ feeCents: 0, totalCents: 25000, feeReason: "card_not_surchargeable", absorbedFeeCents: 755 });
    }
  });

  it("unknown funding is priced as credit (re-priced at confirm)", () => {
    expect(quote(base({ method: "card", cardFunding: "unknown" })).feeCents).toBe(750);
  });

  it("a banned state: no card fee in CA, no fee at all in CT, bank too", () => {
    expect(quote(base({ method: "card", communityState: "CA" }))).toMatchObject({ feeCents: 0, feeReason: "state_disallows" });
    expect(quote(base({ communityState: "CA" }))).toMatchObject({ feeCents: 300, feeReason: "owner_pays" });
    expect(quote(base({ method: "card", communityState: "Connecticut" }))).toMatchObject({ feeCents: 0, feeReason: "state_disallows" });
    expect(quote(base({ communityState: "ct" }))).toMatchObject({ feeCents: 0, feeReason: "state_disallows", absorbedFeeCents: 200 });
  });

  it("a settings fee of zero is no fee", () => {
    expect(quote(base({ fee: { ...DEFAULT_FEE_SETTINGS, bankFlatCents: 0 } }))).toMatchObject({ feeCents: 0, feeReason: "none" });
  });

  it("autopay direct charges keep only the fee less Stripe's cost", () => {
    expect(directChargeApplicationFeeCents(quote(base()))).toBe(98);
    expect(directChargeApplicationFeeCents(quote(base({ method: "card" })))).toBe(0);
  });
});

describe("surcharge rules", () => {
  it("reads codes and names", () => {
    expect(stateCode(" new york ")).toBe("NY");
    expect(stateCode("tx")).toBe("TX");
    expect(stateCode("")).toBeNull();
  });
  it("covers what each state bans", () => {
    expect(stateDisallowsFee("NY", "card", "debit")).toBe(true);
    expect(stateDisallowsFee("NY", "us_bank_account")).toBe(false);
    expect(stateDisallowsFee("TX", "card", "credit")).toBe(false);
    expect(stateDisallowsFee("TX", "card", "debit")).toBe(true);
    expect(stateDisallowsFee("MN", "card", "credit")).toBe(false);
    expect(stateDisallowsFee("CT", "us_bank_account")).toBe(true);
    expect(stateDisallowsFee(null, "card")).toBe(false);
  });
  it("every entry is unconfirmed until its statute is read", () => {
    expect(Object.values(SURCHARGE_RULES).every((r) => r.confirmed === false && r.cite)).toBe(true);
  });
});

describe("fee settings", () => {
  it("null and missing fields read as the platform default", () => {
    expect(feeSettingsOf(null)).toEqual(DEFAULT_FEE_SETTINGS);
    expect(feeSettingsOf({ convenience_fee_payer: "community", convenience_fee_bank_cents: 250, convenience_fee_card_bps: null })).toEqual({
      payer: "community",
      bankFlatCents: 250,
      cardPercentBps: 300,
      bankOverCostCents: 0,
    });
  });
});

// docs/spec-payments-owner.md §2.8: the lines are planPayment's, what the booking pays.
describe("lines from planPayment", () => {
  it("each line says its kind and what its charge owes after credit", () => {
    const q = quote(base({ chargeIds: ["dues", "late", "roof"], amountCents: 50000 }));
    expect(q.lines.map((l) => [l.chargeId, l.cents, l.kind, l.owesCents])).toEqual([
      ["roof", 40000, "charge", 40000],
      ["dues", 10000, "charge", 25000],
    ]);
  });

  it.each(["due_date_then_type", "due_date_only", "fees_last"] as const)("held credit and a partial amount under %s: A $60, B $40", (order) => {
    const a = charge("a", 10000, { dueDate: "2026-11-01" });
    const b = charge("b", 10000, { dueDate: "2026-12-01" });
    const q = quote(base({ charges: [a, b], chargeIds: ["a", "b"], heldCreditCents: 4000, amountCents: 10000, order }));
    expect(q.lines.map((l) => [l.chargeId, l.cents, l.owesCents])).toEqual([
      ["a", 6000, 6000],
      ["b", 4000, 10000],
    ]);
  });

  describe("an order that pins fees (test only, D-61)", () => {
    beforeEach(() => {
      ORDER_RULES.fees_last.pinned = ["late_fee"];
    });
    afterEach(() => {
      ORDER_RULES.fees_last.pinned = [];
    });
    it("refuses ids that leave an open pinned line out, unless it is on its way", () => {
      expect(code(() => quote(base({ order: "fees_last" })))).toBe("pinned_missing");
      expect(code(() => quote(base({ order: "fees_last", chargeIds: ["dues", "late"] })))).toBeUndefined();
      expect(code(() => quote(base({ order: "fees_last", unpayableIds: new Set(["late"]) })))).toBeUndefined();
    });
  });
});
