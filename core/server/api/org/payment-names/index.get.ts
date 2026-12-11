/**
 * GET /api/org/payment-names?orgId&unit&choices — the names a community's
 * units and vendors go by at the bank, current and ended
 * (docs/spec-bank-accounts.md §12).
 *
 *   unit      only that unit's names
 *   choices   `1` adds the units and active vendors a name can be put on
 *
 * Who: admins and board seats (`money:read`). 409 before the schema.
 */
import { readItems } from "@directus/sdk";
import { bankOrgId } from "#core/server/utils/bank";
import { namesGate, paymentNameOut, readPaymentNames, partyUnitLabel, partyVendorLabel } from "#core/server/utils/payment-names";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const orgId = await bankOrgId(event, q.orgId);
  const viewer = await namesGate(event, orgId, "canReadFeed");
  const unit = typeof q.unit === "string" ? q.unit.trim() : "";
  const names = (await readPaymentNames(orgId, unit ? { unit: { _eq: unit } } : {})).map((n) => paymentNameOut(n, viewer.who));

  let choices: Array<{ value: string; label: string }> | undefined;
  if (q.choices === "1") {
    const d = getTypedDirectus();
    const org = { organization: { _eq: orgId }, status: { _eq: "active" } };
    const [units, vendors] = (await Promise.all([
      d.request(readItems("hoa_units" as any, { filter: org, fields: ["id", "unit_number"], limit: -1 } as any)),
      d.request(readItems("hoa_vendors" as any, { filter: org, fields: ["id", "company", "name"], limit: -1 } as any)),
    ])) as Array<Array<Record<string, any>>>;
    const byLabel = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label, undefined, { numeric: true });
    choices = [
      ...(units ?? []).map((u) => ({ value: `unit:${u.id}`, label: partyUnitLabel(u) })).sort(byLabel),
      ...(vendors ?? []).map((v) => ({ value: `vendor:${v.id}`, label: partyVendorLabel(v) })).sort(byLabel),
    ];
  }
  return { canEdit: viewer.access.canMatch, names, ...(choices ? { choices } : {}) };
});
