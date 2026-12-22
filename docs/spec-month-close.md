# Spec — month check, close and year-end handoff

Package C.S of `docs/plan-fund-ledger.md`. Written 2026-12-22. Builds on `docs/spec-fund-ledger.md` (the ledger,
its chart and posting rules, cited as "ledger §n" and by rule id L1–L36).

What this spec settles: the monthly bank check (§2), checked, sign-off and lock (§3), the one line on Finances
(§4), the accountant's adjusting entries (§5), year close and the statements by tier, each line naming the
accounts it sums (§6), the accountant's seat (§7), the collections (§8), the year-end pack, each file naming its
source (§9), report-tier and deadline reminders (§10), and the monthly journal file (§11). Rules marked **CPA to
confirm** continue the ledger spec's numbering (C13 on) and are collected in §12.

Everything here sits behind `FUND_LEDGER=1` and the ledger's scope (ledger §1). Nothing here sends email.

## 1. Words used

- **Month**: a calendar month in the community's time zone, `YYYY-MM`. **Fiscal year**: twelve months from
  `hoa_organizations.fiscal_year_start_month`.
- **Ledger balance of a bank account**: the sum of its `1000` lines (`bank_account` = that account) dated on or
  before the month's last day.
- **Checker** and **signer**: the two people who mark a month checked and sign it off (§3).

## 2. The bank check (package C.1)

One check per bank account in scope (every `bank_accounts` row of the community with `status` active, plus any
account that has a `1000` line in the month), per month.

### 2.1 The bank's balance at month end

Taken from the first of these that exists, and the check says which:

1. **Statement**: a `bank_statement_imports` row for that account whose period ends on the month's last day (or
   the last banking day before it) and whose `adds_up` is true; its closing balance.
2. **Feed**: when the account has a feed whose rows cover the month end through today, `balance_current` less the
   sum of the feed's rows dated after the month end.
3. **Typed**: the checker types the statement's closing balance (and may attach the statement file). Stored as
   typed, with who and when.

### 2.2 What explains the gap

The check compares the ledger balance (L) with the bank balance (B) and lists only the rows that explain L − B.
A ledger line is **at the bank** when its source has a matched bank row dated on or before the month end: L6 the
deposit's matched row; L10 the payout's `bank_transaction`; L18 and L26 the expense's bank row; L20–L22 the
transfer's bank pair; L7, L23, L24, L25 the bank row the payment or income was recorded from (or, for a payment
recorded by hand, the bank row later matched to it).

| Group | What it is | Counts as |
|---|---|---|
| **On the way** | Ledger lines dated in or before the month that are not at the bank by month end (deposits not yet credited, payouts in flight, checks not cleared) | Explained. Shown as one line with a count and total. Any item more than 30 days old at month end moves to "to look at", suggestion: "Check whether this reached the bank" |
| **Only at the bank** | Bank rows dated on or before month end, not ignored, with no ledger line (`match_kind` none, or recorded as nothing yet) | To look at. Each with one suggested answer from bank matching (`core/shared/bank/payee-*.ts`, `bank-learner.ts`): record as a payment from *owner*, an expense in *category*, the other half of a transfer, or unidentified money |
| **Amounts differ** | A ledger line and its matched bank row with different amounts | To look at. Suggestion: correct the recorded amount (L36 for a payment, L19 for an expense) |
| **Not explained** | L − B − (on the way, signed) + (only at the bank, signed) − (amount differences) | To look at, when not zero. One line with the amount. Suggestion: "Check the opening balance, or a row recorded twice" |

The account **agrees** when "to look at" is empty. Nothing else is listed: no grid of every row (plan §3.2, memory
note "Finance views stay simple").

### 2.3 Rules

- The check is recomputed on read until the month is signed off; at sign-off its numbers and item list are frozen
  into `ledger_bank_checks` (§8).
- An "on the way" item older than 30 days may be kept with a note (for example, a check the vendor has not
  cashed). A noted item counts as explained.
- A community with no bank account in scope has no bank check; its month can still be checked and signed off
  when the books check passes (§3).

## 3. Checked, signed off, locked (package C.2)

### 3.1 States

`open` → `checked` → `signed_off`. Stored per month in `ledger_periods` (§8).

- **Checked**: one person marks the month checked. Allowed when every bank account agrees (§2.2), the ledger
  books-check rules R-L1 to R-L9 pass for the month (ledger §10), and the month before is signed off (months close
  in order; the first month is the books start month).
- **Signed off**: a second person signs the month off. The signer is not the checker. Signing off freezes the bank
  checks and **locks** the month.
- A checked month that changes (a new entry dated in it) goes back to `open`, and the checker is told why.

**Who (call O1, proposed):** the checker is the treasurer, a manager with the `billing` grant, or an accountant
seat (§7). The signer is a board member (admin or director role) other than the checker. When the signer recorded
or paid an expense in that month, the screen says so before they sign (CAI's "the person who reconciles does not
pay"); it does not block, since small boards may have no one else.

### 3.2 The lock

- No entry may be dated in a signed-off month, by any write site (ledger §2 invariants; L.2 and C.2 test every
  site against a locked month).
- A source row dated in a locked month (a check received on November 28 and recorded on December 3 after
  November is signed off) keeps its real date on the owner's statement, and its entry is dated the first day of
  the earliest open month with `corrects_period` = the locked month (ledger §1 rule 6). Before saving, a form whose
  date falls in a locked month says: "November is signed off. This will be booked on December 1 as a November
  correction."
- Writes that come from outside (Stripe webhooks, the bank feed, crons) are never refused for this; they are
  re-dated the same way.
- The only entries dated in a locked month are adjusting entries in a fiscal year that is not closed (§5).

### 3.3 Reopening a month (recommended)

Before the fiscal year closes, a signed-off month (and every later signed-off month) may be reopened by two
people: an admin who gives a reason, and a second board member who agrees. The reopening is logged in
`ledger_periods.reopened` and in the Community Ledger (`org_audit_log`). After the fiscal year closes, months are
never reopened; a correction posts in the open month and names the month it corrects. This is part of call O1.

## 4. The one line on Finances (package C.4)

One line at the top of the Finances page, for the latest month not yet signed off whose last day has passed:

| State | Line |
|---|---|
| Every account agrees, not yet checked | "November agrees with the bank. Mark it checked." (checker) / "November agrees with the bank." (others) |
| Something to look at | "November: 3 things to look at" |
| Checked, waiting for sign-off | "November is checked. Waiting for a second person to sign it off." |
| Signed off, next month not over | "November is signed off." |
| More than one month behind | "October and November are not checked yet." |

Tapping the line opens a sheet: per bank account, the ledger balance, the bank balance and where it came from, the
on-the-way total, then only the "to look at" items, each with its one suggested answer and a button that applies
it (through the existing bank-matching routes). Owners never see the line. No accounting words on it (no "debit",
"credit", "reconcile", "journal").

## 5. Adjusting entries (package C.3)

- **Who.** A seat with the "adjust" right (§7) types an entry, or loads a CSV with columns `date, fund, account,
  debit, credit, memo, reference` (one entry per `reference`). The entry waits as a `money_approvals` row of kind
  `adjust` until a second seat approves it: another accountant seat with the "adjust" right, or the treasurer or an
  admin. On approval the app writes it (ledger L33): `kind` `adjusting`, `made_by` `accountant`, `author` the
  person who typed it, `approval` the decision.
- **Dates.** Any day in a fiscal year that is not closed, including a signed-off month: this is the one exception
  to the lock, because year-end adjustments are dated the last day of the year.
- **Accounts.** Any account except `1000`, `1050`, `1060`, `1100` and `2100`. Bank and clearing accounts stay as the
  signed-off bank checks left them, and owners' balances change only through the app's own events (a waiver, a
  credit), so the receivable keeps tying to owners. **CPA to confirm (C18).**
- **Checks.** Each entry sums to zero in each fund; `1200`/`2200` and `1210`/`2210` lines must be reciprocal (ledger
  §2). The load reports every failing row and writes nothing.
- **Reversing next year.** An adjusting entry may be marked "reverse on the first day of next year"; the year close
  then writes its reversal dated the first day of the next fiscal year (for accruals that the next year's payment
  will post again).

## 6. Year close and statements (packages C.3, Y.1)

### 6.1 Closing the year

Allowed when all twelve months are signed off and no adjusting entry is waiting for approval. Closing writes the
closing entry (ledger L34) dated the year's last day, writes the reversals marked in §5, and sets the year
`closed`. After it, the trial balance for that year carries only balance-sheet accounts (1000–3000), and the next
year opens from them. A closed year never reopens; a later correction is posted in the open year and, when it
changes an earlier year's fund balance, as an L29-style prior-period line on `3000`.

### 6.2 Which statements, by tier

The tier comes from **total annual revenue** of the fiscal year: the credit balance of accounts `4000` to `4300`,
less `4900`, all funds, before closing. **CPA to confirm (C13):** special assessments and interest count toward
the tier; waivers come off. (Research gap: whether special assessments count was not confirmed; also a question
for counsel.)

| Tier (s. 718.111(13), s. 720.303(7)) | The app prepares |
|---|---|
| Under $150,000 | Report of cash receipts and expenditures, by fund (§6.3); reserve schedule (§6.8); special assessments (§6.9) |
| $150,000 and over (compiled, reviewed, audited), and any 720 association with 1,000 parcels or more | Balance sheet by fund (§6.4); revenues and expenses by fund (§6.5); changes in fund balances (§6.6); cash flows (§6.7); reserve schedule (§6.8); special assessments (§6.9) |

Every pack carries both sets, the tier's set first, because a board may vote a level up without a meeting and the
accountant may want the other. For Chapter 720 associations at $150,000 and over the app prepares the same accrual
set as for condominiums until the CPA answers call O5 (**CPA to confirm, C17**).

Every statement carries, under its title: "Prepared from the association's records. Not compiled, reviewed or
audited." The accountant issues the statements; these are the association's records for them. Account names use
the accountant's labels when set (`ledger_account_labels`). All figures are read from `ledger_lines` of the fiscal
year (all kinds except `closing`), including approved adjusting entries.

Notation below: **Bal(a)** is the balance of account(s) a at a date (debits less credits); **Mvt(a)** the sum of
the year's lines on a; "Cr" figures are shown positive. Columns are one per fund plus a total, unless said.

### 6.3 Report of cash receipts and expenditures (under $150,000), by fund

Cash here is `1000` + `1050` + `1060` (money the association holds, including money on its way to the bank).

| Line | Sums |
|---|---|
| Cash at the start of the year | Bal(1000, 1050, 1060) at the day before the year starts |
| Opening entry (first year only) | The cash lines (`1000`, `1050`, `1060`) of the L28 entry. L28's year-to-date income and expense lines (a mid-year start) are not receipts or expenditures here: they are the old books' figures, shown in a separate "Before HOA Connect" column for information, and the report says on its face that it covers the year from the books start date |
| Receipts — assessments | Cash income (ledger §6) mapped to `4000`: Cr `1100` lines on regular-assessment charges and Cr `2100` lines (paid ahead) in payment entries, less the same in refunds, returns and lost disputes |
| Receipts — special assessments | Cash income mapped to `4010`, same reading |
| Receipts — late fees, interest, fines, collection costs and processing fees | Cash income mapped to `4100`, `4110`, `4120`, `4130`, plus Mvt(`4150`) |
| Receipts — interest earned | Mvt(`4200`) |
| Receipts — other | Mvt(`4300`) |
| Expenditures, one line per statutory class | Mvt of the 5000-series accounts grouped by the chart's "cash class" (ledger §3): insurance (5000); lawn care (5010); refuse and utilities (5020); building maintenance (5030); professional and management fees (5040, 5050); administration and salaries (5060, 5080); taxes (5070); reserves for capital expenditures and deferred maintenance (5090); recreation (5100); other (5110). Security has no account and shows as nil |
| Transfers between funds | Mvt(`3100`) |
| Surplus returned to owners | Mvt(`3200`) |
| Other money in and out | Mvt of `2110`, `1150`, `1200`, `1210`, `2200`, `2210`, and the cash side of L29 corrections: what moved cash without being a receipt or an expenditure |
| Cash at the end of the year | Bal(1000, 1050, 1060) at the year's last day; must equal the start plus every line above (a test in Y.1) |

**CPA to confirm (C14):** money paid ahead counts as a receipt when it arrives; bank and processing fees go under
administration; no security class is kept (the twelve categories have none).

### 6.4 Balance sheet by fund (at the year's last day, before closing)

| Line | Sums |
|---|---|
| Cash in bank (one line per bank account) | Bal(`1000`) by `bank_account` |
| Payments on the way to the bank | Bal(`1050`, `1060`) |
| Disputed payments | Bal(`1150`) |
| Owners' receivable, net | Bal(`1100`, `1190`) |
| Prepaid expenses | Bal(`1300`) |
| Due from other funds | Bal(`1200`) |
| Loans to other funds | Bal(`1210`) |
| **Total assets** | sum of the above |
| Accounts payable and accrued expenses | Bal(`2000`, `2010`) |
| Assessments paid ahead | Bal(`2100`) |
| Unidentified money | Bal(`2110`) |
| Due to other funds | Bal(`2200`) |
| Loans from other funds | Bal(`2210`) |
| Loans payable | Bal(`2300`) |
| Reserve assessments received in advance | Bal(`2400`) |
| **Total liabilities** | sum of the above |
| **Fund balance** | Bal(`3000`, `3100`, `3200`, `4000`–`4900`, `5000`–`5110`), sign turned; equals the ending line of §6.6 |
| **Total liabilities and fund balance** | equals total assets in every column (a test in Y.1) |

In the total column, due to / due from and loans between funds net to zero and are left out. **CPA to confirm
(C15).**

### 6.5 Revenues and expenses by fund (the year)

| Line | Sums |
|---|---|
| Regular assessments | Mvt(`4000`) |
| Special assessments | Mvt(`4010`) |
| Late fees, interest, fines and collection costs | Mvt(`4100`, `4110`, `4120`, `4130`) |
| Processing fees paid by owners | Mvt(`4150`) |
| Interest earned | Mvt(`4200`) |
| Other income | Mvt(`4300`) |
| Less waivers and write-offs | Mvt(`4900`) |
| **Total revenues** | sum of the above |
| One line per expense account | Mvt(`5000`) … Mvt(`5110`) |
| **Total expenses** | sum of the above |
| **Excess (deficit) of revenues over expenses** | total revenues less total expenses |

For the Operating fund (and any fund with an adopted budget) two more columns: **Budget**, from the adopted
`budgets` and `budget_lines` of that fiscal year and fund (income lines mapped by kind to the revenue lines above,
expense lines by category to the 5000-series), and **Over (under) budget**.

### 6.6 Changes in fund balances, by fund

| Line | Sums |
|---|---|
| Fund balance at the start of the year | −Bal(`3000`) at the day before the year starts (for the first year, the opening entry's `3000`, L28) |
| Prior-period adjustments | −Mvt(`3000`) from L29 lines in the year |
| Excess (deficit) of revenues over expenses | from §6.5 |
| Transfers between funds | −Mvt(`3100`) (in positive, out negative) |
| Surplus returned to owners | −Mvt(`3200`) |
| **Fund balance at the end of the year** | sum of the above; equals the balance sheet's fund balance (§6.4) |

### 6.7 Statement of cash flows (indirect method, total column)

Cash is `1000`. Rule 61B-22.006 lists a cash flow statement for condominiums; the plan's §3.3 list leaves it out,
so this spec adds it. **CPA to confirm (C16):** total column only, indirect method, `1050` and `1060` treated as
operating items.

| Line | Sums |
|---|---|
| Excess (deficit) of revenues over expenses | §6.5, total |
| Change in owners' receivable, net | −Mvt(`1100`, `1190`) |
| Change in money on the way and disputed | −Mvt(`1050`, `1060`, `1150`) |
| Change in prepaid expenses | −Mvt(`1300`) |
| Change in payables, accrued, paid ahead, unidentified, received in advance | −Mvt(`2000`, `2010`, `2100`, `2110`, `2400`) |
| **Net cash from operating activities** | sum of the above |
| Loans payable received (repaid) | −Mvt(`2300`) |
| Surplus returned to owners | −Mvt(`3200`) |
| Prior-period adjustments | −Mvt(`3000`) from L29 |
| Opening balances (first year only) | −Mvt(`3000`) from the L28 entry |
| **Net cash from financing activities** | sum of the above |
| Net change in cash | operating plus financing; equals Mvt(`1000`) (a test in Y.1). Interfund lines (`1200`, `1210`, `2200`, `2210`, `3100`) net to zero in the total |
| Cash at the start and end of the year | Bal(`1000`) at both dates |

### 6.8 Reserve schedule, one row per reserve fund (Rule 61B-22.006)

Each reserve fund is one reserve account (ledger C12). Required even when reserves were waived.

| Column | Sums / source |
|---|---|
| Beginning balance | the fund's fund balance at the start of the year (§6.6 start line) |
| Assessments | Mvt(`4000`, `4010`) in the fund |
| Interest | Mvt(`4200`) in the fund |
| Other additions | Mvt(`4300`) in the fund |
| Transfers in | credit lines on `3100` in the fund |
| Spent | Mvt(`5000`–`5110`) in the fund (normally `5090`) |
| Transfers out | debit lines on `3100` in the fund |
| Waived or written off | Mvt(`4900`) in the fund |
| Ending balance | the fund's fund balance at year end; equals the sum across |
| Fully funded annual amount, how it was estimated and when, interest allocation policy, whether waived, SIRS | Not in the ledger: typed for the year on the year-close screen into `ledger_years.reserve_notes` (§8), with `finance_funds.sirs` and the reserve study's date from `hoa_financial_reports` (`report_type` reserve_study). Straight-line good-faith estimate (s. 718.111(13)) is typed with it |

For a Chapter 720 association with no reserve fund, the pack's statements carry the conspicuous statement of
s. 720.303(6): "THE BUDGET OF THE ASSOCIATION DOES NOT PROVIDE FOR FULLY FUNDED RESERVE ACCOUNTS…" (full wording
from the statute in Y.1).

### 6.9 Special assessments, one row per special assessment fund

| Column | Sums / source |
|---|---|
| Purpose, notice date | `finance_funds.purpose`, `assessment_notice` |
| Assessed | Mvt(`4010`) in the fund (charges posted, less canceled) |
| Collected | cash income mapped to `4010` in the fund (ledger §6) |
| Spent | Mvt(`5000`–`5110`) in the fund |
| Moved to other funds | Mvt(`3100`) in the fund |
| Returned or credited to owners | Mvt(`3200`) in the fund |
| Left at year end | the fund's fund balance |
| Disposal | `finance_funds.close_out` when closed |

## 7. The accountant's seat (package Y.3)

- **What it is.** A new manager grant, `accountant` ("Accountant, read-only"), in `core/shared/transition/grants.ts`,
  given on purpose like `bookkeeper` (`GRANTED_ON_PURPOSE`). Free, any number of seats per community (plan §7 call 7).
  A second switch on the seat, **adjust**, allows proposing and approving adjusting entries (§5) and editing
  account labels.
- **Sees.** The ledger (trial balance by fund, ledger detail, entries with their source rows), every month's bank
  check, the statements and the year-end pack; bank rows (date, amount, description), bank accounts by name and
  last four digits; expenses with their receipts and approvals; transfers with their approvals and votes; budgets;
  uploaded financial reports; owners by name and unit, with their charges, payments and balance.
- **Does not see.** Owners' email, phone and mailing address; payment methods; full bank account and routing
  numbers; messages, documents other than financial reports, violations, members' private profile fields; the AI
  assistant's data. The seat's routes read through a field allow-list, not the member routes.
- **Cannot.** Record, bill, waive, refund, approve spending or transfers, change settings, send anything to
  anyone, or check or sign off a month unless the community makes the accountant the checker (§3.1).
- **The existing `bookkeeper` grant** keeps its monthly pack and gains read of the month checks; it does not see
  the ledger unless the `accountant` grant is also given.

## 8. Collections (added by L.0 with the ledger's)

### `ledger_periods`

`organization`, `period` (`YYYY-MM`, unique with organization), `state` (`open`, `checked`, `signed_off`),
`checked_by`, `checked_at`, `signed_by`, `signed_at`, `reopened` (json list: who, who agreed, when, reason),
`note`.

### `ledger_bank_checks`

One row per bank account per signed-off month (frozen at sign-off; computed on read before): `organization`,
`period`, `bank_account`, `ledger_balance_cents`, `bank_balance_cents`, `bank_balance_source` (`statement`,
`feed`, `typed`), `statement_import` (m2o `bank_statement_imports`), `statement_file` (m2o `directus_files`),
`typed_by`, `typed_at`, `on_the_way_cents`, `items` (json: the "to look at" and noted items as they stood),
`agrees` (boolean).

### `ledger_years`

`organization`, `fiscal_year` (the year it ends in), `starts_on`, `ends_on`, `state` (`open`, `closed`),
`closing_entry` (m2o `ledger_entries`), `closed_by`, `closed_at`, `revenue_cents` (§6.2), `tier`
(`cash_report`, `compiled`, `reviewed`, `audited`), `reserve_notes` (json per reserve fund: annual amount needed,
method and date of estimate, interest policy, waived, straight-line estimate), `pack_file` (m2o `directus_files`),
`pack_made_at`.

### Options added to existing fields

`money_approvals.kind`: add `adjust` (§5) and `reopen` (§3.3). Grants: `accountant` and its `adjust` switch (§7),
in code and in whatever field stores manager grants today.

Permissions as the ledger's (ledger §9): only the app's token writes these three collections.

## 9. The year-end pack (package Y.2)

One zip per fiscal year, made on request once the year is closed (a draft pack, marked DRAFT on every page, can be
made before). Files and their sources:

| # | File | What it holds | Source |
|---|---|---|---|
| 00 | `00-cover.pdf` | Community, fiscal year, tier and revenue, who made the pack and when, the rules version, one line per file saying how it was made, the books-check result at the time, and the "prepared from records" statement | This list; `ledger_years`; `pnpm check:books` rules run at pack time |
| 01 | `01-statements.pdf` | The tier's statements, then the other tier's (§6) | `ledger_lines` of the year (no `closing`), `budgets`, `budget_lines`, `finance_funds`, `ledger_years.reserve_notes` |
| 02 | `02-trial-balance-by-fund.csv` | Per fund and account: opening balance, debits, credits, closing, before and after the closing entry | `ledger_lines` |
| 03 | `03-ledger-detail.csv` | Every line of the year: entry id, date, rule, kind, source, memo, fund, account, label, debit, credit, member and unit for 1100/2100 lines, made by, approval | `ledger_lines` joined to `ledger_entries` |
| 04 | `04-assessment-roll.csv` | Every charge that posted in the year by owner and unit: type, due date, amount, waived, fund | L1–L3 entries' `1100` lines joined to `payment_requests`; totals tie to Mvt(4000–4300) less 4150, 4200, 4300 from other rules |
| 05 | `05-owners-aging.csv` | Each owner's open charges at year end, by age bucket and fund | `delinquencyAging` on `payment_requests` as of the year's last day; total ties to Bal(`1100`) (R-L2) |
| 06 | `06-paid-ahead.csv` | Each owner's money paid ahead at year end | `2100` lines by member; ties to Bal(`2100`) |
| 07 | `07-bank-checks.pdf` | Each month's bank check per account, as signed off, with checker and signer | `ledger_bank_checks`, `ledger_periods` |
| 08 | `08-bank-statements/` | The year's statements as uploaded | `bank_statement_imports` files (only where uploaded; the cover lists months without one) |
| 09 | `09-transfers.csv` | Every transfer, bank move and loan done in the year, with proposer, approvers, vote reference, dates | `fund_transfers`, `money_approvals`, `money_approval_decisions`; ties to Mvt(`3100`), Mvt(`1210`, `2210`) |
| 10 | `10-reserve-schedule.csv` | §6.8 | as §6.8 |
| 11 | `11-special-assessments.csv` | §6.9 | as §6.9 |
| 12 | `12-budget.csv` | The adopted budget by fund and line, with adoption date | `budgets`, `budget_lines` |
| 13 | `13-adjusting-entries.csv` | Every adjusting entry with author, approver and dates | `ledger_entries` of kind `adjusting` and their lines |
| 14 | `14-source-documents.csv` | One row per paid expense (vendor, amount, date, receipt file name and link), per deposit (slip), per uploaded report | `payment_expenses` (`receipt`), `payment_deposits`, `hoa_financial_reports`. A list with links, not the files |
| 15 | `15-journal-<year>.csv` | The year's journal file (§11) | `ledger_lines` |
| 16 | `16-books-check.txt` | Every books-check rule with pass or fail at pack time | `core/shared/money/books-check.ts` |

A test (Y.2) ties every file's totals to the trial balance: 02 sums to zero per fund; 04, 05, 06, 09, 10, 11 tie as
the table says; 01 foots to 02.

## 10. Report tier and deadlines (package Y.4)

Shown on Finances (admins and treasurer) and in the year-close screen. Not legal advice; the guide says to confirm
with counsel. Revenue during the year is the adopted budget's income; after the year ends, the ledger's (§6.2).

| | Chapter 718 (condominium) | Chapter 720 (homeowners) |
|---|---|---|
| Tier by total annual revenue | Under $150,000 cash report; $150,000–$299,999 compiled; $300,000–$499,999 reviewed; $500,000 and over audited (s. 718.111(13)) | Same thresholds (s. 720.303(7)); audited at 1,000 parcels or more regardless of revenue |
| Prepared by | 90 days after year end | 90 days after year end |
| To owners (copy, or notice that it is available) | 21 days after it is completed or received, and no later than 180 days after year end | 21 days after it is completed or received, and no later than 120 days after year end |
| Lower level | Majority of all voting interests, before year end, not for consecutive years | Majority of voting interests at a meeting, not for consecutive years |
| Posted online | Within 30 days, when the association has 25 or more units (s. 718.111(12)(g)) | When it has 100 or more parcels (s. 720.303(4)(b)) |
| Tax return | Form 1120-H or 1120, the 15th day of the 4th month after year end (IRS instructions) | Same |

The reminder says how near revenue is to the next threshold (for 1033 Lenox's 28 units: $150,000 is about $446 per
unit per month), and that the board may always choose a higher level.

## 11. The monthly journal file (package Y.5)

One CSV per month (and one per year in the pack), one row per ledger line, so an accountant can load it into
QuickBooks Online or any ledger. No keys, no sync.

Proposed columns, in QuickBooks Online's journal-entry import shape: `JournalNo` (a number per entry, stable),
`JournalDate` (MM/DD/YYYY), `AccountName` (code and label, e.g. `1100 Owners' receivable`), `Debits`, `Credits`,
`Description` (the entry's memo), `Name` (owner name on `1100`/`2100` lines), `Location` or `Class` (the fund's
name). **Not yet confirmed:** Y.5 first reads Intuit's own help pages for the journal-entry import (columns, date
format, whether accounts receivable lines need a customer name, row limits) and writes here what it confirmed and
what it could not. A second file, `journal-<month>-full.csv`, carries every ledger field for ledgers other than
QuickBooks.

Each `JournalNo` balances (debits equal credits), and within it each fund balances; a test checks both, and that the
file opens in a spreadsheet.

## 12. Rules marked "CPA to confirm" (continued from the ledger spec's C1–C12)

| # | Rule | Where |
|---|---|---|
| C13 | Total annual revenue for the tier is `4000`–`4300` less `4900`, special assessments and interest included | §6.2 |
| C14 | In the cash report, money paid ahead is a receipt when it arrives; bank and processing fees are administration; no security class | §6.3 |
| C15 | The balance sheet's total column leaves out due to / due from and loans between funds | §6.4 |
| C16 | The cash flow statement is total-only, indirect, with cash = bank accounts | §6.7 |
| C17 | Chapter 720 associations at $150,000 and over get the same accrual set as condominiums (call O5) | §6.2 |
| C18 | Adjusting entries may not touch bank, clearing, receivable or paid-ahead accounts | §5 |
| C19 | The pack in §9 is what a Florida CPA needs for a compilation, review or audit of a small association | §9 |
