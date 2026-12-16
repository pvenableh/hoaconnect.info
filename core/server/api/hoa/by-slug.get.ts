// server/api/hoa/by-slug.get.ts
import { readItems } from "@directus/sdk";
import { publicErrorMessage } from "#core/server/utils/public-error-message";
import type { HoaOrganization } from "#core/types/directus";
import { PUBLIC_ORG_FIELDS, phoneLineSpec, publicPhoneNumber, toPublicOrg } from "../../utils/public-org";

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const slug = query.slug as string;

  if (!slug) {
    throw createError({
      statusCode: 400,
      message: "Slug parameter required",
    });
  }

  try {
    const directus = getTypedDirectus();

    const hoas = await directus.request(
      readItems("hoa_organizations", {
        filter: {
          slug: { _eq: slug },
          status: { _in: ["active", "published"] as string[] as NonNullable<HoaOrganization["status"]>[] },
        },
        // Public, like /api/hoa/find: the same field list, never "*".
        fields: PUBLIC_ORG_FIELDS,
        limit: 1,
      })
    );

    if (!hoas || hoas.length === 0) {
      throw createError({
        statusCode: 404,
        message: "No HOA found for this slug",
      });
    }

    const org = toPublicOrg(hoas[0] as Record<string, any>);
    // The phone number, when the line is on and shown (spec §14.10). A failed read is no number, never a failed answer.
    const { collection, filter, fields } = phoneLineSpec({ slug: { _eq: slug } });
    org.phone_line_number = await directus
      .request(readItems(collection as any, { filter, fields, limit: 1 } as any))
      .then((rows) => publicPhoneNumber(rows))
      .catch(() => null);
    return org;
  } catch (error: any) {
    if (!error?.statusCode) console.error("[by-slug] Directus read failed:", error?.errors?.[0]?.message ?? error?.message ?? error);
    throw createError({
      statusCode: error.statusCode || 500,
      message: publicErrorMessage(error, "Failed to fetch HOA"),
    });
  }
});
