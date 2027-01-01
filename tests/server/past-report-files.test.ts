/**
 * The year summary PDF carries the fund figures ("What each fund should hold",
 * docs/spec-past-books.md §7.4) the Summary tab shows: the table, where each
 * fund's money sits, and the owner payments not split (PB.9, Peter 2026-12-13).
 */
import { describe, expect, it } from "vitest";
import { fundNotes, linesCsv, summaryDoc } from "#core/server/utils/past-report-files";
import type { PastReport, PastReportData } from "#core/server/utils/past-report";

const fig = (cents: number) => ({ cents, rows: cents ? [{ id: "r1", cents }] : [] });

function report(notSplit = 0): PastReport {
  const fund = (fundId: string, name: string, over: Record<string, unknown>) => ({
    fundId, name, kind: null, openingCents: 0, openingFrom: "typed", collected: fig(0), otherIncome: fig(0), spent: fig(0), moved: fig(0),
    shouldHoldCents: 0, accountIds: [], heldCents: null, heldBy: [], elsewhereCents: 0, ...over,
  });
  return {
    year: 2026, orgName: "Acme", startDate: "2027-01-01", canEditRecords: true, closed: false, compare: null, rows: {}, hasRates: true, otherFundRows: 0,
    openingFundsTyped: null, openingCents: 0, closingCents: 0, totalIn: fig(0), totalOut: fig(0), in: [], out: [], notLabelled: [],
    accounts: [{ accountId: "chk", label: "Operating checking ••6789", openingCents: 0, in: fig(0), out: fig(0), closingCents: 0, months: [], openingCheck: null }],
    fundFigures: {
      year: 2026,
      operatingFundId: "op",
      notSplit: fig(notSplit),
      funds: [
        fund("op", "Operating", { collected: fig(4_560_000), shouldHoldCents: 3_000_000, accountIds: ["chk"], heldCents: 7_130_000 }),
        fund("sa", "Special assessment", { collected: fig(4_130_000), shouldHoldCents: 4_130_000, heldBy: ["chk"], elsewhereCents: 4_130_000 }),
      ],
    },
  } as unknown as PastReport;
}

describe("the summary PDF's fund figures", () => {
  it("draws What each fund should hold, a row per fund", () => {
    const t = summaryDoc(report()).tables.find((x) => x.title === "What each fund should hold");
    expect(t?.head).toEqual(["Fund", "First day", "Collected", "Other income", "Spent", "Moved", "Should hold"]);
    expect(t?.body).toEqual([
      ["Operating (first day typed, not from statements)", "$0.00", "$45,600.00", "$0.00", "$0.00", "$0.00", "$30,000.00"],
      ["Special assessment (first day typed, not from statements)", "$0.00", "$41,300.00", "$0.00", "$0.00", "$0.00", "$41,300.00"],
    ]);
  });

  it("says which account holds a fund's money, as the Summary tab does", () => {
    expect(fundNotes(report())).toEqual([
      "Operating: its accounts held $71,300.00 at the year's end, other funds' money included.",
      "Operating checking ••6789 holds $41,300.00 that belongs to Special assessment.",
    ]);
    expect(summaryDoc(report()).notes).toContain("Operating checking ••6789 holds $41,300.00 that belongs to Special assessment.");
  });

  it("names owner payments not split by fund", () => {
    expect(summaryDoc(report(150_000)).notes).toContain("Owner payments not split by fund: $1,500.00. The fund figures leave them out until they are split.");
    expect(summaryDoc(report()).notes.some((n) => n.includes("not split"))).toBe(false);
  });

  it("says how many payments moved through another fund's account, and nothing when none did", () => {
    const notes = (n: number) => summaryDoc({ ...report(), otherFundRows: n }).notes.filter((x) => x.includes("another fund's account."));
    expect(notes(14)).toEqual(["14 payments moved through another fund's account. The year's CSV lists them."]);
    expect(notes(1)).toEqual(["1 payment moved through another fund's account. The year's CSV lists it."]);
    expect(notes(0)).toEqual([]);
  });

  it("draws no fund table when there are no funds", () => {
    const r = report();
    r.fundFigures = { ...r.fundFigures, funds: [] };
    expect(summaryDoc(r).tables.some((x) => x.title === "What each fund should hold")).toBe(false);
    expect(fundNotes(r)).toEqual([]);
  });
});

describe("the lines CSV", () => {
  const data = (accountFund: string | null) => {
    const row = (id: string, cents: number) => ({ id, date: "2026-03-04", cents, name: id, accountId: "chk", lines: [] });
    const line = (amount: number, kind: string, fund: string | null) => ({ amount, kind, fund, confirmed_by: "u" });
    return {
      report: { year: 2026, rows: Object.fromEntries(["a", "b", "c", "d", "e", "f"].map((id) => [id, { year: 2026 }])), fundFigures: { operatingFundId: "op" } },
      bankRows: [row("a", -12_000), row("b", 38_000), row("c", -5_000), row("d", -100_000), row("e", 4_000_000), row("f", -120_000)],
      lines: new Map([
        ["a", [line(-120, "expense", "sa")]],
        ["b", [line(380, "owner_payment", "sa")]],
        ["c", [line(-50, "expense", "op")]],
        ["d", [line(-1000, "transfer", "sa")]],
        // Loan money is in the loan's fund (docs/plan-loan-tracking.md §4.1).
        ["e", [line(40_000, "loan_draw", "sa")]],
        ["f", [line(-1200, "loan_principal", "sa")]],
      ]),
      names: { unit: new Map(), fund: new Map(), vendor: new Map(), account: new Map([["chk", "Checking ••1234"]]) },
      accountFunds: new Map(accountFund ? [["chk", accountFund]] : []),
    } as unknown as PastReportData;
  };
  const last = (csv: string) => csv.trim().split("\r\n").map((r) => r.split(",").at(-1));

  it("says which account the money moved through, where its fund is another", () => {
    expect(last(linesCsv(data("op")))).toEqual(["another fund's account", "Paid from Checking ••1234", "Received in Checking ••1234", "", "", "Received in Checking ••1234", "Paid from Checking ••1234"]);
  });

  it("says nothing with funds off", () => {
    expect(last(linesCsv(data(null))).slice(1)).toEqual(["", "", "", "", "", ""]);
  });
});
