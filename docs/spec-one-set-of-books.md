# One set of books — audit and cut list (B.1)

Package B.1 of `docs/plan-bank-learner.md` §5 Phase B. Audit only: no code was changed. Peter reads this before
B.2 starts. Q9 (plan §6) fixes B.3: four numbers on the existing Finances page (cash at the bank, dues owed, bills to
pay, what that leaves), no projection. "Dues owed" is the outstanding figure below.

## Decided (Peter, 2026-12-17)

Both leanings and the QuickBooks rule are taken: (1) dues owed on Finances is gross, one owner's balance is net of
their credit; (2) a year cuts at each fund's opening date, and books check flags a fund whose opening is not the
books start; (3) when QuickBooks leads, board totals leave out the app's own charges.

## Open questions (Peter) — answered above

1. **Dues owed: gross, or less the credit owners hold?** The Money hub, the desk and the aging report show the
   open charges gross. An owner's own balance (`my_balance`), the statement and books check rule 3 take unapplied
   credit off. On Finances, gross reads as "what owners still have to pay"; net reads as "what will still come in".
   Leaning: gross for the community figure (it matches aging to the cent, which B.3's "Done when" asks for), net
   for one owner's balance. Both come from the same owner function, so either is one line in B.2.
2. **Where a year starts: the books start date or the fund opening dates?** Reports' fiscal-year income cuts at
   `books_start_date` (D-77). Finances and the board's AI briefing cut each entry at its own fund's
   `opening_balance_date` (`entriesSinceFundOpenings`). When those dates differ, the two pages give a different
   income for the same year. Leaning: keep the fund openings as the cut (it is per fund and already shared by
   three callers) and have books check flag a fund whose opening is not the books start. This touches D-77, so it
   is Peter's call.

Recommended without asking (say if not): when QuickBooks leads, every board total leaves out the charges the app
made, as the owner's view already does (`countsInBalance`); otherwise those charges count twice, once as the app's
and once as QuickBooks' mirror.

## The three numbers and their owners

| Number | Means | Owning function | Today |
|---|---|---|---|
| **Outstanding** (dues owed) | What owners still owe on open charges, now | `openCharges` + `owedCents`, to be exported from `core/shared/money/summary.ts` (today the inline filter at `summary.ts:147`), and `summariseMoney().outstanding` for the total and its fund split | The filter exists once, inline; five other modules write their own |
| **Collected** | Money that arrived toward charges in a period, by the day it arrived | `countedAllocations` and `collectedCents` in `core/shared/money/summary.ts` | Right in the Money hub, the desk and the search answer; the Home tiles use charges' `paid_at` instead |
| **Income** | Money in for the books (cash basis): payments, prepaid credit when it arrives, refunds out | `incomeEntriesFromAllocations` in `core/shared/reporting/ledger.ts` | Used by Finances, Reports, the AI briefing, the export and books check, but it lacks `countedAllocations`' settled and Stripe-mode rules, and Reports' year bar uses `collectedCents` instead |

Collected and income differ on purpose, and should go on differing: collected counts `credit_applied` (old credit
put on a charge) and leaves out `credit` (money held, not yet on a charge); income does the reverse. What should
not differ is which rows are real money. B.2 moves that rule (`MOVES_MONEY` aside: settled transaction, not a
credit memo, this community's Stripe mode) into one exported predicate, `isCountedMoney(a, mode)`, that both
`countedAllocations` and `incomeEntriesFromAllocations` call.

Per owner and per home are views of outstanding, not separate numbers: `balancesByMember`/`withBalances`
(`core/shared/money/member-balance.ts`) and `owedByUnit` (`core/shared/units/unit-tiles.ts`) group the same open
charges. They stay, but take their rows through `openCharges`. The aging buckets stay `delinquencyAging`
(`core/shared/reporting/ledger.ts`), on the same rows.

## Where callers disagree today

1. **Reports shows two incomes on one tab.** The "Income vs expenses" bar (`summary.get.ts` `yearIncome`) is
   `collectedCents`; the Financials report under it is `incomeEntriesFromAllocations`. A $300 prepayment received
   in December and applied in January is December income in the report and January income in the bar.
2. **Pending, failed and test-mode money.** The Money hub leaves out allocations under a pending or failed
   transaction and Stripe rows of the other mode. Finances (`finance-rows.ts` reads only `transaction.method`),
   the fund report, the Financials report and the AI briefing count them.
3. **Credit memos in the AI briefing.** `director-intel.ts` reads allocations without `transaction`, so the
   credit-memo rule (D-28) cannot fire: a credit memo is "Collected to date" in the briefing and not on Finances.
4. **Home's Collected tile vs the Money hub.** `collectionMonths` sums `amount_paid` of charges by `paid_at`, in
   the browser's month. A partial payment shows when the charge is finally paid, all of it in that month; a
   refund never comes off; a test-mode payment counts. The hub counts allocations by the day each arrived.
5. **Drafts.** `glances.outstandingCharges` and `MoneyGlance.vue` leave out only paid and canceled, so a draft
   charge the read returns counts as owed on Home and on the Money glance; the hub, aging and Units leave drafts out.
6. **"Past due" on its due day.** `glances.daysOverdue` measures milliseconds from now to the due date at UTC
   midnight, so a charge due today is past due on Home from that midnight on. The search answer and the AI prompt
   count it past due only the day after (and use the UTC day, not the community's).
7. **Credit held.** `my_balance` takes an owner's unapplied credit off; Home's "owed" tile, the member panel
   (`members/record.ts`), email merge `outstanding_balance`, AI notices and the AI entity context do not, so an
   owner with $100 credit and a $100 charge "owes $0" in search and "$100" everywhere else.
8. **QuickBooks leading.** The search answers, the AI prompt's past-due count and Home's owner tile apply
   `countsInBalance`; the Money hub, the desk, aging, Units, the member panel, email merge, AI notices and the AI
   briefing do not.
9. **Row caps.** The AI briefing reads the newest 500 charges (and 500 expenses); the Money glance and the
   Financials report age `charges.rows`, the Charges tab's first 200; Home reads 1000. In a larger community each
   total is short by whatever falls past the cap. Everything else reads `limit: -1`.
10. **Units total.** `unitsSummary.owed` drops a charge billed to an owner with no current home, so the Units page
    can show less owed than the Money hub. Aging by unit keeps it, under "No home".

## Cut list

One line per replacement: caller · what it computes now · what it should call. Lines marked *keep* need no change
beyond what the owner change brings them.

### Outstanding

| # | Caller | Computes now | Should call |
|---|---|---|---|
| O1 | `core/shared/money/summary.ts:147` | The open-charge filter, inline | Export it as `openCharges(charges, { leads })` and `owedCents(c)`; `summariseMoney` calls them. Adds the QuickBooks rule |
| O2 | `core/shared/reporting/ledger.ts` `delinquencyAging` (`PAID_OR_CLOSED`, amount − paid fallback) | Its own open test and owed amount | `openCharges` / `owedCents`; buckets stay. Aging route, books check, Financials report follow |
| O3 | `core/shared/home/glances.ts` `outstandingCharges`, `owed` | Not paid/canceled (drafts in), `counted`, remaining or amount − paid | `openCharges` / `owedCents`; `dueSplit`, `dueNowCount` and `bills.ts` follow |
| O4 | `glances.ts` `ageingBuckets`, `pastDue`, `daysOverdue` (Home "Past due" tile and meter, `useHomeTileValues.ts:128-130`; Home needs fact `:343`, `needs.ts`) | A second aging, in milliseconds from now | `delinquencyAging(...).totals` with the community's day (`localIsoDate`); past due = every bucket but `current` |
| O5 | `app/components/Admin/MoneyGlance.vue` (`outstandingRows`, `owed`, `ageing`, `pastDueTotal`) | A third copy of outstanding and aging, over the first 200 charges | The hub's `/api/org/money/summary` outstanding (the payments page already reads it) and aging from O2 |
| O6 | `app/components/Payment/FinancialsReport.vue:137-141` | Aging over `charges.rows` (first 200) | `/api/org/receivables/aging` totals, or pass the hub summary down |
| O7 | `core/server/utils/director-intel.ts` (charges read, `delinquencyAging`) | Aging over the newest 500 charges, no QuickBooks rule | Read open charges only (`OPEN_CHARGE_STATUSES`, `limit: -1`) through `openCharges` |
| O8 | `core/shared/search/intents.ts` `standing` (`my_balance`, `next_due`) | One owner's balance, net of credit, QuickBooks rule, due-now split | Move it to `member-balance.ts` as `memberStanding(charges, allocations, { leads, now })`; intents calls it. This becomes the per-owner owner |
| O9 | `core/app/composables/useHomeTileValues.ts:243-249` (owner's "owed" tile) | Inline due-now sum, no credit | `memberStanding(...).owedNow` (my-charges already carries the rows; add the owner's allocations) |
| O10 | `core/server/utils/member-balance.ts` `withOpenBalances` (email merge `outstanding_balance`, `ai-notices.ts:377`, `entity-context.ts:146`) | Open charges by member, no credit, no QuickBooks rule | `openCharges` with `leads`, then `withBalances` with the members' allocations (credit off), per Q1 |
| O11 | `core/shared/members/record.ts:59` (member panel) | Sum of open charges, no credit | `memberStanding` (per Q1) |
| O12 | `core/shared/search/intents.ts` `past_due` (and `needs_attention`) | Inline open filter, past due by UTC day, summed by home | `openCharges` + `agingByUnit` past-due buckets, the community's day |
| O13 | `core/server/utils/prompt-reads.ts:200` `pastDueUnits` | Count of homes past due, UTC day | The same as O12, counting rows |
| O14 | `core/shared/units/unit-tiles.ts` `owedByUnit` / `unitsSummary.owed`; read at `UnitsPage.vue:112` | Per home from open charges; homeless owner charges dropped from the total | Tiles: rows through `openCharges`. Total: `summariseMoney().outstanding` (or add a "No home" remainder) |
| — | `summary.ts` `summariseMoney`, `money/desk.ts`, `receivables/aging.get.ts`, `books-check.ts` | Already the owner or its callers | *keep* (books check stays the referee; its rule 3 compares readings that B.2 makes one) |

### Collected

| # | Caller | Computes now | Should call |
|---|---|---|---|
| C1 | `glances.ts` `collectionMonths` (Home "Collected" tile and sparkline, `useHomeTileValues.ts:132-135`; "Paid this month" `:175`) | `amount_paid` by `paid_at`, browser month | `collectedCents` per community month. Add `months` (twelve figures) to `/api/org/money/summary` rather than a new read on Home |
| C2 | `MoneyGlance.vue` `collectedLast30` | Charges' `amount_paid` over a rolling 30 days | The hub summary's `collected` (this month); the label changes from "last 30 days" to the month |
| — | `summary.ts`, `money/desk.ts`, `CollectionsDesk.vue`, `intents.ts` `dues_collected` | `summariseMoney` / `collectedCents` | *keep* |

### Income

| # | Caller | Computes now | Should call |
|---|---|---|---|
| I1 | `ledger.ts` `incomeEntriesFromAllocations` | Skips `credit_applied` and credit memos; no settled or Stripe-mode rule | Call `isCountedMoney(a, mode)` (from `countedAllocations`); takes `mode` |
| I2 | `core/server/utils/finance-rows.ts:19-22` (Finances page; `budgets/index.post.ts`) | Allocation read without `transaction.status`, `transaction.livemode` | Read both and pass the community's mode to I1 |
| I3 | `core/server/utils/funds.ts:81` `readFundRows` (fund report, so the Financials report's income) | Same gap | Same as I2 |
| I4 | `core/server/api/org/money/summary.get.ts` `yearIncome` (Reports "Income vs expenses" bar, `admin/payments/index.vue:186`) | `collectedCents` over the fiscal year from the books start | `incomeEntriesFromAllocations` over the same year, cut as Q2 decides |
| I5 | `app/components/Payment/FinancialsReport.vue:67-72` | Falls back to `incomeEntriesFromRequests` (charges' `paid_at`) when the fund data is missing | Allocations always |
| I6 | `scripts/data-export-worker.ts:415-418` | Same fallback when a community has no funds | Allocations always (they carry no fund requirement) |
| I7 | `core/server/utils/director-intel.ts:90-98` and its text | Allocations without `transaction` (memos, pending, failed, test rows counted); labelled "Collected to date" | Read `transaction.status`, `.livemode`, `.method`; label it "Money in to date". Its expenses read (500, no `paid` filter, dated `expense_date`) should be `finance-rows`' paid-expense read, so "Spent" matches Finances |
| I8 | `ledger.ts` `incomeEntriesFromRequests` | Charge-side income | Delete after I5 and I6 |
| — | `reporting/finances.ts` `buildFinances`, `books-check.ts` | `incomeEntriesFromAllocations` | *keep* (they inherit I1) |

Cut list: 24 replacements (O1–O14, C1–C2, I1–I8); the *keep* rows are not counted.

## Left out on purpose

- Per-charge arithmetic that decides what to bill or send, not a reported total: `billing/engine.ts`, `autopay.ts`,
  `interest.ts`, `payment-plan.ts`, `scripts/lib/plan-pass.ts`, the reminder total in `scripts/billing-worker.ts`,
  `payment-notify.ts` "still owed" on a receipt, `receipts/[id].get.ts`, `approval-headline.ts`,
  `ChargeCorrectionSheet.vue`, and `member-home.ts` `balanceSeries`/`paidThisYear` (an owner's own history).
- Past years (`bank/into-books.ts`, `past-report*.ts`): their "collected" is the worksheet's, before the books start.
- Cash at the bank (B.3's first number) is `fundBalances` (`core/shared/funds/balances.ts`), not one of the three
  here. Its allocation read (`readFundRows`, and the search's `fundAllocations`) has the same pending, failed and
  test-mode gap as I2; I3 fixes it for both.

## B.2 shape

Three packages, one per number, in this order: income (I1 first, since collected's predicate moves with it), then
collected, then outstanding. Each adds a fixture test that runs one community's rows through every former caller
in its section and gets one answer (plan §5 B.2 "Done when"); books check rule 3 is the existing cross-check to
extend for outstanding.
