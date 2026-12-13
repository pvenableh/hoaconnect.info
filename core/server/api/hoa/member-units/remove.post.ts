import { readItem, readItems, deleteItem } from "@directus/sdk";

/**
 * Remove a unit assignment from a member - Admin only. For a link made by
 * mistake: one with money history (a charge billed to that member on that
 * home) is refused, 409; End Ownership keeps it (spec-payments-desk §17.3).
 */
export default defineEventHandler(async (event) => {
  const body = await readBody(event);
  const { assignmentId } = body;

  if (!assignmentId) {
    throw createError({
      statusCode: 400,
      message: "Assignment ID is required",
    });
  }

  try {
    const directus = getTypedDirectus();

    // Get the assignment to find the member and verify organization
    const assignment = await directus.request(
      readItem("hoa_member_units", assignmentId, {
        // Dotted paths, which the typed SDK rejects but Directus (and the test double) read.
        fields: ["id", "unit_id", "member_id.id", "member_id.organization"] as any,
      })
    );

    if (!assignment) {
      throw createError({
        statusCode: 404,
        message: "Assignment not found",
      });
    }

    const member = assignment.member_id as any;
    if (!member) {
      throw createError({
        statusCode: 400,
        message: "Assignment has no associated member",
      });
    }

    const organizationId = typeof member.organization === "string"
      ? member.organization
      : member.organization?.id;

    if (!organizationId) {
      throw createError({
        statusCode: 400,
        message: "Member has no associated organization",
      });
    }

    // Verify admin access
    await requireAdminAccess(event, organizationId);

    const unit = (assignment as any).unit_id;
    const unitId = typeof unit === "object" ? unit?.id : unit;
    if (unitId) {
      const history = await directus.request(
        readItems("payment_requests", {
          filter: { organization: { _eq: organizationId }, member: { _eq: member.id }, unit: { _eq: unitId } } as any,
          fields: ["id"],
          limit: 1,
        })
      );
      if (history?.length) {
        throw createError({ statusCode: 409, message: "This owner has charges on this home. End the ownership instead." });
      }
    }

    await directus.request(deleteItem("hoa_member_units", assignmentId));

    return {
      success: true,
      message: "Unit assignment removed successfully",
    };
  } catch (error: any) {
    console.error("Remove unit assignment error:", error);
    if (error.statusCode) throw error;
    throw createError({
      statusCode: 400,
      message: error.message || "Failed to remove unit assignment",
    });
  }
});
