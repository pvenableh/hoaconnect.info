/**
 * The one server reader of an owner's three balance lines
 * (docs/spec-payments-owner.md §5A.2): My account's batched read, so the lines
 * and the ledger come from the same rows. A caller that already read them uses
 * `ownerBalanceFromRows` (core/shared/money/owner-balance.ts).
 */
import type { OwnerBalance } from "#core/shared/money/owner-balance";
import { balanceOfAccount, readAccount } from "#core/server/utils/my-account";

export async function readOwnerBalance(input: {
  orgId: string;
  /** The caller. */
  memberId: string;
  /** An owner whose billing they manage: only the managed unit's charges. */
  payer?: string | null;
  today: string;
  now: string;
}): Promise<OwnerBalance> {
  const data = await readAccount(input.orgId, input.memberId, input.payer ?? null);
  return balanceOfAccount(data, input.today, input.now);
}
