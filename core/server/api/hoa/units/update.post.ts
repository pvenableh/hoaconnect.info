import { readItem, updateItem } from "@directus/sdk";
import type { HoaOrganization } from "#core/types/directus";
import { votingWeightInput } from "#core/shared/decisions/weighting";
import { mailboxInput } from "#core/shared/units/mailbox";

/**
 * Update a unit - Admin only
 *
 * `voting_weight` is the unit's percentage interest in the community, as the
 * declaration states it (docs/spec-decisions.md, "Voting weight"): 0 < w ≤ 100
 * with at most four places, or null for none. It is not the owners'
 * `ownership_percentage` on hoa_member_units, which splits a unit's charges
 * among its co-owners.
 */
export default defineEventHandler(async (event) => {
  const body = await readBody(event);
  const { unitId, unit_number, status } = body;
  const weight = votingWeightInput(body?.voting_weight);
  if (weight && "error" in weight) {
    throw createError({ statusCode: 400, message: weight.error });
  }

  if (!unitId) {
    throw createError({
      statusCode: 400,
      message: "Unit ID is required",
    });
  }

  try {
    const directus = getTypedDirectus();

    // Get the unit to find its organization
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

    const organizationId = typeof unit.organization === "string"
      ? unit.organization
      : (unit.organization as HoaOrganization | null)?.id;

    if (!organizationId) {
      throw createError({
        statusCode: 400,
        message: "Unit has no associated organization",
      });
    }

    // Verify admin access
    await requireAdminAccess(event, organizationId);

    // Build update data
    const updateData: Record<string, any> = {};
    if (unit_number !== undefined) updateData.unit_number = unit_number;
    if (status !== undefined) updateData.status = status;
    if (weight && "value" in weight) updateData.voting_weight = weight.value;
    if (body.mailbox !== undefined) updateData.mailbox = mailboxInput(body.mailbox);

    const updatedUnit = await directus.request(
      updateItem("hoa_units", unitId, updateData)
    );

    return {
      success: true,
      unit: updatedUnit,
    };
  } catch (error: any) {
    console.error("Update unit error:", error);
    if (error.statusCode) throw error;
    throw createError({
      statusCode: 400,
      message: error.message || "Failed to update unit",
    });
  }
});
