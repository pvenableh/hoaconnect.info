/**
 * core/shared/reporting/finances.ts — the Finances reader. The tests FD.2 owes
 * (docs/spec-finance-dashboard.md §2, 1–9) and the plan's §4 shaping.
 */
import { describe, it, expect } from "vitest";
import { buildFinances, bankRowsWithoutCategory, fiscalMonths, type FinancesInput } from "#core/shared/reporting/finances";
import { entriesSinceFundOpenings, expenseEntriesFromExpenses, incomeEntriesFromAllocations, summarize } from "#core/shared/reporting/ledger";
import { fiscalYearOf } from "#core/shared/finance/reports";

const OP = "f-op";
const RES = "f-res";
const funds = [
  { id: OP, name: "Operating", kind: "operating", status: "active", owner_visible: true, opening_balance_date: "2026-01-01" },
  { id: RES, name: "Reserve", kind: "reserve", status: "active", owner_visible: true, opening_balance_date: null },
];
const requestTypes = new Map<string, string>([
  ["c-dues", "monthly_dues"],
  ["c-late", "late_fee"],
  ["c-int", "interest"],
  ["c-assess", "assessment"],
]);

const base = (over: Partial<FinancesInput> = {}): FinancesInput => ({
  viewer: "board",
  allocations: [],
  requestTypes,
  expenses: [],
  funds,
  startMonth: 1,
  today: "2027-06-15",
  ...over,
});

const pay = (id: string, date: string, amount: number, charge: string | null, extra: Record<string, unknown> = {}) => ({
  id,
  kind: charge ? "payment" : "credit",
  amount: String(amount.toFixed(2)),
  date,
  payment_request: charge,
  fund: null as string | null,
  transaction: { id: `tx-${id}`, method: "card" },
  ...extra,
});
const exp = (id: string, paid: string, amount: number, category: string, extra: Record<string, unknown> = {}) => ({
  id,
  status: "paid",
  title: `Expense ${id}`,
  amount: amount.toFixed(2),
  category,
  fund: null as string | null,
  paid_date: paid,
  expense_date: paid,
  vendor: null as string | null,
  vendor_ref: null as unknown,
  ...extra,
});

describe("the tests FD.2 owes", () => {
  it("1. all funds, a year: in and out equal summarize over books rule 4's entries, cut to the year", () => {
    const allocations = [
      pay("a1", "2026-12-20", 100, "c-dues"),
      pay("a2", "2027-01-05", 250, "c-dues"),
      pay("a3", "2027-03-01", 40, "c-late", { fund: RES }),
      pay("a4", "2027-04-10", -30, "c-dues", { kind: "refund" }),
      pay("a5", "2028-01-02", 500, "c-dues"),
    ];
    const expenses = [exp("e1", "2027-02-01", 1200, "insurance"), exp("e2", "2027-11-30", 75.5, "utilities", { fund: RES }), exp("e3", "2026-06-01", 10, "admin")];
    const r = buildFinances(base({ allocations, expenses, today: "2028-03-01", year: 2027 }));

    // Books rule 4's entries (core/shared/money/books-check.ts), then the year.
    const entries = entriesSinceFundOpenings(
      [
        ...incomeEntriesFromAllocations(allocations as never),
        ...expenseEntriesFromExpenses(expenses.map((e) => ({ amount: e.amount as never, fund: e.fund, expense_date: e.paid_date ?? e.expense_date }))),
      ],
      funds,
      OP
    ).filter((e) => e.date >= "2027-01-01" && e.date <= "2027-12-31");
    const s = summarize(entries);
    expect(r.period.kind).toBe("year");
    expect(r.moneyIn).toBe(s.totalIncome);
    expect(r.moneyOut).toBe(s.totalExpense);
    expect(r.moneyIn).toBe(260);
    expect(r.moneyOut).toBe(1275.5);
    expect(r.net).toBe(-1015.5);
  });

  it("2. a credit memo, a processing fee and a transfer move neither total, all funds or Reserve", () => {
    const plain = [pay("a1", "2027-02-01", 100, "c-dues"), pay("a2", "2027-02-01", 60, "c-dues", { fund: RES })];
    const noisy = [
      ...plain,
      // A credit memo with its credit_applied pair.
      pay("m1", "2027-03-01", 80, null, { transaction: { id: "tx-memo", method: "credit_memo" } }),
      pay("m2", "2027-03-01", -80, null, { kind: "credit_applied", transaction: { id: "tx-memo", method: "credit_memo" } }),
      pay("m3", "2027-03-01", 80, "c-dues", { kind: "credit_applied", transaction: { id: "tx-memo", method: "credit_memo" } }),
      // A $100 payment that carried a $3.25 convenience fee: only the $100 is allocated.
      pay("a3", "2027-04-01", 100, "c-dues", { transaction: { id: "tx-fee", method: "card", amount: "103.25", convenience_fee: "3.25" } }),
    ];
    // A done $5,000 Operating → Reserve transfer: the reader takes no transfers at all (spec §2).
    const transfer = { from_fund: OP, to_fund: RES, amount: "5000.00", status: "done", date: "2027-05-01" };
    const withTransfer = (over: Partial<FinancesInput>) => buildFinances({ ...base(over), transfers: [transfer] } as FinancesInput);

    const all = withTransfer({ allocations: noisy });
    expect(all.moneyIn).toBe(260);
    expect(all.moneyOut).toBe(0);
    const reserve = withTransfer({ allocations: noisy, fund: RES });
    expect(reserve.moneyIn).toBe(60);
    expect(reserve.moneyOut).toBe(0);
    expect(buildFinances(base({ allocations: plain, fund: RES })).moneyIn).toBe(60);
  });

  it("3. a prepayment in March applied in May counts once, in March", () => {
    const allocations = [
      pay("c1", "2027-03-10", 200, null),
      pay("c2", "2027-05-01", -200, null, { kind: "credit_applied" }),
      pay("c3", "2027-05-01", 200, "c-dues", { kind: "credit_applied" }),
    ];
    const r = buildFinances(base({ allocations }));
    expect(r.moneyIn).toBe(200);
    expect(r.months.find((m) => m.month === "2027-03")!.income).toBe(200);
    expect(r.months.find((m) => m.month === "2027-05")!.income).toBe(0);
    expect(r.incomeByType).toEqual([{ key: "paid_ahead", label: "Paid ahead", group: "paid_ahead", total: 200 }]);
  });

  it("4. a refund in a later month nets that month, in its charge's type", () => {
    const allocations = [pay("a1", "2027-01-10", 300, "c-assess"), pay("r1", "2027-04-02", -50, "c-assess", { kind: "refund" })];
    const r = buildFinances(base({ allocations }));
    expect(r.months.find((m) => m.month === "2027-01")!.income).toBe(300);
    expect(r.months.find((m) => m.month === "2027-04")!.income).toBe(-50);
    expect(r.incomeByType).toEqual([{ key: "assessments", label: "Assessments", group: "assessments", total: 250 }]);
    const april = buildFinances(base({ allocations, month: "2027-04" }));
    expect(april.period).toMatchObject({ kind: "month", start: "2027-04-01", end: "2027-04-30" });
    expect(april.moneyIn).toBe(-50);
  });

  it("5. an approved, unpaid expense is absent; paid Apr 2 for an expense dated Mar 28 sits in April", () => {
    const expenses = [
      exp("e1", "2027-04-02", 500, "maintenance", { expense_date: "2027-03-28" }),
      exp("e2", "2027-03-01", 900, "maintenance", { status: "approved", paid_date: null }),
      exp("e3", "2027-03-01", 900, "maintenance", { status: "submitted", paid_date: null }),
    ];
    const r = buildFinances(base({ expenses }));
    expect(r.moneyOut).toBe(500);
    expect(r.months.find((m) => m.month === "2027-03")!.expense).toBe(0);
    expect(r.months.find((m) => m.month === "2027-04")!.expense).toBe(500);
  });

  it("6. a fiscal year from July: Jun 30 2027 is FY 2027, Jul 1 2027 FY 2028; twelve buckets Jul–Jun", () => {
    expect(fiscalYearOf("2027-06-30", 7)).toBe(2027);
    expect(fiscalYearOf("2027-07-01", 7)).toBe(2028);
    expect(fiscalMonths(2027, 7)).toEqual(["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06"]);
    const allocations = [pay("a1", "2027-06-30", 10, "c-dues"), pay("a2", "2027-07-01", 20, "c-dues")];
    const fy27 = buildFinances(base({ allocations, startMonth: 7, today: "2027-08-15", year: 2027 }));
    expect(fy27.yearLabel).toBe("FY 2027 · Jul–Jun");
    expect(fy27.months).toHaveLength(12);
    expect(fy27.months[0]!.label).toBe("Jul");
    expect(fy27.moneyIn).toBe(10);
    const fy28 = buildFinances(base({ allocations, startMonth: 7, today: "2027-08-15" }));
    expect(fy28.year).toBe(2028);
    expect(fy28.period).toMatchObject({ kind: "year_to_date", start: "2027-07-01", end: "2027-08-15" });
    expect(fy28.moneyIn).toBe(20);
    expect(fy28.years).toEqual([2028, 2027]);
    expect(buildFinances(base({ startMonth: 1 })).yearLabel).toBe("2027");
  });

  it("7. a row before its fund's opening-balance date is absent", () => {
    const allocations = [pay("a1", "2025-12-31", 999, "c-dues"), pay("a2", "2025-12-31", 5, "c-dues", { fund: RES })];
    const expenses = [exp("e1", "2025-12-15", 400, "insurance")];
    const r = buildFinances(base({ allocations, expenses, today: "2026-02-01", year: 2025 }));
    // Operating opened 2026-01-01; Reserve has no date and keeps its row.
    expect(r.moneyIn).toBe(5);
    expect(r.moneyOut).toBe(0);
  });

  it("8. the owner answer: no member, unit or transaction id; a vendor's id only while vendors are shown; a hidden fund absent; Fees one figure", () => {
    const hidden = { id: "f-hidden", name: "Legal fund", kind: "special", status: "active", owner_visible: false, opening_balance_date: null };
    const vendor = { id: "v-acme-123", name: "Acme Lawns", hoa_member: null };
    const memberVendor = { id: "v-member-456", name: "Jane Owner", hoa_member: "m-jane-789" };
    const allocations = [
      pay("a1", "2027-02-01", 100, "c-dues", { member: "m-1", unit: "u-1" }),
      pay("a2", "2027-02-01", 25, "c-late"),
      pay("a3", "2027-02-01", 5, "c-int"),
      pay("a4", "2027-02-01", 1000, "c-dues", { fund: "f-hidden" }),
    ];
    const expenses = [
      exp("e-lawn-1", "2027-03-01", 300, "landscaping", { vendor_ref: vendor, vendor: "Acme" }),
      exp("e-refund-2", "2027-03-02", 40, "other", { vendor_ref: memberVendor, title: "Refund Jane Owner overpayment" }),
      exp("e-typed-3", "2027-03-03", 60, "other", { vendor: "Bob Smith", title: "Reimburse Bob Smith" }),
      exp("e-hid-4", "2027-03-04", 700, "professional", { fund: "f-hidden" }),
    ];
    const input = base({ viewer: "owner", allocations, expenses, funds: [...funds, hidden], memberNames: new Set(["bob smith"]), category: "other" });

    const r = buildFinances({ ...input, ownersSeeVendors: true });
    const json = JSON.stringify(r);
    for (const id of ["m-1", "u-1", "m-jane-789", "v-member-456", "tx-a1", "tx-a2", "e-lawn-1", "e-refund-2", "e-typed-3", "f-hidden"]) {
      expect(json).not.toContain(id);
    }
    expect(json).not.toContain("Jane Owner");
    expect(json).not.toContain("Bob Smith");
    expect(r.moneyIn).toBe(130);
    expect(r.moneyOut).toBe(400);
    expect(r.funds.map((f) => f.id)).toEqual([OP, RES]);
    expect(r.incomeByType).toEqual([
      { key: "dues", label: "Dues", group: "dues", total: 100 },
      { key: "fees", label: "Fees", group: "fees", total: 30 },
    ]);
    expect(r.lines).toEqual([
      { date: "2027-03-03", title: "Refund to an owner", amount: 60, vendor: null },
      { date: "2027-03-02", title: "Refund to an owner", amount: 40, vendor: null },
    ]);
    expect(r.byVendor).toEqual([
      { key: "v0", vendorId: "v-acme-123", kind: "vendor", name: "Acme Lawns", total: 300 },
      { key: "v1", vendorId: null, kind: "owner_refunds", name: "Refunds to owners", total: 100 },
    ]);
    expect(r.atBankNoCategory).toBeNull();

    // Vendors off (the default): no vendor view and no vendor on a line.
    const off = buildFinances({ ...input, category: "landscaping" });
    expect(off.byVendor).toBeNull();
    expect(JSON.stringify(off)).not.toContain("v-acme-123");
    expect(off.lines).toEqual([{ date: "2027-03-01", title: "Expense e-lawn-1", amount: 300 }]);

    // The board sees fees apart, the hidden fund, the vendor and the expense id.
    const board = buildFinances({ ...input, viewer: "board", category: "landscaping" });
    expect(board.moneyIn).toBe(1130);
    expect(board.incomeByType.map((i) => i.key)).toEqual(["dues", "late_fee", "interest"]);
    expect(board.lines).toEqual([{ date: "2027-03-01", title: "Expense e-lawn-1", amount: 300, vendor: "Acme Lawns", expenseId: "e-lawn-1" }]);
  });
});

describe("names inside a title, as an owner reads it", () => {
  const titles = (over: Partial<FinancesInput>, ...rows: Array<[string, Record<string, unknown>]>) =>
    buildFinances(
      base({ viewer: "owner", category: "maintenance", memberNames: new Set(["jane doe", "park"]), expenses: rows.map(([title, extra], i) => exp(`e${i}`, `2027-03-${20 - i}`, 10, "maintenance", { title, ...extra })), ...over })
    ).lines!.map((l) => l.title);
  const acme = { vendor_ref: { id: "v1", company: "Acme Roofing LLC", name: null, hoa_member: null }, vendor: "Acme Roofing LLC" };

  it("a vendor's name anywhere in it, without its LLC, or an old name of any vendor, reads as the category", () => {
    const rows: Array<[string, Record<string, unknown>]> = [["ACME roofing: flashing", acme], ["Sunshine Lawn visit", acme], ["New gutters", acme]];
    expect(titles({ vendorNames: ["Sunshine Lawn, Inc."] }, ...rows)).toEqual(["Repairs and maintenance", "Repairs and maintenance", "New gutters"]);
    // Vendors on: the titles are as typed.
    expect(titles({ vendorNames: ["Sunshine Lawn, Inc."], ownersSeeVendors: true }, ...rows)).toEqual(["ACME roofing: flashing", "Sunshine Lawn visit", "New gutters"]);
  });

  it("a member's full name in it is a refund to an owner, vendors on or off; one common word is not a name", () => {
    for (const ownersSeeVendors of [true, false]) {
      expect(titles({ ownersSeeVendors }, ["Repay Doe, Jane for keys", {}], ["Park benches", {}])).toEqual(["Refund to an owner", "Park benches"]);
    }
  });
});

describe("money inside an opening balance", () => {
  const opened = (op: string | null, res: string | null, over: Partial<FinancesInput> = {}) =>
    buildFinances(base({ funds: funds.map((f) => ({ ...f, opening_balance_date: f.id === OP ? op : res })), ...over })).openings;

  it("names each viewed fund that opened after the period starts, and no other", () => {
    expect(opened("2027-02-15", "2027-01-01")).toEqual([{ name: "Operating", date: "2027-02-15" }]);
    expect(opened("2027-02-15", null, { fund: RES })).toEqual([]);
    expect(opened("2027-02-15", null, { month: "2027-03" })).toEqual([]);
  });

  it("an owner is not told of a fund hidden from owners", () => {
    const hidden = { id: "f-hidden", name: "Legal fund", kind: "special", status: "active", owner_visible: false, opening_balance_date: "2027-02-15" };
    expect(buildFinances(base({ viewer: "owner", funds: [...funds, hidden] })).openings).toEqual([]);
    expect(buildFinances(base({ funds: [...funds, hidden] })).openings).toEqual([{ name: "Legal fund", date: "2027-02-15" }]);
  });

  it("a year from bank statements is not cut by it, so says nothing", () => {
    const entry = { date: "2026-03-01", direction: "out" as const, amount: 5, category: "admin", fund: OP };
    expect(opened("2027-01-01", null, { year: 2026, pastYears: [{ year: 2026, entries: [entry] }] })).toEqual([]);
  });
});

describe("edges", () => {
  it("a community with no fund yet shows its spending", () => {
    expect(buildFinances(base({ funds: [], expenses: [exp("e1", "2027-02-01", 12, "admin")] })).moneyOut).toBe(12);
  });

  it("one category budgeted twice at once is counted once", () => {
    const line = { kind: "expense", category: "utilities", amount: "1200", months: null };
    const r = buildFinances(base({ today: "2027-12-20", budgets: [{ fund: null, state: "adopted", lines: [line, { ...line }] }] }));
    expect(r.budget!.expense).toBe(1200);
  });

  it("February beside a leap February counts its 29th", () => {
    const r = buildFinances(base({ today: "2029-06-01", month: "2029-02", expenses: [exp("e1", "2028-02-29", 70, "admin")] }));
    expect(r.thisYearAndLast).toEqual([{ category: "admin", label: "Administration", thisYear: 0, lastYear: 70 }]);
  });
});

describe("the budget for the period (test 9)", () => {
  const insurance = { kind: "expense", category: "insurance", amount: "40000", months: [20000, 0, 0, 0, 0, 0, 20000, 0, 0, 0, 0, 0] };
  const utilities = { kind: "expense", category: "utilities", amount: "18000", months: null };
  const dues = { kind: "income", category: "dues", amount: "172800", months: null };
  const expenses = [exp("e1", "2027-01-15", 19500, "insurance"), exp("e2", "2027-02-10", 1700, "utilities"), exp("e3", "2027-03-10", 1700, "utilities")];

  it("to date in March: marks on each category and the fourth number", () => {
    const r = buildFinances(base({ expenses, today: "2027-03-20", budgets: [{ fund: null, state: "adopted", lines: [insurance, utilities, dues] }] }));
    expect(r.budget).toEqual({ draft: false, expense: 24500, income: 43200, difference: 1600, status: "under" });
    expect(r.byCategory).toEqual([
      { category: "insurance", label: "Insurance", total: 19500, budget: 20000 },
      { category: "utilities", label: "Utilities", total: 3400, budget: 4500 },
    ]);
    expect(r.incomeBudget).toEqual({ dues: 43200 });
    const march = buildFinances(base({ expenses, today: "2027-03-20", month: "2027-03", budgets: [{ fund: null, state: "adopted", lines: [insurance, utilities] }] }));
    expect(march.budget).toMatchObject({ expense: 1500, difference: -200, status: "over" });
    expect(march.byCategory.find((c) => c.category === "insurance")).toEqual({ category: "insurance", label: "Insurance", total: 0, budget: 0 });
  });

  it("no budget: no marks and no fourth number", () => {
    const r = buildFinances(base({ expenses, today: "2027-03-20" }));
    expect(r.budget).toBeNull();
    expect(r.incomeBudget).toBeNull();
    expect(r.byCategory.every((c) => c.budget === null)).toBe(true);
  });

  it("a draft shows to the board tagged, never to an owner; a hidden fund's budget never to an owner", () => {
    const draft = [{ fund: null, state: "draft", lines: [insurance] }];
    expect(buildFinances(base({ expenses, today: "2027-03-20", budgets: draft })).budget).toMatchObject({ draft: true, expense: 20000 });
    expect(buildFinances(base({ viewer: "owner", expenses, today: "2027-03-20", budgets: draft })).budget).toBeNull();
    const hiddenFunds = [{ ...funds[0]!, owner_visible: false }, funds[1]!];
    expect(buildFinances(base({ viewer: "owner", funds: hiddenFunds, today: "2027-03-20", budgets: [{ fund: null, state: "adopted", lines: [insurance] }] })).budget).toBeNull();
  });

  it("one fund reads that fund's budget only", () => {
    const budgets = [
      { fund: null, state: "adopted", lines: [insurance] },
      { fund: RES, state: "adopted", lines: [{ kind: "expense", category: "reserve_projects", amount: 1200 }] },
    ];
    expect(buildFinances(base({ today: "2027-03-20", budgets, fund: RES })).budget).toMatchObject({ expense: 300 });
    expect(buildFinances(base({ today: "2027-03-20", budgets })).budget).toMatchObject({ expense: 20300 });
  });
});

describe("by vendor", () => {
  it("top ten directory vendors, then everyone else, then no vendor yet (typed-only)", () => {
    const expenses = Array.from({ length: 12 }, (_, i) =>
      exp(`e${i}`, "2027-02-01", 100 * (i + 1), "maintenance", { vendor_ref: { id: `v${i}`, name: `Vendor ${i}`, hoa_member: null } })
    );
    expenses.push(exp("t1", "2027-02-02", 55, "other", { vendor: "Some Plumber" }), exp("t2", "2027-02-02", 5, "other"));
    const r = buildFinances(base({ expenses }));
    expect(r.byVendor).toHaveLength(12);
    expect(r.byVendor![0]).toEqual({ key: "v0", vendorId: "v11", kind: "vendor", name: "Vendor 11", total: 1200 });
    expect(r.byVendor![10]).toEqual({ key: "v10", vendorId: null, kind: "everyone_else", name: "Everyone else", total: 300 });
    expect(r.byVendor![11]).toEqual({ key: "v11", vendorId: null, kind: "no_vendor", name: "No vendor yet", total: 60 });
  });
});

describe("this year and last", () => {
  it("compares the same months of last year", () => {
    const expenses = [exp("e1", "2026-02-10", 100, "insurance"), exp("e2", "2026-09-10", 999, "insurance"), exp("e3", "2027-02-10", 150, "insurance"), exp("e4", "2026-03-01", 40, "admin")];
    const r = buildFinances(base({ expenses, today: "2027-03-15", funds: funds.map((f) => ({ ...f, opening_balance_date: null })) }));
    expect(r.thisYearAndLast).toEqual([
      { category: "insurance", label: "Insurance", thisYear: 150, lastYear: 100 },
      { category: "admin", label: "Administration", thisYear: 0, lastYear: 40 },
    ]);
    expect(r.years).toEqual([2027, 2026]);
  });
});

describe("payments at the bank with no category", () => {
  const rows = [
    { amount: "-120.00", date: "2027-02-01", match_kind: "none" },
    { amount: "-30.50", date: "2027-03-01", match_kind: null },
    { amount: "-99.00", date: "2027-03-01", match_kind: "expense" },
    { amount: "-10.00", date: "2027-03-01", pending: true },
    { amount: "-10.00", date: "2027-03-01", removed_at: "2027-03-02" },
    { amount: "500.00", date: "2027-03-01" },
    { amount: "-7.00", date: "2026-12-31" },
  ];

  it("counts open money-out rows in the period, board only", () => {
    expect(bankRowsWithoutCategory(rows, "2027-01-01", "2027-06-15")).toEqual({ count: 2, total: 150.5 });
    expect(buildFinances(base({ bankRows: rows })).atBankNoCategory).toEqual({ count: 2, total: 150.5 });
    expect(buildFinances(base({ bankRows: null })).atBankNoCategory).toBeNull();
    expect(buildFinances(base({ viewer: "owner", bankRows: rows })).atBankNoCategory).toBeNull();
  });
});

describe("a tapped vendor's lines", () => {
  // `company` is the vendor's name; `name` is an optional contact person.
  const v = (id: string, company: string | null, name: string | null = null) => ({ id, company, name, hoa_member: null });
  const expenses = [
    exp("e1", "2027-02-01", 300, "insurance", { vendor_ref: v("v1", "Acme") }),
    exp("e2", "2027-03-01", 200, "utilities", { vendor_ref: v("v1", "Acme") }),
    exp("e3", "2027-03-02", 50, "admin", { vendor_ref: v("v2", "Beta", "Bea Contact") }),
    exp("e4", "2027-03-03", 25, "admin", { vendor: "typed only" }),
    exp("e5", "2027-03-04", 7, "admin", { vendor_ref: v("v3", null, "Pat Person") }),
    exp("e6", "2027-03-05", 8, "admin", { vendor_ref: v("v4", "Acme") }),
  ];
  const key = (r: ReturnType<typeof buildFinances>, name: string, n = 0) => r.byVendor!.filter((b) => b.name === name)[n]!.key;

  it("names a vendor by its company, else its contact; never the bare word Vendor for a real one", () => {
    const names = buildFinances(base({ expenses })).byVendor!.map((b) => b.name);
    expect(names).toEqual(expect.arrayContaining(["Acme", "Beta", "Pat Person", "No vendor yet"]));
    expect(names).not.toContain("Vendor");
    expect(names).not.toContain("Bea Contact");
  });

  it("lists what the tapped row was paid, newest first; two vendors with one label keep separate lists", () => {
    const r = buildFinances(base({ expenses }));
    expect(r.byVendor!.filter((b) => b.name === "Acme")).toHaveLength(2);
    const first = buildFinances(base({ expenses, vendor: key(r, "Acme", 0) })).lines!.map((l) => l.amount);
    const second = buildFinances(base({ expenses, vendor: key(r, "Acme", 1) })).lines!.map((l) => l.amount);
    expect([...first, ...second].sort((a, b) => a - b)).toEqual([8, 200, 300]);
    expect(first.length + second.length).toBe(3);
    expect(first.length === 2 ? first : second).toEqual([200, 300]);
  });

  it("the untidied rows answer to their own key; an unknown key lists nothing", () => {
    const r = buildFinances(base({ expenses }));
    expect(buildFinances(base({ expenses, vendor: key(r, "No vendor yet") })).lines?.map((l) => l.title)).toEqual(["Expense e4"]);
    expect(buildFinances(base({ expenses, vendor: "v99" })).lines).toEqual([]);
    expect(buildFinances(base({ expenses })).lines).toBeNull();
  });

  it("an owner gets lines only when the community shows vendors", () => {
    expect(buildFinances(base({ expenses, viewer: "owner", vendor: "v0" })).lines).toBeNull();
    const shown = buildFinances(base({ expenses, viewer: "owner", ownersSeeVendors: true }));
    expect(buildFinances(base({ expenses, viewer: "owner", ownersSeeVendors: true, vendor: key(shown, "Acme", 0) })).lines?.length).toBeGreaterThan(0);
  });
});

describe("vendor names never reach owners while vendors are hidden", () => {
  const acme = { id: "v-1", company: "Acme Roofing", name: "Ann Contact", hoa_member: null };
  const expenses = [
    exp("a", "2027-03-01", 100, "maintenance", { title: "Acme Roofing", vendor_ref: acme, vendor: "Acme Roofing" }),
    exp("b", "2027-03-02", 50, "utilities", { title: "ann contact", vendor_ref: acme }),
    exp("c", "2027-03-03", 20, "admin", { title: "Zelle Jo Smith", vendor: "Typed Co" }),
    exp("d", "2027-03-04", 30, "insurance", { title: "typed co", vendor: "Typed Co" }),
    exp("e", "2027-03-05", 10, "other", { title: "Roof repair", vendor_ref: acme }),
  ];
  const owner = (category: string, ownersSeeVendors = false) => buildFinances(base({ viewer: "owner", expenses, category, ownersSeeVendors }));

  it("a title that is the vendor's label, company, contact or typed text reads as the category", () => {
    expect(owner("maintenance").lines!.map((l) => l.title)).toEqual(["Repairs and maintenance"]);
    expect(owner("utilities").lines!.map((l) => l.title)).toEqual(["Utilities"]);
    expect(owner("insurance").lines!.map((l) => l.title)).toEqual(["Insurance"]);
    expect(owner("other").lines!.map((l) => l.title)).toEqual(["Roof repair"]);
  });

  it("the owner JSON holds no vendor name anywhere with the switch off", () => {
    for (const c of ["maintenance", "utilities", "insurance", "other"]) {
      const json = JSON.stringify(owner(c));
      expect(json).not.toMatch(/Acme|Ann Contact/i);
    }
    expect(JSON.stringify(owner("insurance"))).not.toMatch(/Typed Co/i);
  });

  it("with the switch on the title stays as entered", () => {
    expect(owner("maintenance", true).lines![0]!.title).toBe("Acme Roofing");
  });
});
