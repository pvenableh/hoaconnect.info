import { readItem, readItems, updateItem } from "@directus/sdk";
import type { HoaOrganization } from "#core/types/directus";
import { votingWeightInput } from "#core/shared/decisions/weighting";
import { mailboxInput } from "#core/shared/units/mailbox";
import { unitAddressInput } from "#core/shared/units/home-import";
import { assertUnchanged, noteSave } from "#core/server/utils/assert-unchanged";

/**
 * Update a unit - Admin only
 *
 * `voting_weight` is the unit's percentage interest in the community, as the
 * declaration states it (docs/spec-decisions.md, "Voting weight"): 0 < w ≤ 100
 * with at most four places, or null for none. It is not the owners'
 * `ownership_percentage` on hoa_member_units, which splits a unit's charges
 * among its co-owners.
 *
 * `address` ({ line1, line2, city, state, zip }) and `account_number` (60 at
 * most, one home per number in a community) are written only by the app's
 * routes (spec-payments-onboarding §9).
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

    // The save-time check (plan §3.2): the editor sends the date_updated it loaded.
    await assertUnchanged("hoa_units", unitId, body?.expect && typeof body.expect === "object" ? body.expect : null);

    // Build update data
    const updateData: Record<string, any> = {};
    if (unit_number !== undefined) updateData.unit_number = unit_number;
    if (status !== undefined) updateData.status = status;
    if (weight && "value" in weight) updateData.voting_weight = weight.value;
    if (body.mailbox !== undefined) updateData.mailbox = mailboxInput(body.mailbox);
    if (body.address !== undefined) updateData.address = unitAddressInput(body.address);
    if (body.account_number !== undefined) {
      const account = String(body.account_number ?? "").trim();
      if (account.length > 60) throw createError({ statusCode: 400, message: "Account number is longer than 60 characters." });
      if (account) {
        const others = (await directus.request(
          readItems("hoa_units", {
            filter: { organization: { _eq: organizationId }, account_number: { _nnull: true } },
            fields: ["id", "unit_number", "account_number"],
            limit: -1,
          })
        )) as any[];
        const holder = others.find((u) => u.id !== unitId && String(u.account_number).trim().toLowerCase() === account.toLowerCase());
        if (holder) throw createError({ statusCode: 409, message: `Account ${account} already belongs to Unit ${holder.unit_number}.` });
      }
      updateData.account_number = account || null;
    }

    const updatedUnit = await directus.request(
      updateItem("hoa_units", unitId, updateData)
    );
    await noteSave(event, organizationId, "hoa_units", unitId);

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
