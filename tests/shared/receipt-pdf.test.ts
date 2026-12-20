import { describe, expect, it } from "vitest";
import { buildReceiptDoc, receiptNumber, type ReceiptInput } from "#core/shared/reporting/receipt-pdf";

const base: ReceiptInput = {
  orgName: "Oak Court",
  transactionId: "1a2b3c4d-0000-4000-8000-000000000000",
  date: "2026-12-01",
  paidBy: "Ann Lee",
  method: "Visa ••4242",
  lines: [
    { what: "December dues", fund: "Operating", cents: 32000 },
    { what: "Reserve contribution", fund: "Reserve savings", cents: 8000 },
    { what: "Roof assessment", fund: "Reserve savings", cents: 25000 },
  ],
  feeCents: 300,
  totalCents: 65300,
  currency: (v) => `$${v.toFixed(2)}`,
  fdate: (d) => d,
};
const rows = (i: Partial<ReceiptInput> = {}) => buildReceiptDoc({ ...base, ...i });
const detail = (doc: ReturnType<typeof rows>, label: string) => doc.tables[0]!.body.find((r) => r[0] === label)?.[1];

describe("buildReceiptDoc", () => {
  it("lists each line and the processing fee on its own, with the total", () => {
    const doc = rows();
    expect(doc.tables[1]!.head).toEqual(["What", "Fund", "Amount"]);
    expect(doc.tables[1]!.body).toEqual([
      ["December dues", "Operating", "$320.00"],
      ["Reserve contribution", "Reserve savings", "$80.00"],
      ["Roof assessment", "Reserve savings", "$250.00"],
      ["Processing fee", "", "$3.00"],
    ]);
    expect(doc.tables[1]!.foot).toEqual(["Total", "", "$653.00"]);
    // The title carries the number; the details do not repeat it.
    expect(detail(doc, "Receipt number")).toBeUndefined();
    expect(doc.tables[0]!.body.map((r) => r[0])).toEqual(["Date paid", "Paid by", "Method"]);
    expect(detail(doc, "Method")).toBe("Visa ••4242");
    expect(doc.filename).toBe("receipt-oak-court-2026-12-01.pdf");
    expect(doc.notice).toBeNull();
    expect(doc).toMatchObject({ kind: "Receipt", showAddress: true, title: "Receipt R-1A2B3C4D", subtitle: "" });
  });

  it("names a bank and a check as they are, and says a pending one is on its way", () => {
    expect(detail(rows({ method: "Chase ••6789" }), "Method")).toBe("Chase ••6789");
    expect(detail(rows({ method: "Check 1042", feeCents: 0 }), "Method")).toBe("Check 1042");
    const pending = rows({ pending: true });
    expect(pending.notes).toContain("On its way — not yet received.");
    expect(detail(pending, "Date sent")).toBe("2026-12-01");
  });

  it("says who a representative paid for", () => {
    expect(detail(rows({ paidBy: "Rita Ruiz", forName: "Jane Smith" }), "Paid by")).toBe("Rita Ruiz for Jane Smith");
  });

  it("shows credit used the same day, a unit column only when lines name one, and test mode", () => {
    const doc = rows({ creditCents: 4000, testMode: true, lines: [{ unit: "Unit 4B", what: "Dues", fund: "Operating", cents: 65000 }] });
    expect(doc.notes).toContain("Covered by your credit $40.00");
    expect(doc.tables[1]!.head).toEqual(["Unit", "What", "Fund", "Amount"]);
    expect(doc.tables[1]!.numeric).toEqual([3]);
    expect(doc.notice).toBe("Test mode: no real money moved.");
  });

  it("numbers a receipt from the transaction id", () => {
    expect(receiptNumber("abcdef12-3456")).toBe("R-ABCDEF12");
  });
});
