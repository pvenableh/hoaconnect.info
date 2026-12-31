/** "It's a loan" (docs/plan-loan-tracking.md §4.3, §4.4, LN.5). Every name and figure is made up. */
import { describe, expect, it } from "vitest";
import { planLoanRows, splitLines, type LoanRow, type LoanRowLine, type SplitLoan } from "#core/shared/loans/split-rows";

const loan: SplitLoan = {
  id: "L",
  lender: "v-bank",
  lenderName: "First Harbor Bank",
  startDate: "2026-03-01",
  facts: {},
  terms: [{ from: "2027-01-01", rate: 6.5, pays: "equal", payment: 624514, firstDue: "2027-02-01", lastDue: "2037-01-01", dayCount: "month" }],
  entries: [{ kind: "draw", date: "2026-06-10", principal: 55_000_000 }],
};
const row = (id: string, date: string, cents: number, lines: LoanRowLine[] = []): LoanRow => ({ id, date, cents, name: "ACH FIRST HARBOR BANK", vendor: null, payeeKey: "harbor", lines });
const paid = (date: string, id = date) => row(id, date, -624514);
const line = (over: Partial<LoanRowLine>): LoanRowLine => ({ kind: "expense", amountCents: -624514, category: "other", confirmed: true, ...over });
const plan = (rows: LoanRow[], more: Partial<Parameters<typeof planLoanRows>[0]> = {}) => planLoanRows({ loan, onlyLoan: true, rows, ...more });
const parts = (p: ReturnType<typeof plan>) => p.rows.map((r) => [r.row.date, r.interest, r.principal, r.source ?? r.left]);

describe("the split of a lender's payments", () => {
  it("works oldest first, each on what was owed after the one before, and the parts add up", () => {
    const got = plan([paid("2027-03-01"), paid("2027-02-01")]);
    expect(parts(got)).toEqual([
      ["2027-02-01", 297917, 326597, "worked_out"],
      ["2027-03-01", 296148, 328366, "worked_out"],
    ]);
    expect(splitLines(got.rows[0]!, loan).map((l) => [l.kind, l.amountCents, l.category ?? null, l.vendorId ?? null, l.loanId, l.suggestedReason])).toEqual([
      ["expense", -297917, "loan_interest", "v-bank", "L", "Worked out at 6.50% by HOA Connect."],
      ["loan_principal", -326597, null, null, "L", "Worked out at 6.50% by HOA Connect."],
    ]);
  });

  it("takes the lender's own list before working it out, and nothing when neither answers", () => {
    const schedule = [{ due: "2027-02-01", interest: 300000, principal: 324514 }];
    const listed = { ...loan, terms: [{ ...loan.terms[0]!, schedule }] };
    expect(parts(plan([paid("2027-02-01")], { loan: listed }))).toEqual([["2027-02-01", 300000, 324514, "schedule"]]);
    const bare = plan([paid("2027-02-01")], { loan: { ...loan, terms: [] } });
    expect(parts(bare)).toEqual([["2027-02-01", null, null, "not_known"]]);
    expect(splitLines(bare.rows[0]!, loan)).toEqual([]);
  });

  it("an earlier payment with no split stops the later ones, until its interest is typed", () => {
    const rows = [row("odd", "2027-02-01", -10_000_000), paid("2027-03-01")];
    const got = plan(rows);
    expect(parts(got)).toEqual([
      ["2027-02-01", null, null, "odd_amount"],
      ["2027-03-01", null, null, "earlier_unlabelled"],
    ]);
    expect(got.rows[1]!.first).toBe("2027-02-01");
    const typed = plan(rows, { typed: new Map([["odd", 0]]) });
    expect(typed.rows.map((r) => r.source)).toEqual(["typed", "worked_out"]);
    expect(typed.rows[0]!.principal).toBe(10_000_000);
  });

  it("an unlabelled payment nobody asked about stops the split too", () => {
    const got = plan([paid("2027-02-01"), paid("2027-03-01", "asked")], { ids: ["asked"] });
    expect(parts(got)).toEqual([["2027-03-01", null, null, "earlier_unlabelled"]]);
  });

  it("an odd amount is never split by guess", () => {
    expect(parts(plan([row("a", "2027-02-01", -600000)]))).toEqual([["2027-02-01", null, null, "odd_amount"]]);
  });

  it("money in is loan money received, all of it", () => {
    const got = plan([row("in", "2026-03-03", 40_000_000)], { ids: ["in"], loan: { ...loan, entries: [] } });
    expect(got.rows[0]!.owedAfter).toBe(40_000_000);
    expect(splitLines(got.rows[0]!, loan)).toEqual([{ amountCents: 40_000_000, kind: "loan_draw", loanId: "L" }]);
  });
});

describe("payments labelled the old way", () => {
  const old = (id: string, date: string, over: Partial<LoanRowLine> = { note: "Loan payment" }) => row(id, date, -624514, [line(over)]);

  it("are found by the notes or the lender as vendor, and nothing else is", () => {
    const got = plan([
      old("note", "2027-02-01"),
      old("vendor", "2027-03-01", { vendor: "v-bank" }),
      old("transfer", "2027-04-01", { kind: "transfer", category: null, note: "Loan" }),
      old("fee", "2027-04-15", { vendor: "v-bank", category: "bank_fees" }),
      old("other", "2027-04-20", {}),
      old("done", "2027-04-25", { kind: "loan_principal", category: null, loan: "L" }),
    ]);
    expect(got.rows.map((r) => [r.row.id, r.old])).toEqual([["note", true], ["vendor", true], ["transfer", true]]);
  });

  it("with two loans a note alone does not say which", () => {
    expect(plan([old("note", "2027-02-01")], { onlyLoan: false }).rows).toEqual([]);
  });

  it("in a closed year or a shared month they are left and named, and later ones wait", () => {
    const got = plan([old("a", "2027-02-01"), old("b", "2027-03-01")], { kept: (r) => (r.id === "a" ? "shared" : null) });
    expect(got.kept.map((k) => [k.row.id, k.why])).toEqual([["a", "shared"]]);
    expect(parts(got)).toEqual([["2027-03-01", null, null, "earlier_unlabelled"]]);
  });
});
