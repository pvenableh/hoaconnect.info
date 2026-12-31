/**
 * The books check (docs/spec-payments-exact.md §9, package 1.8). Pure: from a
 * community's rows, as Directus returns them, to one result per rule, each
 * failure naming the rows behind it. `pnpm check:books` (scripts/check-books.ts)
 * and the board's panel in Money › Reports (GET /api/org/money/books-check)
 * read the same rows (`booksReadSpecs`) and call `checkBooks`.
 *
 * It checks the books as they stand now: a charge's `amount_paid` and
 * `amount_remaining` are today's, so every rule reads every row.
 *
 * Rule 3 compares three readings that already exist rather than deriving a
 * fourth: the statement (`buildStatement`), the aging report
 * (`delinquencyAging`, as /api/org/receivables/aging runs it) and what the open
 * charges say is left, each less the credit held (`unappliedCredit`). Rule 4
 * compares `fundBalances` summed with the Reports tab's all-funds balance
 * (opening balances plus the ledger's income and spending). A waiver lowers a
 * charge's `amount` (charge-corrections.ts `applyCut`), so rule 2's "waived" is
 * already inside `amount`.
 *
 * The plan grows a rule per phase (plan-payments-easy §8): add it to RULES and
 * to `checkBooks`, with a seeded-bad-row test.
 */
import { cents } from "./charge-corrections";
import { openCharges, owedCents, summariseMoney } from "./summary";
import { splitRefundForFee } from "../billing/fee-booking";
import { buildStatement, type AllocRow as StatementAlloc, type StatementCharge } from "../receivables/statement";
import { agingByUnit, delinquencyAging, pastDueOf, entriesForFund, entriesSinceFundOpenings, expenseEntriesFromExpenses, incomeEntriesFromAllocations, loanEntriesFromMoney, openingBalanceFromFunds, summarize, transferEntriesForFund } from "../reporting/ledger";
import { loanMoneyRows, loanMoneySpec, type LoanMoneyRow } from "../loans/money";
import { fundBalances, operatingFundOf, unappliedCredit, type FundRow } from "../funds/balances";
import { TRANSFER_KINDS } from "../funds/bank-move";
import { accountStatement, type PendingTx, type WaiverApproval } from "./my-account";
import { adjustmentOf, fundOpeningNow, openingOf, statementTotalNow, underReview, usd as usdLong } from "./opening";
import { batchAmount, batchItemAmount, openingBatchOf } from "./paid-ahead";
import { pastBooksRule, type PastBooksRows } from "./past-books-rule";
import { openingBalancesRule, type OpeningBalancesRows } from "./opening-balances-rule";
import { collectionsDesk } from "./desk";
import { calendarDayOf } from "../calendar-day";
import { localIsoDate, orgTimeZone } from "../org-timezone";
import { modeOfRow } from "../billing/stripe-mode";
import { isCreditMemo } from "../funds/balances";
import { everOwned, heldCreditByUnit, oneUnit, type UnitLink } from "./unit-money";
import { payoutListingProblems, storedItemsOf, type StoredPayout } from "../billing/payout-items";
import { clearPayout, clearingWords } from "../billing/payout-clearing";
import { countsAsHeld, stripeHeld, type StripeBefore } from "../billing/stripe-held";
import type { PaymentDebit } from "../funds/route-read";
import { isUnidentified } from "./unidentified";
import { isOfflinePayment } from "../receivables/record";
import { addDays, earnsInterest, interestFor, rateHistoryOf } from "../billing/interest";
import { lateFeeSettingsOf } from "../billing/late-fee-defaults";
import { lateFeeHistoryOf, lateFeeSettingsOn } from "../billing/late-fee-history";
import { buildPack, packProblems, settledMonths, type PackRows } from "./bookkeeper-pack";
import { routePayoutsRule, routedPayoutClearing, type RouteCheckRows, type RouteRunRow } from "../funds/route-check";
import { parsePlanChargeKey } from "../billing/payment-plan";
import { coveredFeeEntries } from "../reporting/covered-fees";

/** Two plan lines of one installment: the same payment number, else (no key) the same due date. */
const sameInstallment = (a: { dedupe_key?: unknown; due_date?: unknown }, b: { dedupe_key?: unknown; due_date?: unknown }): boolean => {
  const na = parsePlanChargeKey(a.dedupe_key as never)?.n;
  const nb = parsePlanChargeKey(b.dedupe_key as never)?.n;
  return na != null && nb != null ? na === nb : String(a.due_date ?? "").slice(0, 10) === String(b.due_date ?? "").slice(0, 10);
};

type Ref = string | { id?: unknown } | null | undefined;
const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;
const usd = (c: number) => `${c < 0 ? "−" : ""}$${(Math.abs(c) / 100).toFixed(2)}`;

// ── Rows ───────────────────────────────────────────────────────────────────

export interface BooksCharge {
  id: string;
  title?: string | null;
  status?: string | null;
  member?: Ref;
  unit?: Ref;
  fund?: Ref;
  amount?: unknown;
  amount_paid?: unknown;
  amount_remaining?: unknown;
  due_date?: string | null;
  date_created?: string | null;
  paid_at?: string | null;
  /** Rule 10: a full waiver takes a late fee with its charge. */
  request_type?: string | null;
  source_id?: string | null;
  /** Rule 15: a charge mirrored from QuickBooks has no home. */
  source?: string | null;
  qbo_id?: string | null;
  /** Rule 18: an interest line's range, and a brought-forward part (`metadata.part`). */
  period_start?: string | null;
  period_end?: string | null;
  metadata?: unknown;
  /** Rule 26: a plan charge's `plan:<plan>:<n>:<k>`. */
  dedupe_key?: string | null;
}

/** A `payment_plans` row (rule 26, docs/spec-payment-plans.md §10). */
export interface BooksPlan {
  id: string;
  status?: string | null;
  member?: Ref;
  unit?: Ref;
  total_cents?: number | null;
  /** `[{ n, due, cents }]`. */
  installments?: unknown;
  covered?: unknown;
  /** `[{ charge, fund, request_type, cents, amount_before }]` (amount_before in dollars, as the charge's amount). */
  moved?: unknown;
  approved_at?: string | null;
  date_created?: string | null;
}

export interface BooksTransaction {
  id: string;
  status?: string | null;
  /** `credit_memo` rows are not money in (D-28); rule 20 traces an `opening_<id>` one. */
  method?: string | null;
  member?: Ref;
  amount?: unknown;
  net_amount?: unknown;
  convenience_fee?: unknown;
  absorbed_fee?: unknown;
  platform_fee?: unknown;
  stripe_fee?: unknown;
  /** The fee given back by refunds (4.4a); rule 1 reads it when set instead of fee-last. */
  fee_refunded?: unknown;
  livemode?: boolean | null;
  stripe_payment_intent_id?: string | null;
  /** Carries `fee_on_debit` (rule 9). */
  metadata?: unknown;
  date_created?: string | null;
  payment_request?: Ref;
  pending_since?: string | null;
  /** Rule 15: the home it is for, and whether QuickBooks made it. */
  unit?: Ref;
  qbo_id?: string | null;
  /** Rule 16: money nobody has named (4.8), and when somebody did. */
  unidentified?: boolean | null;
  assigned_at?: string | null;
  /** Rule 17: the payout it is in, and its Stripe charge. */
  payout?: Ref;
  stripe_charge_id?: string | null;
  /** Rule 19: the deposit it went to the bank in, and what the pack prints. */
  deposit?: Ref;
  received_on?: string | null;
  reference?: string | null;
  disputed?: string | null;
  stripe_payment_method?: string | null;
}

export interface BooksAllocation {
  id: string;
  kind: string;
  amount: unknown;
  date?: string | null;
  transaction?: Ref;
  payment_request?: Ref;
  fund?: Ref;
  member?: Ref;
  /** A refund row's ref: `refund:<re_id>` for an in-app refund (rule 12). */
  refund_ref?: string | null;
  /** Rule 18: an interest line counts what was recorded before it was posted. */
  date_created?: string | null;
}

/** A `credit` or `refund` approval (rules 11, 12). */
export interface BooksMoneyApproval {
  id: string;
  kind: string;
  state?: string | null;
  amount?: unknown;
  member?: Ref;
  transaction?: Ref;
  lines?: unknown;
  executed_at?: string | null;
  execution?: unknown;
}

export interface BooksExpense {
  id: string;
  fund?: Ref;
  status?: string | null;
  amount: unknown;
  paid_date?: string | null;
  expense_date?: string | null;
}

export interface BooksTransfer {
  id: string;
  from_fund: Ref;
  to_fund: Ref;
  amount: unknown;
  status?: string | null;
  date?: string | null;
  /** Rule 27: `fund_move` or `bank_move`. */
  kind?: string | null;
}

export interface BooksRows {
  /** Rule 13's month and grace days, rule 18's late fee and interest rules; a server without them checks the UTC month. */
  community?: {
    timezone?: string | null;
    payment_grace_period_days?: number | null;
    late_fee_kind?: string | null;
    late_fee_amount?: unknown;
    late_fee_percent?: unknown;
    late_fee_cap?: unknown;
    late_fee_enabled?: boolean | null;
    late_fee_repeat?: string | null;
    /** The late-fee settings in force from each day (4.12): rule 18 reads each fee's. */
    late_fee_history?: unknown;
    interest_rate_history?: unknown;
    /** Rule 22: the connected account its online payments must come through. */
    stripe_connect_account_id?: string | null;
    /** Rule 28: Stripe movements before this moment are outside the books (a test-data reset). */
    stripe_books_from?: string | null;
  } | null;
  charges: BooksCharge[];
  transactions: BooksTransaction[];
  allocations: BooksAllocation[];
  funds: FundRow[];
  expenses: BooksExpense[];
  transfers: BooksTransfer[];
  /** Rules 4 and 27: bank loan money (`loanMoneyRows`). Absent: none. */
  loans?: LoanMoneyRow[];
  /** `hoa_member_units` (rule 15): who owns which home. None: the community has no homes. */
  links?: UnitLink[];
  /** Approved waivers (rule 10); none when absent. */
  waivers?: WaiverApproval[];
  /** Members, for names in the messages. */
  members?: Array<{ id: string; first_name?: string | null; last_name?: string | null; email?: string | null }>;
  /** Rule 20: the start date, the `books_openings` row, its adjustments and their `opening` approvals. Absent: not used. */
  opening?: BooksOpeningRows | null;
  /** Rules 11 and 12: the community's `credit` and `refund` approvals. Absent: none. */
  moneyApprovals?: BooksMoneyApproval[];
  /** Rules 14 and 17: the community's stored Stripe payouts (4.5a). Absent: none. */
  payouts?: StoredPayout[];
  /** Rule 17's message: the account a payout went to. */
  bankAccounts?: Array<{ id: string; name?: string | null; mask?: string | null }>;
  /** Rule 19: the community's deposits (offline money settles when one closes). Absent: none. */
  deposits?: Array<{ id: string; status?: string | null; deposit_date?: string | null; bank_account?: Ref }>;
  /** Rule 21: the community's pay links (docs/spec-pay-link.md). Absent (before the schema apply): not checked. */
  payLinks?: Array<{ id: string; member?: Ref }>;
  /** Rule 23: Past Years' years, uploaded and deposit-matched bank rows, lines and statement imports. Absent or no years: not used. */
  pastBooks?: PastBooksRows | null;
  /** Rule 24: owner links with their dates, Phase 5's imports and the invitations. Absent: (c) and (d) not checked. */
  openingBalances?: Pick<OpeningBalancesRows, "links" | "imports" | "invitations"> | null;
  /** Rule 25 (6.2b): the payout accounts and the routed-payout runs. Absent (before the Phase 6 apply): not checked. */
  routing?: { accounts: RouteCheckRows["accounts"]; runs: readonly RouteRunRow[] } | null;
  /** Rule 26 (7.1a): the community's payment plans. Absent (before the Phase 7 apply): not checked. */
  plans?: BooksPlan[] | null;
  /**
   * Rule 28 (docs/spec-payout-clarity.md §3): the connected account's balance
   * (available plus pending, USD) and Stripe's debits per payment, read after
   * the Directus read (`readStripeForBooks`). `read` lists the payments whose
   * Stripe side was read, debit or not. Null or absent: no connected account;
   * `failed`: Stripe could not be asked. Either way the rule is not checked.
   */
  stripe?: { balanceCents: number; debits: PaymentDebit[]; read?: string[]; readAt: string; before?: StripeBefore | null } | { failed: string } | null;
}

export interface BooksOpeningRows {
  startDate: string | null;
  record: Record<string, unknown> | null;
  adjustments: Array<Record<string, unknown>>;
  approvals: Array<{ id: string; state?: string | null; amount?: unknown; opening_adjustment?: Ref; lines?: unknown }>;
}

// ── Results ────────────────────────────────────────────────────────────────

export type BooksCollection =
  | "payment_transactions" | "payment_requests" | "payment_allocations" | "hoa_members" | "finance_funds" | "books_openings" | "opening_adjustments" | "stripe_payouts"
  | "bank_transactions" | "bank_row_lines" | "bank_statement_imports" | "payment_plans" | "fund_transfers";

export interface BooksRowRef {
  collection: BooksCollection;
  id: string;
}

export interface BooksFailure {
  message: string;
  rows: BooksRowRef[];
}

export interface BooksRuleResult {
  rule: number;
  title: string;
  ok: boolean;
  /** How many things the rule looked at (transactions, charges, households…). */
  checked: number;
  failures: BooksFailure[];
  /** Why the rule did not run ("Not checked: …"); it passes. */
  skipped?: string;
}

export interface BooksCheck {
  ok: boolean;
  rules: BooksRuleResult[];
}

export const RULES: ReadonlyArray<{ rule: number; title: string }> = [
  { rule: 1, title: "Each payment's allocations and fee add up to what it kept" },
  { rule: 2, title: "Each charge's paid and remaining match its allocations" },
  { rule: 3, title: "Statement, aging and open charges agree for each household" },
  { rule: 4, title: "Fund balances add up to the all-funds balance" },
  { rule: 5, title: "No processing fee booked as credit" },
  { rule: 6, title: "Pending payments have booked nothing" },
  { rule: 7, title: "No test payments in a live community" },
  { rule: 8, title: "The platform's fee holds no dues money" },
  { rule: 9, title: "No card fee on a debit card left unrefunded past 7 days" },
  { rule: 10, title: "My account closes where each household's statement does" },
  { rule: 11, title: "Every credit made here was approved by the board, and is not money in" },
  { rule: 12, title: "Every refund made here matches its approved lines" },
  { rule: 13, title: "The collections desk agrees with the books" },
  { rule: 14, title: "Each Stripe payout's listing adds up to what reached the bank" },
  { rule: 15, title: "Every money row has its home" },
  { rule: 16, title: "Money nobody has named holds nothing" },
  { rule: 17, title: "Each Stripe payout clears to $0.00" },
  { rule: 18, title: "Interest and late fees follow the community's rules" },
  { rule: 19, title: "Each month's bookkeeper's pack returns to zero" },
  { rule: 20, title: "The opening holds: fund openings plus the line equal the bank statements" },
  { rule: 21, title: "A pay link's payment is its household's" },
  { rule: 22, title: "Every online payment came through its community's account" },
  { rule: 23, title: "Past Years stays out of the books, except through the board's adjustments" },
  { rule: 24, title: "Each balance brought forward is asked once, from its source, of the home's owner on the start date" },
  { rule: 25, title: "Routed payouts per account equal what its funds were owed" },
  { rule: 26, title: "Each payment plan bills exactly the money it moved" },
  { rule: 27, title: "A move between banks changes no fund's balance" },
  { rule: 28, title: "What Stripe holds matches our books" },
];

const BOOKED = new Set(["succeeded", "refunded"]);
const CLOSED_CHARGE = new Set(["canceled", "draft"]);
const tx = (id: string): BooksRowRef => ({ collection: "payment_transactions", id });
const charge = (id: string): BooksRowRef => ({ collection: "payment_requests", id });
const alloc = (id: string): BooksRowRef => ({ collection: "payment_allocations", id });
const member = (id: string): BooksRowRef => ({ collection: "hoa_members", id });

/**
 * What a booked payment still holds, split as the webhook splits it
 * (fee-booking.ts): refunds come off the allocations first, the fee last.
 * `refunded` reads `net_amount` (what Stripe left, written by the refund and
 * reversal paths); a refunded row without one holds nothing.
 */
const metadataOf = (raw: unknown): Record<string, unknown> => {
  if (raw && typeof raw === "object") return raw as Record<string, unknown>;
  if (typeof raw === "string") {
    try {
      const v = JSON.parse(raw);
      return v && typeof v === "object" ? v : {};
    } catch {
      return {};
    }
  }
  return {};
};

export function heldByPayment(t: BooksTransaction): { grossCents: number; refundedCents: number; feeKeptCents: number; allocExpectedCents: number } {
  const gross = cents(t.amount);
  const hasNet = t.net_amount != null && t.net_amount !== "";
  const refunded = hasNet ? Math.max(0, gross - cents(t.net_amount)) : t.status === "refunded" ? gross : 0;
  const fee = Math.max(0, cents(t.convenience_fee));
  // An in-app refund (4.4a) says how much of the fee it gave back; otherwise fee last.
  const feeRefunded =
    t.fee_refunded != null && t.fee_refunded !== ""
      ? Math.min(Math.max(0, cents(t.fee_refunded)), fee, refunded)
      : splitRefundForFee({ grossCents: gross, feeCents: fee, refundedBeforeCents: 0, refundedAfterCents: refunded }).feeToDateCents;
  const feeKept = Math.min(fee, gross) - feeRefunded;
  return { grossCents: gross, refundedCents: refunded, feeKeptCents: feeKept, allocExpectedCents: gross - refunded - feeKept };
}

/** Rule 22's first day: the day package 3.5 was built (docs/spec-pay-link.md §10.1). */
export const ACCOUNT_RULE_FROM = "2026-12-13";

export function checkBooks(
  rows: BooksRows,
  opts: {
    /** The community's Stripe mode (stripe-mode.ts `modeOfOrg`). */
    mode: "live" | "test";
    /** Rule 9's clock; now by default. */
    now?: Date;
    /** Rule 22 checks payments booked from this day on (the 3.5 build day by default). */
    accountRuleFrom?: string;
  },
): BooksCheck {
  const byTx = new Map<string, BooksAllocation[]>();
  const byCharge = new Map<string, BooksAllocation[]>();
  for (const a of rows.allocations) {
    const t = idOf(a.transaction);
    if (t) byTx.set(t, [...(byTx.get(t) ?? []), a]);
    const c = idOf(a.payment_request);
    if (c) byCharge.set(c, [...(byCharge.get(c) ?? []), a]);
  }
  const sum = (list: readonly BooksAllocation[] | undefined) => (list ?? []).reduce((s, a) => s + cents(a.amount), 0);
  const names = new Map((rows.members ?? []).map((m) => [String(m.id), [m.first_name, m.last_name].filter(Boolean).join(" ") || m.email || "Member"]));
  const who = (id: string) => names.get(id) ?? `member ${id.slice(0, 8)}`;
  const txLabel = (t: BooksTransaction) => `Payment ${t.stripe_payment_intent_id || t.id.slice(0, 8)}`;

  const results: BooksRuleResult[] = [];
  const push = (rule: number, checked: number, failures: BooksFailure[], skipped?: string) =>
    results.push({ rule, title: RULES.find((r) => r.rule === rule)!.title, ok: failures.length === 0, checked, failures, ...(skipped ? { skipped } : {}) });

  // 1. Σ allocations + the fee kept = amount − refunded. Failed and canceled rows hold nothing.
  {
    const failures: BooksFailure[] = [];
    let checked = 0;
    for (const t of rows.transactions) {
      const status = String(t.status ?? "");
      if (status === "pending") continue; // rule 6
      if (isUnidentified(t)) continue; // rule 16: in no fund until it is assigned
      checked++;
      const list = byTx.get(t.id) ?? [];
      const got = sum(list);
      const rowRefs = [tx(t.id), ...list.map((a) => alloc(a.id))];
      if (BOOKED.has(status)) {
        const h = heldByPayment(t);
        if (got !== h.allocExpectedCents) {
          failures.push({
            message: `${txLabel(t)}: allocations ${usd(got)} + fee ${usd(h.feeKeptCents)} ≠ amount ${usd(h.grossCents)} − refunded ${usd(h.refundedCents)}`,
            rows: rowRefs,
          });
        }
      } else if (got !== 0) {
        failures.push({ message: `${txLabel(t)} is ${status || "without a status"} but its allocations hold ${usd(got)}`, rows: rowRefs });
      }
    }
    push(1, checked, failures);
  }

  // 2. amount_paid = Σ payment + credit_applied + refund rows; amount_remaining = amount − amount_paid.
  {
    const failures: BooksFailure[] = [];
    for (const c of rows.charges) {
      const list = (byCharge.get(c.id) ?? []).filter((a) => a.kind === "payment" || a.kind === "credit_applied" || a.kind === "refund");
      const got = sum(list);
      const paid = cents(c.amount_paid);
      const name = c.title?.trim() || "Charge";
      if (paid !== got) {
        failures.push({ message: `${name}: paid ${usd(paid)}, its allocations ${usd(got)}`, rows: [charge(c.id), ...list.map((a) => alloc(a.id))] });
      }
      if (!CLOSED_CHARGE.has(String(c.status ?? "")) && c.amount_remaining != null && c.amount_remaining !== "") {
        const remaining = cents(c.amount_remaining);
        const expected = cents(c.amount) - paid;
        if (remaining !== expected) {
          failures.push({ message: `${name}: remaining ${usd(remaining)}, amount less paid ${usd(expected)}`, rows: [charge(c.id)] });
        }
      }
    }
    push(2, rows.charges.length, failures);
  }

  // 3. Per household: statement closing = aging total − held credit = Σ open remaining − held credit.
  {
    const failures: BooksFailure[] = [];
    const operating = operatingFundOf(rows.funds) ?? "";
    const chargeMember = new Map(rows.charges.map((c) => [c.id, idOf(c.member)]));
    const households = new Set<string>();
    const chargesOf = new Map<string, BooksCharge[]>();
    for (const c of rows.charges) {
      const m = idOf(c.member);
      if (!m) continue;
      households.add(m);
      chargesOf.set(m, [...(chargesOf.get(m) ?? []), c]);
    }
    // As the statement route reads them: the allocation's own member.
    const allocsOf = new Map<string, BooksAllocation[]>();
    for (const a of rows.allocations) {
      const m = idOf(a.member) ?? chargeMember.get(idOf(a.payment_request) ?? "") ?? null;
      if (!m) continue;
      households.add(m);
      allocsOf.set(m, [...(allocsOf.get(m) ?? []), a]);
    }
    const held = unappliedCredit(rows.allocations.map((a) => ({ ...a, member: idOf(a.member) ?? chargeMember.get(idOf(a.payment_request) ?? "") ?? null })) as never);
    for (const m of households) {
      const charges = chargesOf.get(m) ?? [];
      const allocs = allocsOf.get(m) ?? [];
      const statement = buildStatement({
        charges: charges.map(
          (c): StatementCharge => ({
            id: c.id, title: c.title ?? null, amount: c.amount, fundId: idOf(c.fund), dueDate: c.due_date ?? null, createdAt: c.date_created ?? null,
            status: c.status ?? null, memberId: m, unitId: idOf(c.unit), amountPaid: c.amount_paid, paidAt: c.paid_at ?? null,
          }),
        ),
        allocations: allocs.map(
          (a): StatementAlloc => ({ kind: a.kind as StatementAlloc["kind"], chargeId: idOf(a.payment_request), fundId: idOf(a.fund), amount: a.amount, date: String(a.date ?? "").slice(0, 10), transactionId: idOf(a.transaction) }),
        ),
        from: "0000-01-01",
        to: "9999-12-31",
        operatingFundId: operating,
      }).closing;
      const credit = held.get(m) ?? 0;
      const aging = cents(delinquencyAging(charges as never, "9999-12-31", () => ({ id: m, name: m })).totals.outstanding) - credit;
      const open = charges
        .filter((c) => ["active", "overdue", "partially_paid"].includes(String(c.status ?? "")))
        .reduce((s, c) => s + Math.max(0, c.amount_remaining != null && c.amount_remaining !== "" ? cents(c.amount_remaining) : cents(c.amount) - cents(c.amount_paid)), 0) - credit;
      if (statement !== aging || aging !== open) {
        failures.push({
          message: `${who(m)}: statement ${usd(statement)}, aging ${usd(aging)}, open charges ${usd(open)} (credit held ${usd(credit)})`,
          rows: [member(m), ...charges.map((c) => charge(c.id))],
        });
      }
    }
    // Outstanding is one number (spec-one-set-of-books B.2): the hub's summary, the aging report by household and
    // by home, and the sum of the open charges' owed amounts read the same rows to the same cents, and past due
    // plus not-yet-due is the whole of it.
    {
      const owedAll = openCharges(rows.charges as never[]).reduce((n, c) => n + owedCents(c), 0);
      const hub = cents(summariseMoney({ today: new Date().toISOString().slice(0, 10), allocations: [], charges: rows.charges as never }).outstanding.amount);
      const everyone = () => ({ id: "all", name: "all" });
      const aged = delinquencyAging(rows.charges as never, "9999-12-31", everyone).totals;
      const today = new Date().toISOString().slice(0, 10);
      const aging = cents(aged.outstanding);
      const byHome = cents(agingByUnit(rows.charges as never, "9999-12-31").totals.outstanding);
      const late = pastDueOf(rows.charges as never, today);
      const split = cents(late.total) + cents(delinquencyAging(rows.charges as never, today, everyone).totals.current);
      if (hub !== owedAll || aging !== owedAll || byHome !== owedAll || split !== cents(delinquencyAging(rows.charges as never, today, everyone).totals.outstanding)) {
        failures.push({
          message: `Outstanding: the hub says ${usd(hub)}, aging ${usd(aging)}, aging by home ${usd(byHome)}, the open charges make ${usd(owedAll)}; past due plus not yet due ${usd(split)}`,
          rows: rows.charges.filter((c) => owedCents(c as never) > 0).map((c) => charge(c.id)),
        });
      }
    }
    push(3, households.size, failures);
  }

  // 4. Σ fundBalances = the Reports tab's all-funds balance (covered fees in both, D-4).
  {
    const failures: BooksFailure[] = [];
    const paid = rows.expenses.filter((e) => e.status === "paid");
    const coveredFees = coveredFeesOfBooks(rows);
    const perFund = fundBalances({ funds: rows.funds, allocations: rows.allocations as never, expenses: paid as never, transfers: rows.transfers as never, coveredFees, loans: rows.loans ?? [] })
      .reduce((s, b) => s + cents(b.balance), 0);
    const operating = operatingFundOf(rows.funds);
    const opening = openingBalanceFromFunds(rows.funds);
    const entries = entriesSinceFundOpenings(
      [
        ...incomeEntriesFromAllocations(rows.allocations as never),
        ...expenseEntriesFromExpenses(paid.map((e) => ({ amount: e.amount as number, fund: idOf(e.fund), expense_date: e.paid_date ?? e.expense_date ?? null }))),
        ...coveredFees,
        ...loanEntriesFromMoney(rows.loans ?? []),
      ],
      rows.funds,
      operating,
    );
    const all = cents(summarize(entries, opening).closingBalance);
    if (perFund !== all) {
      // Name what one reading counts and the other does not.
      const known = new Set(rows.funds.map((f) => f.id));
      const stray = rows.allocations.filter((a) => {
        const f = idOf(a.fund);
        return (f && !known.has(f)) || (!f && !operating);
      });
      const pairs = new Map<string, BooksAllocation[]>();
      for (const a of rows.allocations) if (a.kind === "credit_applied") pairs.set(idOf(a.transaction) ?? a.id, [...(pairs.get(idOf(a.transaction) ?? a.id) ?? []), a]);
      const unbalanced = [...pairs.values()].filter((list) => sum(list) !== 0).flat();
      const undated = rows.allocations.filter((a) => !a.date && cents(a.amount) !== 0);
      const named = [...stray, ...unbalanced, ...undated];
      failures.push({
        message: `Funds add up to ${usd(perFund)}; the all-funds balance is ${usd(all)}${named.length ? "" : " (no single row explains it)"}`,
        rows: named.map((a) => alloc(a.id)),
      });
    }
    push(4, rows.funds.length, failures);
  }

  // 5. No `credit` row equal to its payment's processing fee (the old double-booking).
  {
    const failures: BooksFailure[] = [];
    let checked = 0;
    for (const t of rows.transactions) {
      const fee = cents(t.convenience_fee);
      if (fee <= 0) continue;
      checked++;
      for (const a of byTx.get(t.id) ?? []) {
        if (a.kind === "credit" && cents(a.amount) === fee) {
          failures.push({ message: `${txLabel(t)}: a ${usd(fee)} credit equal to its processing fee`, rows: [tx(t.id), alloc(a.id)] });
        }
      }
    }
    push(5, checked, failures);
  }

  // 6. Pending payments book nothing until they succeed (D-D).
  {
    const failures: BooksFailure[] = [];
    let checked = 0;
    for (const t of rows.transactions) {
      if (t.status !== "pending") continue;
      checked++;
      const list = byTx.get(t.id) ?? [];
      if (list.length) failures.push({ message: `${txLabel(t)} is pending but has ${list.length} allocation row${list.length === 1 ? "" : "s"}`, rows: [tx(t.id), ...list.map((a) => alloc(a.id))] });
    }
    push(6, checked, failures);
  }

  // 7. A live community holds no test payments.
  {
    const failures: BooksFailure[] = [];
    if (opts.mode === "live") {
      for (const t of rows.transactions) {
        if (t.livemode === false) failures.push({ message: `${txLabel(t)} is a test payment in a live community`, rows: [tx(t.id)] });
      }
    }
    push(7, opts.mode === "live" ? rows.transactions.length : 0, failures);
  }

  // 8. No dues money in platform_fee. The quote makes it convenience_fee +
  // absorbed_fee (the absorbed part is Stripe's cost over the owner's fee,
  // spec §1.1 rule 7); a direct charge keeps less. stripe_fee can stand in when
  // it is known. A pending row has no stripe_fee yet (review 1.9).
  {
    const failures: BooksFailure[] = [];
    let checked = 0;
    for (const t of rows.transactions) {
      // A bank payment quoted at version 2 promised the owner's fee covers
      // Stripe's cost (docs/spec-payout-clarity.md §8.4): only a change in
      // Stripe's price breaks it.
      const ownerFee = cents(t.convenience_fee);
      const bankV2 = t.stripe_payment_method === "us_bank_account" && metadataOf(t.metadata).quote_version === "2" && ownerFee > 0 && t.stripe_fee != null && t.stripe_fee !== "";
      if (bankV2 && cents(t.stripe_fee) > ownerFee) {
        failures.push({
          message: `${txLabel(t)}: Stripe took ${usd(cents(t.stripe_fee))} for the bank transfer, the owner paid ${usd(ownerFee)}. Stripe's bank price may have changed.`,
          rows: [tx(t.id)],
        });
      }
      if (t.platform_fee == null || t.platform_fee === "") {
        if (bankV2) checked++;
        continue;
      }
      checked++;
      const platform = cents(t.platform_fee);
      const cap = Math.max(cents(t.convenience_fee) + cents(t.absorbed_fee), cents(t.stripe_fee));
      if (platform > cap) {
        failures.push({ message: `${txLabel(t)}: platform fee ${usd(platform)} is more than the fee ${usd(cap)}`, rows: [tx(t.id)] });
      }
    }
    push(8, checked, failures);
  }

  // 9. A card fee charged on a debit or prepaid card (the webhook marks it
  // `fee_on_debit`, spec-payments-owner §3.3) is refunded by a person within
  // 7 days. Refunded = at least the fee has left the payment (net_amount).
  {
    const failures: BooksFailure[] = [];
    let checked = 0;
    const now = (opts.now ?? new Date()).getTime();
    for (const t of rows.transactions) {
      if (t.status !== "succeeded" || metadataOf(t.metadata).fee_on_debit !== "1") continue;
      checked++;
      const fee = cents(t.convenience_fee);
      const { refundedCents } = heldByPayment(t);
      const age = now - (Date.parse(t.date_created ?? "") || now);
      if (refundedCents < fee && age > 7 * 86_400_000) {
        failures.push({ message: `${txLabel(t)}: a ${usd(fee)} card fee on a debit card is not refunded after ${Math.floor(age / 86_400_000)} days`, rows: [tx(t.id)] });
      }
    }
    push(9, checked, failures);
  }

  // 10. My account (spec-payments-owner §5.5) adds waivers and payments on
  // their way to the statement's rows: per household, this year to today, the
  // closing is the same with them as without.
  {
    const failures: BooksFailure[] = [];
    const operating = operatingFundOf(rows.funds) ?? "";
    const today = (opts.now ?? new Date()).toISOString().slice(0, 10);
    const households = new Set(rows.charges.map((c) => idOf(c.member)).filter((m): m is string => !!m));
    for (const m of households) {
      const charges = rows.charges.filter((c) => idOf(c.member) === m);
      const ids = new Set(charges.map((c) => c.id));
      const input = {
        charges: charges.map(
          (c): StatementCharge => ({
            id: c.id, title: c.title ?? null, amount: c.amount, fundId: idOf(c.fund), dueDate: c.due_date ?? null, createdAt: c.date_created ?? null,
            status: c.status ?? null, memberId: m, amountPaid: c.amount_paid, paidAt: c.paid_at ?? null, requestType: c.request_type ?? null, sourceId: c.source_id ?? null,
          }),
        ),
        allocations: rows.allocations
          .filter((a) => (idOf(a.member) ?? (ids.has(idOf(a.payment_request) ?? "") ? m : null)) === m)
          .map((a): StatementAlloc => ({ kind: a.kind as StatementAlloc["kind"], chargeId: idOf(a.payment_request), fundId: idOf(a.fund), amount: a.amount, date: String(a.date ?? "").slice(0, 10), transactionId: idOf(a.transaction) })),
        from: `${today.slice(0, 4)}-01-01`,
        to: today,
        operatingFundId: operating,
      };
      const plain = buildStatement(input).closing;
      const account = accountStatement({
        ...input,
        approvals: (rows.waivers ?? []).filter((w) => ids.has(idOf(w.charge) ?? "")),
        pending: rows.transactions.filter((t) => t.status === "pending" && idOf(t.member) === m) as unknown as PendingTx[],
      }).closing;
      if (account !== plain) {
        failures.push({ message: `${who(m)}: My account closes at ${usd(account)}, the statement at ${usd(plain)}`, rows: [member(m), ...charges.map((c) => charge(c.id))] });
      }
    }
    push(10, households.size, failures);
  }

  // 11. A credit made here (`credit_<approval id>`, 4.4a) has an approved
  // `credit` approval of the same amount and household, and books no payment.
  {
    const failures: BooksFailure[] = [];
    const approvals = new Map((rows.moneyApprovals ?? []).filter((a) => a.kind === "credit").map((a) => [String(a.id), a]));
    let checked = 0;
    for (const t of rows.transactions) {
      const pi = String(t.stripe_payment_intent_id ?? "");
      if (t.method !== "credit_memo" || !pi.startsWith("credit_")) continue;
      checked++;
      const a = approvals.get(pi.slice("credit_".length));
      const refs = [tx(t.id)];
      if (!a || a.state !== "approved") {
        failures.push({ message: `${txLabel(t)}: a ${usd(cents(t.amount))} credit with no approved credit approval`, rows: refs });
        continue;
      }
      if (cents(a.amount) !== cents(t.amount) || idOf(a.member) !== idOf(t.member)) {
        failures.push({ message: `${txLabel(t)}: ${usd(cents(t.amount))} to ${who(idOf(t.member) ?? "")}, but the board approved ${usd(cents(a.amount))} to ${who(idOf(a.member) ?? "")}`, rows: refs });
      }
      const paying = (byTx.get(t.id) ?? []).filter((x) => x.kind === "payment");
      if (paying.length) failures.push({ message: `${txLabel(t)}: a credit booked as a payment`, rows: [...refs, ...paying.map((x) => alloc(x.id))] });
    }
    push(11, checked, failures);
  }

  // 12. A refund made here (`refund:<re_id>` rows, 4.4a) belongs to an
  // approved, executed `refund` approval of the same payment, and takes back
  // no more from a charge than the line the board approved; no payment has
  // given back more fee than it took.
  {
    const failures: BooksFailure[] = [];
    const byRefund = new Map<string, BooksMoneyApproval>();
    for (const a of rows.moneyApprovals ?? []) {
      if (a.kind !== "refund") continue;
      const id = metadataOf(a.execution).stripeRefundId;
      if (typeof id === "string" && id) byRefund.set(id, a);
    }
    const groups = new Map<string, BooksAllocation[]>();
    for (const a of rows.allocations) {
      const ref = String(a.refund_ref ?? "");
      if (a.kind !== "refund" || !ref.startsWith("refund:")) continue;
      groups.set(ref, [...(groups.get(ref) ?? []), a]);
    }
    let checked = 0;
    for (const [ref, list] of groups) {
      checked++;
      const reId = ref.slice("refund:".length);
      const a = byRefund.get(reId);
      const refs = list.map((x) => alloc(x.id));
      const txId = idOf(list[0]!.transaction) ?? "";
      if (!a || a.state !== "approved" || !a.executed_at || idOf(a.transaction) !== txId) {
        failures.push({ message: `Refund ${reId}: ${usd(-sum(list))} taken back with no approved refund of that payment`, rows: [tx(txId), ...refs] });
        continue;
      }
      const asked = metadataOf(a.lines);
      const approved = new Map<string, number>();
      for (const l of Array.isArray(asked.lines) ? (asked.lines as Array<{ chargeId?: unknown; cents?: unknown }>) : []) {
        approved.set(l.chargeId ? String(l.chargeId) : "credit", Number(l.cents) || 0);
      }
      const taken = new Map<string, number>();
      for (const x of list) {
        const key = idOf(x.payment_request) ?? "credit";
        taken.set(key, (taken.get(key) ?? 0) - cents(x.amount));
      }
      for (const [key, c] of taken) {
        if (key === "credit") continue; // the rest of a line refund comes off held credit
        if (c > (approved.get(key) ?? 0)) {
          failures.push({ message: `Refund ${reId}: ${usd(c)} taken back from a charge the board approved ${usd(approved.get(key) ?? 0)} of`, rows: [charge(key), ...refs] });
        }
      }
    }
    for (const t of rows.transactions) {
      if (t.fee_refunded == null || t.fee_refunded === "") continue;
      checked++;
      if (cents(t.fee_refunded) > cents(t.convenience_fee)) {
        failures.push({ message: `${txLabel(t)}: ${usd(cents(t.fee_refunded))} of fee given back, more than its ${usd(cents(t.convenience_fee))} fee`, rows: [tx(t.id)] });
      }
    }
    push(12, checked, failures);
  }

  // 13. The collections desk's own figures against the rows (spec-payments-desk §11).
  {
    const failures: BooksFailure[] = [];
    const today = localIsoDate(orgTimeZone(rows.community ?? null), opts.now ?? new Date());
    const txOf = new Map(rows.transactions.map((t) => [t.id, t]));
    const allocations = rows.allocations.map((a) => {
      const t = txOf.get(idOf(a.transaction) ?? "");
      return { ...a, payment_request: idOf(a.payment_request), transaction: t ? { status: t.status, livemode: t.livemode, method: t.method } : null };
    });
    const desk = collectionsDesk({
      today,
      allocations: allocations as never,
      charges: rows.charges.map((c) => ({ ...c, member: idOf(c.member) ? { id: idOf(c.member)! } : null, unit: null, fund: idOf(c.fund) })) as never,
      funds: rows.funds as never,
      mode: opts.mode,
      graceDays: Number(rows.community?.payment_grace_period_days ?? 0),
    });
    const inMonth = (d: unknown) => calendarDayOf(d as string)?.slice(0, 7) === desk.month.key;

    const billedRows = rows.charges.filter((c) => c.status !== "canceled" && inMonth(c.due_date));
    const billed = billedRows.reduce((s, c) => s + cents(c.amount), 0);
    if (billed !== desk.figures.billedCents) {
      failures.push({ message: `Billed: the desk says ${usd(desk.figures.billedCents)}, the month's charges make ${usd(billed)}`, rows: billedRows.map((c) => charge(c.id)) });
    }

    const moneyRows = allocations.filter((a) => {
      if (a.kind !== "payment" && a.kind !== "refund" && !(a.kind === "credit_applied" && a.payment_request)) return false;
      const t = a.transaction;
      if (t?.status && t.status !== "succeeded" && t.status !== "refunded") return false;
      if (isCreditMemo(t) || (t && modeOfRow(t, opts.mode) !== opts.mode)) return false;
      return inMonth(a.date);
    });
    const collected = sum(moneyRows as never);
    if (collected !== desk.figures.collectedCents) {
      failures.push({ message: `Collected: the desk says ${usd(desk.figures.collectedCents)}, the month's rows make ${usd(collected)}`, rows: moneyRows.map((a) => alloc(a.id)) });
    }

    // Σ stage cents + current owed = outstanding = the aging report's total.
    const staged = desk.stages.reduce((s, x) => s + x.cents, 0);
    const current = desk.households.filter((h) => h.stage === "current").reduce((s, h) => s + h.owedCents, 0);
    const aging = cents(delinquencyAging(rows.charges as never, "9999-12-31", () => ({ id: "all", name: "all" })).totals.outstanding);
    if (staged + current !== desk.figures.outstandingCents || aging !== desk.figures.outstandingCents) {
      failures.push({
        message: `Late ${usd(staged)} plus current ${usd(current)} against outstanding ${usd(desk.figures.outstandingCents)}; aging says ${usd(aging)}`,
        rows: desk.ids.outstanding.map((id) => charge(id)),
      });
    }
    push(13, rows.charges.length, failures);
  }

  // 14. Each stored automatic payout's listing is whole (docs/spec-payments-desk.md §11, §7.2).
  {
    const { checked, problems } = payoutListingProblems(rows.payouts ?? []);
    push(14, checked, problems.map((p) => ({ message: p.message, rows: [{ collection: "stripe_payouts" as const, id: p.payoutId }] })));
  }

  // 15. Every money row has its home (docs/spec-payments-desk.md §11, §17).
  {
    const { checked, failures } = homeRule(rows);
    push(15, checked, failures);
  }

  // 16. Unnamed money holds nothing (docs/spec-payments-desk.md §11, §18.1).
  {
    const failures: BooksFailure[] = [];
    let checked = 0;
    for (const t of rows.transactions) {
      const list = byTx.get(t.id) ?? [];
      const refs = [tx(t.id), ...list.map((a) => alloc(a.id))];
      const fail = (words: string) => failures.push({ message: `${txLabel(t)}: ${words}`, rows: refs });
      if (isUnidentified(t)) {
        checked++;
        if (idOf(t.member)) fail("not named yet, but it has a household");
        if (list.length) fail(`not named yet, but it has ${list.length} allocation row${list.length === 1 ? "" : "s"}`);
        if (!t.method || t.method === "online" || t.method === "credit_memo") fail("only a payment received outside the app can be left unnamed");
        // Sent back before anyone named it (a bounced check): refunded, holding nothing.
        const sentBack = t.status === "refunded" && t.net_amount != null && t.net_amount !== "" && cents(t.net_amount) === 0;
        if (t.status !== "succeeded" && !sentBack) fail(`not named yet, but it is ${t.status || "without a status"}`);
      } else if (t.status === "succeeded" && !t.qbo_id && t.method !== "credit_memo" && isOfflinePayment(t)) {
        checked++;
        if (!idOf(t.member)) fail("received outside the app, named, but it has no household");
      }
      if (t.assigned_at) {
        if (isUnidentified(t)) fail("assigned, but still marked unnamed");
        if (!list.length) fail("assigned, but it has no allocations");
      }
    }
    push(16, checked, failures);
  }

  // 17. Each payout whose items were read clears to the cent (§18.2).
  {
    const failures: BooksFailure[] = [];
    let checked = 0;
    const read = (rows.payouts ?? []).filter((p) => p.items_read_at);
    const refundRefs = new Set(rows.allocations.map((a) => String(a.refund_ref ?? "")).filter(Boolean));
    const claimed: ReturnType<typeof storedItemsOf> = [];
    for (const p of read) {
      checked++;
      const c = clearPayout(p, rows.transactions as never, refundRefs, claimed);
      claimed.push(...storedItemsOf(p.items));
      if (c.ok) continue;
      const account = (rows.bankAccounts ?? []).find((a) => a.id === idOf(p.bank_account));
      const to = account ? ` to ${account.name ?? "account"}${account.mask ? ` ••${account.mask}` : ""}` : p.destination_last4 ? ` to ••${p.destination_last4}` : "";
      const why = [...(c.gapCents !== 0 ? [clearingWords(c)] : []), ...c.problems].join("; ");
      failures.push({
        message: `Payout ${p.stripe_payout_id || p.id.slice(0, 8)}${to}: ${why}`,
        rows: [{ collection: "stripe_payouts", id: p.id }, ...c.rows.filter((r) => r.kind === "payment" && r.ref).map((r) => tx(r.ref!))],
      });
    }
    // A routed (manual) payout cannot be listed by Stripe (R2): its stored fund lines are what it carried (6.2b).
    for (const p of (rows.payouts ?? []) as Array<StoredPayout & { route_key?: string | null; route_lines?: unknown; status?: string | null }>) {
      if (!p.route_key || p.items_read_at || p.status === "failed" || p.status === "canceled") continue;
      checked++;
      const off = routedPayoutClearing(p);
      if (!off) continue;
      failures.push({
        message: `Payout ${p.stripe_payout_id || p.id.slice(0, 8)}: its fund lines make ${usd(off.linesCents)}, Stripe paid ${usd(off.paidCents)}`,
        rows: [{ collection: "stripe_payouts", id: p.id }],
      });
    }
    push(17, checked, failures);
  }

  // 18. Interest and fees follow the rules (docs/spec-payments-desk.md §11, §19).
  {
    const { checked, failures } = interestRule(rows);
    push(18, checked, failures);
  }

  // 19. The pack returns to zero, month by month (docs/spec-payments-desk.md §11, §20).
  {
    const { checked, failures } = packRule(rows);
    push(19, checked, failures);
  }

  // 20. The opening holds (docs/spec-payments-desk.md §11, §21.6).
  {
    const { checked, failures } = openingRule(rows);
    push(20, checked, failures);
  }

  // 21. A link's payment is its household's (docs/spec-pay-link.md §10.1):
  // the link it names is this community's and this household's, and everything
  // it paid is that household's.
  {
    const failures: BooksFailure[] = [];
    let checked = 0;
    if (rows.payLinks) {
      const links = new Map(rows.payLinks.map((l) => [String(l.id), idOf(l.member)]));
      const memberOfCharge = new Map(rows.charges.map((c) => [c.id, idOf(c.member)]));
      for (const t of rows.transactions) {
        const md = metadataOf(t.metadata);
        if (t.status !== "succeeded" || md.paid_via !== "pay_link") continue;
        checked++;
        const payer = idOf(t.member);
        const linkId = typeof md.pay_link_id === "string" ? md.pay_link_id : "";
        const linkMember = links.get(linkId);
        if (linkMember === undefined) {
          failures.push({ message: `${txLabel(t)}: paid from a pay link this community does not have`, rows: [tx(t.id)] });
        } else if (!payer || linkMember !== payer) {
          failures.push({ message: `${txLabel(t)}: booked to another household than its pay link's`, rows: [tx(t.id)] });
        }
        for (const a of rows.allocations) {
          if (idOf(a.transaction) !== t.id) continue;
          const chargeId = idOf(a.payment_request);
          const owner = chargeId ? memberOfCharge.get(chargeId) : idOf(a.member);
          if (owner !== payer) failures.push({ message: `${txLabel(t)}: a pay link's payment put money on another household`, rows: [tx(t.id), alloc(a.id)] });
        }
      }
    }
    push(21, checked, failures);
  }

  // 22. Every online payment came through its community's account
  // (docs/spec-pay-link.md §10.1, §7.2): a succeeded payment booked from
  // Stripe since the 3.5 build day names, in its metadata, the connected
  // account it was charged on, and that is the community's.
  {
    const failures: BooksFailure[] = [];
    let checked = 0;
    const from = opts.accountRuleFrom ?? ACCOUNT_RULE_FROM;
    const account = rows.community?.stripe_connect_account_id ?? null;
    for (const t of rows.transactions) {
      // Booked from Stripe: a real PaymentIntent, not an `offline_`, `credit_` or `opening_` reference.
      if (t.status !== "succeeded" || !String(t.stripe_payment_intent_id ?? "").startsWith("pi_")) continue;
      if (String(t.date_created ?? "").slice(0, 10) < from) continue;
      checked++;
      const got = metadataOf(t.metadata).connect_account_id;
      const via = typeof got === "string" && got ? got : null;
      if (!via || via !== account) {
        failures.push({
          message: `${txLabel(t)}: charged ${via ? `on account ${via}` : "on no connected account"}, but the community's account is ${account ?? "not set"}`,
          rows: [tx(t.id)],
        });
      }
    }
    push(22, checked, failures);
  }

  // 23. Past Years (docs/spec-past-books.md §9, PB.7): lines add up to their rows, imports add up,
  // nothing in the books points at an uploaded row, and an adjustment from a past year carries its figures.
  {
    const { checked, failures } = pastBooksRule({
      pastBooks: rows.pastBooks,
      startDate: rows.opening?.startDate ?? null,
      transactions: rows.transactions as never,
      allocations: rows.allocations as never,
      charges: rows.charges,
      deposits: rows.deposits ?? [],
      adjustments: rows.opening?.adjustments ?? [],
    });
    push(23, checked, failures);
  }

  // 24. Opening balances (docs/spec-payments-onboarding.md §8, 5.2): no debt brought forward twice,
  // each list line equals its source, the owner on the start date owes it, and an import invited nobody.
  {
    const { checked, failures } = openingBalancesRule({
      adjustments: rows.opening?.adjustments ?? [],
      links: rows.openingBalances?.links ?? [],
      imports: rows.openingBalances?.imports ?? null,
      invitations: rows.openingBalances?.invitations ?? null,
      people: rows.members ?? [],
      startDate: rows.openingBalances ? (rows.opening?.startDate ?? null) : null,
      operatingFundId: operatingFundOf(rows.funds),
    });
    push(24, checked, failures);
  }

  // 25. Routed payouts per account (docs/spec-fund-routing.md §8, 6.2b).
  {
    const community = rows.community as (BooksRows["community"] & { id?: string; fund_routing?: string | null; fund_routing_from?: string | null }) | null | undefined;
    if (rows.routing && community?.id) {
      const { checked, failures } = routePayoutsRule(
        {
          org: { id: String(community.id), timezone: community.timezone, fund_routing: community.fund_routing, fund_routing_from: community.fund_routing_from },
          funds: rows.funds as RouteCheckRows["funds"],
          accounts: rows.routing.accounts,
          payments: rows.transactions.filter((t) => (!t.method || t.method === "online") && (!community.fund_routing_from || String(t.date_created ?? "") >= String(community.fund_routing_from))) as never,
          allocations: rows.allocations as never,
          payouts: (rows.payouts ?? []) as never,
          runs: rows.routing.runs,
          transfers: rows.transfers as never,
        },
        opts.now ?? new Date()
      );
      push(25, checked, failures.map((f) => ({ message: f.message, rows: f.payoutIds.map((id) => ({ collection: "stripe_payouts" as const, id })) })));
    } else {
      push(25, 0, []);
    }
  }

  // 26. Payment plans (docs/spec-payment-plans.md §10, 7.1a).
  {
    const { checked, failures } = planRule(rows);
    push(26, checked, failures);
  }

  // 27. A transfer's kind (docs/plan-payments-easy.md §15).
  {
    const { checked, failures } = transferKindRule(rows);
    push(27, checked, failures);
  }

  // 28. What Stripe holds (docs/spec-payout-clarity.md §3).
  {
    const r = stripeHeldRule(rows, { mode: opts.mode, who });
    push(28, r.checked, r.failures, r.skipped);
  }

  return { ok: results.every((r) => r.ok), rules: results };
}

/** A US dispute's fee (Stripe's price), for rule 28's sentence about a dispute not read. */
const DISPUTE_FEE_CENTS = 1500;
const usdWide = (c: number) => `${c < 0 ? "−" : ""}$${(Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Rule 28. `waiting` (stripe-held.ts, today, fresh debits) equals the
 * connected account's balance to the cent. The failure names both figures and
 * the difference, then every cause it can see (§3.3).
 */
function stripeHeldRule(
  rows: BooksRows,
  ctx: { mode: "live" | "test"; who: (memberId: string) => string },
): { checked: number; failures: BooksFailure[]; skipped?: string } {
  const s = rows.stripe;
  if (!s || !rows.community?.stripe_connect_account_id) return { checked: 0, failures: [], skipped: "Not checked: the community has no Stripe account." };
  if ("failed" in s) return { checked: 0, failures: [], skipped: `Not checked: Stripe could not be asked (${s.failed}).` };

  const timeZone = orgTimeZone(rows.community);
  const readAt = new Date(s.readAt);
  const held = stripeHeld(
    { transactions: rows.transactions, allocations: rows.allocations, payouts: rows.payouts ?? [], debits: s.debits, stripeRead: s.read ?? [] },
    { asOf: localIsoDate(timeZone, readAt), timeZone },
  );
  // A test-data reset cleared the books, not Stripe's history: leave out what came before it (§3.5).
  const before = s.before && s.before.count ? s.before : null;
  const counted = s.balanceCents - (before?.cents ?? 0);
  const diff = counted - held.waitingCents;
  if (diff === 0) return { checked: 1, failures: [] };

  const byId = new Map(rows.transactions.map((t) => [t.id, t]));
  const payer = (t: BooksTransaction) => {
    const m = idOf(t.member);
    return m ? ctx.who(m) : `Payment ${t.stripe_payment_intent_id || t.id.slice(0, 8)}`;
  };
  const failures: BooksFailure[] = [
    {
      message: before
        ? `Stripe holds ${usdWide(counted)} after leaving out ${before.count} movement${before.count === 1 ? "" : "s"} (${usdWide(before.cents)}) from before ${localIsoDate(timeZone, new Date(before.from))}, when these books started counting Stripe; our books say ${usdWide(held.waitingCents)} (${diff > 0 ? "+" : ""}${usdWide(diff)}).`
        : `Stripe holds ${usdWide(s.balanceCents)}; our books say ${usdWide(held.waitingCents)} (${diff > 0 ? "+" : ""}${usdWide(diff)}).`,
      rows: [],
    },
  ];
  if (held.unknownFees.length) {
    const list = held.unknownFees.map((id) => byId.get(id)!).filter(Boolean);
    failures.push({
      message: `Stripe's fee on ${list.length} payment${list.length === 1 ? "" : "s"} is not read yet: ${list.map((t) => `${payer(t)} ${usdWide(cents(t.amount))}`).join(", ")}.`,
      rows: list.map((t) => tx(t.id)),
    });
  }
  const read = new Set([...(s.read ?? []), ...s.debits.map((d) => d.paymentId)]);
  for (const t of rows.transactions) {
    if (!countsAsHeld(t) || !t.disputed || t.disputed === "none" || read.has(t.id)) continue;
    failures.push({
      message: `${payer(t)}'s payment of ${usdWide(cents(t.amount))} is disputed; its ${usdWide(DISPUTE_FEE_CENTS)} fee may not be in our books.`,
      rows: [tx(t.id)],
    });
  }
  const hourAgo = readAt.getTime() - 60 * 60 * 1000;
  const recent = (d: unknown) => {
    const t = Date.parse(String(d ?? ""));
    return Number.isFinite(t) && t >= hourAgo;
  };
  const fresh = [
    ...rows.transactions.filter((t) => countsAsHeld(t) && recent(t.date_created)).map((t) => tx(t.id)),
    ...(rows.payouts ?? []).filter((p) => recent((p as { date_created?: string | null }).date_created)).map((p) => ({ collection: "stripe_payouts" as const, id: String(p.id) })),
  ];
  if (fresh.length) {
    failures.push({ message: "A payment or payout in the last hour may not have reached our books yet. Run the check again in a few minutes.", rows: fresh });
  }
  if (ctx.mode === "test") failures.push({ message: "A test top-up adds money our books never had.", rows: [] });
  return { checked: 1, failures };
}

/**
 * The online payment fees the community covered (docs/spec-payout-clarity.md
 * §6, D-4), from the transactions the check already reads: Operating's money
 * out in fund balances and in the report, so rules 4 and 27 see both sides
 * the same.
 */
function coveredFeesOfBooks(rows: BooksRows) {
  return coveredFeeEntries(rows.transactions as never, { operatingFundId: null, timeZone: orgTimeZone(rows.community ?? null) });
}

/**
 * Rule 27. Every done transfer says what it is; each fund's balance is the one
 * its fund moves alone give; and the one-fund report closes on it. So a bank
 * move can settle who holds whose money and never change a fund.
 */
function transferKindRule(rows: BooksRows): { checked: number; failures: BooksFailure[] } {
  const done = rows.transfers.filter((t) => t.status === "done");
  const ref = (t: BooksTransfer): BooksRowRef => ({ collection: "fund_transfers", id: t.id });
  const known: readonly string[] = TRANSFER_KINDS;
  const failures: BooksFailure[] = done
    .filter((t) => !known.includes(String(t.kind ?? "")))
    .map((t) => ({ message: `Transfer of ${usd(cents(t.amount))}${t.date ? ` on ${String(t.date).slice(0, 10)}` : ""} does not say whether it moved between funds or banks`, rows: [ref(t)] }));

  const paid = rows.expenses.filter((e) => e.status === "paid");
  const coveredFees = coveredFeesOfBooks(rows);
  const balancesWith = (transfers: readonly BooksTransfer[]) =>
    fundBalances({ funds: rows.funds, allocations: rows.allocations as never, expenses: paid as never, transfers: transfers as never, coveredFees, loans: rows.loans ?? [] });
  const read = balancesWith(rows.transfers);
  const want = new Map(balancesWith(done.filter((t) => t.kind !== "bank_move")).map((b) => [b.fundId, cents(b.balance)]));
  const operating = operatingFundOf(rows.funds);
  const entries = [
    ...incomeEntriesFromAllocations(rows.allocations as never),
    ...expenseEntriesFromExpenses(paid.map((e) => ({ amount: e.amount as number, fund: idOf(e.fund), expense_date: e.paid_date ?? e.expense_date ?? null }))),
    ...coveredFees,
    ...loanEntriesFromMoney(rows.loans ?? []),
  ];
  for (const b of read) {
    const mine = entriesForFund([...entries, ...transferEntriesForFund(rows.transfers as never, b.fundId, operating)], b.fundId, operating);
    const report = cents(summarize(entriesSinceFundOpenings(mine, rows.funds, operating), openingBalanceFromFunds(rows.funds, b.fundId)).closingBalance);
    const balance = cents(b.balance);
    const right = want.get(b.fundId)!;
    if (balance === right && report === right) continue;
    failures.push({
      message: `${b.name ?? "A fund"}: balance ${usd(balance)}, its own report ${usd(report)}, without moves between banks ${usd(right)}`,
      rows: done.filter((t) => t.kind === "bank_move" && (idOf(t.from_fund) === b.fundId || idOf(t.to_fund) === b.fundId)).map(ref),
    });
  }
  return { checked: done.length, failures };
}

/**
 * Rule 19 (4.10). For every month anything settled in (a payout arrived, a
 * deposit closed, a receipt was named): each settlement in `buildPack` returns
 * to $0.00, the income and reclass rows by fund equal the fund income of the
 * money they cover, and nothing is both posted and not settled except an
 * unidentified receipt (D-49).
 */
function packRule(rows: BooksRows): { checked: number; failures: BooksFailure[] } {
  const pack: PackRows = {
    transactions: rows.transactions,
    allocations: rows.allocations,
    charges: rows.charges as PackRows["charges"],
    funds: rows.funds as PackRows["funds"],
    payouts: (rows.payouts ?? []) as PackRows["payouts"],
    deposits: rows.deposits ?? [],
    members: rows.members,
    routedFrom: (rows.community as { fund_routing_from?: string | null } | null | undefined)?.fund_routing_from ?? null,
  };
  const months = settledMonths(pack);
  const failures: BooksFailure[] = [];
  for (const m of months) {
    for (const message of packProblems(pack, buildPack(pack, m))) failures.push({ message, rows: [] });
  }
  return { checked: months.length, failures };
}

/**
 * Rule 15, only where the community links owners to homes. A charge needs a
 * home when its household has ever owned one; a payment needs one when the
 * charges it paid are all on one home, and a home it names is the home of each
 * of those charges. Rows QuickBooks made are excused. Aging by home holds the
 * same money as aging by household, held credit off both.
 */
function homeRule(rows: BooksRows): { checked: number; failures: BooksFailure[] } {
  const links = rows.links ?? [];
  if (!links.length) return { checked: 0, failures: [] };
  const failures: BooksFailure[] = [];
  const mirrored = (r: { source?: string | null; qbo_id?: string | null }) => r.source === "quickbooks" || !!r.qbo_id;
  const unitOfCharge = new Map(rows.charges.map((c) => [c.id, idOf(c.unit)]));
  const live = rows.charges.filter((c) => !CLOSED_CHARGE.has(String(c.status ?? "")));

  for (const c of live) {
    const m = idOf(c.member);
    if (idOf(c.unit) || !m || mirrored(c) || !everOwned(links, m)) continue;
    failures.push({ message: `"${c.title || "Charge"}": no home, though its household owns or has owned one`, rows: [charge(c.id)] });
  }

  // What each payment paid when it was booked; credit applied later is another bill's.
  const paid = new Map<string, string[]>();
  for (const a of rows.allocations) {
    const t = idOf(a.transaction);
    const c = idOf(a.payment_request);
    if (t && c && a.kind === "payment") paid.set(t, [...(paid.get(t) ?? []), c]);
  }
  const payments = rows.transactions.filter((t) => t.status === "succeeded" && !mirrored(t));
  for (const t of payments) {
    const chargeIds = paid.get(t.id) ?? [];
    const units = chargeIds.map((id) => unitOfCharge.get(id) ?? null);
    const named = `Payment ${t.stripe_payment_intent_id || t.id.slice(0, 8)}`;
    const unit = idOf(t.unit);
    if (unit) {
      if (units.some((u) => u && u !== unit)) failures.push({ message: `${named}: its home is not the home of every charge it paid`, rows: [tx(t.id)] });
    } else if (chargeIds.length && units.every(Boolean) && oneUnit(units)) {
      failures.push({ message: `${named}: paid one home's charges and names no home`, rows: [tx(t.id)] });
    }
  }

  const asOf = "9999-12-31";
  const memberOf = new Map(rows.charges.map((c) => [c.id, idOf(c.member)]));
  const creditRows = rows.allocations.map((a) => ({ ...a, member: idOf(a.member) ?? memberOf.get(idOf(a.payment_request) ?? "") ?? null }));
  const sum = (m: Map<string, number>) => [...m.values()].reduce((s, c) => s + c, 0);
  const byHome =
    cents(agingByUnit(live as never, asOf).totals.outstanding) -
    sum(heldCreditByUnit(creditRows, new Map(rows.transactions.map((t) => [t.id, idOf(t.unit)])), links, new Date().toISOString().slice(0, 10)));
  const byHousehold =
    cents(delinquencyAging(live as never, asOf, () => ({ id: "all", name: "all" })).totals.outstanding) - sum(unappliedCredit(creditRows as never));
  if (byHome !== byHousehold) failures.push({ message: `Aging by home ${usd(byHome)}, by household ${usd(byHousehold)}`, rows: [] });

  return { checked: live.length + payments.length, failures };
}

/**
 * What approved partial waivers took off a charge's `amount` (applyCut), those
 * decided after `after` only when it is given: the amount a line or fee posted
 * earlier was worked from is the amount today plus these (4.6).
 */
function waivedCents(rows: BooksRows, chargeId: string, after?: string | null): number {
  let out = 0;
  for (const w of rows.waivers ?? []) {
    if (idOf(w.charge) !== chargeId || w.amount == null || w.amount === "") continue;
    if (after && w.decided_at && String(w.decided_at) <= String(after)) continue;
    out += cents(w.amount);
  }
  // A payment plan closes a part-paid charge with the waiver's cut (spec-payment-plans §3.5): add it back the same way.
  for (const m of movedOf(rows, chargeId)) {
    if (!m.cut) continue;
    if (after && m.at && m.at <= String(after)) continue;
    out += m.cents;
  }
  return out;
}

const ymd = (v: unknown): string => String(v ?? "").slice(0, 10);

/** Plans that billed (not asked, rejected or withdrawn). */
const BILLED_PLAN = new Set(["active", "paid_off", "ended"]);

interface MovedEntry {
  plan: string;
  cents: number;
  /** The plan lowered the charge's amount (it was part paid); a charge nothing was paid on is canceled at its amount. */
  cut: boolean;
  at: string | null;
}

const jsonOf = (raw: unknown): unknown => {
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};
const listOf = (raw: unknown): Array<Record<string, unknown>> => {
  const v = jsonOf(raw);
  return Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : [];
};

/** What billed plans moved off one covered charge (few plans a community: read each time, so rows changed since are read as they are). */
function movedOf(rows: BooksRows, chargeId: string): MovedEntry[] {
  const out: MovedEntry[] = [];
  for (const p of rows.plans ?? []) {
    if (!BILLED_PLAN.has(String(p.status ?? ""))) continue;
    for (const m of listOf(p.moved)) {
      if (c0(m.charge) !== chargeId) continue;
      const canceled = rows.charges.find((c) => c.id === chargeId)?.status === "canceled";
      out.push({ plan: p.id, cents: Math.round(Number(m.cents ?? 0)), cut: !canceled, at: p.approved_at ?? null });
    }
  }
  return out;
}

/** A billed plan closed the charge (canceled at its amount, or cut to what was paid). */
const movedToPlan = (rows: BooksRows, chargeId: string): boolean => movedOf(rows, chargeId).length > 0;

/** A full waiver canceled the charge: its amount stands as it was. */
const fullyWaived = (rows: BooksRows, chargeId: string): boolean =>
  (rows.waivers ?? []).some((w) => idOf(w.charge) === chargeId && (w.amount == null || w.amount === ""));

/**
 * Rule 18 (4.9a). Interest lines: only on dues and assessments (and a
 * brought-forward assessments part), a parent's ranges never overlap, and each
 * line equals `interestFor` over its range recomputed from the allocations
 * recorded before it was posted, with the community's rate history. Late
 * fees: never on interest, a late fee or collection costs; each against the
 * settings of its own day (`late_fee_history`, 4.12): none above what they
 * allow (under `greater_of` every fee, else the worker's), a worker's flat or
 * greater-of fee not below the flat amount (less only what the cap had used),
 * and a parent's fees within the cap.
 */
function interestRule(rows: BooksRows): { checked: number; failures: BooksFailure[] } {
  const failures: BooksFailure[] = [];
  const byId = new Map(rows.charges.map((c) => [c.id, c]));
  const live = rows.charges.filter((c) => !CLOSED_CHARGE.has(String(c.status ?? "")));
  const history = rateHistoryOf(rows.community?.interest_rate_history);
  const title = (c: BooksCharge | undefined) => `"${c?.title || "Charge"}"`;
  const NO_FEES = new Set(["interest", "late_fee", "collection_cost"]);
  let checked = 0;

  const ranges = new Map<string, BooksCharge[]>();
  // A plan's own interest and late-fee lines (moved into it) name the plan, not a parent: rule 26 checks them.
  for (const line of live.filter((c) => c.request_type === "interest" && c.source !== "plan")) {
    checked++;
    const parentId = c0(line.source_id);
    const parent = parentId ? byId.get(parentId) : undefined;
    if (!parent || !earnsInterest({ request_type: parent.request_type as never, status: "active", source: parent.source as never, due_date: parent.due_date ?? null, metadata: parent.metadata })) {
      failures.push({ message: `${title(line)}: interest on ${parent ? title(parent) : "no charge"}, which does not earn interest`, rows: [charge(line.id), ...(parent ? [charge(parent.id)] : [])] });
      continue;
    }
    if (!line.period_start || !line.period_end) {
      failures.push({ message: `${title(line)}: no range`, rows: [charge(line.id)] });
      continue;
    }
    ranges.set(parent.id, [...(ranges.get(parent.id) ?? []), line]);
    const posted = line.date_created ?? null;
    const paid = rows.allocations
      .filter((a) => idOf(a.payment_request) === parent.id && a.date && (!posted || !a.date_created || a.date_created <= posted))
      .map((a) => ({ date: String(a.date).slice(0, 10), cents: cents(a.amount) }));
    const want = interestFor(
      { chargeId: parent.id, dueDate: String(parent.due_date).slice(0, 10), amountCents: cents(parent.amount) + waivedCents(rows, parent.id, posted), paid },
      addDays(String(line.period_start).slice(0, 10), -1),
      String(line.period_end).slice(0, 10),
      history,
    );
    // A line waived in part was posted at its amount plus what was waived.
    const was = cents(line.amount) + waivedCents(rows, line.id);
    if (want !== was) {
      failures.push({ message: `${title(line)}: ${usd(was)}, but the rows make ${usd(want)}`, rows: [charge(line.id), charge(parent.id)] });
    }
  }
  for (const [parentId, lines] of ranges) {
    const sorted = [...lines].sort((a, b) => String(a.period_start).localeCompare(String(b.period_start)));
    for (let i = 1; i < sorted.length; i++) {
      if (String(sorted[i]!.period_start) <= String(sorted[i - 1]!.period_end)) {
        failures.push({ message: `${title(byId.get(parentId))}: interest ranges overlap (${sorted[i - 1]!.period_start}…${sorted[i - 1]!.period_end} and ${sorted[i]!.period_start}…${sorted[i]!.period_end})`, rows: [charge(sorted[i - 1]!.id), charge(sorted[i]!.id)] });
      }
    }
  }

  // Late fees, each against the settings of its own day (4.12, late_fee_history).
  const now = lateFeeSettingsOf((rows.community ?? {}) as never);
  const feeHistory = lateFeeHistoryOf(rows.community?.late_fee_history);
  const feeDay = (fee: BooksCharge) => String(fee.due_date ?? fee.date_created ?? "").slice(0, 10);
  const fees = live.filter((c) => c.request_type === "late_fee" && c.source_id && c.source !== "plan");
  // A fee on a plan installment is worked on the whole installment (§4.2): its lines of the same plan and payment number.
  const installmentCents = (parent: BooksCharge, at: string | null | undefined): number =>
    parent.source !== "plan"
      ? cents(parent.amount) + waivedCents(rows, parent.id, at)
      : rows.charges
          .filter((c) => c.source === "plan" && c.source_id === parent.source_id && sameInstallment(c, parent) && c.status !== "draft")
          .reduce((s, c) => s + cents(c.amount) + waivedCents(rows, c.id, at), 0);
  const feeTotals = new Map<string, number>();
  // Fees per parent, oldest first: what the cap had left for each.
  const before = new Map<string, number>();
  for (const fee of [...fees].sort((a, b) => feeDay(a).localeCompare(feeDay(b)) || String(a.date_created ?? "").localeCompare(String(b.date_created ?? "")))) {
    checked++;
    const parent = byId.get(String(fee.source_id));
    if (!parent) continue;
    // What was posted: a fee waived in part was posted at its amount plus what was waived.
    const posted = cents(fee.amount) + waivedCents(rows, fee.id);
    const earlier = before.get(parent.id) ?? 0;
    before.set(parent.id, earlier + posted);
    feeTotals.set(parent.id, (feeTotals.get(parent.id) ?? 0) + cents(fee.amount));
    if (NO_FEES.has(String(parent.request_type))) {
      failures.push({ message: `${title(fee)}: a late fee on ${title(parent)}, which never earns one`, rows: [charge(fee.id), charge(parent.id)] });
      continue;
    }
    const day = feeDay(fee);
    const s = lateFeeSettingsOn(day, feeHistory, now);
    const installment = installmentCents(parent, fee.date_created);
    const flat = cents(s.amount);
    const capLeft = s.cap != null ? Math.max(0, cents(s.cap) - earlier) : null;
    // Too high: over the setting of its day (every fee under greater_of, as before; the worker's fees under any kind).
    const worker = fee.source === "late_fee";
    const most =
      s.kind === "greater_of"
        ? Math.max(flat, Math.round((installment * (s.percent ?? 0)) / 100))
        : s.kind === "percent"
          ? Math.round((installment * s.amount) / 100)
          : flat;
    if ((s.kind === "greater_of" || worker) && cents(fee.amount) > most) {
      const allows = s.kind === "greater_of" ? "the greater of the fee and its percent" : `the setting of ${day} allows`;
      failures.push({ message: `${title(fee)}: ${usd(cents(fee.amount))} is more than ${allows}, ${usd(most)}`, rows: [charge(fee.id), charge(parent.id)] });
      continue;
    }
    // Too low: a fee the worker posted is the setting of its day, less only what the cap had used.
    // Percent fees follow what was still owed that day, which the rows don't keep: no floor.
    if (!worker || s.kind === "percent") continue;
    const least = capLeft == null ? flat : Math.min(flat, capLeft);
    if (posted < least) {
      failures.push({ message: `${title(fee)}: ${usd(posted)} is less than the setting of ${day}, ${usd(least)}`, rows: [charge(fee.id), charge(parent.id)] });
    }
  }
  // The cap, by the setting of each parent's latest fee.
  for (const [parentId, total] of feeTotals) {
    const last = fees.filter((f) => String(f.source_id) === parentId).map(feeDay).sort().pop() ?? "";
    const s = lateFeeSettingsOn(last, feeHistory, now);
    const cap = s.cap != null ? cents(s.cap) : null;
    if ((s.kind === "greater_of" || fees.some((f) => String(f.source_id) === parentId && f.source === "late_fee")) && cap != null && cap > 0 && total > cap) {
      failures.push({ message: `${title(byId.get(parentId))}: late fees ${usd(total)} are over the cap ${usd(cap)}`, rows: [charge(parentId)] });
    }
  }
  return { checked, failures };
}

const c0 = (v: unknown): string | null => (v == null || v === "" ? null : String(v));

const planRef = (id: string): BooksRowRef => ({ collection: "payment_plans", id });
const OPEN_CHARGE = new Set(["active", "partially_paid", "overdue"]);

/**
 * Rule 26 (docs/spec-payment-plans.md §10). For each plan that billed:
 * (1) Σ installments = Σ moved = Σ its charges' amount plus what was waived,
 * and each installment's lines add up to it; (2) each covered charge reads the
 * plan, is closed, and its amount is what it was less the plan's cut (a charge
 * nothing was paid on is canceled at its amount); (3) every `source: 'plan'`
 * charge names a plan of the same household and home that billed, in its key;
 * (4) no late fee on a plan charge before its due date plus grace, at most one
 * per installment a period, and no late fee or interest on a covered charge
 * posted after the ask; (5) a paid-off plan owes nothing, an active one owes.
 */
function planRule(rows: BooksRows): { checked: number; failures: BooksFailure[] } {
  const failures: BooksFailure[] = [];
  if (!rows.plans) return { checked: 0, failures };
  const plans = new Map(rows.plans.map((p) => [p.id, p]));
  const byId = new Map(rows.charges.map((c) => [c.id, c]));
  const planCharges = rows.charges.filter((c) => c.source === "plan");
  const label = (p: BooksPlan) => `Payment plan ${p.id.slice(0, 8)}`;
  const title = (c: BooksCharge | undefined) => `"${c?.title || "Charge"}"`;
  let checked = 0;

  // (3) Every plan charge belongs to a plan that billed, of its household and home.
  for (const c of planCharges) {
    checked++;
    const p = plans.get(String(c.source_id ?? ""));
    const key = parsePlanChargeKey(c.dedupe_key);
    if (!p) {
      failures.push({ message: `${title(c)}: a payment-plan charge of no plan in this community`, rows: [charge(c.id)] });
      continue;
    }
    if (!BILLED_PLAN.has(String(p.status ?? ""))) {
      failures.push({ message: `${title(c)}: billed for ${label(p)}, which is ${p.status ?? "not approved"}`, rows: [charge(c.id), planRef(p.id)] });
    }
    if (idOf(c.member) !== idOf(p.member) || idOf(c.unit) !== idOf(p.unit)) {
      failures.push({ message: `${title(c)}: not the household and home of ${label(p)}`, rows: [charge(c.id), planRef(p.id)] });
    }
    if (!key || key.plan !== p.id) {
      failures.push({ message: `${title(c)}: its key ${c.dedupe_key ? `"${c.dedupe_key}"` : "is empty"}, not plan:${p.id}:<n>:<k>`, rows: [charge(c.id), planRef(p.id)] });
    }
  }

  const feeNow = lateFeeSettingsOf((rows.community ?? {}) as never);
  const feeHistory = lateFeeHistoryOf(rows.community?.late_fee_history);
  const live = rows.charges.filter((c) => !CLOSED_CHARGE.has(String(c.status ?? "")));

  for (const p of rows.plans) {
    if (!BILLED_PLAN.has(String(p.status ?? ""))) continue;
    checked++;
    const installments = listOf(p.installments).map((i) => ({ n: Number(i.n), cents: Math.round(Number(i.cents ?? 0)) }));
    const moved = listOf(p.moved);
    const mine = planCharges.filter((c) => c.source_id === p.id && c.status !== "draft");
    const billedOf = (c: BooksCharge) => cents(c.amount) + waivedCents(rows, c.id);

    // (1) The money adds up.
    const scheduled = installments.reduce((s, i) => s + i.cents, 0);
    const movedCents = moved.reduce((s, m) => s + Math.round(Number(m.cents ?? 0)), 0);
    const billed = mine.reduce((s, c) => s + billedOf(c), 0);
    if (scheduled !== movedCents || movedCents !== billed) {
      failures.push({ message: `${label(p)}: installments ${usd(scheduled)}, moved ${usd(movedCents)}, billed ${usd(billed)}`, rows: [planRef(p.id), ...mine.map((c) => charge(c.id))] });
    }
    for (const i of installments) {
      const lines = mine.filter((c) => parsePlanChargeKey(c.dedupe_key)?.n === i.n);
      const sum = lines.reduce((s, c) => s + billedOf(c), 0);
      if (sum !== i.cents) failures.push({ message: `${label(p)}: payment ${i.n} is ${usd(i.cents)}, its lines make ${usd(sum)}`, rows: [planRef(p.id), ...lines.map((c) => charge(c.id))] });
    }

    // (2) Each covered charge is closed, reads the plan, and lost exactly the plan's cut.
    for (const m of moved) {
      const id = c0(m.charge);
      const c = id ? byId.get(id) : undefined;
      if (!c) {
        failures.push({ message: `${label(p)}: moved a charge that does not exist`, rows: [planRef(p.id)] });
        continue;
      }
      const md = metadataOf(c.metadata);
      const before = cents(m.amount_before);
      const cut = Math.round(Number(m.cents ?? 0));
      if (md.plan !== p.id) failures.push({ message: `${title(c)}: moved into ${label(p)} but does not say so`, rows: [charge(c.id), planRef(p.id)] });
      if (OPEN_CHARGE.has(String(c.status ?? ""))) failures.push({ message: `${title(c)}: moved into ${label(p)} but still open`, rows: [charge(c.id), planRef(p.id)] });
      const want = c.status === "canceled" ? before : before - cut;
      if (cents(c.amount) !== want) {
        failures.push({ message: `${title(c)}: ${usd(cents(c.amount))}, but ${usd(before)} less the ${usd(c.status === "canceled" ? 0 : cut)} moved makes ${usd(want)}`, rows: [charge(c.id), planRef(p.id)] });
      }
      if (c.status === "canceled" && cut !== before - cents(c.amount_paid)) {
        failures.push({ message: `${title(c)}: canceled into ${label(p)}, which moved ${usd(cut)} of ${usd(before - cents(c.amount_paid))} owed`, rows: [charge(c.id), planRef(p.id)] });
      }
    }

    // (4) Late fees on the installments, and nothing new on the covered charges after the ask.
    const lineIds = new Set(mine.map((c) => c.id));
    const perInstallment = new Map<string, BooksCharge[]>();
    for (const fee of live.filter((f) => f.request_type === "late_fee" && f.source !== "plan" && lineIds.has(String(f.source_id ?? "")))) {
      const parent = byId.get(String(fee.source_id))!;
      const feeDay = ymd(fee.due_date ?? fee.date_created);
      const s = lateFeeSettingsOn(feeDay, feeHistory, feeNow);
      const lateFrom = addDays(ymd(parent.due_date), Math.max(0, Math.floor(Number(s.graceDays ?? 0))));
      if (!(lateFrom < feeDay)) failures.push({ message: `${title(fee)}: posted ${feeDay}, before payment ${parsePlanChargeKey(parent.dedupe_key)?.n ?? "?"} of ${label(p)} was late (after ${lateFrom})`, rows: [charge(fee.id), charge(parent.id), planRef(p.id)] });
      // One installment is one payment number (an ending may move two onto one day: still two).
      const n = parsePlanChargeKey(parent.dedupe_key)?.n;
      const k = `${n != null ? `payment ${n}` : `the payment due ${ymd(parent.due_date)}`}|${s.repeat === "monthly" ? feeDay.slice(0, 7) : "once"}`;
      perInstallment.set(k, [...(perInstallment.get(k) ?? []), fee]);
    }
    for (const [k, list] of perInstallment) {
      if (list.length > 1) failures.push({ message: `${label(p)}: ${list.length} late fees on ${k.split("|")[0]} for one period`, rows: [planRef(p.id), ...list.map((f) => charge(f.id))] });
    }
    const asked = p.date_created ? String(p.date_created) : null;
    const covered = new Set(moved.map((m) => c0(m.charge)).filter(Boolean) as string[]);
    if (asked) {
      for (const f of live.filter((x) => (x.request_type === "late_fee" || x.request_type === "interest") && x.source !== "plan" && covered.has(String(x.source_id ?? "")))) {
        const at = String(f.date_created ?? f.due_date ?? "");
        const late = f.date_created ? at > asked : ymd(at) > ymd(asked);
        if (late) failures.push({ message: `${title(f)}: posted on ${title(byId.get(String(f.source_id)))} after it was asked into ${label(p)}`, rows: [charge(f.id), planRef(p.id)] });
      }
    }

    // (5) Paid off owes nothing; active owes something.
    const open = mine.filter((c) => OPEN_CHARGE.has(String(c.status ?? "")) && cents(c.amount_remaining) > 0);
    if (p.status === "paid_off" && open.length) failures.push({ message: `${label(p)}: paid off, but ${open.length} of its charges are still owed`, rows: [planRef(p.id), ...open.map((c) => charge(c.id))] });
    if (p.status === "active" && !open.length) failures.push({ message: `${label(p)}: active, but nothing on it is owed`, rows: [planRef(p.id)] });
  }
  return { checked, failures };
}

/**
 * Rule 20, only when `books_start_date` is set and the opening is `open`;
 * otherwise "not used" (0 checked) and it passes.
 */
function openingRule(rows: BooksRows): { checked: number; failures: BooksFailure[] } {
  const o = rows.opening;
  const start = o?.startDate ? String(o.startDate).slice(0, 10) : null;
  const opening = o?.record ? openingOf(o.record, start) : null;
  if (!o || !start || !opening || opening.state !== "open") return { checked: 0, failures: [] };
  const failures: BooksFailure[] = [];
  const adjustments = o.adjustments.map((r) => adjustmentOf(r));
  const posted = adjustments.filter((a) => a.status === "posted");
  const fund = (id: string): BooksRowRef => ({ collection: "finance_funds", id });
  const adjRef = (id: string): BooksRowRef => ({ collection: "opening_adjustments", id });
  const openingRef: BooksRowRef = { collection: "books_openings", id: opening.id ?? "opening" };
  const day = (d: unknown) => (d ? String(d).slice(0, 10) : null);

  // A fund closed before the books opened keeps its old opening and is not in them.
  const inBooks = rows.funds.filter((f) => (f.status ?? "active") === "active" || (day(f.opening_balance_date) ?? "") >= start);
  // (a) every fund active when the books opened opens on the start date; a fund made after that opens at 0 on or after its creation day.
  // (b) each fund's opening = entered + Σ its posted fund adjustments.
  const openedDay = day(opening.openedAt) ?? start;
  for (const f of inBooks) {
    const created = day(f.date_created);
    const later = !!created && created > openedDay && created > start && !opening.fundLines.some((l) => l.fundId === f.id);
    const want = fundOpeningNow(f.id, opening, adjustments);
    const has = cents(f.opening_balance);
    const name = f.name || "A fund";
    if (later) {
      const fundAdjusted = posted.some((a) => a.kind === "fund" && a.fundId === f.id);
      if ((!fundAdjusted && has !== 0) || (day(f.opening_balance_date) ?? "") < created!) {
        failures.push({ message: `${name} was made after the start date and should open at ${usdLong(want)} on or after ${created}`, rows: [fund(f.id)] });
      }
      continue;
    }
    if ((f.status ?? "active") === "active" && day(f.opening_balance_date) !== start) {
      failures.push({ message: `${name} opens on ${day(f.opening_balance_date) ?? "no date"}, not the start date ${start}`, rows: [fund(f.id)] });
    }
    if (has !== want) {
      const entered = opening.fundLines.filter((l) => l.fundId === f.id).reduce((s, l) => s + l.cents, 0);
      const moved = want - entered;
      failures.push({
        message: `${name} opens at ${usdLong(has)}, but its entered ${usdLong(entered)} and posted adjustments of ${usdLong(moved)} make ${usdLong(want)}`,
        rows: [fund(f.id), openingRef],
      });
    }
  }

  // (c) and (d): Σ fund openings + the line = the statements, to the cent.
  const line = underReview(opening, adjustments);
  const fundsTotal = inBooks.reduce((s, f) => s + cents(f.opening_balance), 0);
  const statements = statementTotalNow(opening, adjustments);
  if (fundsTotal + line !== statements) {
    failures.push({
      message: `Fund openings ${usdLong(fundsTotal)} + under review ${usdLong(line)} = ${usdLong(fundsTotal + line)}, but the bank statements say ${usdLong(statements)}`,
      rows: [openingRef, ...inBooks.map((f) => fund(f.id))],
    });
  }

  // (e) every posted adjustment has an approved `opening` approval of the same amount, and a document.
  // A paid-ahead list (PB.A) is one approval for many lines: each line traces to its item, and the items add up to the approval.
  const approvalOf = new Map<string, { state?: string | null; cents: number }>();
  for (const ap of o.approvals) {
    const batch = openingBatchOf(ap.lines);
    if (!batch) {
      approvalOf.set(idOf(ap.opening_adjustment) ?? "", { state: ap.state, cents: cents(ap.amount) });
      continue;
    }
    const sum = batchAmount(batch);
    for (const i of batch.items) approvalOf.set(i.adjustmentId, { state: sum === cents(ap.amount) ? ap.state : "mismatched", cents: batchItemAmount(batch, i) });
  }
  for (const a of posted) {
    const ap = approvalOf.get(a.id);
    const amount = a.amountCents + (a.kind === "owner" ? a.feesCents : 0);
    if (!ap || ap.state !== "approved" || ap.cents !== amount) {
      failures.push({ message: `An opening adjustment of ${usdLong(amount)} was posted without an approved board approval of that amount`, rows: [adjRef(a.id)] });
    }
    if (!a.documentId) failures.push({ message: `An opening adjustment of ${usdLong(amount)} was posted with no document`, rows: [adjRef(a.id)] });
  }

  // (f) no open charge is due before the start except a balance brought forward, which traces to a posted owner adjustment.
  const owners = new Map(posted.filter((a) => a.kind === "owner").map((a) => [a.id, a]));
  for (const c of rows.charges) {
    const open = !["paid", "canceled", "draft"].includes(String(c.status ?? ""));
    const due = day(c.due_date);
    if (c.request_type === "balance_forward") {
      const adj = owners.get(String(c.source_id ?? ""));
      if (!adj) {
        failures.push({ message: `${c.title || "A balance brought forward"} traces to no posted opening adjustment`, rows: [charge(c.id)] });
      } else if (due && adj.postedAt) {
        // The poster dates the charge on the community's own day (opening-post.ts): read the posting time the same way, not as UTC.
        const postedDay = localIsoDate(orgTimeZone(rows.community ?? null), new Date(String(adj.postedAt)));
        if (due < postedDay) {
          failures.push({ message: `${c.title || "A balance brought forward"} is due ${due}, before it was posted on ${postedDay}`, rows: [charge(c.id), adjRef(adj.id)] });
        }
      }
      continue;
    }
    if (open && due && due < start) failures.push({ message: `${c.title || "A charge"} is open and due ${due}, before the start date ${start}`, rows: [charge(c.id)] });
  }
  for (const adj of owners.values()) {
    // Posted as the adjustment says; a waiver since lowered or canceled a charge, not what was posted (4.6).
    const mine = rows.charges.filter((c) => c.request_type === "balance_forward" && String(c.source_id ?? "") === adj.id && (c.status !== "canceled" || fullyWaived(rows, c.id) || movedToPlan(rows, c.id)));
    const owed = mine.reduce((s, c) => s + cents(c.amount) + waivedCents(rows, c.id), 0);
    const want = Math.max(0, adj.amountCents) + adj.feesCents;
    if (owed !== want) failures.push({ message: `A balance brought forward of ${usdLong(want)} has charges of ${usdLong(owed)}`, rows: [adjRef(adj.id), ...mine.map((c) => charge(c.id))] });
    if (adj.amountCents < 0) {
      const memo = rows.transactions.find((t) => t.stripe_payment_intent_id === `opening_${adj.id}`);
      if (!memo || cents(memo.amount) !== -adj.amountCents || (memo.method != null && memo.method !== "credit_memo")) {
        failures.push({ message: `A credit brought forward of ${usdLong(-adj.amountCents)} has no matching credit memo`, rows: [adjRef(adj.id), ...(memo ? [tx(memo.id)] : [])] });
      }
    }
  }
  for (const t of rows.transactions) {
    const m = /^opening_(.+)$/.exec(String(t.stripe_payment_intent_id ?? ""));
    if (m && !owners.has(m[1]!)) failures.push({ message: `${txLabel0(t)} traces to no posted opening adjustment`, rows: [tx(t.id)] });
  }

  return { checked: inBooks.length + posted.length, failures };
}

const txLabel0 = (t: BooksTransaction) => `Credit memo ${t.stripe_payment_intent_id || t.id.slice(0, 8)}`;

/**
 * `BooksRows` from the reads `booksReadSpecs` names (the route's batch and
 * the script's reads): allocations under a credit memo carry its method, so
 * rules 4 and 20 leave them out of income as every reader does.
 */
export function booksRowsFrom(read: Record<string, any[] | undefined>): BooksRows {
  const transactions = (read.transactions ?? []) as BooksTransaction[];
  const memos = new Set(transactions.filter((t) => t.method === "credit_memo").map((t) => t.id));
  const org = read.org?.[0] as { books_start_date?: string | null } | undefined;
  return {
    community: (read.org?.[0] ?? null) as BooksRows["community"],
    charges: (read.charges ?? []) as BooksCharge[],
    transactions,
    allocations: ((read.allocations ?? []) as BooksAllocation[]).map((a) => {
      const t = idOf(a.transaction);
      return t && memos.has(t) ? { ...a, transaction: { id: t, method: "credit_memo" } as never } : a;
    }),
    funds: (read.funds ?? []) as FundRow[],
    links: (read.links ?? []) as UnitLink[],
    expenses: (read.expenses ?? []) as BooksExpense[],
    transfers: (read.transfers ?? []) as BooksTransfer[],
    loans: loanMoneyRows(read.loanEntries, org?.books_start_date),
    waivers: (read.waivers ?? []) as WaiverApproval[],
    members: (read.people ?? []) as BooksRows["members"],
    opening: {
      startDate: org?.books_start_date ?? null,
      record: (read.opening?.[0] ?? null) as Record<string, unknown> | null,
      adjustments: (read.openingAdjustments ?? []) as Array<Record<string, unknown>>,
      approvals: (read.openingApprovals ?? []) as BooksOpeningRows["approvals"],
    },
    moneyApprovals: (read.moneyApprovals ?? []) as BooksMoneyApproval[],
    payouts: (read.payouts ?? []) as StoredPayout[],
    bankAccounts: (read.bankAccounts ?? []) as BooksRows["bankAccounts"],
    deposits: (read.deposits ?? []) as BooksRows["deposits"],
    ...(read.routeRuns ? { routing: { accounts: (read.payoutAccounts ?? []) as never, runs: read.routeRuns as RouteRunRow[] } } : {}),
    ...(read.payLinks ? { payLinks: read.payLinks as BooksRows["payLinks"] } : {}),
    ...(read.plans ? { plans: read.plans as BooksPlan[] } : {}),
    ...(read.openingLinks
      ? {
          openingBalances: {
            links: read.openingLinks as OpeningBalancesRows["links"],
            imports: (read.setupImports ?? null) as OpeningBalancesRows["imports"],
            invitations: (read.invitations ?? null) as OpeningBalancesRows["invitations"],
          },
        }
      : {}),
    ...(read.pastYears
      ? {
          pastBooks: {
            years: read.pastYears as PastBooksRows["years"],
            rows: (read.pastRows ?? []) as PastBooksRows["rows"],
            lines: (read.pastLines ?? []) as PastBooksRows["lines"],
            imports: (read.pastImports ?? []) as PastBooksRows["imports"],
          },
        }
      : {}),
  };
}

// ── Reads ──────────────────────────────────────────────────────────────────

export interface BooksReadSpec {
  collection: string;
  fields: string[];
  filter: Record<string, unknown>;
  limit: number;
}

/**
 * The reads `checkBooks` needs for one community, as REST/readItemsBatch
 * specs.
 */
export function booksReadSpecs(
  orgId: string,
): Record<"org" | "charges" | "transactions" | "allocations" | "funds" | "links" | "expenses" | "transfers" | "loanEntries" | "waivers" | "people" | "opening" | "openingAdjustments" | "openingApprovals" | "moneyApprovals" | "payouts" | "bankAccounts" | "deposits" | "payLinks" | "pastYears" | "pastRows" | "pastLines" | "pastImports" | "openingLinks" | "setupImports" | "invitations" | "payoutAccounts" | "routeRuns" | "plans", BooksReadSpec> {
  const org = { organization: { _eq: orgId } };
  return {
    org: {
      collection: "hoa_organizations",
      fields: ["id", "name", "slug", "payments_test_mode", "stripe_connect_account_id", "fund_routing", "fund_routing_from", "stripe_books_from", "books_start_date", "timezone", "payment_grace_period_days", "late_fee_kind", "late_fee_amount", "late_fee_percent", "late_fee_cap", "late_fee_enabled", "late_fee_repeat", "late_fee_history", "interest_rate_history"],
      filter: { id: { _eq: orgId } },
      limit: 1,
    },
    charges: {
      collection: "payment_requests",
      fields: ["id", "title", "status", "member", "unit", "fund", "amount", "amount_paid", "amount_remaining", "due_date", "date_created", "paid_at", "request_type", "source_id", "source", "qbo_id", "period_start", "period_end", "metadata", "dedupe_key"],
      filter: org,
      limit: -1,
    },
    transactions: {
      collection: "payment_transactions",
      fields: [
        "id", "status", "method", "member", "amount", "net_amount", "stripe_payment_intent_id",
        "convenience_fee", "absorbed_fee", "platform_fee", "stripe_fee", "fee_refunded", "livemode", "metadata", "date_created", "payment_request", "pending_since", "unit", "qbo_id",
        "unidentified", "assigned_at", "payout", "stripe_charge_id",
        "deposit", "received_on", "reference", "disputed", "stripe_payment_method", "dedupe_key", "available_on", "balance_transaction",
      ],
      filter: org,
      limit: -1,
    },
    allocations: {
      collection: "payment_allocations",
      fields: ["id", "kind", "amount", "date", "transaction", "payment_request", "fund", "member", "refund_ref", "date_created"],
      filter: org,
      limit: -1,
    },
    funds: {
      collection: "finance_funds",
      fields: ["id", "name", "kind", "status", "opening_balance", "opening_balance_date", "date_created", "payout_account"],
      filter: org,
      limit: -1,
    },
    links: { collection: "hoa_member_units", fields: ["member_id", "unit_id", "member_type"], filter: { unit_id: org }, limit: -1 },
    expenses: { collection: "payment_expenses", fields: ["id", "fund", "status", "amount", "paid_date", "expense_date"], filter: { ...org, status: { _eq: "paid" } }, limit: -1 },
    transfers: { collection: "fund_transfers", fields: ["id", "from_fund", "to_fund", "amount", "status", "date", "kind"], filter: { ...org, status: { _eq: "done" } }, limit: -1 },
    loanEntries: loanMoneySpec(orgId),
    waivers: { collection: "money_approvals", fields: ["charge", "kind", "state", "amount", "decided_at"], filter: { ...org, kind: { _eq: "waive" }, state: { _eq: "approved" } }, limit: -1 },
    people: { collection: "hoa_members", fields: ["id", "first_name", "last_name", "email"], filter: org, limit: -1 },
    // Rule 20 (4.11).
    opening: { collection: "books_openings", fields: ["id", "state", "statement_lines", "statement_total", "fund_lines", "under_review_opening", "opened_at"], filter: org, limit: 1 },
    openingAdjustments: {
      collection: "opening_adjustments",
      fields: ["id", "kind", "fund", "amount", "fees_amount", "member", "unit", "client_key", "status", "document", "approval", "posted_at", "past_year", "worksheet_snapshot"],
      filter: org,
      limit: -1,
    },
    openingApprovals: { collection: "money_approvals", fields: ["id", "state", "amount", "opening_adjustment", "lines"], filter: { ...org, kind: { _eq: "opening" } }, limit: -1 },
    // Rules 11 and 12 (4.4a).
    moneyApprovals: {
      collection: "money_approvals",
      fields: ["id", "kind", "state", "amount", "member", "transaction", "lines", "executed_at", "execution"],
      filter: { ...org, kind: { _in: ["credit", "refund"] } },
      limit: -1,
    },
    // Rules 14 and 17 (4.5a, 4.8).
    payouts: {
      collection: "stripe_payouts",
      fields: ["id", "stripe_payout_id", "amount", "status", "arrival_date", "automatic", "items_read_at", "gross", "fees", "refunds", "other", "items", "bank_account", "destination_last4", "payout_account", "route_key", "route_lines", "date_created"],
      filter: org,
      limit: -1,
    },
    bankAccounts: { collection: "bank_accounts", fields: ["id", "name", "mask"], filter: org, limit: -1 },
    // Rule 19 (4.10).
    deposits: { collection: "payment_deposits", fields: ["id", "status", "deposit_date", "bank_account"], filter: org, limit: -1 },
    // Rule 21 (3.2). Left out by the callers while the collection is missing.
    payLinks: { collection: "pay_links", fields: ["id", "member"], filter: org, limit: -1 },
    // Rule 23 (PB.7): Past Years.
    pastYears: { collection: "past_years", fields: ["id", "year"], filter: org, limit: -1 },
    pastRows: {
      collection: "bank_transactions",
      fields: ["id", "date", "amount", "source", "match_kind", "deposit", "transfer", "expense", "payout", "removed_at"],
      filter: { ...org, _or: [{ source: { _eq: "upload" } }, { deposit: { _nnull: true } }] },
      limit: -1,
    },
    pastLines: { collection: "bank_row_lines", fields: ["id", "amount", "row.id", "row.amount"], filter: org, limit: -1 },
    pastImports: { collection: "bank_statement_imports", fields: ["id", "state", "adds_up", "gap", "period_start", "period_end"], filter: org, limit: -1 },
    // Rule 24 (5.2): owners on the start date, Phase 5's imports, and invitations.
    openingLinks: { collection: "hoa_member_units", fields: ["member_id", "unit_id", "member_type", "start_date", "end_date", "status"], filter: { unit_id: org }, limit: -1 },
    setupImports: { collection: "setup_imports", fields: ["id", "status", "balances", "made", "date_created"], filter: org, limit: -1 },
    invitations: { collection: "hoa_invitations", fields: ["id", "email", "date_created"], filter: org, limit: -1 },
    // Rule 25 (6.2b): payout accounts and the routed-payout runs.
    payoutAccounts: { collection: "payout_accounts", fields: ["id", "is_default", "status", "last4", "bank_name"], filter: org, limit: -1 },
    routeRuns: { collection: "route_runs", fields: ["id", "run_date", "run_key", "available_cents", "plan", "status", "date_created"], filter: org, limit: -1 },
    // Rule 26 (7.1a): payment plans.
    plans: { collection: "payment_plans", fields: ["id", "status", "member", "unit", "total_cents", "installments", "covered", "moved", "approved_at", "date_created"], filter: org, limit: -1 },
  };
}
