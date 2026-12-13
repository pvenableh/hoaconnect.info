/**
 * What a manager may ask of each charge on the collections desk
 * (plan-payments-easy 4.15): whether it can move to another household and
 * whether a waiver or move is already waiting on the board. The same facts the
 * Charges read gives the board (charges.get), which a manager does not have;
 * one batched read, this community only, and nothing else about the charge.
 */
import { moveRefusal } from "#core/shared/money/charge-corrections";
import { CHARGE_APPROVAL_KINDS, factsOf, lateFeesByCharge, LATE_FEE_FIELDS } from "./charge-corrections";
import { OPEN_STATES } from "./money-approvals";

export interface DeskAsk {
  movable: boolean;
  /** A waiver or move on it awaits the board. */
  pending: boolean;
}

const PAID = ["succeeded", "refunded"];

export async function deskAsks(orgId: string, chargeIds: readonly string[]): Promise<Record<string, DeskAsk>> {
  if (!chargeIds.length) return {};
  const org = { organization: { _eq: orgId } };
  const read = await readItemsBatch({
    charges: {
      collection: "payment_requests",
      fields: ["id", "status", "request_type", "source", "amount", "amount_paid", "amount_remaining", "metadata", "transactions.status"],
      filter: { ...org, id: { _in: [...chargeIds] } },
      limit: -1,
      deep: { transactions: { _filter: { status: { _in: PAID } }, _limit: 1 } },
    },
    open: {
      collection: "money_approvals",
      fields: ["charge"],
      filter: { ...org, charge: { _in: [...chargeIds] }, kind: { _in: [...CHARGE_APPROVAL_KINDS] }, state: { _in: [...OPEN_STATES] } },
      limit: -1,
    },
    fees: { collection: "payment_requests", fields: [...LATE_FEE_FIELDS], filter: { ...org, request_type: { _eq: "late_fee" } }, limit: -1 },
  });
  const waiting = new Set((read.open as any[]).map((a) => String(a.charge?.id ?? a.charge)));
  const fees = lateFeesByCharge(read.fees as any[]);
  return Object.fromEntries(
    (read.charges as any[]).map((c) => {
      const id = String(c.id);
      const pending = waiting.has(id);
      const hasTransactions = Array.isArray(c.transactions) && c.transactions.some((t: any) => PAID.includes(t?.status));
      const facts = factsOf(c, { lateFees: fees.get(id) ?? [], hasTransactions, approvalOpen: pending });
      return [id, { movable: moveRefusal(facts) === null, pending }];
    })
  );
}
