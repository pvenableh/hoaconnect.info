/**
 * PATCH /api/org/payment-names/:id — { orgId, action, … }
 * (docs/spec-bank-accounts.md §12).
 *
 *   change    { name, on }  the name changed: the old one ends that day and
 *                           stays on the list, a new one starts
 *   correct   { name }      it was typed wrong: fixed in place, no history
 *   end       { on }        no longer used after that day
 *   reopen                  put an ended name back
 *   details   { holds_title?, start_date? }
 *
 * There is no delete. No action touches a bank row: past payments keep the
 * unit or vendor a person confirmed on them.
 * Who: admins and seats with `money:enter`.
 */
import { createItem, updateItem } from "@directus/sdk";
import { bankOrgId, refuseBank } from "#core/server/utils/bank";
import { paymentNameDayFrom, guardNames, paymentNameFrom, namesGate, paymentNameOnList, partyOf, readPaymentNames } from "#core/server/utils/payment-names";

export default defineEventHandler(async (event) => {
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const body = await readBody(event).catch(() => null);
  const orgId = await bankOrgId(event, body?.orgId);
  const viewer = await namesGate(event, orgId, "canMatch");
  const all = await readPaymentNames(orgId);
  const row = all.find((n) => String(n.id) === id);
  const party = row && partyOf(row);
  if (!row || !party) return refuseBank(404, "not_found");

  const d = getTypedDirectus();
  const update = (data: Record<string, unknown>) => guardNames(() => d.request(updateItem("payment_names" as any, id, data as any, { fields: ["id"] } as any)));
  const start = row.start_date ? String(row.start_date).slice(0, 10) : null;
  const end = row.end_date ? String(row.end_date).slice(0, 10) : null;
  /** The last day: required, and not before the first. */
  const lastDay = () => {
    const on = paymentNameDayFrom(body?.on);
    if (!on || (start && on < start)) refuseBank(400, "bad_day");
    return on as string;
  };
  const ended = (on: string) => ({ end_date: on, ended_by: viewer.userId, ended_at: new Date().toISOString() });

  switch (body?.action) {
    case "change": {
      if (end) refuseBank(409, "name_ended");
      const next = paymentNameFrom(body?.name);
      const on = lastDay();
      if (next.key === row.key || paymentNameOnList(all, party, next.key)) refuseBank(409, "name_taken");
      // The new name first: if the second write fails both are current, and neither is lost.
      await guardNames(() =>
        d.request(
          createItem(
            "payment_names" as any,
            { organization: orgId, [party.kind]: party.id, ...next, holds_title: row.holds_title === true, start_date: on, added_by: viewer.userId } as any,
            { fields: ["id"] } as any,
          ),
        ),
      );
      await update(ended(on));
      break;
    }
    case "correct": {
      const next = paymentNameFrom(body?.name);
      if (!end && paymentNameOnList(all, party, next.key, id)) refuseBank(409, "name_taken");
      await update(next);
      break;
    }
    case "end":
      if (end) refuseBank(409, "name_ended");
      await update(ended(lastDay()));
      break;
    case "reopen":
      if (paymentNameOnList(all, party, String(row.key), id)) refuseBank(409, "name_taken");
      await update({ end_date: null, ended_by: null, ended_at: null });
      break;
    case "details": {
      const data: Record<string, unknown> = {};
      if (typeof body.holds_title === "boolean" && party.kind === "unit") data.holds_title = body.holds_title;
      const from = paymentNameDayFrom(body.start_date);
      if (from !== undefined) {
        if (from && end && from > end) refuseBank(400, "bad_day");
        data.start_date = from;
      }
      if (!Object.keys(data).length) refuseBank(400, "nothing_to_change");
      await update(data);
      break;
    }
    default:
      refuseBank(400, "bad_action");
  }
  return { ok: true };
});
