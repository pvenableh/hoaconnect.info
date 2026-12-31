import { describe, expect, it } from "vitest";
import { dueToFunds, fundCommitted, fundBalances, isCreditMemo, operatingFundOf, unappliedCredit, type FundRow } from "#core/shared/funds/balances";

const funds: FundRow[] = [
  { id: "op", name: "Operating", kind: "operating", opening_balance: "1000.00", opening_balance_date: "2026-01-01" },
  { id: "res", name: "Reserve", kind: "reserve", opening_balance: 5000, target_amount: "10000.00" },
  { id: "pool", name: "Pool", kind: "special_assessment", status: "closed", opening_balance: 0 },
];
const byId = (rows: ReturnType<typeof fundBalances>) => Object.fromEntries(rows.map((r) => [r.fundId, r]));

describe("fundBalances", () => {
  it("opens on the books' start: a Jan 1 opening holds December inside it (4.11)", () => {
    const r = byId(
      fundBalances({ coveredFees: [], loans: [],
        funds: [{ id: "op", name: "Operating", kind: "operating", opening_balance: "15000.00", opening_balance_date: "2026-01-01" }],
        allocations: [
          { fund: "op", kind: "payment", amount: "250.00", date: "2025-12-15" },
          { fund: "op", kind: "payment", amount: "250.00", date: "2026-01-02" },
        ],
        expenses: [{ fund: "op", status: "paid", amount: "100.00", paid_date: "2025-12-20" }],
        transfers: [],
      }),
    );
    expect(r.op).toMatchObject({ opening: 15000, moneyIn: 250, balance: 15250 });
  });

  it("leaves out a credit memo: a credit brought forward is not money in (isCreditMemo, 4.4a)", () => {
    expect(isCreditMemo({ method: "credit_memo" })).toBe(true);
    expect(isCreditMemo({ method: "card" })).toBe(false);
    expect(isCreditMemo("t1")).toBe(false);
    const r = byId(
      fundBalances({ coveredFees: [], loans: [],
        funds,
        allocations: [
          { fund: "op", kind: "credit", amount: "300.00", date: "2026-02-03", transaction: { id: "t", method: "credit_memo" } },
          { fund: "op", kind: "payment", amount: "50.00", date: "2026-02-03", transaction: { id: "t2", method: "card" } },
        ],
        expenses: [],
        transfers: [],
      }),
    );
    expect(r.op).toMatchObject({ moneyIn: 50, balance: 1050 });
  });

  it("opening balance and its date: rows before the date are inside the opening", () => {
    const r = byId(
      fundBalances({ coveredFees: [], loans: [],
        funds,
        allocations: [
          { fund: "op", kind: "payment", amount: "200.00", date: "2025-12-31" },
          { fund: "op", kind: "payment", amount: "300.00", date: "2026-01-01" },
        ],
        expenses: [],
        transfers: [],
      }),
    );
    expect(r.op).toMatchObject({ opening: 1000, moneyIn: 300, balance: 1300 });
  });

  it("counts only paid expenses (Q6)", () => {
    const r = byId(
      fundBalances({ coveredFees: [], loans: [],
        funds,
        allocations: [],
        expenses: [
          { fund: "res", status: "paid", amount: "1200.50", paid_date: "2026-03-01" },
          { fund: "res", status: "approved", amount: 900 },
          { fund: "res", status: "submitted", amount: 800 },
          { fund: "res", status: "void", amount: 700 },
        ],
        transfers: [],
      }),
    );
    expect(r.res).toMatchObject({ moneyOut: 1200.5, balance: 3799.5 });
  });

  it("done transfers both ways; proposed and approved ones do not move money", () => {
    const r = byId(
      fundBalances({ coveredFees: [], loans: [],
        funds,
        allocations: [],
        expenses: [],
        transfers: [
          { from_fund: "op", to_fund: "res", amount: 500, status: "done", date: "2026-02-01" },
          { from_fund: { id: "res" }, to_fund: { id: "op" }, amount: "100", status: "done", date: "2026-03-01" },
          { from_fund: "op", to_fund: "res", amount: 9999, status: "approved" },
        ],
      }),
    );
    expect(r.op).toMatchObject({ transfersIn: 100, transfersOut: 500, balance: 600 });
    expect(r.res).toMatchObject({ transfersIn: 500, transfersOut: 100, balance: 5400, target: 10000, progress: 0.54 });
  });

  it("closed funds still report their balance", () => {
    const r = byId(fundBalances({ coveredFees: [], loans: [], funds, allocations: [{ fund: "pool", kind: "payment", amount: 40, date: "2026-02-01" }], expenses: [], transfers: [] }));
    expect(r.pool).toMatchObject({ status: "closed", balance: 40, target: null, progress: null });
  });

  it("a null fund reads as operating", () => {
    const r = byId(
      fundBalances({ coveredFees: [], loans: [],
        funds,
        allocations: [{ fund: null, kind: "payment", amount: 25, date: "2026-02-01" }],
        expenses: [{ fund: null, status: "paid", amount: 10, paid_date: "2026-02-02" }],
        transfers: [],
      }),
    );
    expect(r.op).toMatchObject({ moneyIn: 25, moneyOut: 10, balance: 1015 });
    expect(operatingFundOf(funds)).toBe("op");
  });

  it("refunds reduce money in; asOf leaves out later rows; sums stay to the cent", () => {
    const r = byId(
      fundBalances({ coveredFees: [], loans: [],
        funds,
        allocations: [
          { fund: "res", kind: "payment", amount: 0.1, date: "2026-02-01" },
          { fund: "res", kind: "payment", amount: 0.2, date: "2026-02-01" },
          { fund: "res", kind: "refund", amount: -0.1, date: "2026-02-03" },
          { fund: "res", kind: "payment", amount: 100, date: "2026-05-01" },
        ],
        expenses: [],
        transfers: [],
        asOf: "2026-04-30",
      }),
    );
    expect(r.res!.moneyIn).toBe(0.2);
    expect(r.res!.balance).toBe(5000.2);
  });
});

describe("dueToFunds — opening dates", () => {
  it("cuts rows dated before the other fund's opening date: they are inside its opening balance", () => {
    expect(
      dueToFunds({ loans: [],
        operatingFundId: "op",
        funds: [{ id: "op", opening_balance_date: null }, { id: "res", opening_balance_date: "2026-03-01" }],
        allocations: [
          { fund: "res", kind: "payment", amount: 400, date: "2026-02-15" },
          { fund: "res", kind: "payment", amount: 100, date: "2026-03-01" },
        ],
        transfers: [{ from_fund: "op", to_fund: "res", amount: 300, kind: "bank_move", status: "done", date: "2026-02-20" }],
        expenses: [{ fund: "res", status: "paid", amount: 50, paid_date: "2026-01-10" }],
      }),
    ).toEqual([{ from: "op", to: "res", amountCents: 10000 }]);
  });
});

describe("dueToFunds (Q9: all money lands in the operating account)", () => {
  it("nets money received for other funds against done transfers", () => {
    const out = dueToFunds({ loans: [],
      operatingFundId: "op",
      allocations: [
        { fund: "op", kind: "payment", amount: 300 },
        { fund: "res", kind: "payment", amount: 500 },
        { fund: "res", kind: "refund", amount: -50 },
        { fund: "pool", kind: "payment", amount: 100 },
      ],
      transfers: [
        { from_fund: "op", to_fund: "res", amount: 200, kind: "bank_move", status: "done" },
        { from_fund: "res", to_fund: "op", amount: 25, kind: "bank_move", status: "done" },
        { from_fund: "op", to_fund: "res", amount: 1000, kind: "bank_move", status: "approved" },
        { from_fund: "op", to_fund: "pool", amount: 100, kind: "bank_move", status: "done" },
        { from_fund: "res", to_fund: "pool", amount: 5, kind: "bank_move", status: "done" },
      ],
    });
    expect(out).toEqual([{ from: "op", to: "res", amountCents: 27500 }]);
  });

  it("flips direction when more was transferred than received", () => {
    expect(
      dueToFunds({ loans: [], operatingFundId: "op", allocations: [{ fund: "res", kind: "payment", amount: 100 }], transfers: [{ from_fund: "op", to_fund: "res", amount: 150, kind: "bank_move", status: "done" }] }),
    ).toEqual([{ from: "res", to: "op", amountCents: 5000 }]);
  });

  it("a paid expense of another fund was paid from the operating account: it lowers what Operating owes", () => {
    expect(
      dueToFunds({ loans: [],
        operatingFundId: "op",
        allocations: [{ fund: "res", kind: "payment", amount: 500 }],
        transfers: [],
        expenses: [
          { fund: "res", status: "paid", amount: "120.00" },
          { fund: "res", status: "approved", amount: 1000 },
          { fund: null, status: "paid", amount: 70 },
        ],
      }),
    ).toEqual([{ from: "op", to: "res", amountCents: 38000 }]);
  });
});

describe("operatingFundOf with a duplicate (a seeding race)", () => {
  it("every caller picks the same one, whatever the row order: active, then oldest, then lowest id", () => {
    const a = { id: "b-op", kind: "operating", status: "active", date_created: "2026-12-01T00:00:01Z" };
    const b = { id: "a-op", kind: "operating", status: "active", date_created: "2026-12-01T00:00:02Z" };
    const c = { id: "0-op", kind: "operating", status: "closed", date_created: "2026-01-01T00:00:00Z" };
    expect(operatingFundOf([a, b, c])).toBe("b-op");
    expect(operatingFundOf([c, b, a])).toBe("b-op");
    expect(operatingFundOf([{ ...a, date_created: b.date_created }, b])).toBe("a-op");
  });
});

describe("unappliedCredit", () => {
  it("sums each member's credit rows less what was applied or refunded", () => {
    const m = unappliedCredit([
      { member: "a", payment_request: null, kind: "credit", amount: "23.45" },
      { member: "a", payment_request: null, kind: "credit_applied", amount: -10 },
      { member: "a", payment_request: "c1", kind: "credit_applied", amount: 10 },
      { member: { id: "b" }, payment_request: null, kind: "credit", amount: 5 },
      { member: "b", payment_request: null, kind: "refund", amount: -5 },
      { member: "c", payment_request: "c2", kind: "payment", amount: 100 },
    ]);
    expect([...m]).toEqual([["a", 1345]]);
  });
});

describe("fundCommitted", () => {
  it("sums submitted and approved per fund; null reads as operating; paid and drafts are not committed", () => {
    const c = fundCommitted({
      funds,
      expenses: [
        { fund: "res", status: "approved", amount: "100.25" },
        { fund: null, status: "submitted", amount: 40 },
        { fund: "op", status: "approved", amount: 10 },
        { fund: "op", status: "paid", amount: 999 },
        { fund: "op", status: "draft", amount: 999 },
      ],
    });
    expect(c.get("res")).toBe(100.25);
    expect(c.get("op")).toBe(50);
    expect(c.get("pool")).toBe(0);
  });
});
