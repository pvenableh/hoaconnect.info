# Spec — Finances: category spending by month (FD.0)

> Package FD.0 of [plan-finance-dashboard.md](plan-finance-dashboard.md). Written 2026-12-12 from this
> branch (`cc149849`) and, read only, `docs/spec-payments-desk.md` on `payments-easy` (`cdb522c3`).
> Mockup: [spec-finance-dashboard-mockup.html](spec-finance-dashboard-mockup.html) (375 and 1280, light and dark).
> **The guard (plan §1):** the page shows what happened, by category and by month. Nothing else.

## 1. Where the page sits

**Today.** The Money app (`core/shared/nav/registry.ts`, `NAV_APPS`) has three groups: *Coming in*,
*Going out*, *Books*. The hub entry `payments` (`/admin/payments`, needs `money:read` and one of
`payments`·`expenses`·`financial_reports`) opens `app/pages/[slug]/admin/payments/index.vue`, whose
`AppTabLine` reads **Overview · Charges · Recurring · Reports**. That *Reports tab* is the computed
report (`Payment/FinancialsReport.vue` under `PaymentBooksCheck`). The *Reports pill* in Books
(`financial-reports-admin`, `/admin/financial-reports`) is different: uploaded PDFs. Owners see those
PDFs as **Financials** (`financials`, `/financials`).

**Finances goes in Books, as its own page, first in the group.** One page at
`app/pages/[slug]/finances/index.vue` for everyone (like `/ledger` and `/approvals`), with two registry rows:

| id | layout | group | needs |
|---|---|---|---|
| `finances-admin` | admin pill row (`section: "payments"`) | `books`, before Bank | `cap("money:read")`, `mod("expenses")` |
| `finances` | member list (after `pay`, before `financials`) | `books` | `mod("expenses")`; the server answers 403 to an owner when `owners_see_finances` is false, and the nav hides it (FD.3 reads the flag where member nav already reads module toggles) |

FD.3's only edit outside its page: one line in the Reports tab, "By category and month → Finances".

**After payments-easy 4.3 lands** (`spec-payments-desk.md` §5.1, §5.6, D-33). 4.3 changes **no
registry row**. It changes the hub page's tab line to **Collections · Charges · Recurring · Reports**
(Collections replaces Overview and is the default), and moves the "Income vs expenses" card and
Recent activity into the Reports tab, now reading **this fiscal year** from allocations
(`summariseMoney`, with a year picker). Finances is unaffected as a pill: it stays in Books and never
becomes a tab of the payments page. The FD.3 link sits in the Reports tab directly under 4.3's
Income vs expenses card. FD.3 runs after 4.3 merges (both edit `admin/payments/index.vue`; 4.11 edits
`FinancialsReport.vue`), so its link is a rebase of one line, not a merge of two designs.

## 2. The rules (FD.2 writes its tests from this)

Build on `core/shared/reporting/ledger.ts`. Every figure is `LedgerEntry[]` → `summarize`,
`monthlySeries`, `byCategory`. Cents through `toAmount`/`round2` as the module does.

**Money in.** `incomeEntriesFromAllocations(allocations, requestTypes)` over `payment_allocations`
(`AllocKind = "payment" | "credit" | "credit_applied" | "refund"`, `core/shared/funds/allocate.ts:54`):

- Counted: `payment`, `credit` (money with no charge: paid ahead or over), `refund` (negative; it nets
  the month it happened, in its charge's type). Skipped: `credit_applied` (moves credit already
  counted onto a charge; adds no cash).
- **Credit memos** are skipped by `underCreditMemo(a)` → `isCreditMemo(a.transaction)`
  (`core/shared/funds/balances.ts:73`): the allocation's `transaction` must be read **with `method`**,
  or a memo counts. QuickBooks-mirrored memos carry `method: "credit_memo"` too (`quickbooks/mirror.ts`).
- **The owner's processing fee** is never income because it is never allocated: books rule 1
  (`books-check.ts`, `heldByPayment`) holds Σ allocations + fee kept = amount − refunded, and rule 5
  catches a `credit` row equal to `convenience_fee`. The finances reader reads no transaction amount.
- **Date:** `payment_allocations.date`, as a calendar day. Rows with no date or a zero amount are dropped.
- **Category:** the charge's `payment_requests.request_type` (the `requestTypes` map, charge id → type);
  no charge → `"credit"`. Display: `monthly_dues` Dues · `assessment` Assessments · `late_fee`,
  `interest`, `collection_cost` Fees (owners: one figure; board: apart) · `balance_forward` Past
  balances · `credit` Paid ahead · `other` Other.

**Money out.** `payment_expenses` with `status === "paid"` only (not `isCountedExpense`, which adds
`submitted` and `approved`). **Date: `paid_date ?? expense_date`**, passed to
`expenseEntriesFromExpenses` as `expense_date` exactly as books rule 4 does (`books-check.ts:346`);
the adapter's own fallback (`expense_date || date_created`) is not the rule. Category `category || "other"`;
fund `fund` (null = Operating). Void, rejected and draft are out by status.

**Transfers are neither.** All funds: `transferEntriesForFund(…, "")` returns none by construction.
One fund: the finances reader **does not call** `transferEntriesForFund`. (The Reports tab's one-fund
view does, as `transfer_in`/`transfer_out`; the two differ there by the transfers, on purpose.)

**Funds and openings.** `entriesForFund(entries, fund, operatingId)` (`operatingFundOf(funds)`), then
`entriesSinceFundOpenings(entries, funds, operatingId)`: a row dated before its own fund's
`opening_balance_date` is inside the opening balance and is not counted; a period that starts before that date says so in one
line ("Money before Oct 15, 2026 is in the opening balance."). Owners: only funds with
`finance_funds.owner_visible`. When 4.11 lands, its start date (D-77) cuts too: a period that ends
before it shows only "Your books in HOA Connect start …".

**Fiscal year.** `hoa_organizations.fiscal_year_start_month` via `startMonthOf` (1–12, else 1).
Year *N* is `fiscalYearRange(N, start)` (`core/shared/finance/reports.ts`): the year it **ends** in,
the same numbering as `hoa_financial_reports.fiscal_year`. Twelve buckets from the start month by
`monthKey`; empty months are drawn as zero (`monthlySeries` emits only months with entries). Year to
date ends on the community's today (`localIsoDate`). The picker lists the current year and every
year `fiscalYearOf` finds in the entries. Label "2027" when start = 1, else "FY 2027 · Jul–Jun".

**Tests FD.2 owes** (each a fixture of rows → the reader's answer):
1. All funds, a year: in = `summarize(...).totalIncome` and out = `totalExpense` over the same
   entries books rule 4 builds, cut to the year.
2. A credit memo (`method: "credit_memo"`, with a `credit_applied` pair), a payment with a $3.25
   `convenience_fee`, and a done $5,000 Operating → Reserve transfer: none moves either total, in the
   all-funds view or the Reserve view.
3. A $200 prepayment (`credit`) in March applied in May (`credit_applied`): counted once, in March.
4. A refund in a later month nets that month, in its charge's type.
5. An expense approved but unpaid is absent; paid on Apr 2 with `expense_date` Mar 28 sits in April.
6. `fiscal_year_start_month = 7`: Jun 30 2027 is FY 2027, Jul 1 2027 is FY 2028; twelve buckets Jul–Jun.
7. A row before its fund's `opening_balance_date` is absent.
8. The owner answer: no member, unit or transaction id anywhere in the JSON, and a vendor's id only while vendors are shown (it opens the vendor's page, plan §4b); a fund with
   `owner_visible` false is absent; Fees is one figure.
9. Budget (FD.2a): to date in March with Insurance `months` [20000,0,…,20000 in Jul] and an even line;
   no budget → no marks and no fourth number.

## 3. What each kind of community sees

**Records level** (`core/shared/finance/levels.ts`): `featureOn(modules, "expenses")` is false, so no
row shows the page and the route answers through `requireModule(event, orgId, "expenses")`. Owners
keep **Financials** (the posted PDFs) as today. Nothing else changes.

**Collect:** the page, one fund. `funds` is off, so everything is Operating and the fund control is
hidden. No "at the bank" line (needs `bank_feed`).
**Track:** the fund control (`funds`); the "N payments at the bank have no category" line and
Record as Expense (`bank_feed`, FD.1a).

**QuickBooks leads** (`accountingLead(orgId)` in `core/server/utils/quickbooks.ts`, mirrored to
`hoa_organizations.quickbooks_leads`). The page is read-only, so `requireNoAccountingLead` does not
apply to it (it guards charge and fund writes). What it shows: **money in** from the mirror's
allocations (QuickBooks invoices become `payment_requests`, payments become `payment`/`credit`/
`credit_applied` rows, memos are skipped as above), by the mirrored charge's `request_type`; **money
out** from expenses recorded in the app, which the mirror never writes. FD.1a's re-tag and Record as
Expense write expenses, not charges, and stay allowed. See Open 4.

## 4. FD.1 schema, checked

Current choices, `payment_expenses.category` (`EXPENSE_CATEGORY_VALUES`, `core/shared/expenses/expense-writes.ts:25`;
`core/types/directus.ts` `PaymentExpense`): `maintenance`, `utilities`, `insurance`, `landscaping`, `admin`, `other`.

| # | Plan label | Key | Was |
|---|---|---|---|
| 1 | Insurance | `insurance` | kept |
| 2 | Landscaping and grounds | `landscaping` | kept, relabelled |
| 3 | Utilities | `utilities` | kept |
| 4 | Repairs and maintenance | `maintenance` | kept, relabelled |
| 5 | Management | `management` | new |
| 6 | Legal and professional | `professional` | new |
| 7 | Administration | `admin` | kept, relabelled |
| 8 | Taxes and licenses | `taxes_licenses` | new (US spelling, as the money screens use) |
| 9 | Bank and processing fees | `bank_fees` | new |
| 10 | Reserve projects | `reserve_projects` | new |
| 11 | Amenities | `amenities` | new |
| 12 | Other | `other` | kept |

No existing row changes. `EXPENSE_CATEGORY_VALUES` (a zod enum) must import from the new
`core/shared/finance/categories.ts`, or the route refuses the new keys.

| Record | Today | Note |
|---|---|---|
| `hoa_organizations.owners_see_finances`, `owners_see_vendors` | absent | new; `fiscal_year_start_month`, `quickbooks_leads` exist |
| `payment_expenses.vendor_ref` → `hoa_vendors` | absent; `vendor` is free text | the text stays as "what was typed" |
| `payment_expenses.paid_at_bank` | absent | new |
| `hoa_vendors.default_category` | absent | **name clash:** `hoa_vendors.category` already exists and is the vendor's *trade* (14 choices: `attorney`, `hvac`…). Label the new field "Usual expense category" |
| vendor other names | `payment_names.vendor` exists | used as is; `hoa_vendors.status` has `archived` for Merge |
| `budgets`, `budget_lines` | absent | new; `budgets.fund` → `finance_funds` (null = Operating, as on expenses); `document` → `hoa_financial_reports` (exists) |
| export map | `core/shared/export/collections.ts` | add both budget collections |

## 5. Open for Peter

1. **Which income reading.** Plan §3.1 says allocations of kind `payment` and `credit_applied`; that is
   `summariseMoney`'s "collected" (`core/shared/money/summary.ts`), which skips `credit` rows and counts
   prepaid money when it is applied. Plan §3.4 and FD.2's test want agreement with `summarize` and the
   books check, which use `incomeEntriesFromAllocations` (`payment`, `credit`, `refund`; skip
   `credit_applied`). They differ by money paid ahead. **Recommend the ledger reading** (§2 above):
   cash the day it arrived, and it matches fund balances and books rule 4. 4.3's Reports card
   (`summariseMoney`) will then differ from Finances by unapplied credit; one line under that card
   can say so, or 4.3 can switch readers.
2. **Expenses vs the Reports tab.** The Reports tab counts `submitted`, `approved` and `paid` expenses
   by `expense_date`; books rule 4 and fund balances count `paid` by `paid_date`. Plan says "paid, on
   the day paid", so Finances agrees with the books check and **not** with the Reports tab's money-out.
   **Recommend** leaving the Reports tab to payments-easy (out of bounds here) and noting it there.
3. **"Reserve contributions" as an income type.** There is no such `request_type`; reserve money is
   dues allocated to the Reserve fund. **Recommend** income by request type only; the fund control shows Reserve.
4. **QuickBooks-led spending.** A QuickBooks community likely keeps its bills in QuickBooks, so money
   out may be nearly empty and the page would mislead. **Recommend** one line under the numbers when
   the lead holds: "Spending shown is what's recorded in HOA Connect; your books are in QuickBooks."
   No QuickBooks read.
5. **Two names in one group.** Owners would see "Finances" beside "Financials" (the PDFs).
   **Recommend** relabelling the owner row `financials` to "Posted reports". The board's pill is already "Reports".
6. **Fees the community absorbs.** `absorbed_fee` (Stripe's cost over the owner's fee) is a real cost
   with no expense row, so it appears on neither side. **Recommend** leaving it out; it is the bank
   feed's and QuickBooks' business, not this page's.

## 6. Monthly totals by hand (FD.6)

> Plan §5b. Written 2026-12-15 from `main` at `24a249c5`, with Peter's answers of the same day. The
> guard (plan §1) holds: typed months are shown, never checked against a feed, the books or recorded money.

### 6.1 The records

One new collection, `month_totals`, one row per community and month. Server token only, no Directus
policy, full export only (its lines can name a fund owners do not see).

| Field | What |
|---|---|
| `organization` | The community (CASCADE) |
| `month` | `YYYY-MM` |
| `scope_key` | `<organization>:<month>`, unique: one row per month, whoever saves first |
| `lines` | JSON: `[{ kind: "income" \| "expense", category, fund, amount }]`. Income by group key, expense by category key (`categories.ts`); `fund` null is Operating. One column, so a month saves in one write and is never half there |
| `closing_balance` | What the bank statement says the month ended with |
| `statement` | The month's PDF, a `hoa_financial_reports` row |
| `set_aside_at`, `set_aside_by`, `set_aside_reason` | Set when the month is switched to recorded money (6.2) |
| author and date fields | As `budgets` |

And `hoa_organizations.month_totals_on` (boolean, default false), written only by these routes: true
from the first typed month, false when the last is removed. It only decides whether an owner's
Finances row shows at the Records level; the route is the gate.

No field is added to `hoa_financial_reports`: its `audience` already holds a board-only report.

### 6.2 One source for a month

> Rewritten 2026-12-29: [spec-finance-year-parts.md](spec-finance-year-parts.md) §2 replaces the
> 2026-12-15 rule that a **year** has one source.

Each month of a fiscal year is supplied, income included, by the first of these that applies. Nothing
is ever merged or summed across two within a month.

1. **Typed**, when the month is typed and not set aside.
2. **Recorded money**, when the month is on or after the books' start.
3. **Past Years bank statements**, when the month is before the start and has records there.
4. **None**: "No records".

- **Typing is refused (409)** for a month owners read from Past Years, for a month set aside, and for
  a month that has not ended. A month with recorded money can be typed; the sheet says so first.
- **Sharing Past Years months over a typed one is allowed.** Finances shows the typed figures.
- **Use Recorded Money** (Treasurer or admin, with a reason) sets one month's typed figures aside. It
  is offered only for a month with recorded money, not before the start. **Use Typed Months** puts
  them back as they were. Typing a month can never change its source by itself.

### 6.3 What the page shows

The reader takes typed months in the past-year shape, so the numbers, charts, fund control, month tap,
budget and CSV are the same code. The words are spec-finance-year-parts.md §3:

- One line per run of months says where it comes from: "April 2027: entered by the board". The year
  picker's tag is **"Entered by the board"** when every month with a source is typed, and "More than
  one source" when they differ. In chart 3 a bar is striped when any month behind it is not recorded.
- A typed month has totals only: a tapped category gives one line for it, and By vendor one "totals
  only" row. A period with no recorded month has no vendor view, bank line or QuickBooks line.
- **The year ends at the earliest of its last day, today, and its last month with a source.** The
  budget and last year's bars cover only months that have a source.
- A month not typed is zero in the chart; the source lines name the months with no records.
- Each typed month in the period gives its closing balance and, for whoever may open it, a link to
  the statement.
- **Owners** see lines in owner-visible funds only.

**At the Records level** the page opens on typed months. The route asks for `expenses`, or
`financial_reports` with the board asking or `month_totals_on`; the nav rows ask the same. Board and
admin see the page before the first month, with "Add a Month"; owners see the row after it. Budget
opens at Records for the same people as at Collect (its routes and pill accept either module).
With expenses off, nothing links to Expenses or to a vendor's page.

### 6.4 The month sheet

An admin or the Treasurer (`money:bill`). Pick a month; type income by type and spending by
category (per fund when funds are on), the closing balance, and attach the PDF. **Publish** is the
only save: no drafts, and no publishing without the PDF. Every amount is zero or more, except that
the closing balance may be negative. Changing or removing a published month needs a reason; the
old figures go to the Ledger with it. Removing withdraws the statement and deletes the month.

Ledger lines, all board-only: `month_totals_published`, `_changed`, `_removed`,
`month_source_changed` (either way, with the reason) and `month_statement_access_changed`. A month's
statement never writes `financial_report_published`, which owners can read and which would keep
naming the file after it was closed. Publishing sends nothing: no email, bell or notice.

### 6.5 Who can open the statement

Off by default, for each month. The only setting is the report's own `audience`: `board`, or
`owners` when the board turns it on. The sheet says beside the choice: **"A bank statement can show
who paid and who was paid."** While it is off, owners still see the charts and the closing balance.

`audience: "owners"` is what Reports calls "Every member": tenants too. The choice therefore reads
"Let every member open this statement". Finances itself stays with owners.

| Way in | Rule |
|---|---|
| Direct file link | `mayOpenFinancialReportFile`: a `board` report opens only for the books' readers. Holds today |
| Posted reports | `mayReadReport` filters the list. Holds today |
| Documents, files | The PDF is filed under Records and marked `record-financial-report`, which neither serves. Holds today |
| Finances | The answer carries the statement's file id only when the viewer may read the report; an owner of a closed one is not told there is a file |
| Ask, search | **Never indexed, open or closed.** Today a report closed to owners is re-indexed, and if that fails (it never throws) the owners' copy stays. A report named by a `month_totals` row is treated as having no text, in `extractFinancialReport`, so the route, the direct writes and the backfill all follow |
| Ledger | The five board-only events above |
| Notices | None are sent |
| Shareable export | `hoa_financial_reports` keeps `owners` rows only; `month_totals` is in the full copy only |

**From Reports**, the same rule: `PATCH /api/org/financial-reports/[id]` on a month's statement lets only an admin or the
Treasurer change `audience`, and writes the same Ledger line. It refuses (409) to withdraw it or
change its type or dates: "This statement belongs to May 2027. Change it there." The upload sheet
shows the sentence about names whenever the type is Bank statement and "Every member" is chosen.

### 6.6 A vendor's page while a month is typed

For owners, expenses paid in a typed month are left out of the vendor page, as a year before the
books' start is (`ownerEntries`). A vendor with nothing left has no page (404) and no link. The board
still sees every expense, with one line naming the typed months that hold one: "Finances is showing
typed figures for March 2027, so that month's expenses are not in it." The Community Ledger still
names each expense as it was recorded; it is a record of events and gives no year's total.

### 6.7 Nothing else reads typed months

Balances, statements, notices, aging, the books check, the bookkeeper's pack and Past Years never
read `month_totals`. A budget started from last year's spending reads recorded money, and Past Years'
statement months before the books' start (2027-01-01); typed months stay out. Money not labelled yet is
left out of the lines and named to whoever started the budget.

### 6.8 Routes and reads

`PUT` and `DELETE /api/org/money/month-totals/[month]`, `POST /api/org/money/month-totals/source`
(`{ orgId, month, source: "typed" | "recorded", reason }`), and `GET /api/org/money/month-totals` for
the sheet. Role first, then the module. The Finances route gains one spec in its one batch. The
logic is in `core/shared/finance/month-totals.ts`; the sheet is the page's fifth and last child.

**Tests owed** (as first built, by year; by month they are spec-finance-year-parts.md §8): three typed months at Records, read by an owner; 409 for each refusal in 6.2; typed
months plus a later paid expense still show typed, and after the switch recorded money shows with
nothing summed; a switched year refuses typing and comes back by Use Typed Months; typed 2025 beside
live 2027; the current year ends at its last typed month; a hidden fund's line and a closed
statement's file id appear nowhere in an owner's answer; every row of 6.5; a typed year on a
vendor's page; `check:books` reads the same before and after.

## 7. Where things stand (B.3, 2026-12-17)

Board only, above Money in and out, whatever year, fund or month is picked: cash (at the bank, or on the books), dues owed, bills to
pay, and what that leaves (cash, plus dues owed, less bills to pay). Each is its owner's answer
(`core/shared/reporting/position.ts`): `fundBalances` summed (the Funds page), `summariseMoney().outstanding`, gross
(the Money hub and the aging report), `fundCommitted` summed (submitted and approved expenses). No projection.
Owners get no line. Cash is the bank balance (2026-12-17): the connected accounts' stored `balance_current` summed
(active accounts with a balance; the sync's own field, never a live call), shown as "Cash at the bank" to who may read
the bank feed (admin or `money:read`) when the bank feed module is on. With no such accounts, or for a viewer without
that right (a bookkeeper manager), cash falls back to the funds' books (`fundBalances` summed) and reads "Cash on the
books". What that leaves uses whichever cash is shown. The books and the bank are reconciled by `fundVsBank`.

## 8. Spending at a glance (2026-12-30)

Above "By month", for every viewer: the period's spending by category as a ring with shares, and one
sentence naming the biggest cost ("Other" is never named as it). Four categories are named and the
rest are "Everything else"; money not yet labelled is its own grey slice and is said in the sentence.
The figures are the page's `byCategory`, so an owner sees only what the server already sends them
(`core/shared/finance/spending-picture.ts`, `Finances/SpendingGlance.vue`). Past Years links to it
for the year on screen (`PastBooks/ChartsLink.vue`, `/finances?year=`).

## 9. Payments that cover many months (2027-01-01)

A three-year subscription or a year's insurance can say which months it covers: `bank_row_lines.for_months`
on a Past Years expense line (a person's word only), and `payment_expenses.covers_from` / `covers_to` on a
recorded expense, editable once paid. The logic is `core/shared/finance/covered-months.ts`; the split is even,
the odd cents on the last month.

- **No total changes.** Finances, its charts, budget against spending, statements and the accountant's pack
  count the payment whole on the day it was paid. Tests hold this.
- **The note.** In the year it was paid: "$1,200 to Acme covers January 2026 to December 2027. $1,200 ÷ 24 months = $50 a
  month. $600 of it is for later years." In a later year it covers: "$600 for Acme is already paid, through
  December 2027." with the same sum. It shows under the category's line on Budget and in the opened category on
  Finances. An owner reads the vendor's name only where `owners_see_vendors`, and never an owner's name.
- **Start from actuals.** A payment for more than twelve months is replaced by one year's share, whether it was
  paid last year or earlier; months nothing covers yet are filled at the newest payment's rate. A payment for a
  year or less is left as it was paid, since it comes round again.
- **Monthly view.** Budget switches between Yearly and Monthly: each line's twelve months and the year. An even
  line is the year divided by twelve. Editing is in the yearly table.

The two dates were added on 2027-01-01 (`pnpm add:covered-months`). Where a schema lacks them they are neither
read nor offered on an expense, and a write that names them is refused (409).

## 10. Compare Years (2027-01-01)

`/finances/compare`, opened from Finances and Budget: one column per year for what was spent, a line at the
budget, red above it; then the same by category, and what each vendor was paid. The figures are
`core/shared/reporting/compare-years.ts` over Finances' own money (`sourcedMoney`), so yearly costs, projects and
money not labelled add up to money out on Finances.

- **A budget that changed.** Spending is compared with the latest budget; the first stays as a dashed line with
  the day and the reason. Editing an adopted budget asks when it changed and why, and `budgets.earlier_versions`
  keeps the figures before it (`pnpm add:budget-versions`, added 2027-01-01). "Fixing a mistake" keeps none. Two
  edits for the same day are one change. The Community Ledger records every edit, as before.
- **Past budgets.** Budget offers every year with spending. A year that is over is typed in, and its adopted day
  is asked, not guessed.
- **Over, under, or can't say.** Over: labelled spending alone is past the budget. Under: nothing is missing, and
  the money nobody has labelled or recorded would still fit. Otherwise "Can't say yet".
- **Missing statements** are checked for each account (`core/shared/bank/statement-gaps.ts`): between two
  statements whose balances do not meet, after a last one that did not close at zero, before a first one that
  opened with money in it. Finances still counts a month as having records when any account does.
- **Projects** are apart: a payment connected to a project, and the Reserve projects category, in the spending and
  in the budget. An owner is told nothing of a project they can't see; its money stays in its usual category.
- **The current year** is added "so far": every year is then cut to its finished months.
- **Who sees what** is Finances' rule: owners get shared months, adopted budgets, funds they see, and vendors only
  with `owners_see_vendors`; an owner who was paid is never named.
