/**
 * GET /api/user/communities-money — the communities whose money the session
 * user looks after, and what waits in each (docs/spec-payment-options.md §7).
 * Who they are comes from the session alone; nothing in the query is read.
 * Flag, session, their memberships, then one batch over those communities.
 */
import { booksStartFrom, FEED_ONLY } from "#core/shared/bank/past-rows";
import { communityRow, type CommunityFacts } from "#core/shared/payments/communities";
import { isStale } from "#core/shared/payments/notices";
import { paymentAccess } from "#core/shared/payments/access";
import { ORG_GATE_FIELDS, gateOn } from "#core/server/utils/addons";
import { requirePaymentOptions } from "#core/server/utils/payment-settings";

const idOf = (v: unknown): string => String((v as { id?: unknown })?.id ?? v ?? "");

export default defineEventHandler(async (event) => {
  requirePaymentOptions();
  const session = await requireUserSession(event);
  const userId = String((session.user as { id?: string }).id ?? "");

  const spec = orgMembersSpec("");
  const { mine } = await readItemsBatch({
    mine: { ...spec, filter: { user: { _eq: userId } }, fields: [...(spec.fields as string[]), "organization"] },
  });
  const byOrg = new Map<string, any[]>();
  for (const m of (mine ?? []) as any[]) {
    const org = idOf(m.organization);
    if (org) byOrg.set(org, [...(byOrg.get(org) ?? []), m]);
  }
  const access = new Map<string, ReturnType<typeof paymentAccess>>();
  for (const [org, members] of byOrg) {
    // A platform admin's own memberships only: this list is theirs, not the platform's.
    const hats = await orgHatsFrom(event, members, seatsOfMembers(members, org));
    const a = paymentAccess(hats);
    if (a.read) access.set(org, a);
  }
  const orgs = [...access.keys()];
  if (!orgs.length) return { communities: [] };

  const within = { organization: { _in: orgs } };
  const today = new Date().toISOString().slice(0, 10);
  const floor = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
  const read = await readItemsBatch({
    orgs: { collection: "hoa_organizations", filter: { id: { _in: orgs } }, fields: ["id", "name", "slug", "books_start_date", ...ORG_GATE_FIELDS], limit: -1 },
    openings: { collection: "books_openings", filter: within, fields: ["organization", "state", "statement_lines"], limit: -1 },
    accounts: { collection: "bank_accounts", filter: { ...within, status: { _neq: "hidden" } }, fields: ["organization", "status"], limit: -1 },
    inflows: {
      collection: "bank_transactions",
      filter: { _and: [within, FEED_ONLY, { date: { _gte: floor } }, { amount: { _gt: 0 } }] },
      fields: ["organization", "date", "amount", "pending", "removed_at", "match_kind", "source"],
      limit: -1,
    },
    notices: { collection: "payment_notices", filter: { ...within, status: { _eq: "open" } }, fields: ["organization", "status", "sent_on"], limit: -1 },
    transfers: { collection: "money_approvals", filter: { ...within, kind: { _eq: "transfer" }, state: { _eq: "pending" } }, fields: ["organization"], limit: -1 },
  });
  // No QuickBooks tables yet means nobody uses it.
  const links = await readItemsBatch({
    links: { collection: "quickbooks_links", filter: { ...within, status: { _neq: "frozen" } }, fields: ["organization", "status", "last_run_at"], limit: -1 },
  }).then((r) => (r.links ?? []) as any[], () => [] as any[]);

  const of = (rows: unknown, org: string) => ((rows ?? []) as any[]).filter((r) => idOf(r.organization) === org);
  const communities = ((read.orgs ?? []) as any[]).map((o) => {
    const org = String(o.id);
    const start = booksStartFrom({ startOrg: [o], startOpening: of(read.openings, org) });
    const fed = of(read.accounts, org).some((a) => a.status !== "statements");
    const link = of(links, org)[0];
    const notices = of(read.notices, org);
    const facts: CommunityFacts = {
      id: org,
      name: String(o.name ?? ""),
      slug: String(o.slug ?? ""),
      payments: gateOn(o, "payments"),
      access: access.get(org)!,
      toMatch: fed
        ? of(read.inflows, org).filter((r) => !r.pending && !r.removed_at && (r.match_kind ?? "none") === "none" && (!start || String(r.date).slice(0, 10) >= start)).length
        : null,
      notices: { open: notices.length, stale: notices.filter((n) => isStale(n, today)).length },
      transfers: of(read.transfers, org).length,
      quickbooks: link ? { status: link.status ?? null, lastRunAt: link.last_run_at ?? null } : null,
    };
    return { ...communityRow(facts, today), admin: access.get(org)!.admin };
  });
  return { communities: communities.sort((a, b) => a.name.localeCompare(b.name)) };
});
