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
import { deriveLedger, planPosting, type DeriveResult, type StoredEntry } from "../../shared/ledger/books/derive";
import { applyLockedMonths, validateEntry, lockedPeriodProblem, type DraftEntry } from "../../shared/ledger/rules";
import { localIsoDate, orgTimeZone } from "../../shared/org-timezone";
import { modeOfOrg } from "../../shared/billing/stripe-mode";
import { checkLedger, type LedgerCheckResult } from "../../shared/ledger/books/ledger-check";

export type LedgerClient = { request: (op: any) => Promise<any> };

const readItems = (...a: unknown[]) => (sdk as any).readItems(...a);
const createItem = (...a: unknown[]) => (sdk as any).createItem(...a);
const createItems = (...a: unknown[]) => (sdk as any).createItems(...a);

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
  periods: any[];
}

async function readAll(client: LedgerClient, collection: string, fields: string[], filter: Record<string, unknown>): Promise<any[]> {
  return ((await client.request(readItems(collection, { fields, filter, limit: -1 }))) ?? []) as any[];
}

/** One serial read per collection, as check-books does. */
export async function readLedgerSources(client: LedgerClient, orgId: string): Promise<LedgerSources> {
  const org = { organization: { _eq: orgId } };
  const [orgRow] = await readAll(client, "hoa_organizations", ["id", "slug", "modules", "payment_setup", "timezone", "payments_test_mode"], { id: { _eq: orgId } });
  return {
    org: orgRow ?? null,
    funds: await readAll(client, "finance_funds", ["id", "name", "kind", "status", "opening_balance", "opening_balance_date", "date_created"], org),
    bankAccounts: await readAll(client, "bank_accounts", ["id", "fund", "receives_payments", "status"], org),
    charges: await readAll(client, "payment_requests", ["id", "status", "member", "unit", "fund", "amount", "amount_paid", "amount_remaining", "due_date", "request_type", "origin", "source"], org),
    transactions: await readAll(client, "payment_transactions", ["id", "status", "method", "convenience_fee", "stripe_fee", "platform_fee", "livemode", "received_on", "date_created", "deposit", "unidentified", "origin", "metadata"], org),
    allocations: await readAll(client, "payment_allocations", ["id", "kind", "amount", "date", "transaction", "payment_request", "fund", "member"], org),
    expenses: await readAll(client, "payment_expenses", ["id", "status", "category", "fund", "amount", "paid_date"], org),
    transfers: await readAll(client, "fund_transfers", ["id", "status", "kind", "from_fund", "to_fund", "amount", "date", "from_account", "to_account", "is_loan"], org),
    deposits: await readAll(client, "payment_deposits", ["id", "status", "deposit_date", "closed_at", "bank_account"], org),
    periods: await readAll(client, "ledger_periods", ["period", "state"], org),
  };
}

export function derivedFrom(src: LedgerSources, now: Date, platformLive: boolean): DeriveResult {
  const operating = src.funds.find((f) => f.kind === "operating")?.id;
  if (!operating) throw new Error("This community has no Operating fund");
  return deriveLedger({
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
  });
}

export const lockedPeriodsOf = (periods: Array<{ period: string; state?: string | null }>): Set<string> =>
  new Set(periods.filter((p) => p.state === "signed_off").map((p) => p.period));

/** Stored entries and their lines. */
export async function readStored(client: LedgerClient, orgId: string): Promise<StoredEntry[]> {
  const org = { organization: { _eq: orgId } };
  const entries = await readAll(client, "ledger_entries", ["id", "source_key", "kind", "period", "reverses"], org);
  const lines = await readAll(client, "ledger_lines", ["entry", "account", "fund", "amount_cents", "bank_account", "counter_fund", "charge", "member"], org);
  const byEntry = new Map<string, StoredEntry["lines"]>();
  for (const l of lines) {
    const e = idOf(l.entry)!;
    byEntry.set(e, [
      ...(byEntry.get(e) ?? []),
      { account: l.account, fund: idOf(l.fund)!, amount_cents: Number(l.amount_cents), bank_account: idOf(l.bank_account), counter_fund: idOf(l.counter_fund), charge: idOf(l.charge), member: idOf(l.member) },
    ]);
  }
  return entries.map((e) => ({ id: e.id, source_key: e.source_key, kind: e.kind, period: e.period, reverses: idOf(e.reverses), lines: byEntry.get(e.id) ?? [] }));
}

/** Save drafts: validate all first (one bad entry saves none), then entries, then lines. Returns the ids by source key. */
export async function saveDrafts(
  client: LedgerClient,
  orgId: string,
  drafts: readonly DraftEntry[],
  opts: { made_by?: "app" | "rebuild"; locked?: ReadonlySet<string>; storedIds?: ReadonlyMap<string, string> } = {},
): Promise<number> {
  const locked = opts.locked ?? new Set<string>();
  for (const d of drafts) {
    const lock = lockedPeriodProblem(d, locked, { fiscalYearOpen: true });
    const problems = [...validateEntry(d), ...(lock ? [lock] : [])];
    if (problems.length) throw new Error(`Ledger entry ${d.source_key} refused: ${problems.map((p) => p.message).join("; ")}`);
  }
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
}

/**
 * Post whatever the money rows now say. Call after any money write, with the
 * app's client. Returns `{ kept: false }` at once when the community keeps no
 * ledger. Throws when an entry is refused, so the request fails with it.
 */
export async function postLedger(client: LedgerClient, orgId: string, opts: { now?: Date; platformLive?: boolean; flag?: string } = {}): Promise<PostResult> {
  const flag = opts.flag ?? process.env.FUND_LEDGER;
  if (flag !== "1") return { kept: false, written: 0, gaps: [], skipped: {} };
  const src = await readLedgerSources(client, orgId);
  if (!ledgerScope(src.org, flag).on) return { kept: false, written: 0, gaps: [], skipped: {} };
  const now = opts.now ?? new Date();
  const derived = derivedFrom(src, now, opts.platformLive ?? process.env.NODE_ENV === "production");
  const stored = await readStored(client, orgId);
  const locked = lockedPeriodsOf(src.periods);
  const plan = planPosting(derived.entries, stored, { today: localIsoDate(orgTimeZone(src.org), now), place: (e) => applyLockedMonths(e, locked) });
  const written = await saveDrafts(client, orgId, plan.write, { locked, storedIds: new Map(stored.map((s) => [s.source_key, s.id])) });
  return { kept: true, written, gaps: derived.gaps, skipped: derived.skipped };
}

/**
 * The ledger's books-check rules (R-L1 to R-L10) for one community, from its rows as they are now.
 * Null when the community keeps no ledger. Read-only.
 */
export async function checkLedgerFor(client: LedgerClient, orgId: string, opts: { now?: Date; platformLive?: boolean } = {}): Promise<LedgerCheckResult[] | null> {
  const src = await readLedgerSources(client, orgId);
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
    stored: await readStored(client, orgId),
    today,
    charges: src.charges,
    allocations,
    funds: src.funds,
    expenses: src.expenses,
    transfers: src.transfers,
    oneSet: {
      today,
      mode: modeOfOrg(src.org, platformLive),
      operatingFund: src.funds.find((f) => f.kind === "operating")?.id as string,
      charges: src.charges,
      allocations: allocations as never,
      funds: src.funds,
    },
  });
}
