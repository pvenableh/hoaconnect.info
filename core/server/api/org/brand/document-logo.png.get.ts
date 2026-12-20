/**
 * GET /api/org/brand/document-logo.png?orgId= (docs/plan-branded-documents.md §3.3):
 * the mark a browser-drawn PDF puts on its letterhead, the same PNG the server's
 * documents draw (the logo, else the icon). Members of the community only.
 * `X-Brand-Mark` says which it is, as the two are drawn at different sizes.
 */
import { readItem } from "@directus/sdk";
import { DOCUMENT_BRAND_FIELDS, documentBrand } from "#core/server/utils/document-brand";

export default defineEventHandler(async (event) => {
  const orgId = String(getQuery(event).orgId || "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  await requireMembership(event, orgId);

  const org = await getTypedDirectus().request(readItem("hoa_organizations", orgId, { fields: DOCUMENT_BRAND_FIELDS as any }));
  const brand = await documentBrand(org as Record<string, any>);
  const mark = brand.logo ?? brand.icon;
  if (!mark) throw createError({ statusCode: 404, message: "This community has no logo" });

  setHeader(event, "Content-Type", "image/png");
  setHeader(event, "Cache-Control", "private, max-age=3600");
  setHeader(event, "X-Brand-Mark", brand.logo ? "logo" : "icon");
  return Buffer.from(mark);
});
