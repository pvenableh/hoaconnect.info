# HOA Connect: the finance system as it stands in the code

Read-only code research, 2026-12-21, `main` at `4ef9c850`. Paths are relative to the repo root. "Verified" means read in a file; anything else is marked as a guess or as "per the doc". No code was changed.

## 1. Short answer

- **There is no double-entry general ledger.** No journal, no chart of accounts, no debit or credit rows, no trial balance, no balance sheet built by the app. A search of `core`, `app`, `server`, `shared` and `scripts` for journal entries, chart of accounts, trial balance, double entry and general ledger finds only QuickBooks write code (`core/shared/quickbooks/to-qbo.ts`), handover text (`core/shared/transition/plan.ts`) and one old script. "Balance sheet" appears only as a type of uploaded PDF report.
- **Funds are separate and have their own balances, by tagging.** Each money row carries a fund. A fund balance is `opening balance + money in − paid expenses ± done transfers`, summed from rows on read (`core/shared/funds/balances.ts`, header comment: "Fund tagging, not fund accounting"). There is no stored fund balance and no equity account.
- **The books are cash basis.** Income is counted when money arrives (`incomeEntriesFromAllocations`, `core/shared/reporting/ledger.ts`); expenses count when `paid` (`docs/spec-funds.md` Q6). Receivables exist as open charges, so the app knows what is owed, but it posts no accrual entries.
- **The stated design rule** (`docs/plan-funds-and-ar.md` §0, `docs/ROADMAP.md:140`): "QuickBooks is the general ledger for anyone who wants one"; "If a feature needs a debit and a credit to be correct, it is out of scope."
- **The product is already a hybrid.** A community chooses one of four setups (A to D, §3 below). In A the app's own cash books are the record. In B and C QuickBooks holds the general ledger and the app handles receivables. In D another system leads and the app only shows imported balances.

Things named "ledger" that are not an accounting ledger:
- `core/shared/ledger/*` is the **Community Ledger**, an append-only event log of things that happened (`org_audit_log`), described in `core/shared/ledger/entry.ts`.
- `core/shared/reporting/ledger.ts` is a pure reporting module that turns payments and expenses into in/out entries.
- `external_ledger` holds balances and payments imported from another system (setup D).

## 2. Data model for money

Types are in `core/types/directus.ts` (generated from the Directus instance). Schema is made by scripts in `scripts/` (`create-funds-collections.ts`, `create-quickbooks.ts`, `add-payment-options.ts`, `add-quickbooks-push.ts`, `create-bank-feed.ts`, `add-past-books.ts`, `add-finance-dashboard.ts` and others). There is no Directus schema snapshot file in the repo; `schemas/` holds only `auth.ts`.

### Charges, payments, allocation

| Collection | What it is | Key fields |
|---|---|---|
| `payment_requests` | A charge (the app's invoice line) | `request_type` (monthly_dues, assessment, late_fee, fine, interest, collection_cost, balance_forward, other), `amount`, `amount_paid`, `amount_remaining`, `due_date`, `status`, `member`, `unit`, `fund`, `source` (schedule, manual, late_fee, plan, quickbooks, bulk, violation, interest, opening), `qbo_realm`, `qbo_id`, `origin` (app or quickbooks) |
| `payment_schedules` | Recurring dues | `cadence`, `amount_source` (fixed, per_unit_rate, ownership_pct), `fund`, `fund_share_bps`, `split_method` |
| `payment_transactions` | A payment received | `method` (online, check, zelle, ach, cash, money_order, wire, other, credit_memo), `amount`, `net_amount`, `convenience_fee`, `absorbed_fee`, `platform_fee`, `stripe_fee`, `fee_refunded`, `payout`, `deposit`, `received_on`, `livemode`, `disputed`, `unidentified`, `qbo_id`, `origin` |
| `payment_allocations` | How one payment was split across charges and funds. Append-only; a correction is a new row | `transaction`, `payment_request`, `fund` (required), `member`, `kind` (payment, credit, credit_applied, refund), `amount`, `date`, `refund_ref`, `dedupe_key` |
| `payment_deposits` | A batch of offline payments taken to the bank | `status` (open, closed, void), `bank_total`, `bank_account` |
| `payment_plans` | Instalment plan for an owner | `installments`, `covered`, `approval` |
| `payment_methods`, `autopay_authorizations` | Saved methods and autopay | |
| `payment_notices` | A member's "I've sent it" for Zelle or check. Never a payment | `method`, `amount`, `sent_on`, `status`, `transaction` |
| `statement_sends` | Log of statements emailed | |

- Apply order is set per community: `hoa_organizations.allocation_order` (`due_date_then_type`, `due_date_only`, `fees_last`, `interest_first`). Logic: `core/shared/funds/allocate.ts`.
- Overpayment becomes a `credit` allocation; credit used later is `credit_applied`. There is no separate credits table (`docs/spec-funds.md` Q3).
- Owner and unit balances are computed, not stored: `core/shared/money/member-balance.ts`, `owner-balance.ts`, `unit-money.ts`, `summary.ts` (`openCharges`, `owedCents`).
- Late fees and interest: `core/shared/billing/engine.ts`, `interest.ts`, `collection-rules.ts`, `late-fee-*.ts`; run by `scripts/billing-worker.ts`.
- Charge corrections, waivers, credits, refunds and opening balances go through two-seat approvals: `money_approvals` (`kind`: spend, void, waive, move, transfer, credit, refund, opening, plan) and `money_approval_decisions`.

### Funds

| Collection | What it is | Key fields |
|---|---|---|
| `finance_funds` | A fund | `kind` (operating, reserve, special_assessment, other), `status`, `opening_balance`, `opening_balance_date`, `owner_visible`, `purpose`, `target_amount`, `project`, `payout_account`, `pay_to`, `accounting_class`, `sirs`, `shares_operating_account`, `assessment_notice`, `close_out` |
| `fund_transfers` | A move between funds, or between bank accounts | `from_fund`, `to_fund`, `amount`, `status` (proposed, approved, rejected, done, void), `approval`, `source` (manual, bank_pair), `from_account`, `to_account`, plus `vote`, `is_loan`, `repay_by`, `repays`, `origin`, `qbo_id` |

- `fund` is on charges, schedules, expenses, allocations, budgets and bank row lines. A null fund reads as Operating.
- Balances: `fundBalances`, `dueToFunds`, `unappliedCredit` in `core/shared/funds/balances.ts`. Fees the community absorbed on online payments are counted as Operating's money out, derived, never an expense row.
- "Money in the wrong account" and loans between funds: `core/shared/funds/between-funds.ts`, `kept-in.ts`, `sweep.ts`; routes under `core/server/api/org/funds/` (`between.get.ts`, `sweep/`, `transfers/`, `close-out.post.ts`, `rules.get.ts`).
- Florida guard rails (Chapter 718 and 720): `core/shared/funds/florida.ts`, `core/server/utils/fund-rules.ts`. Per `docs/plan-payment-options.md` §7 T4 to T8: a SIRS fund moves money only to another SIRS fund, a reserve transfer asks for the owners' vote, a 718 assessment fund cannot close without a close-out record.
- Special assessments: wizard and split (equal, per unit rate, ownership %) in `core/shared/funds/assessment.ts`, `app/components/Funds/AssessmentWizard.vue`, `core/server/api/org/funds/assessments/`.

### Money out

| Collection | What it is | Notes |
|---|---|---|
| `payment_expenses` | An expense record | `status` (draft, submitted, approved, rejected, paid, void), one of 12 fixed `category` values, `vendor`, `vendor_ref`, `fund`, `project`, `receipt`, `approval`, `paid_date`, `paid_reference`, `paid_at_bank` |
| `hoa_vendors` | Vendors | merge and tidy routes in `core/server/api/org/vendors/`; `contract_end` |

- Categories are a fixed list, not a chart of accounts: `core/shared/finance/categories.ts`.
- There are no vendor bills with due dates, no accounts payable aging, no bill pay and no 1099 handling (no `1099` anywhere in code). `docs/plan-payhoa-parity.md`: "not a bill-pay system… the board pays from its bank as it does today."

### Budget

- `budgets` (`fiscal_year`, `fund`, `state` draft or adopted, `adopted_on`, `document`) and `budget_lines` (`kind`, `category`, `amount`, optional twelve `months`).
- One amount per category per year. No line items, amendments or workflow (`docs/plan-finance-dashboard.md` §1). Logic: `core/shared/finance/budget.ts`; routes `core/server/api/org/money/budgets/`; page `app/pages/[slug]/admin/budget.vue`.
- `hoa_organizations.fiscal_year_start_month` sets the fiscal year.

### Bank

| Collection | What it is |
|---|---|
| `bank_accounts` | Connected or statement-only accounts: `fund`, `owner_visible`, `receives_payments`, `balance_current`, `status` |
| `bank_transactions` | Feed or uploaded rows: `match_kind` (none, deposit, transfer, expense, ignored, payout), links to `deposit`, `transfer`, `expense`, `payout`, `source` (plaid, upload), `payee_key` |
| `bank_row_lines` | A split of one bank row into lines with `kind`, `fund`, `category`, `unit`, `vendor` (used by the past-books worksheet and the bank learner) |
| `bank_statement_imports` | An uploaded statement: `format` (csv, ofx, pdf), opening and closing balance, `adds_up`, `gap` |
| `pay_to_accounts` | Where members send Zelle and checks, per bank account |
| `payout_accounts` | A Stripe external bank account that a fund's payouts go to |
| `stripe_payouts` | Each Stripe payout: `gross`, `fees`, `refunds`, `items`, `route_lines`, `bank_transaction`, `qbo_id` |
| `payment_names` | Remembered payer names for matching |

### Past years and opening balances

- `past_years`, `past_rates`, `past_reference_rows`, `past_row_notes`, `past_year_notes`, `past_helpers`: a worksheet for rebuilding earlier years from bank statements. It is kept out of the books; results enter only as board-approved opening adjustments (`core/shared/bank/into-books.ts`, books check rule 23).
- `opening_adjustments`, plus `hoa_organizations.books_start_date`: the opening position per fund and per home (`core/shared/money/opening.ts`, `opening-balances.ts`).
- `month_totals`: monthly income and expense totals typed by the board from a statement, with a closing balance (`core/shared/finance/month-totals.ts`).
- `past_years.state` has `working` and `closed`. This is the only "close" in the app, and it applies to the past-years worksheet, not to the live books.

### Other

- `hoa_financial_reports`: uploaded PDF reports. `report_type`: balance_sheet, income_statement, budget, budget_vs_actual, reserve_study, audit, tax_return, bank_statement, other. `source` (manager, bookkeeper, board, bank), `audience` (owners, board), `status`.
- `external_ledger`: imported balances and payments for setup D.
- QuickBooks collections: see §4.
- Organization fields: `payment_setup`, `payment_options`, `payment_setup_next`, `payment_setup_history`, `convenience_fee_payer` and its amounts, `governing_law` (fl_718, fl_719, fl_720, other), `quickbooks_leads`, `stripe_connect_account_id`, `payments_test_mode`, `modules.finance_level`.

## 3. Payment options: the four setups

Sources: `docs/plan-payment-options.md`, `docs/spec-payment-options.md`, `core/shared/payments/options.ts`, `ways.ts`, `change-setup.ts`, `communities.ts`; routes under `core/server/api/org/money/` (`setup`, `ways-to-pay`, `pay-to`, `notices`, `import`, `export`). Pages: `app/pages/[slug]/admin/ways-to-pay.vue`, `admin/settings/ways-to-pay.vue`, `manage/ways-to-pay.vue`. Schema applied 2026-12-21 (`bef8663e`); everything sits behind `PAYMENT_OPTIONS=1`, which is set in the local `.env`. The plan lists Vercel's copy of the flag as still open.

A wizard asks three questions (who keeps the books, who sends the bills, how members pay today) and picks a setup, stored in `hoa_organizations.payment_setup`:

| Setup | Stored value | Books | Who bills | Default ways to pay |
|---|---|---|---|---|
| A. HOA Connect only | `hoa_connect` | HOA Connect | HOA Connect | Zelle, check, online |
| B. QuickBooks with HOA Connect billing | `quickbooks_app_bills` | QuickBooks | HOA Connect makes each charge and writes it to QuickBooks as an invoice | Zelle, check, online |
| C. QuickBooks with bookkeeper billing | `quickbooks_bookkeeper_bills` | QuickBooks | The bookkeeper invoices in QuickBooks; the app copies them | Zelle, check, QuickBooks invoice link |
| D. Another system leads | `other_system` | Theirs | Theirs (management company, lockbox, QuickBooks Desktop) | Their portal link |

- Null reads as A and "not chosen yet".
- **Ways to pay** are switches: zelle, check, bill_pay, online, quickbooks_link, external. A method shows to members only when it is on and complete. One pure function (`core/shared/payments/ways.ts`) builds the "ways to pay" block for the bill page, reminder emails, launch letter and statements.
- **"Where another system bills"** (setup D, and charges in setup C): the app makes no charges, late fees, interest, reminders or autopay for that community (plan §7 W17, `scripts/billing-worker.ts`). Commit `f64a7d18` removed charge and record buttons there. Balances arrive by CSV import into `external_ledger` (`core/shared/payments/csv-import.ts`), and the money screens say the other system bills.
- **"Who bills"**: commit `e8721e15` makes the wizard ask this only when the answer changes the setup.
- **Who records offline payments** (`offline_recorder`: app or bookkeeper) is a separate choice for QuickBooks communities. Default is the app.
- **"Copying a setup"**: a manager of several communities can copy the choices (setup, methods on or off, fee payer, recorder) to another community. It never copies bank accounts, Zelle addresses or the QuickBooks link (plan §3.3a; commit `abb0294e` asks only for what is missing in the target).
- **Changing setup** is a wizard with a start date; nothing dated before it is rewritten; only the difference in each balance is written (`core/shared/payments/change-setup.ts`, W5).
- CSV out for QuickBooks: `GET /api/org/money/export/invoices.zip` (QuickBooks Online invoice import layout, 100 per file) and `payments.csv` (`core/shared/payments/csv-export.ts`).
- Four seeded test communities exist, `/payments-setup-a` to `-d` (`scripts`, `pnpm seed:payment-setups`).

## 4. QuickBooks

QuickBooks Online only. Desktop is CSV only (plan call 6).

### What is built

Two layers, both in code and tested against fixtures and a no-network sample company. **Neither has ever talked to Intuit**: `.env` has no `QUICKBOOKS_CLIENT_ID` or secret (only `QUICKBOOKS_PUSH`), and the plan records Q.0 (sandbox check) and Q.6 (live sandbox run) as "Not run: no Intuit keys".

**Layer 1, the mirror (read from QuickBooks).** Spec `docs/spec-quickbooks.md`, built December 2026.
- OAuth: `core/shared/quickbooks/oauth.ts`, `state.ts`; `core/server/quickbooks/oauth.ts` (code exchange, refresh, revoke); routes `core/server/api/org/quickbooks/connect.post.ts`, `core/server/api/quickbooks/callback.get.ts`, `disconnected.get.ts`. Scope `com.intuit.quickbooks.accounting`. Tokens are sealed in `hoa_connections`.
- Sync: `core/server/quickbooks/sync.ts` (1,484 lines): full backfill on connect, then change data capture, a reconcile pass past 29 days, a lease per company, rate limiter (`core/shared/quickbooks/rate-limit.ts`). Cron every 10 minutes in `vercel.json` (`/api/quickbooks/sync`); webhook `core/server/api/quickbooks/webhook.post.ts` marks a link dirty.
- Objects copied in: CompanyInfo, Class, Item, Customer, Invoice, CreditMemo, Payment (`core/shared/quickbooks/cursor.ts`). They are stored as the app's own charges, transactions and allocations (`core/shared/quickbooks/mirror.ts`), one charge per (invoice, fund).
- Mapping: customer to unit and member (`quickbooks_customer_map`, suggestion logic in `match.ts`, a person confirms); class or item to fund (`quickbooks_fund_map`).
- Collections: `quickbooks_links`, `quickbooks_customer_map`, `quickbooks_fund_map`, `quickbooks_sync_runs`.
- Not copied: expenses, bills, bank transactions, journal entries, chart of accounts balances, payroll, tax. The mirror covers receivables only.

**Layer 2, writing to QuickBooks.** Spec `docs/spec-quickbooks-push.md`, schema applied 2026-12-21 (`030b8a76`), behind `QUICKBOOKS_PUSH=1` (`quickbooksPushOn()` in `core/server/utils/quickbooks.ts`).
- Planning is pure: `core/shared/quickbooks/push.ts` (1,196 lines). Writing: `core/server/quickbooks/push.ts` (986 lines), a phase of the sync pass. Bodies: `core/shared/quickbooks/to-qbo.ts`.
- Written as: Customer, Invoice (with update and void), Payment, CreditMemo, JournalEntry, Transfer.

| The app's row | Written to QuickBooks as |
|---|---|
| Charge (setup B) | Invoice, never emailed by QuickBooks |
| Online payment (B and C) | Payment into a clearing account |
| Zelle, ACH, wire | Payment into the bank account it landed in (`core/shared/quickbooks/landed.ts`) |
| Check, cash | Payment into Undeposited Funds |
| Refund, return, bounced check, lost dispute | Dated journal entry, never a void |
| Credit to a household (B) | Credit memo |
| Processing fee | Journal entry between the fee and clearing accounts |
| Stripe payout | Transfer from clearing to the fund's bank account |
| Fund transfer | Transfer between the two funds' bank accounts |

- Outbox with one idempotency key per row (`quickbooks_outbox`), holds for a person to settle (`quickbooks_holds`: possible duplicate, recorded in QuickBooks, billed in QuickBooks, changed, deleted), and an account map (`quickbooks_account_map`: item, credit_item, class, location, receivable, clearing, fee, bank, undeposited).
- Ownership is per kind of record (`core/shared/quickbooks/owners.ts`): one side owns each record and the other copies it. Expenses, bills, payroll and tax are QuickBooks only and never touched.
- With the flag off, the older rule runs: while QuickBooks leads, every app money write for that community answers 409 `quickbooks_leads` (41 call sites behind `requireNoAccountingLead` and `refuseWhileQuickbooksLeads`).

UI: `app/components/QuickBooks/*` (settings, confirm company, choices, customer matching, fund mapping, account mapping, waiting list, writing status, sync runs); pages `admin/settings/quickbooks.vue`, `admin/quickbooks.vue`, `manage/quickbooks.vue`. 27 QuickBooks test files; fixtures in `tests/fixtures/quickbooks/`.

### Rules the docs set

- One QuickBooks company per association, owned by the association; the bookkeeping firm is invited as accountant. A firm keeping several associations in one company file cannot link and uses setup D (plan §3.3a).
- Separate bank accounts per fund is the recommended model, "because QuickBooks has no balance sheet by class" (plan call 7).
- Classes and locations need QuickBooks Plus or Advanced (per the spec; marked unverified there).

### Open items

- Intuit developer account, development keys, sandbox check (Q.0), live sandbox run (Q.6), production keys after Intuit's security questionnaire.
- Unconfirmed against the real API until Q.0: `requestid` idempotency, `Transfer`, invoice pay link, `TxnSource`, a payment linked to a journal entry (spec-quickbooks-push §1.6).
- Not built (plan §7 Q12): "write as a credit dated today" for a closed period, account mapping per charge type, the member's QuickBooks pay button, the needs-you count across communities.
- Known gaps (plan "Still open"): one payment covering two pay-to accounts posts to Operating; a refund can miss the original account if a mapping changes later.
- Pricing: whether QuickBooks is a paid add-on is undecided (P1).
- Questions for the bookkeeping firm B1 to B4 and for counsel C1 to C5 are unanswered.

## 5. Stripe

- **Stripe Connect Express**, one connected account per community: `core/server/api/stripe/connect/account.post.ts`, `account-link.post.ts`. Admin only; not open to property managers. The platform Stripe account is shared with another product and owned by Hue (memory note).
- **Direct charges** on the community's connected account (`core/server/api/stripe/paymentintent.post.ts`, comment at lines 307 to 312): no `transfer_data`; the platform takes `application_fee_amount`. The money is the association's from the start and pays out to its own bank. Older destination charges are still read as legacy.
- **Fees** (`core/shared/billing/fee-settings.ts`, `fee-booking.ts`, `quote.ts`): the payer is `owner`, `community` or `owner_card`. Defaults: $3.00 flat on a bank payment, 3% on a card. The owner's fee rides on top of the charge and is never allocated to a charge; the transaction keeps the gross and stores `convenience_fee`, `absorbed_fee`, `platform_fee`, `stripe_fee`, `net_amount`. Florida refuses a fee on credit cards (`core/shared/billing/surcharge-rules.ts`, per the spec).
- **Recording**: the webhook (`core/server/api/stripe/webhook.post.ts`, 2,333 lines) writes the transaction and its allocations on success and refund rows on refund; replays write nothing twice (`stripe_webhook_events`, dedupe keys).
- **Payouts**: stored in `stripe_payouts` with their items (`core/server/utils/payouts.ts`, `core/shared/billing/payout-items.ts`, `payout-clearing.ts`). **Routed payouts** (`core/server/utils/route-payouts.ts`, cron `/api/money/route-payouts/run`): for a community with `fund_routing = routed`, a daily job sends one manual payout per payout account for what that account's funds are owed, so reserve money goes to the reserve bank account.
- `core/shared/billing/stripe-held.ts` works out what Stripe is holding; books check rules 14, 17, 25 and 28 compare payouts and the Stripe balance with the books.
- Also built: autopay, pay links and QR codes, payment plans, pay ahead, refunds with approval, dispute tracking (`core/shared/billing/*`).
- The platform's own subscription billing (`billing_accounts`, bands) is separate from community money.

## 6. Bank data and reconciliation

- **Feed providers**: Stripe Financial Connections is the first provider (`core/server/connections/stripe-fc.ts`, `stripe-fc-platform.ts`, `core/server/bank/stripe-connect.ts`, `stripe-events.ts`, `core/shared/bank/stripe-fc-map.ts`). Plaid code is finished but has never reached Plaid; no `PLAID_*` key is set (`docs/plan-bank-feed-live.md` §1). A sample bank with no network is what test communities use. Daily sync cron `/api/bank/sync` (`core/server/bank/sync.ts`).
- **Statement upload**: CSV with a column map, OFX/QFX, and PDF read by the AI assistant, each with an add-up proof (opening + rows = closing) (`core/shared/bank/statement-import.ts`, `statement-pdf.ts`, `statement-batch.ts`).
- **Matching** (`core/server/api/org/bank/matches/`, `transactions/`): a bank row can be matched to a deposit, a Stripe payout, a fund transfer (a pair of rows between two accounts) or an expense; a row can be recorded as a payment, an expense or unidentified money. Payer and payee memory and suggestions: `core/shared/bank/payee-*.ts`, `core/server/utils/bank-learner.ts` (`docs/spec-bank-learner.md`).
- **Screens**: `app/pages/[slug]/admin/bank.vue`, `admin/settings/bank.vue`, `app/components/Bank/*`, past-years worksheet `admin/past-years.vue` with `app/components/PastBooks/*`.
- **What it is not**: there is no bank reconciliation in the accounting sense. No reconciliation period, no cleared flag per book entry, no statement ending balance compared with a book cash balance, no reconciliation report, no list of outstanding checks. This is deliberate (`docs/plan-finance-dashboard.md` §1: "Monthly reconciliation… Not built"; `docs/ROADMAP.md:195`).
- Finances shows cash as the bank balance when a feed exists, with the book figure as a labelled fallback (commit `26358fdc`).

## 7. Reports and exports that exist

| Output | Where | Form |
|---|---|---|
| Finances page: money in, money out, net, budget to date, by month, by category, by vendor, this year and last, income by type; four-number line (cash, dues owed, bills to pay, what that leaves) | `core/shared/reporting/finances.ts`, `GET /api/org/money/finances`, `app/pages/[slug]/finances/index.vue` | Screen, CSV (`core/shared/finance/finances-csv.ts`) |
| Financial summary with per-fund balances and a fund filter | `app/components/Payment/FinancialsReport.vue`, `GET /api/org/funds/report` | Screen, CSV (`financial-summary.csv`), PDF (`core/shared/reporting/report-pdf.ts`) |
| Budget vs actual, per category | Finances page, `core/shared/finance/budget.ts` | Screen, in the Finances CSV |
| Delinquency aging, by fund, by household or unit | `GET /api/org/receivables/aging`, `delinquencyAging` in `core/shared/reporting/ledger.ts` | Screen, CSV |
| Owner statement for a period | `core/shared/receivables/statement.ts`, `GET /api/org/receivables/statement`, `money/statements/batch.pdf.get.ts`, `send.post.ts` | PDF, email |
| Year-end statement per owner | `money/statements/year-end.pdf.get.ts` | PDF |
| Receipts | `core/shared/reporting/receipt-pdf.ts` | PDF |
| Collections desk | `core/shared/money/desk.ts`, `GET /api/org/money/desk` | Screen |
| Payout detail | `core/server/api/org/money/payouts/` | Screen |
| **Bookkeeper's pack**, monthly | `core/shared/money/bookkeeper-pack.ts`, `GET /api/org/money/bookkeeper-pack` | Zip of CSVs: `postings.csv`, `settlements.csv`, `not-settled.csv`, `stripe-account.csv`, with a readme |
| QuickBooks invoice import files and payments list | `money/export/invoices.zip.get.ts`, `payments.csv.get.ts` | Zip, CSV |
| Handoff sheets for the bookkeeper and the board | `core/shared/guides/handoff.ts`, `money/handoff/*.pdf.get.ts` | PDF |
| **Books check**, 28 rules | `core/shared/money/books-check.ts`, `pnpm check:books`, `GET /api/org/money/books-check` | Screen and script |
| Uploaded reference reports, by fiscal year, with a required-postings checklist and missing-statement finder | `core/shared/finance/reports.ts`, `core/server/api/org/financial-reports/`, `admin/financial-reports`, owner page `financials/index.vue` | PDF files |
| Full data export | `core/shared/export/collections.ts`, `scripts/data-export-worker.ts`, `core/server/api/org/export/` | Every org collection as files |

The books check is an internal consistency test of the app's own rows (payments equal their allocations, fund balances add up to the all-funds balance, each payout clears to zero, the pack returns to zero). It is the closest thing to a control, but it is not a trial balance.

**Not produced by the app**: balance sheet, statement of revenues, expenses and changes in fund balance, general ledger detail, trial balance, cash flow statement, AP aging, 1099 list, reserve schedule. A balance sheet or audit can only be shown as a PDF someone uploads.

**Accountant access** (verified in `core/shared/transition/grants.ts` and `core/server/utils/bookkeeper-access.ts`): a `bookkeeper` manager grant ("Bookkeeping exports") lets an outside firm download the monthly pack and post financial reports; it "cannot record, bill or see bank settings". A separate `quickbooks` grant lets a manager or bookkeeper connect QuickBooks. A `billing` grant covers invoices, payments and transfers. There is no read-only auditor role as such; an auditor would use the bookkeeper grant or the data export. This last sentence is my reading, not a stated design.

## 8. Finance levels

`core/shared/finance/levels.ts`, `docs/spec-finance-levels.md`. Stored in `modules.finance_level`.

| Level | What is on |
|---|---|
| Records | Uploaded reference reports only; the app keeps no books |
| Collect (default when unset) | Dues, charges, autopay, payments, expenses, approvals, receivables workspace |
| Track | Funds, transfers, assessments wizard, bank feed, QuickBooks |

Pricing per level is undecided.

## 9. Stated decisions in the docs

In date order, since they changed:

1. **2026-09** `docs/VISION.md` "What NOT to build": "Not QuickBooks, no double-entry GL, bank feeds, tax, budgeting engine… CPAs get clean CSVs" and "No accounting integrations, export well, integrate never (until a customer pays for one)". Bank feeds, a budget table and the QuickBooks integration have since been built, so this section is out of date.
2. **2026-09-11** `docs/plan-payhoa-parity.md`: HOA Connect is "not an accounting system and not a bill-pay system"; it takes dues, shows each owner their ledger, shows live bank data, and treats the bookkeeper's reports as the reference record.
3. **2026-12-03/04** `docs/plan-funds-and-ar.md` §0: reverses the "no fund segregation" half. Every money row carries a fund; transfers are first-class; still no journal, no double entry, no chart of accounts, no reconciliation state machine. QuickBooks is the general ledger for anyone who wants one. Reflected in `docs/ROADMAP.md:140`.
4. **2026-12-05** `docs/plan-1033-finance-migration.md`: 1033 Lenox's old finance engine is not ported; its history arrives as reports and opening balances.
5. **2026-12-12** `docs/plan-finance-dashboard.md`: the Finances page shows what happened by category and month and nothing more. 1033's own dashboard grew to about 25,000 lines and nineteen collections; that is the cautionary tale. Memory note "Finance views stay simple" says the same.
6. **2026-12-17** `docs/spec-one-set-of-books.md`: three numbers (outstanding, collected, income) each get one owning function; dues owed is gross on Finances and net of credit for one owner; when QuickBooks leads, board totals leave out the app's own charges.
7. **2026-12-20** `docs/plan-payment-options.md`: four setups; QuickBooks both ways with ownership per kind of record; HOA Connect never moves bank money for a transfer; launch state Florida; first community 1033 Lenox (28-unit condominium, Chapter 718), proposed on setup B from 2027-04-01.
8. Standing rule in `docs/VISION.md`: no autonomous AI money movement.

There is no `CLAUDE.md` in the repo root, and `.claude/` holds only `dev-stripe.sh` and `launch.json` (worktrees not read).

## 10. Gaps against proper HOA fund accounting

| Area | State | Detail |
|---|---|---|
| Double-entry general ledger and chart of accounts | Missing, by decision | No journal, accounts, debits or credits. Expense categories are a fixed list of 12 |
| Fund balances per fund | Partly built | A cash balance per fund is computed from tagged rows. There is no fund equity, no assets and liabilities per fund, so no balance sheet by fund |
| Interfund transfers | Built | `fund_transfers` with two-seat approval, loans with repayment, "money in the wrong account", Florida rules. No due-to and due-from balances as accounts; the amount owed between funds is derived |
| Accrual accounting | Missing | Cash basis. Open charges give receivables, but there are no accrual entries, no prepaid assessments liability (paid-ahead money is a credit), no accounts payable, no accrued expenses, no deferred revenue |
| Accounts payable | Missing | Expenses are records with an approval and a paid date. No vendor bills with terms, no AP aging, no bill pay, no 1099 |
| Bank reconciliation | Missing, by decision | Bank rows are matched to deposits, payouts, transfers and expenses, and uploaded statements are proved to add up. No period reconciliation, cleared status or reconciliation report |
| Period close and locking | Missing | Nothing stops a write dated in a past month. The QuickBooks writer handles QuickBooks' closed periods by writing refunds as dated entries, and "write as a credit dated today" is not built. Only the past-years worksheet has a closed state |
| Audit trail | Partly built | Allocations are append-only; corrections are new rows; approvals record who decided; the Community Ledger logs money events; the outbox and sync runs log QuickBooks writes. Charges, transactions and expenses are ordinary rows that can be updated, and Directus admin writes are left open by decision (memory note) |
| Budget | Partly built | One amount per category per year per fund, draft or adopted, budget vs actual. No amendments, no reserve funding plan |
| Reserves | Partly built | Reserve fund with target, SIRS tag, separate payout and pay-to accounts. No reserve study components, no funding schedule; a reserve study is an uploaded PDF |
| Financial statements | Missing | No balance sheet, no statement of revenues and expenses by fund in accounting form, no cash flow, no trial balance or general ledger export |
| Year-end package for a CPA | Partly built | Available: monthly bookkeeper's pack, payments CSV, invoice import files, aging CSV, financial summary CSV and PDF, owner year-end statements, full data export, uploaded bank statements. Missing: trial balance, general ledger detail, reconciliations, AP listing, fixed schedule of fund balances with equity roll-forward |
| Tax | Missing | No 1120-H support, no 1099 |
| QuickBooks as the general ledger | Built, never run live | Mirror and writer are coded and tested on fixtures; no Intuit keys; sandbox run open; receivables side only, expenses stay in QuickBooks |
| Live bank feed | Built, not live | Stripe Financial Connections coded; go-live steps open in `docs/plan-bank-feed-live.md` and `docs/go-live-checklist.md`. Plaid never run |

Note that every organization on the Directus instance is test data (memory note), so none of this has run with a real community's money yet.
