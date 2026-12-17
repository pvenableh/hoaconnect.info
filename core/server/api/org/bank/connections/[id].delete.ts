/**
 * DELETE /api/org/bank/connections/:id?orgId[&forget=true] — disconnect a
 * bank (docs/spec-bank-accounts.md §4, Decided 5; spec-bank-feed-stripe §7).
 *
 * The provider first (`dropBankItem`): it bills while the link is alive, so a
 * failed removal answers 502 and keeps the row (and its secret). With
 * `forget`, for a row whose secret no longer opens (409 `can_disconnect`
 * otherwise), there is nothing to call with: Stripe's accounts are still
 * disconnected by id where a platform key reaches them, and the answer says
 * the bank may keep billing. Then the row goes, its accounts become `disconnected` (their feed history
 * stays), and `bank_disconnected` is written.
 *
 * Who: admins (`canConnect`), then the Track `bank_feed` module.
 */
import { deleteItem } from "@directus/sdk";
import { clearConnectionCache } from "#core/server/connections/list-cache";
import { forgetFcAccounts } from "#core/server/bank/stripe-connect";
import {
  bankGate, bankOrgId, buildBankDisconnectedEntry, disconnectAccounts, dropBankItem, guardBank, readBankAccounts, readSealedBankConnection,
  recordBankEntry, refuseBank, bankRefId, secretOpens,
} from "#core/server/utils/bank";

export default defineEventHandler(async (event) => {
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const orgId = await bankOrgId(event, getQuery(event).orgId);
  await bankGate(event, orgId, "canConnect", "Disconnecting a bank");
  if (!id) refuseBank(404, "not_found");
  const row = await readSealedBankConnection(orgId, id);
  if (!row) refuseBank(404, "not_found");

  const accounts = (await readBankAccounts(orgId)).filter((a) => bankRefId(a.connection) === id);
  const forget = String(getQuery(event).forget ?? "") === "true";
  if (!forget) await dropBankItem(row);
  else if (secretOpens(row)) refuseBank(409, "can_disconnect");
  else if (row.provider === "stripe_fc") await forgetFcAccounts(accounts.map((a) => a.external_id));
  await guardBank(() => getTypedDirectus().request(deleteItem("hoa_connections" as any, id)));
  clearConnectionCache([id]);
  try {
    await disconnectAccounts(accounts.map((a) => a.id));
  } catch (e) {
    console.error(`[bank] ${id}: accounts not marked disconnected:`, (e as Error)?.message ?? e);
  }

  const recorded = await recordBankEntry(
    buildBankDisconnectedEntry({
      organizationId: orgId,
      institution: row.label || "The bank",
      actor: await ledgerActorFor(orgId, (await requireUserSession(event)).user as Record<string, any>),
      occurredAt: new Date().toISOString(),
    })
  );
  return { deleted: id, recorded, ...(forget ? { forgotten: true, mayStillBill: true } : {}) };
});
