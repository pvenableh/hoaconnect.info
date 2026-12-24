/** The pure parts of the scripted test year close (scripts/test-year-close.ts; plan §8, S16). */
import { describe, expect, it } from "vitest";
import {
  Assertions, carryDifferences, castFor, castProblems, closedYearProblems, coverVerdict, isPlainRefusal, missingPackFiles, nextMonthMove, openingCarryProblems,
  parseCsv, planSteps, qboProblems, reversalProblems, yearEndsInFuture, type StoredLine,
} from "../../../core/shared/ledger/close/test-year-close";

const L = (entry: string, fund: string, account: string, amount_cents: number, date: string, kind = "event"): StoredLine => ({ entry, fund, account, amount_cents, date, kind });

describe("who plays which part", () => {
  it("never makes a checker the signer, nor an author the approver", () => {
    expect(castProblems(castFor())).toEqual([]);
    expect(castProblems(castFor("board"))).toEqual([]);
    expect(castProblems({ ...castFor(), closer: "accountant" })).toHaveLength(1);
    expect(castProblems({ ...castFor(), signer: "treasurer" })).toHaveLength(1);
    expect(castProblems({ ...castFor(), approver: "accountant" })).toHaveLength(1);
  });
  it("has the preparer mark ready and a board member close", () => {
    expect(castFor().ready).toBe("accountant");
    expect(castFor().closer).toBe("president");
    expect(castFor("board").closer).toBe("board");
  });
});

describe("months", () => {
  it("waits for the calendar, then checks, then signs off", () => {
    expect(nextMonthMove({ state: "open", lastDay: "2026-12-31", today: "2026-12-23" })).toBe("wait_for_calendar");
    expect(nextMonthMove({ state: "open", lastDay: "2026-12-31", today: "2026-12-31" })).toBe("wait_for_calendar");
    expect(nextMonthMove({ state: "open", lastDay: "2025-01-31", today: "2026-01-01" })).toBe("type_and_check");
    expect(nextMonthMove({ state: "checked", lastDay: "2025-01-31", today: "2026-01-01" })).toBe("sign_off");
    expect(nextMonthMove({ state: "signed_off", lastDay: "2026-12-31", today: "2026-12-23" })).toBe("done");
  });
  it("knows a year that has not ended", () => {
    expect(yearEndsInFuture("2026-12-31", "2026-12-23")).toBe(true);
    expect(yearEndsInFuture("2025-12-31", "2026-12-23")).toBe(false);
  });
});

describe("the closed year", () => {
  const closedLines = [
    L("e1", "op", "1000", 1000, "2025-03-01"), L("e1", "op", "3000", -1000, "2025-03-01"),
    L("e2", "op", "1000", 500, "2025-04-01"), L("e2", "op", "4000", -500, "2025-04-01"),
    L("c", "op", "4000", 500, "2025-12-31", "closing"), L("c", "op", "3000", -500, "2025-12-31", "closing"),
  ];
  it("passes when income is rolled into the fund balance", () => {
    expect(closedYearProblems(closedLines, "2025-12-31")).toEqual([]);
  });
  it("names income still carried and a fund that is off", () => {
    const open = closedLines.filter((l) => l.entry !== "c");
    expect(closedYearProblems(open, "2025-12-31")[0]).toMatch(/still carried/);
    expect(closedYearProblems([L("x", "op", "1000", 5, "2025-01-02")], "2025-12-31").join(" ")).toMatch(/off by 0.05/);
  });
  it("ignores lines dated after the year", () => {
    expect(closedYearProblems([...closedLines, L("r", "op", "5000", 70, "2026-01-01")], "2025-12-31")).toEqual([]);
  });
  it("finds no difference in the carry when reversals sit on the next year's first day", () => {
    expect(carryDifferences([...closedLines, L("r", "op", "2010", 150, "2026-01-01", "reversal")], "2025-12-31")).toEqual([]);
  });
  it("checks every accrual has one reversal, on the first day, undone line for line", () => {
    const acc = [{ source_key: "L33:money_approvals:a", id: "a", entry_date: "2025-12-31", lines: [{ fund: "op", account: "5010", amount_cents: 15000 }, { fund: "op", account: "2010", amount_cents: -15000 }] }];
    const good = [{ reverses: "a", entry_date: "2026-01-01", lines: [{ fund: "op", account: "5010", amount_cents: -15000 }, { fund: "op", account: "2010", amount_cents: 15000 }] }];
    expect(reversalProblems(acc, good, "2025-12-31")).toEqual([]);
    expect(reversalProblems(acc, [], "2025-12-31")[0]).toMatch(/0 reversals/);
    expect(reversalProblems(acc, [{ ...good[0]!, entry_date: "2025-12-31" }], "2025-12-31")[0]).toMatch(/not 2026-01-01/);
    expect(reversalProblems(acc, [{ ...good[0]!, lines: [{ fund: "op", account: "5010", amount_cents: -100 }] }], "2025-12-31").join(" ")).toMatch(/does not undo/);
    expect(reversalProblems(acc, [good[0]!, good[0]!], "2025-12-31")[0]).toMatch(/2 reversals/);
  });
});

describe("files", () => {
  it("reads quoted CSV with a byte-order mark and CRLF", () => {
    expect(parseCsv('\uFEFFa,b\r\n"x, y","say ""hi"""\r\n')).toEqual([["a", "b"], ["x, y", 'say "hi"']]);
  });
  it("finds a journal number whose debits and credits differ", () => {
    const head = "Journal No.,Journal Date,Account Name,Journal/Description,Debits,Credits,Name,Class\r\n";
    const ok = `${head}202501001,01/01/2025,1000 Cash,x,10.00,,,\r\n202501001,01/01/2025,3000 Fund balance,x,,10.00,,\r\n`;
    expect(qboProblems(ok)).toMatchObject({ entries: 1, lines: 2, off: [], header: true });
    const bad = `${ok}202501002,01/02/2025,1000 Cash,x,1.00,,,\r\n`;
    expect(qboProblems(bad).off).toEqual(["202501002"]);
    expect(qboProblems("nothing").header).toBe(false);
  });
  it("reads the pack cover: draft, failed ties, passed", () => {
    expect(coverVerdict("Passed: a (b).\r\nPassed: c (d).\r\nEvery file's totals agree with the trial balance.\r\nBooks check (file 16): every rule passed.")).toMatchObject({ draft: false, failed: [], passed: 2, checkedBooks: true });
    expect(coverVerdict("DRAFT pack\r\nDID NOT PASS: x (y).").draft).toBe(true);
    expect(coverVerdict("DID NOT PASS: x (y).").failed).toHaveLength(1);
  });
  it("lists the files a pack lacks", () => {
    const names = ["00-cover.txt", "01-statements.csv", "02-trial-balance-by-fund.csv"];
    expect(missingPackFiles(names)).toContain("16-*");
    expect(missingPackFiles(names)).not.toContain("00-*");
  });
  it("compares the next year's opening with this year's closing, account by account", () => {
    const head = "Fund,Account,Account name,Opening balance,Debits,Credits,Balance before closing entry,Closing entry,Balance after closing entry\r\n";
    const closed = `${head}Operating,1000,Cash,0.00,10.00,0.00,10.00,0.00,10.00\r\nOperating,4000,Income,0.00,0.00,5.00,-5.00,5.00,0.00\r\n`;
    const next = `${head}Operating,1000,Cash,10.00,0.00,0.00,10.00,0.00,10.00\r\n`;
    expect(openingCarryProblems(closed, next)).toEqual([]);
    expect(openingCarryProblems(closed, `${head}Operating,1000,Cash,9.00,0.00,0.00,9.00,0.00,9.00\r\n`)[0]).toMatch(/closed with 10.00, next year opens with 9.00/);
    expect(openingCarryProblems("", next)[0]).toMatch(/could not be read/);
  });
});

describe("assertions and words", () => {
  it("collects failures without throwing", () => {
    const a = new Assertions();
    a.check("A1", "one", true);
    a.check("A2", "two", false, "why");
    expect(a.ok).toBe(false);
    expect(a.failed.map((x) => x.id)).toEqual(["A2"]);
    expect(a.lines()).toEqual(["PASS A1 one", "FAIL A2 two: why"]);
  });
  it("tells plain words from a stack or a status line", () => {
    expect(isPlainRefusal("3 months are not signed off yet.")).toBe(true);
    expect(isPlainRefusal("FetchError: 500")).toBe(false);
    expect(isPlainRefusal("")).toBe(false);
    expect(isPlainRefusal("TypeError: undefined is not a function in stack")).toBe(false);
  });
  it("prints a plan with all the steps and no write", () => {
    const steps = planSteps({ slug: "books-test-small", year: 2025, cast: castFor() });
    expect(steps).toHaveLength(9);
    expect(steps.join(" ")).toMatch(/2025-01 to 2025-12/);
    expect(steps.join(" ")).toMatch(/2026-01-01/);
    expect(steps[6]).toMatch(/accountant marks 2025 ready/);
  });
});

describe("year picker with a fiscal year that does not start in January", () => {
  it("lists fiscal years from the books' first month, and each choice's day falls inside its own year", async () => {
    const { fiscalYearsCovered, yearPickerChoices } = await import("#core/shared/ledger/close/year-close");
    const { fiscalYearOf } = await import("#core/shared/finance/reports");
    expect(fiscalYearsCovered(["2024-07", "2025-01"], 2026, 7)).toEqual([2025, 2026]);
    expect(fiscalYearsCovered(["2024-06"], 2025, 7)).toEqual([2024, 2025]);
    expect(fiscalYearsCovered([], 2025, 1)).toEqual([2025]);
    const c = yearPickerChoices({ years: [2025, 2026, 2027], today: "2027-01-05", startMonth: 7 });
    expect(c.map((x) => x.label)).toEqual(["2027 (this year)", "2026", "2025"]);
    for (const x of c) expect(fiscalYearOf(x.value, 7)).toBe(x.year);
    const jan = yearPickerChoices({ years: [], today: "2026-03-01", startMonth: 1 });
    expect(jan.map((x) => [x.year, x.value])).toEqual([[2026, "2026-03-01"], [2025, "2025-12-15"]]);
    for (const x of jan) expect(fiscalYearOf(x.value, 1)).toBe(x.year);
  });
});
