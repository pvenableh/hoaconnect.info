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
