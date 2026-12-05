/**
 * Billing access (server-side enforcement) — the gate file for the `billing`
 * area in AREAS (docs/spec-receivables.md §3, Decided 3, 5, 6).
 *
 *   read   = admin ∪ a board seat (money:read) ∪ a manager with `billing`
 *   record = admin ∪ a board seat (money:enter) ∪ a manager with `billing`
 *   reverse = admin only
 *
 * `billing` is off for every manager until an admin grants it, no preset
 * carries it, and it is not a helper area. It opens the receivables routes
 * only: expenses, funds, transfers and approvals stay as they were.
 */
import type { H3Event } from "h3";
import { capabilitiesFor } from "#core/shared/permissions";
import type { Seat } from "#core/shared/money/approval-rule";

export interface ReceivablesAccess {
  userId: string;
  isAdmin: boolean;
  /** Open charges, payments, deposits, aging and statements for every household. */
  canRead: boolean;
  /** Record an offline payment; open, close and void a deposit. */
  canRecord: boolean;
  /** Reverse an offline payment: admins only. */
  canReverse: boolean;
}

/** The caller's receivables rights from rows a route already read (orgHatsFrom). */
export async function receivablesAccessFrom(event: H3Event, members: readonly any[], seats: readonly Seat[]): Promise<ReceivablesAccess> {
  const hats = await orgHatsFrom(event, members, seats);
  const caps = capabilitiesFor(hats.offices);
  const billing = hats.managerGrants?.billing === true;
  return {
    userId: hats.userId,
    isAdmin: hats.isAdmin,
    canRead: hats.isAdmin || billing || caps.includes("money:read"),
    canRecord: hats.isAdmin || billing || caps.includes("money:enter"),
    canReverse: hats.isAdmin,
  };
}

/** receivablesAccessFrom, 403 unless the caller may read receivables. */
export async function requireReceivablesReadFrom(event: H3Event, members: readonly any[], seats: readonly Seat[]): Promise<ReceivablesAccess> {
  const access = await receivablesAccessFrom(event, members, seats);
  if (!access.canRead) throw createError({ statusCode: 403, message: "Board, admin or billing access required" });
  return access;
}

/** receivablesAccessFrom, 403 unless the caller may record payments and run deposits. */
export async function requireReceivablesRecordFrom(event: H3Event, members: readonly any[], seats: readonly Seat[]): Promise<ReceivablesAccess> {
  const access = await receivablesAccessFrom(event, members, seats);
  if (!access.canRecord) throw createError({ statusCode: 403, message: "Board, admin or billing access required to record payments" });
  return access;
}
