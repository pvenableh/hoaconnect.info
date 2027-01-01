/**
 * Documents on past bank rows (docs/spec-transaction-files.md). Pure.
 *
 *   - A document is an invoice, a receipt, a check image or something else. It
 *     changes no figure.
 *   - Each has one switch, "Owners can see this". `ownersSeeDefault` says how it
 *     starts; the board may change it.
 *   - Owners open a document only when its switch is on and every row it is for
 *     is in a month shared with them, in a fund they see (`ownersMaySee`).
 */
import { expenseCategoryLabel } from "../finance/categories";

export const FILE_KINDS = ["invoice", "receipt", "check", "other"] as const;
export type FileKind = (typeof FILE_KINDS)[number];

export const FILE_KIND_LABELS: Record<FileKind, string> = { invoice: "Invoice", receipt: "Receipt", check: "Check image", other: "Other document" };

export const isFileKind = (v: unknown): v is FileKind => (FILE_KINDS as readonly unknown[]).includes(v);

export const fileKindLabel = (v: unknown): string => FILE_KIND_LABELS[isFileKind(v) ? v : "other"];

/** What the default reads of a row. */
export interface FileRowFacts {
  amount: number;
  /** What the bank calls it. */
  name: string;
  /** The home the row itself is with. */
  unit?: string | null;
  lines: ReadonlyArray<{ kind: string | null; unit?: string | null; category?: string | null; vendor?: string | null }>;
}

const words = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/).filter(Boolean);

/** The payee's words hold a member's first and last name. */
export function namesMember(payee: string, memberNames: Iterable<string>): boolean {
  const has = new Set(words(payee));
  for (const name of memberNames) {
    const w = words(name);
    if (w.length > 1 && has.has(w[0]!) && has.has(w[w.length - 1]!)) return true;
  }
  return false;
}

/**
 * How the switch starts, and why when it starts off. On only for an invoice or
 * a receipt for money paid to someone who is not a member: a check shows
 * account numbers, a lawyer's bill may be privileged, an owner's payment is
 * their own, and a resident paid back should be looked at first.
 */
export function ownersSeeDefault(kind: FileKind, rows: readonly FileRowFacts[], memberNames: Iterable<string>): { on: boolean; why: string | null } {
  const off = (why: string) => ({ on: false, why });
  if (kind === "check") return off("A check shows account numbers.");
  if (kind === "other") return off("Look at it first, then decide.");
  const names = [...memberNames];
  for (const r of rows) {
    if (r.amount > 0 || r.unit || r.lines.some((l) => l.unit || l.kind === "owner_payment" || l.kind === "paid_ahead" || l.kind === "owner_refund")) return off("It is about one home's money.");
    if (r.lines.some((l) => l.category === "professional")) return off("A lawyer's bill can hold private advice.");
    if (namesMember(r.name, names)) return off("It looks like a resident was paid back. Look at it first.");
    if (kind === "receipt" && !r.lines.some((l) => l.vendor)) return off("No vendor is named on this payment. Look at it first.");
  }
  return { on: rows.length > 0, why: rows.length ? null : "It is on no payment." };
}

/** One row a document is for, as the owners' rule reads it. */
export interface SharedRowFacts {
  month: string;
  /** Every fund its money is in; a hidden one hides the row. */
  funds: ReadonlyArray<string | null>;
}

/** Owners may open a document for these rows: all of them, never only some. */
export const ownersMaySee = (ownersSee: unknown, rows: readonly SharedRowFacts[], sharedMonths: ReadonlySet<string>, hiddenFunds: ReadonlySet<string>): boolean =>
  ownersSee === true && rows.length > 0 && rows.every((r) => sharedMonths.has(r.month) && !r.funds.some((f) => !!f && hiddenFunds.has(f)));

const KIND_WORDS: Record<string, string> = {
  owner_payment: "Payment from a home",
  paid_ahead: "Payment from a home",
  owner_refund: "Refund to a home",
  transfer: "Transfer between accounts",
  bank_interest: "Bank interest",
  other_income: "Other income",
  bank_fee: "Bank fee",
  loan_draw: "Loan money in",
  loan_principal: "Loan repayment",
};

/** What a payment was for, in words an owner may read: never the bank's own text, a home or a person. */
export function paymentWords(lines: ReadonlyArray<{ kind: string | null; category?: string | null }>): string {
  const said = [...new Set(lines.map((l) => (l.kind === "expense" ? expenseCategoryLabel(l.category) : (KIND_WORDS[l.kind ?? ""] ?? ""))).filter(Boolean))];
  return said.join(", ") || "Not labelled yet";
}

/** One document as Past Years shows it. */
export interface TransactionFile {
  id: string;
  kind: FileKind;
  name: string;
  /** image/… shows as a picture; anything else opens. */
  image: boolean;
  ownersSee: boolean;
  /** Every row it is for. Empty: its statement was removed. */
  rowIds: string[];
  /** What each row was, as attached. */
  rowTexts: string[];
  by: string | null;
  at: string | null;
}

export interface PaymentWithFiles {
  id: string;
  date: string;
  amount: number;
  words: string;
  vendor: string | null;
  fundIds: string[];
  /** The board's view: switched on, and its month not shared yet. */
  waiting?: boolean;
  files: Array<{ id: string; label: string }>;
}
