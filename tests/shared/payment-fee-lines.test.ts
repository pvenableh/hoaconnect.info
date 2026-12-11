/** The owner's processing fee on the statement (text and PDF), and the pure split behind booking and refunds. */
import { describe, it, expect } from "vitest";
import { splitIntentFee, splitRefundForFee } from "#core/shared/billing/fee-booking";
import { buildStatement } from "#core/shared/receivables/statement";
import { buildStatementDoc } from "#core/shared/reporting/statement-pdf";
import { paymentReceivedMessage } from "#core/server/utils/payment-notify";

const currency = (v?: number | null) => `$${(v ?? 0).toFixed(2)}`;
const fdate = (d?: string | null) => String(d);

describe("splitIntentFee", () => {
  it("takes the owner's fee off what is allocated; a card payment leaves nothing over", () => {
    expect(splitIntentFee(25750, { convenience_fee_cents: "750", absorbed_fee_cents: "0" })).toEqual({ allocCents: 25000, convenienceFeeCents: 750, absorbedFeeCents: 0 });
  });
  it("no metadata, or a malformed fee, is no fee; a fee cannot exceed the payment", () => {
    expect(splitIntentFee(25000, {}).allocCents).toBe(25000);
    expect(splitIntentFee(25000, { convenience_fee_cents: "abc" }).convenienceFeeCents).toBe(0);
    expect(splitIntentFee(500, { convenience_fee_cents: "9999" })).toMatchObject({ allocCents: 0, convenienceFeeCents: 500 });
  });
});

describe("splitRefundForFee", () => {
  const base = { grossCents: 25750, feeCents: 750 };
  it("allocations first", () => {
    expect(splitRefundForFee({ ...base, refundedBeforeCents: 0, refundedAfterCents: 10000 })).toEqual({ allocDeltaCents: 10000, allocToDateCents: 10000, feeToDateCents: 0 });
  });
  it("the fee only once the dues are whole", () => {
    expect(splitRefundForFee({ ...base, refundedBeforeCents: 10000, refundedAfterCents: 25750 })).toEqual({ allocDeltaCents: 15000, allocToDateCents: 25000, feeToDateCents: 750 });
    expect(splitRefundForFee({ ...base, refundedBeforeCents: 25000, refundedAfterCents: 25400 })).toMatchObject({ allocDeltaCents: 0, feeToDateCents: 400 });
  });
  it("no fee: the refund is all allocation", () => {
    expect(splitRefundForFee({ grossCents: 25000, feeCents: 0, refundedBeforeCents: 0, refundedAfterCents: 25000 }).allocDeltaCents).toBe(25000);
  });
});

describe("receipt wording", () => {
  it("names the fee on its own; no fee reads as before", () => {
    expect(paymentReceivedMessage(257.5, "usd", "November dues", 750)).toBe("We received your payment of $257.50 for November dues. That includes a $7.50 processing fee. Thank you.");
    expect(paymentReceivedMessage(250, "usd", "November dues")).toBe("We received your payment of $250.00 for November dues. Thank you.");
  });
});

describe("statement", () => {
  const input = {
    charges: [{ id: "c1", title: "November dues", amount: 250, dueDate: "2026-11-01", status: "paid" }],
    allocations: [{ kind: "payment" as const, chargeId: "c1", amount: 250, date: "2026-11-03", transactionId: "t1" }],
    fees: [{ transactionId: "t1", date: "2026-11-03", amount: 7.5 }],
    from: "2026-11-01",
    to: "2026-11-30",
    operatingFundId: "op",
  };
  const st = buildStatement(input);

  it("shows the fee as its own line and leaves the balance at zero", () => {
    const fee = st.lines.find((l) => l.kind === "fee")!;
    expect(fee).toMatchObject({ feeCents: 750, amountCents: 0, balanceCents: 0, label: expect.stringContaining("$7.50") });
    expect(st.closing).toBe(0);
    expect(st.creditCents).toBe(0);
    expect(st.byFund[0]).toMatchObject({ chargedCents: 25000, paidCents: 25000, owedCents: 0 });
  });

  it("without fees the statement is unchanged", () => {
    expect(buildStatement({ ...input, fees: undefined }).lines.map((l) => l.kind)).toEqual(["charge", "payment"]);
  });

  it("the PDF has the fee row (blank amount in Activity)", () => {
    const doc = buildStatementDoc({ subject: "Unit 4B", statement: st, fundNames: new Map([["op", "Operating"]]), currency, fdate });
    const row = doc.tables[0]!.body.find((r) => r[1] === "Processing fee")!;
    expect(row[2]).toContain("$7.50");
    expect(row[3]).toBe("");
  });

  it("with several funds the fee gets a table of its own, not the credit table", () => {
    const multi = buildStatement({
      ...input,
      charges: [...input.charges, { id: "c2", title: "Pool", amount: 10, dueDate: "2026-11-01", status: "active", fundId: "res" }],
    });
    const doc = buildStatementDoc({ subject: "Unit 4B", statement: multi, fundNames: new Map(), currency, fdate });
    const fees = doc.tables.find((t) => t.title === "Processing fees")!;
    expect(fees.body).toHaveLength(1);
    expect(fees.body[0]![3]).toBe("$7.50");
    expect(doc.tables.find((t) => t.title === "Credit")).toBeUndefined();
  });
});
