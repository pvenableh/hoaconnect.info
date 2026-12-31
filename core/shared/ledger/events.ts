/**
 * The event catalogue — every kind of thing the Community Ledger records, as
 * data rather than as `switch` statements scattered across the writers.
 *
 * A descriptor answers three questions a writer and a reader both need:
 *
 *   1. **What is this called in English?** (`label`, `icon`, `category`) — so a
 *      board reading the feed sees "Manager permissions changed" and not
 *      `manager_grants_changed`.
 *   2. **Who may see it?** (`defaultVisibility`) — decided ONCE, here, instead
 *      of by whoever happens to be writing the entry. Phase 4 let its writer
 *      pass a string; that does not survive a second writer, let alone a sixth.
 *   3. **Is it record at all?** — if a thing you want to log has no entry here,
 *      the first question is whether it belongs in the ledger at all. See the
 *      header of `./entry` for where that line sits.
 *
 * `event_type` is a plain string column, NOT a database enum, so adding a key
 * here is the whole of adding an event type — no migration, and an older client
 * meeting a newer row renders it generically via `descriptorFor`'s fallback
 * rather than failing.
 *
 * Entries appear in this catalogue before their writer exists. That is
 * deliberate: the catalogue is the plan for Phase 5's remaining writers, and a
 * reader that already knows how to label an event type can render rows written
 * by a deploy that is ahead of it.
 *
 * Pure: no Directus, no H3, no clock.
 */

import type { LedgerVisibility } from "./entry";

/**
 * The lens a reader filters by. Coarser than the event types on purpose — a
 * board member scanning a year of history thinks in "money" and "who had
 * access", not in eleven event names.
 */
export type LedgerCategory =
  | "management"
  | "access"
  | "money"
  | "records"
  | "governance"
  | "ai";

export interface LedgerCategoryDescriptor {
  readonly key: LedgerCategory;
  readonly label: string;
  readonly icon: string;
}

/** Ordered as they should appear as filters: the account first, the day-to-day after. */
export const LEDGER_CATEGORIES: readonly LedgerCategoryDescriptor[] = [
  { key: "management", label: "Management", icon: "building-2" },
  { key: "access", label: "Access", icon: "key-round" },
  { key: "money", label: "Money", icon: "banknote" },
  { key: "records", label: "Records", icon: "file-text" },
  { key: "governance", label: "Decisions", icon: "gavel" },
  { key: "ai", label: "AI", icon: "sparkles" },
];

export interface LedgerEventDescriptor {
  readonly key: string;
  /** Sentence-case, for a chip and a row heading. */
  readonly label: string;
  /** lucide icon name, no `i-lucide-` prefix. */
  readonly icon: string;
  readonly category: LedgerCategory;
  /**
   * Who may see entries of this type unless the writer has a specific reason to
   * narrow it. Writers should take this rather than hardcode a string.
   */
  readonly defaultVisibility: LedgerVisibility;
  /** Why this type exists, for the next person deciding whether theirs belongs. */
  readonly note: string;
}

const CATALOGUE = [
  {
    key: "management_transition",
    label: "Management transition",
    icon: "arrow-left-right",
    category: "management",
    defaultVisibility: "owners",
    note: "A community changed who runs it. The single event an association is most likely to need to prove years later.",
  },
  {
    key: "manager_onboarded",
    label: "Manager added",
    icon: "user-plus",
    category: "access",
    defaultVisibility: "owners",
    note: "A property manager was given a seat and a set of grants.",
  },
  {
    key: "admin_promoted",
    label: "Administrator promoted",
    icon: "shield-check",
    category: "access",
    defaultVisibility: "owners",
    note: "Someone gained the administrator role for the community.",
  },
  {
    key: "manager_grants_changed",
    label: "Manager permissions changed",
    icon: "key-round",
    category: "access",
    defaultVisibility: "owners",
    // Owner-visible because VISION names grant changes explicitly: who is
    // allowed to act for a community, on whose authority, is the community's
    // business. The entry records which permissions moved, never why.
    note: "A property manager's permissions were widened or narrowed.",
  },
  {
    key: "helper_grant_changed",
    label: "Helper access changed",
    icon: "hand-helping",
    category: "access",
    // Owner-visible for the reason manager grants are: who may act for the
    // community, and on whose authority, is the community's business. A helper
    // or a committee is a person or group of neighbours acting for it.
    defaultVisibility: "owners",
    note: "An admin gave a member or a committee an area to work on, or ended one (docs/spec-delegation.md).",
  },
  {
    key: "committee_member_changed",
    label: "Committee membership changed",
    icon: "users",
    category: "access",
    // Joining a committee grants its areas, so a membership change is an
    // access change and is recorded beside the grant itself.
    defaultVisibility: "owners",
    note: "Someone joined or left a committee, or became or stopped being its lead.",
  },
  {
    key: "member_email_status_cleared",
    label: "Email delivery restored",
    icon: "mail-check",
    category: "access",
    // Board-only: it names one member's standing (their address bounced, or they
    // left community mail). It is record rather than activity because clearing
    // an opt-out is a consent decision taken for someone else — the one email
    // action a board may later have to show was asked for.
    defaultVisibility: "board",
    note: "An admin cleared a member's bounced address or community-mail opt-out, so mail resumes.",
  },
  {
    key: "member_restricted",
    label: "Posting paused",
    icon: "message-square-off",
    category: "access",
    // Board-only, for the reason member_email_status_cleared is: it names one
    // member's discipline. Record, because a board may have to show when and
    // why a neighbour was paused. The board's internal note never enters it.
    defaultVisibility: "board",
    note: "An admin paused a member's posting in the community (docs/spec-member-restrictions.md).",
  },
  {
    key: "member_restriction_lifted",
    label: "Posting resumed",
    icon: "message-square",
    category: "access",
    defaultVisibility: "board",
    note: "An admin lifted a member's posting pause before its end date.",
  },
  {
    key: "payment_recorded",
    label: "Payment recorded",
    icon: "receipt",
    category: "money",
    // Board-only, and this is the one default that must not be relaxed
    // casually: a single payment names one household. VISION's first listed
    // risk is a delinquency-shaming incident. Aggregate money is owner-visible
    // through the reporting ledger; individual payments are not.
    defaultVisibility: "board",
    note: "A payment was posted against one member's account. Names a household — board-only.",
  },
  {
    key: "payment_refunded",
    label: "Payment refunded",
    icon: "undo-2",
    category: "money",
    // Board-only for the same reason as `payment_recorded`: it names one
    // household. Its own type, not an edit of the original row — corrections
    // are new entries, and a ledger that showed a payment but never its refund
    // would overstate what the community actually holds.
    defaultVisibility: "board",
    note: "Money from a recorded payment went back to the payer (in full or in part). Names a household — board-only.",
  },
  {
    key: "deposit_closed",
    label: "Deposit closed",
    icon: "landmark",
    category: "money",
    // Board-only: the community's own banking. It never names a household; the
    // summary carries the count, the total and any difference from the bank's.
    defaultVisibility: "board",
    note: "A bank deposit of offline payments was closed (docs/spec-receivables.md). Never names a household.",
  },
  {
    key: "bank_connected",
    label: "Bank connected",
    icon: "landmark",
    category: "money",
    // Board-only: the community's own banking.
    defaultVisibility: "board",
    note: "A bank was connected for the bank feed (docs/spec-bank-accounts.md). Names the accounts by name and last four digits.",
  },
  {
    key: "bank_disconnected",
    label: "Bank disconnected",
    icon: "unplug",
    category: "money",
    defaultVisibility: "board",
    note: "A bank was disconnected. Its history stays.",
  },
  {
    key: "bank_account_mapped",
    label: "Bank account mapped to a fund",
    icon: "link",
    category: "money",
    defaultVisibility: "board",
    note: "A bank account was set to hold a fund.",
  },
  {
    key: "deposit_matched",
    label: "Deposit found at the bank",
    icon: "badge-check",
    category: "money",
    // Board-only and never names a household, like `deposit_closed`.
    defaultVisibility: "board",
    note: "A closed deposit was matched to a bank feed row. Never names a household.",
  },
  {
    key: "payout_matched",
    label: "Payout found at the bank",
    icon: "badge-check",
    category: "money",
    // Board-only and never names a household, like `deposit_matched`.
    defaultVisibility: "board",
    note: "A Stripe payout was matched to a bank feed row. Never names a household.",
  },
  {
    key: "quickbooks_connected",
    label: "QuickBooks connected",
    icon: "plug-zap",
    category: "money",
    defaultVisibility: "board",
    note: "QuickBooks was connected and now leads invoices and payments (docs/spec-quickbooks.md).",
  },
  {
    key: "quickbooks_backfill_done",
    label: "QuickBooks copy finished",
    icon: "download",
    category: "money",
    defaultVisibility: "board",
    note: "The first copy of invoices and payments from QuickBooks finished. Counts only; never names a household.",
  },
  {
    key: "quickbooks_disconnected",
    label: "QuickBooks disconnected",
    icon: "unplug",
    category: "money",
    defaultVisibility: "board",
    note: "QuickBooks was disconnected. The copied rows are kept, read-only.",
  },
  {
    key: "quickbooks_company_changed",
    label: "QuickBooks company changed",
    icon: "repeat",
    category: "money",
    defaultVisibility: "board",
    note: "A different QuickBooks company was connected; nothing dated before the cutover is imported from it.",
  },
  {
    key: "quickbooks_writing_started",
    label: "QuickBooks writing started",
    icon: "upload",
    category: "money",
    defaultVisibility: "board",
    note: "HOA Connect began writing its bills and payments to QuickBooks (docs/spec-quickbooks-push.md).",
  },
  {
    key: "quickbooks_owner_changed",
    label: "QuickBooks ownership changed",
    icon: "arrow-left-right",
    category: "money",
    defaultVisibility: "board",
    note: "Who sends bills, or who records offline payments, changed.",
  },
  {
    key: "quickbooks_hold_settled",
    label: "QuickBooks item settled",
    icon: "check-check",
    category: "money",
    defaultVisibility: "board",
    note: "A person settled something QuickBooks and HOA Connect disagreed on. Never names a household.",
  },
  {
    key: "expense_recorded",
    label: "Expense recorded",
    icon: "banknote",
    category: "money",
    defaultVisibility: "owners",
    note: "Community money went out. Where the dues went is exactly what owners are entitled to see.",
  },
  {
    key: "expense_retagged",
    label: "Expense re-tagged",
    icon: "tag",
    category: "money",
    // Board-only: the amount and the fact it was paid did not change, only its labels.
    defaultVisibility: "board",
    note: "The category or vendor of a paid expense was changed. The amount, fund and dates stay as they were.",
  },
  {
    key: "vendors_merged",
    label: "Vendors merged",
    icon: "merge",
    category: "records",
    defaultVisibility: "board",
    note: "Two vendors in the directory became one: the other's expenses, bank rows and names moved to the vendor kept, and it was archived.",
  },
  {
    key: "money_decision",
    label: "Money decision",
    icon: "vote",
    category: "money",
    // Board-only: who voted which way is the board's business. Owners see the
    // outcome (`expense_approved`, `expense_voided`).
    defaultVisibility: "board",
    note: "A board member approved or rejected spending, a void or a waiver (docs/spec-money-approvals.md).",
  },
  {
    key: "expense_approved",
    label: "Expense approved",
    icon: "badge-check",
    category: "money",
    defaultVisibility: "owners",
    note: "Spending met its approval: two of the operating committee, or a board majority. Owners see who approved what.",
  },
  {
    key: "expense_voided",
    label: "Expense voided",
    icon: "ban",
    category: "money",
    // The writer widens this to owners when the expense had been approved or
    // paid, because owners saw that much (buildExpenseVoidedEntry).
    defaultVisibility: "board",
    note: "An expense was cancelled. It stays on record; nothing past draft is deleted.",
  },
  {
    key: "payment_plan_approved",
    label: "Payment plan approved",
    icon: "calendar-check",
    category: "money",
    // Board-only: it names one household and what it owes.
    defaultVisibility: "board",
    note: "The board approved an owner's payment plan: the overdue charges are billed again as installments (docs/spec-payment-plans.md §3.5).",
  },
  {
    key: "charge_waived",
    label: "Charge waived",
    icon: "hand-coins",
    category: "money",
    // Board-only for the same reason as `payment_recorded`: it names one
    // household, and whose charges were waived is as private as who paid.
    defaultVisibility: "board",
    note: "An owner charge was waived (cancelled) after the board approved it, as spending is approved (docs/spec-money-approvals.md).",
  },
  {
    key: "charge_corrected",
    label: "Charge corrected",
    icon: "pencil",
    category: "money",
    // Board-only: it names one household, like `payment_recorded`.
    defaultVisibility: "board",
    note: "An admin raised a charge, moved its due date before it was due, or edited its words (docs/spec-charge-corrections.md). Lowering one is a waiver.",
  },
  {
    key: "charge_withdrawn",
    label: "Charge withdrawn",
    icon: "undo-2",
    category: "money",
    // Board-only: it names one household. No approval took it back, so the
    // Ledger is the check on the 24-hour window.
    defaultVisibility: "board",
    note: "An admin withdrew a charge entered in error, within 24 hours and before anything was paid or reminded (docs/spec-charge-corrections.md).",
  },
  {
    key: "charge_moved",
    label: "Charge moved",
    icon: "arrow-right-left",
    category: "money",
    // Board-only: it names two households.
    defaultVisibility: "board",
    note: "A charge entered against the wrong household was moved to the right one after the board approved it (docs/spec-charge-corrections.md).",
  },
  {
    key: "billing_run",
    label: "Billing run",
    icon: "calendar-clock",
    category: "money",
    // Board-only: the payload counts charges, late fees and autopay attempts,
    // and a small community's counts are a household's identity. The charges
    // themselves reach each owner through their own ledger page.
    defaultVisibility: "board",
    note: "The billing worker generated dues, applied late fees, ran autopay and sent reminders.",
  },
  {
    key: "governing_law_changed",
    label: "Law followed changed",
    icon: "scale",
    category: "governance",
    // Board-only, as other community settings.
    defaultVisibility: "board",
    note: "An admin changed which state law the community says it follows (docs/spec-fund-routing.md §3).",
  },
  {
    key: "collection_rules_changed",
    label: "Collection rules changed",
    icon: "alarm-clock",
    category: "money",
    // Owners are billed by these, so the change is part of their record.
    defaultVisibility: "owners",
    note: "The late fee, interest, grace period or apply order the community charges by was changed.",
  },
  {
    key: "payout_accounts_changed",
    label: "Where fund money goes changed",
    icon: "landmark",
    category: "money",
    // Board-only: it names the community's bank accounts (last 4 digits).
    defaultVisibility: "board",
    note: "A bank account was added or removed for payouts, made the default, or a fund was pointed at a different account (docs/spec-fund-routing.md §5).",
  },
  {
    key: "payment_setup_changed",
    label: "Payment setup changed",
    icon: "route",
    category: "money",
    // Board-only, as other community settings. Names no household.
    defaultVisibility: "board",
    note: "The community's payment setup was chosen or changed (docs/spec-payment-options.md §6.5).",
  },
  {
    key: "payment_methods_changed",
    label: "Ways to pay changed",
    icon: "hand-coins",
    category: "money",
    defaultVisibility: "board",
    note: "A way to pay was switched on or off.",
  },
  {
    key: "pay_to_changed",
    label: "Where members send money changed",
    icon: "mail",
    category: "money",
    defaultVisibility: "board",
    note: "A Zelle address, payee, address or account reference was added or changed. Names the fields, never the values.",
  },
  {
    key: "pay_links_revoked",
    label: "Pay links turned off",
    icon: "link-2-off",
    category: "money",
    // Board-only: a one-household revocation names that household.
    defaultVisibility: "board",
    note: "Staff turned off one home's pay links, or every link in the community. Letters and emails already sent stop working (docs/spec-pay-link.md §2.5).",
  },
  {
    key: "pay_links_switched",
    label: "Paying from a link switched",
    icon: "link",
    category: "money",
    // Owners pay from these links, so whether the community takes them is theirs to see.
    defaultVisibility: "owners",
    note: "An admin turned paying from a link on or off for the community.",
  },
  {
    key: "pay_link_copied",
    label: "Pay link copied",
    icon: "clipboard-copy",
    category: "money",
    // Board-only: it names the household whose link was handed out.
    defaultVisibility: "board",
    note: "Staff copied one home's pay link to send it themselves.",
  },
  {
    key: "fee_skipped",
    label: "Fee or interest skipped",
    icon: "alarm-clock-off",
    category: "money",
    // Board-only: it names one household's late money.
    defaultVisibility: "board",
    note: "A late fee or a month's interest the billing worker would have posted was skipped from the collections desk.",
  },
  {
    key: "books_opened",
    label: "Books opened",
    icon: "book-open",
    category: "money",
    // Board-only: it names the bank accounts and the association's cash.
    defaultVisibility: "board",
    note: "The community started its books in HOA Connect on a start date, with opening cash from the bank statements and any amount not yet placed in a fund under review (docs/spec-payments-desk.md §21).",
  },
  {
    key: "opening_adjusted",
    label: "Opening adjusted",
    icon: "book-open-check",
    category: "money",
    // Board-only: an old owner balance names a household.
    defaultVisibility: "board",
    note: "An approved opening adjustment moved money from the opening under review into a fund, corrected a bank statement figure, or brought an old owner balance forward, dated the start date.",
  },
  {
    key: "past_year_closed",
    label: "Past year closed",
    icon: "lock",
    category: "money",
    // Board-only: the worksheet is the board's until a year is shared with owners.
    defaultVisibility: "board",
    note: "A year rebuilt from old bank statements in Past Years was closed: every statement adds up and every row is labelled; it is read only (docs/spec-past-books.md §9).",
  },
  {
    key: "past_year_reopened",
    label: "Past year reopened",
    icon: "book-open",
    category: "money",
    defaultVisibility: "board",
    note: "An admin reopened a closed year in Past Years, with the reason. Adjustments already posted from it stay as they are.",
  },
  {
    key: "past_row_labelled_after_sharing",
    label: "Row labelled after sharing",
    icon: "tag",
    category: "money",
    // Board-only: it names a home and an amount.
    defaultVisibility: "board",
    note: "A bank row in a month already shared with owners was labelled for the first time: who, when, the row's date and amount, and what it became (docs/plan-past-years-shared-unlabelled.md).",
  },
  {
    key: "past_year_shared",
    label: "Past year shared with owners",
    icon: "users",
    category: "money",
    // The line is the board's; owners see their own home's history on My account, not this.
    defaultVisibility: "board",
    note: "The board shared a past year with owners: each owner sees their own home's months, only for the time they owned it, as reference beside their account (docs/spec-past-books.md §10).",
  },
  {
    key: "past_year_unshared",
    label: "Past year taken back from owners",
    icon: "eye-off",
    category: "money",
    defaultVisibility: "board",
    note: "The board took a shared past year back: owners no longer see it on My account.",
  },
  {
    key: "past_helper_granted",
    label: "Past books helper given access",
    icon: "user-plus",
    category: "access",
    // Board-only: it names a member and what they may read.
    defaultVisibility: "board",
    note: "An admin, the President, the Treasurer or the Secretary gave an active member time-limited access to Past Years: to read and note, or also to suggest labels (docs/spec-past-books.md PB.11).",
  },
  {
    key: "past_helper_renewed",
    label: "Past books helper renewed",
    icon: "calendar-plus",
    category: "access",
    defaultVisibility: "board",
    note: "A past books helper's access was extended to a new end date.",
  },
  {
    key: "past_helper_revoked",
    label: "Past books helper access taken back",
    icon: "user-minus",
    category: "access",
    defaultVisibility: "board",
    note: "A past books helper's access to Past Years was taken back; it ends at once.",
  },
  {
    key: "past_helper_noted",
    label: "Past books helper left a note",
    icon: "sticky-note",
    category: "money",
    defaultVisibility: "board",
    note: "A past books helper left a note on a bank row in Past Years. Notes change no figure.",
  },
  {
    key: "past_helper_answered",
    label: "Past books helper answered a question",
    icon: "message-circle",
    category: "money",
    defaultVisibility: "board",
    note: "A past books helper answered a question about past finances, or changed their answer. Answers change no figure (docs/plan-finance-open-questions.md).",
  },
  {
    key: "past_helper_suggested",
    label: "Past books helper suggested labels",
    icon: "lightbulb",
    category: "money",
    defaultVisibility: "board",
    note: "A past books helper suggested labels for past bank rows. A suggestion counts nowhere until the Treasurer, the Secretary or the board confirms it.",
  },
  {
    key: "owner_start_set",
    label: "Ownership start date set",
    icon: "calendar",
    category: "access",
    // Board-only: it names one owner and the day they took over a home.
    defaultVisibility: "board",
    note: "An admin or the Treasurer set the day an owner took over a home, or confirmed they owned it before the oldest past year. It decides which years that owner sees in Earlier history.",
  },
  {
    key: "homes_imported",
    label: "Homes and owners imported",
    icon: "upload",
    category: "access",
    // Board-only: it names a file of owners' records.
    defaultVisibility: "board",
    note: "An admin imported homes and owners from a file. Nobody was invited or emailed.",
  },
  {
    key: "homes_import_undone",
    label: "Import of homes and owners undone",
    icon: "undo-2",
    category: "access",
    defaultVisibility: "board",
    note: "An admin undid an import of homes and owners before anything used what it made.",
  },
  {
    key: "launch_step_marked",
    label: "Payments launch step marked",
    icon: "check",
    category: "money",
    defaultVisibility: "board",
    note: "An admin or the Treasurer marked a step of going live with payments as done: Letter sent, Owners invited or No Old Balances. Marking sends and invites nothing.",
  },
  {
    key: "launch_step_unmarked",
    label: "Payments launch mark undone",
    icon: "undo-2",
    category: "money",
    defaultVisibility: "board",
    note: "A mark on a step of going live with payments was taken back.",
  },
  {
    key: "fund_opened",
    label: "Fund opened",
    icon: "piggy-bank",
    category: "money",
    // Board-only by default; the writer widens it to owners when the fund is
    // owner_visible (docs/spec-funds.md §2).
    defaultVisibility: "board",
    note: "The board opened a fund, such as a reserve or a special-assessment fund.",
  },
  {
    key: "fund_closed",
    label: "Fund closed",
    icon: "piggy-bank",
    category: "money",
    // Same widening as `fund_opened`.
    defaultVisibility: "board",
    note: "A fund was closed. It stays on record; nothing is deleted.",
  },
  {
    key: "fund_transfer_done",
    label: "Funds transferred",
    icon: "arrow-right-left",
    category: "money",
    // Board-only by default; the writer widens it to owners when both funds are
    // owner_visible (docs/spec-funds.md Q1).
    defaultVisibility: "board",
    note: "Money moved from one fund to another after the board approved it.",
  },
  {
    key: "budget_changed",
    label: "Budget changed",
    icon: "calculator",
    category: "money",
    // Board-only by default; the writer widens it to owners when they may read
    // the budget itself (an owner-visible fund, Finances shown to owners).
    defaultVisibility: "board",
    note: "An adopted budget was changed, with the reason and the figures it had before.",
  },
  {
    key: "month_totals_published",
    label: "Monthly totals published",
    icon: "calendar-plus",
    category: "money",
    // The board's only, always: owners read the figures on Finances (docs/spec-finance-dashboard.md §6.5).
    defaultVisibility: "board",
    note: "The board typed a month's money in and out and filed its bank statement.",
  },
  {
    key: "month_totals_changed",
    label: "Monthly totals changed",
    icon: "calendar-cog",
    category: "money",
    // The board's only, always: owners read the figures on Finances (docs/spec-finance-dashboard.md §6.5).
    defaultVisibility: "board",
    note: "A typed month was changed, with the reason and the figures it had before.",
  },
  {
    key: "month_totals_removed",
    label: "Monthly totals removed",
    icon: "calendar-x",
    category: "money",
    // The board's only, always: owners read the figures on Finances (docs/spec-finance-dashboard.md §6.5).
    defaultVisibility: "board",
    note: "A typed month was removed, with the reason and its figures. Its bank statement was withdrawn.",
  },
  {
    key: "month_source_changed",
    label: "Finances source changed",
    icon: "arrow-right-left",
    category: "money",
    // The board's only, always: owners read the figures on Finances (docs/spec-finance-dashboard.md §6.5).
    defaultVisibility: "board",
    note: "A year on Finances was switched between typed months and recorded money, with the reason.",
  },
  {
    key: "month_statement_access_changed",
    label: "Statement access changed",
    icon: "file-lock",
    category: "money",
    // The board's only, always: owners read the figures on Finances (docs/spec-finance-dashboard.md §6.5).
    defaultVisibility: "board",
    note: "A month's bank statement was opened to every member, or closed to all but the board.",
  },
  {
    key: "special_assessment_published",
    label: "Special assessment published",
    icon: "landmark",
    category: "money",
    // Owners: the total, the per-unit share and the due date are the
    // community's, and the entry never names a household.
    defaultVisibility: "owners",
    note: "A special assessment was published with its purpose, total and due date. Never names a household.",
  },
  {
    key: "document_published",
    label: "Document published",
    icon: "file-text",
    category: "records",
    defaultVisibility: "owners",
    note: "A document became part of the community's library. Publishing is the outcome; drafts are not record.",
  },
  {
    key: "financial_report_published",
    label: "Financial report published",
    icon: "file-bar-chart",
    category: "records",
    // Owners when the report's audience is owners, else the board; the writer
    // picks (docs/spec-finance-levels.md §2). Never names a household.
    defaultVisibility: "board",
    note: "The board published a financial report: a budget, a statement, a reserve study or an audit.",
  },
  {
    key: "financial_report_withdrawn",
    label: "Financial report withdrawn",
    icon: "file-x",
    category: "records",
    // Visible as the published entry was.
    defaultVisibility: "board",
    note: "A published financial report was withdrawn, with the reason. It stays on record.",
  },
  {
    key: "finance_level_changed",
    label: "Finance level changed",
    icon: "layers",
    category: "money",
    defaultVisibility: "board",
    note: "The community moved between Records, Collect and Track. Funds left holding a balance are listed.",
  },
  {
    key: "meeting_minutes_published",
    label: "Minutes published",
    icon: "calendar-check",
    category: "records",
    defaultVisibility: "owners",
    note: "Minutes for a meeting were published. The minutes are the record; the meeting's discussion is not.",
  },
  {
    key: "poll_closed",
    label: "Vote decided",
    icon: "gavel",
    category: "governance",
    defaultVisibility: "owners",
    note: "A poll or vote reached its outcome. The outcome and the tally, never who voted which way.",
  },
  {
    key: "poll_reopened",
    label: "Vote reopened",
    icon: "rotate-ccw",
    category: "governance",
    // Owner-visible, and it has to be: it corrects an owner-visible row. The
    // same reasoning as `ai_action_undone` — a ledger that says a vote closed
    // with Yes ahead, and never mentions that the result was set aside and the
    // ballot opened again, is technically true and materially misleading.
    // Reopening is the one poll action that can quietly un-decide something the
    // community already decided, so it is the one that most needs a row.
    defaultVisibility: "owners",
    note: "A closed vote was opened again, setting aside a recorded outcome. Carries the result that was set aside.",
  },
  {
    key: "ballot_closed",
    label: "Ballot decided",
    icon: "gavel",
    category: "governance",
    // The community's record of a binding vote, as `poll_closed` is of a poll.
    // A closed ballot is never reopened, so no correction row follows it.
    defaultVisibility: "owners",
    note: "A ballot closed (by hand or at its deadline) and its outcome was decided by unit weight: units and weight per option, turnout, quorum and threshold. Counts only, never a unit's choice.",
  },
  {
    key: "ballot_extended",
    label: "Ballot deadline extended",
    icon: "calendar-clock",
    category: "governance",
    // Owner-visible, as the ballot's close is: the deadline is when the
    // binding vote ends, and it only ever moves later.
    defaultVisibility: "owners",
    note: "An open ballot's deadline moved later. The old and new deadline; never a count, since the ballot is still open.",
  },
  // Ideas (docs/spec-ideas.md, "The ledger"): the board's outcome on a
  // member's idea. Never the author, even on a named idea: the ledger is
  // permanent and owner-visible, and the author's standing in a decision the
  // board took is not the record. Submitted, under review and voting are the
  // idea's own history (hoa_idea_events), not the community's record.
  {
    key: "idea_approved",
    label: "Idea approved",
    icon: "lightbulb",
    category: "governance",
    defaultVisibility: "owners",
    note: "The board approved a member's idea. Title, category, note, linked decision and project, support count; never the author. On a reversal, carries the outcome it replaces.",
  },
  {
    key: "idea_declined",
    label: "Idea declined",
    icon: "lightbulb-off",
    category: "governance",
    defaultVisibility: "owners",
    note: "The board decided a member's idea is not going ahead, with its reason. Never the author. On a reversal, carries the outcome it replaces.",
  },
  {
    key: "idea_done",
    label: "Idea done",
    icon: "circle-check",
    category: "governance",
    defaultVisibility: "owners",
    note: "An approved idea was marked done. Never the author.",
  },
  {
    key: "idea_reconsidered",
    label: "Idea reconsidered",
    icon: "rotate-ccw",
    category: "governance",
    // Owner-visible, as `poll_reopened` is: it corrects an owner-visible
    // `idea_declined` row (Decided 9). A ledger that says an idea is not going
    // ahead, and never mentions that the board took it back under review, is
    // technically true and misleading.
    defaultVisibility: "owners",
    note: "A declined idea was taken back under review, setting aside the decision not to go ahead. Carries the declined outcome set aside. Never the author.",
  },
  {
    key: "board_approval_passed",
    label: "Board approved",
    icon: "circle-check",
    category: "governance",
    defaultVisibility: "owners",
    note: "The board approved a motion. The motion, how it was approved, the counts and the linked decision and meeting.",
  },
  {
    key: "board_approval_failed",
    label: "Board did not approve",
    icon: "circle-x",
    category: "governance",
    defaultVisibility: "owners",
    note: "The board did not approve a motion, with its reason.",
  },
  {
    key: "board_approval_tabled",
    label: "Board tabled a motion",
    icon: "pause",
    category: "governance",
    defaultVisibility: "owners",
    note: "The board put a motion aside to decide later, with its reason.",
  },
  {
    key: "ai_action_executed",
    label: "AI action carried out",
    icon: "sparkles",
    category: "ai",
    defaultVisibility: "owners",
    note: "An approved AI action ran. 'Auditable AI' is only a claim if the executions are visible.",
  },
  {
    key: "ai_action_undone",
    label: "AI action undone",
    icon: "undo-2",
    category: "ai",
    defaultVisibility: "owners",
    // Its own type rather than a second meaning for `ai_action_executed`.
    // Without it the ledger would say the assistant did a thing and stop there,
    // while a human had reversed it two minutes later — a record that is
    // technically true and materially misleading. Corrections are new entries.
    note: "An executed AI action was reversed. Visible wherever the execution was, or the record misleads.",
  },
] as const satisfies readonly LedgerEventDescriptor[];

export const LEDGER_EVENTS: readonly LedgerEventDescriptor[] = CATALOGUE;

/** The known event types. Writers should use this; readers must not require it. */
export type LedgerEventType = (typeof CATALOGUE)[number]["key"];

const BY_KEY: ReadonlyMap<string, LedgerEventDescriptor> = new Map(
  CATALOGUE.map((e) => [e.key as string, e as LedgerEventDescriptor])
);

/** snake_case → "Sentence case", for a type this build has never heard of. */
function humanize(key: string): string {
  const words = key.replace(/[_-]+/g, " ").trim();
  if (!words) return "Recorded";
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The descriptor for an event type, or a generic one for a type written by a
 * newer deploy. Never throws and never returns undefined: a row this client
 * cannot name is still a row in the community's history, and dropping it would
 * be the worst possible failure mode for an append-only record.
 *
 * The fallback is `board`-visible, which is the conservative direction: an
 * unknown event shown to fewer people is a smaller mistake than one shown to
 * more.
 */
export function descriptorFor(eventType: string | null | undefined): LedgerEventDescriptor {
  const key = (eventType ?? "").trim();
  const known = BY_KEY.get(key);
  if (known) return known;
  return {
    key: key || "unknown",
    label: humanize(key),
    icon: "circle-dot",
    category: "records",
    defaultVisibility: "board",
    note: "Recorded by a newer version of the app than this one.",
  };
}

/** The visibility a writer should use for an event type unless it has a reason not to. */
export function defaultVisibilityFor(eventType: string): LedgerVisibility {
  return descriptorFor(eventType).defaultVisibility;
}

export function categoryFor(eventType: string): LedgerCategory {
  return descriptorFor(eventType).category;
}

export function categoryDescriptor(key: LedgerCategory): LedgerCategoryDescriptor {
  return (
    LEDGER_CATEGORIES.find((c) => c.key === key) ?? {
      key,
      label: humanize(key),
      icon: "circle-dot",
    }
  );
}

/** Event types belonging to a category — how a category filter becomes a query. */
export function eventTypesInCategory(category: LedgerCategory): readonly string[] {
  return CATALOGUE.filter((e) => e.category === category).map((e) => e.key);
}
