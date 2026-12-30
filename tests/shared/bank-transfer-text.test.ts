/**
 * Transfer pairs from the bank's own words (docs/spec-bank-history-import.md
 * F11), on the made-up Chase fixtures.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { layoutFor } from "#core/shared/bank/bank-layouts";
import { proposeTransferPairs, type PairRow } from "#core/shared/bank/pairing";
import { csvHeaders, readCsvStatement } from "#core/shared/bank/statement-import";
import { mayBeTransfer, transferTextOf } from "#core/shared/bank/transfer-text";

const rows = ["1111", "2222", "3333"].flatMap((mask) => {
  const text = readFileSync(resolve(__dirname, `../fixtures/statements/Chase${mask}_Activity.csv`), "utf8");
  return readCsvStatement(text, layoutFor(csvHeaders(text))!.map).rows.map((r) => ({ id: `${mask}-${r.n}`, account: mask, amount: r.cents / 100, date: r.date, name: r.name }));
});
const textOf = (r: PairRow) => transferTextOf((r as { name?: string }).name);

describe("transferTextOf", () => {
  it("reads the direction, the other account and the number", () => {
    expect(transferTextOf("Online Transfer to MMA ...2222 transaction#: 20000000001 03/05")).toEqual({ direction: "to", last4: "2222", ref: "20000000001" });
    expect(transferTextOf("Online Transfer from  CHK ...1111 transaction#: 7")).toEqual({ direction: "from", last4: "1111", ref: "7" });
    expect(transferTextOf("Zelle payment from A PERSON 123")).toBeNull();
  });
});

describe("the three fixtures", () => {
  it("leave no unpaired transfer but the two from 4444", () => {
    const pairs = proposeTransferPairs(rows, { refOf: (r) => textOf(r)?.ref ?? null, maskOf: (r) => ({ own: String(r.account), named: textOf(r)?.last4 ?? null }) });
    const paired = new Set(pairs.flatMap((p) => [p.outId, p.inId]));
    const left = rows.filter((r) => transferTextOf(r.name) && !paired.has(r.id));
    expect(left.map((r) => transferTextOf(r.name)!.last4)).toEqual(["4444", "4444"]);
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const p of pairs) expect(textOf(byId.get(p.outId)!)!.ref).toBe(textOf(byId.get(p.inId)!)!.ref);
  });

  it("a named account pairs only with a row on it, and different numbers never pair", () => {
    const row = (id: string, account: string, amount: number) => ({ id, account, amount, date: "2025-03-05" });
    const named = { "o": "2222" } as Record<string, string>;
    expect(proposeTransferPairs([row("o", "1111", -5), row("i", "3333", 5)], { maskOf: (r) => ({ own: String(r.account), named: named[r.id] ?? null }) })).toEqual([]);
    expect(proposeTransferPairs([row("o", "1111", -5), row("i", "3333", 5)], { refOf: (r) => r.id })).toEqual([]);
  });
});

describe("mayBeTransfer", () => {
  it("leaves out a row that names who was paid or who paid", () => {
    expect(mayBeTransfer({ name: "Online Payment 20000000001 To Greenleaf Management LLC 10/09" })).toBe(false);
    expect(mayBeTransfer({ name: "Zelle payment from Cole Coowner ABC123" })).toBe(false);
  });

  it("keeps the bank's transfers and rows that name no one", () => {
    expect(mayBeTransfer({ name: "Online Transfer to MMA ...2222 transaction#: 20000000001 03/05" })).toBe(true);
    expect(mayBeTransfer({ name: "Transfer to Savings" })).toBe(true);
    expect(mayBeTransfer({ name: "REMOTE ONLINE DEPOSIT # 1" })).toBe(true);
    expect(mayBeTransfer({ name: "" })).toBe(true);
  });
});

describe("a feed's own category", () => {
  it("calls a row a transfer when the bank's words do not", () => {
    expect(mayBeTransfer({ name: "To Sample Savings", category_hint: "TRANSFER_OUT" })).toBe(true);
    expect(mayBeTransfer({ name: "Online Payment 1 To Sample Management", category_hint: "GENERAL_SERVICES" })).toBe(false);
  });
});
