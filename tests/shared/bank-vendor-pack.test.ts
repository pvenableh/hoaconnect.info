/**
 * The vendor pack (docs/spec-bank-learner.md §4). Every payee here is made up or generic.
 */
import { describe, expect, it } from "vitest";
import { EXPENSE_CATEGORY_KEYS } from "#core/shared/finance/categories";
import { VENDOR_PACK, packCategory, packFact } from "#core/shared/bank/vendor-pack";
import { payeeKey } from "#core/shared/bank/payee-key";
import { suggestLines } from "#core/shared/bank/row-lines";

describe("vendor pack", () => {
  it("uses only real expense category keys, and keys that are already in key form", () => {
    for (const e of VENDOR_PACK) {
      expect(EXPENSE_CATEGORY_KEYS).toContain(e.category);
      expect(e.match.key).toBe(e.match.key.toLowerCase().trim());
    }
  });

  it("matches whole words and the longest entry wins", () => {
    expect(packCategory("duke energy")).toBe("utilities");
    expect(packCategory("duke energy carolinas")).toBe("utilities");
    expect(packCategory("duke energyx")).toBeNull();
    expect(packCategory("")).toBeNull();
  });

  it("returns nothing for the merchants left out", () => {
    for (const name of ["AMAZON MKTPL*AB12", "THE HOME DEPOT 1234", "LOWES #0042", "WALMART", "COSTCO WHSE", "TARGET 0011", "PAYPAL *SOMEONE", "VENMO PAYMENT", "SQ *CORNER CAFE", "APPLE.COM/BILL", "MICROSOFT*365", "GOOGLE *ADS4455667788", "INTUIT *QBooks"]) {
      expect(packFact({ name, amount: -50 }), name).toBeNull();
    }
  });

  it("answers money out only, never a person rail", () => {
    expect(packFact({ name: "ORKIN PEST CONTROL 0042", amount: -80 })).toEqual({ category: "maintenance" });
    expect(packFact({ name: "ORKIN PEST CONTROL 0042", amount: 80 })).toBeNull();
    expect(packFact({ name: "ZELLE PAYMENT TO ORKIN", amount: -80 })).toBeNull();
  });

  it("is a suggestion, never strong, and never beats memory", () => {
    const key = payeeKey({ name: "ORKIN PEST CONTROL 0042" });
    const [hit] = suggestLines({ amountCents: -8000 }, { pack: packFact({ name: "ORKIN PEST CONTROL 0042", amount: -80, payeeKey: key }) });
    expect(hit).toMatchObject({ kind: "expense", category: "maintenance", suggestedFrom: "pack" });
    expect((hit as any).strength).not.toBe("strong");
    const [mem] = suggestLines({ amountCents: -8000 }, {
      pack: { category: "maintenance" },
      memory: { direction: "out", kind: "expense", category: "landscaping", strength: "suggest", label: "x" } as any,
    });
    expect(mem).toMatchObject({ category: "landscaping", suggestedFrom: "same_payee" });
  });
});
