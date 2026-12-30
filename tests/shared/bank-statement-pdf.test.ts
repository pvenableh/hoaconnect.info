/**
 * A PDF statement as the assistant reads it (docs/spec-past-books.md §2.4, PB.8):
 * the stripping rule, the reading into the shared shape, the rows in doubt.
 */
import { describe, expect, it } from "vitest";
import { accountEndingFromText, settleEnding, PDF_SYSTEM, daysInDoubt, pdfStatementFrom, readPdfStatement, rowsInDoubt, stripIdentifiers } from "#core/shared/bank/statement-pdf";
import { proveImport } from "#core/shared/bank/statement-import";

describe("stripIdentifiers", () => {
  it.each([
    ["ONLINE TRANSFER TO SAV ACCT 123456789012", "ONLINE TRANSFER TO SAV"],
    ["ZELLE FROM J SMITH CONF# 9ABCD12345", "ZELLE FROM J SMITH"],
    ["ACH DEBIT FPL WEB ID: 1590247904 PPD", "ACH DEBIT FPL WEB PPD"],
    ["POS PURCHASE CARD 4111 1111 1111 1111 PUBLIX", "POS PURCHASE PUBLIX"],
    ["CARD PURCHASE HOME DEPOT", "CARD PURCHASE HOME DEPOT"],
    ["TRANSFER FROM XXXXXX6789", "TRANSFER FROM"],
    ["TRANSFER TO ****4321 REF 8X2KQ7", "TRANSFER TO"],
    ["WIRE IN ABA 021000021 TRN 2026031400012345", "WIRE IN"],
    ["DEPOSIT REF#AB12CD34", "DEPOSIT"],
    ["PAYPAL INST XFER 1043827765 pat@example.com", "PAYPAL INST XFER"],
    ["AMZN MKTP US*2K4LZ8B12", "AMZN MKTP US*"],
    ["CHECK 1234", "CHECK 1234"],
    ["INTEREST PAID", "INTEREST PAID"],
    ["7ELEVEN 03/14", "7ELEVEN 03/14"],
  ])("%s", (raw, kept) => {
    expect(stripIdentifiers(raw)).toBe(kept);
  });
});

describe("pdfStatementFrom and readPdfStatement", () => {
  const reply = {
    period_start: "2025-03-01",
    period_end: "2025-03-31",
    opening_balance: 1000,
    closing_balance: 1310.5,
    account_last4: "6789",
    rows: [
      { date: "2025-03-03", description: "ZELLE FROM PAT LEE CONF 77QX81Z9", amount: 400, balance: 1400, page: 1 },
      { date: "2025-03-09", description: "FPL ACCT 5532109876", amount: -89.5, balance: 1310.5 },
    ],
  };

  it("keeps rows, balances and the period; strips the descriptions; drops the last four", () => {
    const pdf = pdfStatementFrom(reply)!;
    expect(pdf).toEqual({
      periodStart: "2025-03-01",
      periodEnd: "2025-03-31",
      opening: 1000,
      closing: 1310.5,
      rows: [
        { date: "2025-03-03", description: "ZELLE FROM PAT LEE", amount: 400, balance: 1400, page: 1 },
        { date: "2025-03-09", description: "FPL", amount: -89.5, balance: 1310.5, page: null },
      ],
    });
    const s = readPdfStatement(pdf);
    expect(s).toMatchObject({ format: "pdf", openingCents: 100000, closingCents: 131050, periodStart: "2025-03-01", periodEnd: "2025-03-31", problems: [] });
    expect(proveImport({ openingCents: s.openingCents!, closingCents: s.closingCents!, rowCents: s.rows.map((r) => r.cents) }).addsUp).toBe(true);
  });

  it("a row with no date or amount is a problem, named by its place", () => {
    const s = readPdfStatement(pdfStatementFrom({ ...reply, rows: [{ date: "03/03", description: "X", amount: 1, balance: null }, { date: "2025-03-04", description: "Y", amount: "abc", balance: null }] })!);
    expect(s.problems.map((p) => [p.line, p.reason])).toEqual([[1, "bad_date"], [2, "bad_amount"]]);
  });

  it("not a statement at all is null", () => {
    expect(pdfStatementFrom(null)).toBeNull();
    expect(pdfStatementFrom({ rows: "no" })).toBeNull();
  });

  it("the period widens to hold every row", () => {
    const s = readPdfStatement(pdfStatementFrom({ ...reply, period_start: "2025-03-05" })!);
    expect(s.periodStart).toBe("2025-03-03");
  });
});

describe("rowsInDoubt", () => {
  const row = (n: number, cents: number, balanceCents: number | null) => ({ n, date: `2025-03-0${n}`, cents, name: "x", balanceCents });

  it("names only the misread row; the next balance is taken as right again", () => {
    const rows = [row(1, 100, 1100), row(2, 250, 1300), row(3, 50, 1350)];
    expect(rowsInDoubt(rows, 1000, 1350)).toEqual([{ line: 2, date: "2025-03-02", jumpCents: -50 }]);
  });

  it("a missing row shows as a jump on the row after it", () => {
    const rows = [row(1, 100, 1100), row(3, 50, 1450)];
    expect(rowsInDoubt(rows, 1000, 1450)).toEqual([{ line: 3, date: "2025-03-03", jumpCents: 300 }]);
  });

  it("no printed balances: nothing to name", () => {
    expect(rowsInDoubt([row(1, 100, null)], 1000, 1200)).toEqual([]);
  });

  it("a closing that disagrees with the last balance names the last row", () => {
    expect(rowsInDoubt([row(1, 100, 1100)], 1000, 1150)).toEqual([{ line: 1, date: "2025-03-01", jumpCents: 50 }]);
  });
});

describe("a row dated far outside the statement", () => {
  const statement = (dates: string[]) => pdfStatementFrom({ period_start: "2023-12-30", period_end: "2024-01-31", opening_balance: 0, closing_balance: dates.length, rows: dates.map((date) => ({ date, description: "X", amount: 1, balance: null })) })!;

  it("is a problem to fix, not a row of another year that still adds up", () => {
    const s = readPdfStatement(statement(["2024-12-30", "2024-01-05", "2024-01-31"]));
    expect(s.problems).toEqual([{ line: 1, reason: "bad_date", text: "X" }]);
    expect([s.periodStart, s.periodEnd]).toEqual(["2023-12-30", "2024-01-31"]);
  });

  it("when most rows are outside, the period was misread: the rows' days are used", () => {
    const s = readPdfStatement(statement(["2023-03-02", "2023-03-15"]));
    expect(s.problems).toEqual([]);
    expect([s.periodStart, s.periodEnd]).toEqual(["2023-03-02", "2023-03-15"]);
  });
});

describe("daysInDoubt", () => {
  const row = (n: number, date: string, cents: number) => ({ n, date, cents, name: "x", balanceCents: null });
  const rows = [row(1, "2025-03-03", 100), row(2, "2025-03-05", 250), row(3, "2025-03-09", 50)];

  it("names the day a row is missing, once", () => {
    expect(daysInDoubt(rows, 1000, [{ date: "2025-03-03", balance: 11 }, { date: "2025-03-05", balance: 9.5 }, { date: "2025-03-09", balance: 10 }]))
      .toEqual([{ after: "2025-03-03", date: "2025-03-05", offCents: -400 }]);
  });

  it("names nothing when every day agrees, or there is no table", () => {
    expect(daysInDoubt(rows, 1000, [{ date: "2025-03-09", balance: 14 }])).toEqual([]);
    expect(daysInDoubt(rows, 1000, undefined)).toEqual([]);
  });

  it("the table is kept beside the rows, never as rows; a line that can't be read is dropped", () => {
    const s = pdfStatementFrom({ rows: [], daily_balances: [{ date: "2025-03-03", balance: 11 }, { date: "?", balance: 1 }, null] })!;
    expect(s).toMatchObject({ rows: [], daily: [{ date: "2025-03-03", balance: 11 }] });
    expect(pdfStatementFrom(s)!.daily).toEqual(s.daily);
  });
});

describe("a table of daily ending balances", () => {
  const row = (description: string, amount: number) => ({ date: "2025-01-02", description, amount, balance: 100, page: 1 });

  it("is not read as transactions, and other $0 rows stay", () => {
    const s = pdfStatementFrom({ rows: [row("Daily Ending Balance", 0), row("DAILY BALANCE", 0), row("Fee waived", 0), row("Daily balance fee", -12)] })!;
    expect(s.rows.map((r) => r.description)).toEqual(["Fee waived", "Daily balance fee"]);
  });

  it("is named in what the assistant is told, with how to read the last four", () => {
    expect(PDF_SYSTEM).toContain("daily ending balances is not a list of transactions");
    expect(PDF_SYSTEM).toContain("digit by digit");
  });
});

describe("the account ending from the PDF's text (all numbers made up)", () => {
  const top = "000000123455129";

  it("takes a number after Account Number, over any padded number elsewhere", () => {
    expect(accountEndingFromText(["Account Number: 000000123455129\n000000987655872", "000000987655872"])).toBe("5129");
    expect(accountEndingFromText(["Account number XXXXXX5129"])).toBe("5129");
  });

  it("takes the one padded number printed on every page", () => {
    expect(accountEndingFromText([`${top} CHECKING SUMMARY 000000987655872`, `${top} DAILY ENDING BALANCE`])).toBe("5129");
  });

  it("answers nothing when the text does not settle it", () => {
    // Two labelled accounts, a combined statement.
    expect(accountEndingFromText(["Account Number: 000000123455129", "Account Number: 000000987655872"])).toBeNull();
    // Two padded numbers on every page; one page only; none on every page; a scan.
    expect(accountEndingFromText([`${top} 000000987655872`, `${top} 000000987655872`])).toBeNull();
    expect(accountEndingFromText([top])).toBeNull();
    expect(accountEndingFromText([top, "DAILY ENDING BALANCE"])).toBeNull();
    expect(accountEndingFromText(["", ""])).toBeNull();
  });

  it("corrects only a misread of one digit", () => {
    expect([settleEnding("9129", "5129"), settleEnding(null, "5129"), settleEnding("5129", "5129")]).toEqual(["5129", "5129", "5129"]);
    expect(settleEnding("5872", "5129")).toBeNull();
    expect(settleEnding("9129", null)).toBe("9129");
  });
});
