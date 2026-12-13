/**
 * GET /api/org/money/collection-rules?orgId — the late fee, interest and apply
 * order on file, for the Payment Settings card (docs/spec-payments-desk.md
 * §19.6). Admin only, as the PATCH. Read with the server token: the 4.1 apply
 * left the HOA Admin policy without read on some of these fields
 * (late_fee_percent, interest_*), so the card read them as unset and a save
 * from it turned interest off (4.6).
 */
import { readItems } from "@directus/sdk";
import { COLLECTION_RULE_SETTINGS } from "#core/shared/billing/collection-rules";
import { rateHistoryOf } from "#core/shared/billing/interest";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  await requireAdminAccess(event, orgId);
  await requireModule(event, orgId, "payments");

  const [org] = ((await getTypedDirectus().request(
    readItems("hoa_organizations" as never, { filter: { id: { _eq: orgId } } as never, fields: [...COLLECTION_RULE_SETTINGS, "interest_rate_history"] as never, limit: 1 })
  )) ?? []) as any[];
  if (!org) throw createError({ statusCode: 404, message: "Community not found." });
  const out: Record<string, unknown> = {};
  for (const f of COLLECTION_RULE_SETTINGS) out[f] = org[f] ?? null;
  return { ...out, interest_rate_history: rateHistoryOf(org.interest_rate_history) };
});
