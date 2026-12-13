/**
 * The items handed to 4.4b (docs/spec-payments-desk.md §6.3, §21.5, §21.7):
 * the start-date line, the brought-forward notice, the credit's statement
 * label, and a full waiver of a part-paid charge read back on a statement.
 */
import { describe, it, expect } from "vitest";
import { fromStart } from "#core/shared/money/statement-period";
import { chargePostedNotices } from "#core/shared/billing/posted-notices";
import { buildStatement } from "#core/shared/receivables/statement";
import { ledgerRows, waiversOf } from "#core/shared/money/my-account";

const START = "2027-01-01";
const LINE = "Your account in HOA Connect starts Jan 1, 2027.";

describe("the start date (D-77)", () => {
  it("reads an earlier period from the start, and says so", () => {
    expect(fromStart("2026-06-01", "2027-03-01", START, "2027-03-01")).toEqual({ from: START, to: "2027-03-01", note: LINE });
    expect(fromStart("2025-01-01", "2025-12-31", START, "2027-03-01")).toEqual({ from: START, to: START, note: LINE });
  });

  it("cuts nothing for a later period, with no start date, or before the start arrives", () => {
    for (const [from, start, today] of [["2027-02-01", START, "2027-03-01"], ["2026-01-01", null, "2027-03-01"], ["2026-01-01", START, "2026-12-12"]] as const) {
      expect(fromStart(from, "2027-03-01", start, today)).toMatchObject({ from, note: null });
    }
  });
});

describe("the brought-forward notice (§21.5)", () => {
  const charge = (id: string, amount: number, extra: Record<string, unknown> = {}) => ({
    id, member: "m", unit: "u", title: "Balance brought forward", request_type: "balance_forward", amount, amount_remaining: amount,
    due_date: "2027-01-05", status: "active", description: "Unpaid 2025 assessments.", ...extra,
  });

  it("says what was brought forward and why, once for both parts", () => {
    const [notice, ...rest] = chargePostedNotices([charge("a", 600), charge("b", 40)], [{ id: "m" }], "2027-01-05");
    expect(rest).toHaveLength(0);
    expect(notice!.subject).toBe("A balance brought forward of $640.00 was added to your account");
    expect(notice!.message).toBe("A balance brought forward of $640.00 was added to your account: unpaid 2025 assessments.");
  });

  it("leaves an ordinary bill as it was", () => {
    const [notice] = chargePostedNotices([charge("a", 100, { request_type: "assessment", title: "Roof" })], [{ id: "m" }], "2027-01-05");
    expect(notice!.subject).toMatch(/^New bill: /);
  });
});

describe("a credit's line (§6.3)", () => {
  const statement = () =>
    buildStatement({
      charges: [],
      allocations: [{ kind: "credit", chargeId: null, amount: 25, date: "2027-02-01", transactionId: "t", method: "credit_memo", note: "Pool closed in June" }],
      from: START,
      to: "2027-12-31",
      operatingFundId: "op",
    });

  it('reads "Credit · <reason>" on the statement and on My account', () => {
    expect(statement().lines[0]!.label).toBe("Credit · Pool closed in June");
    const lines = statement().lines.map((l) => ({ ...l, unitLabel: null, fundName: "Operating", methodLabel: "Credit memo" }));
    expect(ledgerRows(lines)[0]!.label).toBe("Credit · Pool closed in June");
  });
});

describe("a full waiver of a part-paid charge", () => {
  it("shows the whole charge, what was waived and the unpaid late fee going with it", () => {
    // After settling: the charge keeps its $100 paid, the approval records the $400 waived.
    const charges = [
      { id: "c", title: "Roof", amount: 100, amountPaid: 100, status: "paid", createdAt: "2027-01-02" },
      { id: "f", title: "Late fee", amount: 25, status: "canceled", requestType: "late_fee", sourceId: "c", createdAt: "2027-02-02" },
    ];
    const waivers = waiversOf([{ kind: "waive", state: "approved", charge: "c", amount: 400, decided_at: "2027-03-01" }], charges);
    const s = buildStatement({
      charges,
      waivers,
      allocations: [{ kind: "payment", chargeId: "c", amount: 100, date: "2027-01-10", transactionId: "t" }],
      from: START,
      to: "2027-12-31",
      operatingFundId: "op",
    });
    expect(s.lines.filter((l) => l.kind === "charge").map((l) => l.amountCents)).toEqual([50000, 2500]);
    expect(s.lines.filter((l) => l.kind === "waived").map((l) => l.amountCents)).toEqual([-40000, -2500]);
    expect(s.closing).toBe(0);
  });
});
