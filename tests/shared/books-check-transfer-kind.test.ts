/** Books rule 27 (docs/plan-payments-easy.md §15): a move between banks changes no fund's balance. */
import { describe, expect, it, vi } from "vitest";
import { booksReadSpecs, checkBooks, type BooksRows } from "#core/shared/money/books-check";

// Set to break the reader rule 27 watches.
const broken = vi.hoisted(() => ({ on: false }));
vi.mock("#core/shared/funds/bank-move", async (orig) => {
  const m = await orig<typeof import("#core/shared/funds/bank-move")>();
  return { ...m, isBankMove: (t: { kind?: string | null }) => !broken.on && m.isBankMove(t) };
});

const rows = (transfers: any[]): BooksRows => ({
  funds: [
    { id: "op", name: "Operating", kind: "operating", status: "active", opening_balance: "1000.00", opening_balance_date: "2026-01-01" },
    { id: "res", name: "Reserve", kind: "reserve", status: "active", opening_balance: "0.00", opening_balance_date: "2026-01-01" },
  ],
  charges: [], transactions: [], allocations: [], expenses: [], transfers,
});
const move = (id: string, kind: string | null, extra = {}) => ({ id, from_fund: "op", to_fund: "res", amount: "640.00", status: "done", date: "2026-12-09", kind, ...extra });
const rule27 = (transfers: any[]) => checkBooks(rows(transfers), { mode: "test", now: new Date("2026-12-15T12:00:00Z") }).rules.find((r) => r.rule === 27)!;

describe("rule 27", () => {
  it("reads the kind", () => {
    expect(booksReadSpecs("o").transfers.fields).toContain("kind");
  });

  it("passes a fund move and a bank move side by side", () => {
    expect(rule27([move("a", "fund_move"), move("b", "bank_move")])).toMatchObject({ ok: true, checked: 2, failures: [] });
  });

  it("names a done transfer that does not say what it is", () => {
    expect(rule27([move("a", null), move("b", "loan"), move("c", null, { status: "proposed" })]).failures.map((f) => f.rows[0])).toEqual([
      { collection: "fund_transfers", id: "a" },
      { collection: "fund_transfers", id: "b" },
    ]);
  });

  it("fails both funds, naming the move, should a reader count a bank move in a balance", () => {
    broken.on = true;
    try {
      const r = rule27([move("b", "bank_move")]);
      expect(r.ok).toBe(false);
      expect(r.failures.map((f) => f.message)).toEqual([
        "Operating: balance $360.00, its own report $360.00, without moves between banks $1000.00",
        "Reserve: balance $640.00, its own report $640.00, without moves between banks $0.00",
      ]);
      expect(r.failures[0]!.rows).toEqual([{ collection: "fund_transfers", id: "b" }]);
    } finally {
      broken.on = false;
    }
  });
});
