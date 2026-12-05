/**
 * GET /api/org/quickbooks/funds?orgId — QuickBooks classes and items with the
 * fund and request type each maps to (docs/spec-quickbooks.md §2, §4), plus
 * the community's funds to choose from. A null fund is Operating (class over
 * item, Decided Q4); `mapped` is false while nothing was chosen, which the
 * sync counts as unmapped and puts in Operating.
 *
 * Who: anyone who may read the status (admin, board seat, manager with
 * `billing`); members 404. 409 `quickbooks_not_available` before the schema,
 * `not_connected` with no link. A frozen link's map is listed (`frozen: true`).
 * Names and ids only.
 */
import { guardQuickbooks, LINK_FIELDS, quickbooksGate, quickbooksOrgId } from "#core/server/quickbooks/oauth";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { mapLinkOf, refId, refuseNoLink } from "#core/server/quickbooks/matching";

export default defineEventHandler(async (event) => {
  const orgId = await quickbooksOrgId(event, getQuery(event).orgId);
  const viewer = await quickbooksGate(event, orgId, "canReadStatus", "The QuickBooks fund map");
  const org = { organization: { _eq: orgId } };
  const read = await guardQuickbooks(
    () =>
      readItemsBatch({
        links: { collection: "quickbooks_links", filter: org, fields: [...LINK_FIELDS], limit: -1 },
        map: { collection: "quickbooks_fund_map", filter: org, fields: ["id", "link", "qbo_kind", "qbo_id", "qbo_name", "fund", "request_type"], limit: -1 },
        funds: { collection: "finance_funds", filter: org, fields: ["id", "name", "kind", "status"], limit: -1 },
      } as any) as Promise<Record<string, any[]>>
  );
  const picked = mapLinkOf(read.links ?? []);
  refuseNoLink(picked);
  const linkId = picked.link.id as string;
  const funds = read.funds ?? [];
  const fundName = new Map(funds.map((f) => [String(f.id), String(f.name ?? "")]));
  const row = (r: Record<string, any>) => {
    const fundId = refId(r.fund);
    return {
      id: String(r.id),
      qboId: String(r.qbo_id ?? ""),
      name: String(r.qbo_name ?? ""),
      fundId,
      fundName: fundId ? (fundName.get(fundId) ?? null) : null,
      requestType: (r.request_type ?? null) as string | null,
      mapped: fundId != null || r.request_type != null,
    };
  };
  const mine = (read.map ?? []).filter((r) => refId(r.link) === linkId);
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  return {
    linkId,
    frozen: picked.state === "frozen",
    canEdit: viewer.access.canMapFunds && picked.state === "live",
    classes: mine.filter((r) => r.qbo_kind === "class").map(row).sort(byName),
    items: mine.filter((r) => r.qbo_kind === "item").map(row).sort(byName),
    funds: funds
      .filter((f) => (f.status ?? "active") === "active")
      .map((f) => ({ id: String(f.id), name: String(f.name ?? ""), kind: String(f.kind ?? "other") }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
});
