import { readItems, readItem } from "@directus/sdk";
import { withInvitedTenants } from "#core/server/utils/lease-requests";
import { normalizeUnitLinkType } from "#core/shared/members/residency";
import { withImageTone, withVehicleSpace } from "#core/shared/spaces/vehicles";
import { VEHICLE_SPACE_FIELDS } from "#core/server/utils/vehicle-space";

/**
 * Role-aware unit records read (Phase 6, Track 1).
 *
 * Returns the occupants, pets, vehicles and leases tied to a single unit, with
 * access enforced server-side (the precise rule below can't be expressed as a
 * Directus row policy because it compares each record's date window against the
 * viewer's occupancy window):
 *
 *   - App admin / HOA admin / active board member → ALL records on the unit.
 *   - Owner / tenant → only records whose active window OVERLAPS one of their
 *     own occupancy windows on this unit. So: full data on a unit they currently
 *     occupy, and on a unit they used to occupy only the records that existed
 *     while they lived there. A unit they never occupied → 403.
 *
 * A vehicle's space comes as {id, label} or null (read here on the app
 * token: no member policy reads hoa_spaces), only while the space is the
 * unit's. A member sees it only while they currently occupy the unit, as the
 * spaces rule has it: a past occupant sees nothing of the unit's spaces.
 *
 * Query: ?orgId=<uuid>&unitId=<uuid>
 */

// Two [start, end] windows overlap when each starts before/at the other's end.
// A null start = open at the beginning; a null end = still open (ongoing).
function windowsOverlap(
  aStart: string | null,
  aEnd: string | null,
  bStart: string | null,
  bEnd: string | null
): boolean {
  const aStartsAfterBEnds = aStart && bEnd ? aStart > bEnd : false;
  const bStartsAfterAEnds = bStart && aEnd ? bStart > aEnd : false;
  return !aStartsAfterBEnds && !bStartsAfterAEnds;
}

export default defineEventHandler(async (event) => {
  const { orgId, unitId } = getQuery(event) as { orgId?: string; unitId?: string };

  if (!orgId || !unitId) {
    throw createError({ statusCode: 400, message: "orgId and unitId are required" });
  }

  const { userId } = await requireAuthenticatedUser(event);
  const directus = getTypedDirectus();

  // Resolve the unit and confirm it belongs to the org.
  let unit: any;
  try {
    unit = await directus.request(
      readItem("hoa_units", unitId, { fields: ["id", "unit_number", "status", "mailbox", "address", "account_number", "organization"] })
    );
  } catch {
    throw createError({ statusCode: 404, message: "Unit not found" });
  }
  const unitOrg = typeof unit.organization === "string" ? unit.organization : unit.organization?.id;
  if (!unit || unitOrg !== orgId) {
    throw createError({ statusCode: 404, message: "Unit not found" });
  }

  // ── Determine access level ──────────────────────────────────────────────────
  const admin = await checkAdminAccess(event, orgId);
  let canViewAll = admin.isAdmin;

  // The viewer's own occupancy windows on THIS unit (used for the member rule and
  // also to detect board membership via their member record). Active rows only:
  // someone removed from the community keeps neither a board view nor the
  // records of a unit they used to occupy.
  const myMembers = await directus.request(
    readItems("hoa_members", {
      filter: { user: { _eq: userId }, organization: { _eq: orgId }, status: { _eq: "active" } },
      fields: ["id"],
      limit: -1,
    })
  );
  const myMemberIds = myMembers.map((m: any) => m.id);

  if (!canViewAll && myMemberIds.length) {
    // Active board member? (published term, current date within term window)
    const nowIso = new Date().toISOString();
    const boardTerms = await directus.request(
      readItems("hoa_board_members", {
        filter: {
          status: { _eq: "published" },
          hoa_member: { _in: myMemberIds },
          _or: [{ term_start: { _null: true } }, { term_start: { _lte: nowIso } }],
          // term_end null = open-ended; otherwise must not have passed
        },
        fields: ["id", "term_end"],
        limit: -1,
      })
    );
    canViewAll = boardTerms.some((t: any) => !t.term_end || t.term_end >= nowIso);
  }

  // A regular member's occupancy windows on this unit (current + historical).
  let myWindows: Array<{ start: string | null; end: string | null }> = [];
  let occupiesNow = true;
  if (!canViewAll) {
    if (!myMemberIds.length) {
      throw createError({ statusCode: 403, message: "Not a member of this organization" });
    }
    const myOccupancy = await directus.request(
      readItems("hoa_member_units", {
        filter: { member_id: { _in: myMemberIds }, unit_id: { _eq: unitId } },
        fields: ["start_date", "end_date", "member_type", "status"],
        limit: -1,
      })
    );
    if (!myOccupancy.length) {
      throw createError({ statusCode: 403, message: "You have not occupied this unit" });
    }
    myWindows = myOccupancy.map((o: any) => ({ start: o.start_date ?? null, end: o.end_date ?? null }));
    // The unit's spaces are for its current occupants (spaces access.ts isCurrentUnitLink).
    const now = Date.now();
    occupiesNow = myOccupancy.some(
      (o: any) =>
        o.status !== "archived" &&
        (o.member_type == null || normalizeUnitLinkType(o.member_type) !== null) &&
        (!o.end_date || !(new Date(o.end_date).getTime() <= now))
    );
  }

  // ── Fetch the unit's records (admin client = unrestricted; we scope by org) ──
  const [occupants, pets, vehicles, leases] = await Promise.all([
    directus.request(
      readItems("hoa_member_units", {
        filter: { unit_id: { _eq: unitId }, member_id: { organization: { _eq: orgId } } },
        fields: ["id", "is_primary_unit", "ownership_percentage", "start_date", "end_date", "member_type", "acts_as",
          // A representative's authority is for whoever sees the whole unit, not for its other residents.
          ...(canViewAll ? (["can_vote", "can_manage_billing", "authorized_by", "authorized_on"] as const) : []),
          { member_id: ["id", "first_name", "last_name", "member_type", "email"] }],
        sort: ["-is_primary_unit", "end_date", "-start_date"],
        limit: -1,
      })
    ),
    directus.request(
      readItems("hoa_pets", {
        filter: { unit_id: { _eq: unitId }, organization: { _eq: orgId } },
        fields: ["id", "name", "type", "breed", "weight", "image.id" as "image", "image.tone" as "image", "status", "start_date", "end_date", { member_id: ["id", "first_name", "last_name"] }],
        sort: ["end_date", "name"],
        limit: -1,
      })
    ),
    directus.request(
      readItems("hoa_vehicles", {
        filter: { unit_id: { _eq: unitId }, organization: { _eq: orgId } },
        fields: ["id", "make", "model", "color", "year", "license_plate", "image.id" as "image", "image.tone" as "image", "status", "start_date", "end_date", "unit_id",
          // Dotted, as the other space reads name them; the SDK's field type has no dotted paths.
          ...(VEHICLE_SPACE_FIELDS as unknown as "space"[]),
          { member_id: ["id", "first_name", "last_name"] }],
        sort: ["end_date", "make"],
        limit: -1,
      })
    ),
    directus.request(
      readItems("hoa_leases", {
        filter: { unit: { _eq: unitId }, organization: { _eq: orgId } },
        fields: ["id", "status", "start_date", "end_date", "rent_amount", "deposit_amount", "document", "notes", { tenant: ["id", "first_name", "last_name"], owner: ["id", "first_name", "last_name"] }],
        sort: ["end_date", "-start_date"],
        limit: -1,
      })
    ),
  ]);

  // Members only see rows overlapping one of their occupancy windows.
  const visible = <T extends { start_date?: string | null; end_date?: string | null }>(rows: T[]): T[] => {
    if (canViewAll) return rows;
    return rows.filter((r) =>
      myWindows.some((w) => windowsOverlap(r.start_date ?? null, r.end_date ?? null, w.start, w.end))
    );
  };

  return {
    access: canViewAll ? (admin.isAdmin ? "admin" : "board") : "member",
    canManage: admin.isAdmin, // only admins write; board + members are read-only
    unit: {
      id: unit.id,
      unit_number: unit.unit_number,
      status: unit.status,
      mailbox: unit.mailbox ?? null,
      address: unit.address ?? null,
      // The old books' account number is the office's, not a resident's.
      ...(admin.isAdmin ? { account_number: unit.account_number ?? null } : {}),
    },
    occupants: visible(occupants as any),
    pets: visible(pets as any).map((p: any) => withImageTone(p)),
    vehicles: visible(vehicles as any).map((v: any) => withVehicleSpace(v, occupiesNow ? [unitId] : [])),
    // A tenant an owner's report invited shows by name until they join.
    leases: await withInvitedTenants(orgId, visible(leases as any) as Array<{ id: string; tenant?: unknown }>, { withEmail: admin.isAdmin }),
  };
});
