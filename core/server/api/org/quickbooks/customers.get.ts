/**
 * GET /api/org/quickbooks/customers?orgId&status&page&limit — the matching
 * list (docs/spec-quickbooks.md §4): every QuickBooks customer of the
 * community's link with the unit and member it is matched to and, for the ones
 * still open, a suggestion from `suggestMatches`. Suggestions are computed
 * here and never stored; nothing is confirmed by reading.
 *
 * Who: an admin or a manager with `billing` (`canMatchCustomers`); a board
 * seat reads the status only (403); members 404. 409 `quickbooks_not_available`
 * before the schema, 409 `not_connected` with no link. A frozen link's rows
 * are listed (`frozen: true`).
 *
 * One batch reads the links, the customer map, the units, their owner links
 * and the members. Names and ids only: no email, phone or QuickBooks address.
 * `customers` are open ones first (unmatched, suggested), then confirmed and
 * ignored, by name; `status` filters, `page` from 1, `limit` 1-500 (100).
 */
import { suggestMatches, type MatchUnit } from "#core/shared/quickbooks/match";
import { guardQuickbooks, LINK_FIELDS, quickbooksGate, quickbooksOrgId } from "#core/server/quickbooks/oauth";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { mapLinkOf, memberName, refId, refuseNoLink } from "#core/server/quickbooks/matching";

const STATUSES = ["unmatched", "suggested", "confirmed", "ignored"] as const;
const OPEN = new Set(["unmatched", "suggested"]);
const int = (v: unknown, fallback: number, min: number, max: number) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const orgId = await quickbooksOrgId(event, query.orgId);
  await quickbooksGate(event, orgId, "canMatchCustomers", "Matching QuickBooks customers");
  const want = typeof query.status === "string" && (STATUSES as readonly string[]).includes(query.status) ? query.status : null;
  const limit = int(query.limit, 100, 1, 500);
  const page = int(query.page, 1, 1, 10_000);

  const org = { organization: { _eq: orgId } };
  const read = await guardQuickbooks(
    () =>
      readItemsBatch({
        links: { collection: "quickbooks_links", filter: org, fields: [...LINK_FIELDS], limit: -1 },
        customers: {
          collection: "quickbooks_customer_map",
          filter: org,
          fields: ["id", "link", "qbo_customer_id", "display_name", "address", "unit", "member", "status", "score", "needs_backfill"],
          limit: -1,
        },
        units: { collection: "hoa_units", filter: org, fields: ["id", "unit_number", "status"], limit: -1 },
        links_: {
          collection: "hoa_member_units",
          filter: { unit_id: { organization: { _eq: orgId } } },
          fields: ["member_id", "unit_id", "end_date", "member_type", "status"],
          limit: -1,
        },
        members: { collection: "hoa_members", filter: { ...org, status: { _eq: "active" } }, fields: ["id", "first_name", "last_name"], limit: -1 },
      } as any) as Promise<Record<string, any[]>>
  );
  const picked = mapLinkOf(read.links ?? []);
  refuseNoLink(picked);
  const linkId = picked.link.id as string;

  const members = new Map((read.members ?? []).map((m) => [String(m.id), m]));
  const units = (read.units ?? []).filter((u) => (u.status ?? "active") === "active");
  const unitNumber = new Map(units.map((u) => [String(u.id), String(u.unit_number ?? "")]));
  const today = new Date().toISOString().slice(0, 10);
  const owners = new Map<string, Array<{ memberId: string; name: string }>>();
  for (const l of read.links_ ?? []) {
    if (l.status === "archived" || l.member_type === "tenant" || l.member_type === "representative") continue;
    if (l.end_date && String(l.end_date).slice(0, 10) < today) continue;
    const unitId = refId(l.unit_id);
    const memberId = refId(l.member_id);
    const m = memberId ? members.get(memberId) : null;
    if (!unitId || !memberId || !m || !unitNumber.has(unitId)) continue;
    const list = owners.get(unitId) ?? [];
    if (!list.some((o) => o.memberId === memberId)) list.push({ memberId, name: memberName(m) });
    owners.set(unitId, list);
  }
  const matchUnits: MatchUnit[] = units.map((u) => ({ id: String(u.id), unitNumber: String(u.unit_number ?? ""), owners: owners.get(String(u.id)) ?? [] }));

  const rows = (read.customers ?? []).filter((c) => refId(c.link) === linkId);
  const counts = { unmatched: 0, suggested: 0, confirmed: 0, ignored: 0 } as Record<string, number>;
  for (const c of rows) counts[c.status ?? "unmatched"] = (counts[c.status ?? "unmatched"] ?? 0) + 1;

  const sorted = rows
    .filter((c) => !want || (c.status ?? "unmatched") === want)
    .sort(
      (a, b) =>
        Number(OPEN.has(b.status ?? "unmatched")) - Number(OPEN.has(a.status ?? "unmatched")) ||
        String(a.display_name ?? "").localeCompare(String(b.display_name ?? "")) ||
        String(a.id).localeCompare(String(b.id))
    );
  const slice = sorted.slice((page - 1) * limit, page * limit);

  const open = slice.filter((c) => OPEN.has(c.status ?? "unmatched"));
  const suggestions = new Map(
    suggestMatches(open.map((c) => ({ id: String(c.id), displayName: String(c.display_name ?? ""), address: c.address ?? null })), matchUnits).map((s) => [s.customerId, s])
  );

  return {
    linkId,
    frozen: picked.state === "frozen",
    counts,
    page,
    limit,
    hasMore: sorted.length > page * limit,
    customers: slice.map((c) => {
      const unitId = refId(c.unit);
      const memberId = refId(c.member);
      const s = suggestions.get(String(c.id));
      const suggestion =
        s && s.unitId
          ? {
              unitId: s.unitId,
              unitNumber: unitNumber.get(s.unitId) ?? "",
              memberId: s.memberId,
              memberName: s.memberId ? memberName(members.get(s.memberId) ?? {}) : null,
              score: s.score,
              reason: s.reason,
            }
          : null;
      return {
        id: String(c.id),
        qboCustomerId: String(c.qbo_customer_id ?? ""),
        displayName: String(c.display_name ?? ""),
        status: (c.status ?? "unmatched") as string,
        unitId,
        unitNumber: unitId ? (unitNumber.get(unitId) ?? null) : null,
        memberId,
        memberName: memberId ? memberName(members.get(memberId) ?? {}) : null,
        needsBackfill: c.needs_backfill === true,
        suggestion,
      };
    }),
    units: matchUnits
      .map((u) => ({ id: u.id, unitNumber: u.unitNumber, owners: u.owners ?? [] }))
      .sort((a, b) => a.unitNumber.localeCompare(b.unitNumber, undefined, { numeric: true })),
  };
});
