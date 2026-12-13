/**
 * Owned since (package PB.9b): the start date of an owner link. One writer for
 * the unit record's owner row and for Share with Owners' "Owned This Home
 * Before <year>", with the date guards and a Community Ledger line naming who
 * set it (the app token's own user is what `user_updated` holds).
 */
import * as sdk from "@directus/sdk";
import { buildOwnerStartSetEntry } from "#core/shared/ledger/entries";
import type { LedgerActor } from "#core/shared/ledger/entry";
import { localIsoDate, orgTimeZone } from "#core/shared/org-timezone";
import { orgName } from "#core/server/utils/org-name";

const updateItem = (...a: unknown[]) => (sdk as any).updateItem(...a);

/** Why this day cannot be the start of an ownership, or null. */
export function ownedSinceRefusal(startDate: string, endDate: string | null, today: string): string | null {
  if (startDate > today) return "The start date can't be in the future.";
  if (endDate && startDate > endDate) return "The start date can't be after the day the ownership ended.";
  return null;
}

export const orgToday = (org: { timezone?: string | null } | null | undefined): string => localIsoDate(orgTimeZone(org ?? null), new Date());

export interface OwnedSinceLink {
  id: string | number;
  unitId: string;
  unitLabel: string;
  ownerName: string;
  previous: string | null;
}

/** Writes the start date and logs it. The caller has checked who is asking and the day. */
export async function writeOwnedSince(input: {
  orgId: string;
  link: OwnedSinceLink;
  startDate: string;
  actor: LedgerActor;
  /** The past year the board confirmed they owned it before; null when a day was entered. */
  beforeYear: number | null;
}): Promise<void> {
  const { orgId, link, startDate, actor, beforeYear } = input;
  await getTypedDirectus().request(updateItem("hoa_member_units", link.id, { start_date: startDate }));
  await writeAuditEntry(
    buildOwnerStartSetEntry({
      organizationId: orgId,
      organizationName: await orgName(orgId),
      unitId: link.unitId,
      unitLabel: link.unitLabel,
      linkId: String(link.id),
      ownerName: link.ownerName,
      startDate,
      previousDate: link.previous,
      beforeYear,
      actor,
      occurredAt: new Date().toISOString(),
    }),
  ).catch((e) => console.error("[owned-since] ledger write failed:", e));
}
