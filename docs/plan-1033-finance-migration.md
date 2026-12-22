# Plan: 1033 Lenox finance history, as reports

Status: **F1 uploaded as drafts (2026-12-06); F2 fund added, opening balances waiting on the
November statements; transaction listings uploaded and F3 run (2026-12-08), see "Built"** · written 2026-12-05 · branch
`claude/funds-ar-b51a1f` reviewed, fixed and merged (`acedd17a`)

Companion to [plan-1033-legacy-migration.md](plan-1033-legacy-migration.md), which moved everything
except money.

## The rule

> **Superseded in part (2026-12-22).** `docs/plan-fund-ledger.md`: HOA Connect now keeps the books itself, with a journal underneath, and QuickBooks is frozen behind `QUICKBOOKS_PUSH`. 1033 Lenox starts on setup A. The legacy engine is still not ported; its history still arrives as reports and opening balances.

HOA Connect is a **reporting system for communities, not a replacement for QuickBooks**
(ROADMAP: "Simple reporting, NOT QuickBooks — 1033's fund-segregation/reconciliation engine is the
cautionary tale"). So the legacy finance engine is **not** ported. Its history arrives as
**reports people can read and ask about**, and its balances arrive as **opening balances**. No
transaction-by-transaction ledger, no reconciliation, no categorisation rules, no budget engine.

## What the legacy instance holds

| Data | Rows | Covers | Becomes |
|---|---|---|---|
| `accounts` | 3 Chase accounts: Operating (checking), Reserve (savings), 40-Year Special Assessment (savings) | | 3 funds |
| `transactions` | 950: 391 deposits, 297 withdrawals, 20 fees, 242 transfers | 2025-01-02 → 2026-05-29 | yearly income and expense reports |
| `monthly_statements` | 44 (balances only, no PDFs) | Operating to 2026-05, Reserve to 2026-01, Special to 2026-02 | monthly balance report; a check on the transactions |
| `fiscal_year_budgets` + `budget_categories` + `budget_items` | 4 + 28 + 144 | 2023–2026 | one budget report per year |
| `reserves` | 11 balance snapshots | 2023 | a line in the 2023 budget report, or left |
| `violation_reports`, `reconciliation_notes`, review and categorisation fields, `fiscal_years` | | | left behind (engine machinery) |
| Assessments, ledgers, cash-flow, reserve studies, payment allocations, financial documents | 0 rows | | nothing to move |

The 16 payee vendors skipped in phase 4 of the first migration stay out: they appear by name
inside the reports, which is all a reporting system needs.

## What HOA Connect gives it

- **`hoa_financial_reports`** (live in Directus; its pages are on the unreviewed branch, at the
  *Records* finance level): a file with a type (`budget`, `income_statement`, `bank_statement`, …),
  period, fiscal year, fund, audience (`owners` or `board`) and status. Published reports are listed
  for owners by year and indexed for Ask the HOA.
- **`finance_funds`** (live; 1033 already has Operating and Reserve, created 2026-12-05 by the branch's
  seed): name, kind, opening balance and its date, owner visibility.
- The org's `opening_balance` / `opening_balance_date`, which the Reports tab starts from.

## Phases

### F0. Decisions and the branch (orchestrator, with Peter) — first

- The code review of `claude/funds-ar-b51a1f` lands and Peter decides what merges (see "Branch
  scope" below). F1 needs the reports pages and F2 needs funds; both are on that branch.
- Peter answers the decisions below.

### F1. Legacy history as reports (Sonnet) — after F0

`scripts/migrate-1033/finance1-reports.ts`, using `scripts/lib/migrate-1033.ts`:

1. **Check the data first.** For each account and month with a statement, beginning balance + that
   month's transactions (transfers included) must equal the ending balance. List every month that
   doesn't; those numbers go into the reports with a note, not silently.
2. **Build the reports** as PDFs, using the app's existing report PDF helper
   (`core/shared/reporting/report-pdf.ts`) so they look like the app's own:
   - **Income and expenses, 2025** and **2026 (January to May)**, per fund: totals by legacy budget
     category (Insurance, Utilities, Contract Services, Administrative, Regulatory, Maintenance,
     Revenue), month by month; transfers shown separately, as moves between funds, not income.
   - **Monthly balances, 2025–2026**: each account's beginning and ending balance per month, from the
     statements.
   - **Operating budget, 2023, 2024, 2025, 2026**: categories and line items with monthly and yearly
     amounts and the monthly assessment (2023: $499, 2024: $647, 2025: $513, 2026: $533.33).
3. `--dry` writes the PDFs to `logs/1033-finance/` for Peter to look at, and uploads nothing.
4. The real run uploads them to the org's Records › Financial reports folder and creates the
   `hoa_financial_reports` rows as **draft** with the audience from decision 2. Matching is on org +
   type + period, so a re-run replaces nothing.
5. Done when Peter has looked at the PDFs, publishes the ones he wants, and Ask the HOA answers
   "what did we spend on insurance in 2025?" with a citation.

**Run 2026-12-06 (corrected figures):** 7 reports created as **draft** in Records › Financial
reports (folder created by the script): income and expenses 2025 and 2026 (Jan–May) and the four
operating budgets for owners, monthly balances 2025–2026 for the board. Checked in Directus.
Corrections and footnotes:
- 37 duplicated or misfiled 2026 savings rows left out: 31 Special Assessment rows also filed under
  Reserve, and 6 Special rows imported twice.
- Months that still don't reconcile, footnoted: Operating March 2025 (about $39k), Reserve January
  2026, and Special Assessment January and February 2026.
- Months with transactions but no statement: Reserve Feb–May 2026, Special Assessment Mar–May 2026.
  Their balances are computed from the transactions.
- 2025 has $177,450 of uncategorized spending, and the 2023 budget's categories are $350 short of
  its stated total.

Left for Peter: open the drafts, check the monthly balances against the bank statements, and
publish. To fix a draft, delete it and rerun the script.

### F2. Funds and opening balances (Sonnet) — after F0, parallel with F1

- Add the third fund: **40-Year Special Assessment** (`special_assessment`, purpose: 40-year
  recertification). Keep Operating and Reserve.
- Set each fund's opening balance and date, and the org's, from decision 1.
- Done when the Reports tab and the owner fund balances show the three balances on the right date,
  and nothing before that date is counted twice.

**Run 2026-12-06:** `scripts/migrate-1033/finance2-funds.ts` added **40-Year Special Assessment**
(`special_assessment`, owner-visible, purpose 40-year recertification). Checked in Directus. All three
opening balances are still 0 with no date: Peter doesn't have the November 2026 statements yet. When
he does, run it with `--operating= --reserve= --special= --date=YYYY-MM-DD`. It only fills balances
still at the seed's empty state. The org-level `opening_balance` is left alone because the app reads
the fund rows (`docs/spec-funds.md`, Q10).

### F3. Verification (Sonnet, read-only) — last

Totals in every report re-added from legacy rows; fund balances match the source picked in
decision 1; owners see only what is published to owners; the Reports tab opens on the right
balance. Results appended here under "Built".

## Decisions (Peter's)

1. **Opening balances.** Legacy stops in May 2026 (the Reserve and Special accounts even earlier),
   so its balances are six months old. Default: the board enters each account's balance from the
   latest bank statement (November 2026) as the opening balance, dated that statement's end. The
   June–November gap is covered by uploading those bank statements as reports. Alternative: use
   legacy's last ending balances (Operating $33,676.63 at 2026-05-31) and accept the gap.
2. **Who sees the history.** Default: budgets and yearly income and expense reports to **owners**;
   monthly balances to the **board** only.
3. **Detail.** Default: category totals only. Alternative: add a board-only transaction listing
   (950 lines with vendor names) per year.

## Left behind, on purpose

Transaction rows, transfers as records, reconciliation status and notes, review flags, the
auto-categorisation keywords and vendor patterns, violation reports, fiscal-year records, the
2023 reserve snapshots (unless decision 3 adds them) and the 16 payee vendors.

## Branch scope (for F0)

`claude/funds-ar-b51a1f` (69 commits, about 40,600 lines) builds five things, behind a finance level
(`records` → `collect` → `track`):

| Part | Fits "reporting, not QuickBooks"? |
|---|---|
| Finance levels and uploaded financial reports (*Records*) | Yes: this is the reporting system, and what F1 needs |
| Funds as tags, transfers, per-fund report | Yes, as long as balances stay "opening + in − out ± transfers" (the plan's own rule) |
| Receivables workspace: offline payments, deposits, aging, statements (*Collect*) | Mostly: it records what dues apps record; deposit batches lean toward bookkeeping |
| Plaid bank feed with deposit, transfer and expense matching (*Track*) | Leans toward reconciliation, which the rule excludes |
| QuickBooks Online sync where QuickBooks leads (*Track*) | It integrates with QuickBooks rather than replacing it, but it is the largest and riskiest part |

1033 needs only the first two. The code review decides whether the branch is safe to merge.
Whether the last two belong in the product is Peter's call.

## How it runs

This session orchestrates; F1 to F3 run in nested Sonnet sessions (never Fable), F1 and F2 side by
side, each with its own script and log, committing nothing. The orchestrator checks each result
against the data and commits to local main.

## Built

### Transaction listings (2026-12-08)

Decision 3 changed: Peter added board-only transaction listings, so the legacy rows stay readable
after shutdown. `scripts/migrate-1033/finance3-listings.ts` created two **draft**, **board** reports
(type `other`): "Transaction listing 2025" (669 entries) and "Transaction listing 2026 (January to
May)" (244). That is 913 of the 950 rows; the 37 held twice are left out, as in the F1 reports, and
the same caveats are footnoted. A second `--dry` creates nothing. The bank descriptions are printed
whole (payer names, bank references, the loan number): read them before ever changing the audience.

### F3 verification (2026-12-08, read-only)

| Check | Result |
|---|---|
| Totals re-added from legacy rows, in the 9 PDFs as stored | 278 figures, 0 wrong. Income and expenses: headline and category-by-fund totals. Balances: every account month. Budgets: headline figures and line-item totals. Listings: headline totals, monthly in/out, entry counts. The monthly-by-fund tables in the income reports were not re-added. The 37 left-out rows were taken from F1's list, not derived again. |
| Owners see only reports published to owners | All 9 are drafts, so owners see none. Checked in Directus data and in the app's rule (`mayReadReport`, `mayOpenFinancialReportFile` route); anonymous file and row reads answer 403. Not tried with an owner login. |
| Fund balances match the chosen source; Reports tab opens on them | **Waiting** on Peter's November 2026 statements. All three funds are still 0.00 with no date. |

Left for Peter: read the drafts and publish what he wants; supply the November statements, then run
`finance2-funds.ts` with the balances and check the Reports tab.
