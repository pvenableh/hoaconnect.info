/**
 * GET /api/org/guides/context?orgId= — the few facts about a community that
 * guides and hints are picked by (docs/spec-guides.md §3.1). Any member.
 *
 * A route, not the client's organization read: the new fields carry no member
 * permission, and naming one there would refuse the whole read.
 */
import { readItems } from "@directus/sdk";
import { paymentOptionsOf, setupOf } from "#core/shared/payments/options";
import { paymentRulesOf } from "#core/shared/payments/florida";
import type { GuideOrgContext } from "#core/shared/guides/types";
import { paymentOptionsOn } from "#core/server/utils/payment-options";
import { quickbooksPushOn } from "#core/server/utils/quickbooks";

const OFF: GuideOrgContext = { on: false, setup: "hoa_connect", law: null, recorder: "app", quickbooksPush: false, community: "", system: "" };

export default defineEventHandler(async (event): Promise<GuideOrgContext> => {
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) throw createError({ statusCode: 400, statusMessage: "orgId is required" });
  const { allowed } = await getRoleContextWith(event, orgId, {});
  if (!allowed) throw createError({ statusCode: 403, statusMessage: "Not a member of this community" });
  if (!paymentOptionsOn()) return OFF;

  const rows = (await getTypedDirectus().request(
    readItems("hoa_organizations" as never, {
      filter: { id: { _eq: orgId } } as never,
      fields: ["name", "governing_law", "state", "regime", "payment_setup", "payment_options"] as never,
      limit: 1,
    }),
  )) as unknown as Array<Record<string, unknown>>;
  const org = rows[0] ?? {};
  const options = paymentOptionsOf(org);
  return {
    on: true,
    setup: setupOf(org).setup,
    law: paymentRulesOf(org as never).law,
    recorder: options.offline_recorder,
    quickbooksPush: quickbooksPushOn(),
    community: String(org.name ?? ""),
    system: options.external?.label || "your other system",
  };
});
