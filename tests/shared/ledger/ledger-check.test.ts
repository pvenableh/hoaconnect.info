import { describe, expect, it } from "vitest";
import { deriveLedger, planPosting, type StoredEntry } from "#core/shared/ledger/books/derive";
import { checkLedger } from "#core/shared/ledger/books/ledger-check";
import { trialBalance, trialBalanceRows } from "#core/shared/ledger/books/trial-balance";

const funds = [
  { id: "OP", kind: "operating", name: "Operating" },
  { id: "RS", kind: "reserve", name: "Reserve" },
];
const input = () => ({
  operatingFund: "OP",
  today: "2026-06-20",
  mode: "test" as const,
  bankAccounts: [{ id: "OPB", fund: "OP", receives_payments: true }, { id: "RSB", fund: "RS" }],
  charges: [
    { id: "c1", status: "paid", member: "m1", unit: "u1", fund: "OP", amount: 340, amount_remaining: 0, due_date: "2026-05-01", request_type: "monthly_dues" },
    { id: "c2", status: "open", member: "m1", unit: "u1", fund: "OP", amount: 340, amount_remaining: 340, due_date: "2026-06-01", request_type: "monthly_dues" },
  ],
  transactions: [{ id: "t1", status: "succeeded", method: "zelle", received_on: "2026-05-10" }],
  allocations: [{ id: "a1", kind: "payment", amount: 340, date: "2026-05-10", transaction: "t1", payment_request: "c1", fund: "OP", member: "m1" }],
  expenses: [{ id: "e1", status: "paid", category: "insurance", fund: "OP", amount: 100, paid_date: "2026-06-02" }],
  transfers: [{ id: "x1", status: "done", kind: "fund_move", from_fund: "OP", to_fund: "RS", amount: 50, date: "2026-06-12" }],
  deposits: [],
});

function run(mutate?: (stored: StoredEntry[]) => StoredEntry[]) {
  const i = input();
  const derived = deriveLedger(i);
  let stored: StoredEntry[] = planPosting(derived.entries, [], { today: i.today }).write.map((e, n) => ({ id: `s${n}`, source_key: e.source_key, kind: e.kind, period: e.period, lines: e.lines }));
  if (mutate) stored = mutate(stored);
  return checkLedger({ loans: [],
    derived,
    stored,
    today: i.today,
    charges: i.charges,
    allocations: i.allocations.map((a) => ({ ...a, transaction: { id: a.transaction, method: "zelle" } })),
    funds,
    expenses: i.expenses,
    transfers: i.transfers,
    oneSet: {
      today: i.today,
      mode: "test",
      operatingFund: "OP",
      charges: i.charges,
      allocations: i.allocations.map((a) => ({ ...a, transaction: { id: a.transaction, status: "succeeded", livemode: false, method: "zelle" } })) as never,
      funds,
    },
  });
}
const failing = (r: ReturnType<typeof run>) => r.filter((x) => !x.ok).map((x) => x.rule);

describe("checkLedger", () => {
  it("passes on a ledger posted from its own rows", () => {
    const r = run();
    expect(failing(r)).toEqual([]);
    expect(r.find((x) => x.rule === "R-L4")!.checked).toBe(5);
    expect(r.filter((x) => x.skipped?.startsWith("Not checked")).map((x) => x.rule)).toEqual(["R-L7"]);
  });

  it("R-L10 proves outstanding, collected and income against the ledger, and catches a missing payment", () => {
    const ok = run().find((x) => x.rule === "R-L10")!;
    expect(ok).toMatchObject({ ok: true });
    expect(ok.checked).toBeGreaterThanOrEqual(6);
    const r = run((s) => s.filter((e) => !e.source_key.startsWith("L7:")));
    const bad = r.find((x) => x.rule === "R-L10")!;
    expect(bad.ok).toBe(false);
    expect(bad.failures.map((f) => f.message.split(":")[0])).toEqual(expect.arrayContaining(["Dues owed", "Collected, all time", "Income, all time"]));
  });

  it("R-L10 catches a screen figure that moved without the ledger (a charge paid down outside it)", () => {
    const i = input();
    i.charges[1]!.amount_remaining = 100;
    const derived = deriveLedger(i);
    const stored = planPosting(derived.entries, [], { today: i.today }).write.map((e, n) => ({ id: `s${n}`, source_key: e.source_key, kind: e.kind, period: e.period, lines: e.lines }));
    const r = checkLedger({ loans: [], derived, stored, today: i.today, charges: i.charges, allocations: [], funds, expenses: [], transfers: [], oneSet: { today: i.today, mode: "test", operatingFund: "OP", charges: i.charges, allocations: [], funds } });
    expect(r.find((x) => x.rule === "R-L10")!.failures.map((f) => f.message)).toEqual(expect.arrayContaining([expect.stringContaining("Dues owed")]));
  });

  it("R-L4 catches an entry whose lines were changed, a missing entry and a stray one", () => {
    const changed = run((s) => s.map((e) => (e.source_key.startsWith("L18") ? { ...e, lines: e.lines.map((l) => ({ ...l, amount_cents: l.amount_cents * 2 })) } : e)));
    expect(failing(changed)).toContain("R-L4");
    expect(failing(run((s) => s.filter((e) => !e.source_key.startsWith("L20"))))).toContain("R-L4");
    const stray = run((s) => [...s, { id: "z", source_key: "L18:payment_expenses:ghost", kind: "event", period: "2026-06", lines: [{ account: "5000", fund: "OP", amount_cents: 1 }, { account: "1000", fund: "OP", amount_cents: -1, bank_account: "OPB" }] }]);
    expect(failing(stray)).toContain("R-L4");
  });

  it("R-L1 and R-L9 catch an entry that does not balance", () => {
    const r = run((s) => s.map((e) => (e.source_key.startsWith("L20") ? { ...e, lines: e.lines.slice(1) } : e)));
    expect(failing(r)).toEqual(expect.arrayContaining(["R-L1", "R-L9"]));
  });

  it("R-L2 catches a receivable that is not what the charge owes", () => {
    const i = input();
    i.charges[1]!.amount_remaining = 100;
    const derived = deriveLedger(i);
    const stored = planPosting(derived.entries, [], { today: i.today }).write.map((e, n) => ({ id: `s${n}`, source_key: e.source_key, kind: e.kind, period: e.period, lines: e.lines }));
    const r = checkLedger({ loans: [], derived, stored, today: i.today, charges: i.charges, allocations: [], funds, expenses: [], transfers: [] });
    expect(failing(r)).toContain("R-L2");
  });

  it("R-L5 catches ledger cash that disagrees with fund balances", () => {
    const r = run((s) => s.filter((e) => !e.source_key.startsWith("L18")));
    expect(failing(r)).toContain("R-L5");
  });
});

describe("R-L6 and R-L8", () => {
  it("R-L6 flags a payment whose fund is not its charge's fund unless a pair ties them", () => {
    const i = input();
    i.charges[0]!.fund = "RS";
    const derived = deriveLedger(i);
    const stored = planPosting(derived.entries, [], { today: i.today }).write.map((e, n) => ({ id: `s${n}`, source_key: e.source_key, kind: e.kind, period: e.period, entry_date: e.entry_date, lines: e.lines }));
    const r = checkLedger({ loans: [], derived, stored, today: i.today, operatingFund: "OP", charges: i.charges, allocations: i.allocations, funds, expenses: [], transfers: [] });
    expect(r.find((x) => x.rule === "R-L6")!.failures).toHaveLength(1);
  });

  it("R-L8 flags money left in 1050 for more than ten days", () => {
    const i = input();
    i.transactions = [{ id: "tc", status: "succeeded", method: "check", received_on: "2026-05-10" } as never];
    i.allocations = [{ id: "ac", kind: "payment", amount: 340, date: "2026-05-10", transaction: "tc", payment_request: "c1", fund: "OP", member: "m1" }];
    const derived = deriveLedger(i);
    const stored = planPosting(derived.entries, [], { today: i.today }).write.map((e, n) => ({ id: `s${n}`, source_key: e.source_key, kind: e.kind, period: e.period, entry_date: e.entry_date, lines: e.lines }));
    const r = checkLedger({ loans: [], derived, stored, today: i.today, charges: i.charges, allocations: [], funds, expenses: [], transfers: [] });
    expect(r.find((x) => x.rule === "R-L8")!.failures).toHaveLength(1);
    const fresh = checkLedger({ loans: [], derived, stored, today: "2026-05-15", charges: i.charges, allocations: [], funds, expenses: [], transfers: [] });
    expect(fresh.find((x) => x.rule === "R-L8")!.failures).toHaveLength(0);
  });
});

describe("trialBalance", () => {
  it("sums to zero by fund and together, with rows in chart order", () => {
    const i = input();
    const lines = deriveLedger(i).entries.flatMap((e) => e.lines);
    const tb = trialBalance(lines);
    expect(tb.total).toBe(0);
    for (const t of tb.fundTotals.values()) expect(t).toBe(0);
    const rows = trialBalanceRows(tb, "OP");
    expect(rows.map((r) => r.account)).toEqual([...rows.map((r) => r.account)].sort());
    expect(rows.reduce((s, r) => s + r.debit_cents - r.credit_cents, 0)).toBe(0);
  });
});
