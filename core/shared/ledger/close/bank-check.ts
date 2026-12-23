/**
 * The bank check, per bank account and month (docs/spec-month-close.md §2; package C.1). Pure.
 *
 * Compares the ledger's balance of one bank account (its `1000` lines) with the
 * bank's, and lists only the rows that explain the gap. No grid of every row.
 *
 *   L − B = onTheWay + amountDifferences − onlyAtBank + notExplained
 *
 * where every figure is signed, a debit (money in) positive. Words on the
 * result are plain: no "debit", "credit", "journal" or "reconcile".
 */
import { daysBetween } from "../../bank/pairing";
import { onTheWayText } from "./entry-words";

export type BalanceSource = "statement" | "feed" | "typed";

/** One `1000` line of the account, with where it came from. Cents; positive is money in. */
export interface BankLedgerLine {
  /** `<source_collection>:<source_id>` of its entry, or null (an adjusting entry has none). */
  ref: string | null;
  date: string;
  cents: number;
  label: string;
  /** The entry's id, for a link back. */
  entry?: string;
  /** What the line is, in plain words (what, and who), when the caller could read its source. */
  describe?: string;
}

/** One bank row on or before the month end, as the feed or a statement gave it. Cents; positive is money in. */
export interface BankSideRow {
  id: string;
  date: string;
  cents: number;
  name: string;
  /** Plaid's `pending`, or a row removed: left out by the caller. `ignored` rows are left out here. */
  ignored?: boolean;
  /** The ledger refs this row is matched to (deposit, transfer, expense, payout, or itself once recorded). */
  refs: readonly string[];
  /** What bank matching would suggest, when it has an answer. */
  suggestion?: { kind: SuggestionKind; text: string; category?: string | null } | null;
}

export type SuggestionKind = "record_payment" | "record_expense" | "other_half_of_transfer" | "unidentified" | "correct_amount" | "check_reached_bank" | "check_opening";

export interface BankCheckItem {
  kind: "only_at_bank" | "amount_differs" | "old_on_the_way" | "not_explained";
  /** Plain words: what it is. */
  text: string;
  /** Signed, money in positive. */
  cents: number;
  date?: string;
  /** The bank row, or the ledger ref, to act on. */
  row?: string;
  ref?: string;
  /** One suggested answer. */
  suggestion: { kind: SuggestionKind; text: string; category?: string | null };
}

export interface BankCheckInput {
  account: string;
  /** The month's last day, `YYYY-MM-DD`. */
  monthEnd: string;
  ledgerLines: readonly BankLedgerLine[];
  bankRows: readonly BankSideRow[];
  bank: { cents: number; source: BalanceSource } | null;
  /** Items older than this many days at month end are looked at, not just waited for. */
  staleDays?: number;
  /** Refs the checker has noted (a check the vendor has not cashed): explained, whatever their age. */
  notedRefs?: ReadonlySet<string>;
}

export interface BankCheck {
  account: string;
  ledgerCents: number;
  bankCents: number | null;
  bankSource: BalanceSource | null;
  /** True when there is no bank balance yet: the checker types the statement's closing balance. */
  needsBalance: boolean;
  onTheWay: { count: number; cents: number };
  /** Only what is left to look at. Empty means the account agrees. */
  toLookAt: BankCheckItem[];
  /** Items noted by the checker, kept as explained. */
  noted: BankCheckItem[];
  agrees: boolean;
}

const ON_THE_WAY_DAYS = 30;
/**
 * With only a typed balance and no bank row at all, nothing shows what the bank has, so a line can only be "on the
 * way" when it is recent (a check or deposit usually clears within a week). Older lines are not waited for: the
 * gap they leave shows as one difference. Taken by the run, plan §7 call 41; the spec is silent on this case.
 */
export const TYPED_ONLY_ON_THE_WAY_DAYS = 7;

export function bankCheck(input: BankCheckInput): BankCheck {
  const stale = input.staleDays ?? ON_THE_WAY_DAYS;
  const lines = input.ledgerLines.filter((l) => l.date <= input.monthEnd);
  const rows = input.bankRows.filter((r) => r.date <= input.monthEnd && !r.ignored);
  const ledgerCents = lines.reduce((s, l) => s + l.cents, 0);

  // Which refs have a bank row on or before the month end.
  const rowsByRef = new Map<string, BankSideRow[]>();
  for (const r of rows) for (const ref of r.refs) rowsByRef.set(ref, [...(rowsByRef.get(ref) ?? []), r]);

  const linesByRef = new Map<string, BankLedgerLine[]>();
  const loose: BankLedgerLine[] = []; // no source, or none a bank row names
  for (const l of lines) {
    if (l.ref && rowsByRef.has(l.ref)) linesByRef.set(l.ref, [...(linesByRef.get(l.ref) ?? []), l]);
    else loose.push(l);
  }

  const toLookAt: BankCheckItem[] = [];
  const noted: BankCheckItem[] = [];

  // On the way: ledger lines the bank has not got by the month end.
  let wayCents = 0;
  let wayCount = 0;
  const typedOnly = input.bank?.source === "typed" && rows.length === 0;
  for (const l of loose) {
    if (typedOnly && daysBetween(l.date, input.monthEnd) > TYPED_ONLY_ON_THE_WAY_DAYS && !(l.ref && input.notedRefs?.has(l.ref))) continue;
    const old = daysBetween(l.date, input.monthEnd) > stale;
    const isNoted = !!l.ref && !!input.notedRefs?.has(l.ref);
    wayCents += l.cents;
    wayCount += 1;
    if (old) {
      const item: BankCheckItem = {
        kind: "old_on_the_way",
        text: onTheWayText(l.describe ?? l.label, l.cents, l.date),
        cents: l.cents,
        date: l.date,
        ref: l.ref ?? undefined,
        suggestion: { kind: "check_reached_bank", text: "Check whether this reached the bank" },
      };
      (isNoted ? noted : toLookAt).push(item);
    }
  }

  // Amounts differ: a ledger line and its matched bank row, different amounts.
  let diffCents = 0;
  const matchedRows = new Set<string>();
  for (const [ref, ls] of linesByRef) {
    const rs = rowsByRef.get(ref) ?? [];
    for (const r of rs) matchedRows.add(r.id);
    const lc = ls.reduce((s, l) => s + l.cents, 0);
    const rc = rs.reduce((s, r) => s + r.cents, 0);
    if (lc !== rc) {
      diffCents += lc - rc;
      toLookAt.push({
        kind: "amount_differs",
        text: `${ls[0]!.label}: recorded as ${money(lc)}, the bank shows ${money(rc)}`,
        cents: lc - rc,
        date: ls[0]!.date,
        ref,
        row: rs[0]?.id,
        suggestion: { kind: "correct_amount", text: `Correct the recorded amount to ${money(rc)}` },
      });
    }
  }

  // Only at the bank: rows with no ledger line.
  let onlyCents = 0;
  for (const r of rows) {
    if (matchedRows.has(r.id)) continue;
    onlyCents += r.cents;
    toLookAt.push({
      kind: "only_at_bank",
      text: `${r.name || "A bank row"} on ${r.date}: ${money(r.cents)} is at the bank and not in the books`,
      cents: r.cents,
      date: r.date,
      row: r.id,
      suggestion: r.suggestion ?? defaultSuggestion(r),
    });
  }

  // What is left, when there is a bank balance to compare with.
  const bankCents = input.bank?.cents ?? null;
  if (bankCents != null) {
    const notExplained = ledgerCents - bankCents - wayCents - diffCents + onlyCents;
    if (notExplained !== 0) {
      toLookAt.push({
        kind: "not_explained",
        text: `Your books are ${money(Math.abs(notExplained))} ${notExplained > 0 ? "more" : "less"} than the bank, and no row explains it`,
        cents: notExplained,
        suggestion: typedOnly
          ? { kind: "check_opening", text: "Check the balance you typed against the bank's statement, then look for a payment or bill that was not recorded" }
          : { kind: "check_opening", text: "Check the opening balance, or a row recorded twice" },
      });
    }
  }

  return {
    account: input.account,
    ledgerCents,
    bankCents,
    bankSource: input.bank?.source ?? null,
    needsBalance: bankCents == null,
    onTheWay: { count: wayCount, cents: wayCents },
    toLookAt,
    noted,
    agrees: bankCents != null && toLookAt.length === 0,
  };
}

function defaultSuggestion(r: BankSideRow): { kind: SuggestionKind; text: string } {
  return r.cents >= 0
    ? { kind: "record_payment", text: "Record it as a payment from an owner, or as unidentified money" }
    : { kind: "record_expense", text: "Record it as an expense" };
}

const money = (c: number) => `${c < 0 ? "−" : ""}$${(Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * The bank's balance at month end (spec §2.1): a statement ending that day that adds up, else the feed's
 * balance less the rows after the month end, else the typed one. The first that exists wins.
 */
export function pickBankBalance(input: {
  monthEnd: string;
  statements: ReadonlyArray<{ id: string; period_end: string | null; closing_cents: number | null; adds_up: boolean }>;
  feed: { balanceCents: number | null; balanceAt: string | null; rowsAfterCents: number; coversToToday: boolean } | null;
  typed: { cents: number } | null;
}): { cents: number; source: BalanceSource; statement?: string } | null {
  // The statement's period must end on the month's last day or the last banking day before it (up to three days).
  const st = input.statements
    .filter((s) => s.adds_up && s.closing_cents != null && s.period_end && s.period_end <= input.monthEnd && daysBetween(s.period_end, input.monthEnd) <= 3)
    .sort((a, b) => String(b.period_end).localeCompare(String(a.period_end)))[0];
  if (st) return { cents: st.closing_cents!, source: "statement", statement: st.id };
  if (input.feed && input.feed.balanceCents != null && input.feed.coversToToday) return { cents: input.feed.balanceCents - input.feed.rowsAfterCents, source: "feed" };
  if (input.typed) return { cents: input.typed.cents, source: "typed" };
  return null;
}

/** Sentence for the sheet: where the bank's number came from. */
export const BALANCE_SOURCE_WORDS: Record<BalanceSource, string> = {
  statement: "from the uploaded statement",
  feed: "from the bank connection",
  typed: "typed from the statement",
};
