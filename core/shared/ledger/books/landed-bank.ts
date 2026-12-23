/**
 * G4: the bank account a Zelle, ACH, wire or other direct payment landed in
 * (docs/spec-fund-ledger.md §4.0). Read from the payment's own record, never
 * from which account is set to receive payments today: changing that setting
 * must not move money already booked.
 *
 * Strongest first:
 * 1. the bank row it was recorded from;
 * 2. the bank account of its deposit, or of the bank row that deposit matched;
 * 3. the account it was first posted to (call 43, `landed_bank_account`, saved by the writer; only 1 and 2 can change it);
 * 4. the pay-to on the notice it answered, else the one pay-to its charges'
 *    funds share (the evidence order of core/shared/quickbooks/landed.ts);
 * 5. Operating's first bank account.
 *
 * Pure. When the record names an account the ledger cannot use (hidden), it
 * throws, so the payment is a listed gap and its stored entry stays put.
 */
import { landedFundIds } from "../../quickbooks/landed";
import { payToOfFund, type PayToAccount } from "../../payments/pay-to";
import type { BankRef } from "./draft";

type Ref = string | { id?: unknown } | null | undefined;
const idOf = (v: Ref): string | null => (v && typeof v === "object" ? ((v.id as string | undefined) ?? null) : v ? String(v) : null);

/** The rows that say where money landed. All optional: with none, step 4 answers. */
export interface LandedRows {
  funds?: ReadonlyArray<{ id: string; pay_to?: Ref }>;
  payTos?: ReadonlyArray<Omit<PayToAccount, "bank_account"> & { bank_account?: Ref }>;
  /** Matched `payment_notices`. */
  notices?: ReadonlyArray<{ transaction?: Ref; pay_to?: Ref }>;
  /** `bank_transactions`, not removed. */
  bankRows?: ReadonlyArray<{ id: string; account?: Ref; deposit?: Ref }>;
}

/** The bank row a payment was recorded from (`bank_row:<row>:<n>`). */
export const bankRowIdOf = (dedupeKey: string | null | undefined): string | null => /^bank_row:([^:]+)/.exec(dedupeKey ?? "")?.[1] ?? null;

export function makeLandedBank(input: {
  operatingFund: string;
  bankAccounts: ReadonlyArray<{ id: string; fund?: Ref }>;
  deposits: ReadonlyArray<{ id: string; status?: string | null; bank_account?: Ref }>;
  landed?: LandedRows;
  bankRef: (id: string | null) => BankRef | null;
  ownBank: (fund: string) => BankRef | null;
}) {
  const rows = input.landed ?? {};
  const rowById = new Map((rows.bankRows ?? []).map((r) => [r.id, r]));
  const rowOfDeposit = new Map((rows.bankRows ?? []).flatMap((r) => (idOf(r.deposit) ? [[idOf(r.deposit)!, r] as const] : [])));
  const depositById = new Map(input.deposits.filter((d) => d.status !== "void").map((d) => [d.id, d]));
  const noticeOf = new Map((rows.notices ?? []).flatMap((n) => (idOf(n.transaction) ? [[idOf(n.transaction)!, idOf(n.pay_to)] as const] : [])));
  const funds = (rows.funds ?? []).map((f) => ({ id: f.id, pay_to: idOf(f.pay_to) }));
  const payTos: PayToAccount[] = (rows.payTos ?? []).map((p) => ({ ...p, bank_account: idOf(p.bank_account) }));
  const bankAccounts = input.bankAccounts.map((b) => ({ id: b.id, fund: idOf(b.fund) }));
  const usable = (id: string): BankRef => {
    const bank = input.bankRef(id);
    if (!bank) throw new Error("the bank account this payment landed in is hidden or gone (G4)");
    return bank;
  };

  return (t: { id: string; deposit?: Ref; dedupe_key?: string | null; landed_bank_account?: Ref }, chargeFunds: ReadonlyArray<string | null>): BankRef => {
    const deposit = idOf(t.deposit) ?? "";
    const seen = idOf(rowById.get(bankRowIdOf(t.dedupe_key) ?? "")?.account) ?? idOf(depositById.get(deposit)?.bank_account) ?? idOf(rowOfDeposit.get(deposit)?.account);
    if (seen) return usable(seen);
    // Call 43: the account it was first posted to, kept for good. Only a record of where the money really went (above) beats it.
    const kept = idOf(t.landed_bank_account);
    if (kept) return usable(kept);

    const noticed = payTos.find((p) => p.id === noticeOf.get(t.id)) ?? null;
    const shared = new Map(chargeFunds.flatMap((f) => {
      const p = payToOfFund(funds.find((x) => x.id === (f ?? input.operatingFund)), payTos);
      return p ? [[p.id, p] as const] : [];
    }));
    const payTo = noticed ?? (shared.size === 1 ? [...shared.values()][0]! : null);
    if (payTo?.bank_account) return usable(payTo.bank_account);
    // A pay-to linked to no bank account still says which fund's account it is.
    const ids = payTo ? landedFundIds({ operatingFundId: input.operatingFund, funds, payTos, bankAccounts, noticePayToId: noticed?.id ?? null, chargeFundIds: chargeFunds }) : [];
    const bank = input.ownBank(ids.length === 1 ? ids[0]! : input.operatingFund);
    if (!bank) throw new Error("no bank account to land the payment in");
    return bank;
  };
}
