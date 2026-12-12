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
import { splitRefundForFee } from "../billing/fee-booking";
import { buildStatement, type AllocRow as StatementAlloc, type StatementCharge } from "../receivables/statement";
import { delinquencyAging, entriesSinceFundOpenings, expenseEntriesFromExpenses, incomeEntriesFromAllocations, openingBalanceFromFunds, summarize } from "../reporting/ledger";
import { fundBalances, operatingFundOf, unappliedCredit, type FundRow } from "../funds/balances";
import { accountStatement, type PendingTx, type WaiverApproval } from "./my-account";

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
}

export interface BooksTransaction {
  id: string;
  status?: string | null;
  member?: Ref;
  amount?: unknown;
  net_amount?: unknown;
  convenience_fee?: unknown;
  absorbed_fee?: unknown;
  platform_fee?: unknown;
  stripe_fee?: unknown;
  livemode?: boolean | null;
  stripe_payment_intent_id?: string | null;
  /** Carries `fee_on_debit` (rule 9). */
  metadata?: unknown;
  date_created?: string | null;
  payment_request?: Ref;
  pending_since?: string | null;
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
}

export interface BooksRows {
  charges: BooksCharge[];
  transactions: BooksTransaction[];
  allocations: BooksAllocation[];
  funds: FundRow[];
  expenses: BooksExpense[];
  transfers: BooksTransfer[];
  /** Approved waivers (rule 10); none when absent. */
  waivers?: WaiverApproval[];
  /** Members, for names in the messages. */
  members?: Array<{ id: string; first_name?: string | null; last_name?: string | null; email?: string | null }>;
}

// ── Results ────────────────────────────────────────────────────────────────

export type BooksCollection = "payment_transactions" | "payment_requests" | "payment_allocations" | "hoa_members" | "finance_funds";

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
  const feeRefunded = splitRefundForFee({ grossCents: gross, feeCents: fee, refundedBeforeCents: 0, refundedAfterCents: refunded }).feeToDateCents;
  const feeKept = Math.min(fee, gross) - feeRefunded;
  return { grossCents: gross, refundedCents: refunded, feeKeptCents: feeKept, allocExpectedCents: gross - refunded - feeKept };
}

export function checkBooks(
  rows: BooksRows,
  opts: {
    /** The community's Stripe mode (stripe-mode.ts `modeOfOrg`). */
    mode: "live" | "test";
    /** Rule 9's clock; now by default. */
    now?: Date;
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
  const push = (rule: number, checked: number, failures: BooksFailure[]) =>
    results.push({ rule, title: RULES.find((r) => r.rule === rule)!.title, ok: failures.length === 0, checked, failures });

  // 1. Σ allocations + the fee kept = amount − refunded. Failed and canceled rows hold nothing.
  {
    const failures: BooksFailure[] = [];
    let checked = 0;
    for (const t of rows.transactions) {
      const status = String(t.status ?? "");
      if (status === "pending") continue; // rule 6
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
    push(3, households.size, failures);
  }

  // 4. Σ fundBalances = the Reports tab's all-funds balance.
  {
    const failures: BooksFailure[] = [];
    const paid = rows.expenses.filter((e) => e.status === "paid");
    const perFund = fundBalances({ funds: rows.funds, allocations: rows.allocations as never, expenses: paid as never, transfers: rows.transfers as never })
      .reduce((s, b) => s + cents(b.balance), 0);
    const operating = operatingFundOf(rows.funds);
    const opening = openingBalanceFromFunds(rows.funds);
    const entries = entriesSinceFundOpenings(
      [
        ...incomeEntriesFromAllocations(rows.allocations as never),
        ...expenseEntriesFromExpenses(paid.map((e) => ({ amount: e.amount as number, fund: idOf(e.fund), expense_date: e.paid_date ?? e.expense_date ?? null }))),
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
      if (t.platform_fee == null || t.platform_fee === "") continue;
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

  return { ok: results.every((r) => r.ok), rules: results };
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
export function booksReadSpecs(orgId: string): Record<"org" | "charges" | "transactions" | "allocations" | "funds" | "expenses" | "transfers" | "waivers" | "people", BooksReadSpec> {
  const org = { organization: { _eq: orgId } };
  return {
    org: { collection: "hoa_organizations", fields: ["id", "name", "slug", "payments_test_mode"], filter: { id: { _eq: orgId } }, limit: 1 },
    charges: {
      collection: "payment_requests",
      fields: ["id", "title", "status", "member", "unit", "fund", "amount", "amount_paid", "amount_remaining", "due_date", "date_created", "paid_at", "request_type", "source_id"],
      filter: org,
      limit: -1,
    },
    transactions: {
      collection: "payment_transactions",
      fields: [
        "id", "status", "member", "amount", "net_amount", "stripe_payment_intent_id",
        "convenience_fee", "absorbed_fee", "platform_fee", "stripe_fee", "livemode", "metadata", "date_created", "payment_request", "pending_since",
      ],
      filter: org,
      limit: -1,
    },
    allocations: {
      collection: "payment_allocations",
      fields: ["id", "kind", "amount", "date", "transaction", "payment_request", "fund", "member"],
      filter: org,
      limit: -1,
    },
    funds: {
      collection: "finance_funds",
      fields: ["id", "name", "kind", "status", "opening_balance", "opening_balance_date", "date_created"],
      filter: org,
      limit: -1,
    },
    expenses: { collection: "payment_expenses", fields: ["id", "fund", "status", "amount", "paid_date", "expense_date"], filter: { ...org, status: { _eq: "paid" } }, limit: -1 },
    transfers: { collection: "fund_transfers", fields: ["id", "from_fund", "to_fund", "amount", "status", "date"], filter: { ...org, status: { _eq: "done" } }, limit: -1 },
    waivers: { collection: "money_approvals", fields: ["charge", "kind", "state", "amount", "decided_at"], filter: { ...org, kind: { _eq: "waive" }, state: { _eq: "approved" } }, limit: -1 },
    people: { collection: "hoa_members", fields: ["id", "first_name", "last_name", "email"], filter: org, limit: -1 },
  };
}
