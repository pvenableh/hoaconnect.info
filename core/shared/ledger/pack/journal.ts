/**
 * The journal file (docs/spec-month-close.md §11; package Y.5). Pure.
 *
 * One row per ledger line, in the shape QuickBooks Online's journal-entry import reads (columns named from
 * Intuit's own help page, see the spec for what was and was not confirmed), plus a full file with every ledger
 * field for ledgers other than QuickBooks. No keys, no sync. A journal number balances; so does each fund in it.
 */
import { accountOf, isAccountCode } from "../chart";
import { dollars, toCsv, type Cell } from "./csv";

export interface JournalLine {
  entry: string;
  entry_date: string;
  rule: string;
  kind: string;
  memo: string | null;
  made_by: string | null;
  source: string | null;
  fund: string;
  account: string;
  amount_cents: number;
  /** Owner's name on 1100 and 2100 lines, as the ledger holds it. */
  member_name?: string | null;
  unit?: string | null;
  /** `hoa_members` id and `payment_requests` id, for the files that group by owner or charge. */
  member?: string | null;
  charge?: string | null;
  /** The entry's approval, when one was needed. */
  approved?: boolean;
}

export interface JournalInput {
  lines: readonly JournalLine[];
  fundNames: Readonly<Record<string, string>>;
  /** The accountant's own names (`ledger_account_labels`), by chart code. */
  labels?: Readonly<Record<string, string>>;
  /** Every line of the community in the months this file covers, to number from; defaults to `lines`. */
  numbering?: readonly JournalLine[];
}

export const QBO_HEADER = ["Journal No.", "Journal Date", "Account Name", "Journal/Description", "Debits", "Credits", "Name", "Class"] as const;
export const FULL_HEADER = ["Journal No.", "Journal Date", "Rule", "Kind", "Source", "Memo", "Fund", "Account", "Account Name", "Debits", "Credits", "Owner", "Unit", "Made by", "Entry id"] as const;

/** MM/DD/YYYY: the US day order of QuickBooks Online's own screens (the import page states no format). */
export const usDate = (iso: string): string => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`;

const label = (code: string, labels?: Readonly<Record<string, string>>) => labels?.[code] ?? (isAccountCode(code) ? accountOf(code).name : code);
const accountName = (code: string, labels?: Readonly<Record<string, string>>) => `${code} ${label(code, labels)}`;

export interface Numbered extends JournalLine {
  no: number;
}

/**
 * Journal numbers: YYYYMM then three digits, in date then entry-id order, so a month's numbers are stable
 * and a file for the whole year has no repeats. More than 999 entries in a month widens the number, never repeats it.
 */
export function numberEntries(lines: readonly JournalLine[], universe?: readonly JournalLine[]): Numbered[] {
  // The numbers come from every entry of the community in the month (`universe`), not only the ones in this file, so a
  // late entry or one left out of the QuickBooks file (the closing entry) never renumbers the others.
  const entries = [...new Map((universe ?? lines).map((l) => [l.entry, l])).values()].sort((a, b) => a.entry_date.localeCompare(b.entry_date) || a.entry.localeCompare(b.entry));
  const seq = new Map<string, number>();
  const no = new Map<string, number>();
  for (const e of entries) {
    const ym = e.entry_date.slice(0, 7).replace("-", "");
    const n = (seq.get(ym) ?? 0) + 1;
    seq.set(ym, n);
    no.set(e.entry, Number(ym) * 1000 + n);
  }
  return [...lines].map((l) => ({ ...l, no: no.get(l.entry)! })).sort((a, b) => a.no - b.no);
}

const sides = (cents: number): [string, string] => (cents > 0 ? [dollars(cents), ""] : cents < 0 ? ["", dollars(-cents)] : ["", ""]);
const describe = (l: JournalLine) => l.memo?.trim() || `Rule ${l.rule}`;

/** The file QuickBooks Online imports: Journal No., Journal Date, Account Name, Journal/Description, Debits, Credits, plus Name and Class. */
export function qboJournalCsv(input: JournalInput): string {
  const rows: Cell[][] = numberEntries(input.lines.filter((l) => l.amount_cents !== 0), input.numbering).map((l) => {
    const [dr, cr] = sides(l.amount_cents);
    const needsName = l.account === "1100" || l.account === "2100";
    return [l.no, usDate(l.entry_date), accountName(l.account, input.labels), describe(l), dr, cr, needsName ? (l.member_name ?? "") : "", input.fundNames[l.fund] ?? l.fund];
  });
  return toCsv(QBO_HEADER, rows);
}

/** Every ledger field, for any other ledger. Dates are ISO here. */
export function fullJournalCsv(input: JournalInput): string {
  const rows: Cell[][] = numberEntries(input.lines.filter((l) => l.amount_cents !== 0), input.numbering).map((l) => {
    const [dr, cr] = sides(l.amount_cents);
    return [l.no, l.entry_date, l.rule, l.kind, l.source ?? "", l.memo ?? "", input.fundNames[l.fund] ?? l.fund, l.account, label(l.account, input.labels), dr, cr, l.member_name ?? "", l.unit ?? "", l.made_by ?? "", l.entry];
  });
  return toCsv(FULL_HEADER, rows);
}

/** Does every journal number balance, and every fund inside it? Cents by number; empty list means yes. */
export function unbalanced(lines: readonly JournalLine[]): { no: number; fund?: string; cents: number }[] {
  const out: { no: number; fund?: string; cents: number }[] = [];
  const nums = numberEntries(lines);
  const byNo = new Map<number, number>();
  const byNoFund = new Map<string, number>();
  for (const l of nums) {
    byNo.set(l.no, (byNo.get(l.no) ?? 0) + l.amount_cents);
    byNoFund.set(`${l.no}|${l.fund}`, (byNoFund.get(`${l.no}|${l.fund}`) ?? 0) + l.amount_cents);
  }
  for (const [no, c] of byNo) if (c !== 0) out.push({ no, cents: c });
  for (const [k, c] of byNoFund) if (c !== 0) out.push({ no: Number(k.split("|")[0]), fund: k.split("|")[1], cents: c });
  return out;
}
