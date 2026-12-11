/**
 * POST /api/org/bank/transactions/:id/party — { orgId, unit | vendor | neither,
 * remember? } (docs/spec-bank-accounts.md §12): whose payment a bank row is.
 *
 * The unit or vendor is saved on the row itself, so it stays when a name on
 * the list changes or ends. Neither clears it. `remember` also puts the bank's
 * wording on that unit's or vendor's list, so the next one is suggested.
 *
 * It says who a payment is with and nothing more: no charge is paid, and the
 * row's match (deposit, transfer, expense) is untouched.
 * Who: admins and seats with `money:enter`, then the Track module.
 */
import { createItem, updateItem } from "@directus/sdk";
import { bankGate, bankOrgId, readBankRows, refuseBank } from "#core/server/utils/bank";
import { guardNames, paymentNameOnList, partyFrom, readPaymentNames } from "#core/server/utils/payment-names";
import { nameKey, payeeOf } from "#core/shared/bank/payment-names";

export default defineEventHandler(async (event) => {
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const body = await readBody(event).catch(() => null);
  const orgId = await bankOrgId(event, body?.orgId);
  const viewer = await bankGate(event, orgId, "canMatch", "Matching a bank row");
  const [row] = id ? await readBankRows("bank_transactions", { filter: { id: { _eq: id }, organization: { _eq: orgId } }, fields: ["id", "name", "merchant", "removed_at"], limit: 1 }) : [];
  if (!row) return refuseBank(404, "not_found");

  const party = body?.unit || body?.vendor ? await partyFrom(orgId, body) : null;
  if (party && row.removed_at) refuseBank(409, "row_removed");
  const d = getTypedDirectus();
  await guardNames(() =>
    d.request(
      updateItem(
        "bank_transactions" as any,
        id,
        {
          unit: party?.kind === "unit" ? party.id : null,
          vendor: party?.kind === "vendor" ? party.id : null,
          party_by: party ? viewer.userId : null,
          party_at: party ? new Date().toISOString() : null,
        } as any,
        { fields: ["id"] } as any,
      ),
    ),
  );

  let remembered: string | null = null;
  const name = payeeOf(row.name) ?? payeeOf(row.merchant);
  if (party && name && body?.remember === true) {
    const key = nameKey(name);
    if (!paymentNameOnList(await readPaymentNames(orgId, { key: { _eq: key } }), party, key)) {
      await guardNames(() => d.request(createItem("payment_names" as any, { organization: orgId, [party.kind]: party.id, name, key, holds_title: false, added_by: viewer.userId } as any, { fields: ["id"] } as any)));
      remembered = name;
    }
  }
  return { party, remembered };
});
