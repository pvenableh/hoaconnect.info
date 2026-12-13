/**
 * Who may download the bookkeeper's pack (docs/spec-payments-desk.md §20.5,
 * D-51): an admin, a board seat that reads the books (money:read), or a
 * property manager holding the `bookkeeper` grant. The grant opens this and
 * financial reports (financial-reports.ts `reportViewerFrom`), nothing else:
 * every other money and bank gate leaves it out.
 */
import type { H3Event } from "h3";
import { capabilitiesFor } from "#core/shared/permissions";
import { orgHatsFrom } from "./money-access";
import { seatsOfMembers } from "./money-approvals";

export interface PackReader {
  userId: string;
  isAdmin: boolean;
  /** Reads by the `bookkeeper` grant alone (an outside firm). */
  bookkeeper: boolean;
}

/** True when the hats read the pack. */
export function readsPack(hats: { isAdmin: boolean; offices: Parameters<typeof capabilitiesFor>[0]; managerGrants: Record<string, unknown> | null }): boolean {
  return hats.isAdmin || capabilitiesFor(hats.offices).includes("money:read") || hats.managerGrants?.bookkeeper === true;
}

/** 403 unless an admin, a money:read seat or the `bookkeeper` grant. 401 without a session. */
export async function requirePackReader(event: H3Event, members: readonly any[], orgId: string): Promise<PackReader> {
  const hats = await orgHatsFrom(event, members, seatsOfMembers(members, orgId));
  if (!readsPack(hats)) throw createError({ statusCode: 403, message: "Board, admin or bookkeeper access required" });
  const seat = hats.isAdmin || capabilitiesFor(hats.offices).includes("money:read");
  return { userId: hats.userId, isAdmin: hats.isAdmin, bookkeeper: !seat };
}
