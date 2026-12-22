/** The journal file (docs/spec-month-close.md §11; package Y.5). Made-up ids only. */
import { describe, it, expect } from "vitest";
import { qboJournalCsv, fullJournalCsv, numberEntries, unbalanced, QBO_HEADER, type JournalLine } from "#core/shared/ledger/pack/journal";
import { toCsv, dollars } from "#core/shared/ledger/pack/csv";

const L = (entry: string, entry_date: string, fund: string, account: string, amount_cents: number, extra: Partial<JournalLine> = {}): JournalLine => ({ entry, entry_date, rule: "L1", kind: "event", memo: null, made_by: "app", source: null, fund, account, amount_cents, ...extra });
const lines: JournalLine[] = [
  L("e2", "2026-11-05", "OP", "1000", 25000, { memo: "Payment, \"Unit 4\"" }),
  L("e2", "2026-11-05", "OP", "1100", -25000, { member_name: "Ann Lee", unit: "4" }),
  L("e1", "2026-11-01", "OP", "1100", 25000, { member_name: "Ann Lee", unit: "4", memo: "November dues" }),
  L("e1", "2026-11-01", "OP", "4000", -25000),
  L("e3", "2026-12-01", "OP", "1200", 1000),
  L("e3", "2026-12-01", "OP", "3000", -1000),
  L("e3", "2026-12-01", "RS", "2200", 1000),
  L("e3", "2026-12-01", "RS", "3000", -1000),
];
const names = { OP: "Operating", RS: "Reserve" };

describe("journal numbers", () => {
  it("run by month and are stable: date, then entry id", () => {
    const n = numberEntries(lines);
    expect([...new Set(n.map((l) => `${l.entry}:${l.no}`))]).toEqual(["e1:202611001", "e2:202611002", "e3:202612001"]);
  });
});

describe("journal numbers do not move with the file (R.1 f)", () => {
  const closing = [L("e0", "2026-12-31", "OP", "4000", 100, { kind: "closing" }), L("e0", "2026-12-31", "OP", "3000", -100, { kind: "closing" })];
  const universe = [...lines, ...closing];
  const noOf = (ls: JournalLine[], numbering?: JournalLine[]) => Object.fromEntries(numberEntries(ls, numbering).map((l) => [l.entry, l.no]));
  it("a file that leaves the closing entry out numbers the same as the full file", () => {
    const withClosing = noOf(universe);
    const without = noOf(lines, universe);
    for (const e of ["e1", "e2", "e3"]) expect(without[e]).toBe(withClosing[e]);
  });
  it("a month's file numbers its entries as the year's file does", () => {
    const november = lines.filter((l) => l.entry_date.startsWith("2026-11"));
    expect(noOf(november, universe)).toEqual({ e1: 202611001, e2: 202611002 });
  });
  it("an entry added late in December leaves November alone", () => {
    const late = [...universe, L("e9", "2026-12-15", "OP", "5000", 5), L("e9", "2026-12-15", "OP", "1000", -5)];
    const before = noOf(lines, universe);
    const after = noOf(lines, late);
    expect(after.e1).toBe(before.e1);
    expect(after.e2).toBe(before.e2);
  });
});

describe("the QuickBooks Online file", () => {
  const csv = qboJournalCsv({ lines, fundNames: names });
  const rows = csv.replace(/^\uFEFF/, "").trim().split("\r\n");
  it("starts with the columns Intuit's page names, then Name and Class", () => {
    expect(rows[0]).toBe(QBO_HEADER.join(","));
    expect(rows[0]).toBe("Journal No.,Journal Date,Account Name,Journal/Description,Debits,Credits,Name,Class");
  });
  it("writes dates month first, debits and credits in separate columns, the owner on receivable lines, the fund as class", () => {
    expect(rows[1]).toBe('202611001,11/01/2026,1100 Owners\' receivable,November dues,250.00,,Ann Lee,Operating');
    expect(rows[3]).toContain('"Payment, ""Unit 4"""');
    expect(rows[2]).toContain(",,250.00,,Operating");
  });
  it("balances: each journal number sums to zero, and each fund inside it", () => {
    expect(unbalanced(lines)).toEqual([]);
    // Read the file back as a spreadsheet would: debits less credits, by journal number.
    const sum = new Map<string, number>();
    for (const r of rows.slice(1)) {
      const c = r.match(/("([^"]|"")*"|[^,]*)(,|$)/g)!.map((x) => x.replace(/,$/, ""));
      sum.set(c[0]!, (sum.get(c[0]!) ?? 0) + Math.round(Number(c[4] || 0) * 100) - Math.round(Number(c[5] || 0) * 100));
    }
    expect([...sum.values()].every((v) => v === 0)).toBe(true);
    expect(rows.length).toBe(lines.length + 1);
  });
  it("opens as a spreadsheet: BOM, CRLF, one row per line", () => {
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.split("\r\n").length).toBe(lines.length + 2);
  });
});

describe("the full file", () => {
  it("carries every field and ISO dates", () => {
    const rows = fullJournalCsv({ lines, fundNames: names }).replace(/^\uFEFF/, "").trim().split("\r\n");
    expect(rows[0]).toContain("Rule,Kind,Source,Memo,Fund,Account");
    expect(rows[1]).toContain("2026-11-01");
    expect(rows[1]).toContain("Ann Lee,4,app,e1");
  });
});

describe("balance check", () => {
  it("finds an entry that does not balance, in total or inside a fund", () => {
    expect(unbalanced([L("x", "2026-11-01", "OP", "1000", 100), L("x", "2026-11-01", "OP", "4000", -90)])).toEqual([{ no: 202611001, cents: 10 }, { no: 202611001, fund: "OP", cents: 10 }]);
    expect(unbalanced([L("x", "2026-11-01", "OP", "1000", 100), L("x", "2026-11-01", "RS", "4000", -100)]).length).toBe(2);
  });
});

describe("csv safety", () => {
  it("a text cell that starts like a formula is made harmless; numbers are untouched", () => {
    expect(toCsv(["a"], [["=SUM(A1)"], [-5]])).toBe("\uFEFFa\r\n'=SUM(A1)\r\n-5\r\n");
    expect(toCsv(["a"], [["-12.50"], ["-x"]])).toBe("\uFEFFa\r\n-12.50\r\n'-x\r\n");
    expect(dollars(5)).toBe("0.05");
    expect(dollars(-123456)).toBe("-1234.56");
  });
});
