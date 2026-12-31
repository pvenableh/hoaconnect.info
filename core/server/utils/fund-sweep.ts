/**
 * The guided sweep's one read (docs/spec-fund-routing.md §6, package 6.3):
 * what `GET /api/org/funds/sweep` shows and `POST …/sweep/moved` records are
 * the same answer. The numbers are `core/shared/funds/sweep.ts`'s.
 */
import { readItems } from "@directus/sdk";
import { FEED_ONLY } from "#core/shared/bank/past-rows";
import { operatingFundOf, type FundRow } from "#core/shared/funds/balances";
import { sweepAccountFor, sweepSuggestions, type SweepBankAccount, type SweepInput, type SweepSuggestion, type SweepTransfer } from "#core/shared/funds/sweep";
import { loanMoneyRows, loanMoneySpec } from "#core/shared/loans/money";
import { receivablesFieldsOn } from "./allocations";
import { isSchemaMissing } from "#core/server/bank/sync";
import { readPayoutContext } from "./payout-accounts";
import { paymentOptionsOn } from "./payment-options";

const refOf = (v: unknown): string | null =>
  v == null ? null : typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : String(v) || null;

export interface SweepState {
  routing: "sweep" | "routed";
  /** The community's today, for the day I Moved It records. */
  operatingFundId: string;
  timezone: string | null;
  funds: any[];
  accounts: SweepBankAccount[];
  /** Funds the board keeps in Operating's account on purpose: nothing is asked to move for them. */
  shared: Set<string>;
  items: SweepSuggestion[];
  /** What the items were read from, for `likelyPairKind` and `openTransferForPair`. Null with no operating fund, or routed with no payout context. */
  input: SweepInput | null;
}

/** Null before the bank schema is applied: there is no bank to move money in. */
export async function readSweepState(orgId: string): Promise<SweepState | null> {
  const org = { organization: { _eq: orgId } };
  const deposits = receivablesFieldsOn();
  const [row] = ((await getTypedDirectus().request(
    readItems("hoa_organizations" as never, { filter: { id: { _eq: orgId } } as never, fields: ["id", "timezone", "fund_routing", "books_start_date"] as never, limit: 1 })
  )) ?? []) as any[];

  let read: Record<string, any[]>;
  try {
    read = (await readItemsBatch({
      funds: { collection: "finance_funds", fields: ["id", "name", "kind", "status", "opening_balance_date", "sort", "date_created", ...(paymentOptionsOn() ? ["shares_operating_account"] : [])], filter: org, sort: ["sort", "name"], limit: -1 },
      allocations: {
        collection: "payment_allocations",
        fields: [
          "id", "fund", "kind", "amount", "date", "member.first_name", "member.last_name",
          "transaction.id", "transaction.method", "transaction.stripe_payment_intent_id", "transaction.payout.status",
          ...(deposits ? ["transaction.deposit.id", "transaction.deposit.status"] : []),
        ],
        filter: org,
        limit: -1,
      },
      expenses: { collection: "payment_expenses", fields: ["id", "fund", "status", "amount", "paid_date", "expense_date"], filter: { ...org, status: { _eq: "paid" } }, limit: -1 },
      transfers: {
        collection: "fund_transfers",
        fields: ["id", "from_fund", "to_fund", "amount", "status", "date", "date_created", "source", "kind", "from_account", "to_account"],
        filter: { ...org, status: { _in: ["proposed", "approved", "done"] } },
        limit: -1,
      },
      loanEntries: loanMoneySpec(orgId),
      accounts: { collection: "bank_accounts", fields: ["id", "name", "mask", "fund", "status", "receives_payments"], filter: org, limit: -1 },
      matched: {
        collection: "bank_transactions",
        fields: ["id", "account", "match_kind", "deposit", "expense", "transfer"],
        filter: { ...org, ...FEED_ONLY, match_kind: { _in: ["deposit", "expense", "transfer"] }, removed_at: { _null: true } },
        limit: -1,
      },
      ...(deposits ? { deposits: { collection: "payment_deposits", fields: ["id", "bank_account"], filter: org, limit: -1 } } : {}),
    } as any)) as Record<string, any[]>;
  } catch (e) {
    if (isSchemaMissing(e)) return null;
    throw e;
  }

  const funds = read.funds ?? [];
  const operatingFundId = operatingFundOf(funds as FundRow[]);
  const routing = row?.fund_routing === "routed" ? "routed" : "sweep";
  const accounts: SweepBankAccount[] = (read.accounts ?? []).map((a) => ({ ...a, id: String(a.id), fund: refOf(a.fund) }));
  const shared = new Set(funds.filter((f) => f.shares_operating_account).map((f) => String(f.id)));
  const state = { routing, timezone: row?.timezone ?? null, funds, accounts, shared } as const;
  if (!operatingFundId) return { ...state, operatingFundId: "", items: [], input: null };

  // Where each row went through, as the funds page reads it (funds/index.get).
  const receiving = accounts.find((a) => a.receives_payments && a.status !== "hidden" && a.status !== "statements")?.id ?? null;
  const depositAccount = new Map((read.deposits ?? []).map((d) => [String(d.id), refOf(d.bank_account)]));
  const seenOn = new Map<string, string>();
  const expenseAccount = new Map<string, string>();
  const linked = new Set<string>();
  for (const r of read.matched ?? []) {
    const account = refOf(r.account);
    if (r.match_kind === "transfer" && refOf(r.transfer)) linked.add(refOf(r.transfer)!);
    if (!account) continue;
    if (r.match_kind === "deposit" && refOf(r.deposit)) seenOn.set(refOf(r.deposit)!, account);
    if (r.match_kind === "expense" && refOf(r.expense)) expenseAccount.set(refOf(r.expense)!, account);
  }

  const routed = routing === "routed" ? (await readPayoutContext(orgId)).input : null;
  const input: SweepInput | null =
    routing === "routed" && !routed
      ? null
      : {
          operatingFundId,
          funds: funds as never,
          accounts,
          allocations: (read.allocations ?? []).map((a) => {
            const deposit = refOf(a.transaction?.deposit);
            const landed = (deposit ? (depositAccount.get(deposit) ?? seenOn.get(deposit)) : null) ?? receiving;
            return { ...a, account: landed };
          }),
          expenses: (read.expenses ?? []).map((e) => ({ ...e, account: expenseAccount.get(String(e.id)) ?? null })),
          loans: loanMoneyRows(read.loanEntries, row?.books_start_date),
          transfers: (read.transfers ?? []) as SweepTransfer[],
          linkedTransferIds: [...linked],
          deposits,
          routed,
        };
  return { ...state, operatingFundId, items: input ? sweepSuggestions(input).filter((i) => !shared.has(i.fundId)) : [], input };
}

/** "Reserve savings ••6789". */
const accountLabel = (a: SweepBankAccount | null): string | null =>
  a ? `${a.name?.trim() || "Account"}${a.mask ? ` ••${a.mask}` : ""}` : null;

/** One suggestion with the names a board reads. */
export function sweepItemOut(state: SweepState, item: SweepSuggestion) {
  const nameOf = (id: string) => String(state.funds.find((f) => f.id === id)?.name ?? "a fund");
  const from = sweepAccountFor(state.accounts, item.fromFundId, state.operatingFundId);
  const to = sweepAccountFor(state.accounts, item.toFundId, state.operatingFundId);
  return {
    ...item,
    fundName: nameOf(item.fundId),
    fromName: nameOf(item.fromFundId),
    toName: nameOf(item.toFundId),
    fromAccount: accountLabel(from),
    toAccount: accountLabel(to),
    /** The restricted fund has no bank account in the feed, so no row will confirm the move. */
    needsAccount: !(item.fundId === item.fromFundId ? from : to),
  };
}
