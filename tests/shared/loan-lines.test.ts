/** Loan lines and every reader of line kinds (docs/plan-loan-tracking.md §4.1, §5.4, package LN.3). */
import { describe, expect, it } from "vitest";
import { LINE_KINDS, lineRefusal, LOAN_KINDS, normaliseLine, type LineContext, type LineDraft, type LineKind } from "#core/shared/bank/row-lines";
import { fundFigures, pastYearFigures } from "#core/shared/bank/past-year-figures";
import { yearSummary, type PastBankRow, type PastLine } from "#core/shared/bank/past-summary";
import { communityTotals } from "#core/shared/money/earlier-history";
import { REVIEW_KINDS } from "#core/shared/bank/past-review";
import { EXPENSE_CATEGORY_KEYS } from "#core/shared/finance/categories";
import { EXPENSE_ACCOUNT_BY_CATEGORY } from "#core/shared/ledger/chart";

const line = (kind: string, cents: number, extra: Partial<PastLine> = {}): PastLine => ({ cents, kind, unitId: null, fundId: "roof", category: null, forMonths: null, confirmed: true, ...extra });
const row = (id: string, cents: number, lines: PastLine[]): PastBankRow => ({ id, date: "2026-03-15", cents, name: "", accountId: "op", lines });

const funds = [{ id: "operating", name: "Operating", kind: "operating" }, { id: "roof", name: "Roof", kind: "special_assessment" }];
const accounts = [{ id: "op", label: "Checking", fundId: "operating" }];
const figuresOf = (rows: PastBankRow[]) => fundFigures({ year: 2026, startMonth: 1, rows, funds, accounts, years: [], accountClosing: new Map() });
const summaryOf = (rows: PastBankRow[]) => yearSummary({ year: 2026, startMonth: 1, startDate: null, rows, statements: [], accounts, units: [], funds });
const entriesOf = (rows: PastBankRow[], datedBy: "bank" | "month_for") => pastYearFigures({ year: 2026, startMonth: 1, rows, datedBy });
const totals = (rows: PastBankRow[]) => communityTotals(2026, 1, ["2026-03"], rows)!;

/**
 * What a line of each kind does, reader by reader. A new kind has no entry here
 * and fails the first test until someone says what it is.
 */
type Effect = "in" | "out" | "neither";
const EXPECTED: Record<LineKind, { sign: 1 | -1; figures: Effect; bankDated: Effect; fundMoves: boolean }> = {
  owner_payment: { sign: 1, figures: "in", bankDated: "in", fundMoves: true },
  paid_ahead: { sign: 1, figures: "neither", bankDated: "in", fundMoves: false },
  expense: { sign: -1, figures: "out", bankDated: "out", fundMoves: true },
  transfer: { sign: -1, figures: "neither", bankDated: "neither", fundMoves: true },
  bank_interest: { sign: 1, figures: "in", bankDated: "in", fundMoves: true },
  other_income: { sign: 1, figures: "in", bankDated: "in", fundMoves: true },
  bank_fee: { sign: -1, figures: "out", bankDated: "out", fundMoves: true },
  owner_refund: { sign: -1, figures: "out", bankDated: "out", fundMoves: true },
  not_ours: { sign: -1, figures: "neither", bankDated: "neither", fundMoves: false },
  // Left as unlabelled money, which the entries say as "Not yet labelled".
  unexplained: { sign: -1, figures: "out", bankDated: "out", fundMoves: false },
  loan_draw: { sign: 1, figures: "neither", bankDated: "neither", fundMoves: true },
  loan_principal: { sign: -1, figures: "neither", bankDated: "neither", fundMoves: true },
};

describe("every line kind", () => {
  it("is named by this table", () => {
    expect(Object.keys(EXPECTED).sort()).toEqual([...LINE_KINDS].sort());
  });

  for (const kind of LINE_KINDS) {
    const want = EXPECTED[kind];
    it(`${kind} is read as expected`, () => {
      const cents = want.sign * 1000;
      const rows = [row("r", cents, [line(kind, cents)])];
      const effect = (e: ReturnType<typeof entriesOf>): Effect => e[0]?.direction ?? "neither";
      expect(effect(entriesOf(rows, "month_for"))).toBe(want.figures);
      expect(effect(entriesOf(rows, "bank"))).toBe(want.bankDated);
      const t = totals(rows);
      expect(t.inCents ? "in" : t.outCents ? "out" : "neither").toBe(want.bankDated);
      expect(figuresOf(rows).funds.some((f) => f.shouldHoldCents !== 0)).toBe(want.fundMoves);
      const s = summaryOf(rows);
      const inTotals = s.totalIn.cents + s.totalOut.cents;
      expect(inTotals).toBe(LOAN_KINDS.has(kind) ? 0 : cents);
    });
  }

  it("leaves loan kinds out of what the assistant may suggest", () => {
    for (const k of LOAN_KINDS) expect(REVIEW_KINDS).not.toContain(k);
  });
});

describe("a draw and an equal payment", () => {
  const draw = row("d", 40_000_00, [line("loan_draw", 40_000_00)]);
  const payment = row("p", -6_245_14, [line("expense", -2_979_17, { category: "loan_interest" }), line("loan_principal", -3_265_97)]);

  it("adds nothing for the draw and only the interest for the payment", () => {
    for (const datedBy of ["bank", "month_for"] as const) {
      expect(entriesOf([draw, payment], datedBy)).toEqual([expect.objectContaining({ direction: "out", amount: 2979.17, category: "loan_interest" })]);
    }
    expect(totals([draw, payment])).toMatchObject({ inCents: 0, outCents: 2_979_17 });
    const s = summaryOf([draw, payment]);
    expect([s.totalIn.cents, s.totalOut.cents]).toEqual([0, -2_979_17]);
    expect(s.loans!.map((l) => [l.label, l.cents])).toEqual([["Loan money received", 40_000_00], ["Loan principal repaid", -3_265_97]]);
    expect(s.in).toEqual([]);
    expect(s.out.map((l) => l.label)).toEqual(["Loan interest"]);
  });

  it("keeps the loan's fund equal to the bank, though another fund's account paid", () => {
    const f = figuresOf([draw, payment]);
    const roof = f.funds.find((x) => x.fundId === "roof")!;
    expect(roof.loan!.cents).toBe(40_000_00 - 3_265_97);
    expect(f.funds.reduce((s, x) => s + x.shouldHoldCents, 0)).toBe(draw.cents + payment.cents);
    expect(roof.shouldHoldCents).toBe(draw.cents + payment.cents);
    expect(roof.elsewhereCents).toBe(roof.shouldHoldCents);
  });

  it("answers a year with no loan with no loan figure at all", () => {
    const rows = [row("x", -500, [line("expense", -500, { category: "other" })])];
    expect(summaryOf(rows)).not.toHaveProperty("loans");
    expect(figuresOf(rows).funds.every((f) => !("loan" in f))).toBe(true);
  });
});

describe("saving a loan line", () => {
  const ctx: LineContext = { startDate: "2027-01-01", fundsOn: true, yearClosed: false, units: new Set(), funds: new Set(["operating", "roof"]), loans: new Set(["L"]) };
  const fill = { accountFundId: "operating", fundsOn: true, loanFunds: new Map([["L", "roof"]]) };
  const refuse = (cents: number, l: Partial<LineDraft> & { kind: LineKind }) =>
    lineRefusal({ amountCents: cents, date: "2026-03-01", source: "upload" }, [normaliseLine({ amountCents: cents, ...l }, fill)], ctx)?.reason ?? null;

  it("takes the right sign and a known loan", () => {
    expect(refuse(100, { kind: "loan_draw", loanId: "L" })).toBeNull();
    expect(refuse(-100, { kind: "loan_principal", loanId: "L" })).toBeNull();
    expect(refuse(-100, { kind: "loan_draw", loanId: "L" })).toBe("sign");
    expect(refuse(100, { kind: "loan_principal", loanId: "L" })).toBe("sign");
    expect(refuse(100, { kind: "loan_draw" })).toBe("needs_loan");
    expect(refuse(-100, { kind: "loan_principal", loanId: "someone-else" })).toBe("needs_loan");
  });

  it("lets only interest and fees name a loan", () => {
    expect(refuse(-100, { kind: "expense", category: "loan_interest", loanId: "L" })).toBeNull();
    expect(refuse(-100, { kind: "expense", category: "bank_fees", loanId: "L" })).toBeNull();
    expect(refuse(-100, { kind: "expense", category: "loan_interest" })).toBeNull();
    expect(refuse(-100, { kind: "expense", category: "utilities", loanId: "L" })).toBe("loan_category");
  });

  it("uses the loan's fund and drops what the kind does not carry", () => {
    const out = normaliseLine({ amountCents: -1, kind: "loan_principal", loanId: "L", fundId: "operating", category: "other", vendorId: "v", unitId: "u" }, fill);
    expect(out).toMatchObject({ fundId: "roof", category: null, vendorId: null, unitId: null, loanId: "L" });
    expect(normaliseLine({ amountCents: -1, kind: "expense", category: "loan_interest", loanId: "L" }, fill).fundId).toBe("roof");
    expect(normaliseLine({ amountCents: -1, kind: "bank_fee", loanId: "L" }, fill).loanId).toBeNull();
  });

  it("keeps the twelve old categories on their ledger codes", () => {
    const codes = EXPENSE_CATEGORY_KEYS.filter((k) => k !== "loan_interest").map((k) => EXPENSE_ACCOUNT_BY_CATEGORY[k]);
    expect(codes).toEqual(["5000", "5010", "5020", "5030", "5040", "5050", "5060", "5070", "5080", "5090", "5100", "5110"]);
    expect(EXPENSE_ACCOUNT_BY_CATEGORY.loan_interest).toBe("5120");
  });
});
