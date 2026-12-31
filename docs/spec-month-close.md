# Spec — month check, close and year-end handoff

Package C.S of `docs/plan-fund-ledger.md`. Written 2026-12-22. Builds on `docs/spec-fund-ledger.md` (the ledger,
its chart and posting rules, cited as "ledger §n" and by rule id L1–L37). Revised 2026-12-22 for plan §7 calls
10 to 13: self-managed year end (§5.1), oversight grants (§7), thresholds as data (§10).

What this spec settles: the monthly bank check (§2), checked, sign-off and lock (§3), the one line on Finances
(§4), adjusting entries and the board's unpaid-bills step (§5), year close and the statements by tier, each line
naming the accounts it sums (§6), the oversight grants that say who may see and do what (§7), the collections
(§8), the year-end pack, each file naming its source (§9), the jurisdiction rules table that holds every
threshold, report name and date (§10), and the monthly journal file (§11). Rules marked **CPA to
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

**Who (call O1 as answered at gate A, now expressed as grants, §7):** the checker holds the **check a month**
grant; by default the treasurer and any manager with the `billing` grant hold it, and the board may give it to
anyone, including an accountant, an adviser or a finance committee. The signer holds the **sign off a month**
grant; by default every board member holds it, the president included (call 13). The person who checked a month
can never sign it off, whatever grants they hold. When only two people hold these grants between them, the
signer must be an officer or board member (call 13), so an outside accountant and an adviser cannot close a
month alone. When the signer recorded or paid an expense in that month, the screen says so before they sign (CAI's
"the person who reconciles does not pay"); it does not block, since small boards may have no one else.

### 3.2 The lock

- No entry may be dated in a signed-off month, by any write site (ledger §2 invariants; L.2 and C.2 test every
  site against a locked month).
- A source row dated in a locked month (a check received on November 28 and recorded on December 3 after
  November is signed off) keeps its real date on the owner's statement, and its entry is dated the first day of
  the earliest open month with `corrects_period` = the locked month (ledger §1 rule 6). Before saving, a form whose
  date falls in a locked month says: "November is signed off. This will be booked on December 1 as a November
  correction."
- A correction to an entry in a locked month (an edit to its source row) is dated the same way: the reversal and the
  new entry both on the first day of the earliest open month, both with `corrects_period`, so no later month counts
  the source twice. A source undone altogether (a void, a return) is reversed on the day of the undoing (ledger G7).
- Writes that come from outside (Stripe webhooks, the bank feed, crons) are never refused for this; they are
  re-dated the same way.
- The only entries dated in a locked month are adjusting entries in a fiscal year that is not closed (§5).

### 3.3 Reopening a month (recommended)

Before the fiscal year closes, a signed-off month (and every later signed-off month) may be reopened by two
people who hold the sign-off grant: one who asks and gives a reason, and a different one who agrees; at least one
of them is an officer or board member. The reopening is logged in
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

- **Who.** Someone holding the **approve adjusting entries** grant (§7) types an entry, or loads a CSV with
  columns `date, fund, account, debit, credit, memo, reference` (one entry per `reference`). The entry waits as a
  `money_approvals` row of kind `adjust` until a different holder of that grant approves it; the person who
  entered an entry can never approve it (call 13), and when only two people hold the grant the approver must be an
  officer or board member. On approval the app writes it (ledger L33): `kind` `adjusting`, `made_by` `accountant`
  when the author holds the accountant grant set (§7.3) and `board` otherwise, `author` the person who typed it,
  `approval` the decision.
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

### 5.1 Unpaid bills at year end, for a community without an accountant (call 10)

An accountant is optional. Expenses post when paid (ledger C6), so a bill received in December and paid in January
would land in the wrong year. A community that keeps its own books gets one guided step to put those bills in the
year they belong to, entered by the board and marked as the board's.

- **When it shows.** On the year-close screen, once December (the year's last month) is checked, before the year
  can close. It is offered to every community; when someone holds the accountant grant set, it says "Your
  accountant may do this instead; ask them first", and it lists any accrual already entered by anyone so a bill is
  not entered twice.
- **Who.** Entered by someone holding **check a month** or **approve adjusting entries** (by default the treasurer);
  approved by a different holder of **approve adjusting entries** or **sign off a month**, at least one of the two an
  officer or board member. The person who entered it never approves it.
- **The questions, in plain words.** "Did any bills arrive for work done or goods received by *December 31* that
  you had not paid by then?" For each bill: who sent it (a vendor from `hoa_vendors`, or a new name), what it was
  for (one of the twelve expense categories), which fund pays it (Operating unless chosen), the amount, the bill's
  date (on or before the year's last day), and the bill itself (optional upload). A "None" answer is recorded too.
  The screen suggests bills it can see: expenses in `draft`, `submitted` or `approved` with a date in the year and
  not paid, and January payments to vendors who were also paid in December; each suggestion must be confirmed.
- **What it posts.** One entry, ledger rule **L37** (new): per bill, Dr the category's expense account, Cr `2000`
  Accounts payable, in the bill's fund, dated the year's last day, `kind` `adjusting`, `made_by` `board`, marked
  "reverse on the first day of next year" (§5), so the January payment posts its expense once (ledger L18) against
  the reversal. Allowed in a signed-off December as any adjusting entry is. **CPA to confirm (C20).**
- **Bills paid later.** Nothing else changes: when the bill is paid, the expense row is recorded as usual. The
  pack lists each accrued bill and, after the next year opens, whether it has been paid.
- **What it does not do.** No prepaid expenses, depreciation, allowance for uncollectible dues or reserve contract
  liability (ASC 606): those stay with an accountant (§5). The pack cover says so (§9).

## 6. Year close and statements (packages C.3, Y.1)

### 6.1 Closing the year

Allowed when all twelve months are signed off and no adjusting entry is waiting for approval. Closing writes the
closing entry (ledger L34) dated the year's last day, writes the reversals marked in §5, and sets the year
`closed`. After it, the trial balance for that year carries only balance-sheet accounts (1000–3000), and the next
year opens from them. A closed year never reopens; a later correction is posted in the open year and, when it
changes an earlier year's fund balance, as an L29-style prior-period line on `3000`.

### 6.2 Which statements, by tier

The tier comes from **total annual revenue** of the fiscal year: the credit balance of accounts `4000` to `4300`,
less `4900`, all funds, before closing (the `revenue_measure` rule, §10). **CPA to confirm (C13):** special
assessments and interest count toward the tier; waivers come off. (Research gap: whether special assessments count
was not confirmed; also a question for counsel.)

The tier, its report name, and whether it needs the cash set or the accrual set come from the jurisdiction rules
table (§10): the `report_tiers` row (and `parcel_override` where there is one) for the community's jurisdiction
and kind, in effect on the year's last day. The app prepares:

| The row's `basis` | The app prepares |
|---|---|
| `cash` | Report of cash receipts and expenditures, by fund (§6.3); reserve schedule (§6.8); special assessments (§6.9) |
| `accrual_fund` | Balance sheet by fund (§6.4); revenues and expenses by fund (§6.5); changes in fund balances (§6.6); cash flows (§6.7); reserve schedule (§6.8); special assessments (§6.9) |

Every pack carries both sets, the tier's set first, because a board may vote a level up without a meeting and the
accountant may want the other. When no row covers the community (a state not yet in the table), the pack carries
both sets, names no tier, and the cover says "No reporting rules for this state yet; ask your accountant which
report the law requires."

The Florida rows (§10.2) set `accrual_fund` from the compiled tier up for Chapter 718, from Rule 61B-22.006. For
Chapter 720 the same basis is set until the CPA answers call O5 (**CPA to confirm, C17**); the row carries that
note, and changing it is a new row, not a release.

Every statement carries, under its title: "Prepared from the association's records. Not compiled, reviewed or
audited." The accountant issues the statements; these are the association's records for them. Account names use
the accountant's labels when set (`ledger_account_labels`). All figures are read from `ledger_lines` of the fiscal
year (all kinds except `closing`), including approved adjusting entries.

Notation below: **Bal(a)** is the balance of account(s) a at a date (debits less credits); **Mvt(a)** the sum of
the year's lines on a; "Cr" figures are shown positive. Columns are one per fund plus a total, unless said.

### 6.3 Report of cash receipts and expenditures (the `cash` basis), by fund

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
| Expenditures, one line per statutory class | Mvt of the 5000-series accounts grouped by the chart's "cash class" (ledger §3): insurance (5000); lawn care (5010); refuse and utilities (5020); building maintenance (5030); professional and management fees (5040, 5050); administration and salaries (5060, 5080); taxes (5070); reserves for capital expenditures and deferred maintenance (5090); recreation (5100); other (5110, 5120). Security has no account and shows as nil |
| Loan money received | −Mvt(`2300`) in entries that move cash, but L39. Shown only when there was a loan, as is the next line |
| Loan principal repaid | Mvt(`2300`) in L39 entries |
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
| **Fund balance** | Bal(`3000`, `3100`, `3200`, `4000`–`4900`, `5000`–`5120`), sign turned; equals the ending line of §6.6 |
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

For an association with no reserve fund, when its jurisdiction rules have a `no_reserves_statement` row (Florida
720: s. 720.303(6), "THE BUDGET OF THE ASSOCIATION DOES NOT PROVIDE FOR FULLY FUNDED RESERVE ACCOUNTS…"), the pack's
statements carry that row's wording in conspicuous type. The full wording is stored in the row, not in code.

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

## 7. Oversight grants (package Y.3; calls 7, 12, 13)

Oversight is a set of grants, not a fixed role. The accountant's seat of the first draft is now one named set of
grants (§7.3).

### 7.1 The grants

| Grant | Plain words on the settings screen | Lets the holder |
|---|---|---|
| `books_view` | See the books | Read the ledger (trial balance by fund, ledger detail, entries with their source rows), every month's bank check, the statements and the year-end pack, budgets, transfers and their approvals, expenses with receipts, uploaded financial reports |
| `month_check` | Check a month | Everything in "see the books", type a bank's statement balance, note an "on the way" item, mark a month checked (§3.1), enter the board's unpaid bills (§5.1) |
| `month_signoff` | Sign off a month | Everything in "see the books", sign off a checked month, ask for or agree to a reopening (§3.3), approve the board's unpaid bills (§5.1) |
| `adjust_approve` | Approve adjusting entries | Everything in "see the books", enter adjusting entries and approve someone else's (§5), edit account labels (`ledger_account_labels`) |
| `transfer_approve` | Approve transfers | Everything in "see the books", approve a transfer, bank move or loan between funds as one of the two seats `money_approvals` needs; the Florida vote and SIRS rules still run first (ledger L20–L22) |

- **Who may hold one.** Any member: a board member, an officer, an owner, a committee member, a manager, an outside
  accountant or bookkeeper invited as a member. A grant is held by a person or by a group (§7.2).
- **Free and unlimited** (call 7). No grant lets anyone record, bill, waive, refund, change settings or send
  anything; those stay with the roles that have them today.
- **Separation of duties, for everyone** (call 13): the person who checked a month never signs it off; the person
  who entered an adjusting entry never approves it; the person who proposed a transfer never approves it (as
  today). When only two people hold the grants a step needs, the second of them must be an officer or board member.
- **Where officer titles live** (settled in L.0). "Officer" is a row in `hoa_board_members` whose `title` is `president`, `vice_president`, `treasurer` or `secretary`; `director` is a board member but not an officer. `boardTitleToActor` in `core/shared/permissions.ts` maps the title to `board_president`, `board_vp`, `board_treasurer`, `board_secretary` or `board_member`; the "second must be an officer" check reads that table, not `hoa_members`, and the actor in `Actor`.
- **Members' private details.** Anyone whose grants are only `books_view`, and every outside accountant, sees
  owners by name, unit and balance (with their charges and payments as amounts and dates) and nothing more: no
  email, phone or mailing address, no payment methods, no full bank or routing numbers, no messages, documents
  other than financial reports, violations or private profile fields, and none of the AI assistant's data. Their
  routes read through a field allow-list, not the member routes. A board member who holds `books_view` keeps
  whatever their board role already shows them.
- **Set on one screen.** Settings → Finance → "Who can see and check the books": a list of people and groups, each
  with the five grants as plain switches. Changes are logged in the Community Ledger (`org_audit_log`).

### 7.2 Committees

A finance committee is a named group that holds grants together: every current member of the group holds the
group's grants. Separation of duties is judged per person, not per group: two members of the same committee may
check and sign off the same month, but one person may not do both.

### 7.3 Named sets

The settings screen offers these as starting points; each is only a set of the grants above.

| Set | Grants | Notes |
|---|---|---|
| **Board member** (default for every board member) | `books_view`, `month_signoff` | The president holds these by default (call 13); the board may change any board member's grants |
| **Treasurer** (default) | `books_view`, `month_check`, `month_signoff`, `adjust_approve` | May check or sign off a month, never both for the same month |
| **Manager with the `billing` grant** (default) | `books_view`, `month_check` | |
| **Accountant** | `books_view`, `adjust_approve`; `month_check` if the board chooses | Replaces the first draft's seat. Adjusting entries it authors are marked `made_by` `accountant`. Private details hidden as in §7.1 |
| **Financial adviser** (an owner or board member the board appoints) | `books_view`; `month_check` if the board chooses | No other board power. An owner adviser sees only name, unit and balance for other owners |
| **Finance committee** | Chosen by the board, usually `books_view` and `month_check` | A group (§7.2) |

The existing `bookkeeper` manager grant keeps its monthly pack and gains `books_view` of the month checks only; it
does not see the ledger unless `books_view` is also given.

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
`closing_entry` (m2o `ledger_entries`), `closed_by`, `closed_at`, `revenue_cents` (§6.2), `tier_rule` (m2o
`jurisdiction_rules`, the `report_tiers` row used), `tier` (the row's tier `code`, copied when the year closes so a
later row cannot change a closed year), `unpaid_bills` (`none`, `entered`, `left_to_accountant`, `not_answered`;
§5.1), `reserve_notes` (json per reserve fund: annual amount needed,
method and date of estimate, interest policy, waived, straight-line estimate), `pack_file` (m2o `directus_files`),
`pack_made_at`.

### Options added to existing fields

`money_approvals.kind`: add `adjust` (§5, §5.1) and `reopen` (§3.3). `ledger_entries.made_by`: add `board`
(ledger §2).

### `oversight_groups`

`organization`, `name` (e.g. "Finance committee"), `purpose`, `created_by`, `created_at`, `ended_at`.

### `oversight_group_members`

`group` (m2o `oversight_groups`), `member` (m2o the member collection), `added_by`, `added_at`, `ended_at`.

### `oversight_grants`

One row per holder per grant: `organization`, `holder_member` (m2o the member collection) or `holder_group` (m2o
`oversight_groups`), exactly one of the two; `grant` (`books_view`, `month_check`, `month_signoff`,
`adjust_approve`, `transfer_approve`); `preset` (the §7.3 set it came from, for display); `given_by`, `given_at`,
`ended_by`, `ended_at`; `note`. Ending a grant sets `ended_at`; rows are not deleted, so who could do what on any
day can be shown. Default rows (§7.3) are written when the ledger is first turned on for a community.

### `jurisdiction_rules`

The rules table of §10. Not per community: one table for the platform.

Permissions: only the app's token writes `ledger_periods`, `ledger_bank_checks` and `ledger_years` (ledger §9).
`oversight_*` rows are written through one settings route by an admin or a board member. `jurisdiction_rules` rows
are written only by HOA Connect staff through a seed script reviewed like code (§10.1); communities read them.

## 9. The year-end pack (package Y.2)

One zip per fiscal year, made on request once the year is closed (a draft pack, marked DRAFT on every page, can be
made before). Files and their sources:

| # | File | What it holds | Source |
|---|---|---|---|
| 00 | `00-cover.pdf` | Community, fiscal year, tier and revenue (with the jurisdiction rule row and its effective date), who made the pack and when, the rules version, one line per file saying how it was made, the books-check result at the time, the "prepared from records" statement, and the year-end accruals line (below) | This list; `ledger_years`; `jurisdiction_rules`; `oversight_grants`; `pnpm check:books` rules run at pack time |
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
| 13 | `13-adjusting-entries.csv` | Every adjusting entry with author, approver, dates and whose it is (`accountant` or `board`), including the board's unpaid bills (L37) and whether each has since been paid | `ledger_entries` of kind `adjusting` and their lines; `payment_expenses` for later payment |
| 14 | `14-source-documents.csv` | One row per paid expense (vendor, amount, date, receipt file name and link), per deposit (slip), per uploaded report | `payment_expenses` (`receipt`), `payment_deposits`, `hoa_financial_reports`. A list with links, not the files |
| 15 | `15-journal-<year>.csv` | The year's journal file (§11) | `ledger_lines` |
| 16 | `16-books-check.txt` | Every books-check rule with pass or fail at pack time | `core/shared/money/books-check.ts` |

**The year-end accruals line (call 10).** The cover says plainly what was and was not accrued, and whether an
accountant reviewed the books, chosen from what the year holds:

| The year holds | The cover says |
|---|---|
| L37 bills entered, no adjusting entry by an accountant | "Unpaid bills at year end: *n* bills, *$x*, entered by the board on *date* and approved by *name*. No accountant reviewed these books. Not accrued: prepaid expenses, depreciation, an allowance for unpaid dues, or reserve assessments received in advance." |
| The board answered "None" | "The board reported no bills unpaid at year end. No accountant reviewed these books. Expenses are recorded when paid; nothing else was accrued." |
| The step was not answered | "No one answered the unpaid-bills question. Expenses are recorded when paid, so bills received but unpaid at year end are not in these statements. No accountant reviewed these books." |
| Adjusting entries by someone holding the accountant set | "Year-end adjusting entries by *name*, accountant (*n* entries, file 13)." plus the board's line above if it also entered L37 bills |

"No accountant reviewed these books" appears whenever no adjusting entry of the year was made by someone holding
the accountant set. File 13 lists L37 entries with the board's mark.

*As built (Y.2, `GET /api/org/ledger/pack?orgId=&year=`):* the cover and statements are text and CSV, not PDF; file 07 is a CSV; file 08 is named on the cover, not copied in; file 13 has no "since paid" column; 16 holds the ledger's R-L rules. See plan §7 call 38.

A test (Y.2) ties every file's totals to the trial balance: 02 sums to zero per fund; 04, 05, 06, 09, 10, 11 tie as
the table says; 01 foots to 02.

## 10. The jurisdiction rules table, and the reminders it drives (packages Y.1, Y.4; call 11)

Report tiers, dollar limits, report names, due dates and the accrual rule are data, not code. They live in one
table keyed by jurisdiction (state) and community kind, each row with an effective date. **Code never contains a
threshold, a report name, a day count or a statute's wording**: the statements (Y.1), the reminders (Y.4) and the
pack cover read the row in effect. A new state or a changed statute is a new row, not a release. Every row below is
marked **confirm with counsel**; the app shows "Not legal advice; confirm with your association's attorney" beside
anything it draws from the table.

### 10.1 The table

Collection `jurisdiction_rules` (§8), seeded by `scripts/seed-jurisdiction-rules.ts` from the data file
`data/jurisdiction-rules.json`; the seed script and the data file are reviewed like code, but the app's code reads
only the collection. Unit tests use their own fixture rows, not Florida's numbers.

| Field | Type | Meaning |
|---|---|---|
| `id` | uuid | |
| `jurisdiction` | string | `US-FL` (ISO 3166-2); `US` for federal rows |
| `community_kind` | string | `condominium`, `hoa`, `cooperative`, or `any`. A community's kind comes from `hoa_organizations.governing_law` (`fl_718` → `US-FL` + `condominium`, `fl_720` → `US-FL` + `hoa`, `fl_719` → `US-FL` + `cooperative`); `jurisdiction` stays in the model for other states |
| `rule` | string | which rule, from the list in §10.2 |
| `effective_from` | date | first fiscal-year end the row applies to |
| `effective_to` | date | the first day the row no longer applies (exclusive), or null while current |
| `data` | json | the rule's values, shaped per `rule` (§10.2) |
| `citation` | string | e.g. `s. 718.111(13), Fla. Stat. (2026)` |
| `source_url` | string | where the text was read |
| `confirmed` | string | `confirm_with_counsel` until an attorney (or, for basis and revenue, a CPA) confirms; then `counsel`, `cpa` |
| `confirmed_by`, `confirmed_on` | string, date | who confirmed and when |
| `note` | text | open questions (C13, C17, O5) |

The row in effect for a year is the one whose `effective_from` ≤ the year's last day < `effective_to` (or
`effective_to` null), for the community's jurisdiction and kind, falling back to kind `any`. A year keeps the row
it closed under (`ledger_years.tier_rule`).

### 10.2 The first rows: Florida, Chapter 718 and Chapter 720

All `effective_from` 2025-07-01 (CS/CS/HB 913 (2025), the latest change found; the 2026 statute text is the source
read), all `confirmed` = confirm with counsel. Dollar amounts are stored in cents; shown here in dollars.

| Rule | `community_kind` | `data` | Citation |
|---|---|---|---|
| `report_tiers` | condominium | `[{code: cash_report, name: "Report of cash receipts and expenditures", from: 0, to: 150000, basis: cash}, {code: compiled, name: "Compiled financial statements", from: 150000, to: 300000, basis: accrual_fund}, {code: reviewed, name: "Reviewed financial statements", from: 300000, to: 500000, basis: accrual_fund}, {code: audited, name: "Audited financial statements", from: 500000, basis: accrual_fund}]` | s. 718.111(13); basis from Rule 61B-22.006 (accrual with fund accounting for compiled, reviewed and audited; cash basis for the cash report, with reserve and special-assessment disclosures) |
| `report_tiers` | hoa | same tiers and names; `basis` as condominium, `note`: "Accrual for 720 not confirmed; CPA to confirm (C17, O5)" | s. 720.303(7) |
| `parcel_override` | hoa | `{min_parcels: 1000, code: audited}` | s. 720.303(7) |
| `revenue_measure` | any | `{accounts: ["4000".."4300"], less: ["4900"], note: "special assessments and interest included; CPA and counsel to confirm (C13)"}` | s. 718.111(13), s. 720.303(7): "total annual revenues" |
| `report_deadlines` | condominium | `{prepare_days: 90, deliver_after_complete_days: 21, deliver_latest_days: 180}` | s. 718.111(13) |
| `report_deadlines` | hoa | `{prepare_days: 90, deliver_after_complete_days: 21, deliver_latest_days: 120}` | s. 720.303(7) |
| `lower_level` | condominium | `{vote: "majority of all voting interests", when: "before the fiscal year ends", consecutive_years: false}` | s. 718.111(13) |
| `lower_level` | hoa | `{vote: "majority of voting interests present at a properly called meeting", consecutive_years: false, petition_higher_pct: 20}` | s. 720.303(7) |
| `website_posting` | condominium | `{min_units: 25, days: 30}` | s. 718.111(12)(g) |
| `website_posting` | hoa | `{min_parcels: 100}` | s. 720.303(4)(b) |
| `no_reserves_statement` | hoa | `{text: "THE BUDGET OF THE ASSOCIATION DOES NOT PROVIDE FOR FULLY FUNDED RESERVE ACCOUNTS…" (full wording copied from the statute when the row is seeded)}` | s. 720.303(6) |
| `tax_return` | any, jurisdiction `US` | `{forms: ["1120-H", "1120"], due: "15th day of the 4th month after year end"}` | IRS Instructions for Form 1120-H |

### 10.3 What the app shows from it

On Finances (people holding `books_view`) and on the year-close screen:

- The tier for the year: its `name`, the revenue that sets it (the adopted budget's income during the year, the
  ledger's after it, §6.2), and how far revenue is from the next row's `from`, as a dollar figure and per unit per
  month. The board may always choose a higher level.
- The dates, computed from the year's last day and the `report_deadlines` row: prepared by, and given to owners
  no later than; once the report is marked received, 21 days (from the row) after that.
- The website-posting reminder when the community's units or parcels reach the row's minimum.
- The tax-return date from the federal row.
- Beside each, the citation and "Not legal advice; confirm with your association's attorney."

A community whose jurisdiction has no rows sees none of this, and the line "No reporting rules for your state
yet."

## 11. The monthly journal file (package Y.5)

One CSV per month (and one per year in the pack), one row per ledger line, so an accountant can load it into
QuickBooks Online or any ledger. No keys, no sync.

**What was confirmed (Y.5, 2026-12-22, from Intuit's own help page "Import journal entries in QuickBooks Online", en-us, updated 8/4/2026; nothing about this project was sent).**

- The file is a CSV. Step 1 of the page lists six items the file must include, named exactly: `Journal No.`, `Journal Date`, `Account Name`, `Journal/Description`, `Debits`, `Credits`. Debits and Credits are separate columns.
- A mapping step ("Map your information") pairs the file's headers with QuickBooks fields by drop-down, so the header text is not fixed; the file uses Intuit's names so the mapping suggests itself.
- For lines on Accounts Payable or Accounts Receivable, the import asks for a name column ("the system will request the Name column"). The page speaks of a vendor and does not say what an Accounts Receivable line takes. The file carries the owner's name in `Name` on `1100` and `2100` lines.
- Account numbers must be turned off in QuickBooks before the import. Subaccounts must be written "Parent: Sub". Accounts new to the file must already exist in the chart of accounts.
- If QuickBooks' "warn if duplicate journal number" preference is on, entries whose numbers already exist fail to upload.
- Class and location tracking must be turned on to import classes and locations.

**What was not confirmed.** The page does not state: which of the six are required; the date format; how a line with both or neither side is read; a row or file limit (a general "common questions" page, seen only as a search snippet and not read, says fewer than 1,000 rows; treat as unconfirmed); the header for class or location; what the sample file holds. So the file is a best fit, not a tested import: dates are `MM/DD/YYYY` (QuickBooks Online's US display order, an assumption); a line has one of `Debits` or `Credits` filled and the other empty; `Class` carries the fund's name; `Account Name` is the chart code and its label (`1100 Owners' receivable`, the accountant's relabelling where they made one), which an accountant maps in the mapping step because QuickBooks wants account numbers off. `Journal No.` is `YYYYMM` and three digits, in date then entry order (for example `202611001`); a month's numbers do not change when later months are added. The year's closing entry is left out of this file (QuickBooks closes its own books) and kept in the full file. A year's file over 1,000 rows should be split by month; the app offers each month. **To confirm by one real import** into a QuickBooks Online test company before an accountant relies on it.

**The files.** `journal-<YYYY-MM>.csv` and `journal-<YYYY>.csv` (QuickBooks shape: `Journal No.`, `Journal Date`, `Account Name`, `Journal/Description`, `Debits`, `Credits`, `Name`, `Class`), and the same with `-full` for every field (rule, kind, source, memo, fund, account, label, debit, credit, owner, unit, made by, entry id; ISO dates). Both open in a spreadsheet (UTF-8 with a byte-order mark; a text cell that begins `=`, `+`, `-` or `@` is written with a leading apostrophe). Served by `GET /api/org/ledger/journal` to anyone who can see the books; owners appear by name and unit only. Code: `core/shared/ledger/pack/journal.ts`.

Each `JournalNo` balances (debits equal credits), and within it each fund balances; a test checks both, and that the
file opens in a spreadsheet.

## 12. Rules marked "CPA to confirm" (continued from the ledger spec's C1–C12)

| # | Rule | Where |
|---|---|---|
| C13 | Total annual revenue for the tier is `4000`–`4300` less `4900`, special assessments and interest included | §6.2 |
| C14 | In the cash report, money paid ahead is a receipt when it arrives; bank and processing fees are administration; no security class | §6.3 |
| C15 | The balance sheet's total column leaves out due to / due from and loans between funds | §6.4 |
| C16 | The cash flow statement is total-only, indirect, with cash = bank accounts | §6.7 |
| C17 | Chapter 720 associations get the same basis per tier as condominiums: the accrual set from the compiled tier up (call O5; held in the 720 `report_tiers` row) | §6.2, §10.2 |
| C18 | Adjusting entries may not touch bank, clearing, receivable or paid-ahead accounts | §5 |
| C19 | The pack in §9 is what a Florida CPA needs for a compilation, review or audit of a small association | §9 |
| C20 | A board without an accountant may accrue its unpaid year-end bills itself (ledger L37: Dr expense, Cr 2000, reversed on the next year's first day), and the pack's cover line in §9 is enough disclosure that no accountant reviewed them | §5.1, §9 |

Separately, every row of the jurisdiction rules table (§10.2) is marked **confirm with counsel**.
