/**
 * POST /api/org/payment-names — { orgId, unit | vendor, name, holds_title?,
 * start_date? }: add a name a unit or vendor goes by at the bank
 * (docs/spec-bank-accounts.md §12). A unit or vendor may have several at once.
 *
 * Who: admins and seats with `money:enter`.
 */
import { createItem } from "@directus/sdk";
import { bankOrgId, refuseBank } from "#core/server/utils/bank";
import { PAYMENT_NAME_FIELDS, paymentNameDayFrom, guardNames, paymentNameFrom, namesGate, paymentNameOnList, partyFrom, paymentNameOut, readPaymentNames } from "#core/server/utils/payment-names";

export default defineEventHandler(async (event) => {
  const body = await readBody(event).catch(() => null);
  const orgId = await bankOrgId(event, body?.orgId);
  const viewer = await namesGate(event, orgId, "canMatch");
  const { name, key } = paymentNameFrom(body?.name);
  const start_date = paymentNameDayFrom(body?.start_date) ?? null;
  const party = await partyFrom(orgId, body);
  if (paymentNameOnList(await readPaymentNames(orgId, { key: { _eq: key } }), party, key)) refuseBank(409, "name_taken");

  const made = (await guardNames(() =>
    getTypedDirectus().request(
      createItem(
        "payment_names" as any,
        { organization: orgId, [party.kind]: party.id, name, key, holds_title: party.kind === "unit" && body?.holds_title === true, start_date, added_by: viewer.userId } as any,
        { fields: [...PAYMENT_NAME_FIELDS] } as any,
      ),
    ),
  )) as Record<string, any>;
  return { name: { ...paymentNameOut(made, viewer.who), party } };
});
