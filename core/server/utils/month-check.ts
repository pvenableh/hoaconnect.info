/**
 * The month check, read (docs/spec-month-close.md §2, §3; packages C.1, C.2). Server.
 *
 * `loadMonthCheck` reads what the check needs in one pass (the reads queue, so it
 * is a handful, not one per account) and hands it to the pure `bankCheck`.
 * Before a month is signed off the check is computed on every read; the typed
 * statement balance and the checker's notes live on `ledger_bank_checks`.
 */
import { ledgerScope } from "../../shared/ledger/books/scope";
import { bankCheck, pickBankBalance, type BankCheck, type BankLedgerLine, type BankSideRow } from "../../shared/ledger/close/bank-check";
import { lastDayOf } from "../../shared/ledger/close/months";
import { describeSource } from "../../shared/ledger/close/entry-words";
import { daysBetween, proposeTransferPairs } from "../../shared/bank/pairing";
import { mayBeTransfer } from "../../shared/bank/transfer-text";
import { cents } from "../../shared/money/charge-corrections";
import { readMany, type LedgerClient } from "./ledger-writer";

const idOf = (v: unknown): string | null => (v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null);

export interface MonthCheckAccount extends BankCheck {
  name: string;
}

export interface MonthCheckView {
  period: string;
  state: "open" | "checked" | "signed_off";
  checkedBy: string | null;
  signedBy: string | null;
  accounts: MonthCheckAccount[];
  /** Total things to look at, over every account. */
  toLookAtCount: number;
  /** True when every account agrees (a community with no account counts as agreeing). */
  agrees: boolean;
}

/** The refs a bank row stands for in the ledger (`<collection>:<id>`). */
export function refsOfBankRow(r: Record<string, any>): string[] {
  const refs = [`bank_transactions:${r.id}`];
  if (idOf(r.deposit)) refs.push(`payment_deposits:${idOf(r.deposit)}`);
  if (idOf(r.transfer)) refs.push(`fund_transfers:${idOf(r.transfer)}`);
  if (idOf(r.expense)) refs.push(`payment_expenses:${idOf(r.expense)}`);
  if (idOf(r.payout)) refs.push(`stripe_payouts:${idOf(r.payout)}`);
  return refs;
}

export async function loadMonthCheck(client: LedgerClient, orgId: string, period: string, opts: { flag?: string } = {}): Promise<MonthCheckView | null> {
  const org = { organization: { _eq: orgId } };
  const monthEnd = lastDayOf(period);
  // One request (when the client can batch): Directus answers each request in turn, so every independent read goes together.
  const first = await readMany(client, {
    orgs: ["hoa_organizations", ["id", "slug", "modules", "payment_setup"], { id: { _eq: orgId } }],
    accounts: ["bank_accounts", ["id", "name", "mask", "status", "balance_current", "balance_at", "fund"], org],
    lines: ["ledger_lines", ["id", "entry", "entry_date", "amount_cents", "bank_account", "account"], { ...org, account: { _eq: "1000" }, entry_date: { _lte: monthEnd } }],
    rows: ["bank_transactions", ["id", "account", "date", "amount", "name", "merchant", "category_hint", "pending", "removed_at", "match_kind", "deposit", "transfer", "expense", "payout"], { ...org, removed_at: { _null: true } }],
    rowLines: ["bank_row_lines", ["row", "kind", "category", "amount"], { row: { ...org } }],
    statements: ["bank_statement_imports", ["id", "account", "period_end", "closing_balance", "adds_up"], org],
    saved: ["ledger_bank_checks", ["bank_account", "bank_balance_cents", "bank_balance_source", "typed_by", "items"], { ...org, period: { _eq: period } }],
    periods: ["ledger_periods", ["state", "checked_by", "signed_by"], { ...org, period: { _eq: period } }],
  });
  const [orgRow] = first.orgs;
  if (!ledgerScope(orgRow, opts.flag ?? process.env.FUND_LEDGER).on) return null;
  const accounts = first.accounts.filter((a) => a.status !== "hidden" && a.status !== "disconnected");
  const { lines, rows, rowLines, statements, saved } = first;
  const [periodRow] = first.periods;
  const entryIds = [...new Set(lines.map((l) => idOf(l.entry)!))];
  const { entries } = entryIds.length
    ? await readMany(client, { entries: ["ledger_entries", ["id", "source_collection", "source_id", "memo", "kind", "rule"], { ...org, id: { _in: entryIds } }] })
    : { entries: [] as any[] };
  const entryOf = new Map(entries.map((e) => [e.id, e]));
  // Plain words for the lines old enough to be put on the "to look at" list: read their source (bill, payment, ...).
  const SOURCE_FIELDS: Record<string, string[]> = {
    payment_expenses: ["id", "title", "vendor", "category"],
    payment_transactions: ["id", "method", "stripe_payment_method", "member.first_name", "member.last_name"],
    payment_deposits: ["id", "reference", "deposit_date"],
    fund_transfers: ["id", "reason"],
    stripe_payouts: ["id", "arrival_date"],
  };
  const staleIds = new Map<string, Set<string>>();
  for (const l of lines) {
    if (daysBetween(String(l.entry_date).slice(0, 10), monthEnd) <= 30) continue;
    const e = entryOf.get(idOf(l.entry) ?? "");
    if (e?.source_collection && e.source_id && SOURCE_FIELDS[e.source_collection]) staleIds.set(e.source_collection, (staleIds.get(e.source_collection) ?? new Set()).add(String(e.source_id)));
  }
  const sourceRows = new Map<string, any>();
  if (staleIds.size) {
    const stale = await readMany(client, Object.fromEntries([...staleIds].map(([collection, ids]) => [collection, [collection, SOURCE_FIELDS[collection]!, { id: { _in: [...ids] } }] as [string, string[], Record<string, unknown>]])));
    for (const [collection, got] of Object.entries(stale)) for (const r of got) sourceRows.set(`${collection}:${r.id}`, r);
  }

  const pairs = proposeTransferPairs(rows.filter((r) => !r.pending && mayBeTransfer(r)));
  const pairOf = new Map<string, string>();
  for (const p of pairs) {
    pairOf.set(p.outId, p.inId);
    pairOf.set(p.inId, p.outId);
  }
  const suggestionOf = (r: any): BankSideRow["suggestion"] => {
    if (pairOf.has(r.id)) return { kind: "other_half_of_transfer", text: "Record it as the other half of a move between accounts" };
    const l = rowLines.find((x) => idOf(x.row) === r.id && x.kind);
    if (l?.kind === "expense") return { kind: "record_expense", text: `Record it as an expense${l.category ? ` (${String(l.category).replace(/_/g, " ")})` : ""}`, category: l.category ?? null };
    if (l?.kind === "owner_payment" || l?.kind === "paid_ahead") return { kind: "record_payment", text: "Record it as a payment from an owner" };
    if (l?.kind === "unexplained") return { kind: "unidentified", text: "Hold it as unidentified money until you know who sent it" };
    return null;
  };

  const out: MonthCheckAccount[] = accounts.map((a) => {
    const mine = rows.filter((r) => idOf(r.account) === a.id);
    const ledgerLines: BankLedgerLine[] = lines
      .filter((l) => idOf(l.bank_account) === a.id)
      .map((l) => {
        const e = entryOf.get(idOf(l.entry) ?? "");
        return { ref: e?.source_collection && e?.source_id ? `${e.source_collection}:${e.source_id}` : null, date: String(l.entry_date).slice(0, 10), cents: Number(l.amount_cents), label: e?.memo || "An entry", entry: idOf(l.entry) ?? undefined, describe: describeSource({ collection: e?.source_collection ?? null, row: e?.source_collection && e?.source_id ? sourceRows.get(`${e.source_collection}:${e.source_id}`) : null }, e?.memo) };
      });
    const bankRows: BankSideRow[] = mine
      .filter((r) => !r.pending && String(r.date).slice(0, 10) <= monthEnd)
      .map((r) => ({
        id: r.id,
        date: String(r.date).slice(0, 10),
        cents: cents(r.amount),
        name: r.merchant || r.name || "",
        ignored: r.match_kind === "ignored",
        refs: refsOfBankRow(r),
        suggestion: suggestionOf(r),
      }));
    const after = mine.filter((r) => !r.pending && String(r.date).slice(0, 10) > monthEnd).reduce((s, r) => s + cents(r.amount), 0);
    const keep = saved.find((s) => idOf(s.bank_account) === a.id);
    const bank = pickBankBalance({
      monthEnd,
      statements: statements.filter((s) => idOf(s.account) === a.id).map((s) => ({ id: s.id, period_end: s.period_end ? String(s.period_end).slice(0, 10) : null, closing_cents: s.closing_balance == null ? null : cents(s.closing_balance), adds_up: !!s.adds_up })),
      feed: a.balance_current != null && a.balance_at ? { balanceCents: cents(a.balance_current), balanceAt: a.balance_at, rowsAfterCents: after, coversToToday: String(a.balance_at).slice(0, 10) >= monthEnd } : null,
      typed: keep?.bank_balance_source === "typed" && keep.bank_balance_cents != null ? { cents: Number(keep.bank_balance_cents) } : null,
    });
    const noted = new Set<string>(Array.isArray(keep?.items?.noted) ? keep.items.noted : []);
    return { ...bankCheck({ account: a.id, monthEnd, ledgerLines, bankRows, bank: bank ? { cents: bank.cents, source: bank.source } : null, notedRefs: noted }), name: a.name || (a.mask ? `Account ending ${a.mask}` : "Bank account") };
  });
  const count = out.reduce((s, a) => s + a.toLookAt.length + (a.needsBalance ? 1 : 0), 0);
  return {
    period,
    state: (periodRow?.state as MonthCheckView["state"]) ?? "open",
    checkedBy: idOf(periodRow?.checked_by),
    signedBy: idOf(periodRow?.signed_by),
    accounts: out,
    toLookAtCount: count,
    agrees: out.every((a) => a.agrees),
  };
}
