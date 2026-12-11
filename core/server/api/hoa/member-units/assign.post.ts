import { readItem, readItems, createItem, updateItem } from "@directus/sdk";
import type { HoaOrganization } from "#core/types/directus";
import { normalizeActsAs, normalizeUnitLinkType, isKnownNonResidency, REPRESENTATIVE } from "#core/shared/members/residency";

/**
 * Assign a unit to a member - Admin only
 *
 * Idempotent per (member, unit): re-assigning a unit the member already has
 * UPDATES that link rather than creating a second one. Without this, editing a
 * member twice would leave two rows for the same unit and `residencyFor()`
 * would pick between duplicates.
 *
 * `memberType: "representative"` makes them the owner's representative for this
 * unit, with `representative: { actsAs, authorizedBy, authorizedOn, endsOn,
 * canVote, canManageBilling }`: what they are to the owner (a label), who
 * authorized them and when, the day it ends if any, and whether they may cast
 * the unit's vote and see and pay its charges (each off unless exactly true).
 * Making the link an owner's or a tenant's again clears them all.
 */
export default defineEventHandler(async (event) => {
  const body = await readBody(event);
  const { memberId, unitId, isPrimaryUnit = true, memberType, representative } = body;

  if (!memberId || !unitId) {
    throw createError({
      statusCode: 400,
      message: "Member ID and Unit ID are required",
    });
  }

  // Residency ON THE LINK — "owner of THIS unit", which is the thing
  // `residencyFor()` reads first. Optional: an assignment that says nothing
  // about residency leaves the link's value alone rather than blanking it.
  //
  // ⚠️ Directus does NOT enforce the owner|tenant choices — proved on
  // production, a write of "COMPLETE-GARBAGE" was accepted. This normalization
  // is the only real guard, so a junk value is a 400 rather than a silent write
  // that later decides a mail audience.
  const normalizedMemberType = normalizeUnitLinkType(memberType);
  if (memberType !== undefined && normalizedMemberType === null && !isKnownNonResidency(memberType)) {
    throw createError({
      statusCode: 400,
      message: "memberType must be 'owner', 'tenant' or 'representative'",
    });
  }
  const authority = normalizedMemberType === REPRESENTATIVE ? readAuthority(representative) : null;

  try {
    const directus = getTypedDirectus();

    // Get the member to verify organization
    const member = await directus.request(
      readItem("hoa_members", memberId, {
        fields: ["id", "organization"],
      })
    );

    if (!member) {
      throw createError({
        statusCode: 404,
        message: "Member not found",
      });
    }

    const organizationId = typeof member.organization === "string"
      ? member.organization
      : (member.organization as HoaOrganization | null)?.id;

    if (!organizationId) {
      throw createError({
        statusCode: 400,
        message: "Member has no associated organization",
      });
    }

    // Verify admin access
    await requireAdminAccess(event, organizationId);

    // Verify the unit belongs to the same organization
    const unit = await directus.request(
      readItem("hoa_units", unitId, {
        fields: ["id", "organization"],
      })
    );

    if (!unit) {
      throw createError({
        statusCode: 404,
        message: "Unit not found",
      });
    }

    const unitOrgId = typeof unit.organization === "string"
      ? unit.organization
      : (unit.organization as HoaOrganization | null)?.id;

    if (unitOrgId !== organizationId) {
      throw createError({
        statusCode: 400,
        message: "Unit does not belong to the same organization as the member",
      });
    }

    // Existing links for this member — needed both to avoid duplicating this
    // unit and to demote whatever was primary before.
    const existingLinks = await directus.request(
      readItems("hoa_member_units", {
        filter: { member_id: { _eq: memberId } },
        fields: ["id", "unit_id", "is_primary_unit", "member_type"],
        limit: -1,
      })
    );

    const linkUnitId = (l: any) =>
      typeof l.unit_id === "string" ? l.unit_id : l.unit_id?.id;
    const existing = (existingLinks as any[]).find((l) => linkUnitId(l) === unitId);

    // Only one link can be the primary. Demote the others BEFORE writing this
    // one, so a failure leaves the member with no primary rather than two.
    if (isPrimaryUnit) {
      for (const link of existingLinks as any[]) {
        if (link.id !== existing?.id && link.is_primary_unit) {
          await directus.request(
            updateItem("hoa_member_units", link.id, { is_primary_unit: false })
          );
        }
      }
    }

    // An owner's or tenant's link carries no authority, so one that was a
    // representative's loses it, end date included: that was the day it ended.
    const wasRepresentative = existing?.member_type === REPRESENTATIVE;
    const authorityFields =
      authority ??
      (wasRepresentative && normalizedMemberType !== null
        ? { can_vote: false, can_manage_billing: false, acts_as: null, authorized_by: null, authorized_on: null, end_date: null }
        : {});

    const assignment = existing
      ? await directus.request(
          updateItem("hoa_member_units", existing.id, {
            is_primary_unit: isPrimaryUnit,
            ...(normalizedMemberType !== null ? { member_type: normalizedMemberType } : {}),
            ...authorityFields,
          })
        )
      : await directus.request(
          createItem("hoa_member_units", {
            member_id: memberId,
            unit_id: unitId,
            is_primary_unit: isPrimaryUnit,
            member_type: normalizedMemberType,
            ...authorityFields,
            status: "published",
          })
        );

    return {
      success: true,
      assignment,
    };
  } catch (error: any) {
    console.error("Assign unit error:", error);
    if (error.statusCode) throw error;
    throw createError({
      statusCode: 400,
      message: error.message || "Failed to assign unit to member",
    });
  }
});

/** The authority an admin recorded for a representative. 400 for a date that is not a day. */
function readAuthority(raw: any) {
  const day = (v: unknown, what: string): string | null => {
    if (v == null || v === "") return null;
    const s = String(v).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) {
      throw createError({ statusCode: 400, message: `${what} must be a date` });
    }
    return s;
  };
  const by = typeof raw?.authorizedBy === "string" ? raw.authorizedBy.trim().slice(0, 255) : "";
  return {
    can_vote: raw?.canVote === true,
    can_manage_billing: raw?.canManageBilling === true,
    acts_as: normalizeActsAs(raw?.actsAs),
    authorized_by: by || null,
    authorized_on: day(raw?.authorizedOn, "The day they were authorized"),
    end_date: day(raw?.endsOn, "The end date"),
  };
}
