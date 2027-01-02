/**
 * An in-memory Directus for the register's route tests: enough of readItems,
 * readItem, readUsers, createUser, createItem(s), updateItem, deleteItem and
 * uploadFiles, filters with
 * _eq/_in/_null/_nnull/_starts_with/_and/_or and one-hop relation filters, and dotted
 * field expansion. Plus the auto-imported globals the routes and utils use,
 * driven by a `who` persona.
 */
import { vi } from "vitest";

export const ORG = "00000000-0000-4000-8000-0000000000aa";
export const OTHER = "org-other";

export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const ID = {
  userAnn: uuid(1),
  userBob: uuid(2),
  userAdmin: uuid(3),
  memberAnn: uuid(11),
  memberBob: uuid(12),
  memberOther: uuid(13),
  memberAdmin: uuid(14),
  vendorAcme: uuid(21),
  vendorOther: uuid(22),
  teamGrounds: uuid(31),
  termAnn: uuid(41),
  termOld: uuid(42),
  termOther: uuid(43),
  jobBank: uuid(51),
  jobPest: uuid(52),
  jobHurricane: uuid(53),
  jobRetired: uuid(54),
  jobHidden: uuid(55),
  jobOther: uuid(56),
  aBank: uuid(61),
  aPest: uuid(62),
  aOldSuper: uuid(63),
  aHidden: uuid(64),
  aOther: uuid(65),
  project: uuid(71),
  fileOk: uuid(81),
  fileElsewhere: uuid(82),
};

const RELATIONS: Record<string, Record<string, string>> = {
  bank_statement_imports: { account: "bank_accounts", file: "directus_files", report: "hoa_financial_reports" },
  hoa_financial_reports: { file: "directus_files" },
  hoa_board_members: { hoa_member: "hoa_members" },
  hoa_members: { user: "directus_users", organization: "hoa_organizations" },
  hoa_responsibilities_files: { directus_files_id: "directus_files", hoa_responsibilities_id: "hoa_responsibilities" },
  // The register's one-batch read expands holders and verifiers through these (registerSpecs).
  hoa_responsibilities: { last_verified_by: "directus_users", project: "hoa_projects" },
  hoa_responsibility_assignees: { member: "hoa_members", user: "directus_users", vendor: "hoa_vendors", team: "hoa_teams" },
  // tests/server/home-cards-batch.test.ts: getRoleContextWith and the home cards' batches.
  hoa_organizations: { billing_account: "billing_accounts", subscription_plan: "subscription_plans" },
  billing_accounts: { subscription_plan: "subscription_plans" },
  hoa_form_signatures: { member: "hoa_members" },
  hoa_acknowledgments: { member: "hoa_members" },
  // tests/server/admin-relation-writes.test.ts
  hoa_pets: { member_id: "hoa_members", unit_id: "hoa_units" },
  hoa_vehicles: { member_id: "hoa_members", unit_id: "hoa_units", space: "hoa_spaces" },
  // tests/server/vehicle-space.test.ts (docs/spec-spaces.md)
  hoa_spaces: { organization: "hoa_organizations", current_unit: "hoa_units" },
  hoa_leases: { unit: "hoa_units", tenant: "hoa_members", owner: "hoa_members" },
  hoa_member_units: { member_id: "hoa_members", unit_id: "hoa_units" },
  // tests/server/accept-invitation.test.ts
  hoa_invitations: { organization: "hoa_organizations", invited_by: "directus_users", role: "directus_roles", unit: "hoa_units" },
  // tests/server/expense-writes.test.ts, money-approvals.test.ts (docs/spec-money-approvals.md)
  payment_expenses: { project: "hoa_projects", receipt: "directus_files", entered_by: "directus_users", paid_by: "directus_users", approval: "money_approvals", organization: "hoa_organizations" },
  money_approvals: { organization: "hoa_organizations", expense: "payment_expenses", charge: "payment_requests", transfer: "fund_transfers", requested_by: "directus_users", opening_adjustment: "opening_adjustments" },
  // tests/server/money-opening-route.test.ts (docs/spec-payments-desk.md §21)
  opening_adjustments: { organization: "hoa_organizations", fund: "finance_funds", member: "hoa_members", approval: "money_approvals", requested_by: "directus_users" },
  // tests/server/finance-year-parts-route.test.ts (docs/spec-finance-year-parts.md)
  budget_lines: { budget: "budgets" },
  // tests/server/vendor-history.test.ts (docs/spec-vendor-history.md)
  vendor_record_payments: { record: "vendor_records" },
  // tests/server/contract-alerts.test.ts (docs/spec-contract-alerts.md)
  vendor_records: { vendor: "hoa_vendors" },
  // tests/server/fund-transfers.test.ts (docs/spec-funds.md)
  fund_transfers: { organization: "hoa_organizations", from_fund: "finance_funds", to_fund: "finance_funds", approval: "money_approvals" },
  money_approval_decisions: { approval: "money_approvals", decided_by: "directus_users" },
  // tests/server/money-waivers.test.ts
  payment_requests: { member: "hoa_members", organization: "hoa_organizations", waiver: "money_approvals" },
  // tests/server/payment-plans-routes.test.ts (docs/spec-payment-plans.md)
  payment_plans: { organization: "hoa_organizations", member: "hoa_members", unit: "hoa_units", approval: "money_approvals" },
  // tests/server/area-grants-routes.test.ts, area-access.test.ts (docs/spec-delegation.md)
  hoa_area_grants: { member: "hoa_members", team: "hoa_teams", granted_by: "directus_users", ended_by: "directus_users", organization: "hoa_organizations" },
  hoa_team_members: { team: "hoa_teams", user: "directus_users", member: "hoa_members" },
  // tests/server/presentations-routes.test.ts, presentation-slide-assets.test.ts (docs/spec-meeting-presentations.md)
  hoa_presentations: { organization: "hoa_organizations" },
  hoa_presentation_slides: { presentation: "hoa_presentations", file: "directus_files", organization: "hoa_organizations" },
  hoa_meetings_presentations: { hoa_meetings_id: "hoa_meetings", hoa_presentations_id: "hoa_presentations" },
  // tests/server/presentation-live-routes.test.ts: a poll slide reads its options' first images.
  hoa_poll_options_images: { hoa_poll_options_id: "hoa_poll_options", directus_files_id: "directus_files" },
  // tests/server/meeting-files-asset.test.ts (docs/spec-meeting-audience.md)
  hoa_meetings_files: { hoa_meetings_id: "hoa_meetings", directus_files_id: "directus_files" },
  // tests/server/meeting-files-asset.test.ts: a paper's PDF is named by the paper (docs/plan-meeting-papers.md §8).
  hoa_meeting_papers: { meeting: "hoa_meetings", pdf_file: "directus_files", organization: "hoa_organizations" },
  // tests/server/minutes-signing.test.ts: a signature names its paper, community and signer (docs/spec-meeting-papers.md).
  hoa_minutes_signatures: { paper: "hoa_meeting_papers", organization: "hoa_organizations", signed_by: "directus_users" },
  // tests/server/member-restrictions-routes.test.ts, can-post.test.ts (docs/spec-member-restrictions.md)
  hoa_member_restrictions: { member: "hoa_members", imposed_by: "directus_users", lifted_by: "directus_users", organization: "hoa_organizations" },
  // tests/server/past-books-imports.test.ts (docs/spec-past-books.md §2.6)
  hoa_loan_entries: { loan: "hoa_loans" },
  bank_row_lines: { row: "bank_transactions", vendor: "hoa_vendors" },
  // Record as Expense reads the row's confirmed vendor (docs/plan-finance-dashboard.md §4a).
  // project-funding.test.ts reads rows and statements by their account's fund.
  bank_transactions: { vendor: "hoa_vendors", account: "bank_accounts" },
  past_year_notes: { member: "hoa_members", answered_by: "directus_users" },
  past_years: { shared_by: "directus_users", closed_by: "directus_users" },
  // tests/server/past-books-open-questions.test.ts: a question's rows are read with their facts.
  past_question_rows: { row: "bank_transactions" },
  // tests/server/transaction-files.test.ts
  transaction_file_rows: { row: "bank_transactions" },
  transaction_files: { file: "directus_files" },
};

/** One-to-many aliases: collection.alias → [the many collection, its key back to the one]. */
const ALIASES: Record<string, Record<string, [string, string]>> = {
  hoa_members: { board_member_terms: ["hoa_board_members", "hoa_member"] },
  payment_requests: { transactions: ["payment_transactions", "payment_request"] },
  // MEETING_FIELDS carries a meeting's decks (docs/spec-meeting-presentations.md).
  // ...and its attachments (hoa_meetings_files).
  hoa_meetings: { presentations: ["hoa_meetings_presentations", "hoa_meetings_id"], attachments: ["hoa_meetings_files", "hoa_meetings_id"] },
};

export type Db = Record<string, any[]>;

export function seed(): Db {
  return {
    hoa_organizations: [
      { id: ORG, name: "1033 Lenox", modules: { board: true }, responsibilities_published: false, responsibilities_show_unassigned: false },
      { id: OTHER, name: "Elsewhere", modules: null, responsibilities_published: true, responsibilities_show_unassigned: true },
    ],
    directus_users: [
      { id: ID.userAnn, first_name: "Ann", last_name: "Lee", email: "ann@example.test", avatar: "ava-ann" },
      { id: ID.userBob, first_name: "Bob", last_name: "Diaz", email: "bob@example.test", avatar: null },
      { id: ID.userAdmin, first_name: "Ada", last_name: "Min", email: "ada@example.test", avatar: null },
    ],
    directus_files: [{ id: ID.fileOk, title: "Management agreement", type: "application/pdf" }],
    hoa_members: [
      { id: ID.memberAnn, organization: ORG, user: ID.userAnn, first_name: "Ann", last_name: "Lee", status: "active" },
      { id: ID.memberBob, organization: ORG, user: ID.userBob, first_name: "Bob", last_name: "Diaz", status: "active" },
      { id: ID.memberAdmin, organization: ORG, user: ID.userAdmin, first_name: "Ada", last_name: "Min", status: "active" },
      { id: ID.memberOther, organization: OTHER, user: uuid(9), first_name: "Oz", last_name: "Out", status: "active" },
    ],
    hoa_vendors: [
      { id: ID.vendorAcme, organization: ORG, company: "Acme Pest", name: "Al Acme", email: "al@acme.test", phone: "555-0100" },
      { id: ID.vendorOther, organization: OTHER, company: "Other Co", name: "X" },
    ],
    hoa_teams: [{ id: ID.teamGrounds, organization: ORG, name: "Grounds", color: "green" }],
    hoa_projects: [{ id: ID.project, organization: ORG, title: "Roof" }],
    hoa_board_members: [
      { id: ID.termAnn, hoa_member: ID.memberAnn, title: "treasurer", status: "published", term_start: "2026-01-01", term_end: null, end_reason: null, holder_name: null },
      { id: ID.termOld, hoa_member: ID.memberBob, title: "secretary", status: "published", term_start: "2019-01-01", term_end: "2019-12-31", end_reason: null, holder_name: null },
      { id: ID.termOther, hoa_member: ID.memberOther, title: "president", status: "published", term_start: "2026-01-01", term_end: null },
    ],
    hoa_meeting_attendees: [],
    hoa_responsibilities: [
      { id: ID.jobBank, organization: ORG, title: "Reconciles bank statements", category: "finance", cadence: "monthly", basis: "contract", basis_reference: "Management agreement §4", notes: "Board unsure the CPA does it", status: "active", member_visible: true, last_verified: "2026-10-01", last_verified_by: ID.userAdmin, project: null, sort: 1, date_created: "2026-01-01T00:00:00Z" },
      { id: ID.jobPest, organization: ORG, title: "Pest control", category: "building", cadence: "monthly", basis: "unknown", notes: "Disputed with Acme", status: "disputed", member_visible: true, last_verified: null, sort: 2, date_created: "2026-01-01T00:00:00Z" },
      { id: ID.jobHurricane, organization: ORG, title: "Hurricane prep and shutdown", category: "mechanical_safety", cadence: "annual", basis: "unknown", status: "active", member_visible: true, sort: 3, date_created: "2025-06-01T00:00:00Z" },
      { id: ID.jobRetired, organization: ORG, title: "Old pool heater", category: "building", cadence: "annual", status: "retired", member_visible: true, sort: 4, date_created: "2025-01-01T00:00:00Z" },
      { id: ID.jobHidden, organization: ORG, title: "Keys, fobs, gate codes, access list", category: "mechanical_safety", cadence: "continuous", status: "active", member_visible: false, sort: 5, date_created: "2026-01-01T00:00:00Z" },
      { id: ID.jobOther, organization: OTHER, title: "Elsewhere job", category: "finance", status: "active", member_visible: true, date_created: "2026-01-01T00:00:00Z" },
    ],
    hoa_responsibility_assignees: [
      { id: ID.aBank, organization: ORG, responsibility: ID.jobBank, office: "treasurer", role: "owner", start_date: "2026-01-01", end_date: null },
      { id: ID.aPest, organization: ORG, responsibility: ID.jobPest, vendor: ID.vendorAcme, role: "owner", start_date: "2026-01-01", end_date: null },
      { id: ID.aOldSuper, organization: ORG, responsibility: ID.jobHurricane, label: "Old super", role: "owner", start_date: "2025-01-01", end_date: "2026-10-11", holder_name: "Old super" },
      { id: ID.aHidden, organization: ORG, responsibility: ID.jobHidden, member: ID.memberBob, role: "owner", start_date: "2026-01-01", end_date: null },
      { id: ID.aOther, organization: OTHER, responsibility: ID.jobOther, label: "Them", role: "owner", start_date: "2026-01-01", end_date: null },
    ],
    hoa_responsibilities_files: [],
    hoa_activity: [],
  };
}

const idOf = (v: any) => (v && typeof v === "object" ? v.id : v);
const OPS = ["_eq", "_neq", "_in", "_nin", "_null", "_nnull", "_lte", "_gte", "_lt", "_gt", "_starts_with"];

function matches(db: Db, collection: string, row: any, filter: any): boolean {
  if (!filter) return true;
  return Object.entries(filter).every(([k, cond]: [string, any]) => {
    if (k === "_and") return cond.every((f: any) => matches(db, collection, row, f));
    if (k === "_or") return cond.some((f: any) => matches(db, collection, row, f));
    const v = idOf(row[k]);
    if (cond && typeof cond === "object" && Object.keys(cond).some((o) => OPS.includes(o))) {
      return Object.entries(cond).every(([op, x]: [string, any]) => {
        switch (op) {
          case "_eq": return v === x;
          case "_neq": return v !== x;
          case "_in": return (x as any[]).includes(v);
          case "_nin": return !(x as any[]).includes(v);
          case "_null": return x ? v == null : v != null;
          case "_nnull": return x ? v != null : v == null;
          case "_lte": return v != null && v <= x;
          case "_gte": return v != null && v >= x;
          case "_lt": return v != null && v < x;
          case "_gt": return v != null && v > x;
          case "_starts_with": return typeof v === "string" && v.startsWith(x);
          default: return true;
        }
      });
    }
    const related = RELATIONS[collection]?.[k];
    if (!related) throw new Error(`fake directus: no relation ${collection}.${k}`);
    const target = (db[related] ?? []).find((r) => r.id === v);
    return !!target && matches(db, related, target, cond);
  });
}

function expand(db: Db, collection: string, row: any, fields: string[] | undefined): any {
  const out = { ...row };
  const nested = new Map<string, string[]>();
  for (const f of fields ?? []) {
    if (typeof f !== "string") continue; // nested-object field lists: the row comes back as stored
    const [head, ...rest] = f.split(".");
    if (rest.length) nested.set(head!, [...(nested.get(head!) ?? []), rest.join(".")]);
  }
  for (const [head, sub] of nested) {
    const alias = ALIASES[collection]?.[head];
    if (alias) {
      // `deep` is not applied: callers filter what they nest themselves.
      const [many, back] = alias;
      out[head] = (db[many] ?? []).filter((r) => idOf(r[back]) === row.id).map((r) => expand(db, many, r, sub));
      continue;
    }
    const related = RELATIONS[collection]?.[head];
    if (!related) continue;
    const target = (db[related] ?? []).find((r) => r.id === idOf(row[head]));
    out[head] = target ? expand(db, related, target, sub) : null;
  }
  return out;
}

let seq = 1000;

/**
 * Unique fields the fake enforces as Postgres does (many nulls allowed): the
 * 4.12 replay keys, so two requests at once see the second write refused.
 */
export const UNIQUE_FIELDS: Record<string, readonly string[]> = {
  money_approvals: ["client_key"],
  opening_adjustments: ["client_key"],
  payment_transactions: ["dedupe_key"],
  payment_allocations: ["application_key"],
  payment_schedules: ["dedupe_key"],
  bank_transactions: ["payout_key", "external_id"],
  bank_statement_imports: ["client_key"],
  past_years: ["scope_key"],
  statement_sends: ["send_key"],
  payment_plans: ["open_key"],
  hoa_minutes_signatures: ["active_key"],
};

const notUnique = (collection: string, field: string) =>
  Object.assign(new Error(`Value for field "${field}" in collection "${collection}" has to be unique.`), {
    errors: [{ message: "has to be unique", extensions: { code: "RECORD_NOT_UNIQUE", collection, field } }],
  });

/** Throws RECORD_NOT_UNIQUE when a write would give two rows one value. */
function assertUnique(collection: string, rows: any[], writes: Array<{ id?: unknown; data: any }>) {
  for (const field of UNIQUE_FIELDS[collection] ?? []) {
    const taken = new Map<unknown, unknown>(rows.filter((r) => r[field] != null).map((r) => [r[field], r.id]));
    for (const w of writes) {
      const v = w.data?.[field];
      if (v == null) continue;
      if (taken.has(v) && taken.get(v) !== w.id) throw notUnique(collection, field);
      taken.set(v, w.id ?? Symbol("new"));
    }
  }
}

export function fakeDirectus(state: { db: Db; fail?: { failCreate?: string } }) {
  const calls: any[] = [];
  const request = async (op: any) => {
    const db = state.db;
    const opts = state.fail ?? {};
    calls.push(op);
    const rows = (db[op.collection] ??= []);
    switch (op.op) {
      case "readItems":
        return rows.filter((r) => matches(db, op.collection, r, op.query?.filter)).map((r) => expand(db, op.collection, r, op.query?.fields));
      case "readItem": {
        const r = rows.find((x) => x.id === op.id);
        if (!r) throw Object.assign(new Error("not found"), { statusCode: 403 });
        return expand(db, op.collection, r, op.query?.fields);
      }
      case "createItem":
      case "createItems": {
        if (opts.failCreate === op.collection) throw new Error("boom");
        const list = op.op === "createItems" ? op.data : [op.data];
        // A primary key given twice is refused, as Postgres does.
        if (list.some((d: any) => d.id != null && rows.some((r) => r.id === d.id))) throw notUnique(op.collection, "id");
        assertUnique(op.collection, rows, list.map((data: any) => ({ id: data.id, data })));
        const made = list.map((d: any) => {
          const { evidence, ...rest } = d;
          const row = { id: uuid(seq++), date_created: "2026-11-15T12:00:00Z", ...rest };
          rows.push(row);
          for (const e of evidence ?? []) db.hoa_responsibilities_files!.push({ id: seq++, hoa_responsibilities_id: row.id, ...e });
          return row;
        });
        return op.op === "createItems" ? made : made[0];
      }
      case "updateItem": {
        const r = rows.find((x) => x.id === op.id);
        if (!r) throw new Error("not found");
        assertUnique(op.collection, rows, [{ id: r.id, data: op.data }]);
        const { evidence, ...rest } = op.data;
        Object.assign(r, rest);
        if (evidence) {
          db.hoa_responsibilities_files = db.hoa_responsibilities_files!.filter((j) => !evidence.delete.includes(j.id));
          for (const e of evidence.create) db.hoa_responsibilities_files!.push({ id: seq++, hoa_responsibilities_id: r.id, ...e });
        }
        return r;
      }
      case "updateItems":
        // By query: the rows it matches (none is no error), as Directus does.
        if (!Array.isArray(op.ids)) {
          const hit = rows.filter((r) => matches(db, op.collection, r, op.ids.filter));
          // As Directus does: it selects, then updates what it selected, so another write can land between.
          if ((opts as { selectThenUpdate?: boolean }).selectThenUpdate) for (let i = 0; i < 50; i++) await Promise.resolve();
          assertUnique(op.collection, rows, hit.map((r) => ({ id: r.id, data: op.data })));
          return hit.map((r) => Object.assign(r, op.data));
        }
        assertUnique(op.collection, rows, op.ids.map((id: any) => ({ id, data: op.data })));
        return op.ids.map((id: any) => {
          const r = rows.find((x) => x.id === id);
          if (!r) throw new Error("not found");
          return Object.assign(r, op.data);
        });
      case "aggregate": {
        // A CountSpec's REST read (directus-graphql restRead): count only, ungrouped.
        const n = rows.filter((r) => matches(db, op.collection, r, op.query?.query?.filter)).length;
        return [{ count: String(n) }];
      }
      case "deleteItem":
        db[op.collection] = rows.filter((x) => x.id !== op.id);
        return null;
      case "deleteItems":
        db[op.collection] = rows.filter((x) => !op.ids.includes(x.id));
        return null;
      case "updateItemsBatch":
        if ((opts as { failUpdateBatch?: string }).failUpdateBatch === op.collection) throw new Error("boom");
        assertUnique(op.collection, rows, op.data.map(({ id, ...rest }: any) => ({ id, data: rest })));
        return op.data.map(({ id, ...rest }: any) => {
          const r = rows.find((x) => x.id === id);
          if (!r) throw new Error("not found");
          return Object.assign(r, rest);
        });
      case "uploadFiles": {
        // Uploaded with the app's token: no folder unless the form names one.
        const file = op.form.get("file") as File;
        const row = {
          id: uuid(seq++),
          folder: op.form.get("folder") ?? null,
          title: op.form.get("title") ?? null,
          description: op.form.get("description") ?? null,
          type: file.type,
          filesize: file.size,
          filename_download: file.name,
          uploaded_by: "app-token-user",
        };
        rows.push(row);
        return row;
      }
      default:
        throw new Error(`fake directus: ${op.op}`);
    }
  };
  return { request, calls };
}

/** For `vi.mock("@directus/sdk", ...)`: every op becomes a plain descriptor the fake reads. */
export function sdkMock() {
  return {
    readItems: (collection: string, query?: any) => ({ op: "readItems", collection, query }),
    readItem: (collection: string, id: string, query?: any) => ({ op: "readItem", collection, id, query }),
    aggregate: (collection: string, query?: any) => ({ op: "aggregate", collection, query }),
    readFile: (id: string, query?: any) => ({ op: "readItem", collection: "directus_files", id, query }),
    readFiles: (query?: any) => ({ op: "readItems", collection: "directus_files", query }),
    updateFiles: (ids: string[], data: any) => ({ op: "updateItems", collection: "directus_files", ids, data }),
    readUsers: (query?: any) => ({ op: "readItems", collection: "directus_users", query }),
    readUser: (id: string, query?: any) => ({ op: "readItem", collection: "directus_users", id, query }),
    createUser: (data: any) => ({ op: "createItem", collection: "directus_users", data }),
    uploadFiles: (form: FormData) => ({ op: "uploadFiles", collection: "directus_files", form }),
    updateFile: (id: string, data: any) => ({ op: "updateItem", collection: "directus_files", id, data }),
    createItem: (collection: string, data: any) => ({ op: "createItem", collection, data }),
    createItems: (collection: string, data: any) => ({ op: "createItems", collection, data }),
    updateItem: (collection: string, id: string, data: any) => ({ op: "updateItem", collection, id, data }),
    updateItems: (collection: string, ids: string[], data: any) => ({ op: "updateItems", collection, ids, data }),
    deleteItem: (collection: string, id: string) => ({ op: "deleteItem", collection, id }),
    deleteItems: (collection: string, ids: string[]) => ({ op: "deleteItems", collection, ids }),
    deleteFiles: (ids: string[]) => ({ op: "deleteItems", collection: "directus_files", ids }),
    updateItemsBatch: (collection: string, data: any[]) => ({ op: "updateItemsBatch", collection, data }),
    readNotifications: (query?: any) => ({ op: "readItems", collection: "directus_notifications", query }),
    updateNotifications: (ids: string[], data: any) => ({ op: "updateItems", collection: "directus_notifications", ids, data }),
  };
}

export interface Who {
  userId: string | null;
  admin?: boolean;
  memberId?: string | null;
  grants?: Record<string, boolean> | null;
  office?: string | null;
  /** Helper or committee areas (docs/spec-delegation.md). */
  helps?: string[];
  /** Residency in this community, for audiences (docs/spec-meeting-audience.md). Default none. */
  residency?: "owner" | "tenant" | "none";
  /**
   * A pending membership: the row exists (`memberId`) but is not active, so
   * only an admin hat survives, as role-context.ts resolves it.
   */
  pending?: boolean;
}

export const PERSONAS = {
  admin: { userId: ID.userAdmin, admin: true, memberId: ID.memberAdmin } as Who,
  editor: { userId: uuid(5), memberId: uuid(15), grants: { responsibilities: true } } as Who,
  manager: { userId: uuid(6), memberId: uuid(16), grants: { projects: true, directory: true } } as Who,
  board: { userId: ID.userAnn, memberId: ID.memberAnn, office: "treasurer" } as Who,
  owner: { userId: ID.userBob, memberId: ID.memberBob } as Who,
  outsider: { userId: uuid(7), memberId: null } as Who,
  nobody: { userId: null } as Who,
};

/** Stub every auto-imported global the routes and utils reach for. */
export function stubGlobals(state: { who: Who; db: Db; fail?: { failCreate?: string } }) {
  const directus = () => fakeDirectus(state);
  let client = directus();
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("getQuery", (e: any) => e?.__query ?? {});
  vi.stubGlobal("readBody", async (e: any) => e?.__body);
  vi.stubGlobal("getRouterParam", (e: any, name: string) => e?.__params?.[name]);
  vi.stubGlobal("setHeader", (e: any, k: string, v: string) => ((e.__headers ??= {})[k] = v));
  vi.stubGlobal("getRequestIP", () => "203.0.113.1");
  vi.stubGlobal("getHeader", () => "vitest");
  vi.stubGlobal("requireUserSession", async () => {
    if (!state.who.userId) throw Object.assign(new Error("Unauthorized"), { statusCode: 401 });
    return { user: { id: state.who.userId } };
  });
  vi.stubGlobal("getUserSession", async () => (state.who.userId ? { user: { id: state.who.userId } } : {}));
  vi.stubGlobal("checkAdminAccess", async () => ({ isAdmin: !!state.who.admin, userId: state.who.userId }));
  vi.stubGlobal("checkMembership", async () =>
    state.who.memberId && !state.who.pending ? { isMember: true, memberId: state.who.memberId } : { isMember: false }
  );
  vi.stubGlobal("getManagerGrants", async () => state.who.grants ?? null);
  vi.stubGlobal("getHelperAreas", async () => (state.who.pending ? [] : (state.who.helps ?? [])));
  vi.stubGlobal("getBoardPosition", async () => state.who.office ?? null);
  // ID.fileOk is a library file; so is any file filed in the community's library folders.
  vi.stubGlobal("filesOutsideOrg", async (org: string, ids: string[]) => {
    const library = new Set([storageOf(org).rootId, ...Object.values(storageOf(org).map)]);
    return ids.filter((i) => i !== ID.fileOk && !library.has((state.db.directus_files ?? []).find((f) => f.id === i)?.folder));
  });
  // Each community's library, with its Records folders (org-storage.ts STORAGE_TREE).
  vi.stubGlobal("ensureOrgStorage", async (orgId: string) => storageOf(orgId));
  vi.stubGlobal("getTypedDirectus", () => client);
  // The caller's role context, as role-context.ts resolves it, on the persona:
  // residency, the board hat, and whether they work the meetings area. `extra`
  // reads as the batch's REST fallback would, against the fake.
  const roleContextOf = () => {
    const who = state.who;
    const active = !!who.memberId && !who.pending;
    const worksMeetings = !!who.admin || (active && (!!who.grants?.meetings || (who.helps ?? []).includes("meetings")));
    return {
      context: {
        membershipId: who.memberId ?? null,
        active,
        residency: active ? (who.residency ?? "none") : "none",
        hats: { board: active && !!who.office, admin: !!who.admin },
        areas: { meetings: { canWork: worksMeetings } },
      } as any,
      allowed: !!who.memberId || !!who.admin,
    };
  };
  vi.stubGlobal("getRoleContext", async () => roleContextOf());
  vi.stubGlobal("getRoleContextWith", async (_e: any, _orgId: string, extra: Record<string, any>) => ({
    ...roleContextOf(),
    rows: Object.keys(extra ?? {}).length
      ? await (await import("#core/server/utils/directus-graphql")).readItemsBatchRest(extra)
      : {},
  }));
  // A route's batch runs as the same reads, one by one, against the fake. The
  // access helpers stay on the personas above (readItemsBatch is not stubbed,
  // so accessSnapshot finds no batch reader and they read as before).
  vi.stubGlobal("batchWithAccessSnapshot", async (_e: any, _orgId: string, specs: any) =>
    (await import("#core/server/utils/directus-graphql")).readItemsBatchRest(specs)
  );
  return {
    reset: () => (client = directus()),
    get calls() {
      return client.calls;
    },
  };
}

/** The fake library layout of a community: root and the folders the tests name. */
export const storageOf = (orgId: string) => ({
  rootId: `root-${orgId}`,
  map: { documents: `documents-${orgId}`, records: `records-${orgId}`, "records/receipts": `receipts-${orgId}`, "records/leases": `leases-${orgId}`, "records/presentations": `presentations-${orgId}`, "records/meetings": `meetings-${orgId}`, "records/opening": `opening-${orgId}` } as Record<string, string>,
});

export const ev = (o: { query?: any; body?: any; params?: any } = {}) => ({ __query: o.query, __body: o.body, __params: o.params }) as any;
