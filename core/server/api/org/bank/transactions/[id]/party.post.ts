/**
 * POST /api/org/bank/transactions/:id/party — { orgId, unit | vendor | neither,
 * remember? } (docs/spec-bank-accounts.md §12): whose payment a bank row is.
 *
 * The unit or vendor is saved on the row itself, so it stays when a name on
 * the list changes or ends. Neither clears it. `remember` also puts the bank's
 * wording on that unit's or vendor's list, so the next one is suggested.
 *
 * It says who a payment is with and nothing more: no charge is paid, and the
 * row's match (deposit, transfer, expense) is untouched. The write is
 * `writeRowParties`, which Past Years' labelling shares.
 * Who: admins and seats with `money:enter`, then the Track module.
 */
import { bankGate, bankOrgId, readBankRows, refuseBank } from "#core/server/utils/bank";
import { partyFrom } from "#core/server/utils/payment-names";
import { writeRowParties } from "#core/server/utils/bank-party";

export default defineEventHandler(async (event) => {
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const body = await readBody(event).catch(() => null);
  const orgId = await bankOrgId(event, body?.orgId);
  const viewer = await bankGate(event, orgId, "canMatch", "Matching a bank row");
  const [row] = id ? await readBankRows("bank_transactions", { filter: { id: { _eq: id }, organization: { _eq: orgId } }, fields: ["id", "name", "merchant", "removed_at"], limit: 1 }) : [];
  if (!row) return refuseBank(404, "not_found");

  const party = body?.unit || body?.vendor ? await partyFrom(orgId, body) : null;
  if (party && row.removed_at) refuseBank(409, "row_removed");
  const { remembered } = await writeRowParties(orgId, viewer.userId, [{ row: { id, name: row.name, merchant: row.merchant }, party, remember: body?.remember === true }]);
  return { party, remembered: remembered[0] ?? null };
});
