/**
 * GET /api/org/settings/governing-law?orgId= — the law fields the picker, the
 * late fees card and the transfer sheet read (docs/spec-fund-routing.md §3).
 * Admin only. Read on the app's token: the HOA Admin policy lists the fields it
 * may read, and the law fields are written only by routes.
 */
import { readItems } from "@directus/sdk";
import { liveFieldsOf } from "#core/server/utils/directus-graphql";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  await requireAdminAccess(event, orgId);

  const [org] = ((await getTypedDirectus().request(
    readItems("hoa_organizations" as never, {
      filter: { id: { _eq: orgId } } as never,
      fields: ["state", "regime", "governing_statute", ...liveFieldsOf("hoa_organizations", ["governing_law", "governing_law_detail"])] as never,
      limit: 1,
    })
  )) ?? []) as any[];
  if (!org) throw createError({ statusCode: 404, message: "Community not found." });
  return {
    state: org.state ?? null,
    regime: org.regime ?? null,
    governing_statute: org.governing_statute ?? null,
    governing_law: org.governing_law ?? null,
    governing_law_detail: org.governing_law_detail ?? null,
  };
});
