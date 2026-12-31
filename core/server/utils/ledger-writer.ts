/**
 * The ledger writer (docs/spec-fund-ledger.md §8, §9; package L.2).
 *
 * Only the app's own token writes `ledger_entries` and `ledger_lines`. Every
 * money write site calls `postLedger(orgId)` after its own write, in the same
 * request: it reads the community's money rows, derives what each event posts
 * (`deriveLedger`), compares with what is stored and saves the difference
 * (`planPosting`). Saving is idempotent by `source_key`, so a replayed webhook
 * or a retried request writes nothing twice. A failure throws, so the request
 * fails with it.
 *
 * Behind FUND_LEDGER=1, the finance level and setup A (`ledgerScope`); 605
 * Lincoln is never touched. Reads are one batch per collection and serialise
 * (memory: Directus reads queue), so a call costs about a dozen reads; it
 * returns at once when the community keeps no ledger.
 */
import * as sdk from "@directus/sdk";
import { ledgerScope } from "../../shared/ledger/books/scope";
import { planPosting, type DeriveResult, type StoredEntry } from "../../shared/ledger/books/derive";
import { deriveAll, type MoreRows } from "../../shared/ledger/books/derive-more";
import { applyLockedMonths, validateEntry, lockedPeriodProblem, type DraftEntry } from "../../shared/ledger/rules";
import { localIsoDate, orgTimeZone } from "../../shared/org-timezone";
import { modeOfOrg } from "../../shared/billing/stripe-mode";
import { coveredFeeEntries } from "../../shared/reporting/covered-fees";
import { loanMoneyRows } from "../../shared/loans/money";
import { yearToDateLines } from "../../shared/ledger/books/year-to-date";
import { checkLedger, type LedgerCheckResult } from "../../shared/ledger/books/ledger-check";
import { nextPeriod } from "../../shared/ledger/books/draft";
import type { LandedRows } from "../../shared/ledger/books/landed-bank";
import { backToOpen, backToOpenNote } from "../../shared/ledger/close/period";

/**
 * A client with `request`; routes also give it `batch`, which reads several collections in ONE Directus request
 * (Directus answers each request in turn, so 22 reads cost about 4 seconds and one batch about 0.2). Scripts and
 * tests pass a plain client and get one read per collection, as before.
 */
export type LedgerClient = { request: (op: any) => Promise<any>; batch?: (specs: Record<string, any>) => Promise<Record<string, any[]>> };

export type ReadDef = [collection: string, fields: string[], filter: Record<string, unknown>, extra?: { deep?: Record<string, unknown>; sort?: string[]; limit?: number }];

/** Every def read together (one request when the client can batch), rows by key. */
export async function readMany<K extends string>(client: LedgerClient, defs: Record<K, ReadDef>): Promise<Record<K, any[]>> {
  if (client.batch) {
    const specs = Object.fromEntries((Object.entries(defs) as [K, ReadDef][]).map(([k, [collection, fields, filter, extra]]) => [k, { collection, fields, filter, limit: -1, ...extra }]));
    return client.batch(specs) as Promise<Record<K, any[]>>;
  }
  const out = {} as Record<K, any[]>;
  for (const [k, [collection, fields, filter, extra]] of Object.entries(defs) as [K, ReadDef][]) {
    out[k] = ((await client.request(readItems(collection, { fields, filter, limit: -1, ...extra }))) ?? []) as any[];
  }
  return out;
}

const readItems = (...a: unknown[]) => (sdk as any).readItems(...a);
const createItem = (...a: unknown[]) => (sdk as any).createItem(...a);
const createItems = (...a: unknown[]) => (sdk as any).createItems(...a);
const updateItem = (...a: unknown[]) => (sdk as any).updateItem(...a);

const idOf = (v: unknown): string | null => (v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null);

export interface LedgerSources {
  org: any;
  funds: any[];
  bankAccounts: any[];
  charges: any[];
  transactions: any[];
  allocations: any[];
  expenses: any[];
  transfers: any[];
  deposits: any[];
  /** What says where each direct payment landed (G4). */
  landed: LandedRows;
  periods: any[];
  /** `ledger_years` rows: a closed year takes no entry at all (C.2). */
  years: any[];
  /** Rows only the later groups read (payments, bank, opening). */
  more: MoreRows;
}

/** One serial read per collection, as check-books does. */
/** `books_openings.year_to_date` as the opening entry carries it; a bad entry is reported by L28 as a gap, not dropped. */
function yearToDateOf(raw: unknown): { yearToDate?: ReturnType<typeof yearToDateLines>; yearToDateError?: string } {
  const list = typeof raw === "string" ? (() => { try { return JSON.parse(raw); } catch { return null; } })() : raw;
  if (!Array.isArray(list) || !list.length) return {};
  try {
    return { yearToDate: yearToDateLines(list.map((e: any) => ({ fund: e.fund ? String(e.fund) : null, kind: e.kind, category: String(e.category ?? ""), cents: Number(e.cents) }))) };
  } catch (e) {
    return { yearToDateError: e instanceof Error ? e.message : String(e) };
  }
}

export async function readLedgerSources(client: LedgerClient, orgId: string): Promise<LedgerSources> {
  const org = { organization: { _eq: orgId } };
  const got = await readMany(client, {
    orgs: ["hoa_organizations", ["id", "slug", "modules", "payment_setup", "timezone", "payments_test_mode", "books_start_date"], { id: { _eq: orgId } }],
    funds: ["finance_funds", ["id", "name", "kind", "status", "opening_balance", "opening_balance_date", "date_created", "close_out", "pay_to"], org],
    bankAccounts: ["bank_accounts", ["id", "fund", "receives_payments", "status"], org],
    charges: ["payment_requests", ["id", "status", "member", "unit", "fund", "amount", "amount_paid", "amount_remaining", "due_date", "request_type", "origin", "source", "source_id", "metadata"], org],
    transactions: ["payment_transactions", ["id", "status", "method", "convenience_fee", "stripe_fee", "platform_fee", "livemode", "received_on", "date_created", "deposit", "unidentified", "origin", "metadata", "amount", "member", "payout", "disputed", "fee_refunded", "assigned_at", "dedupe_key", "landed_bank_account", "date_updated", "stripe_payment_intent_id", "net_amount", "stripe_charge_id", "qbo_id"], org],
    allocations: ["payment_allocations", ["id", "kind", "amount", "date", "transaction", "payment_request", "fund", "member", "refund_ref"], org],
    expenses: ["payment_expenses", ["id", "status", "category", "fund", "amount", "paid_date", "paid_at_bank"], org],
    transfers: ["fund_transfers", ["id", "status", "kind", "from_fund", "to_fund", "amount", "date", "from_account", "to_account", "is_loan", "repays"], org],
    deposits: ["payment_deposits", ["id", "status", "deposit_date", "closed_at", "bank_account"], org],
    periods: ["ledger_periods", ["id", "period", "state"], org],
    years: ["ledger_years", ["id", "fiscal_year", "starts_on", "ends_on", "state"], org],
    // The later groups' own rows.
    payouts: ["stripe_payouts", ["id", "status", "arrival_date", "bank_account", "amount", "livemode", "route_lines", "items", "items_read_at"], { ...org, status: { _eq: "paid" } }],
    bankFeed: ["bank_transactions", ["id", "account", "date", "amount", "match_kind", "removed_at", "pending", "source", "expense", "deposit"], { ...org, removed_at: { _null: true } }],
    bankLines: ["bank_row_lines", ["id", "row", "amount", "kind", "fund", "category", "position", "suggested_from", "confirmed_at", "confirmed_by", "loan"], { row: { ...org } }],
    loans: ["hoa_loans", ["id", "fund", "opening_owed", "opening_owed_on", "date_created"], { ...org, status: { _neq: "removed" } }],
    loanEntries: ["hoa_loan_entries", ["id", "loan", "date", "kind", "principal", "interest", "fee", "bank_row", "bank_account", "interest_expense", "fee_expense", "direct_expense", "voided_at"], { ...org, voided_at: { _null: true }, kind: { _neq: "statement" } }],
    openings: ["books_openings", ["id", "state", "statement_lines", "fund_lines", "under_review_opening", "year_to_date", "opened_at"], org],
    adjustments: ["opening_adjustments", ["id", "kind", "fund", "amount", "fees_amount", "member", "unit", "status", "approval", "posted_at"], { ...org, status: { _eq: "posted" } }],
    approvals: ["money_approvals", ["id", "kind", "state", "charge", "amount", "decided_at"], { ...org, kind: { _in: ["waive", "plan", "opening"] }, state: { _eq: "approved" } }],
    plans: ["payment_plans", ["id", "member", "unit", "approval", "approved_at", "moved"], org],
  });
  const { funds, bankAccounts, charges, transactions, allocations, expenses, transfers, deposits, periods, years, payouts, bankFeed, bankLines, adjustments, approvals, plans } = got;
  const [orgRow] = got.orgs;
  // `opened_at` is only for telling a loan recorded later from one in the opening.
  const { opened_at: openedAt = null, ...openingRow } = got.openings[0] ?? {};
  const opening = got.openings[0] ? openingRow : null;
  // Where a Zelle, ACH or wire landed (G4): its pay-to and the notice it answered. Read only when there is such a payment.
  const direct = transactions.some((t) => ["zelle", "ach", "wire", "other"].includes(String(t.method)));
  const more2 = direct
    ? await readMany(client, {
        payTos: ["pay_to_accounts", ["id", "bank_account", "is_default", "status"], org],
        notices: ["payment_notices", ["id", "transaction", "pay_to"], { ...org, status: { _eq: "matched" }, transaction: { _nnull: true } }],
      })
    : { payTos: [] as any[], notices: [] as any[] };
  const { payTos, notices } = more2;
  const landed: LandedRows = { funds, payTos, notices, bankRows: bankFeed };
  const memoPrefix = /^(opening_|interest_back_)/;
  const feedRows = bankFeed.filter((b) => b.source === "plaid" && b.pending === false && (b.match_kind === "none" || b.match_kind === "expense"));
  const feedIds = new Set(feedRows.map((b) => b.id));
  const refunded = new Set(allocations.filter((a) => a.kind === "refund").map((a) => idOf(a.transaction)));
  const feedById = new Map(bankFeed.map((b) => [String(b.id), b]));
  const loanById = new Map((got.loans ?? []).map((l) => [String(l.id), l]));
  const more: MoreRows = {
    loans: {
      booksStartDate: orgRow?.books_start_date ?? null,
      loans: got.loans ?? [],
      // As fund balances read them: the loan and the bank row expanded.
      entries: (got.loanEntries ?? []).filter((e) => loanById.has(idOf(e.loan) ?? "")).map((e) => ({ ...e, loan: loanById.get(idOf(e.loan)!), bank_row: feedById.get(idOf(e.bank_row) ?? "") ?? null })),
      lines: bankLines
        .filter((l) => l.loan && (l.kind === "loan_draw" || l.kind === "loan_principal"))
        .map((l) => ({ loan: l.loan, kind: l.kind, amount: l.amount, date: feedById.get(idOf(l.row) ?? "")?.date ?? null, confirmed: !!l.confirmed_by })),
    },
    payments: {
      transactions: transactions.filter((t) => t.payout || ["open", "won", "lost"].includes(t.disputed) || Number(t.fee_refunded) > 0 || t.unidentified || t.assigned_at || refunded.has(t.id)),
      payouts,
      bankRows: bankFeed.filter((b) => b.date).map((b) => ({ id: b.id, account: b.account, date: b.date })),
    },
    bank: { rows: feedRows, lines: bankLines.filter((l) => feedIds.has(idOf(l.row) ?? "")), closedOutFunds: funds.filter((f) => f.close_out) },
    opening: {
      timezone: orgRow?.timezone ?? null,
      booksStartDate: orgRow?.books_start_date ?? null,
      opening,
      openedAt,
      ...yearToDateOf(openingRow.year_to_date),
      funds,
      adjustments,
      approvals,
      plans,
      sourceCharges: charges.filter((c) => c.source === "opening" || c.source === "plan"),
      memos: transactions.filter((t) => memoPrefix.test(String(t.stripe_payment_intent_id ?? ""))),
    },
  };
  return { org: orgRow ?? null, funds, bankAccounts, charges, transactions, allocations, expenses, transfers, deposits, landed, periods, years, more };
}

export function derivedFrom(src: LedgerSources, now: Date, platformLive: boolean): DeriveResult {
  const operating = src.funds.find((f) => f.kind === "operating")?.id;
  if (!operating) throw new Error("This community has no Operating fund");
  return deriveAll(
    {
    operatingFund: operating,
    today: localIsoDate(orgTimeZone(src.org), now),
    mode: modeOfOrg(src.org, platformLive),
    bankAccounts: src.bankAccounts.filter((b) => b.status !== "hidden"),
    charges: src.charges,
    transactions: src.transactions,
    allocations: src.allocations,
    expenses: src.expenses,
    transfers: src.transfers,
    deposits: src.deposits,
    landed: src.landed,
    },
    src.more,
  );
}

export interface YearRow {
  fiscal_year?: number | null;
  starts_on?: string | null;
  ends_on?: string | null;
  state?: string | null;
}

/** The `YYYY-MM` months from one day's month to another's, both included. */
function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let p = from.slice(0, 7), guard = 0; p <= to.slice(0, 7) && guard < 240; p = nextPeriod(p), guard++) out.push(p);
  return out;
}

/**
 * The months no entry may be dated in: every signed-off month, and every month of
 * a closed fiscal year (after a year closes its months are never reopened, spec-month-close §3.3).
 */
export const lockedPeriodsOf = (periods: ReadonlyArray<{ period: string; state?: string | null }>, years: readonly YearRow[] = []): Set<string> => {
  const out = new Set(periods.filter((p) => p.state === "signed_off").map((p) => p.period));
  for (const y of years) if (y.state === "closed" && y.starts_on && y.ends_on) for (const p of monthsBetween(String(y.starts_on), String(y.ends_on))) out.add(p);
  return out;
};

/**
 * Is the fiscal year holding this day open? False only when a `ledger_years` row
 * covering it is closed; true when no row covers it (no year has been set up yet).
 */
export function fiscalYearOpenOn(date: string, years: readonly YearRow[] = []): boolean {
  const d = date.slice(0, 10);
  const row = years.find((y) => y.starts_on && y.ends_on && String(y.starts_on).slice(0, 10) <= d && d <= String(y.ends_on).slice(0, 10));
  return row ? row.state !== "closed" : true;
}

/**
 * Every draft must pass the §2 invariants and the lock before anything is saved
 * or removed. Throws with the first refused entry's problems.
 */
export function assertDraftsMaySave(drafts: readonly DraftEntry[], locked: ReadonlySet<string>, years: readonly YearRow[] = []): void {
  for (const d of drafts) {
    const lock = lockedPeriodProblem(d, locked, { fiscalYearOpen: fiscalYearOpenOn(d.entry_date, years) });
    const mismatch = d.period !== String(d.entry_date).slice(0, 7) ? [{ message: `period ${d.period} does not match ${d.entry_date}` }] : [];
    const problems = [...validateEntry(d), ...mismatch, ...(lock ? [lock] : [])];
    if (problems.length) throw new Error(`Ledger entry ${d.source_key} refused: ${problems.map((p) => p.message).join("; ")}`);
  }
}

/** Stored entries and their lines. */
export async function readStored(client: LedgerClient, orgId: string): Promise<StoredEntry[]> {
  const org = { organization: { _eq: orgId } };
  const { entries, lines } = await readMany(client, {
    entries: ["ledger_entries", ["id", "source_key", "kind", "period", "entry_date", "reverses"], org],
    lines: ["ledger_lines", ["entry", "account", "fund", "amount_cents", "bank_account", "counter_fund", "charge", "member", "loan"], org],
  });
  const byEntry = new Map<string, StoredEntry["lines"]>();
  for (const l of lines) {
    const e = idOf(l.entry)!;
    byEntry.set(e, [
      ...(byEntry.get(e) ?? []),
      { account: l.account, fund: idOf(l.fund)!, amount_cents: Number(l.amount_cents), bank_account: idOf(l.bank_account), counter_fund: idOf(l.counter_fund), charge: idOf(l.charge), member: idOf(l.member), loan: idOf(l.loan) },
    ]);
  }
  return entries.map((e) => ({ id: e.id, source_key: e.source_key, kind: e.kind, period: e.period, entry_date: e.entry_date ?? null, reverses: idOf(e.reverses), lines: byEntry.get(e.id) ?? [] }));
}

/** Save drafts: validate all first (one bad entry saves none), then entries, then lines. Returns the ids by source key. */
export async function saveDrafts(
  client: LedgerClient,
  orgId: string,
  drafts: readonly DraftEntry[],
  opts: { made_by?: "app" | "rebuild"; locked?: ReadonlySet<string>; years?: readonly YearRow[]; storedIds?: ReadonlyMap<string, string> } = {},
): Promise<number> {
  // The one place ledger rows are created: nothing dated in a signed-off month or a closed year
  // gets past here, whoever calls (spec-fund-ledger §2 invariants; spec-month-close §3.2).
  assertDraftsMaySave(drafts, opts.locked ?? new Set<string>(), opts.years ?? []);
  const ids = new Map(opts.storedIds ?? []);
  let written = 0;
  for (const d of drafts) {
    const created = (await client.request(
      createItem("ledger_entries", {
        organization: orgId,
        entry_date: d.entry_date,
        period: d.period,
        kind: d.kind,
        rule: d.rule,
        rules_version: d.rules_version,
        source_collection: d.source_collection,
        source_id: d.source_id,
        source_key: d.source_key,
        reverses: d.reverses_key ? (ids.get(d.reverses_key) ?? null) : null,
        corrects_period: d.corrects_period ?? null,
        memo: d.memo ?? null,
        approval: d.approval ?? null,
        author: d.author ?? null,
        made_by: opts.made_by ?? d.made_by ?? "app",
        created_at: new Date().toISOString(),
      }),
    )) as { id: string };
    ids.set(d.source_key, created.id);
    await client.request(
      createItems(
        "ledger_lines",
        d.lines.map((l, i) => ({
          entry: created.id,
          organization: orgId,
          entry_date: d.entry_date,
          period: d.period,
          line_no: i + 1,
          fund: l.fund,
          account: l.account,
          amount_cents: l.amount_cents,
          bank_account: l.bank_account ?? null,
          counter_fund: l.counter_fund ?? null,
          charge: l.charge ?? null,
          member: l.member ?? null,
          unit: l.unit ?? null,
          loan: l.loan ?? null,
        })),
      ),
    );
    written++;
  }
  return written;
}

export interface PostResult {
  kept: boolean;
  written: number;
  gaps: DeriveResult["gaps"];
  skipped: DeriveResult["skipped"];
  /** Checked months that took a new entry and went back to open. */
  backToOpen?: string[];
}

/**
 * Post whatever the money rows now say. Call after any money write, with the
 * app's client. Returns `{ kept: false }` at once when the community keeps no
 * ledger. Throws when an entry is refused, so the request fails with it.
 */
/** Call 43: keep each direct payment's landed bank account, once posted. Only the app token writes this field. */
export async function saveLandedBanks(client: LedgerClient, store: DeriveResult["landedStore"] = []): Promise<number> {
  for (const s of store) await client.request(updateItem("payment_transactions", s.transaction, { landed_bank_account: s.bank_account }));
  return store.length;
}

export async function postLedger(client: LedgerClient, orgId: string, opts: { now?: Date; platformLive?: boolean; flag?: string } = {}): Promise<PostResult> {
  const flag = opts.flag ?? process.env.FUND_LEDGER;
  if (flag !== "1") return { kept: false, written: 0, gaps: [], skipped: {} };
  const src = await readLedgerSources(client, orgId);
  if (!ledgerScope(src.org, flag).on) return { kept: false, written: 0, gaps: [], skipped: {} };
  const now = opts.now ?? new Date();
  const derived = derivedFrom(src, now, opts.platformLive ?? process.env.NODE_ENV === "production");
  const stored = await readStored(client, orgId);
  const locked = lockedPeriodsOf(src.periods, src.years);
  const plan = planPosting(derived.entries, stored, { today: localIsoDate(orgTimeZone(src.org), now), reverseMissing: true, gapSources: derived.gaps.map((g) => g.source), place: (e) => applyLockedMonths(e, locked) });
  const written = await saveDrafts(client, orgId, plan.write, { locked, years: src.years, storedIds: new Map(stored.map((s) => [s.source_key, s.id])) });
  await saveLandedBanks(client, derived.landedStore);
  // A checked month that takes a new entry goes back to open, and says why (spec-month-close §3.1).
  const reopened = backToOpen(src.periods, plan.write.map((d) => d.period));
  for (const period of reopened) {
    const row = src.periods.find((p) => p.period === period);
    if (row?.id) await client.request(updateItem("ledger_periods", row.id, { state: "open", note: backToOpenNote(period) }));
  }
  return { kept: true, written, gaps: derived.gaps, skipped: derived.skipped, backToOpen: reopened };
}

/**
 * The ledger's books-check rules (R-L1 to R-L11) for one community, from its rows as they are now.
 * Null when the community keeps no ledger. Read-only.
 */
export async function checkLedgerFor(client: LedgerClient, orgId: string, opts: { now?: Date; platformLive?: boolean } = {}): Promise<LedgerCheckResult[] | null> {
  const [src, stored] = await Promise.all([readLedgerSources(client, orgId), readStored(client, orgId)]);
  if (!ledgerScope(src.org, "1").on) return null;
  const now = opts.now ?? new Date();
  const platformLive = opts.platformLive ?? process.env.NODE_ENV === "production";
  const derived = derivedFrom(src, now, platformLive);
  const today = localIsoDate(orgTimeZone(src.org), now);
  const txOf = new Map(src.transactions.map((t) => [t.id, t]));
  // The screens read each allocation with its transaction's status, mode and method (isCountedMoney).
  const allocations = src.allocations.map((a) => {
    const t = txOf.get(idOf(a.transaction) ?? "");
    return { ...a, transaction: t ? { id: t.id, status: t.status ?? null, livemode: t.livemode ?? null, method: t.method ?? null } : a.transaction };
  });
  return checkLedger({
    derived,
    stored,
    today,
    charges: src.charges,
    allocations,
    funds: src.funds,
    expenses: src.expenses,
    transfers: src.transfers,
    loans: loanMoneyRows(src.more.loans?.entries, src.org?.books_start_date),
    loanRows: src.more.loans,
    oneSet: {
      today,
      mode: modeOfOrg(src.org, platformLive),
      operatingFund: src.funds.find((f) => f.kind === "operating")?.id as string,
      charges: src.charges,
      allocations: allocations as never,
      funds: src.funds,
    },
    operatingFund: src.funds.find((f) => f.kind === "operating")?.id as string,
    opening: true,
    coveredFees: coveredFeeEntries(src.transactions, { operatingFundId: (src.funds.find((f) => f.kind === "operating")?.id as string) ?? null, timeZone: orgTimeZone(src.org) }),
  });
}

/** `postLedger` that never throws: for scripts and crons whose own money write must stand. A failure is logged; the next post or a rebuild catches up. */
export async function postLedgerLogged(client: LedgerClient, orgId: string, opts: Parameters<typeof postLedger>[2] = {}): Promise<PostResult | null> {
  try {
    return await postLedger(client, orgId, opts);
  } catch (e) {
    console.error(`[ledger] post failed for ${orgId}; the next post or a rebuild will catch up:`, e);
    return null;
  }
}
