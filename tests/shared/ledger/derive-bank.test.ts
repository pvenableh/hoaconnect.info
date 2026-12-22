import { describe, expect, it } from "vitest";
import { makeDeriveBase, type DeriveInput } from "#core/shared/ledger/books/derive";
import { deriveBank, type BankRows } from "#core/shared/ledger/books/derive-bank";
import { c, expectBalanced, expectTable } from "./helpers";

const input = (over: Partial<DeriveInput> = {}): DeriveInput => ({
  operatingFund: "OP",
  today: "2026-06-20",
  mode: "test",
  bankAccounts: [
    { id: "OPB", fund: "OP", receives_payments: true },
    { id: "RSB", fund: "RS" },
  ],
  charges: [],
  transactions: [],
  allocations: [],
  expenses: [],
  transfers: [],
  deposits: [],
  ...over,
});
/** Group B on its own: the core pass is not run (it must leave loans to this group). */
const run = (rows: BankRows, over: Partial<DeriveInput> = {}) => {
  const base = makeDeriveBase(input(over));
  deriveBank(base, rows);
  return { entries: base.entries, gaps: base.gaps, skipped: base.skipped };
};
const row = (id: string, account: string, amount: number, over: Record<string, unknown> = {}) => ({ id, account, amount, date: "2026-06-10", match_kind: "none", source: "plaid", ...over });
const line = (id: string, rowId: string, kind: string, amount: number, over: Record<string, unknown> = {}) => ({ id, row: rowId, kind, amount, ...over });

describe("deriveBank: bank rows", () => {
  it("L24 interest stays in the account's fund", () => {
    const r = run({ rows: [row("r1", "RSB", 18)], lines: [line("l1", "r1", "bank_interest", 18)] });
    expect(r.gaps).toEqual([]);
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0]!.source_key).toBe("L24:bank_transactions:r1");
    expectTable(r.entries, [["RS", "1000", 18], ["RS", "4200", -18]]);
    expectBalanced(...r.entries);
  });

  it("L25 other money in, per line fund, G3 across funds", () => {
    const r = run({ rows: [row("r1", "OPB", 75)], lines: [line("l1", "r1", "other_income", 75, { fund: "OP" })] });
    expect(r.gaps).toEqual([]);
    expectTable(r.entries, [["OP", "1000", 75], ["OP", "4300", -75]]);
    const x = run({ rows: [row("r2", "OPB", 50)], lines: [line("l2", "r2", "other_income", 50, { fund: "RS" })] });
    expect(x.gaps).toEqual([]);
    expectBalanced(...x.entries);
    expect(x.entries[0]!.lines.some((l) => l.fund === "RS" && l.account === "4300")).toBe(true);
  });

  it("L26 a bank fee takes the account's fund and the fees account", () => {
    const r = run({ rows: [row("r1", "OPB", -12)], lines: [line("l1", "r1", "bank_fee", -12, { category: "bank_fees" })] });
    expect(r.gaps).toEqual([]);
    expectTable(r.entries, [["OP", "5080", 12], ["OP", "1000", -12]]);
  });

  it("L26 splits one row into lines", () => {
    const r = run({
      rows: [row("r1", "OPB", -100)],
      lines: [line("l1", "r1", "bank_fee", -40), line("l2", "r1", "expense", -60, { fund: "OP", category: "insurance" })],
    });
    expect(r.gaps).toEqual([]);
    expect(r.entries).toHaveLength(1);
    expectBalanced(...r.entries);
    expect(r.entries[0]!.lines.reduce((s, l) => s + (l.account === "1000" ? l.amount_cents : 0), 0)).toBe(-c(100));
  });

  it("posts nothing for matched, ignored, removed, pending, uploaded and unconfirmed rows", () => {
    const lines = ["a", "b", "c", "d", "e", "f"].map((id) => line(`l${id}`, id, "bank_interest", 5, id === "f" ? { suggested_from: "assistant" } : {}));
    const r = run({
      rows: [
        row("a", "OPB", 5, { match_kind: "ignored" }),
        row("b", "OPB", 5, { removed_at: "2026-06-11" }),
        row("c", "OPB", 5, { pending: true }),
        row("d", "OPB", 5, { source: "upload" }),
        row("e", "OPB", 5, { match_kind: "deposit" }),
        row("f", "OPB", 5),
      ],
      lines,
    });
    expect(r.entries).toEqual([]);
  });

  it("does not post a row matched to an expense (L18's), and skips parts that do not add up", () => {
    const r = run({
      rows: [row("a", "OPB", -20, { match_kind: "expense", expense: "e1" }), row("b", "OPB", 10)],
      lines: [line("la", "a", "expense", -20, { fund: "OP" }), line("lb", "b", "bank_interest", 4)],
    });
    expect(r.entries).toEqual([]);
    expect(Object.values(r.skipped)).toEqual([1]);
  });

  it("lists as gaps: wrong sign, unfunded other income", () => {
    const r = run({
      rows: [row("a", "OPB", 5), row("b", "OPB", 5)],
      lines: [line("la", "a", "bank_fee", 5), line("lb", "b", "other_income", 5)],
    });
    expect(r.entries).toEqual([]);
    expect(r.gaps.map((g) => g.rule).sort()).toEqual(["L25", "L26"]);
  });

  it("L19 vendor refund arriving as a row against a paid expense", () => {
    const r = run(
      { rows: [row("r1", "OPB", 200, { match_kind: "expense", expense: "e1" })] },
      { expenses: [{ id: "e1", status: "paid", category: "insurance", fund: "OP", amount: 500, paid_date: "2026-06-01" }] },
    );
    expect(r.gaps).toEqual([]);
    expectTable(r.entries, [["OP", "1000", 200], ["OP", "5000", -200]]);
  });
});

describe("deriveBank: loans (L22)", () => {
  const loan = { id: "x1", status: "done", kind: "fund_move", from_fund: "RS", to_fund: "OP", amount: 2000, date: "2026-06-05", is_loan: true, from_account: "RSB", to_account: "OPB" };
  it("a loan moved between banks", () => {
    const r = run({}, { transfers: [loan] });
    expect(r.gaps).toEqual([]);
    expectTable(r.entries, [["RS", "1210", 2000], ["RS", "1000", -2000], ["OP", "1000", 2000], ["OP", "2210", -2000]]);
    expectBalanced(...r.entries);
  });
  it("a loan with no banks named is Due to / Due from", () => {
    const r = run({}, { transfers: [{ ...loan, from_account: null, to_account: null }] });
    expect(r.gaps).toEqual([]);
    expectTable(r.entries, [["RS", "1210", 2000], ["RS", "1200", -2000], ["OP", "2200", 2000], ["OP", "2210", -2000]]);
  });
  it("a repayment turns the lines round (borrower to lender)", () => {
    const rep = { id: "x2", status: "done", kind: "fund_move", from_fund: "OP", to_fund: "RS", amount: 500, date: "2026-06-15", repays: "x1", from_account: "OPB", to_account: "RSB" };
    const r = run({}, { transfers: [rep as never] });
    expect(r.gaps).toEqual([]);
    expectTable(r.entries, [["RS", "1210", -500], ["RS", "1000", 500], ["OP", "1000", -500], ["OP", "2210", 500]]);
  });
  it("ignores a loan that is not done", () => {
    expect(run({}, { transfers: [{ ...loan, status: "proposed" }] }).entries).toEqual([]);
  });
});

describe("deriveBank: close-out (L30)", () => {
  const fund = (close_out: Record<string, unknown>) => ({ id: "SA", close_out });
  it("surplus returned in cash, from the fund's bank (Operating's when it has none)", () => {
    const r = run({ closedOutFunds: [fund({ kind: "return", cents: 40000, decided_on: "2026-06-18" })] });
    expect(r.gaps).toEqual([]);
    expectTable(r.entries, [["SA", "3200", 400], ["SA", "1200", -400], ["OP", "2200", 400], ["OP", "1000", -400]]);
    expectBalanced(...r.entries);
  });
  it("credit to owners is a gap: the record names no owners", () => {
    const r = run({ closedOutFunds: [fund({ kind: "credit", cents: 40000, decided_on: "2026-06-18" })] });
    expect(r.entries).toEqual([]);
    expect(r.gaps.map((g) => g.rule)).toEqual(["L30"]);
  });
  it("posts nothing with no record or nothing left", () => {
    expect(run({ closedOutFunds: [{ id: "SA", close_out: null }, fund({ kind: "return", cents: 0, decided_on: "2026-06-18" })] }).entries).toEqual([]);
  });
});
