import { createItems, readItems } from "@directus/sdk";
import { checkUnitRows, parseUnitStatus, MAX_BULK_UNITS } from "#core/shared/units/bulk-units";

/**
 * Create many units at once — admin of that community only
 * (docs/plan-operate-first-ux.md Session 4).
 *
 * Body: `{ organizationId, units: [{ line?, unit_number, status?, voting_weight? }] }`.
 * `voting_weight` is the unit's percentage interest (docs/spec-decisions.md,
 * "Voting weight"), checked as units/update checks it; never an owner's
 * ownership %.
 * The rows are checked again here with the sheet's own function against the
 * community's units as they are now, and every valid row goes in ONE create:
 * Directus serializes writes, so a loop would cost a round trip per unit.
 * Answers per row: created (with its id) or skipped, with the reason.
 */
export default defineEventHandler(async (event) => {
  const body = await readBody(event);
  const organizationId = body?.organizationId;
  const input = Array.isArray(body?.units) ? body.units : null;

  if (!organizationId) throw createError({ statusCode: 400, message: "Organization ID is required" });
  if (!input || input.length === 0) throw createError({ statusCode: 400, message: "No units to add" });
  if (input.length > MAX_BULK_UNITS) {
    throw createError({ statusCode: 400, message: `Add at most ${MAX_BULK_UNITS} units at a time` });
  }

  await requireAdminAccess(event, organizationId);

  const directus = getTypedDirectus();
  const existing = (await directus.request(
    readItems("hoa_units", {
      filter: { organization: { _eq: organizationId } },
      fields: ["unit_number"],
      limit: -1,
    })
  )) as { unit_number: string | null }[];

  const rows = checkUnitRows(
    input.map((u: any, i: number) => ({
      line: Number.isInteger(u?.line) ? u.line : i + 1,
      unit_number: String(u?.unit_number ?? ""),
      status: parseUnitStatus(u?.status),
      voting_weight: u?.voting_weight,
    })),
    (existing || []).map((u) => String(u.unit_number ?? ""))
  );

  const valid = rows.filter((r) => !r.error);
  let created: { id: string; unit_number: string | null }[] = [];
  if (valid.length) {
    try {
      created = (await directus.request(
        createItems(
          "hoa_units",
          valid.map((r) => ({
            organization: organizationId,
            unit_number: r.unit_number,
            status: r.status,
            sort: 0,
            ...(r.voting_weight !== null ? { voting_weight: r.voting_weight } : {}),
          }))
        )
      )) as any[];
    } catch (error: any) {
      console.error("Bulk create units error:", error);
      throw createError({ statusCode: error?.statusCode || 400, message: error?.message || "Failed to add units" });
    }
  }
  const idByNumber = new Map((created || []).map((c) => [String(c.unit_number ?? ""), String(c.id)]));

  return {
    success: true,
    created: valid.length,
    skipped: rows.length - valid.length,
    results: rows.map((r) => ({
      line: r.line,
      unit_number: r.unit_number,
      status: r.status,
      id: r.error ? null : idByNumber.get(r.unit_number) ?? null,
      error: r.error,
    })),
  };
});
