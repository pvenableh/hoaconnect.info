# Plan — Finances: category spending and simple reporting in charts

> Drafted 2026-12-12 against `payments-easy` at `108a5112`; simplified the same day on Peter's word
> ("keep it simple and focused on category spending and simple financial reporting in charts").
> Status: **done** 2026-12-15: FD.0 to FD.6 and the vendor page (§4b) are on local `main` (last merge `f6a0e431`), not pushed.
> Run by its own conductor under plan-payments-easy §7, from `main` (`payments-easy` is retired; Phase 4 and PB.7a have merged).

---

## 0. What it is

One page, **Finances**, with four numbers and three charts, that answers "where did the money come
from and where did it go?" A board member and an owner open the same page. It reads rows the app
already has, plus one small budget table (§5a). The page itself writes nothing.

## 1. The lesson from 1033

The 1033 Lenox project (`~/Sites/1033/1033`, read 2026-12-12) set out to build this and became a
finance system: about 25,000 lines across twenty-odd pages and composables and nineteen
collections. Its own "simple" dashboard page is 916 lines and carries budget performance,
compliance status, account health, fund-segregation monitoring and a 30-60-90 day action plan.

What pulled it there, and where each of those lives now so this page never has to hold it:

| 1033 put on the dashboard | Here |
|---|---|
| Monthly reconciliation, reconciliation notes and reports | Not built. The bank feed shows what the bank says; a person confirms matches there |
| Statement import centre, PDF extraction, duplicate repair | The past-books worksheet, its own screen |
| Auto-categorisation rules, vendor patterns | Not built. A person picks one category on an expense |
| Budgets with line items, amendments, approval workflow, variance notes | One table: an amount per category per year (§5a). No line items, no amendments, no workflow |
| Cash-flow forecast, financial health score, action plan | Never |
| Compliance alerts, fund-segregation monitor | The books check and "Operating owes Reserve", which exist |
| Reserve study, component schedules | Never on this page |
| Assessment ledger, aging, delinquency | The collections desk (4.3) |

**The guard.** This page shows what happened, by category and by month. It does not say whether the
books are right, what should have happened, or what to do next. Any request that needs one of
those is a different screen. The packages below carry a size limit so the guard is checkable.

## 2. The page

Phone first; the same blocks sit two across at the desk.

```
Finances                                       [ 2027 ▾ ]   [ All funds ▾ ]

Money in $186,400     Money out $141,250     Net +$45,150     Budget to date $148,000 · $6,750 under

1  By month            ▇ in  ▇ out        twelve pairs of bars; tap a month to show that month

2  Where it went       [ By category | By vendor ]
                       Insurance          ████████████▏    $38,400 of $40,000
                       Landscaping        ███████  ▏       $24,100 of $30,000
                       Utilities          ██████▏██        $21,750 of $18,000   over
                       Repairs            █████    ▏       $19,300 of $25,000
                       …                  (▏ = the budget to date; sorted, largest first)

3  This year and last  the same categories, two bars each

Where it came from     Dues $151,200 · Reserve contributions $28,800 · Assessments $4,800 · Fees $1,600
```

- **Controls: two.** A year (fiscal years with data) and a fund. The page shows the year to date;
  tapping a month in chart 1 shows that month, and tapping it again returns to the year.
- **By vendor** (the switch on chart 2): the ten vendors paid the most, then "Everyone else". Tap a
  vendor to list what it was paid. Budget marks show on the category view only.
- **Budget**: when the year has an adopted budget, each category bar carries a mark at the budget
  for the period shown (the month, or the year to date), and the fourth number says under or over.
  With no budget the marks and the fourth number are absent; nothing else changes.
- **Tap a category** to list its expenses for the period: date, title, amount.
- **Download** the page's figures as CSV. No PDF builder: the browser's print view is styled.
- Charts use the existing `App/Chart` components and follow the dataviz standard: one colour for
  in, one for out, direct labels, no legend to decode, readable in light and dark.

## 3. Rules

1. **Cash, both ways.** Income is money received, on the day received (allocations of kind `payment`
   and `credit_applied`; credit memos and the owner's processing fee left out). Expenses are paid
   expenses on the day paid. Transfers between funds are neither.
2. **One pure module, one route.** `core/shared/reporting/finances.ts` on top of the existing
   `ledger.ts`; `GET /api/org/money/finances?orgId=&year=&fund=` in one batched read. The server
   sends figures and, for a tapped category, expense lines. It never sends payment rows.
3. **One category list** in code (`core/shared/finance/categories.ts`), shared with the expense form
   and the past-books worksheet.
4. **Totals agree** with the Reports tab and the books check for the same period.

## 4. Who sees what

The same page for everyone who may open it.

| | Owner | Board seat, admin, bookkeeper grant |
|---|---|---|
| The three numbers and three charts | Funds marked visible to owners | All funds |
| Tap a category | Date, title, amount | The same, plus the vendor and a link to the expense |
| By vendor | Only if the community turns on **Show vendors on Finances** (off by default) | Yes |
| A vendor's page (§4b) | Only with **Show vendors on Finances** on: date, title, category, amount | Every expense with its status; not the bookkeeper grant |
| Budget marks and the fourth number | Yes, for an adopted budget | Yes; a draft budget shows to the board tagged "Draft" |
| Income | By type, totals only; late fees, interest and fines as one "Fees" figure | The same, with fees apart |
| Tenants, managers without a grant | Nothing | |

An expense that names an owner (a refund, a reimbursement) shows to owners as its category and
amount with the title "Refund to an owner". Two switches in Setup › Payments: **Owners can see
Finances**, on by default, and **Show vendors on Finances**, off by default, which adds the vendor view
the vendor's name on each expense line, and each vendor's page (§4b) for owners. It covers Finances and those pages only: the Community
Ledger, search and Ask always name the vendor paid (Peter, 2026-12-15), but never another owner who was paid, nor
the bank's own wording.

## 4a. Tagging: how a dollar gets its category and vendor

Today (checked 2026-12-12): anyone who may enter money (the admin and every board seat) picks one
of six categories when recording an expense and types the vendor as free text. Once an expense is
paid, only its notes and receipt can change. A bank row cannot be given a category at all; it can
be linked to a recorded expense and confirmed as a vendor's.

Three small changes make the charts trustworthy:

1. **Re-tag after payment.** Category and vendor are labels, not money: the admin and money-entry
   seats can change them on a paid expense. The change is written to the Community Ledger; no
   approval round reopens.
2. **One vendor, one name** (Peter, 2026-12-12: fix the free-text vendor). An expense's vendor is
   always a vendor in the directory (`payment_expenses.vendor_ref`); free text is gone from the form.
   - The field is a search over the directory. It matches a vendor's name **and its other names**:
     typing "FPL" finds Florida Power & Light. The other names are the `payment_names` rows a vendor
     already has for bank matching, so the name the bank uses and the name a person types lead to
     the same vendor.
   - A name that matches nothing offers **Add "Acme Roofing" as a Vendor**: one tap makes the
     directory entry (name and category; the rest can wait) and selects it. Before adding, near
     matches are shown ("Did you mean Acme Roofing LLC?").
   - **Merge Vendors** on the directory (admin): pick the one to keep; the other's expenses, bank
     rows and names move to it, its name becomes an other name of the kept one, and it is archived,
     not deleted. One Community Ledger line.
   - Expenses that already carry only typed text (test data today) are listed once under
     **Vendors to tidy**: each distinct typed name with its count and total, and a picker to assign
     it to a directory vendor or add it. The old text stays on the row as what was typed.
   - The vendor view groups by the directory vendor only. Anything not yet tidied shows as one bar,
     "No vendor yet", that opens the tidy list (board only).
   - A vendor's usual category is offered as the default the next time.
3. **Record as Expense from a bank row.** Much of a community's spending never passes through the
   app: the electric bill and the insurance premium leave by automatic debit. On a money-out row in
   the bank feed, **Record as Expense** opens the expense sheet filled from the row (date, amount,
   the confirmed vendor) and asks for one thing, the category. It saves a paid expense linked to
   that row, marked "Paid at the bank". This is how an admin tags a transaction. It needs no new
   approval (§7, F7).

The page says how complete it is in one line under chart 2 when it matters: "12 payments at the
bank this year ($8,430) have no category yet", linking to those rows in the feed (board only).

No rules engine, no automatic categorising, no "uncategorised" queue to work. The assistant may
suggest a category on the sheet; a person saves it.

## 4b. A vendor's page

Peter, 2026-12-15: view a vendor with all its transactions. `/finances/vendors/<id>` lists every
expense recorded to one directory vendor (`payment_expenses.vendor_ref`), newest first, by fiscal
year, with what was paid each year. A list and a total; the guard in §1 holds.

- **Reached from** both vendor directories (`/admin/vendors`, `/vendors`) and the list under
  Finances › By vendor ("See every year").
- **Admins and board seats**, the audience of `GET /api/org/expenses`: every expense whatever its
  state, its status, whether a bank transaction is linked to it, and a link that opens it on
  Expenses (`?expense=<id>`). The totals count paid expenses only. Finances leaves out money from
  before a fund's opening date, so the page says how much of its total that is.
- **Owners**, only with both switches on: the expenses Finances counts for owners under that vendor,
  through the same code (`ownerVendorExpenses`). With a switch off the route answers 403 and no link
  shows. A vendor who is an owner, or has nothing an owner may see, answers the same 404 as one that
  does not exist.
- **No contact details** for anyone: the route sends the vendor's name alone.

Routes: `GET /api/org/vendors/[id]/expenses`, and `GET /api/org/vendors/with-expenses` for the
members' directory to know which vendors to link.

## 5a. A simple budget

**HOA Connect has no budget system today** (checked 2026-12-12). There is a budget PDF type among
uploaded financial reports and a single planned amount on a project; nothing the app can compare
spending against.

What gets built is one table per fiscal year:

```
Budget 2027 · Operating                         Adopted Nov 18, 2026 · Budget PDF attached
                          Year        Per month
Money in
  Dues                    $172,800    $14,400
  Fees                      $1,200       $100
Money out
  Insurance                $40,000    Jan $20,000 · Jul $20,000
  Landscaping              $30,000     $2,500
  Utilities                $18,000     $1,500
  …
  Total out               $168,000
```

- A line is a category (the same twelve, and the income types) and a year amount. It spreads evenly
  over twelve months unless the Treasurer types the months (insurance paid twice a year).
- One budget per fiscal year per fund; most communities will have one, for Operating.
- **Start from**: last year's actual spending, last year's budget, or blank.
- States: **draft** and **adopted**. Adopting records the date and, optionally, the budget PDF
  the board voted on (filed under Financial reports). An adopted budget can be edited by the
  Treasurer or admin with a reason; the reason and the old figures go to the Community Ledger.
- Owners see an adopted budget's marks on the page and can open the attached PDF.

"Budget to date" is the sum of the months so far, so the comparison is fair in March and in
November alike.

Not built, by the guard in §1: line items under a category, amendments as records, an approval
workflow for the budget, variance explanations, forecasts, reserve-study schedules, importing a
budget from a spreadsheet (twelve numbers are quicker to type).

## 5. Past years (stage two)

> Changed 2026-12-29: [spec-finance-year-parts.md](spec-finance-year-parts.md). Each month has its own
> source, so one year can hold statement months and live ones.

The board sees every month kept in the worksheet; owners see the ones the board shared, by month, with
the year closed or not. A year from statements appears in the year picker and in chart 3, drawn muted and tagged **"From bank statements"**. Same
categories, same cash basis: money is counted on the day it reached the bank, paid ahead included. Dollars not yet
labelled show as one bar, "Not yet labelled". Tapping a past category gives the total only. A past
year and a live year can stand side by side, and two sources are never added together within one month.

The worksheet supplies one function, `pastYearFigures(year)`, in the live reader's shape. Stage two
adds a data source and a tag. It adds no control and no chart. Past years carry no budget marks
unless the Treasurer enters that year's budget.

## 5b. Monthly totals by hand (Peter, 2026-12-13)

For a community that does not record each expense in the app, and for years before it started.
The board types one month at a time: income by type and spending by category (by fund when funds
are on), the bank's closing balance for the month, and that month's bank statement attached. Saving
the month publishes it, and the statement is required to publish; there are no drafts. The details are
in the spec, §6.

- **The statement is the board's unless it says otherwise** (Peter, 2026-12-15). Owners always see the
  charts and the closing balance. They can open the PDF only if the board turns that on for the
  month: off by default, with a line saying a statement can show who paid and who was paid.
- **One source per month** (2026-12-29; it was one per year). A typed month supplies all of that month,
  income included, over anything recorded in it, and the page says so. An expense paid later does not
  switch it back: the Treasurer or admin does that with **Use Recorded Money**, for one month, which
  takes a reason and goes to the Ledger. The two are never merged.
- **Live months.** At the Records level (§3 of the spec: the page is off today) and at Collect for a
  community that does not enter expenses, typed months feed the page's three numbers and three
  charts, tagged **"Entered by the board"**. Budget opens at Records too. Tapping a category gives the total only (there are no
  rows to open), and the budget marks work as in §5a.
- **Past years.** A typed past year appears in the year picker and chart 3 beside the live year,
  muted and tagged "Entered by the board", exactly as §5 places a worksheet year, and never added to
  it. Months of one past year may come from the worksheet and from typed totals, each month from one.
- **Not reconciliation.** The closing balance is shown with the month, not checked against a feed or
  the books. No matching, no notes, no variance workflow (§1).
- Typed totals never reach a balance, statement, notice, aging or the books check.

## 6. Records and packages

One apply (`scripts/add-finance-dashboard.ts`, dry run by default):

- `payment_expenses.category` grows from six choices to twelve: insurance, landscaping and grounds,
  utilities, repairs and maintenance, management, legal and professional, administration, taxes and
  licences, bank and processing fees, reserve projects, amenities, other. Existing keys are kept.
- `hoa_organizations.owners_see_finances` (boolean, default true) and `owners_see_vendors` (boolean,
  default false), route-written.
- `payment_expenses.vendor_ref` (M2O `hoa_vendors`, SET NULL), `paid_at_bank` (boolean, default false).
  `hoa_vendors.default_category` (same choices, null).
- `budgets`: `organization`, `fiscal_year`, `fund`, `state` (`draft` · `adopted`), `adopted_on`,
  `document` (M2O `hoa_financial_reports`, null), `started_from`, author fields. One per org, year and fund.
- `budget_lines`: `budget` (CASCADE), `kind` (`income` · `expense`), `category`, `amount` (year),
  `months` (JSON of twelve, null = even).
  Both server-only, no Directus policy, added to the export map.

| Id | Model | Depends | Package | Done when | Status |
|---|---|---|---|---|---|
| FD.0 | Opus | — | Spec `docs/spec-finance-dashboard.md`, three pages at most, with a mockup at 375 and 1280, light and dark: where the page sits in the nav, the exact income and expense rules against `ledger.ts`, what a QuickBooks-led or Records-level community sees | Committed | ☑ `c1a7e55a`: `docs/spec-finance-dashboard.md` and mockup. Finances is a pill first in Money › Books plus a member row `/finances`; 4.3 changes no nav row (Overview tab → Collections, Income vs expenses moves to Reports), so FD.3's Reports link waits for 4.3. Six open calls (spec §5) put to Peter |
| FD.1 | Sonnet | FD.0 | `categories.ts`, the schema script (dry run) with every record in this section, types, export map, the expense form's category picker | **Stop for Peter to apply**; then `pnpm snapshot:layout` | ☑ `d715cec1`. **Applied by Peter 2026-12-12**: 34 changes, rerun finds none; layout snapshot and types regenerated. Added beyond plan: `budgets.scope_key` (unique: one per org, year, fund). Reports tab shows raw keys for the six new categories until FD.3 |
| FD.1a | Sonnet | FD.1 | Tagging (§4a): re-tag a paid expense; the vendor search over names and other names, add-in-place with near matches, Merge Vendors, Vendors to tidy; a vendor's default category; **Record as Expense** on a bank money-out row | A paid expense changes category with a ledger line and no new approval round; typing "FPL" selects Florida Power & Light; two vendors merged show as one bar with the summed total; the form cannot save a vendor that is not in the directory; a bank debit becomes a categorised expense in two taps and is not counted twice when a matching expense already exists | ☑ `f8c85c57`, `4bc50ddf` (Sonnet), no schema change. Walked in FD.3. Calls made: an expense may have no vendor, but typed text outside the directory is refused; Merge Vendors and Vendors to tidy sit in Settings › Vendors & management; a bank row's fund becomes the expense's fund; an approved, unpaid expense from 5 days before to 45 days after its date is offered as "Mark paid and link", a submitted one is named and waits for its round |
| FD.2 | Opus | FD.1 | `finances.ts` and the route, shaped by viewer, including by vendor and the budget for the period | Tests: totals equal `summarize` and books-check income; a credit memo, a processing fee and a transfer are on neither side; the owner answer holds no member, unit or vendor id; a fiscal year starting in July; budget to date in March with an uneven line; no budget gives no marks | ☑ `375aae40`: `budget.ts` (spread, to-date), `finances.ts`, `GET /api/org/money/finances`; 30 tests. Calls made (in `fd-2-handover.md`): budget to date counts the current month whole; "this year and last" compares the same span of last year; "names an owner" = vendor linked to a member or typed vendor matching a member's name; all-funds budget sums visible funds, Draft if any is. 4.11's start date not applied (not on main); fund delete does not yet check `budgets` (FD.2a) |
| FD.2a | Sonnet | FD.1 | The budget (§5a): pure `core/shared/finance/budget.ts` (spread, to-date, start-from), routes, and one screen in Money › Budget for the Treasurer and admin | A 2027 budget started from 2026 actuals, edited, adopted with its PDF; an edit after adopting asks for a reason; an owner cannot read a draft | ☑ built `c413c653` (Sonnet), rebased onto `main` 2026-12-15 (Budget sits before Bank and Past Years in Books). Walked in FD.3 except the PDF. Calls made: admin or Treasurer writes; no QuickBooks guard (a budget is not a charge); a PDF attaches only at adoption; drafts cannot be deleted; funds only close, so no fund-delete guard |
| FD.3 | Sonnet | FD.2, FD.2a | The page, the category list, the CSV, the Setup switch, the nav item; the old Reports tab links here | Walked as admin, a board seat, an owner and a tenant at 375 and 1280, light and dark. **Size limit: one page component and at most five child components, under 750 lines together; two controls and the category/vendor switch; three charts** | ☑ `7d1120e4`, `294741a3`, `d64130e7`, `d6ba5780` (Sonnet): one page and four children, 440 lines. Walked on payments-test 2026-12-15 as admin, treasurer, owner and manager (403), with the FD.2a and FD.1a screens; the tenant is a route test only (no login exists). Left for FD.4: adopt with a PDF, a refused change keeping its reason, admin at 375 and dark, print and CSV, and whether the Record sheet's vendor list filters as you type. Fixed in review: vendors named by company; no vendor name in an owner's expense titles while vendors are off |
| FD.4 | Opus | FD.1a, FD.2a, FD.3 | Review: suite, typecheck, `check:books`, security review of the owner answer, and the guard in §1 read against the diff | Clean | ☑ 2026-12-15 (Opus), commits `fix(finance): FD.4 …`. Found and fixed: owners read the bank's wording, and the names of owners who were paid, in the Community Ledger, search and Ask (the stored entries are unchanged; `core/shared/ledger/owner-view.ts`; vendor names stay, Peter 2026-12-15); names inside an expense's title; one expense linkable to two bank rows; Tidy Vendors left no ledger line; printing. Walked on payments-test as admin and owner. Peter agreed 2026-12-15: the page says money before a fund's opening date is in the opening balance |
| FD.5 | Sonnet | FD.4, PB.7a | Past years (§5) | A shared 2026 sits beside live 2027 in chart 3; an unshared year is absent; no new control or chart was added | ☑ `781d2c2b`, `ae98422d` (Sonnet). An unshared year is absent for the board too; a year with live money wins over its past one, never merged. Walked as admin on payments-test 2026-12-15 (1280 light, 375 dark); not yet as an owner. An "Unauthorized" toast seen there is not yet explained |
| FD.6 | Opus | FD.4 | **Monthly totals by hand** (§5b): spec section first (the records, the one-source rule per year, what the Records level shows), its own schema script (dry run; **stop for Peter to apply**), the month sheet for the Treasurer and admin, publish with the statement (board-only unless the board opens that month's to owners), the page and chart 3 reading typed months through the same reader shape as `pastYearFigures` | A Records-level community types three months with statements and an owner sees the charts and closing balances, and only the statements the board opened; a closed statement reaches no owner by any route (spec §6.5); a year with recorded expenses refuses typed totals; a later paid expense leaves a typed year typed until it is switched, with a reason; a typed 2025 sits beside live 2027 in chart 3, never summed; balances, statements and `check:books` unchanged | ☑ built, tested and walked 2026-12-15; the Records level and the source switch by tests only |

FD.0–FD.4 touch no money path and need nothing from Phase 4, so they run in the conductor's first
free writer slot. FD.5 waits for the worksheet.

## 7. Decided, open, and left out

Decided (Peter, 2026-12-12, on the FD.0 spec §5 open calls: "I agree with recommendations"): income is cash the day it arrives (ledger reading: `payment`, `credit`, `refund`; not `credit_applied`); the Reports tab's money-out difference is left to payments-easy; no "Reserve contributions" income type; a QuickBooks-led community gets one line saying spending shown is what's recorded in HOA Connect; the owner's "Financials" becomes "Posted reports"; absorbed Stripe fees are left out.

Decided (Peter, 2026-12-12: "I like this", then the additions):

- Owners see Finances by default; one switch turns it off.
- Owners see an expense's date, title and amount.
- A fixed list of twelve categories; no per-community categories.
- A vendor breakdown, tagging by the admin, and a live budget against actual for the month or the
  year to date are in (§2, §4a, §5a).

- **Vendors for owners is each community's choice** (F6): a switch, off by default.
- **A bank debit recorded as an expense needs no new approval** (F7): it is marked "Paid at the
  bank" and listed for the board.
- **The budget comes with the page** (F8, my default until Peter says otherwise). The page needs
  expenses recorded in the app, which a community has from the Collect level; wherever the page
  exists, so does the budget. Whether any of it is charged for is a pricing decision outside this plan.

Left out, on purpose:

- What is owed, aging, committed spending, the opening balance under review, bank balances. Each has
  its own screen already.
- Comparing more than two years, custom date ranges, a PDF packet, Ask the HOA answers from this
  page. Add one only when a board asks for it twice.
- Everything listed under "Not built" in §4a and §5a.
