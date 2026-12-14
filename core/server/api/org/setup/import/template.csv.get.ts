/**
 * GET /api/org/setup/import/template.csv?orgId= — our homes-and-owners
 * template (docs/spec-payments-onboarding.md §2.2): PayHOA's columns in their
 * order plus the optional ones, with two example rows. Admins.
 */
import { toCsv } from "#core/shared/export/csv";
import { TEMPLATE_EXAMPLES, TEMPLATE_HEADERS } from "#core/shared/units/home-import";
import { requireImporter } from "#core/server/utils/home-import";

export default defineEventHandler(async (event) => {
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  await requireImporter(event, orgId);
  setResponseHeader(event, "Content-Type", "text/csv; charset=utf-8");
  setResponseHeader(event, "Content-Disposition", 'attachment; filename="homes-and-owners.csv"');
  return toCsv(TEMPLATE_HEADERS, TEMPLATE_EXAMPLES.map((row) => TEMPLATE_HEADERS.map((h) => row[h] ?? "")));
});
