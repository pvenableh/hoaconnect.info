/** How a project was paid for (core/shared/projects/funding.ts). Made-up figures, in cents. */
import { describe, expect, it } from "vitest";
import { projectFunding } from "#core/shared/projects/funding";

const row = (id: string, account: string, date: string, cents: number) => ({ id, account, date, cents });
const line = (r: string, cents: number, over: Record<string, unknown> = {}) => ({ row: r, cents, kind: "owner_payment", category: "assessment", fund: "sa", loan: null, ...over }) as any;
const base = {
  funds: new Set(["sa"]),
  accounts: [{ id: "a", balance: 700, on: "2026-05-31" }, { id: "b", balance: 50, on: "2026-04-30" }],
  rows: [] as any[], lines: [] as any[], loans: [] as any[],
  books: { owners: 0, balance: 0 }, today: "2026-06-01",
};

describe("what owners paid", () => {
  const rows = [row("old", "chk", "2023-01-01", 900), row("r1", "a", "2024-01-05", 1000), row("r2", "a", "2024-02-05", 500), row("r3", "chk", "2024-03-01", 300), row("r4", "a", "2024-03-02", 80), row("out", "a", "2024-03-03", -40)];
  const f = projectFunding({
    ...base, rows,
    lines: [line("r1", 600), line("r3", 300, { fund: "op" }), line("old", 900, { fund: "op" }), line("r4", 80, { kind: "transfer", fund: null, category: null })],
    books: { owners: 25, balance: 0 },
  });
  it("is what was labelled to the fund, and what the books recorded since", () => expect(f.owners).toBe(625));
  it("says what has no label, a part-labelled deposit by what is left of it, and never a payment out", () =>
    expect(f.unlabelled).toEqual({ count: 2, cents: 900 }));
  it("says assessments labelled to another fund, but not those from before the fund", () => expect(f.elsewhere).toBe(300));
  it("takes a refund to an owner off", () =>
    expect(projectFunding({ ...base, rows, lines: [line("r1", 1000), line("out", -40, { kind: "owner_refund" })] }).owners).toBe(960));
});

describe("the loan", () => {
  const rows = [row("d", "b", "2024-01-01", 1000), row("p1", "b", "2024-06-01", -400), row("p2", "b", "2025-06-01", -110), row("fee", "chk", "2023-12-01", -5)];
  const lines = [
    line("d", 1000, { kind: "loan_draw", category: null, loan: "l" }),
    line("p1", -400, { kind: "loan_principal", category: null, loan: "l" }),
    line("p2", -100, { kind: "loan_principal", category: null, loan: "l" }),
    line("p2", -10, { kind: "expense", category: "loan_interest", loan: "l" }),
    line("fee", -5, { kind: "expense", category: "bank_fees", loan: "l" }),
  ];
  const loan = { id: "l", openingOwed: null, openingOwedOn: null, entries: [] };
  it("covers what is still owed, and its interest and fees stand apart", () => {
    const f = projectFunding({ ...base, rows, lines, loans: [loan] });
    expect(f.loan).toEqual({ borrowed: 1000, repaid: 500, owed: 500 });
    expect([f.borrowingCost, f.owners]).toEqual([15, 0]);
  });
  it("counts as borrowed what a typed balance shows was drawn on statements nobody uploaded", () => {
    const f = projectFunding({ ...base, rows, lines, loans: [{ ...loan, openingOwed: 2000, openingOwedOn: "2025-01-01" }] });
    expect(f.loan).toEqual({ borrowed: 2400, repaid: 500, owed: 1900 });
  });
  it("counts the books' own entries, not an undone one or a lender's statement", () => {
    const e = (kind: string, over = {}) => ({ kind, date: "2026-01-01", principal: 0, interest: 0, fee: 0, ...over }) as any;
    const f = projectFunding({ ...base, loans: [{ ...loan, entries: [e("draw", { principal: 900 }), e("payment", { principal: 100, interest: 7 }), e("payment", { principal: 50, interest: 9, voided: true }), e("statement", { interest: 99 })] }] });
    expect(f.loan).toEqual({ borrowed: 900, repaid: 100, owed: 800 });
    expect(f.borrowingCost).toBe(7);
  });
  it("is nothing with no loan", () => expect(projectFunding(base).loan).toBeNull());
});

describe("what is left", () => {
  it("is the accounts' latest balances, dated by the oldest", () => expect(projectFunding(base)).toMatchObject({ left: 750, leftOn: "2026-04-30" }));
  it("is not said when one account's balance is not known", () =>
    expect(projectFunding({ ...base, accounts: [...base.accounts, { id: "c", balance: null, on: null }] })).toMatchObject({ left: null, leftOn: null }));
  it("is the books' balance when the fund has no account of its own", () =>
    expect(projectFunding({ ...base, accounts: [], books: { owners: 0, balance: 40 } })).toMatchObject({ left: 40, leftOn: null }));
});
