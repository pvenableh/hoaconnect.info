/**
 * What a fund transfer means (`fund_transfers.kind`, docs/plan-payments-easy.md
 * §15, "A transfer's kind"). Pure.
 *
 * - `fund_move`: money changes funds and the cash goes with it (a board's
 *   "$5,000 to reserves"). Fund balances change; who holds whose money does not.
 * - `bank_move`: a fund's own money changes banks (I Moved It). It was the
 *   fund's from the day it was allocated, so no balance changes; it settles
 *   "Operating holds $X for Reserve" (`dueBetweenFunds`).
 */
export const TRANSFER_KINDS = ["fund_move", "bank_move"] as const;
export type TransferKind = (typeof TRANSFER_KINDS)[number];

/** True for a bank move. A row read without its kind is a fund move, the column's default. */
export const isBankMove = (t: { kind?: string | null }): boolean => t.kind === "bank_move";

/** The two answers as a person reads them, for money going to `toName`. */
export const transferKindLabel = (kind: TransferKind, toName: string): string =>
  kind === "bank_move" ? `${toName}'s own money, moved to its bank` : `New money for ${toName}`;
