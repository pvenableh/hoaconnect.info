/**
 * GET /api/org/money/my-charges/[id]/quickbooks-link?orgId (spec-quickbooks-push §8).
 *
 * QuickBooks' own pay link for a copied invoice of the caller's: setup C, with
 * the method switched on. Asked each time, never stored. 404 when there is none.
 */
import { paymentOptionsOf } from "#core/shared/payments/options";
import { chargeDetailFilter } from "#core/shared/billing/charge-detail";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { paymentOptionsOn } from "#core/server/utils/payment-options";
import { currentLink, readLinks } from "#core/server/quickbooks/oauth";
import { requirePushOn, withCompany } from "#core/server/quickbooks/setup";

const none = () => createError({ statusCode: 404, statusMessage: "QuickBooks has no pay link for this bill.", data: { reason: "no_link" } });

export default defineEventHandler(async (event) => {
  requirePushOn();
  const { userId } = await requireAuthenticatedUser(event);
  const orgId = String(getQuery(event).orgId || "");
  const id = String(getRouterParam(event, "id") || "");
  if (!orgId || !id) throw createError({ statusCode: 400, message: "orgId and a charge id are required" });
  await requireMembership(event, orgId);
  await requireModule(event, orgId, "payments");
  if (!paymentOptionsOn()) throw none();

  const { charges, orgs } = (await readItemsBatch({
    charges: { collection: "payment_requests", filter: chargeDetailFilter(orgId, String(userId), id), fields: ["id", "qbo_id", "status"], sort: ["date_created"], limit: 50 },
    orgs: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["payment_options"], limit: 1 },
  })) as Record<string, any[]>;
  const charge = (charges ?? []).find((c) => String(c.id) === id);
  if (!charge?.qbo_id || charge.status === "canceled" || !paymentOptionsOf(orgs?.[0]).methods.quickbooks_link) throw none();
  const link = currentLink(await readLinks(orgId));
  if (!link || link.mode !== "quickbooks_leads" || link.status === "confirming") throw none();
  const url = await withCompany(orgId, link, async (a) => (await a.push?.invoiceLink(String(charge.qbo_id))) ?? null);
  if (!url) throw none();
  return { url };
});
