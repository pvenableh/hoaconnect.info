/**
 * The Data Trust export map: for every collection in the schema, how a row is
 * known to belong to one organization, and which export tier it appears in.
 *
 * This is data rather than a rule because the schema is not uniform. Most
 * collections carry an `organization` FK and scope trivially. Sixteen do not —
 * junctions and children (`hoa_channel_messages`, `hoa_meeting_attendees`,
 * `hoa_projects_files`, …) reach their org only through a parent row. And a
 * handful of collections in the same database are not community data at all:
 * the billing account belongs to the property-management agency, the coupon and
 * plan catalogs belong to the platform, and push subscriptions are device
 * tokens. Writing "everything with an organization column" would silently ship
 * an incomplete archive; writing "every collection" would hand a community
 * another party's records.
 *
 * The failure mode this file exists to prevent is a QUIET one. An export that
 * omits a collection still produces a valid-looking zip, and nobody discovers
 * the gap until a board is mid-dispute and their channel history isn't there.
 * So `unmappedCollections()` exists to be asserted in a test against the live
 * `CollectionNames` enum: adding a collection to the schema without deciding
 * where it belongs fails the build.
 *
 * Pure: no Directus, no fs, no H3.
 */

import { visibleTiersFor, type LedgerViewer } from "../ledger/visibility";

/**
 * `full` — everything, for the community's own board.
 * `shareable` — the variant that is safe to hand an incoming manager: the
 *   operational record without the board's private deliberation.
 */
export type ExportTier = "full" | "shareable";

export const EXPORT_TIERS: readonly ExportTier[] = ["full", "shareable"] as const;

/** How rows of a collection are traced back to one organization. */
export type OrgScope =
  /** The organization row itself — filtered by primary key, not by an FK. */
  | { readonly kind: "self" }
  /** A direct FK to `hoa_organizations`. `field` is almost always `organization`. */
  | { readonly kind: "direct"; readonly field: string }
  /** No org column; reached by matching `field` against a parent's exported ids. */
  | { readonly kind: "via"; readonly parent: string; readonly field: string };

export interface CsvColumn {
  readonly header: string;
  readonly path: string;
}

/**
 * Which ROWS of a collection travel in the shareable tier.
 *
 * Redaction blanks fields; this keeps or drops whole rows. Declarative on
 * purpose — a field and a set of allowed values, not a predicate function — so
 * the worker can push it into the Directus query rather than reading everything
 * and discarding half. That matters for the same reason it matters in the
 * ledger reader: a filter applied after the read makes every count and every
 * page boundary lie, and here it would also mean withheld rows crossing the
 * wire before being thrown away.
 */
export interface RowFilter {
  readonly field: string;
  /** Rows whose `field` is one of these are kept. Everything else is dropped. */
  readonly keep: readonly string[];
  /** Why, for the manifest and for the next person reading this map. */
  readonly note: string;
}

export interface ExportEntry {
  readonly collection: string;
  /** Human name, used in the manifest and the archive README. */
  readonly label: string;
  readonly scope: OrgScope;
  readonly tiers: readonly ExportTier[];
  /**
   * Fields blanked in the `shareable` tier only. Used where a collection is
   * operationally necessary but carries something that should not travel.
   */
  readonly redact?: readonly string[];
  /**
   * Columns removed in EVERY tier, `full` included: never read from Directus
   * and never written to the archive (the key is absent, not null). Only for
   * what must not leave the platform in any copy, such as sealed credentials
   * a community leaving could not use and should not carry.
   */
  readonly omit?: readonly string[];
  /**
   * Rows kept in the `shareable` tier only. Absent means every row travels.
   * `full` is verbatim by definition and never filtered.
   */
  readonly shareableRows?: RowFilter;
  /** When set, the archive also gets a human-readable CSV of this collection. */
  readonly csv?: {
    readonly file: string;
    readonly columns: readonly CsvColumn[];
  };
}

const BOTH: readonly ExportTier[] = ["full", "shareable"];
const FULL_ONLY: readonly ExportTier[] = ["full"];

/**
 * Who a `shareable` archive is written for, in the ledger's own terms: someone
 * with a seat in the community and no office in it.
 *
 * Deliberately NOT a manager, even though the archive's usual reader is an
 * incoming one. A shareable export is the copy a community can hand to anybody
 * — a successor, a lawyer, an owner who asked for it — and it stops being that
 * the moment its contents depend on who is receiving it. The board's own copy
 * is the `full` tier, which is verbatim.
 */
const SHAREABLE_ARCHIVE_VIEWER: LedgerViewer = {
  isMember: true,
  isBoard: false,
  isManager: false,
  isAdmin: false,
};

/** Shorthand for the overwhelmingly common case. */
function direct(
  collection: string,
  label: string,
  tiers: readonly ExportTier[],
  extra: Partial<ExportEntry> = {}
): ExportEntry {
  return { collection, label, scope: { kind: "direct", field: "organization" }, tiers, ...extra };
}

function via(
  collection: string,
  label: string,
  parent: string,
  field: string,
  tiers: readonly ExportTier[]
): ExportEntry {
  return { collection, label, scope: { kind: "via", parent, field }, tiers };
}

/**
 * Collections deliberately NOT exported, each with the reason it isn't the
 * community's to take. Kept as data so the completeness test can tell "decided
 * to exclude" apart from "forgot".
 */
export const PLATFORM_COLLECTIONS: Readonly<Record<string, string>> = {
  jurisdiction_rules:
    "Report tiers, limits and dates by state and community kind (docs/spec-month-close.md §10): the same rows for every community, no org column. A closed year keeps the tier it used on ledger_years.",
  hoa_statute_references:
    "The shared statute library: the same rows for every community, with no org column. A community's flags travel with the citation they were curated against (statute_citation).",
  hoa_data_exports:
    "Operational metadata about the export mechanism itself. Every archive already carries its own manifest, and a list of past jobs points at archives that have since been purged — including it would also mean every archive contains its own in-progress row.",
  billing_accounts:
    "Owned by the property-management agency, not the community. Travels with the PM (Pillar A, PM portability).",
  billing_account_members:
    "Agency staff roster on the billing account — the agency's record, not the community's.",
  block_hero: "Platform marketing page content. No org column, no community meaning.",
  stripe_webhook_events:
    "The Stripe webhook's event ledger (docs/spec-pay-link.md §7.1): platform machinery that also holds the platform's own events. Every booked payment is already in payment_transactions.",
  coupons: "Platform-wide discount catalog.",
  payee_memory:
    "The bank learner's counted answers per payee (docs/spec-bank-learner.md §9): derived working data. The confirmed matches it was counted from travel on bank_transactions and bank_row_lines.",
  phone_accounts: "HOA Connect's own phone-provider account details and sealed credentials.",
  coupons_subscription_plans: "Junction on the platform discount catalog.",
  subscription_plans: "Platform pricing catalog — the same rows for every customer.",
  waitlist_signups: "Platform signup funnel, predates any organization.",
  push_subscriptions:
    "Browser push endpoints and encryption keys per device. Useless outside this install and a live credential — never exported.",
  ops_audit_log:
    "HOA Connect's operator audit trail (refunds, cancellations, band moves): staff names, Stripe ids. The platform's record of its own actions.",
  ops_job_heartbeats: "Platform scheduled-job status. No org column, no community meaning.",
  support_requests:
    "Conversations with HOA Connect's support desk, which also hold staff-only internal notes. The platform's helpdesk, not the community's records.",
  support_messages: "The messages in support_requests, internal notes included. Same reason.",
  ai_answer_cache:
    "Server-side memo of answers the assistant gave from the community's own records, keyed by a question hash. Operator data, admin token only; every fact in it is already exported from its source collection.",
  ai_activity:
    "HOA Connect's record of assistant turns, kept to run and improve the service. Operator data, admin token only; never part of a community's records.",
  ai_activity_views:
    "Who at HOA Connect opened the text of an assistant turn. Operator data, admin token only.",
  ai_settings_changes:
    "HOA Connect's trail of changes to a community's assistant settings. Operator data, admin token only; the settings themselves travel with the organization.",
  hoa_email_send_leases:
    "The send queue's per-email mutex — a row exists only while a run is preparing or sending, and means nothing outside this install. The send itself travels as hoa_emails and its recipient rows.",
  hoa_threads:
    "The inbox's index of which records have a comment thread (docs/spec-inbox.md): derived bookkeeping, rebuilt from hoa_comments, which travel in full.",
  hoa_thread_follows:
    "Each person's inbox row on a thread: unread and muted flags and the last activity stamp. Per-person read state of this install; the discussion itself travels as hoa_comments.",
  hoa_presence:
    "Who has an editor open right now, and who last saved a record through a server route (docs/spec-presence.md): heartbeats and save notes, meaningless outside this install.",
};

/**
 * Every exported collection.
 *
 * Tier notes — what `shareable` withholds and why:
 *   - the `ai_*` family: the board's private prompts, drafts and AI billing.
 *   - `hoa_activity`: per-person page-level activity. Operationally useless to a
 *     successor and reads as surveillance when handed over.
 *   - the channel family: internal board chat is deliberation, not record.
 *   - `hoa_comments` / `hoa_reactions`: threaded discussion on requests and
 *     documents, same reasoning as channels.
 *   - moderation and report logs: who reported or hid whom.
 *   - `hoa_email_activity`: per-recipient open and click tracking.
 *   - `coupon_usage`: the community's platform billing history.
 * `org_audit_log` is the exception to the shape of this list: it appears in
 * BOTH tiers, filtered by ROW rather than withheld whole — the shareable copy
 * carries the community's owner-visible history and leaves the board-tier
 * entries behind. See its entry.
 * Member delinquency (`payment_*`, the balance fields on `hoa_members`) stays in
 * BOTH tiers on purpose — a successor manager cannot do the job without it, and
 * withholding it would make the shareable export a courtesy rather than a
 * handover.
 */
export const EXPORT_MAP: readonly ExportEntry[] = [
  // ── The organization itself ───────────────────────────────────────────────
  {
    collection: "hoa_organizations",
    label: "Organization",
    scope: { kind: "self" },
    tiers: BOTH,
    redact: ["stripe_customer_id", "stripe_subscription_id", "stripe_connect_account_id"],
  },

  // ── People, units, households ─────────────────────────────────────────────
  direct("hoa_members", "Members", BOTH, {
    redact: ["manager_permissions"],
    csv: {
      file: "members.csv",
      columns: [
        { header: "First name", path: "first_name" },
        { header: "Last name", path: "last_name" },
        { header: "Email", path: "email" },
        { header: "Phone", path: "phone" },
        { header: "Type", path: "member_type" },
        { header: "Status", path: "status" },
        { header: "Company", path: "company" },
        { header: "Mailing address", path: "mailing_address" },
        { header: "Payment status", path: "payment_status" },
        { header: "Last payment date", path: "last_payment_date" },
      ],
    },
  }),
  direct("hoa_units", "Units", BOTH, {
    // `unit_number`, not `name` — hoa_units carries the number, the status
    // and the mailbox. The JSON beside it is the whole row either way; these
    // columns only have to be the ones a person would open a spreadsheet for.
    csv: {
      file: "units.csv",
      columns: [
        { header: "Unit", path: "unit_number" },
        { header: "Status", path: "status" },
        { header: "Mailbox", path: "mailbox" },
      ],
    },
  }),
  via("hoa_member_units", "Member–unit links", "hoa_members", "member_id", BOTH),
  via("hoa_board_members", "Board terms", "hoa_members", "hoa_member", BOTH),
  direct("hoa_vehicles", "Vehicles", BOTH),
  direct("hoa_pets", "Pets", BOTH),
  direct("hoa_leases", "Leases", BOTH),
  direct("hoa_invitations", "Invitations", BOTH),
  direct("hoa_join_requests", "Join requests", BOTH),
  direct("hoa_member_change_requests", "Member change requests", BOTH),
  direct("hoa_teams", "Teams", BOTH),
  direct("hoa_team_members", "Team membership", BOTH),
  // Who could work which area for the community, and when (docs/spec-delegation.md).
  // Owner-visible in the ledger already, so both copies carry it.
  direct("hoa_area_grants", "Helper and committee grants", BOTH),
  direct("hoa_vendors", "Vendors", BOTH),

  // ── Governance and the record of decisions ────────────────────────────────
  direct("hoa_governance", "Governance documents", BOTH),
  // Governing documents (docs/plan-governing-docs.md). The shareable copy is
  // what a member sees in the app: published documents, and through `via` only
  // their provisions and links; confirmed statute flags. Drafts, uploaded scans,
  // unconfirmed suggestions and the edit history stay in the board's full copy.
  direct("hoa_governing_documents", "Governing documents", BOTH, {
    shareableRows: {
      field: "status",
      keep: ["published", "superseded"],
      note: "Drafts and documents in review are not yet the community's published text.",
    },
  }),
  {
    collection: "hoa_governing_provisions",
    label: "Governing document provisions",
    scope: { kind: "via", parent: "hoa_governing_documents", field: "document" },
    tiers: BOTH,
    shareableRows: {
      field: "review_state",
      keep: ["reviewed", "verified"],
      note: "OCR drafts have not been checked against the recorded page.",
    },
  },
  via("hoa_governing_provision_links", "Provision links", "hoa_governing_provisions", "from_provision", BOTH),
  via("hoa_governing_sources", "Governing document source files", "hoa_governing_documents", "document", FULL_ONLY),
  via("hoa_governing_pages", "Governing document page scans", "hoa_governing_sources", "source", FULL_ONLY),
  direct("hoa_statute_flags", "Statute flags", BOTH, {
    shareableRows: {
      field: "status",
      keep: ["confirmed", "counsel_confirmed"],
      note: "Suggested and dismissed flags were never shown to members.",
    },
  }),
  via("hoa_statute_flags_provisions", "Statute flag provisions", "hoa_statute_flags", "flag", BOTH),
  via("hoa_statute_flags_references", "Statute flag references", "hoa_statute_flags", "flag", BOTH),
  direct("hoa_governing_audit_log", "Governing document edit history", FULL_ONLY),
  direct("hoa_meetings", "Meetings", BOTH),
  via("hoa_meeting_attendees", "Meeting attendance", "hoa_meetings", "meeting", BOTH),
  direct("hoa_meeting_rsvps", "Meeting RSVPs", BOTH),
  // The working copy of an agenda or minutes is not the community's handout until it is posted
  // (docs/plan-meeting-papers.md §8), and a row holds both, so only the full archive carries it.
  direct("hoa_meeting_papers", "Meeting agendas and minutes", FULL_ONLY),
  // Signer IP and browser, and superseded wording: the community's own record, not a handout.
  direct("hoa_minutes_signatures", "Minutes signatures", FULL_ONLY),
  via("hoa_meetings_files", "Meeting attachments", "hoa_meetings", "hoa_meetings_id", BOTH),
  direct("hoa_presentations", "Presentations", BOTH),
  direct("hoa_presentation_slides", "Presentation slides", BOTH),
  via("hoa_meetings_presentations", "Meeting presentations", "hoa_meetings", "hoa_meetings_id", BOTH),
  direct("hoa_polls", "Polls", BOTH),
  // Who chose what is the board's record, not the community's handout: the
  // shareable copy keeps the tallies and drops the voter, unit and caster.
  direct("hoa_poll_votes", "Poll votes", BOTH, { redact: ["user", "unit", "cast_by"] }),
  direct("hoa_poll_options", "Poll options", BOTH),
  via("hoa_poll_options_images", "Poll option images", "hoa_poll_options", "hoa_poll_options_id", BOTH),
  via("hoa_poll_options_attachments", "Poll option attachments", "hoa_poll_options", "hoa_poll_options_id", BOTH),
  direct("hoa_poll_eligible_units", "Ballot eligible units", BOTH),
  // Every cast, change and withdrawal, by member: the audit trail travels only
  // in the board's verbatim copy.
  direct("hoa_poll_vote_log", "Poll vote history", FULL_ONLY),
  // The board's motions and answers. A director's own vote is in the full copy
  // only: whether votes are named is still open (docs/spec-decision-track.md).
  direct("hoa_board_approvals", "Board approvals", BOTH, { redact: ["decided_by", "user_created", "user_updated"] }),
  direct("hoa_board_approval_votes", "Board approval votes", FULL_ONLY),
  // Ideas (docs/spec-ideas.md, "Exports"): the shareable copy keeps the ideas
  // and their outcomes and drops who wrote them; who supports an idea is the
  // board's to see, so supporters and reports travel only in the full copy.
  direct("hoa_idea_categories", "Idea categories", BOTH),
  direct("hoa_ideas", "Ideas", BOTH, { redact: ["user_created", "user_updated"] }),
  via("hoa_ideas_images", "Idea images", "hoa_ideas", "hoa_ideas_id", BOTH),
  direct("hoa_idea_supports", "Idea supports", FULL_ONLY),
  direct("hoa_idea_reports", "Idea reports", FULL_ONLY),
  direct("hoa_idea_events", "Idea history", BOTH, { redact: ["actor"] }),
  // Spaces (docs/spec-spaces.md, "Exports"): the shareable copy keeps who has
  // which space and the history, without the board's notes on a space or who
  // assigned and released it. Map images go with the record files.
  direct("hoa_space_types", "Space types", BOTH),
  direct("hoa_space_maps", "Space maps", BOTH),
  direct("hoa_spaces", "Spaces", BOTH, { redact: ["notes"] }),
  direct("hoa_space_assignments", "Space assignment history", BOTH, { redact: ["assigned_by", "ended_by"] }),
  // Pages (docs/spec-pages.md, "Exports"): the shareable copy keeps every page
  // and its blocks, without who wrote or last edited it. Page images are record
  // files and go with the files export.
  direct("hoa_pages", "Pages", BOTH, { redact: ["user_created", "user_updated"] }),
  // Connections (docs/spec-connections.md, "Exports"): the board's own copy
  // keeps each connection's settings, never a usable token. The view log is
  // full only: the shareable copy does not carry who looked at which photo.
  direct("hoa_connections", "Building access and camera connections", FULL_ONLY, {
    omit: ["secret", "secret_hint", "key_version", "sync_cursor", "syncing_since", "last_attempt_at", "deactivates_on"],
  }),
  direct("hoa_connection_views", "Building access and camera view log", FULL_ONLY),
  // Phone line (docs/spec-phone-line.md, 4.5): the board's own copy keeps the
  // line, its menu and the call log. Never the provider ids, the stored audio
  // or what a caller said: an export by an admin must not open a message left
  // for someone else.
  direct("phone_lines", "Phone line", FULL_ONLY, { omit: ["twilio_number_sid", "audio"] }),
  direct("phone_directory_entries", "Phone menu entries", FULL_ONLY),
  direct("phone_calls", "Phone calls", FULL_ONLY, { omit: ["call_sid", "recording_sid", "transcription"] }),
  direct("hoa_announcements", "Announcements", BOTH),
  direct("hoa_acknowledgments", "Notice acknowledgments", BOTH),
  direct("hoa_forms", "Forms to sign", BOTH),
  direct("hoa_form_signatures", "Form signatures", BOTH),

  // ── Operations ────────────────────────────────────────────────────────────
  direct("hoa_requests", "Requests", BOTH, {
    csv: {
      file: "requests.csv",
      columns: [
        { header: "Type", path: "type" },
        { header: "Title", path: "title" },
        { header: "Status", path: "status" },
        { header: "Priority", path: "priority" },
        { header: "Category", path: "category" },
        { header: "Unit", path: "unit.unit_number" },
        { header: "Due date", path: "due_date" },
        { header: "Opened", path: "date_created" },
        { header: "Description", path: "description" },
      ],
    },
  }),
  direct("hoa_tasks", "Tasks", BOTH),
  // The responsibilities register (plan §3.4): who does each standing job and
  // who did before. It is what an incoming manager needs most, so it travels in
  // both tiers; the board's notes stay in the full copy. Its human-readable
  // form is the PDF (GET /api/org/responsibilities/export.pdf), not a CSV here.
  direct("hoa_responsibilities", "Responsibilities register", BOTH, { redact: ["notes"] }),
  direct("hoa_responsibility_assignees", "Responsibility holders", BOTH, { redact: ["notes"] }),
  via("hoa_responsibilities_files", "Responsibility evidence", "hoa_responsibilities", "hoa_responsibilities_id", BOTH),
  via("hoa_tasks_users", "Task assignments", "hoa_tasks", "hoa_tasks_id", BOTH),
  direct("hoa_projects", "Projects", BOTH),
  via("hoa_projects_users", "Project assignments", "hoa_projects", "hoa_projects_id", BOTH),
  via("hoa_projects_files", "Project attachments", "hoa_projects", "hoa_projects_id", BOTH),
  via("hoa_projects_vendors", "Project vendors", "hoa_projects", "hoa_projects_id", BOTH),
  direct("hoa_project_events", "Project events", BOTH),
  via(
    "hoa_project_events_files",
    "Project event attachments",
    "hoa_project_events",
    "hoa_project_events_id",
    BOTH
  ),
  direct("hoa_amenities", "Amenities", BOTH),

  // ── Documents ─────────────────────────────────────────────────────────────
  direct("hoa_documents", "Documents", BOTH),
  direct("hoa_document_categories", "Document categories", BOTH),
  // Financial reports (docs/spec-finance-levels.md §2): a successor manager
  // needs the board-only statements too, so the full copy carries every row.
  // The shareable copy can reach an owner, so it keeps the owners' rows only.
  direct("hoa_financial_reports", "Financial reports", BOTH, {
    shareableRows: {
      field: "audience",
      keep: ["owners"],
      note: "Reports for owners only. Board-only reports stay in the community's own full export.",
    },
  }),

  // ── Money ─────────────────────────────────────────────────────────────────
  direct("payment_requests", "Dues and invoices", BOTH),
  direct("payment_transactions", "Payments received", BOTH),
  // Receivables (docs/spec-receivables.md): the bank deposits offline payments
  // were grouped into. No household is named; the totals are summed from payments.
  direct("payment_deposits", "Bank deposits", BOTH),
  direct("payment_expenses", "Expenses", BOTH),
  // Budgets (docs/plan-finance-dashboard.md §5a). Owners see an adopted budget's
  // marks, so the shareable copy carries adopted ones; a draft is the board's.
  // Lines follow their budget, so a draft's lines stay out with it.
  direct("budgets", "Budgets", BOTH, {
    shareableRows: { field: "state", keep: ["adopted"], note: "Adopted budgets only. Drafts stay in the community's own full export." },
  }),
  via("budget_lines", "Budget lines", "budgets", "budget", BOTH),
  // Typed months (docs/spec-finance-dashboard.md §6): a line can name a fund owners
  // do not see, so the community's own copy only.
  direct("month_totals", "Monthly totals typed by the board", FULL_ONLY),
  // Bank feed (docs/spec-bank-accounts.md): what the bank said, with the
  // matches a person confirmed. No sealed token lives here (that is on the
  // connection row, full only); the feed names no household.
  direct("bank_accounts", "Bank accounts", BOTH),
  // The learner's working columns (docs/spec-bank-learner.md §9) stay behind.
  direct("bank_transactions", "Bank transactions", BOTH, { omit: ["payee_key", "learned"] }),
  // Past books (docs/spec-past-books.md §11, P14): the worksheet is the
  // community's own copy only. Its lines and notes name owners.
  direct("bank_statement_imports", "Uploaded bank statements", FULL_ONLY),
  via("bank_row_lines", "Past bank row labels", "bank_transactions", "row", FULL_ONLY),
  direct("past_years", "Past years", FULL_ONLY),
  direct("past_rates", "Past dues and assessment rates", FULL_ONLY),
  direct("past_reference_rows", "Old ledger rows", FULL_ONLY),
  direct("past_year_notes", "Owner notes on past years", FULL_ONLY),
  // PB.11: who was given time-limited access to Past Years, and their notes on rows.
  direct("past_helpers", "Past books helpers", FULL_ONLY),
  // Fund ledger (docs/spec-fund-ledger.md, spec-month-close.md §8): the community's own books, full copy only.
  direct("ledger_entries", "Ledger entries", FULL_ONLY),
  direct("ledger_lines", "Ledger lines", FULL_ONLY),
  direct("ledger_account_labels", "Ledger account labels", FULL_ONLY),
  direct("ledger_rebuilds", "Ledger rebuilds", FULL_ONLY),
  direct("ledger_periods", "Month checks and sign-offs", FULL_ONLY),
  direct("ledger_bank_checks", "Monthly bank checks", FULL_ONLY),
  direct("ledger_years", "Fiscal years", FULL_ONLY),
  direct("oversight_groups", "Oversight groups", FULL_ONLY),
  direct("oversight_group_members", "Oversight group members", FULL_ONLY),
  direct("oversight_grants", "Oversight grants", FULL_ONLY),
  direct("past_row_notes", "Notes on past bank rows", FULL_ONLY),
  // Questions about past finances put to a named person, and the rows they are about.
  direct("past_questions", "Questions about past finances", FULL_ONLY),
  direct("past_question_rows", "Bank rows a question is about", FULL_ONLY),
  // Invoices, receipts and check images on past bank rows. Who sees each is the board's choice.
  direct("transaction_files", "Documents on past payments", FULL_ONLY),
  direct("transaction_file_rows", "Payments each document is for", FULL_ONLY),
  direct("project_payments", "Past payments for projects", FULL_ONLY),
  direct("project_home_owed", "What homes still owe on projects", FULL_ONLY),
  // Vendors' people, proposals, contracts and the payments under them (docs/spec-vendor-history.md): some were never hired.
  direct("vendor_contacts", "People at vendors", FULL_ONLY),
  direct("vendor_records", "Vendor proposals, contracts and documents", FULL_ONLY, { omit: ["import_key"] }),
  direct("vendor_record_payments", "Payments under vendor contracts", FULL_ONLY),
  // Bank loans: the record, its terms over time, what happened and its papers.
  // The board's own; owners see only the card the app draws for them.
  direct("hoa_loans", "Bank loans", FULL_ONLY),
  direct("hoa_loan_terms", "Loan terms", FULL_ONLY),
  direct("hoa_loan_entries", "Loan draws, payments and lender statements", FULL_ONLY),
  direct("hoa_loan_files", "Loan documents", FULL_ONLY),
  // Switching onto HOA Connect (docs/spec-payments-onboarding.md §9): what was
  // imported, with the old values of anything changed, and the launch letter
  // kits. The board's own record of its setup.
  direct("setup_imports", "Home and owner imports", FULL_ONLY),
  direct("launch_kits", "Launch letter kits", FULL_ONLY),
  // Each fund's money in its own account (docs/spec-fund-routing.md §9): the
  // bank accounts on this community's own Stripe account (a successor manager
  // connects their own) and the daily plans of what was sent where.
  direct("payout_accounts", "Payout bank accounts", FULL_ONLY),
  direct("route_runs", "Daily payout plans", FULL_ONLY),
  // The names a unit or vendor goes by at the bank (§12 there): a successor
  // manager needs them to place the next payment.
  direct("payment_names", "Names on payments", BOTH),
  // Payment options (docs/spec-payment-options.md): where members send offline
  // payments, their "I've sent it" notices, and another system's imported figures.
  direct("pay_to_accounts", "Where members send payments", BOTH),
  direct("payment_notices", "Payments members said they sent", BOTH),
  direct("external_ledger", "Balances imported from another system", BOTH),
  // QuickBooks (docs/spec-quickbooks.md): the link, the customer matching and
  // the fund mapping go with the shareable copy (a successor manager needs the
  // matching). No token lives here: it is sealed on the connection row, full
  // only. The sync log is the board's own copy only.
  direct("quickbooks_links", "QuickBooks connections", BOTH),
  direct("quickbooks_customer_map", "QuickBooks customer matching", BOTH),
  direct("quickbooks_fund_map", "QuickBooks fund mapping", BOTH),
  direct("quickbooks_sync_runs", "QuickBooks sync log", FULL_ONLY),
  // Writing to QuickBooks (docs/spec-quickbooks-push.md §2): what was written,
  // what waits on a person and where things post.
  direct("quickbooks_outbox", "Written to QuickBooks", BOTH),
  direct("quickbooks_holds", "QuickBooks items to settle", BOTH),
  direct("quickbooks_account_map", "QuickBooks account mapping", BOTH),
  // Funds (docs/spec-funds.md). A successor manager needs the funds, where each
  // payment went and the transfers; allocations name households as the
  // transactions they split already do.
  direct("finance_funds", "Funds", BOTH),
  direct("payment_allocations", "Payment allocations", BOTH),
  // Phase 4 (docs/spec-payments-desk.md §7.2, §21): payouts to the bank, and
  // the opening balances a community started its books from.
  direct("stripe_payouts", "Payouts", BOTH),
  direct("books_openings", "Opening balances", BOTH),
  direct("opening_adjustments", "Opening balance adjustments", BOTH),
  // Statement sends (4.12): one row per household per send, the replay key of
  // a statement email. Which households were sent what is the board's record.
  direct("statement_sends", "Statement sends", FULL_ONLY),
  direct("fund_transfers", "Fund transfers", BOTH),
  // Money approvals (docs/spec-money-approvals.md). Whether spending was
  // approved is owners' to see, as the ledger's `expense_approved` is; who
  // voted which way is the board's, as `money_decision` is.
  direct("money_approvals", "Money approvals", BOTH),
  via("money_approval_decisions", "Money approval decisions", "money_approvals", "approval", FULL_ONLY),
  // A household's payment plan (docs/spec-payment-plans.md): the record of the
  // charges it closed and the installments billed instead, like the charges.
  direct("payment_plans", "Payment plans", BOTH),
  direct("payment_schedules", "Payment schedules", BOTH),
  // Full tier only, unlike the rest of the money family: this row carries a
  // live Stripe payment-method id on the org's connected account, not a
  // historical amount. Same reasoning as the redacted stripe_* fields on
  // hoa_organizations — a successor manager gets their own Stripe
  // integration, not this org's saved cards.
  direct("payment_methods", "Saved payment methods", FULL_ONLY),
  // What each owner agreed to when turning autopay on (Reg E 1005.13,
  // spec-payments-owner §4.7). It names the household's bank or card, so it
  // stays with the board's own copy, as the saved methods do.
  direct("autopay_authorizations", "Autopay authorizations", FULL_ONLY),
  // Pay links (docs/spec-pay-link.md §9): which household got a link, when
  // it was opened and paid. Hashes only, no secret, but it is the board's
  // record of its own collections, not something for an incoming manager.
  direct("pay_links", "Pay links", FULL_ONLY),

  // ── Communications ────────────────────────────────────────────────────────
  direct("hoa_emails", "Sent email", BOTH),
  via("hoa_email_recipients", "Email recipients", "hoa_emails", "email", BOTH),
  // Who was reminded of what, and when (Phase 5a) — the "Reminder sent" history
  // on a charge, a meeting, a violation. Both tiers, as the recipients are.
  direct("hoa_reminder_log", "Reminders sent", BOTH),
  via("hoa_emails_files", "Email attachments", "hoa_emails", "hoa_emails_id", BOTH),
  direct("hoa_email_templates", "Email templates", BOTH),
  via(
    "hoa_template_blocks",
    "Template blocks",
    "hoa_email_templates",
    "template_id",
    BOTH
  ),
  direct("hoa_email_partials", "Email partials", BOTH),
  direct("hoa_newsletter_blocks", "Newsletter blocks", BOTH),
  direct("hoa_mailing_lists", "Mailing lists", BOTH),
  via(
    "hoa_mailing_list_members",
    "Mailing list membership",
    "hoa_mailing_lists",
    "mailing_list",
    BOTH
  ),

  // ── Branding / public site ────────────────────────────────────────────────
  direct("block_settings", "Site and email branding", BOTH),

  // ── Full tier only — deliberation, telemetry, platform billing ────────────
  direct("hoa_channels", "Channels", FULL_ONLY),
  via("hoa_channel_members", "Channel membership", "hoa_channels", "channel", FULL_ONLY),
  via("hoa_channel_messages", "Channel messages", "hoa_channels", "channel", FULL_ONLY),
  via("hoa_channel_mentions", "Channel mentions", "hoa_channels", "channel", FULL_ONLY),
  direct("hoa_channel_moderation_log", "Channel moderation log", FULL_ONLY),
  direct("hoa_comments", "Comments", FULL_ONLY),
  direct("hoa_reactions", "Reactions", FULL_ONLY),
  direct("hoa_comment_reports", "Comment reports", FULL_ONLY),
  // Whose posting was paused, by whom, and the board's own note
  // (docs/spec-member-restrictions.md): one member's discipline, like the
  // moderation logs. The ledger carries the board-visible record.
  direct("hoa_member_restrictions", "Paused posting", FULL_ONLY),
  direct("hoa_activity", "Portal activity", FULL_ONLY),
  // In BOTH tiers, and this is the entry the row filter was built for.
  //
  // The community's own record of itself is record, not deliberation, so a
  // handover has a fair claim on it — an archive that omitted it would hand a
  // successor the operational data and none of the history that explains it.
  // The blocker used to be that entries carry a `visibility` of owners OR board
  // while the exporter could only redact FIELDS. `shareableRows` is the missing
  // half, and the tiers it keeps are not written out here: they come from the
  // ledger's own policy module, so a change to who may see an entry reaches the
  // export in the same commit rather than in a later one that someone forgets.
  direct("org_audit_log", "Community ledger", BOTH, {
    shareableRows: {
      field: "visibility",
      keep: visibleTiersFor(SHAREABLE_ARCHIVE_VIEWER),
      note: "Owner-visible entries only. Board-tier entries — personnel, and anything naming one household's standing — stay in the community's own full export.",
    },
  }),
  direct("hoa_email_activity", "Email delivery tracking", FULL_ONLY),
  direct("coupon_usage", "Discounts applied", FULL_ONLY),
  direct("ai_wallets", "AI credit wallet", FULL_ONLY),
  direct("ai_transactions", "AI credit ledger", FULL_ONLY),
  direct("ai_conversations", "AI conversations", FULL_ONLY),
  direct("ai_messages", "AI messages", FULL_ONLY),
  direct("ai_actions", "AI action queue", FULL_ONLY),
  direct("ai_context_snapshots", "AI context snapshots", FULL_ONLY),
  direct("ai_doc_chunks", "AI document index", FULL_ONLY),
  // The community ledger re-indexed for retrieval. Derived from org_audit_log
  // and re-derivable from it, but it carries each entry's summary verbatim and
  // is org-scoped, so it follows the rest of the ai_* family into `full` rather
  // than being excluded as platform machinery.
  direct("ai_ledger_chunks", "AI ledger index", FULL_ONLY),
  // Which proactive notices this community has already been told about, and
  // when. Org-scoped and human-readable (it keeps the notice's title, entity
  // and priority beside the hash), so it belongs in the community's own full
  // export with the rest of the ai_* family. It is not shareable: a row like
  // "member-balance, urgent" names one household's standing to anyone holding
  // the archive.
  direct("ai_notice_history", "AI notice history", FULL_ONLY),
  // What the assistant remembers. A board memory is the community's own data
  // (docs/plan-ai-companion.md §3.2.10), so it travels in the full export; a
  // person's private ones are the same collection and travel with it. Never
  // shareable: it holds the board's standing instructions and decisions.
  direct("ai_memories", "AI memories", FULL_ONLY),
  // Per person and community: the memory switch and the lessons computed from
  // their skips and edits. Org-scoped, so it follows the ai_* family into full.
  direct("ai_person_profiles", "AI person profiles", FULL_ONLY),
  // The Board Room. A briefing is the assistant's advice to THIS board about
  // this community's own affairs, and minutes are the record of what the board
  // then decided — both squarely the community's property, and both naming
  // individual households' arrears and complaints in plain text. So: in the
  // community's full export, out of anything shareable.
  direct("hoa_director_briefings", "Board Room briefings", FULL_ONLY),
  direct("hoa_director_sessions", "Board Room sessions", FULL_ONLY),
  direct("hoa_director_minutes", "Board Room minutes", FULL_ONLY),
];

const BY_COLLECTION: ReadonlyMap<string, ExportEntry> = new Map(
  EXPORT_MAP.map((e) => [e.collection, e])
);

export function entryFor(collection: string): ExportEntry | undefined {
  return BY_COLLECTION.get(collection);
}

/** Entries included in a tier, in map order. */
export function entriesForTier(tier: ExportTier): readonly ExportEntry[] {
  return EXPORT_MAP.filter((e) => e.tiers.includes(tier));
}

/**
 * Order entries so a `via` parent always precedes its children — the worker
 * needs the parent's ids to filter by.
 *
 * Throws on an unresolvable graph (a cycle, or a child whose parent is not in
 * this set) rather than emitting a partial order, because a partial order here
 * means an archive that is quietly missing rows.
 */
export function orderEntries(entries: readonly ExportEntry[]): readonly ExportEntry[] {
  const pending = new Map(entries.map((e) => [e.collection, e]));
  const ordered: ExportEntry[] = [];
  const done = new Set<string>();

  let progressed = true;
  while (pending.size > 0 && progressed) {
    progressed = false;
    for (const [name, entry] of [...pending]) {
      const parent = entry.scope.kind === "via" ? entry.scope.parent : null;
      if (parent && !done.has(parent)) continue;
      ordered.push(entry);
      done.add(name);
      pending.delete(name);
      progressed = true;
    }
  }

  if (pending.size > 0) {
    throw new Error(
      `Unresolvable export order: ${[...pending.keys()].sort().join(", ")}`
    );
  }
  return ordered;
}

/** Entries included in a tier, parents before children. */
export function exportOrder(tier: ExportTier): readonly ExportEntry[] {
  return orderEntries(entriesForTier(tier));
}

/** The row filter that applies to this entry in this tier, or null. */
export function rowFilterFor(entry: ExportEntry, tier: ExportTier): RowFilter | null {
  if (tier !== "shareable") return null;
  return entry.shareableRows ?? null;
}

/**
 * Does this row travel in this tier?
 *
 * The worker narrows its query with the same filter, so in a correct run this
 * agrees with the query and changes nothing. It is applied anyway, on the way
 * out: a filter that silently stopped matching — a renamed column, a tier
 * spelled differently by a newer writer — would put board-only rows in an
 * archive a community hands to a stranger, and that is not a failure anyone
 * would notice from the outside. A row missing the field entirely is DROPPED,
 * because an unlabelled row is exactly the one whose visibility is unknown.
 */
export function keepsRow(
  entry: ExportEntry,
  tier: ExportTier,
  row: Record<string, unknown>
): boolean {
  const filter = rowFilterFor(entry, tier);
  if (!filter) return true;
  const value = row[filter.field];
  if (value == null) return false;
  return filter.keep.includes(String(value));
}

/**
 * Collection names that are neither mapped nor explicitly excluded. Asserted
 * empty in the test suite — see the header. `directus_*` is filtered out here
 * so callers can pass the schema's collection list unmodified.
 */
export function unmappedCollections(allCollections: readonly string[]): string[] {
  return allCollections
    .filter((name) => !name.startsWith("directus_"))
    .filter((name) => !BY_COLLECTION.has(name) && !(name in PLATFORM_COLLECTIONS))
    .sort();
}
