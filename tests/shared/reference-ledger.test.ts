/** A reference ledger from the old system (PB.7a, docs/spec-past-books.md §8.4). */
import { describe, expect, it } from "vitest";
import { matchReferenceHomes, parseReferenceLedger, referenceDate } from "#core/shared/bank/reference-ledger";

describe("parseReferenceLedger", () => {
  it("reads a header in any order, money in any common form, dates in three forms", () => {
    const text = [
      "Date,Unit,Description,Charge,Payment",
      "01/01/2026,Unit 4B,Monthly dues,$400.00,",
      "2026-01-05,4B,Payment - thank you,,\"1,200.00\"",
      "2/1/26,#7,Roof assessment,1200,0",
      "Total,,,,",
    ].join("\n");
    const p = parseReferenceLedger(text);
    expect(p.problems).toEqual([]);
    expect(p.rows).toEqual([
      { line: 2, home: "Unit 4B", date: "2026-01-01", description: "Monthly dues", chargedCents: 40_000, paidCents: 0 },
      { line: 3, home: "4B", date: "2026-01-05", description: "Payment - thank you", chargedCents: 0, paidCents: 120_000 },
      { line: 4, home: "#7", date: "2026-02-01", description: "Roof assessment", chargedCents: 120_000, paidCents: 0 },
    ]);
  });

  it("without a header reads home, date, description, charged, paid; names the bad lines", () => {
    const p = parseReferenceLedger("4B\t2026-03-01\tDues\t400\t\n\t2026-03-01\tDues\t400\t\n4B\tsoon\tDues\t400\t\n4B\t2026-03-02\tNote\t\t\n4B\t2026-03-03\tDues\tabc\t");
    expect(p.rows).toHaveLength(1);
    expect(p.problems.map((x) => [x.line, x.problem])).toEqual([
      [2, "No home named."],
      [3, "No date, or not a date."],
      [4, "No amount charged or paid."],
      [5, "Not an amount."],
    ]);
  });

  it("dates", () => {
    expect([referenceDate("2026-02-30"), referenceDate("12/31/2025"), referenceDate("1/2/26")]).toEqual([null, "2025-12-31", "2026-01-02"]);
  });
});

describe("matchReferenceHomes", () => {
  it("matches by home key and names each missing home once", () => {
    const p = parseReferenceLedger("Unit,Date,Charged\nUnit 4B,2026-01-01,400\nLot 9,2026-01-01,400\nLot 9,2026-02-01,400");
    const m = matchReferenceHomes(p.rows, [{ id: "u4b", unitNumber: "4B" }]);
    expect(m.rows.map((r) => r.unitId)).toEqual(["u4b", null, null]);
    expect(m.unmatched).toEqual(["Lot 9"]);
  });
});
