/**
 * GET /api/org/money/handoff/bookkeeper.pdf?orgId= — "For your bookkeeper"
 * (docs/spec-guides.md §5). Setups B and C: an admin, or a billing or
 * bookkeeper grant.
 */
import { readItems } from "@directus/sdk";
import { bookkeeperSheet } from "#core/shared/guides/handoff";
import { paymentOptionsOf } from "#core/shared/payments/options";
import { currentLink, readLinks } from "#core/server/quickbooks/oauth";
import { quickbooksPushOn } from "#core/server/utils/quickbooks";
import { handoffContext, sendHandoff } from "#core/server/utils/handoff";

export default defineEventHandler(async (event) => {
  const { orgId, role, org, funds, date, setup } = await handoffContext(event);
  if (!role.areas.billing.canWork && !role.areas.bookkeeper.canWork) {
    throw createError({ statusCode: 403, message: "Admin, billing or bookkeeper access required" });
  }
  if (setup !== "quickbooks_app_bills" && setup !== "quickbooks_bookkeeper_bills") {
    throw createError({ statusCode: 404, message: "This community does not keep its books in QuickBooks." });
  }

  // The accounts exist once writing is set up; before that every line reads "To create".
  let tracking: { classes?: boolean; locations?: boolean } | null = null;
  let map: Array<{ role: any; fundId: string | null; requestType: string | null; qboId: string; qboName: string | null }> = [];
  if (quickbooksPushOn()) {
    const link = currentLink(await readLinks(orgId));
    if (link) {
      tracking = link.tracking ?? null;
      const rows = (await getTypedDirectus().request(
        readItems("quickbooks_account_map" as never, { filter: { link: { _eq: link.id } } as never, fields: ["role", "fund", "request_type", "qbo_id", "qbo_name"] as never, limit: -1 }),
      )) as unknown as Array<Record<string, any>>;
      map = rows.map((r) => ({ role: r.role, fundId: r.fund ? String(r.fund.id ?? r.fund) : null, requestType: r.request_type ?? null, qboId: String(r.qbo_id ?? ""), qboName: r.qbo_name ?? null }));
    }
  }

  const doc = bookkeeperSheet({
    community: String(org.name ?? ""),
    date,
    setup,
    recorder: paymentOptionsOf(org).offline_recorder,
    funds: funds.map((f) => ({ id: String(f.id), name: String(f.name ?? "") })),
    tracking,
    map,
  });
  return sendHandoff(event, doc, org);
});
