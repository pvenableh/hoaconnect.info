// The owner's side of 4.11 (D-77, D-28): a balance brought forward reads with its
// reason, and a credit memo moves the balance but is not money paid.
import { describe, expect, it } from "vitest";
import { buildStatement, type AllocRow, type StatementCharge } from "#core/shared/receivables/statement";
import { paidSummary } from "#core/shared/money/my-account";
import { allBills, billChargeOf, billsOf } from "#core/shared/billing/bills";

const DAY = "2026-12-12";
const REASON = "Unpaid 2025 assessments";
const forward = (id: string, amount: string, title: string): StatementCharge => ({
  id, title, amount, dueDate: DAY, createdAt: DAY, status: "active", requestType: "balance_forward", description: REASON,
});

describe("balance brought forward, as the owner reads it", () => {
  it("names both parts with the reason on the statement", () => {
    const s = buildStatement({
      charges: [forward("a", "450.00", "Balance brought forward"), forward("f", "25.00", "Balance brought forward, fees and interest")],
      allocations: [], from: "2026-01-01", to: "2026-12-31", operatingFundId: "op",
    });
    expect(s.lines.map((l) => l.label)).toEqual([
      `Balance brought forward · ${REASON}`,
      `Balance brought forward, fees and interest · ${REASON}`,
    ]);
  });

  it("names both lines of the bill by part, and keeps the bill's title said once", () => {
    const row = (id: string, amount: string, title: string, part: "assessments" | "fees") => billChargeOf({ id, title, balance_part: part, request_type: "balance_forward", status: "active", amount, amount_remaining: amount, due_date: DAY });
    const [bill] = allBills(billsOf(
      [row("a", "450.00", "Balance brought forward", "assessments"), row("f", "25.00", "Balance brought forward, fees and interest", "fees")],
      { today: DAY, payerKey: "self", order: "due_date_then_type", creditCents: 0 },
    ));
    expect(bill!.title).toBe("Balance brought forward, fees and interest");
    expect(bill!.lines.map((l) => l.label).sort()).toEqual(["Assessments brought forward", "Fees and interest brought forward"]);
  });
});

describe("a credit memo in the year's paid totals", () => {
  const memo = { transactionId: "memo", method: "credit_memo", date: "2026-02-01" };
  const allocations: AllocRow[] = [
    { kind: "credit", chargeId: null, amount: "300.00", ...memo },
    { kind: "payment", chargeId: "c", amount: "10.00", ...memo },
    { kind: "refund", chargeId: null, amount: "-5.00", ...memo },
    { kind: "payment", chargeId: "c", amount: "40.00", transactionId: "t", method: "check", date: "2026-03-01" },
  ];
  const s = buildStatement({
    charges: [{ id: "c", title: "Dues", amount: "100.00", dueDate: "2026-01-01", status: "active" }],
    allocations, from: "2026-01-01", to: "2026-12-31", operatingFundId: "op",
  });

  it("is left out of what was paid", () => {
    const paid = paidSummary(s.lines, () => "charge");
    expect(paid).toMatchObject({ totalCents: 4000, heldCents: 0 });
    expect([...paid.byFund]).toEqual([["op", 4000]]);
  });

  it("still moves the balance, and is not called a payment", () => {
    expect(s.closing).toBe(10000 - 30000 - 1000 + 500 - 4000);
    expect(s.lines.find((l) => l.kind === "credit")!.label).toBe("Credit memo: held as credit");
  });
});
