/**
 * DELETE /api/org/bank/connections/:id?orgId — disconnect a bank
 * (docs/spec-bank-accounts.md §4, Decided 5).
 *
 * Plaid's `/item/remove` first: Plaid bills each Item while its token is
 * valid, so a failed removal answers 502 and keeps the row (and its secret).
 * Then the row goes, its accounts become `disconnected` (their feed history
 * stays), and `bank_disconnected` is written.
 *
 * Who: admins (`canConnect`), then the Track `bank_feed` module.
 */
import { deleteItem } from "@directus/sdk";
import { clearConnectionCache } from "#core/server/connections/list-cache";
import {
  bankGate, bankOrgId, buildBankDisconnectedEntry, disconnectAccounts, dropPlaidItem, guardBank, readBankAccounts, readSealedBankConnection,
  recordBankEntry, refuseBank, bankRefId,
} from "#core/server/utils/bank";

export default defineEventHandler(async (event) => {
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const orgId = await bankOrgId(event, getQuery(event).orgId);
  await bankGate(event, orgId, "canConnect", "Disconnecting a bank");
  if (!id) refuseBank(404, "not_found");
  const row = await readSealedBankConnection(orgId, id);
  if (!row) refuseBank(404, "not_found");

  const accounts = (await readBankAccounts(orgId)).filter((a) => bankRefId(a.connection) === id);
  await dropPlaidItem(row);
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
  return { deleted: id, recorded };
});
