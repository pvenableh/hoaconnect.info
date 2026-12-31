/**
 * The reads behind GET /api/search (docs/plan-ai-access.md §3.4), as batch
 * specs. All of them ride with the caller's access snapshot as ONE request
 * (batchWithAccessSnapshot): Directus serves requests in turn, so the count of
 * requests is what a keystroke costs. Every spec is scoped to the community.
 * The route decides who sees what before any row is returned.
 */
import {
  ANNOUNCEMENT_TYPES,
  FETCH_PER_GROUP,
  SEARCH_GROUPS,
  anyTermFilter,
  buildSearchFilter,
  type SearchGroupKey,
} from "#core/shared/search";
import { matchIntents, type FactKey } from "#core/shared/search/intents";
import { OPEN_CHARGE_STATUSES } from "#core/shared/money/member-balance";
import { searchTerms } from "#core/shared/search/terms";
import type { ReadSpec } from "./directus-graphql";
import { leadFilter } from "./quickbooks";
import { loanMoneySpec } from "#core/shared/loans/money";
import { coveredFeeTxSpec } from "#core/shared/reporting/covered-fees";

/** Ledger entries scored per visibility tier, newest first (the Ask fallback's window). */
const LEDGER_WINDOW = 200;

export const groupKey = (key: SearchGroupKey) => `g_${key.replace(/-/g, "_")}`;

const EMAIL_FIELDS = ["id", "subject", "content", "sent_at", "web_slug", "visibility", "recipient_filter", "date_updated"];
const LEDGER_FIELDS = ["id", "event_type", "occurred_at", "actor_name", "visibility", "summary", "payload"];

export function searchSpecs(orgId: string, userId: string, q: string, now = new Date()): Record<string, ReadSpec> {
  const org = { organization: { _eq: orgId } };
  const terms = searchTerms(q);
  const today = now.toISOString().slice(0, 10);
  const scoped = (...more: Record<string, unknown>[]) => ({ _and: [org, ...more] });
  // This month, a day wider each side: the community's zone is read in the same batch (as GET /api/org/money/summary).
  const monthWindow = {
    _between: [
      new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1 - 2)).toISOString().slice(0, 10),
      new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 2)).toISOString().slice(0, 10),
    ],
  };
  const in90 = new Date(now.getTime() + 92 * 86_400_000).toISOString().slice(0, 10);

  const specs: Record<string, ReadSpec> = {
    org: {
      collection: "hoa_organizations",
      filter: { id: { _eq: orgId } },
      fields: [
        "modules", "feature_locks", "phone", "email", "street_address", "city", "state", "zip", "timezone",
        "payment_instructions", "default_monthly_dues", "late_fee_enabled", "late_fee_amount", "late_fee_kind",
        "payment_grace_period_days", "payments_test_mode",
      ],
      limit: 1,
    },
    // Delivery records of the caller's own memberships here: which restricted emails are theirs.
    delivered: {
      collection: "hoa_email_recipients",
      filter: { member: { user: { _eq: userId }, organization: { _eq: orgId } } },
      fields: ["email"],
      limit: -1,
    },
  };

  for (const def of SEARCH_GROUPS) {
    specs[groupKey(def.key)] = {
      collection: def.collection,
      filter: buildSearchFilter(def, orgId, q, userId),
      fields: def.fields,
      ...(def.dateField ? { sort: [`-${def.dateField}`] } : {}),
      limit: FETCH_PER_GROUP,
    };
  }

  // Passages: rows holding any of the words; coverage is judged in code.
  specs.p_gov_documents = { collection: "hoa_governing_documents", filter: org, fields: ["id", "title", "status", "sort", "or_book", "or_page_start", "recorded_on"], limit: -1 };
  specs.p_provisions = {
    collection: "hoa_governing_provisions",
    filter: scoped(anyTermFilter(["heading", "text", "citation"], terms)),
    fields: ["id", "document", "sort", "citation", "heading", "text", "or_page_start", "review_state", "date_updated"],
    limit: 80,
  };
  specs.p_rules = {
    collection: "hoa_governance",
    filter: scoped({ status: { _eq: "published" } }, anyTermFilter(["title", "summary", "content"], terms)),
    fields: ["id", "title", "status", "section_number", "summary", "content", "effective_date", "date_updated", "date_created"],
    limit: 40,
  };
  // Both tiers, read apart so a member's window is not crowded out by the board's; who may see each is the ledger's rule.
  for (const tier of ["owners", "board"] as const) {
    specs[`p_ledger_${tier}`] = {
      collection: "org_audit_log",
      filter: scoped({ visibility: { _eq: tier } }),
      fields: LEDGER_FIELDS,
      sort: ["-occurred_at"],
      limit: LEDGER_WINDOW,
    };
  }
  // Never returned: an owner's copy of an expense's entry leaves out another owner who was paid (ledger/owner-view.ts).
  specs.p_member_names = { collection: "hoa_members", filter: org, fields: ["first_name", "last_name"], limit: -1 };
  specs.p_documents = {
    collection: "hoa_documents",
    filter: scoped({ status: { _eq: "published" } }, anyTermFilter(["title"], terms)),
    fields: ["id", "title", "status", "date_published", "date_updated"],
    limit: 40,
  };
  specs.p_emails = {
    collection: "hoa_emails",
    filter: scoped({ status: { _eq: "sent" } }, { email_type: { _in: ANNOUNCEMENT_TYPES } }, anyTermFilter(["subject", "content"], terms)),
    fields: EMAIL_FIELDS,
    sort: ["-sent_at"],
    limit: 20,
  };

  // Quick answers: only the facts the question names.
  const facts: Record<FactKey, ReadSpec> = {
    meetings: {
      collection: "hoa_meetings",
      filter: scoped({ is_published: { _eq: true } }),
      fields: ["id", "title", "type", "status", "meeting_date", "location", "minutes", "is_published", "target_audience"],
      sort: ["-meeting_date"],
      limit: 40,
    },
    charges: {
      collection: "payment_requests",
      filter: scoped({ member: { user: { _eq: userId } } }, { status: { _neq: "draft" } }),
      fields: ["id", "title", "status", "amount_remaining", "due_date", "source"],
      limit: 500,
    },
    allocations: {
      collection: "payment_allocations",
      filter: scoped({ member: { user: { _eq: userId } } }),
      fields: ["member", "payment_request", "amount", "refund_ref"],
      limit: 2000,
    },
    terms: {
      collection: "hoa_board_members",
      filter: {
        _and: [
          { hoa_member: { organization: { _eq: orgId } } },
          { status: { _eq: "published" } },
          { _or: [{ term_start: { _lte: today } }, { term_start: { _null: true } }] },
          { _or: [{ term_end: { _gte: today } }, { term_end: { _null: true } }] },
        ],
      },
      fields: ["title", "holder_name", "hoa_member.first_name", "hoa_member.last_name"],
      sort: ["sort"],
      limit: 30,
    },
    managers: {
      collection: "hoa_members",
      filter: scoped({ is_manager: { _eq: true } }, { status: { _eq: "active" } }),
      fields: ["first_name", "last_name", "manager_title"],
      limit: 5,
    },
    requests: {
      collection: "hoa_requests",
      filter: scoped({ submitted_by: { _eq: userId } }),
      fields: ["id", "title", "status", "submitted_by"],
      sort: ["-date_created"],
      limit: 40,
    },
    announcements: {
      collection: "hoa_emails",
      filter: scoped({ status: { _eq: "sent" } }, { email_type: { _in: ANNOUNCEMENT_TYPES } }),
      fields: EMAIL_FIELDS,
      sort: ["-sent_at"],
      limit: 20,
    },
    // Staff facts: read when the question names them, used only for a caller
    // the intent allows (allowedIntents), never returned otherwise.
    pastDue: {
      collection: "payment_requests",
      filter: scoped({ status: { _in: [...OPEN_CHARGE_STATUSES] } }, { due_date: { _lte: today } }, { amount_remaining: { _gt: 0 } }),
      fields: ["id", "status", "due_date", "amount", "amount_paid", "amount_remaining", "source", "unit.id", "unit.unit_number", "member.id", "member.first_name", "member.last_name"],
      // No cap: a past-due list that stops at 2000 charges is short (B.2). `_lte` is a superset of every zone's "before today"; pastDueOf cuts the community's day.
      limit: -1,
    },
    openRequests: {
      collection: "hoa_requests",
      filter: scoped({ status: { _in: ["open", "in_progress", "waiting"] } }),
      fields: ["id", "title", "status", "type"],
      sort: ["-date_created"],
      limit: 200,
    },
    // The fund balance rows (as readFundRows reads them), for the money staff only.
    funds: {
      collection: "finance_funds",
      filter: scoped(),
      fields: ["id", "name", "kind", "status", "opening_balance", "opening_balance_date", "target_amount", "date_created"],
      sort: ["sort", "name"],
      limit: -1,
    },
    fundAllocations: {
      collection: "payment_allocations",
      filter: scoped(),
      fields: ["id", "fund", "amount", "date", "transaction.method"],
      limit: -1,
    },
    fundExpenses: {
      collection: "payment_expenses",
      filter: scoped({ status: { _eq: "paid" } }),
      fields: ["id", "fund", "status", "amount", "paid_date", "expense_date"],
      limit: -1,
    },
    fundTransfers: {
      collection: "fund_transfers",
      filter: scoped({ status: { _eq: "done" } }),
      fields: ["id", "from_fund", "to_fund", "amount", "status", "date", "kind"],
      limit: -1,
    },
    // Covered online payment fees (D-4), the read fund balances and Finances take.
    fundFeeTransactions: coveredFeeTxSpec(orgId),
    fundLoanEntries: loanMoneySpec(orgId),
    fundBooksStart: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "books_start_date"], limit: 1 },
    // Money in this month: the Money hub's allocation rows and the charges due this month.
    monthAllocations: {
      collection: "payment_allocations",
      filter: scoped({ kind: { _in: ["payment", "credit_applied", "refund"] } }, { _or: [{ date: monthWindow }, { payment_request: { due_date: monthWindow } }] }),
      fields: ["id", "kind", "amount", "date", "payment_request", "transaction.status", "transaction.livemode", "transaction.method"],
      limit: -1,
    },
    monthCharges: {
      collection: "payment_requests",
      filter: scoped({ due_date: monthWindow }, { status: { _neq: "draft" } }),
      fields: ["id", "status", "due_date", "amount", "amount_remaining"],
      limit: -1,
    },
    // Open polls and ballots; who may see each is the Decisions rule (canSeeDecision).
    decisions: {
      collection: "hoa_polls",
      filter: scoped({ status: { _eq: "open" } }),
      fields: ["id", "title", "kind", "status", "closes_at", "target_audience"],
      sort: ["closes_at"],
      limit: 40,
    },
    // Active leases ending within about 90 days (or already past their end).
    leases: {
      collection: "hoa_leases",
      filter: scoped({ status: { _eq: "active" } }, { end_date: { _lte: in90 } }),
      fields: ["id", "status", "end_date", "unit.unit_number", "tenant.first_name", "tenant.last_name"],
      sort: ["end_date"],
      limit: 100,
    },
    // Entered and not yet paid.
    bills: {
      collection: "payment_expenses",
      filter: scoped({ status: { _in: ["submitted", "approved"] } }),
      fields: ["id", "title", "vendor", "amount", "status", "expense_date"],
      sort: ["expense_date"],
      limit: 200,
    },
  };
  for (const intent of matchIntents(q)) for (const key of intent.reads) specs[`f_${key}`] = facts[key];
  // What counts in a balance while QuickBooks leads rides along with the charges.
  if (specs.f_charges || specs.f_pastDue) specs.f_lead = { collection: "quickbooks_links", fields: ["id"], filter: leadFilter(orgId), limit: 1 };

  return specs;
}
