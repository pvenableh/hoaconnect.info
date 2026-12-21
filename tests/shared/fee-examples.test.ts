import { describe, expect, it } from "vitest";
import { feeExamplesOf, onlineFeeLine, ownerPaysWords } from "#core/shared/payments/fee-examples";
import { feeSettingsOf } from "#core/shared/billing/fee-settings";

const fee = feeSettingsOf({});

describe("the online fee in words", () => {
  it("Florida: an owner pays the bank fee only, and never reads $0.00 by card or a 3% card fee", () => {
    const e = feeExamplesOf(fee, null, "FL");
    expect(ownerPaysWords(e)).toBe("On a $350.00 bill: $3.00 by bank, added to what they pay. Your community pays the card fee.");
    expect(onlineFeeLine(e, "owner")).toBe("Owners pay $3.00 by bank on a $350.00 bill");
  });

  it("says both fees where a card fee is allowed", () => {
    const e = { billCents: 35_000, bankCents: 300, cardCents: 1_045 };
    expect(ownerPaysWords(e)).toBe("On a $350.00 bill: $3.00 by bank, $10.45 by card, added to what they pay.");
    expect(onlineFeeLine(e, "owner")).toBe("Owners pay $3.00 by bank, $10.45 by card on a $350.00 bill");
    expect(onlineFeeLine(e, "owner_card")).toBe("Owners pay $10.45 by card on a $350.00 bill");
  });

  it("says the community pays when it does", () => {
    expect(onlineFeeLine({ billCents: 35_000, bankCents: 300, cardCents: 1_045 }, "community")).toBe("Your community pays the fee");
    expect(ownerPaysWords({ billCents: 35_000, bankCents: 0, cardCents: 0 })).toMatch(/none is set/);
  });
});
