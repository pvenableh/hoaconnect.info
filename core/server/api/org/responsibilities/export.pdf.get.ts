/**
 * GET /api/org/responsibilities/export.pdf?orgId=&asOf= — the register as the
 * document handed to the board: grouped by category, Job · Who · Cadence ·
 * Basis · Last verified, an empty Who as an empty cell, the as-of date in the
 * header, on the community's letterhead. Editors and the board.
 */
import { readItem } from "@directus/sdk";
import { requireOrgParam, requireResponsibilitiesRead } from "#core/server/utils/responsibility-access";
import { asOfParam, loadRegister } from "#core/server/utils/responsibilities";
import { renderRegisterPdf } from "#core/server/utils/register-pdf";
import { DOCUMENT_BRAND_FIELDS, documentBrand } from "#core/server/utils/document-brand";
import { registerPdfDoc } from "#core/shared/responsibilities/views";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const orgId = requireOrgParam(getQuery(event).orgId);
  await requireResponsibilitiesRead(event, orgId);
  const asOf = asOfParam(event);
  const [rows, org] = await Promise.all([
    loadRegister(orgId, asOf),
    getTypedDirectus()
      .request(readItem("hoa_organizations", orgId, { fields: [...DOCUMENT_BRAND_FIELDS] as any }))
      .catch(() => null),
  ]);
  if (!org) throw createError({ statusCode: 404, message: "Community not found" });
  const brand = await documentBrand(org as Record<string, any>);
  const doc = registerPdfDoc(rows, asOf, brand.name, new Date().toISOString());
  const pdf = await renderRegisterPdf(doc, brand);
  setHeader(event, "Content-Type", "application/pdf");
  setHeader(event, "Content-Disposition", `attachment; filename="${doc.filename}"`);
  setHeader(event, "Cache-Control", "private, no-store");
  return pdf;
});
