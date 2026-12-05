/**
 * POST /api/org/quickbooks/customers/match — { orgId, actions: [{ customerId,
 * action: "confirm" | "ignore", unitId, memberId }] } (docs/spec-quickbooks.md
 * §4, Decided Q2): confirm or ignore QuickBooks customers in one batch.
 *
 * `customerId` is the customer map row's id (what GET customers lists). A
 * confirm needs `unitId` and `memberId` (the member billed), both of this
 * community (unit active, member active); it sets `status = confirmed`,
 * `needs_backfill` (so the next pass mirrors the customer's held invoices,
 * credit memos and payments) and who and when. An ignore clears the unit and
 * member and `needs_backfill`; copies already made are kept. Re-confirming the
 * same unit and member changes nothing.
 *
 * The whole batch is checked before anything is written: one bad action
 * refuses all (400, with the action's position). Up to 200 actions, a
 * customer once.
 *
 * Who: an admin or a manager with `billing`; a board seat 403; members 404.
 * 409 `quickbooks_not_available` before the schema, `not_connected` with no
 * link, `link_frozen` when the link is disconnected or replaced.
 */
import { updateItemsBatch } from "@directus/sdk";
import { guardQuickbooks, LINK_FIELDS, quickbooksGate, quickbooksOrgId } from "#core/server/quickbooks/oauth";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { badRequest, mapLinkOf, refId, refuseNoWritableLink } from "#core/server/quickbooks/matching";

const MAX_ACTIONS = 200;
const idText = (v: unknown) => (typeof v === "string" ? v.trim() : "");

interface Action {
  customerId: string;
  action: "confirm" | "ignore";
  unitId: string;
  memberId: string;
}

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = await quickbooksOrgId(event, raw?.orgId);
  const viewer = await quickbooksGate(event, orgId, "canMatchCustomers", "Matching QuickBooks customers");

  const list: unknown = raw?.actions;
  if (!Array.isArray(list) || list.length === 0) badRequest("Send at least one action.", "actions_required");
  if ((list as unknown[]).length > MAX_ACTIONS) badRequest(`Send at most ${MAX_ACTIONS} actions at a time.`, "too_many_actions");
  const actions: Action[] = (list as any[]).map((a, i) => {
    const action = a?.action;
    if (action !== "confirm" && action !== "ignore") return badRequest("Each action is confirm or ignore.", "bad_action", { index: i });
    const customerId = idText(a?.customerId);
    if (!customerId) return badRequest("Each action names a customer.", "customer_required", { index: i });
    const unitId = idText(a?.unitId);
    const memberId = idText(a?.memberId);
    if (action === "confirm" && (!unitId || !memberId)) return badRequest("Confirming needs a unit and the member billed.", "unit_and_member_required", { index: i });
    return { customerId, action, unitId, memberId };
  });
  if (new Set(actions.map((a) => a.customerId)).size !== actions.length) badRequest("A customer can be in the batch once.", "duplicate_customer");

  const unitIds = [...new Set(actions.filter((a) => a.action === "confirm").map((a) => a.unitId))];
  const memberIds = [...new Set(actions.filter((a) => a.action === "confirm").map((a) => a.memberId))];
  const org = { organization: { _eq: orgId } };
  const read = await guardQuickbooks(
    () =>
      readItemsBatch({
        links: { collection: "quickbooks_links", filter: org, fields: [...LINK_FIELDS], limit: -1 },
        customers: {
          collection: "quickbooks_customer_map",
          filter: { _and: [org, { id: { _in: actions.map((a) => a.customerId) } }] },
          fields: ["id", "link", "unit", "member", "status", "needs_backfill"],
          limit: -1,
        },
        units: { collection: "hoa_units", filter: { _and: [org, { id: { _in: unitIds.length ? unitIds : [""] } }] }, fields: ["id", "status"], limit: -1 },
        members: {
          collection: "hoa_members",
          filter: { _and: [org, { id: { _in: memberIds.length ? memberIds : [""] } }] },
          fields: ["id", "status"],
          limit: -1,
        },
      } as any) as Promise<Record<string, any[]>>
  );
  const picked = mapLinkOf(read.links ?? []);
  refuseNoWritableLink(picked);
  const linkId = picked.link.id as string;

  const customers = new Map((read.customers ?? []).filter((c) => refId(c.link) === linkId).map((c) => [String(c.id), c]));
  const units = new Map((read.units ?? []).map((u) => [String(u.id), u]));
  const members = new Map((read.members ?? []).map((m) => [String(m.id), m]));
  actions.forEach((a, index) => {
    if (!customers.has(a.customerId)) badRequest("That customer is not in this QuickBooks company.", "customer_not_found", { index });
    if (a.action !== "confirm") return;
    const u = units.get(a.unitId);
    if (!u || (u.status ?? "active") !== "active") badRequest("That unit is not in this community.", "unit_not_found", { index });
    const m = members.get(a.memberId);
    if (!m || m.status !== "active") badRequest("That member is not in this community.", "member_not_found", { index });
  });

  const at = new Date().toISOString();
  const writes: Array<Record<string, unknown>> = [];
  let confirmed = 0;
  let ignored = 0;
  for (const a of actions) {
    const cur = customers.get(a.customerId)!;
    if (a.action === "confirm") {
      const same = cur.status === "confirmed" && refId(cur.unit) === a.unitId && refId(cur.member) === a.memberId;
      if (same) continue;
      writes.push({ id: a.customerId, status: "confirmed", unit: a.unitId, member: a.memberId, needs_backfill: true, confirmed_by: viewer.userId, confirmed_at: at });
      confirmed++;
    } else {
      if (cur.status === "ignored") continue;
      writes.push({ id: a.customerId, status: "ignored", unit: null, member: null, needs_backfill: false, confirmed_by: viewer.userId, confirmed_at: at });
      ignored++;
    }
  }
  if (writes.length) await guardQuickbooks(() => getTypedDirectus().request(updateItemsBatch("quickbooks_customer_map" as any, writes as any)));
  return { confirmed, ignored, unchanged: actions.length - writes.length };
});
