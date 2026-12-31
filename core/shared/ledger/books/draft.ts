/**
 * Draft ledger entries and the general rules every posting row follows
 * (docs/spec-fund-ledger.md §1, §4.0 G1–G8, §7). Package L.1.
 *
 * A draft entry is what a posting function returns and what the writer (L.2)
 * saves as one `ledger_entries` row and its `ledger_lines`. Money is whole
 * cents, signed: debit positive, credit negative.
 *
 * Pure: no I/O, no clock, no Directus, no Nuxt.
 */
import type { AccountCode } from "../chart";

/** Spec §7. Raise it, with a change-log line in the spec, when any rule's lines change. */
export const RULES_VERSION = 2;

export type RuleId =
  | "L1" | "L2" | "L3" | "L4" | "L5" | "L6" | "L7" | "L8" | "L9" | "L10"
  | "L11" | "L12" | "L13" | "L14" | "L15" | "L16" | "L17" | "L18" | "L19" | "L20"
  | "L21" | "L22" | "L23" | "L24" | "L25" | "L26" | "L27" | "L28" | "L29" | "L30"
  | "L31" | "L32" | "L33" | "L34" | "L35" | "L36" | "L37"
  | "L38" | "L39" | "L40";

export type EntryKind = "event" | "reversal" | "opening" | "adjusting" | "closing";
export type MadeBy = "app" | "rebuild" | "accountant" | "board";

export interface DraftLine {
  account: AccountCode;
  /** Never null: G1/§1 rule 7 resolve a null fund to Operating before a line is made. */
  fund: string;
  /** Whole cents, debit positive, credit negative. */
  amount_cents: number;
  bank_account?: string | null;
  counter_fund?: string | null;
  charge?: string | null;
  member?: string | null;
  unit?: string | null;
  /** Which bank loan a `2300` line is for (L28, L29, L38 to L40). */
  loan?: string | null;
}

export interface DraftEntry {
  rule: RuleId;
  kind: EntryKind;
  rules_version: number;
  source_collection: string | null;
  source_id: string | null;
  /** G6 idempotency key. The writer scopes it per organization. */
  source_key: string;
  /** Community-local day, `YYYY-MM-DD`. */
  entry_date: string;
  /** `YYYY-MM` of `entry_date`. */
  period: string;
  /** Set by `placeInOpenMonth` when the natural date fell in a signed-off month (G8). */
  corrects_period?: string | null;
  /** The `source_key` of the entry a reversal undoes; the writer resolves it to `reverses`. */
  reverses_key?: string | null;
  made_by: MadeBy;
  approval?: string | null;
  author?: string | null;
  /** Adjusting entries marked "reverse on the first day of next year" (spec-month-close §5; L37). */
  reverse_next_year?: boolean;
  memo?: string | null;
  lines: DraftLine[];
}

/** What the posting functions need to know about the community. */
export interface LedgerContext {
  /** The Operating fund's id: a null fund reads as Operating (§1 rule 7). */
  operatingFund: string;
}

/** A bank account and its home fund (`bank_accounts.fund`; null is Operating, G2). */
export interface BankRef {
  id: string;
  fund: string | null;
}

/** §1 rule 7 / G1: null fund reads as Operating. */
export function fundOf(fund: string | null | undefined, ctx: LedgerContext): string {
  return fund || ctx.operatingFund;
}

/** G2: a `1000` line sits in its bank account's own fund. */
export function bankFund(bank: BankRef, ctx: LedgerContext): string {
  return fundOf(bank.fund, ctx);
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function assertIsoDate(date: string): void {
  if (!ISO_DATE.test(date)) throw new Error(`Ledger dates are YYYY-MM-DD community-local days, got "${date}"`);
}

export function assertCents(cents: number, what = "amount"): void {
  if (!Number.isSafeInteger(cents)) throw new Error(`Ledger ${what} must be whole cents, got ${cents}`);
}

export function periodOf(date: string): string {
  assertIsoDate(date);
  return date.slice(0, 7);
}

/** The `YYYY-MM` after `period`. */
export function nextPeriod(period: string): string {
  const [y, m] = period.split("-").map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

/** The calendar day after `date` (both `YYYY-MM-DD`). */
export function dayAfter(date: string): string {
  assertIsoDate(date);
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** The later of two `YYYY-MM-DD` days. */
export function laterDay(a: string, b: string): string {
  return a >= b ? a : b;
}

/** G6: `<rule>:<source_collection>:<source_id>[:<part>]`. */
export function sourceKey(rule: string, collection: string, id: string, part?: string | number): string {
  if (!id) throw new Error("A source key needs the source row's id");
  return part === undefined || part === "" ? `${rule}:${collection}:${id}` : `${rule}:${collection}:${id}:${part}`;
}

/** G6: a reversal's key is `rev:<key of the entry it reverses>:<n>`. */
export function reversalKey(originalKey: string, n: number): string {
  return `rev:${originalKey}:${n}`;
}

/** G10: `L4fee:<transaction id>:<n>`. */
export function lateFeeKey(transactionId: string, n: number): string {
  return `L4fee:${transactionId}:${n}`;
}

/**
 * Accounts whose same-reference lines inside one entry are netted into one
 * line: the bank, clearing and due-to/due-from accounts, and `5080`. The
 * examples write these as one line per fund (L4's `1060` 340.70, L6's `1050`,
 * L12's bank line, L32's cancelling bank lines). `1100`, `2100`, income and
 * expense lines are never netted (G9's due-day lines show both sides).
 */
const NETTED: ReadonlySet<AccountCode> = new Set<AccountCode>(["1000", "1050", "1060", "1150", "1200", "1210", "2110", "2200", "2210", "5080"]);

function lineKey(l: DraftLine): string {
  return [l.account, l.fund, l.bank_account ?? "", l.counter_fund ?? "", l.charge ?? "", l.member ?? "", l.unit ?? "", l.loan ?? ""].join("|");
}

/** Net the nettable lines with the same references and drop every zero line, keeping first-seen order. */
export function netLines(lines: readonly DraftLine[]): DraftLine[] {
  const out: DraftLine[] = [];
  const at = new Map<string, number>();
  for (const l of lines) {
    assertCents(l.amount_cents);
    if (NETTED.has(l.account)) {
      const k = lineKey(l);
      const i = at.get(k);
      if (i !== undefined) {
        out[i] = { ...out[i]!, amount_cents: out[i]!.amount_cents + l.amount_cents };
        continue;
      }
      at.set(k, out.length);
    }
    out.push({ ...l });
  }
  return out.filter((l) => l.amount_cents !== 0);
}

/** A `1000` line: always in its bank account's own fund (G2). */
export function bankLine(bank: BankRef, cents: number, ctx: LedgerContext): DraftLine {
  return { account: "1000", fund: bankFund(bank, ctx), amount_cents: cents, bank_account: bank.id };
}

/**
 * G3 crossing funds, as G3's text writes it: money of fund `moneyFund` (F)
 * whose bank line sits in `bankFundId` (H). Adds in F a `1200` *Due from H*
 * line and in H a `2200` *Due to F* line of the same size. `bankSideCents` is
 * the bank line's signed amount for this money (Dr when money arrives, Cr when
 * it leaves); F's `1200` takes that sign and H's `2200` the opposite, so each
 * fund balances. Nothing when F = H or the amount is 0.
 *
 * L6, L7, L9, L10, L28, L30 and L32 show this shape. L18's worked example shows
 * a different one for money leaving (see `expenseCrossFund` in rules-spending.ts).
 */
export function crossFund(moneyFund: string, bankFundId: string, bankSideCents: number): DraftLine[] {
  if (moneyFund === bankFundId || bankSideCents === 0) return [];
  return [
    { account: "1200", fund: moneyFund, amount_cents: bankSideCents, counter_fund: bankFundId },
    { account: "2200", fund: bankFundId, amount_cents: -bankSideCents, counter_fund: moneyFund },
  ];
}

/** G4: the account a payment is received into. `1050`/`1060` take the money's fund; `1000`/`2110` sit in the bank's fund. */
export type ReceivingAccount =
  | { account: "1060" }
  | { account: "1050" }
  | { account: "1000"; bank: BankRef }
  | { account: "2110"; bank: BankRef };

export type PaymentMethod = "online" | "check" | "cash" | "money_order" | "zelle" | "ach" | "wire" | "other" | "credit_memo";

/**
 * G4 by `payment_transactions.method`. `landedBank` is the bank account a
 * zelle/ach/wire/other payment landed in, already resolved by the caller
 * (landed.ts, else the pay-to account's bank, else Operating's first bank).
 * `unidentifiedBank` is set when the transaction was first posted as
 * unidentified (L23): it is then received from `2110` of that bank's fund.
 * `credit_memo` is not received money: it posts by L14.
 */
export function receivingAccount(
  method: PaymentMethod,
  opts: { landedBank?: BankRef | null; unidentifiedBank?: BankRef | null } = {},
): ReceivingAccount {
  if (opts.unidentifiedBank) return { account: "2110", bank: opts.unidentifiedBank };
  switch (method) {
    case "online":
      return { account: "1060" };
    case "check":
    case "cash":
    case "money_order":
      return { account: "1050" };
    case "zelle":
    case "ach":
    case "wire":
    case "other":
      if (!opts.landedBank) throw new Error(`A ${method} payment needs the bank account it landed in (G4)`);
      return { account: "1000", bank: opts.landedBank };
    case "credit_memo":
      throw new Error("A credit memo is not received money; it posts by L14");
  }
}

/** The rule a received payment posts under, by method (L4 online, L5 offline, L7 straight to a bank). */
export function paymentRuleFor(method: PaymentMethod): "L4" | "L5" | "L7" {
  if (method === "online") return "L4";
  if (method === "check" || method === "cash" || method === "money_order") return "L5";
  if (method === "credit_memo") throw new Error("A credit memo posts by L14");
  return "L7";
}

export interface EntryHead {
  rule: RuleId;
  kind?: EntryKind;
  source_collection: string | null;
  source_id: string | null;
  source_key: string;
  entry_date: string;
  made_by?: MadeBy;
  approval?: string | null;
  author?: string | null;
  reverses_key?: string | null;
  reverse_next_year?: boolean;
  memo?: string | null;
}

/** Build a draft entry: nets and drops zero lines, sets the period and rules version. */
export function makeEntry(head: EntryHead, lines: readonly DraftLine[]): DraftEntry {
  const entry: DraftEntry = {
    rule: head.rule,
    kind: head.kind ?? "event",
    rules_version: RULES_VERSION,
    source_collection: head.source_collection,
    source_id: head.source_id,
    source_key: head.source_key,
    entry_date: head.entry_date,
    period: periodOf(head.entry_date),
    made_by: head.made_by ?? "app",
    lines: netLines(lines),
  };
  if (head.approval !== undefined) entry.approval = head.approval;
  if (head.author !== undefined) entry.author = head.author;
  if (head.reverses_key !== undefined) entry.reverses_key = head.reverses_key;
  if (head.reverse_next_year !== undefined) entry.reverse_next_year = head.reverse_next_year;
  if (head.memo !== undefined) entry.memo = head.memo;
  return entry;
}

/**
 * G7: undo an entry. Every line of the original, negated, dated the day of
 * the undoing (G8 applies: run `placeInOpenMonth` on the result). `n` numbers
 * the reversals of one original (G6). `rule` names the rule doing the undoing
 * (L12, L16, L19, L31, L36 …); default the original's.
 */
export function reverseEntry(original: DraftEntry, date: string, n: number, opts: { rule?: RuleId; made_by?: MadeBy } = {}): DraftEntry {
  return makeEntry(
    {
      rule: opts.rule ?? original.rule,
      kind: "reversal",
      source_collection: original.source_collection,
      source_id: original.source_id,
      source_key: reversalKey(original.source_key, n),
      entry_date: date,
      made_by: opts.made_by ?? (original.kind === "adjusting" ? original.made_by : "app"),
      reverses_key: original.source_key,
    },
    original.lines.map((l) => ({ ...l, amount_cents: -l.amount_cents })),
  );
}

/**
 * G8 / §1 rule 6: where an entry whose natural date is `date` is booked. In an
 * open month: that day. In a signed-off month: the first day of the earliest
 * open month after it, naming the month it belongs to in `corrects_period`.
 */
export function placeInOpenMonth(
  date: string,
  lockedPeriods: ReadonlySet<string>,
): { entry_date: string; period: string; corrects_period: string | null } {
  const natural = periodOf(date);
  if (!lockedPeriods.has(natural)) return { entry_date: date, period: natural, corrects_period: null };
  let p = nextPeriod(natural);
  // Months close in order, so the earliest open month is the first unlocked one after it.
  for (let guard = 0; lockedPeriods.has(p); guard++) {
    if (guard > 1200) throw new Error("No open month found");
    p = nextPeriod(p);
  }
  return { entry_date: `${p}-01`, period: p, corrects_period: natural };
}

/**
 * Apply G8 to a draft entry. Adjusting entries keep their date (they may be
 * dated in a signed-off month of an open fiscal year, spec-month-close §5);
 * the lock check (`lockedPeriodProblem`) is where they are refused.
 */
export function applyLockedMonths(entry: DraftEntry, lockedPeriods: ReadonlySet<string>): DraftEntry {
  if (entry.kind === "adjusting") return entry;
  const placed = placeInOpenMonth(entry.entry_date, lockedPeriods);
  if (!placed.corrects_period) return entry;
  return { ...entry, ...placed };
}
