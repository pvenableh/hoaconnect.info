/**
 * POST /api/org/quickbooks/choices — { orgId, bills?: "app" | "quickbooks",
 * records?: "app" | "bookkeeper" } (spec-quickbooks-push §7.1). Admin.
 *
 * The link's mode and recorder, and the community's setup and options, move
 * together. Rows already copied or written stay as they are.
 */
import { readItems, updateItem } from "@directus/sdk";
import { paymentOptionsOf } from "#core/shared/payments/options";
import { buildQuickbooksOwnerChangedEntry } from "#core/shared/ledger/entries";
import { paymentOptionsOn } from "#core/server/utils/payment-options";
import { syncQuickbooksLeadFlag } from "#core/server/utils/quickbooks";
import { recordQuickbooksEntry } from "#core/server/quickbooks/oauth";
import { pushGate, refuseSetup } from "#core/server/quickbooks/setup";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const { orgId, link } = await pushGate(event, raw?.orgId, "canChoose", "Choosing who does what");
  const bills = raw?.bills;
  const records = raw?.records;
  if (bills !== undefined && bills !== "app" && bills !== "quickbooks") refuseSetup(400, "bad_choice", "Choose who sends bills.");
  if (records !== undefined && records !== "app" && records !== "bookkeeper") refuseSetup(400, "bad_choice", "Choose who records payments.");

  const mode = bills === undefined ? link.mode : bills === "app" ? "app_leads" : "quickbooks_leads";
  const recorder = records ?? link.offline_recorder ?? "app";
  const billsChanged = mode !== link.mode;
  const recordsChanged = recorder !== (link.offline_recorder ?? "app");
  if (!billsChanged && !recordsChanged) return { changed: false };

  const busy = (await getTypedDirectus().request(
    readItems("quickbooks_outbox" as any, { filter: { link: { _eq: link.id }, status: { _in: ["sending", "unknown"] } }, fields: ["id"], limit: 1 } as any)
  )) as unknown[];
  if (busy?.length) refuseSetup(409, "writing_now", "Something is being written to QuickBooks right now. Try again in a few minutes.");

  await getTypedDirectus().request(updateItem("quickbooks_links" as any, link.id, { mode, offline_recorder: recorder } as any, { fields: ["id"] } as any));
  if (paymentOptionsOn()) {
    const rows = (await getTypedDirectus().request(
      readItems("hoa_organizations" as any, { filter: { id: { _eq: orgId } }, fields: ["payment_options"], limit: 1 } as any)
    )) as Array<Record<string, any>>;
    await getTypedDirectus().request(
      updateItem(
        "hoa_organizations" as any,
        orgId,
        { payment_setup: mode === "app_leads" ? "quickbooks_app_bills" : "quickbooks_bookkeeper_bills", payment_options: { ...paymentOptionsOf(rows?.[0]), offline_recorder: recorder } } as any,
        { fields: ["id"] } as any
      )
    );
  }
  await syncQuickbooksLeadFlag(orgId);

  const session = await requireUserSession(event);
  const actor = await ledgerActorFor(orgId, session.user as Record<string, any>);
  const occurredAt = new Date().toISOString();
  if (billsChanged) await recordQuickbooksEntry(buildQuickbooksOwnerChangedEntry({ organizationId: orgId, what: "bills", to: mode === "app_leads" ? "app" : "quickbooks", actor, occurredAt }));
  if (recordsChanged) await recordQuickbooksEntry(buildQuickbooksOwnerChangedEntry({ organizationId: orgId, what: "payments", to: recorder === "app" ? "app" : "quickbooks", actor, occurredAt }));
  return { changed: true };
});
