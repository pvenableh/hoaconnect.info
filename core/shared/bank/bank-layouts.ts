/**
 * Bank downloads whose columns are known from the header row, so nobody has to
 * say which is which (docs/spec-bank-history-import.md §2). Pure. Chase only,
 * for now.
 */
import type { ColumnMap } from "./statement-import";

export interface BankLayout {
  key: string;
  bank: string;
  headers: readonly string[];
  map: ColumnMap;
}

export const BANK_LAYOUTS: readonly BankLayout[] = [
  {
    key: "chase",
    bank: "Chase",
    headers: ["Details", "Posting Date", "Description", "Amount", "Type", "Balance", "Check or Slip #"],
    map: {
      date: "Posting Date",
      dateFormat: "MM/DD/YYYY",
      description: "Description",
      amount: "Amount",
      balance: "Balance",
      check: "Check or Slip #",
      bankType: "Type",
    },
  },
];

const norm = (s: string) => s.trim().toLowerCase();

/** The layout whose header row this is: the same names in the same order, case and outer spaces aside. */
export function layoutFor(headers: readonly string[]): BankLayout | null {
  const found = BANK_LAYOUTS.find((l) => l.headers.length === headers.length && l.headers.every((h, i) => norm(h) === norm(headers[i]!)));
  if (!found) return null;
  // The map names the columns as this file spells them.
  const spell = (name: string) => headers[found.headers.indexOf(name)]!.trim();
  const m = found.map;
  return {
    ...found,
    map: {
      ...m,
      date: spell(m.date),
      description: spell(m.description),
      amount: spell(m.amount!),
      balance: spell(m.balance!),
      check: spell(m.check!),
      bankType: spell(m.bankType!),
    },
  };
}

/** `Chase1234_Activity….csv` → "1234"; null for any other name. Chase's pattern only. */
export const last4FromFileName = (name: string | null | undefined): string | null => /^chase(\d{4})_activity/i.exec(String(name ?? "").trim())?.[1] ?? null;
