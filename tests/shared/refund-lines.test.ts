import { describe, it, expect } from "vitest";
import {
  decodeLines,
  encodeLines,
  feeRefundedOf,
  feeShare,
  heldLines,
  planLineRefund,
  refundFromMetadata,
  refundMetadata,
  splitDelta,
} from "#core/shared/billing/refund-lines";
import { APPROVAL_KIND_MODULES, kindVisible, modulesForKind } from "#core/shared/money/approval-modules";

// A $350 card payment with a $19.50 fee (gross $369.50): $320 December dues
// (Operating) and $30 toward the roof assessment (Reserve).
const tx = {
  id: "t1",
  status: "succeeded",
  method: "online",
  stripe_payment_intent_id: "pi_1",
  amount: "369.50",
  net_amount: null,
  convenience_fee: "19.50",
  fee_refunded: null,
  disputed: null,
  date_created: "2026-12-01T12:00:00Z",
};
const rows = [
  { kind: "payment", amount: "320.00", payment_request: "dues", fund: "op" },
  { kind: "payment", amount: "30.00", payment_request: "roof", fund: "res" },
];
const now = new Date("2026-12-12T12:00:00Z");

describe("heldLines", () => {
  it("nets each line's refunds and keeps the booking's fund", () => {
    expect(
      heldLines([...rows, { kind: "refund", amount: "-20.00", payment_request: "dues", fund: "op" }, { kind: "credit", amount: "5.00", payment_request: null, fund: "op" }]),
    ).toEqual([
      { chargeId: "dues", fundId: "op", heldCents: 30000 },
      { chargeId: "roof", fundId: "res", heldCents: 3000 },
      { chargeId: null, fundId: "op", heldCents: 500 },
    ]);
  });
  it("drops a line refunded in full", () => {
    expect(heldLines([...rows, { kind: "refund", amount: "-30.00", payment_request: "roof", fund: "res" }]).map((l) => l.chargeId)).toEqual(["dues"]);
  });
});

describe("feeShare", () => {
  it("is pro rata, rounded, and all of what is left on a full refund", () => {
    expect(feeShare(1950, 32000, 35000)).toBe(1783);
    expect(feeShare(1950, 3000, 35000)).toBe(167);
    expect(feeShare(1950, 35000, 35000)).toBe(1950);
    expect(feeShare(0, 32000, 35000)).toBe(0);
  });
});

describe("feeRefundedOf", () => {
  it("reads fee_refunded when set, else fee last", () => {
    expect(feeRefundedOf({ ...tx, fee_refunded: "3.10" })).toBe(310);
    expect(feeRefundedOf({ ...tx, net_amount: "100.00" })).toBe(0);
    expect(feeRefundedOf({ ...tx, net_amount: "0.00" })).toBe(1950);
    expect(feeRefundedOf({ ...tx, net_amount: "10.00" })).toBe(950);
  });
});

describe("planLineRefund", () => {
  it("plans one line with its fee share", () => {
    const r = planLineRefund({ tx, rows, lines: [{ chargeId: "dues", cents: 32000 }], feeCents: 1783, now });
    expect(r.refusal).toBeNull();
    expect(r.plan).toMatchObject({ linesCents: 32000, feeCents: 1783, totalCents: 33783, suggestedFeeCents: 1783, full: false });
  });
  it("calls every line and all the fee a full refund; zero lines drop out", () => {
    const r = planLineRefund({ tx, rows, lines: [{ chargeId: "dues", cents: 32000 }, { chargeId: "roof", cents: 3000 }, { chargeId: null, cents: 0 }], feeCents: 1950, now });
    expect(r.plan).toMatchObject({ totalCents: 36950, full: true, lines: [{ chargeId: "dues", cents: 32000 }, { chargeId: "roof", cents: 3000 }] });
  });
  it("refunds the fee alone (D-16)", () => {
    expect(planLineRefund({ tx, rows, lines: [], feeCents: 1950, now }).plan).toMatchObject({ totalCents: 1950, linesCents: 0 });
  });
  it("refuses a line over what it holds, a line twice, an unknown line, a fee over what is left, nothing at all", () => {
    const reason = (lines: Array<{ chargeId: string | null; cents: number }>, feeCents = 0, t = tx) => planLineRefund({ tx: t, rows, lines, feeCents, now }).refusal?.reason;
    expect(reason([{ chargeId: "dues", cents: 32001 }])).toBe("line_over");
    expect(reason([{ chargeId: "dues", cents: 100 }, { chargeId: "dues", cents: 100 }])).toBe("line_twice");
    expect(reason([{ chargeId: "other", cents: 100 }])).toBe("line_unknown");
    expect(reason([{ chargeId: null, cents: 100 }])).toBe("line_unknown");
    expect(reason([], 1951)).toBe("fee_over");
    expect(reason([], 400, { ...tx, fee_refunded: "16.00" })).toBe("fee_over");
    expect(reason([])).toBe("nothing");
  });
  it("refuses a credit memo, an offline payment, a refunded or disputed one, and one past 180 days", () => {
    const reason = (t: Partial<typeof tx>) => planLineRefund({ tx: { ...tx, ...t } as never, rows, lines: [{ chargeId: "dues", cents: 100 }], feeCents: 0, now }).refusal?.reason;
    expect(reason({ method: "credit_memo", stripe_payment_intent_id: "credit_x" })).toBe("credit_memo");
    expect(reason({ method: "check", stripe_payment_intent_id: "offline_1" })).toBe("offline");
    expect(reason({ status: "refunded" })).toBe("status");
    expect(reason({ disputed: "open" as never })).toBe("disputed");
    expect(reason({ date_created: "2026-05-01T00:00:00Z" })).toBe("too_old");
  });
});

describe("refund metadata", () => {
  it("round-trips the lines, held credit included", () => {
    const lines = [{ chargeId: "dues", cents: 32000 }, { chargeId: null, cents: 500 }];
    expect(decodeLines(encodeLines(lines))).toEqual(lines);
    const md = refundMetadata({ approvalId: "ap1", orgId: "org", lines, feeCents: 1783 });
    expect(md).toMatchObject({ approval_id: "ap1", lines: "dues:32000,credit:500", fee_cents: "1783" });
    expect(refundFromMetadata(md)).toEqual({ approvalId: "ap1", lines, feeCents: 1783 });
  });
  it("is null for a dashboard refund or a garbled one", () => {
    expect(refundFromMetadata({})).toBeNull();
    expect(refundFromMetadata({ approval_id: "ap1", lines: "dues:x" })).toBeNull();
    expect(refundFromMetadata({ approval_id: "ap1", lines: "", fee_cents: "1950" })).toEqual({ approvalId: "ap1", lines: [], feeCents: 1950 });
  });
});

describe("splitDelta", () => {
  it("takes an in-app refund's own split", () => {
    expect(splitDelta({ grossCents: 36950, feeCents: 1950, refundedBeforeCents: 0, feeRefundedBeforeCents: 0, deltaCents: 33783, asked: { linesCents: 32000, feeCents: 1783 } })).toEqual({ allocCents: 32000, feeCents: 1783 });
  });
  it("returns a dashboard refund's fee last, after a line refund moved some of the fee ahead", () => {
    // After the line refund above, $31.67 is left: $30 of the roof line and $1.67 of fee.
    expect(splitDelta({ grossCents: 36950, feeCents: 1950, refundedBeforeCents: 33783, feeRefundedBeforeCents: 1783, deltaCents: 3167 })).toEqual({ allocCents: 3000, feeCents: 167 });
    expect(splitDelta({ grossCents: 36950, feeCents: 1950, refundedBeforeCents: 33783, feeRefundedBeforeCents: 1783, deltaCents: 1000 })).toEqual({ allocCents: 1000, feeCents: 0 });
  });
  it("matches fee-last with nothing in-app", () => {
    expect(splitDelta({ grossCents: 10300, feeCents: 300, refundedBeforeCents: 0, feeRefundedBeforeCents: 0, deltaCents: 10300 })).toEqual({ allocCents: 10000, feeCents: 300 });
  });
});

describe("approval modules by kind", () => {
  it("puts each kind under its own modules", () => {
    expect(modulesForKind("opening")).toEqual(["payments", "funds"]);
    expect(modulesForKind("credit")).toEqual(["payments"]);
    expect(modulesForKind("refund")).toEqual(["payments"]);
    expect(modulesForKind("spend")).toEqual(["expenses"]);
    expect(modulesForKind("transfer")).toEqual(["funds"]);
    expect(Object.keys(APPROVAL_KIND_MODULES).sort()).toEqual(["credit", "move", "opening", "plan", "refund", "spend", "transfer", "void", "waive"]);
  });
  it("shows a Funds-only community its opening approvals and nothing of Payments'", () => {
    const fundsOnly = (m: string) => m === "funds";
    expect(kindVisible("opening", fundsOnly)).toBe(true);
    expect(kindVisible("transfer", fundsOnly)).toBe(true);
    expect(kindVisible("credit", fundsOnly)).toBe(false);
    expect(kindVisible("spend", fundsOnly)).toBe(false);
  });
});
