/**
 * Bank downloads whose columns are known from the header row, so nobody has to
 * say which is which (docs/spec-bank-history-import.md §2). Pure. Chase only,
 * for now.
 */
import type { ColumnMap, StatementRow } from "./statement-import";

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

const YEAR = /^(19|20)\d\d$/;

/**
 * The account digits a file's name carries. `named`: a form that names an
 * account (`Chase1234_Activity`, `statements-1234-`, or checking, savings,
 * account, acct or ending and four digits). `tail`: four digits just before
 * the extension, which may be a year, so it counts only when an account has them.
 */
export function last4sFromFileName(name: string | null | undefined): { named: string | null; tail: string | null } {
  const s = String(name ?? "").trim();
  const sure = /^chase(\d{4})_activity/i.exec(s)?.[1] ?? /statements-(?!(?:19|20)\d\d-\d)(\d{4})-/i.exec(s)?.[1];
  // A year followed by a month is a date; a year on its own after one of these words may be one too.
  const found = /(?<![a-z])(?:checking|savings|account|acct|ending)[-_. #]*(\d{4})(?!\d)([-_.]\d)?/i.exec(s);
  const worded = found && !(found[2] && YEAR.test(found[1]!)) ? found[1] : undefined;
  const tail = /(?<!\d)(\d{4})\.[a-z]+$/i.exec(s)?.[1] ?? null;
  if (sure) return { named: sure, tail: null };
  if (worded && !YEAR.test(worded)) return { named: worded, tail: null };
  return { named: null, tail: tail ?? worded ?? null };
}

// ── What the bank said ──────────────────────────────────────────────────────

/** Chase's `Type` column and OFX's `TRNTYPE`, in words. "" says nothing and is left out. */
const BANK_TYPES: Readonly<Record<string, string>> = {
  ACCT_XFER: "Account transfer",
  ACH_CREDIT: "Electronic payment",
  ACH_DEBIT: "Electronic payment",
  ACH_PAYMENT: "Bill payment",
  BILLPAY: "Bill payment",
  CHECK_DEPOSIT: "Check deposit",
  CHECK_PAID: "Check",
  DEPOSIT: "Deposit",
  FEE_TRANSACTION: "Bank fee",
  QUICKPAY_CREDIT: "Zelle",
  QUICKPAY_DEBIT: "Zelle",
  PARTNERFI_TO_CHASE: "Zelle",
  CHASE_TO_PARTNERFI: "Zelle",
  WIRE_INCOMING: "Wire",
  CHECK: "Check",
  DEP: "Deposit",
  DIRECTDEP: "Deposit",
  INT: "Interest",
  FEE: "Bank fee",
  SRVCHG: "Bank fee",
  XFER: "Account transfer",
  CREDIT: "",
  DEBIT: "",
  OTHER: "",
};

const MAX_BANK_NOTE = 500;

/** "Slip 1042 · Check deposit", "Check 318 · Check"; null when the file said neither. */
export function bankNote(row: Pick<StatementRow, "cents" | "check" | "bankType">): string | null {
  const number = row.check?.trim();
  const type = row.bankType?.trim();
  const words = type ? (BANK_TYPES[type.toUpperCase()] ?? type.toLowerCase().replace(/_/g, " ")) : "";
  const note = [number ? `${row.cents > 0 ? "Slip" : "Check"} ${number}` : "", words].filter(Boolean).join(" · ");
  return note.slice(0, MAX_BANK_NOTE) || null;
}
