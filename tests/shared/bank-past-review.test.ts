/**
 * Review with the Assistant, the pure part (PB.8a): what is stripped before
 * anything is sent (check numbers too), the payload's keys in place of ids,
 * and the model's answer made safe.
 */
import { describe, expect, it } from "vitest";
import { REVIEW_KINDS, REVIEW_MAX_ROWS, reviewFrom, reviewPayload, stripForReview } from "#core/shared/bank/past-review";

describe("stripForReview", () => {
  it.each([
    ["CHECK 1042 GREEN LAWNS", "CHECK GREEN LAWNS"],
    ["CHK #88 PLUMBER", "CHK PLUMBER"],
    ["CK NO. 7 POOL CO", "CK POOL CO"],
    ["CHECK NUMBER 1042", "CHECK"],
    ["DEPOSITED ITEM #1042", "DEPOSITED ITEM"],
    ["ZELLE FROM J SMITH CONF# 9ABCD12345", "ZELLE FROM J SMITH"],
    ["ACH LEE HOLDINGS LLC ACCT 123456789012", "ACH LEE HOLDINGS LLC"],
    ["POS 4111-1111-1111-1111 HOME DEPOT", "POS HOME DEPOT"],
    ["WIRE ABA 021000021 REF 8X2KQ7", "WIRE"],
  ])("%s → %s", (raw, out) => expect(stripForReview(raw)).toBe(out));

  it("keeps what names a home: a unit number, a memo's months", () => {
    expect(stripForReview("ZELLE 4B JAN FEB")).toBe("ZELLE 4B JAN FEB");
    expect(stripForReview("DUES UNIT #12 MARCH")).toBe("DUES UNIT #12 MARCH");
    expect(stripForReview("Apt #3 dues")).toBe("Apt #3 dues");
  });
});

const homes = [
  { id: "unit-uuid-1", label: "Unit 1", owners: [{ name: "William Smith", from: "2019-05-01", to: null }], knownNames: ["W SMITH ACCT 99887766"] },
  { id: "unit-uuid-2", label: "Unit 2", owners: [], knownNames: [] },
];
const rows = [
  { id: "row-uuid-1", date: "2025-03-03", amountCents: 50000, name: "ZELLE FROM BILL SMITH REF 77QX81Z9", account: "Checking ••6789" },
  { id: "row-uuid-2", date: "2025-03-09", amountCents: -90000, name: "CHECK 1042 GREEN LAWNS", account: null },
];

describe("reviewPayload", () => {
  const { payload, keys } = reviewPayload({
    rows,
    homes,
    funds: [{ id: "fund-uuid", name: "Operating" }],
    rates: [{ fromMonth: "2025-01", stream: "dues", title: "Dues", amountCents: 38000, frequency: "monthly", who: "every home" }],
    examples: [
      { name: "ZELLE FROM DANA O CONF 1234567", homeId: "unit-uuid-2", kind: "owner_payment", category: "dues" },
      { name: "ZELLE FROM DANA O CONF 7654321", homeId: "unit-uuid-2", kind: "owner_payment", category: "dues" },
    ],
    fundsOn: true,
  });
  const sent = JSON.stringify(payload);

  it("sends keys, never ids, and no number a bank prints", () => {
    for (const s of ["row-uuid", "unit-uuid", "fund-uuid", "77QX81Z9", "1042", "6789", "99887766", "1234567"]) expect(sent).not.toContain(s);
    expect([...keys.rows]).toEqual([["R1", "row-uuid-1"], ["R2", "row-uuid-2"]]);
    expect([...keys.homes]).toEqual([["H1", "unit-uuid-1"], ["H2", "unit-uuid-2"]]);
    expect([...keys.funds]).toEqual([["F1", "fund-uuid"]]);
  });

  it("holds the rows in dollars, the owners, the rates and one example per wording", () => {
    expect(payload.rows).toEqual([
      { key: "R1", date: "2025-03-03", amount: 500, words: "ZELLE FROM BILL SMITH", account: "Checking" },
      { key: "R2", date: "2025-03-09", amount: -900, words: "CHECK GREEN LAWNS" },
    ]);
    expect((payload.homes as any[])[0]).toEqual({ key: "H1", label: "Unit 1", owners: [{ name: "William Smith", from: "2019-05-01" }], payerNames: ["W SMITH"] });
    expect(payload.rates).toEqual([{ from: "2025-01", kind: "dues", title: "Dues", amount: 380, every: "monthly", who: "every home" }]);
    expect(payload.labelledBefore).toEqual([{ words: "ZELLE FROM DANA O", kind: "owner_payment", home: "H2", category: "dues" }]);
  });

  it("sends no funds when funds are off, and at most the review's rows", () => {
    const many = Array.from({ length: REVIEW_MAX_ROWS + 5 }, (_, i) => ({ ...rows[0]!, id: `r${i}` }));
    const r = reviewPayload({ rows: many, homes, funds: [{ id: "f", name: "Operating" }], rates: [], examples: [], fundsOn: false });
    expect(r.payload.funds).toBeUndefined();
    expect(r.payload.rows).toHaveLength(REVIEW_MAX_ROWS);
  });
});

describe("reviewFrom", () => {
  const { keys } = reviewPayload({ rows, homes, funds: [{ id: "fund-uuid", name: "Operating" }], rates: [], examples: [], fundsOn: true });

  it("maps keys back to ids, keeps one suggestion a row, and drops what it cannot use", () => {
    const out = reviewFrom(
      {
        suggestions: [
          { row: "r1", kind: "owner_payment", home: "H1", months: ["2025-03", "2025-13", "2025-02"], reason: "Bill is William Smith. Card 4111111111111111" },
          { row: "R1", kind: "bank_fee", reason: "A second answer for the same row." },
          { row: "R2", kind: "expense", category: "landscaping", fund: "F1", reason: "A landscaper." },
          { row: "R9", kind: "expense", reason: "Not a row of the review." },
          { row: "R2", kind: "unexplained", reason: "Not a kind it may suggest." },
          { row: "R2", kind: "expense", reason: "" },
        ],
        look_at: [{ rows: ["R1", "R7"], text: "Paid twice in one week?" }, { text: "" }],
      },
      keys,
    );
    expect(out.suggestions).toEqual([
      { rowId: "row-uuid-1", kind: "owner_payment", unitId: "unit-uuid-1", fundId: null, category: null, months: ["2025-02", "2025-03"], note: null, reason: "Bill is William Smith." },
      { rowId: "row-uuid-2", kind: "expense", unitId: null, fundId: "fund-uuid", category: "landscaping", months: null, note: null, reason: "A landscaper." },
    ]);
    expect(out.lookAt).toEqual([{ rowIds: ["row-uuid-1"], text: "Paid twice in one week?" }]);
  });

  it("answers nothing for a reply that is not an object, and never suggests the split's leftover", () => {
    expect(reviewFrom(null, keys)).toEqual({ suggestions: [], lookAt: [] });
    expect(REVIEW_KINDS).not.toContain("unexplained");
  });
});
