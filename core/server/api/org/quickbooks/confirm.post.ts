/**
 * POST /api/org/quickbooks/confirm — { orgId } (spec-quickbooks-push §7).
 *
 * "Yes, that is our company": the link leaves `confirming` and the first copy
 * may start. Who bills follows the setup chosen on Ways to pay, and who records
 * offline payments follows the payment options. Who: `canConnect`.
 */
import { readItems, updateItem } from "@directus/sdk";
import { paymentOptionsOf, setupOf } from "#core/shared/payments/options";
import { paymentOptionsOn } from "#core/server/utils/payment-options";
import { syncQuickbooksLeadFlag } from "#core/server/utils/quickbooks";
import { qboConnectedEntry, recordQuickbooksEntry } from "#core/server/quickbooks/oauth";
import { pushGate, refuseSetup, withCompany } from "#core/server/quickbooks/setup";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const { orgId, link } = await pushGate(event, raw?.orgId, "canConnect", "Connecting QuickBooks");
  if (link.status !== "confirming") refuseSetup(409, "not_confirming", "There is nothing waiting to be confirmed.");

  let mode = "quickbooks_leads";
  let recorder = "app";
  if (paymentOptionsOn()) {
    const rows = (await getTypedDirectus().request(
      readItems("hoa_organizations" as any, { filter: { id: { _eq: orgId } }, fields: ["payment_setup", "payment_options"], limit: 1 } as any)
    )) as Array<Record<string, any>>;
    if (setupOf(rows?.[0]).setup === "quickbooks_app_bills") mode = "app_leads";
    recorder = paymentOptionsOf(rows?.[0]).offline_recorder === "bookkeeper" ? "bookkeeper" : "app";
  }
  // What the company tracks (classes, locations). Not knowing is no reason to stop.
  const tracking = await withCompany(orgId, link, async (a) => (await a.push?.preferences()) ?? null).catch(() => null);

  await getTypedDirectus().request(
    updateItem("quickbooks_links" as any, link.id, { status: "backfilling", mode, offline_recorder: recorder, tracking } as any, { fields: ["id"] } as any)
  );
  await syncQuickbooksLeadFlag(orgId);
  const session = await requireUserSession(event);
  const recorded = await recordQuickbooksEntry(
    qboConnectedEntry({
      organizationId: orgId,
      company: String(link.company_name ?? "QuickBooks"),
      actor: await ledgerActorFor(orgId, session.user as Record<string, any>),
      occurredAt: new Date().toISOString(),
    })
  );
  return { confirmed: link.id as string, mode, recorded };
});
