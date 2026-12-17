/**
 * The fee estimate (docs/spec-payout-clarity.md §7.1, package 2.2): priced from
 * the dues schedule, from the assumed mix, and from a year of history; and the
 * budget line it starts (§7.2).
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_PAY_MIX, currentPayerCents, duesInstallments, feeEstimate, feeEstimateSentence, payMixOf, wholeDollarsUp, type MixTransaction } from "#core/shared/billing/fee-estimate";
import { DEFAULT_FEE_SETTINGS } from "#core/shared/billing/fee-settings";
import { startFromLines } from "#core/shared/finance/budget";

const community = { ...DEFAULT_FEE_SETTINGS, payer: "community" as const };
/** Ten homes at $300 a month. */
const installments = Array.from({ length: 10 }, () => ({ cents: 30_000, perYear: 12 }));

let n = 0;
const tx = (over: Partial<MixTransaction> = {}): MixTransaction => {
  n += 1;
  return { id: `tx-${n}`, status: "succeeded", method: null, amount: "300.00", stripe_payment_intent_id: `pi_${n}`, stripe_charge_id: `ch_${n}`, stripe_payment_method: "card", ...over };
};

describe("feeEstimate", () => {
  it("from the schedule: each way to pay, by its share", () => {
    const e = feeEstimate({ fee: community, communityState: null, installments, mix: { bank: 0.5, credit: 0.5, debit: 0, offline: 0 } });
    // $300: bank 0.8% = $2.40; card 2.9% + 30¢ = $9.00. Owner-paid: the $9.00 card fee is 26¢ short of the cost on $309.
    expect(e).toEqual({ communityPays: 120 * (120 + 450), ownerPays: 120 * 13, duesYear: 120 * 30_000, basis: "schedule" });
  });

  it("an owner-paid community still covers debit cards", () => {
    const e = feeEstimate({ fee: DEFAULT_FEE_SETTINGS, communityState: null, installments, mix: { bank: 0, credit: 0, debit: 1, offline: 0 } });
    expect(e.ownerPays).toBe(120 * 900);
  });

  it("assumed: the default mix, and says so", () => {
    const { mix, assumed } = payMixOf([tx(), tx()], community);
    expect({ mix, assumed }).toEqual({ mix: DEFAULT_PAY_MIX, assumed: true });
    const e = feeEstimate({ fee: community, communityState: null, installments, mix, assumedMix: assumed });
    expect(e.basis).toBe("assumed");
    expect(e.communityPays).toBe(120 * (120 + 180 + 90));
  });

  it("history: the covered figure stands for whoever pays now, the other stays the model", () => {
    const args = { communityState: null, installments, mix: DEFAULT_PAY_MIX, trailing: { coveredCents: 47_950, months: 12 } };
    const owner = feeEstimate({ fee: DEFAULT_FEE_SETTINGS, ...args });
    expect(owner).toMatchObject({ ownerPays: 47_950, basis: "history" });
    expect(owner.communityPays).toBe(feeEstimate({ fee: DEFAULT_FEE_SETTINGS, communityState: null, installments, mix: DEFAULT_PAY_MIX }).communityPays);
    expect(feeEstimate({ fee: community, ...args }).communityPays).toBe(47_950);
    expect(feeEstimate({ fee: community, ...args, trailing: { coveredCents: 1, months: 11 } }).basis).toBe("schedule");
    expect(currentPayerCents(owner, DEFAULT_FEE_SETTINGS)).toBe(47_950);
    expect(wholeDollarsUp(47_950)).toBe(480);
    expect(feeEstimateSentence(480, "history")).toBe("About $480 a year: what the association covered in online payment fees over the last twelve months.");
  });
});

describe("payMixOf", () => {
  it("reads bank, credit, debit and offline", () => {
    const rows = [
      ...Array.from({ length: 5 }, () => tx({ stripe_payment_method: "us_bank_account" })),
      ...Array.from({ length: 3 }, () => tx({ convenience_fee: "9.00", metadata: { quote_version: "1" } })),
      ...Array.from({ length: 2 }, () => tx({ convenience_fee: "0.00", metadata: { quote_version: "1" } })),
      ...Array.from({ length: 10 }, () => tx({ method: "check", stripe_payment_intent_id: null })),
    ];
    expect(payMixOf(rows, DEFAULT_FEE_SETTINGS)).toEqual({ mix: { bank: 0.25, credit: 0.15, debit: 0.1, offline: 0.5 }, assumed: false });
  });
});

describe("duesInstallments", () => {
  const units = [
    { id: "a", duesRateCents: 10_000, weight: 1 },
    { id: "b", duesRateCents: 20_000, weight: 3 },
  ];
  const row = (over: Record<string, unknown>) => ({ id: "s1", title: "Dues", amount: 300, frequency: "monthly" as const, cadence: "monthly" as const, split_method: "equal", start_date: "2026-01-01", status: "active" as const, ...over });

  it("one payment per home per charge, per-fund rows together", () => {
    const got = duesInstallments([row({ schedule_group: "g" }), row({ id: "s2", schedule_group: "g", amount: 50 })], units, "2026-12-17");
    expect(got).toEqual([{ cents: 35_000, perYear: 12 }, { cents: 35_000, perYear: 12 }]);
  });

  it("unit rates, percentage interest, semiannual, and an ended schedule", () => {
    expect(duesInstallments([row({ split_method: "unit_rate", cadence: "quarterly" })], units, "2026-12-17")).toEqual([{ cents: 30_000, perYear: 4 }, { cents: 60_000, perYear: 4 }]);
    expect(duesInstallments([row({ split_method: "percent_interest", amount: 1000, cadence: "semiannual" })], units, "2026-12-17")).toEqual([{ cents: 25_000, perYear: 2 }, { cents: 75_000, perYear: 2 }]);
    expect(duesInstallments([row({ end_date: "2026-01-31" })], units, "2026-12-17")).toEqual([]);
  });
});

describe("the budget's bank fees line (§7.2)", () => {
  const actuals = { incomeByType: [], byCategory: [{ category: "bank_fees", total: 15 }, { category: "insurance", total: 100 }] };
  it("blank: the estimate, rounded up to the dollar", () => {
    expect(startFromLines("blank", { bankFeesCents: 47_950 })).toEqual([{ kind: "expense", category: "bank_fees", amount: 480, months: null }]);
    expect(startFromLines("blank", { bankFeesCents: 0 })).toEqual([]);
  });
  it("actuals: typed fees plus the estimate", () => {
    expect(startFromLines("actuals", { actuals, bankFeesCents: 47_950 }).find((l) => l.category === "bank_fees")?.amount).toBe(495);
  });
  it("last year's budget: the board's line, kept", () => {
    const previous = [{ kind: "expense", category: "bank_fees", amount: 60 }];
    expect(startFromLines("budget", { previous, bankFeesCents: 47_950 })[0]?.amount).toBe(60);
  });
});
