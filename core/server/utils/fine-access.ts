/**
 * Who may fine a home, and who sees a request's fines
 * (docs/spec-payments-desk.md §6.2, §8): an admin or the Treasurer may, and a
 * property manager holding both the `violations` area and the `billing` grant.
 * Board seats and a billing manager also read the fines already made. From
 * rows the route already read.
 */
import type { H3Event } from "h3";
import { capabilitiesFor } from "#core/shared/permissions";
import type { Seat } from "#core/shared/money/approval-rule";

export interface FineAccess {
  userId: string;
  canRead: boolean;
  canAdd: boolean;
}

export async function fineAccessFrom(event: H3Event, members: readonly any[], seats: readonly Seat[]): Promise<FineAccess> {
  const hats = await orgHatsFrom(event, members, seats);
  const caps = capabilitiesFor(hats.offices);
  const manager = hats.managerGrants;
  const canAdd = hats.isAdmin || caps.includes("money:bill") || (manager?.billing === true && manager?.violations === true);
  return { userId: hats.userId, canRead: canAdd || caps.includes("money:read") || manager?.billing === true, canAdd };
}
