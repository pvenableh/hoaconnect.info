/**
 * The in-app notices of assigning and releasing a space (docs/spec-spaces.md,
 * "Assigning" › Notifications): the unit's CURRENT occupants (owners and
 * tenants whose link is current, on an active membership), and never anyone
 * of another unit. The runner who did it is left out. No email, no ledger
 * row (Decided 7): an assignment is an arrangement, not an outcome.
 */
import { occupantUserIds, unitOccupantsSpec } from "./space-reads";

export interface SpaceNotice {
  readonly orgId: string;
  readonly unitId: string;
  readonly unitNumber: string;
  readonly spaceId: string;
  readonly label: string;
  readonly kind: "assigned" | "released";
  readonly actorUserId: string;
  /** The unit's links, when the route already read them (unitOccupantsSpec); else they are read here. */
  readonly links?: readonly any[];
  readonly now: Date;
}

/** Notify one unit's occupants. Never throws: the assignment is already written. */
export async function notifySpaceUnit(n: SpaceNotice): Promise<number> {
  try {
    const links = n.links ?? (await readItemsBatch({ links: unitOccupantsSpec(n.orgId, [n.unitId]) })).links ?? [];
    const recipients = occupantUserIds(links, n.unitId, n.now);
    if (!recipients.length) return 0;
    const unit = n.unitNumber ? `unit ${n.unitNumber}` : "your unit";
    const res = await notifyUsers({
      organizationId: n.orgId,
      recipientUserIds: recipients,
      excludeUserId: n.actorUserId,
      category: "membership",
      subject: n.kind === "assigned" ? `${n.label} is now assigned to ${unit}` : `${n.label} is no longer assigned to ${unit}`,
      message: n.kind === "assigned" ? "See it, and where it is, under Spaces." : "Ask the board if you think this is a mistake.",
      collection: "hoa_spaces",
      item: n.spaceId,
      path: "/spaces",
    });
    return res.bell;
  } catch (e: any) {
    console.error("[spaces] notice not sent:", e?.message ?? String(e));
    return 0;
  }
}
