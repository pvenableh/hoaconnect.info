# Spec: a fiscal year built from parts, and sharing past years by month (YP.0)

> Written 2026-12-29 from `main` at `b28700fa`. Spec only: no code, nothing applied. File and line
> facts come from reading the code; nothing was run.
> It replaces Peter's 2026-12-15 rule that a year has one source and nothing is merged within it.
> Texts it replaces are listed in §11.

## 0. In short

- **The month, not the year, has a source.** Each month of a fiscal year is supplied by exactly one
  of: months the board typed, money recorded in HOA Connect, or Past Years bank statements.
- **Finances dates statement money by the day it was at the bank**, not the month it was for. This is
  what stops double counting between sources, and what makes a single month safe to share (§2.2).
- **Sharing runs "through a month".** Shared months are read only. Sharing no longer depends on
  closing the year.
- **One schema change:** a field `past_years.shared_through` (§6).

The case that must work: 1033 Lenox starts its books on 2027-04-01. Its 2027 is bank statements for
January to March, then live books from April.

## 1. What the code does today

| Fact | Where |
|---|---|
| A year with a typed month drops all its recorded rows. A year with any counted recorded row drops its statements | `buildFinances`, `core/shared/reporting/finances.ts:408-420` |
| So 2027 for 1033 would show April onwards only: the first live row hides January to March | `liveYears`, `finances.ts:414` |
| Finances reads a statements year only when it is closed **and** shared, for the board too | `finances.get.ts:113` |
| Owner payments from statements are dated by the month they were for; everything else by bank date | `pastYearFigures`, `core/shared/bank/past-year-figures.ts` |
| Money paid ahead is left out of statement figures. When it is posted into the books it is a credit memo, which Finances also skips. So it is counted nowhere | `past-year-figures.ts`; `core/shared/money/opening.ts:534` |
| Closing is refused for a statement that does not add up, unlabelled rows, or an open adjustment. A month with no statement ("not proved") does not block | `closeProblems`, `core/shared/bank/into-books.ts:402` |
| Reopening a shared year takes it off Finances but leaves it in owners' home history | `finances.get.ts:113` against `sharedFilter`, `core/server/utils/earlier-history.ts:52` |
| The books always start on the first of a month | `isFirstOfMonth`, `opening.ts:265` |
| A draft start date already divides past from live rows | `booksStartFrom`, `core/shared/bank/past-rows.ts:39` |

## 2. Where a month's money comes from

### 2.1 The rule

New pure module `core/shared/finance/month-sources.ts`. For each month, the first that applies:

1. **Typed**: a `month_totals` row that is not set aside.
2. **Recorded**: the month is on or after the books' start.
3. **Bank statements**: the month is before the start and Past Years has records for it.
4. **None**: "No records".

`start` is `booksStartFrom`, so a saved draft is enough.

Details:

- **Has records** means a past bank row dated in the month, or a statement covering it. A covered
  month with no rows is a real $0. An uncovered month with no rows is "No records".
- **Recorded money before the start.** Opening the books dates every fund's opening on the start, so
  `entriesSinceFundOpenings` already removes it. While the start is only a draft, or a fund has no
  opening date, such rows still count today. For those months: shared statements, then recorded
  money, then unshared statements (board only). Whenever an owner sees a month, the board sees the
  same source for it.
- **No start date at all.** Every month from the first counted recorded row to today is recorded. At
  the Records level (expenses off) only months that have a counted row are.
- **After today.** A month that has not begun has no source and is not called a gap.
- **Reference ledgers** (`source: reference_ledger`) never supply Finances, as today.

### 2.2 Nothing counted twice

1. **One source per month.** Entries of the other two sources dated in that month are dropped before
   any total, chart, list or comparison is built.
2. **Every source is dated by cash.** Recorded money by the day it arrived or was paid (as today), a
   typed month from its bank statement (as today), and statement rows **by the bank row's date**
   (new). A row is then in one month only, whatever months it was for.

Why the second is needed: a $480.00 deposit on Dec 28, 2026 for January is dated January today. If
January were typed from its bank statement, the $480.00 would be in neither month. In the other
direction, a January deposit for December would be in both.

What follows from it:

- `pastYearFigures` gains `datedBy: "bank"`, which Finances uses. Its totals then agree with the Past
  Years Summary, which already counts by row date (`yearSummary`).
- **Paid ahead is counted when it arrives**, under "Paid ahead", as live money is. The credit posted
  into the books is a credit memo and stays skipped, so it is counted once.
- An owner's home history does not change: it still shows the month each payment was **for** (§5.4).
- A statements year already shared may show slightly different totals on Finances, because payments
  move to the month they arrived.

### 2.3 Typed over recorded

Typing a month no longer needs the whole year. The page says when typed figures stand in for recorded
ones (§3), with no amount and no difference.

| Action | Rule |
|---|---|
| Type a month that has recorded money | Allowed. The sheet says so first (§3.4) |
| Type a month shared from Past Years | 409: owners are reading it. Shorten the sharing first |
| Type a month that was set aside | 409, as today: choose Use Typed Months |
| Use Recorded Money, Use Typed Months | Now for one month at a time, with a reason. The `set_aside_*` fields are already on each month's row, so no schema change |
| Use Recorded Money for a month before the start | Not offered: remove the typed month instead, and the statements show |
| Start a statements worksheet, upload to it, or load a reference ledger, in a year with typed months | Allowed (refused today) |
| Share a range that includes a typed month | Allowed. Finances shows the typed figures; home history reads the statements |

**Existing typed years change.** A year typed January to March that also has recorded money from April
will now show April too. That is the point of the change. Months the board set aside stay set aside.

### 2.4 Gaps between month-end balances

At each boundary between two months where **at least one side is not recorded money**, compare what the
earlier month ended with to what the later month began with. Two recorded months are the books' own
business and are not compared here.

| Source | Ended with | Began with |
|---|---|---|
| Bank statements | Sum over accounts of `balanceAt(first day of the next month)` | Sum of `balanceAt(first day)` |
| Typed | The closing balance | Closing balance, less money in, plus money out |
| Recorded | `statementTotalNow(opening)` plus counted entries (in less out) to that day | The same, to the day before; on the start date, `statementTotalNow` alone |

- The recorded running balance uses **all** counted recorded entries since the start, including those
  in a month whose typed figures are shown.
- An account counts once it has a statement. If an account with rows has none, that side is unknown.
- A side is also unknown when the books are not open, QuickBooks leads, or the month has no source.
- **Equal:** nothing is shown. **Different:** the gap is shown with both figures. **Unknown:** the
  board is told the two cannot be compared; owners are told nothing.
- At the books' start, the opening's uncleared checks and deposits in transit
  (`statement_lines`) usually explain the gap. When their net equals it to the cent, the line says so.
  Those checks are in neither side's spending, and the line says that too.
- Compared for **all funds only**. With one fund picked there is no gap line, because accounts and
  funds do not match one to one.
- **Owners** see the amounts only if every fund is owner-visible. Otherwise the line gives the date
  and says the balances differ, since a total would reveal a hidden fund.

A gap is information. It changes no figure, blocks nothing and offers no fix.

### 2.5 Months with no records

They are drawn at zero, are named under the chart, and are left out of the budget and of last year's
comparison:

- **Budget:** `BudgetPeriod` gains `{ kind: "months", indexes }`. The budget to date covers only the
  months that have a source.
- **This year and last:** both sides cover only months that have a source in both years.

### 2.6 The period

A year ends at the earliest of: its last day, today, and the end of its last month with a source. So a
typed year still ends at its last typed month, a 2026 shared through June reads January to June for
owners, and 1033's 2027 runs to today once April has begun.

### 2.7 Who sees which statement months

- **Owners:** shared months only (§5).
- **The board:** every statement month, shared or not. Unshared ones are tagged "not shared with
  owners", and their unlabelled money shows as "Not yet labelled", which the reader already does.

Today the board sees only shared years. Without this change a board could not look at January to March
before deciding to share them.

## 3. The words on screen

Everything fits in the existing sections. No new chart, tab or table (Finances views stay simple).

### 3.1 Finances: the source lines

These replace "Entered by the board. Figures only…". One line per run of months, under the numbers:

> **January to March 2027:** from bank statements
> **April to June 2027:** recorded in HOA Connect

| When | Words |
|---|---|
| Typed | "April 2027: entered by the board" |
| Typed over recorded | "April 2027: entered by the board. Money recorded for this month is not counted." |
| Unshared statements (board) | "February to March 2027: from bank statements, not shared with owners" |
| No records | "May 2027: no records" |
| Any month that is not recorded | One line after the list: "Months from bank statements or entered by the board show totals only." |

A year with one source keeps one line. Year picker: one source keeps today's tag ("From bank
statements", "Entered by the board"); more than one reads **"2027 · More than one source"**.

### 3.2 Finances: gaps

Under the source lines, in the warning colour with an icon, never colour alone:

| When | Words |
|---|---|
| Different | "The balances do not match between March and April 2027. March ended with $56,000.00 and April began with $55,250.00, a difference of $750.00." |
| Explained at the start | The same, then: "Checks and deposits that had not reached the bank by March 31 account for it. They are in neither month's figures." |
| Owner, a fund hidden | "The balances do not match between March and April 2027. The board can tell you more." |
| Unknown (board) | "March and April 2027 can't be compared: no statement gives March's closing balance." |

The last part names the real reason: "the books are not open yet", "QuickBooks holds the books".

### 3.3 Finances: the other sections

- **Where it went, by vendor:** recorded months only, plus one row **"January to March, totals only"**
  so the rows still add up to money out. No row links from it.
- **A tapped category:** the recorded lines, then one line per other month: "February 2027, total
  only".
- **Where it came from:** when any month in the period is not recorded, the board also gets one Fees
  figure, because statements and typed months do not separate fee types.
- **This year and last:** "Compares January to June, the months both years have." Bars are striped when
  any month behind them is not recorded: "Striped bars include months from bank statements or entered
  by the board."
- **Opening note** ("Money before Apr 1, 2027 is in the opening balance."): only when the months
  before that date have no source.
- **"Nothing from before then is shown":** only when the whole period is before the start and has no
  source.
- **Bank rows with no category** and the **QuickBooks line:** about the recorded months only, and
  absent when the period has none.
- **CSV:** a "Source" row for each month and a "Balance difference" row for each gap, in the same words.

### 3.4 The month sheet

| When | Words |
|---|---|
| The month has recorded money | "April 2027 has recorded money. Finances will show what you type here instead." |
| Shared from Past Years | "January 2027 is shared with owners from Past Years. Shorten the sharing there before you type it." |
| Set aside | "April 2027 uses recorded money. To use the typed figures again, choose Use Typed Months." |
| Before the start, with statements | "Past Years has bank statements for February 2027. Finances will show what you type here instead." |

### 3.5 Past Years, Owners part

State line, then a month picker and one button.

| State | Words |
|---|---|
| Not shared | "Not shared. Owners do not see any of 2027." |
| Shared in part | "Owners see January to February 2027. Shared Mar 4, 2027 by Pat Lee." |
| All shared | "Owners see all of 2026. Shared Mar 4, 2027 by Pat Lee." |
| The year crosses the start, all shared | "Owners see January to March 2027, every month before your books start." |

Picker: **"Share through"**, listing months from the first with records to the last that is ready.
The first month that is not ready is shown disabled with its reason, and nothing after it is listed.

| Button | When |
|---|---|
| **Share Through February** | Not shared yet |
| **Extend to March** | A later month is picked |
| **Shorten to January** | An earlier month is picked |
| **Unshare** | Always, while shared: takes the whole year back |

Why a month is not ready:

- "March 2027 has not ended."
- "March 2027 has 4 rows not labelled yet." (links to those rows)
- "March 2027: the statement for Checking ••5129 does not add up."

A month with no statement can be shared, as such a year can be closed today. The dialog adds: "No
statement covers February for Savings ••5872."

Dialogs:

- **Share or extend.** "Share January to February 2027 with owners?" · "Each owner sees their own
  home's months on My account, for the time they owned it. Finances shows these months too, if owners
  can see Finances. Nothing is sent. These months become read only. You can add later months at any
  time." With "Owners can see Finances" off, the second sentence is: "Finances is not shown to owners
  in this community."
- **Shorten.** "Take February 2027 back from owners?" · "Owners will see January 2027 only. February
  can be changed again. Owners' notes stay here."

### 3.6 Past Years, rows and closing

- On a row, statement or rate in a shared month: **"January 2027 is shared with owners, so it is read
  only. Shorten the sharing to change it."**
- Close Year dialog adds: "Closing does not share the year."
- Reopen dialog adds, when months are shared: "Owners still see January to March. Those months stay
  read only until you shorten the sharing."

### 3.7 An owner's home history

- Heading of a part year: **"2027, through February"**.
- Foot: "Through February: short by $480.00" (also "paid in full", "paid $20.00 more than owed").
- Below it: "Payments that reached the bank after February 28, 2027 are not shown yet."
- "No balance was carried into your account from this year" appears only once every month before the
  start is shared. Until then the line is left out.

## 4. Sharing by month

### 4.1 The rules

- A shared range is **consecutive months from the year's first month with records**. For sharing,
  that is the first month with a past bank row dated in it.
- **Extend** any time, by one month or several. **Shorten** only from the end. To change the first
  month, unshare.
- Every month in the range must be **ready**: it has ended (the community's date), is before the
  books' start, and has no statement that does not add up. Later months can be in any state.
  Rows not labelled do not stop it (2026-12-30): they are a warning before sharing, "March has 4 rows
  not labelled yet. Owners see them as Not yet labelled." Closing a year and posting into the books
  still need every row labelled.
- The existing check that every owner has a start date applies to every share and extension.
- An open adjustment does not block sharing. It moves money between funds and changes no month.
- A quiet month inside the range is shared as it is ("No records" if nothing covers it).

One uploaded file can cover many months. If it does not add up, every month it covers is not ready.
That matches how closing reads it.

**Can part of a year be shared before the year ends? Yes.** Each month needs only to have ended.
January 2027 can be shared in February 2027, with the books not open yet: a draft start date is enough.

**Closing is no longer required to share.** Closing means the board is done with the year. Sharing
means owners can read these months. A closed year can be unshared, and a shared year can be open.

### 4.2 What protects a shared month

The server refuses (409 `month_shared`) any write that would change a shared month, with one
exception (2026-12-30, docs/plan-past-years-shared-unlabelled.md): **a row with no confirmed line may
be labelled, once**, by whoever may label, while its year is not closed. After that it is read only,
Clear Label included. A helper still suggests nothing there, the assistant is not shown those rows,
and "Not explained yet" is refused (422 `shared_unexplained`) so the one label is not spent on it.
Each such label writes a board-only Community Ledger line, `past_row_labelled_after_sharing`: who,
when, the row's date and amount, what it became. The row shows "Labelled after sharing, <date>, by
<name>", from `confirmed_at` and `confirmed_by` against the year's `shared_at`; extending or
shortening moves `shared_at`, so earlier marks go and the ledger line is the lasting record. A row
with a confirmed line, "Not explained yet" included, is changed only by shortening. The screen hides
the control, but the route decides. One helper, `lockedMonthsOf(yearRow, startMonth, start)`, gives
every month from the fiscal year's first day through `shared_through`. That includes months before
the first with records, so an upload cannot add a new first month without the board's check.

| Write | Today refuses | Becomes |
|---|---|---|
| Label, bulk label, confirm, Not ours (`labelRows`) | Row's year closed | Or row's month shared and the row has a confirmed line |
| Suggest (a helper) | Row's year closed | Or row's month shared |
| The other side of a transfer (`labelRows`, `clearRows`) | Skipped if its year is closed | A labelled side in a shared month keeps its label; a side with no line may be labelled, its one label |
| Clear labels (`clearRows`) | Year closed | Or month shared |
| Upload a statement (`refusedYears`) | A **new** row falls in a closed year | Or in a shared month. Rows already stored do not count, so an April download of January to March still loads after January is shared |
| Remove a statement (`imports/[id].delete`) | Labelled rows in a closed year | Or **any** row in a shared month |
| Join two accounts (`accounts/[id]/same-as`) | No check | Refused only when a matched pair's dates are in different months and one is shared. Otherwise no figure changes |
| Past rates (`savePastRates`) | A change reaching any month up to the last closed year | Also when it changes what any home owed in a shared month: compare `owedTable` for the shared months before and after |
| Owed amounts typed by hand (`overrides`) | Year closed | Or a changed month is shared |
| First-day fund and owed figures, old records | Year closed | Unchanged: owners see neither |
| Assistant review | Year closed | Rows in shared months are left out |
| Typing a month | Year shared | §2.3 |
| Moving the draft start date to or before a shared month | No check | 409: "January to March 2027 are shared from Past Years. Take them back first." |

**Three things can still reach a shared month:**

1. **The bank feed.** A sync can add, change or remove a row dated before the start. It cannot be
   refused. The Owners part then says: "A bank row dated Jan 14 changed after January was shared." The
   money shows as "Not yet labelled". A new row takes its one label as it is; a labelled row whose
   amount changed is relabelled by shortening and sharing again.
2. **A row from before the range, for a shared month.** A December 2026 deposit for January can still
   be labelled if December is open. Finances does not change, because the row is dated December. The
   owner's January does, and shows the existing "Updated Mar 4".
3. **A typed month inside the range.** It has its own protection: a reason and a Community Ledger line.

### 4.3 Reopening and closing

- **Reopening does not unshare and does not unlock.** Owners see no change. Months after the shared
  range can be edited; shared months stay read only until the board shortens.
- This also ends today's mismatch, where a reopened year leaves Finances but stays in home history.
- **Shortening does not reopen.** In a closed year the months taken back are still read only until an
  admin reopens it.
- Who may do what is unchanged: share, extend, shorten and unshare are `canUpload` (admin, Treasurer,
  Secretary); reopening is an admin's.

### 4.4 The write

`POST /api/org/past-books/years/[year]/share` with `{ orgId, through: "2027-02", was: null }`.

- `was` is the range the person was looking at. If it has changed since, 409: "Someone just changed
  what owners see. Look again."
- One route does share, extend and shorten. `unshare` stays as it is.
- Without `through`, a reference ledger is shared whole, as today. A statements year is refused (400).
- Each write sets `shared_at` and `shared_by` to now. `shared_at` drives the "Updated" word, so it has
  to follow an extension, or newly added months would all read as updated.
- Community Ledger, board only, existing event types: `past_year_shared` for share and extend,
  `past_year_unshared` for shorten and unshare. The payload gains `through` and `was`. Summaries:
  "January to February 2027 in Past Years shared with owners by Pat Lee." · "March 2027 in Past Years
  added for owners by Pat Lee." · "February 2027 in Past Years taken back from owners by Pat Lee."
- Nothing is sent: no email, bell or notice.

## 5. Every read that assumes one source, or a whole shared year

### 5.1 Finances

| Where | Assumes | Change |
|---|---|---|
| `buildFinances` `typedYears`, `liveYears`, `pastUsed` | One source per year | One source per month (§2.1) |
| `buildFinances` `fromStatements`, `totalsOnly` | The whole year has no detail | True only when the period has no recorded month |
| `buildFinances` `isTyped`, period, `typedMonths` | Typed year ends at its last typed month | §2.6. `typedMonths` lists the typed months in any year |
| `buildFinances` `lastYearTyped` | Last year is all typed or not | Months both years have (§2.5) |
| `buildFinances` `openings`, `atBankNoCategory`, `quickbooksLeads`, `byVendor`, `lines`, fee types | Whole-year switches | §3.3 |
| `yearSourceTag`, and `pastYears`, `typedYears` in the answer | One tag per year | `yearSources: Record<year, source[]>`; each `months[]` item gains `source`, `overRecorded`, `ownersSee`; new `gaps[]` |
| `recordedExpenseYears` | Recorded by year | By month |
| `finances.get.ts:113` | Closed and shared | Owners: shared, with `shared_through`. Board: every statements year. No test on `state` |
| `finances.get.ts` `sharedPastYears` | Whole years, dated by month paid for | Cut to visible months, dated by bank date; also reads accounts and `bank_statement_imports` for balances |
| `finances.get.ts` `beforeStart` | The year is a past year or typed | The period has no source |
| `pastYearFigures` | `for_months`; leaves out paid ahead | `datedBy: "bank"` (§2.2) |
| `core/shared/finance/budget.ts` `BudgetPeriod` | A run of months from the first | Gains a list of months |
| `finances-csv.ts`, `finances/index.vue`, `YearCompare.vue`, `WhereItWent.vue`, `ExpenseList.vue` | The tags above | §3 |

Cost: the second Directus request already exists. It runs for the board whenever a statements year
exists, instead of only when one is shared. It gains two small specs; no extra request.

### 5.2 Typed months

| Where | Change |
|---|---|
| `YearFacts`, `typingRefusal`, `switchRefusal` (`month-totals.ts`) | `MonthFacts`, by month (§2.3) |
| `readMonthContext` (`core/server/utils/month-totals.ts:49`) | Shared months from `shared_through`; no test on `state` |
| `month-totals/source.post.ts` | Takes `month`, not `year`; updates one row |
| `month-totals/index.get.ts`, `MonthSheet.vue` | Facts by month; words in §3.4 |
| `buildMonthTotalsEntry`, kind `source` | Names the month. Old lines keep their words |

### 5.3 Vendors

| Where | Change |
|---|---|
| `vendor-expenses.ts` `typedYears`, `vendor-page.ts` `ownerEntries` | Leave out expenses paid in a **typed month**, not a typed year |
| `vendors/[id]/expenses.get.ts`, `finances/vendors/[id].vue` | The board's line: "Finances is showing typed figures for March 2027, so that month's expenses are not in it." |

### 5.4 Past Years and home history

| Where | Assumes | Change |
|---|---|---|
| `isShared`, `sharedFilter` (`earlier-history.ts`) | A shared year is shared whole | Keep them for "any of it is shared"; add `sharedMonthsOf(year)` |
| `historiesFrom` | Every month before the start | Only shared months, from the first with records |
| `earlierHistory` (pure) | Payments from any date | Gains `through`: a payment dated after the shared range is left out, even when it was for a shared month |
| `earlierHistory` foot, carried words, heading | The whole year | §3.7 |
| `ownerHistory` first read | – | One more spec per shared year, in the same batch: its earliest past row date |
| `previewHistory` | Shows the whole year | Takes `through`, so the board can preview a range before sharing it |
| `setShared`, `ownersPart` | Closed first, whole year, no typed months | §4 |
| `leaveNote` | A year is visible or not | Unchanged: it asks `ownerHistory` |
| `yearRefusal` `typed_totals`, `refusedYears`, `loadReference` | A typed year takes no statements or reference rows | The typed checks go. A year with another **past** source is still refused |
| `closedThroughOf`, `Rates.vue` | A year is closed or open | Plus shared months (§4.2) |
| `labelRows`, `clearRows`, `prepareReview`, `imports/[id].delete`, `past-report.ts` (hand-typed owed), `same-as` | Year closed | §4.2 |
| `past-books/years/index.get.ts`, `years/[year]/index.get.ts` | – | Answer `sharedThrough` and the locked months, so the screens can say so |

### 5.5 Read and left alone

- **Past Years Summary, grid, fund figures, close checks, Into the books, PDF and CSV:** board only, and
  about the whole worksheet year whatever is shared.
- **Bookkeeper's pack, books check, statements, balances, notices, aging:** read neither typed nor
  shared months.
- **Budget started from last year's spending:** recorded money only, as now.
- **Ask and search:** past years are not indexed. A typed month's statement is never indexed.
- **Export:** `past_years` and `month_totals` stay in the full copy only.
- **Owners at the Records level:** Finances still appears for them only once a month is typed. Shared
  statement months alone do not turn it on.

## 6. The schema change (applied 2026-12-29, YP.4)

| Collection | Field | Type | Null | Default | Note on the field |
|---|---|---|---|---|---|
| `past_years` | `shared_through` | `string`, max length 7 | yes | `null` | "The last month owners see, YYYY-MM. Empty on a shared year: all of it." |

- One field on one existing collection. No relation, no permission row: `past_years` is server token
  only.
- **Years already shared:** no row is written. `shared_at` set, `unshared_at` empty and
  `shared_through` null means every month before the books' start, which is what owners see today.
  They become read only by the shared rule as well as by being closed. The first time the board
  extends or shortens one, the month is written.
- **Reference ledgers** keep null and are shared whole.
- **Unshare** sets `unshared_at` and leaves `shared_through`; it means nothing while unshared. Sharing
  again always writes it.
- A `shared_through` on or after the books' start is read as the last month before it.
- The script is a dry run by default. It also lists any year that is **shared but not closed**. Such a
  year is missing from Finances today and would come back; its unlabelled money would show as "Not yet
  labelled". Only test data is expected. If a real community is listed, stop.
- After the apply: update `scripts/lib/past-books-fields.ts` and `core/types/directus.ts`, then run
  `pnpm snapshot:layout`, or batched reads drop the field.

Everything else fits what is stored. "Set aside" is already per month, and balances come from
`month_totals.closing_balance`, `bank_statement_imports` and `books_openings`.

## 7. The driving case, as a test

Fiscal year January to December, books start 2027-04-01, all funds visible, today 2027-04-30.

| Month | Source | In | Out | Ended with |
|---|---|---|---|---|
| (Jan 1) | Statements | | | $41,000.00 |
| January | Statements | $14,000.00 | $9,000.00 | $46,000.00 |
| February | Statements | $14,000.00 | $8,500.00 | $51,500.00 |
| March | Statements | $14,500.00 | $10,000.00 | $56,000.00 |
| April | Recorded | $14,000.00 | $9,250.00 | |

March's money in includes $500.00 paid ahead for April. The books open at $55,250.00, because a
$750.00 check had not cleared.

- Year to date: in **$56,500.00**, out **$36,750.00**, net **$19,750.00**. The $500.00 is in once, in
  March; its posted credit adds nothing in April.
- One gap, March to April, $750.00, explained by the uncleared check.
- A $480.00 deposit dated Dec 28, 2026 for January is in 2026 and not in 2027. The owner's history
  shows it under January.
- Shared through February, an owner's Finances for 2027 is January and February from statements, March
  "No records" and April recorded: in $42,000.00, out $26,750.00. No March to April gap line.
- Typing March replaces the statement figures for March only. Typing April replaces the recorded ones,
  and the page says so.

## 8. Tests owed

1. §7, line by line, for the board and for an owner, plus the same year with a July fiscal start.
2. Each order of §2.1, including a draft start with recorded money before it.
3. For any mix of sources: the sum of the twelve months equals the year, and by category and by vendor
   (with its "totals only" row) each equal money out.
4. A row paid in one month for another, on each side of a source change, is counted exactly once.
5. Gaps: equal, different, explained, unknown for each reason, one fund picked, an owner with a hidden
   fund (the amount appears nowhere in the JSON).
6. Budget and last year skip months with no records.
7. Share: unlabelled row, red statement, month not ended, month on or after the start, owner with no
   start date, stale `was`. Extend by two. Shorten. Shorten past the first month is refused.
8. Each row of §4.2, once in a shared month and once in the month after it.
9. A partly shared year: a row, payment, owed amount or total from an unshared month appears nowhere in
   either owner answer.
10. Reopen a shared year: owners' answers are identical before and after, and a shared month still
    refuses a label.
11. A year shared before the field existed (`shared_through` null) shows owners the same months as now.
12. "Owners can see Finances" off: Finances is 403 and the shared months still show in home history.

## 9. Packages

One after another, one commit each, own tests and eslint on touched files. The full suite and typecheck
run once, in YP.7. Local `main`, never pushed. YP.1 to YP.3 need no schema. Nothing touches 1033 Lenox,
and nothing emails anyone. Walks use the test community.

| # | Model | Package | Done when |
|---|---|---|---|
| YP.1 | Opus | **The reader.** `month-sources.ts`, gaps, `pastYearFigures` by bank date, `buildFinances`, the route, `BudgetPeriod` by months. Shared years still read whole. The old answer fields stay until YP.3 | Tests 1 to 6 pass at the reader and the route (whole-year sharing in place of partial); existing Finances tests pass, or each changed expectation is named with its reason |
| YP.2 | Sonnet | **Typed months by month.** §2.3, §5.2, §5.3, and the typed checks leave Past Years (§5.4) | A year holds a typed, a recorded and a statements month at once; each refusal in §2.3 is tested; the vendor page drops only the typed month |
| YP.3 | Sonnet | **The page.** §3.1 to §3.4, the CSV, chart 3; old answer fields removed | Walked with a mixed year as admin and owner, at 375 and 1280, light and dark; the CSV says what the page says |
| YP.4 | Sonnet | **The schema script**, dry run, with its test. **Stops for Peter**, who says yes in that session; then apply, types and layout snapshot | A dry run after the apply reports no changes |
| YP.5 | Opus | **Sharing by month, server.** §4, §5.4, the owner answers on both pages | Tests 7 to 12 pass. Needs YP.4 applied |
| YP.6 | Sonnet | **Sharing by month, screens.** §3.5 to §3.7 | Share January, extend to February, shorten to January, walked as the Treasurer; an owner's Finances and My account checked at each step |
| YP.7 | Opus | **Review.** Owner answers read for leaks, every write of §4.2 against the code, full suite, typecheck, lint, `check:books`; the texts in §11 updated | All clean; `check:books` reads the same before and after |

If work stops after YP.3, it is still whole: 1033's 2027 works for the board, and sharing stays by year.

## 10. Choices taken, for Peter

Each is the recommendation, already written into the spec. Peter confirmed 1 to 3 on 2026-12-29; 4 to 10 stand as written unless he says otherwise.

1. **Statement money is dated by the day it reached the bank** on Finances, not the month it was for.
   This replaces the rule in `plan-finance-dashboard.md` §5 and may move small amounts in years already
   shared. Needed so nothing is counted twice.
2. **The board sees statement months before they are shared**, tagged. The other way is to keep showing
   the board only what owners see.
3. **Sharing no longer needs the year closed.** Ready months are enough.
4. **Reopening does not take months back or unlock them.** The other way is that reopening unshares.
5. **A shared month cannot be typed over** until the sharing is shortened.
6. **A month with no bank statement can be shared**, with a warning. Closing a year allows it too.
7. **Owners see the size of a gap** only when no fund is hidden from them.
8. **Home history leaves out a late payment** that arrived after the shared months, and says so. The
   other way shows money from a month the board has not shared.
9. **Reference ledgers are still shared whole.** They have no readiness check by month.
10. **No reason is asked for shortening**, as for Unshare today. The Community Ledger records who and when.

### Taken by the run

YP.1 (2026-12-29):

11. **At the Records level a month needs a counted row to be recorded, with or without a start date.**
    Otherwise a typed year in a community that once opened its books would run on to today at $0.
12. **A year in which no month has a source keeps its calendar:** it runs to today (or its last day) and
    its budget to date is shown. Otherwise a new community's budget would vanish until its first row.
    A single picked month with no records has no budget.
13. **Which gaps are listed.** Each month of the period is compared with the month before it, so the year's
    first month is compared with last year's last. A picked month is compared at both its ends. A month
    with no records is compared only after a month that has some, and before a later one that year:
    nothing is "missing" before the first records. Two months with no records are not compared.
14. **A gap is "explained" only where the later month is the recorded start month.** Typed April against
    March statements compares two bank balances, so uncleared checks say nothing about it.
15. **The opening note** is left out when any typed or statements month of the period is before the fund's
    opening. A fund opened mid-year, after recorded months, still gets its note.
16. **"Typed over recorded" is told to an owner** only when some of the recorded money is in a fund they see.
17. **A month not begun** answers `source: null`, apart from `"none"` ("No records").
18. **`bank_accounts` is not read for the balances:** the accounts are the ones the rows and statements name.
    The opening's posted statement adjustments are read in the first request, as a year may have typed and
    recorded months and no statements.

YP.2 (2026-12-29):

19. **Recorded money is money in as well as out**, counted as Finances counts it. A month with only dues
    received says so before it is typed, and can be switched to recorded money.
20. **Use Recorded Money is refused for a month with no recorded money**, as well as before the start:
    remove the typed figures instead.
21. **A month already typed stays editable inside a shared range** (§4.2, third case). A set-aside month
    that is shared says to shorten the sharing first, for typing and for Use Typed Months.
22. **Until `shared_through` exists, a shared statements year shares every month before the start,**
    closed or not (`sharedMonthsOf`). YP.5 narrows it.
23. **The vendor page names only the typed months that hold a paid expense on that page.**
24. **The month sheet's words (§3.4) went in with YP.2,** since the sheet had to change with the routes.

YP.3 (2026-12-29):

25. **A period wholly recorded in HOA Connect has no source lines,** as before. The CSV still has a
    "Source" row for each month.
26. **Months with no records are named in the source lines** (§3.1), not a second time under the chart.
27. **The line above the chart** reads "Year to date" unless the next month has begun and has no records;
    then "Through March". It replaces "Through the last month typed".
28. **"Compares …" is said only when the comparison covers fewer months than the period.** It replaces the
    line about the months typed for last year.
29. **Covered online payment fees are a By vendor row, "Online payment fees",** with no link, so the rows
    add up to money out.

YP.5 (2026-12-29):

30. **A share sends `through` and `was`,** the last month the person saw shared (null: none). `was` is
    held to strictly: any other value is 409 `sharing_changed`, even when the result would be the same.
31. **Shortening asks for no readiness,** so a shared month the bank changed can always be taken back.
    Only sharing and extending check the months, from the first one.
32. **A month is not shortened past the first with bank rows:** that is Unshare, and the answer says so.
33. **A wholly shared year also holds back later payments,** when the month they reached the bank in is
    not shared in the next year. The page says "Payments that reached the bank after December 31, 2026
    are not shown yet." A year shared before `shared_through` existed keeps showing them.
34. **A part year does not say "No balance was carried into your account":** its later months may.
35. **What the feed changed** (§4.2) is a row brought in or removed after the sharing, or one whose labels
    no longer cover it. The row's own "last updated" is not used: a note or a match would trip it.
36. **The shared refusal comes before the closed one,** since reopening alone would not open the month.
37. **A past rate's title counts as a change,** since owners read it. The sheet answers `sharedMonths`.
38. **A shared reference ledger also stops the start date moving to or before its months.** Moving the
    start later on a year shared whole first writes the last month owners saw into `shared_through`, so
    no month is shared without a check.
39. **Balances for an owner's gaps are still worked out from every row.** Cutting them would show false
    gaps; a gap is only answered between two months the owner can read.

YP.6 (2026-12-29):

40. **The picker starts on the month owners see now;** not shared, on the last month that is ready.
41. **The read-only sentence (§3.6) is said once above the year, and on a shared row when it is opened**
    (View), not repeated on every row. Shared rows cannot be ticked for bulk labelling.
42. **In a closed year the Shorten dialog says the months stay read only until an admin reopens it,**
    in place of "can be changed again".
43. **A statement whose dates reach a shared month shows the sentence in place of Remove,** and a rate
    starting on or before one shows it in place of Edit. The routes still decide.

YP.7 (2026-12-29):

44. **An owner never sees covered online payment fees apart.** The By vendor row of choice 29 is the
    board's; an owner has the amount inside "No vendor yet", so the rows still add up to money out.
45. **The fiscal year's first month cannot change while a past year is shared** (409 `year_shared`): it
    decides which months a shared year holds, so moving it would show owners months nobody shared.

## 11. Texts this replaces

Updated in YP.7, 2026-12-29.

| Text | What changes |
|---|---|
| `spec-finance-dashboard.md` §6.2, §6.3 | One source for a year; the typed year's tags and period |
| `spec-finance-dashboard.md` §6.6 | A vendor's page while a **month** is typed |
| `spec-past-books.md` §7.5 | `pastYearFigures` dated by `for_months`, paid ahead left out |
| `spec-past-books.md` §8.4 | One source per year. Still true between statements and a reference ledger |
| `spec-past-books.md` §9, §10 | Sharing needs a closed year; what reopening does |
| `plan-finance-dashboard.md` §5, §5b | "Counted in the year it was for"; "One source per year" |
