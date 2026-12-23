/**
 * The year-end pack (docs/spec-month-close.md §9; package Y.2): every file ties to the trial balance. Made-up data.
 */
import { describe, expect, it } from "vitest";
import { accrualsLine, buildPack, type PackInput } from "#core/shared/ledger/pack/build";
import type { JournalLine } from "#core/shared/ledger/pack/journal";
import { buildStatements } from "#core/shared/ledger/statements/build";
import { TOTAL, cellCents, rowOf, type StatementLineIn } from "#core/shared/ledger/statements/common";

const L = (entry: string, entry_date: string, rule: string, fund: string, account: string, amount_cents: number, x: Partial<JournalLine> = {}): JournalLine => ({
  entry, entry_date, rule, kind: "event", memo: null, made_by: "app", source: null, fund, account, amount_cents, ...x,
});
const ann = { member: "m1", member_name: "Ann Lee", unit: "4" };
const bob = { member: "m2", member_name: "Bob Ray", unit: "7" };

const lines: JournalLine[] = [
  L("o1", "2025-12-31", "L28", "OP", "1000", 100000, { kind: "opening" }),
  L("o1", "2025-12-31", "L28", "OP", "3000", -100000, { kind: "opening" }),
  L("o1", "2025-12-31", "L28", "RS", "1000", 500000, { kind: "opening" }),
  L("o1", "2025-12-31", "L28", "RS", "3000", -500000, { kind: "opening" }),
  L("c1", "2026-02-01", "L1", "OP", "1100", 30000, { ...ann, charge: "ch1" }),
  L("c1", "2026-02-01", "L1", "OP", "4000", -30000),
  L("c2", "2026-02-01", "L1", "OP", "1100", 30000, { ...bob, charge: "ch2" }),
  L("c2", "2026-02-01", "L1", "OP", "4000", -30000),
  L("p1", "2026-02-10", "L4", "OP", "1000", 30000),
  L("p1", "2026-02-10", "L4", "OP", "1100", -30000, { ...ann, charge: "ch1" }),
  L("p2", "2026-02-12", "L4", "OP", "1000", 5000),
  L("p2", "2026-02-12", "L4", "OP", "2100", -5000, bob),
  L("w1", "2026-03-01", "L15", "OP", "4900", 10000),
  L("w1", "2026-03-01", "L15", "OP", "1100", -10000, { ...bob, charge: "ch2" }),
  L("e1", "2026-04-01", "L5", "OP", "5000", 12000),
  L("e1", "2026-04-01", "L5", "OP", "1000", -12000),
  L("t1", "2026-05-01", "L21", "OP", "3100", 20000),
  L("t1", "2026-05-01", "L21", "OP", "1000", -20000),
  L("t1", "2026-05-01", "L21", "RS", "1000", 20000),
  L("t1", "2026-05-01", "L21", "RS", "3100", -20000),
  L("a1", "2026-12-31", "L37", "OP", "5000", 7500, { kind: "adjusting", made_by: "board", approved: true }),
  L("a1", "2026-12-31", "L37", "OP", "2000", -7500, { kind: "adjusting", made_by: "board", approved: true }),
  // The closing entry rolls income, waivers, expense and transfers into 3000.
  L("x1", "2026-12-31", "L34", "OP", "4000", 60000, { kind: "closing" }),
  L("x1", "2026-12-31", "L34", "OP", "4900", -10000, { kind: "closing" }),
  L("x1", "2026-12-31", "L34", "OP", "5000", -19500, { kind: "closing" }),
  L("x1", "2026-12-31", "L34", "OP", "3100", -20000, { kind: "closing" }),
  L("x1", "2026-12-31", "L34", "OP", "3000", -10500, { kind: "closing" }),
  L("x1", "2026-12-31", "L34", "RS", "3100", 20000, { kind: "closing" }),
  L("x1", "2026-12-31", "L34", "RS", "3000", -20000, { kind: "closing" }),
];

const fixtureStatements = () => {
  const sl: StatementLineIn[] = lines.map((l) => ({ entry: l.entry, rule: l.rule, kind: l.kind as StatementLineIn["kind"], entry_date: l.entry_date, fund: l.fund, account: l.account, amount_cents: l.amount_cents, charge: l.charge ?? null } as StatementLineIn));
  const r = { start: "2026-01-01", end: "2026-12-31" };
  return buildStatements(
    {
      year: r,
      lines: sl.filter((l) => !(l.kind === "closing" && l.entry_date >= r.start)),
      funds: [{ id: "OP", name: "Operating", kind: "operating" }, { id: "RS", name: "Reserve", kind: "reserve", sirs: true }],
      chargeAccounts: { ch1: "4000", ch2: "4000" },
    },
    ["balance_sheet", "revenues_expenses", "reserve_schedule"],
  );
};

const input = (over: Partial<PackInput> = {}): PackInput => ({
  orgName: "Test Condominium",
  yearLabel: "2026",
  range: { start: "2026-01-01", end: "2026-12-31" },
  closed: true,
  madeOn: "2027-01-20T10:00:00Z",
  madeBy: "Pat Treasurer",
  rulesVersion: 1,
  tier: { name: "Compiled financial statements", citation: "s. 718.111(13), Fla. Stat.", effective_from: "2025-07-01" },
  revenueCents: 60000,
  lines,
  fundNames: { OP: "Operating", RS: "Reserve" },
  labels: {},
  statements: fixtureStatements(),
  charges: [
    { id: "ch1", request_type: "monthly_dues", due_date: "2026-02-01", fund: "OP" },
    { id: "ch2", request_type: "monthly_dues", due_date: "2026-02-01", fund: "OP" },
  ],
  bankNames: { OPB: "Operating checking" },
  bankChecks: [{ period: "2026-02", bank_account: "OPB", ledger_balance_cents: 135000, bank_balance_cents: 135000, bank_balance_source: "statement", on_the_way_cents: null, agrees: true }],
  periods: [{ period: "2026-02", state: "signed_off", checked_by: "u1", signed_by: "u2", signed_at: "2026-03-05T00:00:00Z" }],
  monthsWithoutStatement: ["2026-11"],
  transfers: [{ id: "t", date: "2026-05-01", from_fund: "OP", to_fund: "RS", cents: 20000, kind: "fund_move", is_loan: false, reason: "Reserve contribution", status: "done", approvals: [{ office: "treasurer", decision: "approve", at: "2026-04-28T00:00:00Z" }], vote: null }],
  budget: [{ fund: "OP", kind: "expense", category: "insurance", cents: 150000, adopted_on: "2025-12-01" }],
  sourceDocs: [{ kind: "expense", date: "2026-04-01", who: "Acme Insurance", cents: 12000, what: "Policy", file: "policy.pdf" }],
  unpaidBills: "entered",
  booksCheck: [{ rule: "R-L1", title: "Every entry balances in each fund", ok: true }],
  ...over,
});

const rowsOf = (text: string) => text.replace(/^\uFEFF/, "").trim().split("\r\n").slice(1).map((r) => r.split(","));

describe("the year-end pack", () => {
  const pack = buildPack(input());
  const file = (name: string) => pack.files.find((f) => f.name.startsWith(name))!;

  it("has the files the spec lists, each saying how it was made", () => {
    expect(pack.files.map((f) => f.name.slice(0, 2))).toEqual(["00", "01", "02", "03", "04", "05", "06", "07", "09", "10", "12", "13", "14", "15", "16"]);
    expect(pack.files.every((f) => f.how.length > 5)).toBe(true);
  });

  it("every tie to the trial balance holds", () => {
    expect(pack.checks.filter((c) => !c.ok)).toEqual([]);
    expect(pack.checks.map((c) => c.id).sort()).toEqual(["01", "02", "03", "04", "05", "06", "09", "13", "15"]);
  });

  it("02 sums to zero in each fund, before and after the closing entry", () => {
    const rows = rowsOf(file("02").text);
    for (const fund of ["Operating", "Reserve"]) {
      const mine = rows.filter((r) => r[0] === fund);
      for (const col of [3, 6, 8]) expect(mine.reduce((s, r) => s + Math.round(Number(r[col]) * 100), 0)).toBe(0);
    }
    // After the closing entry only balance-sheet accounts and the fund balance carry anything.
    const op = rows.filter((r) => r[0] === "Operating" && Number(r[8]) !== 0).map((r) => r[1]);
    expect(op.sort()).toEqual(["1000", "1100", "2000", "2100", "3000"]);
  });

  it("04 charges equal the receivable debits; 05 equals the receivable; 06 equals paid ahead", () => {
    const roll = rowsOf(file("04").text);
    expect(roll.map((r) => [r[0], r[6], r[7], r[8], r[9]])).toEqual([
      ["Ann Lee", "300.00", "0.00", "300.00", "0.00"],
      ["Bob Ray", "300.00", "100.00", "0.00", "200.00"],
    ]);
    const aging = rowsOf(file("05").text);
    expect(aging).toHaveLength(1);
    expect([aging[0]![0], aging[0]![1], aging[0]![6]]).toEqual(["Bob Ray", "7", "200.00"]);
    expect(rowsOf(file("06").text).map((r) => [r[0], r[3]])).toEqual([["Bob Ray", "50.00"]]);
  });

  it("09 lists the transfer with who approved it", () => {
    const r = rowsOf(file("09").text)[0]!;
    expect([r[0], r[1], r[2], r[3], r[4], r[7]]).toEqual(["2026-05-01", "Between funds", "Operating", "Reserve", "200.00", "treasurer 2026-04-28"]);
  });

  it("15 is the QuickBooks journal for the year, without the closing entry", () => {
    const j = file("15").text;
    expect(j).toContain("Journal No.,Journal Date,Account Name");
    expect(rowsOf(j).length).toBe(lines.filter((l) => l.kind !== "closing" && l.entry_date >= "2026-01-01").length);
  });

  it("the cover says how each file was made, which checks passed, the accruals line and who reviewed", () => {
    const cover = file("00").text;
    expect(cover).toContain("Not compiled, reviewed or audited");
    expect(cover).toContain("02-trial-balance-by-fund.csv: ");
    expect(cover).toContain("Passed: Trial balance sums to zero");
    expect(cover).toContain("Unpaid bills at year end: 1 bill, $75.00, entered by the board");
    expect(cover).toContain("No accountant reviewed these books.");
    expect(cover).toContain("No statement was uploaded for: 2026-11");
    expect(cover).not.toContain("DRAFT");
    expect(cover).toContain("Every file's totals agree with the trial balance.");
  });

  it("a year not closed makes a DRAFT pack", () => {
    expect(buildPack(input({ closed: false })).files[0]!.text).toContain("DRAFT");
  });

  it("a tie that fails is said on the cover, and the pack says not to hand it over", () => {
    const broken = lines.map((l, k) => (k === 6 ? { ...l, amount_cents: 31000 } : l));
    const p = buildPack(input({ lines: broken }));
    expect(p.checks.some((c) => !c.ok)).toBe(true);
    expect(p.files[0]!.text).toContain("DID NOT PASS");
    expect(p.files[0]!.text).toContain("Do not hand this pack over");
  });
});

describe("the year-end accruals line (spec §9, call 10)", () => {
  const range = { start: "2026-01-01", end: "2026-12-31" };
  it("none: expenses are recorded when paid, and nobody reviewed", () => {
    expect(accrualsLine({ unpaidBills: "none", lines: [], range })).toBe("The board reported no bills unpaid at year end. No accountant reviewed these books. Expenses are recorded when paid; nothing else was accrued.");
  });
  it("not answered: bills received but unpaid are not in the statements", () => {
    expect(accrualsLine({ unpaidBills: "not_answered", lines: [], range })).toMatch(/No one answered the unpaid-bills question.*not in these statements. No accountant reviewed/);
  });
  it("an accountant's entries replace the no-review line", () => {
    const acc = [L("z", "2026-12-31", "L33", "OP", "5000", 100, { kind: "adjusting", made_by: "accountant" }), L("z", "2026-12-31", "L33", "OP", "2010", -100, { kind: "adjusting", made_by: "accountant" })];
    const text = accrualsLine({ unpaidBills: "entered", lines: acc, range });
    expect(text).toContain("by an accountant (1 entry, file 13)");
    expect(text).not.toContain("No accountant reviewed");
  });
  it("left to the accountant with no entries still says nobody reviewed", () => {
    expect(accrualsLine({ unpaidBills: "left_to_accountant", lines: [], range })).toContain("No accountant reviewed these books.");
  });
});

describe("the statements in the pack foot to its trial balance (file 01 against file 02)", () => {
  const sl: StatementLineIn[] = lines.map((l) => ({ entry: l.entry, rule: l.rule, kind: l.kind as StatementLineIn["kind"], entry_date: l.entry_date, fund: l.fund, account: l.account, amount_cents: l.amount_cents, charge: l.charge ?? null }));
  const range = { start: "2026-01-01", end: "2026-12-31" };
  const statements = buildStatements(
    {
      year: range,
      lines: sl.filter((l) => !(l.kind === "closing" && l.entry_date >= range.start)),
      funds: [{ id: "OP", name: "Operating", kind: "operating" }, { id: "RS", name: "Reserve", kind: "reserve", sirs: true }],
      chargeAccounts: { ch1: "4000", ch2: "4000" },
    },
    ["balance_sheet", "revenues_expenses", "reserve_schedule"],
  );
  const pack = buildPack(input({ statements }));

  it("total assets on the balance sheet equal the trial balance's asset balances, interfund left out", () => {
    const tb = pack.files.find((f) => f.name.startsWith("02"))!.text.replace(/^\uFEFF/, "").trim().split("\r\n").slice(1).map((r) => r.split(","));
    const assets = tb.filter((r) => r[1]! >= "1000" && r[1]! < "2000" && !["1200", "1210"].includes(r[1]!)).reduce((s, r) => s + Math.round(Number(r[6]) * 100), 0);
    expect(cellCents(rowOf(statements.find((s) => s.id === "balance_sheet")!, "total_assets"), TOTAL)).toBe(assets);
  });
  it("the reserve schedule is a file of its own", () => {
    const f = pack.files.find((x) => x.name.startsWith("10"))!;
    expect(f.text).toContain("Reserve");
    expect(pack.files.find((x) => x.name.startsWith("01"))!.text).toContain("Balance sheet");
  });
});

describe("the pack's checks compare two sources (R.1 e)", () => {
  const failing = (over: Partial<PackInput>) => buildPack(input(over)).checks.filter((c) => !c.ok).map((c) => c.id);
  it("pass on consistent books", () => {
    expect(failing({})).toEqual([]);
  });
  it("01 fails when a statement's total is not the trial balance's", () => {
    const statements = fixtureStatements();
    rowOf(statements.find((s) => s.id === "balance_sheet")!, "total_assets")!.cells[TOTAL] = 1;
    expect(failing({ statements })).toContain("01");
  });
  it("01 fails with no statement to compare", () => {
    expect(failing({ statements: [] })).toContain("01");
  });
  it("04 fails when the roll names a charge that is not a payment request", () => {
    expect(failing({ charges: [{ id: "ch1", request_type: "monthly_dues", due_date: "2026-02-01", fund: "OP" }] })).toContain("04");
  });
});

describe("the pack's plain words (walk #12)", () => {
  it("writes dollars with commas and says '1 entry', not '1 entries'", () => {
    const p = buildPack(input({ revenueCents: 19000000 }));
    const cover = p.files.find((f) => f.name.startsWith("00"))!.text;
    expect(cover).toContain("$190,000.00");
    expect(cover).not.toContain("$190000.00");
    expect(p.checks.find((c) => c.id === "13")!.detail).toMatch(/^1 entry$/);
  });
});
