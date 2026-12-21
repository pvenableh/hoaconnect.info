/**
 * Billing access (server-side enforcement) — the gate file for the `billing`
 * area in AREAS (docs/spec-receivables.md §3, Decided 3, 5, 6).
 *
 *   read   = admin ∪ a board seat (money:read) ∪ a manager with `billing`
 *   record = admin ∪ a board seat (money:enter) ∪ a manager with `billing`
 *   reverse = admin only
 *
 * `billing` is off for every manager until an admin grants it, no preset
 * carries it, and it is not a helper area. It opens the receivables routes and
 * fund transfers (the Transfers page: read, propose, record done, void; the
 * sweep card's "moved");
 * expenses, funds and approvals stay as they were.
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

const MOVE_ONLY = "Only the board, an admin or a manager with Invoices and payments can work with transfers.";

/**
 * Fund transfers (the Transfers page): admin ∪ a board seat (money:enter) ∪ a
 * manager with `billing`. The projects grant's money:enter is for expenses and
 * does not open transfers.
 */
export async function canMoveFunds(event: H3Event, orgId: string): Promise<boolean> {
  if (!orgId) return false;
  const [admin, seat] = await Promise.all([checkAdminAccess(event, orgId), getBoardSeatActor(event, orgId)]);
  if (admin.isAdmin) return true;
  if (seat && capabilitiesFor([seat]).includes("money:enter")) return true;
  return (await getManagerGrants(event, orgId))?.billing === true;
}

/** 401 without a session, 400 without `orgId`, 403 unless canMoveFunds. Returns who is asking. */
export async function requireFundMove(event: H3Event, orgId: string): Promise<{ userId: string; isAdmin: boolean }> {
  const session = await requireUserSession(event);
  const userId = String((session.user as { id?: unknown } | undefined)?.id ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  if (!(await canMoveFunds(event, orgId))) throw createError({ statusCode: 403, message: MOVE_ONLY });
  const admin = await checkAdminAccess(event, orgId);
  return { userId, isAdmin: !!admin.isAdmin };
}
