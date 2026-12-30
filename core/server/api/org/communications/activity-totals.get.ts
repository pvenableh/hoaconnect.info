/**
 * GET /api/org/communications/activity-totals?orgId= — the Activity page's totals,
 * counted in Directus by people (docs/email-composer-tracking-plan.md, H4).
 *
 * Two grouped reads, one after another (Directus reads queue, ~40ms each): the events
 * by kind with their distinct addresses, and "No result yet" (recipient rows still
 * `unknown`) by distinct member. A read that fails marks its own part `failed`; it never
 * becomes a zero. Nothing here depends on the page of events the screen has loaded.
 */
import { aggregate } from "@directus/sdk";
import { requireOrgId } from "#core/server/utils/area-reads";
import { numberOf, totalsFromGroups, type ActivityTotalsResult } from "#core/shared/email/activity-totals";

export default defineEventHandler(async (event): Promise<ActivityTotalsResult> => {
  await requireUserSession(event);
  const orgId = requireOrgId(getQuery(event).orgId);
  await requireAreaWork(event, orgId, "communications");

  const directus = getTypedDirectus();
  const result: ActivityTotalsResult = { totals: null, noResult: null, failed: { totals: false, noResult: false } };

  try {
    const groups = (await directus.request(
      aggregate(
        "hoa_email_activity" as any,
        {
          aggregate: { count: "*", countDistinct: ["email"] },
          groupBy: ["event"],
          query: { filter: { organization: { _eq: orgId } }, limit: -1 },
        } as any
      )
    )) as any[];
    result.totals = totalsFromGroups(groups ?? []);
  } catch (error) {
    console.error("Activity totals failed:", error);
    result.failed.totals = true;
  }

  try {
    const rows = (await directus.request(
      aggregate(
        "hoa_email_recipients" as any,
        {
          aggregate: { countDistinct: ["member"] },
          query: { filter: { _and: [{ email: { organization: { _eq: orgId } } }, { status: { _eq: "unknown" } }] } },
        } as any
      )
    )) as any[];
    result.noResult = numberOf(rows?.[0]?.countDistinct);
  } catch (error) {
    console.error("Activity 'no result yet' failed:", error);
    result.failed.noResult = true;
  }

  return result;
});
