/**
 * Which funds' bank account a Zelle, ACH or wire landed in
 * (docs/plan-payment-options.md §7 Q4, Q14). Pure. QuickBooks bank accounts
 * are mapped per fund, so the answer is the fund or funds whose `bank` mapping
 * names that account; empty means Operating.
 *
 * Evidence, strongest first:
 * 1. the bank account the money reached (its deposit, or the bank line);
 * 2. the pay-to named on the "I've sent it" notice it answered;
 * 3. the pay-to of the funds whose charges it paid, when they agree.
 * Evidence that names no fund gives way to the next; a pay-to linked to
 * another bank account than the one the money reached is never taken.
 */
import { payToOfFund, type PayToAccount } from "#core/shared/payments/pay-to";

export interface LandedInput {
  operatingFundId: string;
  funds: ReadonlyArray<{ id: string; pay_to?: string | null }>;
  payTos: readonly PayToAccount[];
  bankAccounts: ReadonlyArray<{ id: string; fund: string | null }>;
  /** The bank account its deposit or bank line is on. */
  bankAccountId?: string | null;
  /** `pay_to` of the matched notice. */
  noticePayToId?: string | null;
  /** The funds of the charges it paid; null is Operating. */
  chargeFundIds?: ReadonlyArray<string | null>;
}

export function landedFundIds(input: LandedInput): string[] {
  const { operatingFundId: op, funds, payTos } = input;
  // Operating among them settles it: a shared account is Operating's.
  const preferOperating = (ids: string[]) => (ids.includes(op) ? [op] : ids);
  const payToOf = (fundId: string) => payToOfFund(funds.find((f) => f.id === fundId), payTos);

  const ofBank = (bankId: string): string[] => {
    const own = input.bankAccounts.find((a) => a.id === bankId)?.fund;
    if (own) return [own];
    return preferOperating(funds.filter((f) => payToOf(f.id)?.bank_account === bankId).map((f) => f.id));
  };
  const ofPayTo = (payTo: PayToAccount): string[] =>
    payTo.bank_account ? ofBank(payTo.bank_account) : preferOperating(funds.filter((f) => payToOf(f.id)?.id === payTo.id).map((f) => f.id));

  const bankId = input.bankAccountId || null;
  if (bankId) {
    const got = ofBank(bankId);
    if (got.length) return got;
  }
  // Once the money is known to be in a bank account, only a pay-to on that account or on none can say more.
  const fits = (p: PayToAccount) => !bankId || !p.bank_account || p.bank_account === bankId;

  const noticed = input.noticePayToId ? payTos.find((a) => a.id === input.noticePayToId) : null;
  if (noticed && fits(noticed)) {
    const got = ofPayTo(noticed);
    if (got.length) return got;
  }

  const paid = new Map<string, PayToAccount>();
  for (const fundId of input.chargeFundIds ?? []) {
    const p = payToOf(fundId ?? op);
    if (p) paid.set(p.id, p);
  }
  // Charges sent to two places in one payment: nothing says which, so Operating.
  const one = paid.size === 1 ? [...paid.values()][0]! : null;
  return one && fits(one) ? ofPayTo(one) : [];
}
