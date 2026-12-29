/**
 * Reading uploaded statements (docs/spec-past-books.md §2): CSV with a column
 * map (signed, or debit and credit), OFX, the add-up proof, the balance jump
 * and the dedupe rule. The fixtures are a year (2025) of one account: 148
 * rows, opening $43,210.99, closing $237,868.22 (tests/fixtures/statements,
 * made by make-fixtures.py).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  balanceJump, columnMapProblem, csvHeaders, dedupeImport, feedHorizon, jumpText, looksLikeOfx, ofxDate, parseCsv, parseMoney, parseStatementDate, proveImport,
  readCsvStatement, readOfxStatement, trimStatement, uploadExternalId, type ColumnMap, type StoredRow,
} from "#core/shared/bank/statement-import";

const file = (name: string) => readFileSync(resolve(__dirname, "../fixtures/statements", name), "utf8");
const SIGNED: ColumnMap = { date: "Date", dateFormat: "MM/DD/YYYY", description: "Description", amount: "Amount", balance: "Balance" };
const SPLIT: ColumnMap = { date: "Posting Date", dateFormat: "YYYY-MM-DD", description: "Memo", debit: "Debit", credit: "Credit", balance: "Running Balance" };
const OPENING = 4321099;
const CLOSING = 23786822;
const sum = (rows: ReadonlyArray<{ cents: number }>) => rows.reduce((s, r) => s + r.cents, 0);

describe("small readers", () => {
  it("parses quoted cells, doubled quotes, commas and line breaks in quotes, CRLF and a BOM", () => {
    expect(parseCsv('\uFEFFa,b\r\n"x, y","say ""hi"""\r\n"two\nlines",3')).toEqual([["a", "b"], ["x, y", 'say "hi"'], ["two\nlines", "3"]]);
    expect(csvHeaders(" Date , Amount\n1,2")).toEqual(["Date", "Amount"]);
  });

  it("reads money: $, thousands, parentheses and signs", () => {
    expect(parseMoney("$1,234.56")).toBe(123456);
    expect(parseMoney("(12.00)")).toBe(-1200);
    expect(parseMoney("-$5")).toBe(-500);
    expect(parseMoney("12.50-")).toBe(-1250);
    expect(parseMoney("")).toBeNull();
    expect(parseMoney("twelve")).toBeNaN();
    expect(parseMoney("1,23.00")).toBeNaN();
  });

  it("reads US dates in each format and refuses impossible ones", () => {
    expect(parseStatementDate("03/14/2025", "MM/DD/YYYY")).toBe("2025-03-14");
    expect(parseStatementDate("3/4/25", "M/D/YY")).toBe("2025-03-04");
    expect(parseStatementDate("2025-03-14", "YYYY-MM-DD")).toBe("2025-03-14");
    expect(parseStatementDate("02/30/2025", "MM/DD/YYYY")).toBeNull();
    expect(parseStatementDate("3/4/25", "MM/DD/YYYY")).toBeNull();
    expect(ofxDate("20250314120000.000[-5:EST]")).toBe("2025-03-14");
  });

  it("names what a column map is missing", () => {
    const headers = ["Date", "Description", "Amount", "Balance"];
    expect(columnMapProblem(SIGNED, headers)).toBeNull();
    expect(columnMapProblem({ ...SIGNED, amount: null }, headers)).toMatch(/amount/);
    expect(columnMapProblem({ ...SIGNED, debit: "Amount" }, headers)).toMatch(/one amount column/);
    expect(columnMapProblem({ ...SIGNED, date: "When" }, headers)).toMatch(/date column/);
    expect(columnMapProblem(null, headers)).toBeTruthy();
  });
});

describe("a year of statements", () => {
  it("CSV, signed amount, newest first, with a trailing total: 148 rows that add up", () => {
    const s = readCsvStatement(file("year-signed.csv"), SIGNED);
    expect(s.problems).toEqual([]);
    expect(s.rows).toHaveLength(148);
    expect(s.skipped).toEqual([149]);
    expect([s.periodStart, s.periodEnd]).toEqual(["2025-01-01", "2025-12-28"]);
    expect([s.openingCents, s.closingCents]).toEqual([OPENING, CLOSING]);
    expect(proveImport({ openingCents: s.openingCents!, closingCents: s.closingCents!, rowCents: s.rows.map((r) => r.cents) })).toEqual({ addsUp: true, gapCents: 0 });
    expect(balanceJump(s.rows, s.openingCents)).toBeNull();
    expect(s.rows.find((r) => r.name.includes("BUD"))!.name).toBe('ZELLE FROM "BUD" JONES');
    // `n` is the line in the file: the newest row is line 1.
    expect(s.rows[s.rows.length - 1]!.n).toBe(1);
  });

  it("CSV, debit and credit, oldest first, parenthesised balances: the same rows", () => {
    const s = readCsvStatement(file("year-debit-credit.csv"), SPLIT);
    const signed = readCsvStatement(file("year-signed.csv"), SIGNED);
    expect(s.problems).toEqual([]);
    expect([s.openingCents, s.closingCents]).toEqual([OPENING, CLOSING]);
    expect(s.rows.map((r) => [r.date, r.cents, r.name])).toEqual(signed.rows.map((r) => [r.date, r.cents, r.name]));
    expect(sum(s.rows)).toBe(CLOSING - OPENING);
  });

  it("OFX: rows with FITIDs, LEDGERBAL closing, opening = closing − Σ, the last four only", () => {
    const text = file("year.ofx");
    expect(looksLikeOfx(text)).toBe(true);
    const s = readOfxStatement(text);
    expect(s.problems).toEqual([]);
    expect(s.rows).toHaveLength(148);
    expect([s.openingCents, s.closingCents]).toEqual([OPENING, CLOSING]);
    expect([s.periodStart, s.periodEnd]).toEqual(["2025-01-01", "2025-12-31"]);
    expect(s.accountLast4).toBe("6789");
    expect(JSON.stringify(s)).not.toContain("123456789");
    expect(new Set(s.rows.map((r) => r.fitid)).size).toBe(148);
  });

  it("OFX 2.x (XML, closed leaves) reads the same", () => {
    const xml = `<?xml version="1.0"?><?OFX OFXHEADER="200"?><OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKACCTFROM><ACCTID>9991234</ACCTID></BANKACCTFROM><BANKTRANLIST><DTSTART>20250101</DTSTART><DTEND>20250131</DTEND>
      <STMTTRN><TRNTYPE>CREDIT</TRNTYPE><DTPOSTED>20250105</DTPOSTED><TRNAMT>100.00</TRNAMT><FITID>A1</FITID><NAME>ZELLE FROM A &amp; B</NAME></STMTTRN>
      <STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20250107</DTPOSTED><TRNAMT>-25.50</TRNAMT><FITID>A2</FITID><NAME>WATER</NAME><MEMO>JAN</MEMO></STMTTRN>
      </BANKTRANLIST><LEDGERBAL><BALAMT>1074.50</BALAMT></LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
    const s = readOfxStatement(xml);
    expect(s.rows.map((r) => [r.date, r.cents, r.name, r.fitid])).toEqual([["2025-01-05", 10000, "ZELLE FROM A & B", "A1"], ["2025-01-07", -2550, "WATER JAN", "A2"]]);
    expect([s.openingCents, s.closingCents, s.accountLast4]).toEqual([100000, 107450, "1234"]);
  });
});

describe("a file with a row removed", () => {
  const text = file("year-signed.csv").split(/\r?\n/);
  // Line 60 after the header (a Zelle row in the middle of the year).
  const gone = readCsvStatement(file("year-signed.csv"), SIGNED).rows.find((r) => r.n === 60)!;
  const cut = [...text.slice(0, 60), ...text.slice(61)].join("\n");

  it("does not add up: the gap is the missing row, and the jump is named after the row before", () => {
    const s = readCsvStatement(cut, SIGNED);
    expect(s.rows).toHaveLength(147);
    const proof = proveImport({ openingCents: s.openingCents!, closingCents: s.closingCents!, rowCents: s.rows.map((r) => r.cents) });
    expect(proof).toEqual({ addsUp: false, gapCents: gone.cents });
    const jump = balanceJump(s.rows, s.openingCents)!;
    expect(jump.jumpCents).toBe(gone.cents);
    expect(jump.date >= gone.date).toBe(true);
    expect(jump.after! <= gone.date).toBe(true);
    expect(jumpText(jump)).toMatch(/^The balance jumps by \$[\d,]+\.\d\d after [A-Z][a-z]{2} \d+: a row may be missing\.$/);
  });
});

describe("dedupeImport (§2.3)", () => {
  const row = (n: number, date: string, cents: number) => ({ n, date, cents, name: `r${n}`, balanceCents: null });
  const stored = (id: string, date: string, cents: number, source = "plaid", dateCreated = `2026-01-01T00:00:0${id.length}Z`): StoredRow => ({ id, date, cents, source, dateCreated });

  it("numbers rows of one key: two same-day same-amount rows against one stored is one new", () => {
    const d = dedupeImport([row(1, "2025-06-10", 150000), row(2, "2025-06-10", 150000)], [stored("s1", "2025-06-10", 150000, "upload")], { horizon: null });
    expect(d.alreadyHere.map((r) => r.n)).toEqual([1]);
    expect(d.create.map((r) => r.n)).toEqual([2]);
  });

  it("never near-matches: a day apart is two rows", () => {
    const d = dedupeImport([row(1, "2025-06-11", 150000)], [stored("s1", "2025-06-10", 150000)], { horizon: null });
    expect(d.create).toHaveLength(1);
  });

  it("an OFX row whose external id is stored is already here", () => {
    const d = dedupeImport([{ ...row(1, "2025-01-05", 100), externalId: "ofx:a:F1" }], [{ ...stored("s1", "2025-01-06", 999, "upload"), externalId: "ofx:a:F1" }], { horizon: null });
    expect(d.alreadyHere).toHaveLength(1);
  });

  it("on a linked account the feed wins from its horizon; feed rows the statement lacks are named", () => {
    const feed = [stored("p1", "2025-11-03", -5000), stored("p2", "2025-11-20", 7000), stored("p3", "2025-12-02", 100)];
    const horizon = feedHorizon(feed, true);
    expect(horizon).toBe("2025-11-03");
    expect(feedHorizon(feed, false)).toBeNull();
    const d = dedupeImport([row(1, "2025-10-30", 100), row(2, "2025-11-03", -5000), row(3, "2025-11-10", 2500)], feed, { horizon, periodStart: "2025-10-01", periodEnd: "2025-11-30" });
    expect(d.create.map((r) => r.n)).toEqual([1]);
    expect(d.alreadyHere.map((r) => r.n)).toEqual([2]);
    expect(d.notInFeed.map((r) => r.n)).toEqual([3]);
    expect(d.notOnStatement.map((r) => r.id)).toEqual(["p2"]);
  });

  it("the same year again adds nothing", () => {
    const s = readCsvStatement(file("year-signed.csv"), SIGNED);
    const first = dedupeImport(s.rows, [], { horizon: null });
    expect(first.create).toHaveLength(148);
    const kept = first.create.map((r, i) => stored(`u${i}`, r.date, r.cents, "upload"));
    const again = dedupeImport(readCsvStatement(file("year-debit-credit.csv"), SPLIT).rows, kept, { horizon: null });
    expect(again.create).toEqual([]);
    expect(again.alreadyHere).toHaveLength(148);
  });

  it("uploaded rows get ids that cannot collide with Plaid's", () => {
    expect(uploadExternalId({ format: "csv", accountId: "a", importId: "i", n: 7 })).toBe("upload:i:7");
    expect(uploadExternalId({ format: "ofx", accountId: "a", importId: "i", n: 7, fitid: "F9" })).toBe("ofx:a:F9");
  });
});

describe("pending rows: a blank balance at the newest end", () => {
  const HEAD = "Date,Description,Amount,Balance";
  const read = (...lines: string[]) => readCsvStatement([HEAD, ...lines].join("\n"), SIGNED);

  it("leaves them out, and the closing balance is the newest finished row's", () => {
    const s = read("03/05/2025,PENDING B,-1.00,", "03/05/2025,PENDING A,-2.00,", "03/02/2025,B,-5.00,105.00", "03/01/2025,A,10.00,110.00");
    expect(s.pending?.map((r) => r.name)).toEqual(["PENDING B", "PENDING A"]);
    expect([s.rows.length, s.closingCents, s.openingCents, s.periodEnd]).toEqual([2, 10500, 10000, "2025-03-02"]);
  });

  it("finds them at the bottom of an oldest-first file, and by the blanks when the ends share a day", () => {
    expect(read("03/01/2025,A,10.00,110.00", "03/02/2025,P,-5.00,").pending?.map((r) => r.name)).toEqual(["P"]);
    expect(read("03/01/2025,A,10.00,110.00", "03/01/2025,P,-5.00,").pending?.map((r) => r.name)).toEqual(["P"]);
    expect(read("03/01/2025,P,-5.00,", "03/01/2025,A,10.00,110.00").pending?.map((r) => r.name)).toEqual(["P"]);
  });

  it("a file with no balances still has them all, and a blank in the middle stays", () => {
    expect(read("03/02/2025,A,1.00,", "03/01/2025,B,1.00,").pending).toBeUndefined();
    const s = read("03/03/2025,C,1.00,103.00", "03/02/2025,B,1.00,", "03/01/2025,A,1.00,101.00");
    expect([s.pending, s.rows.length]).toEqual([undefined, 3]);
  });
});

describe("rows left out keep the proof", () => {
  const s = readCsvStatement("Date,Description,Amount,Balance\n12/31/2024,A,10.00,110.00\n01/02/2025,B,-5.00,105.00\n01/09/2025,C,20.00,125.00", SIGNED);

  it("moves the opening past the earlier rows and the closing back over the later ones", () => {
    const { statement, leftOut } = trimStatement(s, { from: "2025-01-01", before: "2025-01-09" });
    expect([leftOut.earlier.length, leftOut.later.length]).toEqual([1, 1]);
    expect([statement.openingCents, statement.closingCents, statement.periodStart, statement.periodEnd]).toEqual([11000, 10500, "2025-01-01", "2025-01-08"]);
    expect(statement.rows.map((r) => r.n)).toEqual([2]);
    expect(proveImport({ openingCents: statement.openingCents!, closingCents: statement.closingCents!, rowCents: statement.rows.map((r) => r.cents) }).addsUp).toBe(true);
  });

  it("changes nothing when nothing is cut", () => {
    expect(trimStatement(s, {}).statement).toMatchObject({ openingCents: s.openingCents, closingCents: s.closingCents, periodStart: s.periodStart, periodEnd: s.periodEnd });
  });
});
