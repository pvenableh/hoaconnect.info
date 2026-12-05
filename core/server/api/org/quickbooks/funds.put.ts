/**
 * PUT /api/org/quickbooks/funds — { orgId, mappings: [{ kind, qboId, fundId,
 * requestType }] } (docs/spec-quickbooks.md §2, §4, Decided Q2 and Q4): map
 * QuickBooks classes and items to funds. Admin only.
 *
 * `kind` is `class` or `item`; `qboId` names a row the sync already listed
 * (a pass creates one per class and item). `fundId` is one of this
 * community's active funds, or null for Operating (the operating fund's own id
 * is stored as null). `requestType` is for items only (monthly_dues,
 * assessment, late_fee, other; null is other); a class refuses one. A class
 * wins over an item when an invoice line has both (the mirror's rule).
 *
 * The whole batch is checked first; one bad entry refuses all (400, with its
 * position). Up to 500 entries, each class or item once. A fund already on
 * the row stays valid even if it was closed since. A change applies to
 * invoices the sync mirrors from then on; copies already made are not moved.
 *
 * 409 `quickbooks_not_available` before the schema, `not_connected` with no
 * link, `link_frozen` once disconnected or replaced. Answers the counts.
 */
import { updateItemsBatch } from "@directus/sdk";
import { guardQuickbooks, LINK_FIELDS, quickbooksGate, quickbooksOrgId } from "#core/server/quickbooks/oauth";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { badRequest, mapLinkOf, refId, refuseNoWritableLink, REQUEST_TYPES } from "#core/server/quickbooks/matching";

const MAX_MAPPINGS = 500;
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

interface Mapping {
  kind: "class" | "item";
  qboId: string;
  fundId: string | null;
  requestType: string | null;
}

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = await quickbooksOrgId(event, raw?.orgId);
  await quickbooksGate(event, orgId, "canMapFunds", "Fund mapping");

  const list: unknown = raw?.mappings;
  if (!Array.isArray(list) || list.length === 0) badRequest("Send at least one mapping.", "mappings_required");
  if ((list as unknown[]).length > MAX_MAPPINGS) badRequest(`Send at most ${MAX_MAPPINGS} mappings at a time.`, "too_many_mappings");
  const mappings: Mapping[] = (list as any[]).map((m, index) => {
    const kind = m?.kind;
    if (kind !== "class" && kind !== "item") return badRequest("Each mapping is for a class or an item.", "bad_kind", { index });
    const qboId = text(m?.qboId);
    if (!qboId) return badRequest("Each mapping names its QuickBooks class or item.", "qbo_id_required", { index });
    const fundId = m?.fundId == null || m.fundId === "" ? null : text(m.fundId);
    if (m?.fundId != null && m.fundId !== "" && !fundId) return badRequest("fundId must be a fund id or null.", "bad_fund", { index });
    const requestType = m?.requestType == null || m.requestType === "" ? null : text(m.requestType);
    if (requestType != null && kind === "class") return badRequest("A request type is for items only.", "request_type_for_items", { index });
    if (requestType != null && !(REQUEST_TYPES as readonly string[]).includes(requestType)) return badRequest("Unknown request type.", "bad_request_type", { index });
    return { kind, qboId, fundId, requestType };
  });
  const keys = mappings.map((m) => `${m.kind}:${m.qboId}`);
  if (new Set(keys).size !== keys.length) badRequest("A class or item can be in the batch once.", "duplicate_mapping");

  const org = { organization: { _eq: orgId } };
  const read = await guardQuickbooks(
    () =>
      readItemsBatch({
        links: { collection: "quickbooks_links", filter: org, fields: [...LINK_FIELDS], limit: -1 },
        map: { collection: "quickbooks_fund_map", filter: org, fields: ["id", "link", "qbo_kind", "qbo_id", "fund", "request_type"], limit: -1 },
        funds: { collection: "finance_funds", filter: org, fields: ["id", "kind", "status"], limit: -1 },
      } as any) as Promise<Record<string, any[]>>
  );
  const picked = mapLinkOf(read.links ?? []);
  refuseNoWritableLink(picked);
  const linkId = picked.link.id as string;

  const rows = new Map((read.map ?? []).filter((r) => refId(r.link) === linkId).map((r) => [`${r.qbo_kind}:${r.qbo_id}`, r]));
  const funds = new Map((read.funds ?? []).map((f) => [String(f.id), f]));

  const writes: Array<Record<string, unknown>> = [];
  mappings.forEach((m, index) => {
    const row = rows.get(`${m.kind}:${m.qboId}`);
    if (!row) return badRequest("QuickBooks has not listed that class or item yet.", "mapping_not_found", { index });
    let fund: string | null = null;
    if (m.fundId) {
      const f = funds.get(m.fundId);
      if (!f) return badRequest("That fund is not in this community.", "fund_not_found", { index });
      const unchanged = refId(row.fund) === m.fundId;
      if ((f.status ?? "active") !== "active" && !unchanged) return badRequest("That fund is closed.", "fund_closed", { index });
      fund = f.kind === "operating" ? null : m.fundId;
    }
    const nextType = m.kind === "item" ? m.requestType : null;
    if ((refId(row.fund) ?? null) === fund && (row.request_type ?? null) === nextType) return;
    writes.push({ id: row.id, fund, request_type: nextType });
  });
  if (writes.length) await guardQuickbooks(() => getTypedDirectus().request(updateItemsBatch("quickbooks_fund_map" as any, writes as any)));
  return { updated: writes.length, unchanged: mappings.length - writes.length };
});
