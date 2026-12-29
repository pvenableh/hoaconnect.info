/**
 * Monthly totals typed by the board (docs/spec-finance-dashboard.md §6,
 * docs/spec-finance-year-parts.md §2.3): a month's one source, what the page shows for a typed year, the sheet's form
 * and the Community Ledger's wording.
 */
import { describe, expect, it } from "vitest";
import { buildFinances, recordedMoneyMonths, type FinancesInput } from "#core/shared/reporting/finances";
import { financesCsv } from "#core/shared/finance/finances-csv";
import { changedMonthLines, endedMonths, formOf, formTotal, monthEnd, monthYear, parseAmount, readForm, readMonthLines, switchRefusal, typingRefusal, type MonthFacts, type MonthLine } from "#core/shared/finance/month-totals";
import { buildMonthTotalsEntry } from "#core/shared/ledger/entries";
import { ownerVendorYears } from "#core/shared/finance/vendor-page";

const FUNDS = [
  { id: "f-op", name: "Operating", kind: "operating", status: "active", owner_visible: true, opening_balance_date: null, date_created: "2024-01-01" },
  { id: "f-res", name: "Reserve", kind: "reserve", status: "active", owner_visible: false, opening_balance_date: null, date_created: "2024-01-02" },
] as any[];
const line = (kind: "income" | "expense", category: string, amount: number, fund: string | null = null): MonthLine => ({ kind, category, fund, amount });
const typedMonth = (month: string, out: number, over: Record<string, unknown> = {}) => ({ month, lines: [line("income", "dues", 1000), line("expense", "utilities", out)], closingBalance: 5000, statement: null, ...over });
const paid = (date: string, amount: number, category = "utilities", over: Record<string, unknown> = {}) => ({ id: `e-${date}-${amount}`, status: "paid", title: "Bill", amount, category, fund: null, paid_date: date, expense_date: date, vendor: "Acme", vendor_ref: null, ...over }) as any;
const build = (over: Partial<FinancesInput> = {}) =>
  buildFinances({ viewer: "owner", today: "2027-05-20", startMonth: 1, funds: FUNDS, allocations: [], expenses: [], requestTypes: new Map(), budgets: [], ...over } as FinancesInput);

describe("one source for a month", () => {
  it("three typed months: an owner sees their figures, balances and nothing to open", () => {
    const a = build({ totalsOnly: true, typedMonths: [typedMonth("2027-03", 300), typedMonth("2027-01", 100), typedMonth("2027-02", 200, { closingBalance: -20, statement: "file-feb" })] });
    expect(a).toMatchObject({ year: 2027, moneyIn: 3000, moneyOut: 600, yearSources: { 2027: ["typed"] }, totalsOnly: true, byVendor: null, openings: [], period: { kind: "year_to_date", start: "2027-01-01", end: "2027-03-31" } });
    expect(a.typedMonths).toEqual([
      { month: "2027-01", label: "January 2027", closingBalance: 5000, statement: null },
      { month: "2027-02", label: "February 2027", closingBalance: -20, statement: "file-feb" },
      { month: "2027-03", label: "March 2027", closingBalance: 5000, statement: null },
    ]);
    expect(financesCsv(a)).toContain("Source,January 2027: entered by the board,");
  });

  it("an expense in a typed month changes nothing, one in a later month counts (YP.1 §2.3); after the switch recorded money shows", () => {
    const expenses = [paid("2027-04-02", 77)];
    const inMonth = build({ viewer: "board", expenses: [paid("2027-01-09", 55)], typedMonths: [typedMonth("2027-01", 100)], category: "utilities", month: "2027-01" });
    expect(inMonth).toMatchObject({ moneyOut: 100, lines: [] });
    expect(JSON.stringify(inMonth)).not.toContain("e-2027-01-09-55");
    const typed = build({ viewer: "board", expenses, typedMonths: [typedMonth("2027-01", 100)], category: "utilities" });
    expect(typed.moneyOut).toBe(177);
    expect(typed.lines!.map((l) => l.amount)).toEqual([77, 100]);
    const switched = build({ viewer: "board", expenses, typedMonths: [] });
    expect(switched).toMatchObject({ moneyOut: 77, moneyIn: 0, typedMonths: null });
  });

  it("typed 2025 beside live 2027, and typed over a shared past year", () => {
    const a = build({ year: 2026, expenses: [paid("2027-02-01", 50), paid("2026-02-01", 40)], typedMonths: [typedMonth("2025-02", 10)], pastYears: [{ year: 2025, entries: [{ date: "2025-02-01", direction: "out", amount: 999, category: "utilities", fund: null } as any] }] });
    expect(a.years).toEqual(expect.arrayContaining([2027, 2026, 2025]));
    expect(a.yearSources[2026]).not.toContain("statements");
    expect(a.thisYearAndLast.find((r) => r.category === "utilities")).toMatchObject({ thisYear: 40, lastYear: 10 });
    expect(a.comparedMonths).toEqual(["2026-02"]);
  });

  it("the comparison covers only months with records in both years (YP.1 §2.5)", () => {
    const a = build({ expenses: [paid("2026-02-10", 20), paid("2026-06-10", 900)], typedMonths: [typedMonth("2027-01", 5), typedMonth("2027-02", 5)] });
    // January 2026 has no records, so January 2027 is left out too.
    expect(a.thisYearAndLast.find((r) => r.category === "utilities")).toMatchObject({ thisYear: 5, lastYear: 20 });
  });

  it("a hidden fund's lines reach no owner", () => {
    const months = [{ ...typedMonth("2027-01", 100), lines: [line("expense", "utilities", 100), line("expense", "maintenance", 4321, "f-res")] }];
    expect(JSON.stringify(build({ typedMonths: months }))).not.toContain("4321");
    expect(build({ viewer: "board", typedMonths: months }).moneyOut).toBe(4421);
  });

  it("a Records community opens on its newest typed year", () => {
    expect(build({ totalsOnly: true, typedMonths: [typedMonth("2025-12", 5)] }).year).toBe(2025);
    expect(build({ typedMonths: [typedMonth("2025-12", 5)] }).year).toBe(2027);
    expect(build({ totalsOnly: true, expenses: [paid("2027-01-04", 5)], typedMonths: [typedMonth("2025-12", 5)] }).year).toBe(2027);
  });

  it("money inside an opening balance does not make a month recorded; money in does", () => {
    const funds = [{ ...FUNDS[0], opening_balance_date: "2027-03-01" }];
    const months = (expenses: any[], allocations: any[] = []) => [...recordedMoneyMonths({ funds, expenses, allocations, requestTypes: new Map() })].sort();
    expect(months([paid("2027-02-01", 5)])).toEqual([]);
    expect(months([paid("2027-04-01", 5)], [{ kind: "payment", amount: 9, date: "2027-05-02", fund: null, payment_request: null }])).toEqual(["2027-04", "2027-05"]);
  });

  it("an owner's vendor page leaves out only the typed month", () => {
    const base = { expenses: [paid("2026-02-01", 5), paid("2027-02-01", 6), paid("2027-03-01", 7)], funds: FUNDS, startMonth: 1, booksStart: null, memberNames: new Set<string>() };
    expect(ownerVendorYears(base)!.map((y) => y.year)).toEqual([2027, 2026]);
    expect(ownerVendorYears({ ...base, typedMonths: ["2027-02"] })!.map((y) => [y.year, y.paid])).toEqual([[2027, 7], [2026, 5]]);
  });
});

describe("refusals (spec-finance-year-parts §2.3)", () => {
  const f = (over: Partial<MonthFacts>): MonthFacts => ({ typed: false, setAside: false, recorded: false, shared: false, beforeStart: false, ...over });
  const may = "May 2027";
  it("typing: recorded money is allowed; a shared or set-aside month is not", () => {
    expect(typingRefusal(may, f({}))).toBeNull();
    expect(typingRefusal(may, f({ recorded: true }))).toBeNull();
    // A month already typed may be changed, shared or not.
    expect(typingRefusal(may, f({ typed: true, shared: true }))).toBeNull();
    expect(typingRefusal(may, f({ shared: true }))).toBe("May 2027 is shared with owners from Past Years. Shorten the sharing there before you type it.");
    expect(typingRefusal(may, f({ setAside: true }))).toBe("May 2027 uses recorded money. To use the typed figures again, choose Use Typed Months.");
  });
  it("switching one month", () => {
    expect(switchRefusal(may, "recorded", f({ typed: true, recorded: true }))).toBeNull();
    expect(switchRefusal(may, "recorded", f({ typed: true }))).toContain("no recorded money");
    expect(switchRefusal(may, "recorded", f({ typed: true, recorded: true, beforeStart: true }))).toContain("before your books start");
    expect(switchRefusal(may, "recorded", f({ recorded: true }))).toContain("no typed figures in use");
    expect(switchRefusal(may, "typed", f({ setAside: true, recorded: true }))).toBeNull();
    expect(switchRefusal(may, "typed", f({ setAside: true, shared: true }))).toContain("Shorten the sharing");
    expect(switchRefusal(may, "typed", f({}))).toContain("no typed figures set aside");
  });
});

describe("the sheet", () => {
  it("reads amounts, and only the closing balance may be negative", () => {
    expect([parseAmount("$1,200.50"), parseAmount(""), parseAmount("-5", true)]).toEqual([1200.5, 0, -5]);
    for (const bad of ["-5", "12abc", "1.234"]) expect(parseAmount(bad)).toBeNaN();
    const form = { ...formOf(null), amounts: { "expense:utilities:": "10.10", "expense:utilities:f-res": "5", "income:dues:": "" }, closing: "-3" };
    expect(readForm(form)).toEqual({ lines: [line("expense", "utilities", 10.1), line("expense", "utilities", 5, "f-res")], closing: -3 });
    expect(formTotal(form, "expense")).toBe(15.1);
    expect(readForm({ ...form, closing: "" })).toHaveProperty("error");
    expect(readForm({ ...form, amounts: { "expense:utilities:": "x" } })).toEqual({ error: "Utilities: use a number, such as 1200 or 1,200.50." });
  });
  it("takes only known categories and funds", () => {
    expect(readMonthLines([line("expense", "utilities", 1), line("expense", "utilities", 2)])).toEqual([line("expense", "utilities", 3)]);
    expect(readMonthLines([line("expense", "nope", 1)])).toBeNull();
    expect(readMonthLines([line("expense", "utilities", -1)])).toBeNull();
    expect(readMonthLines([line("expense", "utilities", 1, "theirs")], new Set(["f-res"]))).toBeNull();
    expect(readMonthLines("x")).toBeNull();
  });
  it("knows months", () => {
    expect(endedMonths("2027-01-31", 2)).toEqual(["2026-12", "2026-11"]);
    expect(monthEnd("2028-02")).toBe("2028-02-29");
    expect(monthYear("2026-08", 7)).toBe(2027);
  });
});

it("the Ledger says what changed, for the board only", () => {
  const changes = changedMonthLines([line("expense", "utilities", 900)], [line("expense", "utilities", 1100)]);
  const e = buildMonthTotalsEntry({ kind: "changed", month: "2027-05", reason: "A late bill", changes, balance: { from: 10, to: 20 }, newStatement: false, organizationId: "o", organizationName: null, actor: { userId: "u", name: "Tess", email: null } as any, occurredAt: "2027-06-01T00:00:00Z" });
  expect(e).toMatchObject({ event_type: "month_totals_changed", visibility: "board" });
  expect(e.summary).toBe("Tess changed the typed totals for May 2027: A late bill. Utilities $900.00 → $1,100.00; Closing balance $10.00 → $20.00.");
});
