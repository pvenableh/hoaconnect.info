/**
 * Banks recognised from the header row (docs/spec-bank-history-import.md §2),
 * on the made-up Chase fixtures (tests/fixtures/statements/make-chase-fixtures.py).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { bankNote, last4FromFileName, layoutFor } from "#core/shared/bank/bank-layouts";
import { NAME_MAX, csvHeaders, readCsvStatement, readOfxStatement, withKnownColumns } from "#core/shared/bank/statement-import";
import { payeeKey } from "#core/shared/bank/payee-key";

const file = (name: string) => readFileSync(resolve(__dirname, "../fixtures/statements", name), "utf8");
const HEADERS = ["Details", "Posting Date", "Description", "Amount", "Type", "Balance", "Check or Slip #"];

describe("the Chase layout", () => {
  it("is known by its header row, case and outer spaces aside, and by nothing else", () => {
    expect(layoutFor(HEADERS)).toMatchObject({ bank: "Chase", map: { date: "Posting Date", check: "Check or Slip #", bankType: "Type" } });
    expect(layoutFor(HEADERS.map((h) => ` ${h.toUpperCase()} `))?.map.date).toBe("POSTING DATE");
    expect(layoutFor(HEADERS.slice(0, 6))).toBeNull();
    expect(layoutFor(["Posting Date", "Details", ...HEADERS.slice(2)])).toBeNull();
  });

  it("reads every fixture with no problem, the extra comma aside", () => {
    for (const n of ["1111", "2222", "3333"]) {
      const text = file(`Chase${n}_Activity.csv`);
      const s = readCsvStatement(text, layoutFor(csvHeaders(text))!.map);
      expect(s.problems).toEqual([]);
      expect(s.rows.length).toBeGreaterThan(20);
    }
  });

  it("cuts a long description to what the column holds, with the same payee key", () => {
    const text = file("Chase1111_Activity.csv");
    const full = text.split(/\r?\n/).map((l) => l.split(",")[2] ?? "").sort((a, b) => b.length - a.length)[0]!.replace(/\s+/g, " ").trim();
    expect(full.length).toBeGreaterThan(300);
    const names = readCsvStatement(text, layoutFor(csvHeaders(text))!.map).rows.map((r) => r.name);
    const kept = names.find((n) => full.startsWith(n) && n.length > 150)!;
    expect(NAME_MAX).toBe(200);
    expect(kept).toHaveLength(200);
    expect(Math.max(...names.map((n) => n.length))).toBe(200);
    expect(payeeKey({ name: kept })).toBe(payeeKey({ name: full }));
  });

  it("drops a check or type column the file does not have", () => {
    const map = layoutFor(HEADERS)!.map;
    expect(withKnownColumns(map, HEADERS)).toEqual(map);
    expect(withKnownColumns(map, HEADERS.slice(0, 4))).not.toHaveProperty("check");
  });

  it("the QBO holds the same rows as the CSV", () => {
    const csv = file("Chase3333_Activity.csv");
    const a = readCsvStatement(csv, layoutFor(csvHeaders(csv))!.map);
    const b = readOfxStatement(file("Chase3333_Activity.qbo"));
    const key = (rows: typeof a.rows) => rows.map((r) => `${r.date}|${r.cents}`).sort();
    expect(b.problems).toEqual([]);
    expect(key(b.rows)).toEqual(key(a.rows));
    expect([b.openingCents, b.closingCents, b.accountLast4]).toEqual([a.openingCents, a.closingCents, "3333"]);
  });
});

describe("the account in the file name", () => {
  it("is read from Chase's pattern only", () => {
    expect(last4FromFileName("Chase1111_Activity_20260101.CSV")).toBe("1111");
    expect(last4FromFileName("chase3333_activity.qbo")).toBe("3333");
    expect(last4FromFileName("Activity1111.csv")).toBeNull();
    expect(last4FromFileName("Chase11111_Activity.csv")).toBeNull();
    expect(last4FromFileName(null)).toBeNull();
  });
});

describe("what the bank said", () => {
  it("says the number as a slip on money in and a check on money out, and the type in words", () => {
    expect(bankNote({ cents: 500, check: "1042", bankType: "CHECK_DEPOSIT" })).toBe("Slip 1042 · Check deposit");
    expect(bankNote({ cents: -500, check: "318", bankType: "CHECK_PAID" })).toBe("Check 318 · Check");
    expect(bankNote({ cents: 1, bankType: "SOME_NEW_TYPE" })).toBe("some new type");
    expect(bankNote({ cents: -1, bankType: "DEBIT" })).toBeNull();
    expect(bankNote({ cents: 1 })).toBeNull();
    expect(bankNote({ cents: 1, check: "x".repeat(600) })).toHaveLength(500);
  });

  it("is read from a CSV and from OFX", () => {
    const text = file("Chase1111_Activity.csv");
    const rows = readCsvStatement(text, layoutFor(csvHeaders(text))!.map).rows;
    expect(rows.find((r) => r.check === "1041")).toMatchObject({ bankType: "CHECK_DEPOSIT" });
    expect(readOfxStatement(file("Chase3333_Activity.qbo")).rows.some((r) => r.bankType === "XFER")).toBe(true);
  });
});
