# Plan — Past books worksheet (upload old bank statements, label them, keep them out of the books)

> Drafted 2026-12-12 against `payments-easy` at `108a5112`. Status: **PB.A built (`8a6ac3a0`); PB.0 to PB.9
> run after plan-payments-easy 3.4 and before its Phase 5** (Peter, 2026-12-13).
> Joins [plan-payments-easy.md](../../hoaconnect-payments-easy/docs/plan-payments-easy.md) as a new
> phase, run by the same conductor under its §7 rules.
> Builds on spec-payments-desk §21 (package 4.11, start date and opening balance under review),
> §7 (4.5, bank row to payment), §18 (4.8, unidentified money) and spec-bank-accounts §12 (names on payments).

---

## 0. Is it worth building?

**Yes, as a worksheet beside the books. No, as a draft mode inside them.**

Why yes:

- Most of it exists. `bank_transactions` already stores bank rows, already carries a confirmed
  `unit` or `vendor`, and rows dated before the start date are already set aside ("Before your
  start date"). Plaid's first pull is 730 days, so a linked account already holds 2026.
- It gives 4.11 its missing half. 4.11 opens the books on January 1 with one line,
  "Opening balance under review", and waits for an accountant's document to shrink it. The
  worksheet is how a board (or its accountant, working in the app) produces that evidence.
- Every unit confirmed on a 2026 row teaches the app that payer's bank name, so the 2027 feed
  suggests the right home from the first day.
- PayHOA's rollout imports balances somebody else worked out. Working them out is the hard part
  of switching, and nobody sells it. It is also a natural paid item (§7).

Why not a draft mode in the real books:

- `payment_allocations` has no status: every row counts in fund balances, the books check and the
  export. `money/summary` does not exclude draft charges. A draft flag on real payments and charges
  would have to be honoured by about twenty readers (balances, aging, statements, Ask the HOA,
  notices, autopay, late fees, the bookkeeper's pack), and one miss shows an owner a wrong balance
  or sends a notice for a 2026 bill.
- 4.11 already says how the past enters the books: an **opening adjustment** for a fund and a
  **Balance brought forward** for a home, each approved by the board. The worksheet feeds those two
  doors and adds no third one.

What it cannot do, and the screens must say so:

- Bank statements show what was **paid**, never what was **owed**. A home's old balance needs the
  expected dues as well (§2.4), and what it owed on the first day of the year.
- One deposit line can hold fourteen cheques. Splitting it needs the deposit slip or the cheque images.
- It is a cash record from statements, not reviewed books. It helps the accountant; it does not replace one.

---

## 1. Rules

1. **Nothing in the worksheet is money in the books.** No `payment_transactions`, `payment_requests`,
   `payment_allocations` or `payment_expenses` row is written from a label. No notice, late fee,
   interest, autopay run, balance or statement reads it. The one owner screen that does is Earlier
   history (§2.7), which shows a shared year as reference and adds to no total.
2. **Only dates before `books_start_date`.** From the start date on, the feed, Record as Payment (4.5)
   and Needs a name (4.8) are the tools. A community with no start date sets a draft one first.
3. **The bank is the proof.** Each uploaded statement carries its opening and closing balance; the rows
   must add up to the cent or the statement is not accepted. December's closing balance is the figure
   4.11's opening asks for.
4. **The past reaches the books only through 4.11's approvals**, each with the worksheet's figures
   frozen at the moment of asking and attached as the document.
5. Plan §3 and §7 hold: cents inside, pure logic in `core/shared/`, routes under `core/server/api/org/`,
   role check then module then the QuickBooks lead lock, new collections server-only with no Directus
   policy and added to the export map.

---

## 2. What gets built

### 2.1 Getting the rows in

| Source | How | Notes |
|---|---|---|
| A linked bank (Plaid) | Nothing to upload: rows back to 730 days are already in `bank_transactions` | The worksheet just opens on them |
| CSV from the bank's website | Upload, map columns once per account (date, description, amount or debit/credit, balance), preview, import | Pure parser, shared with 5.1's import where it can be |
| OFX / QFX ("Quicken" download) | Upload, no mapping | Carries the bank's own row ids and the ledger balance: the cleanest source |
| PDF statement | Read by the AI assistant into rows, then held to rule 3; anything that does not add up is shown beside the page for a person to fix | Last package, behind decision W4 |

An account that is not linked is a `bank_accounts` row with no connection, named by the person
(name, last four, fund). Uploaded rows are `bank_transactions` rows with `source: upload` and a link
to their import. A row that an import and the feed both hold (same account, date, amount and position
among equals) is kept once and reported as "already here".

The statement file itself is kept as a `hoa_financial_reports` row of type `bank_statement`
(board audience, draft), so the statements end up filed where the board already looks.

### 2.2 Labelling

One screen, Money › Bank › **Past Years**, a year at a time, built on the existing feed table.

- A label is one or more **lines** on a bank row that add up to the row: what it is (owner payment, with the months it is for;
  paid ahead for after the start; expense, move between our own accounts, interest earned, other income, bank fee, refund to an owner,
  not ours), the **home**, the **fund**, the **category**, a vendor, a note.
- Categories are the one shared list in code (`core/shared/finance/categories.ts`, made in
  [plan-finance-dashboard.md](plan-finance-dashboard.md) FD.1): its expense categories, plus dues,
  assessment, late fee, interest earned, other income. No chart of accounts (plan §0 stands). A
  shared past year then appears on the Finances dashboard beside live years (that plan's §5).
- **Split** turns one deposit into several lines, one per cheque.
- Suggestions, never applied without a person: the payer's remembered bank name (exists), "you labelled
  this payee this way last time", an amount equal to a home's dues, the existing transfer pairing.
- Bulk: select rows, label them together; "Label all 11 like this".
- Progress per month and account: rows labelled, dollars labelled, and the add-up proof.

### 2.2a Splitting mixed money by fund, and the AI review (Peter, 2026-12-12)

The case: owners paid by Zelle into one account, one payment often covering dues, the reserve
contribution and an assessment, or several months at once. The money was never separated.

**The split is arithmetic, done by code.** Once a row has its home, `proposeFundSplit` (pure) reads
the past rates (§2.4) and proposes the lines: "$480.00 from Unit 4B on Mar 3 = $400.00 Operating
+ $80.00 Reserve savings (March)". A payment of two months, a short payment and an overpayment each
have a stated rule (oldest month first, in the community's apply order; what is left over is a line
"Not explained yet"). The person confirms or edits. The year's result per fund is the figure the
segregation needs: "Reserve savings should hold $23,040.00 of what was collected in 2026; $9,600.00
was moved there. Operating owes Reserve savings $13,440.00", which becomes an opening adjustment
and a real transfer at the bank.

**The AI assistant reviews; it never labels on its own and never does the sums.** "Review with the
Assistant" on a month, a filter or a selection sends those rows and answers with suggestions, each
with its reason, shown as "Suggested by the assistant" until a person confirms:

- the home, where the whole-name matcher finds nothing: a nickname, a spouse, an LLC, a memo that
  says "4B jan feb", a payer who appears on the owner list under another spelling;
- what a row is, from its wording: a vendor, a bank fee, interest, a move between the community's
  own accounts, an owner refund;
- months covered, from the memo and the amount, handed to `proposeFundSplit` for the cents;
- things to look at: a home with eleven payments in a twelve-month year, a payment twice in one
  week, a round amount matching no rule, a payer who matches two homes.

It also answers questions over the worksheet ("which homes paid nothing in August?", "list every
Zelle payment with no home yet") from the same rows.

Guards: account numbers and Zelle reference numbers are stripped before anything is sent; only the
rows asked about, the unit list with owner names and the past rates go; the request runs under
main's AI-access policy and the token plan; every suggestion and who confirmed it is kept on the
line (`suggested_from: assistant`, with the reason). Lines the assistant suggested that a person
has not confirmed count as unlabelled everywhere.

### 2.3 Year summary

Per account and month: opening, money in, money out, closing, and whether it adds up. Per fund and
category: the year's totals, each opening its rows (plan rule 5). Headed **"From bank statements. Not
reviewed."** Download as PDF and as a CSV of every labelled line for the accountant (joins 4.10's pack
as `past-<year>.csv`).

### 2.3a Compare with the old treasurer's records (Peter, 2026-12-13)

For a community whose old records are a spreadsheet of totals with no dates (the case that asked
for it: lump Zelle payments for operating and a special assessment, no memos, one account).

- **In:** per year, one row per home: the total the old records say it paid, and optionally that
  total split into dues and assessment. Pasted or uploaded as CSV, homes matched by unit label with
  the unmatched listed. No dates needed.
- **Out:** a table per home: the old records, what the labelled bank rows show, the difference, and
  a plain reason for the usual gaps ("one payment missing from the bank", "a deposit not in the old
  records", "no deposits labelled to this home"). A total line: old records against labelled owner
  payments, with the dollars not yet labelled beside it. Tapping a bank figure opens its rows, so a
  relabel moves the difference at once. Where the old records split dues from assessment, those
  columns are compared too; the bank side of that split is `proposeFundSplit`'s arithmetic, so a
  difference there is marked "for the accountant", not wrong.
- **Never:** it changes no figure, labels no row and feeds no balance, fund figure, adjustment or
  owner screen. The bank stays the record; the old records are a witness. The comparison is part of
  the year summary's PDF ("Compared with the treasurer's records: 32 agree, 4 differ"), so the board
  keeps a written trail.

### 2.4 What each home owed

**Past dues were different amounts (Peter, 2026-12-12), so what was owed is a dated history, not
one rule per year.** Setup for the worksheet holds **past rates**: each is "from this month, these
homes owe this much, split this way between funds".

| From | Who | Amount | Where it goes |
|---|---|---|---|
| Jan 2025 | Every home | $380.00 a month | $380.00 Operating |
| Jan 2026 | Every home | $400.00 a month | $320.00 Operating, $80.00 Reserve savings |
| Jul 2026 | Units 3A, 3B, 4A (larger) | $460.00 a month | $368.00 Operating, $92.00 Reserve savings |
| Mar 2026 | Every home, once | $1,200.00 roof assessment, due Mar 15 | Roof assessment |

A rate runs until a later one for the same homes replaces it. Who: every home, a group, one home.
Amount: the same for all, a per-home amount, or by percent interest (4.2's three methods and its
pure plan, read for a past period). Frequency: monthly, quarterly, yearly, or once. A home can be
overridden for a month (a waiver, a sale mid-month). The rates are worksheet records only: they
never become `payment_schedules` and the billing worker never reads them.

From the rates the app works out, per home and per month, what was owed and to which fund. That
one table drives three things: the fund split of each payment (§2.2a, by the rate in force for the
month the payment covers, not the month it arrived), the "an amount equal to this home's dues"
suggestion, and the grid.

The grid, one row per home: owed on the first day of the year (typed, 0 by default; the earlier
year's closing difference when that year has a worksheet), owed for the year from the rates,
**paid** (from the labels), and the difference, with the months behind each figure. Posts nothing.

Where the rates are not known for certain, the summary can suggest them from the payments
themselves ("31 of 36 homes paid $400.00 in each month from January; 5 paid $460.00 from July") for
a person to confirm against the minutes or the budget. A rate entered this way is marked "taken
from payments, not from a record" until someone attaches the budget or resolution that set it.

### 2.4a Money paid ahead, and a rate that changed (Peter, 2026-12-12)

Many owners pay early: December's deposits are largely January's dues. So every owner-payment line
carries **the months it is for**, separate from the day it arrived, and the fund split and the grid
read the months, never the arrival date.

**How the months are proposed** (a person confirms; the assistant may suggest from a memo):

1. Months the home still owes, oldest first, at each month's own rate.
2. When nothing is owed, the next months not yet paid.
3. An amount that equals **next** month's rate and not this month's (a December payment of $420.00
   when December is $400.00 and January is $420.00) is proposed for next month even if this month
   is open, and the row says why.
4. "For January" typed by a person, or read from the memo, overrides 1–3.

**When the rate changed between paying and the month paid for.** The month is always owed at its
own rate; the payment is whatever arrived.

| Paid in December for January | January's rate | Result |
|---|---|---|
| $400.00 (the old rate) | $420.00 | January is $20.00 short. It shows on the grid as owed for January, not as a December problem |
| $420.00 (the new rate) | $420.00 | January paid in full; December unaffected |
| $1,200.00 for the quarter, rate rises in February | $400.00, then $420.00, $420.00 | January paid, February paid, March $40.00 short |
| $420.00, January's rate later found to be $400.00 | $400.00 | $20.00 over: carried to February, or shown as credit at year end |

The fund split follows the same months: $420.00 for January splits by January's fund lines, so a
reserve contribution that began in January is counted for the December payment that paid January.

**Across the start date** (the case that touches the live books). Money that arrived before the start
date for months on or after it is a line of kind **paid ahead**. It is not income of the past year
and it is not moved to any fund by an adjustment: the cash is already in the opening bank balance,
and the summary shows it on its own row, "Paid ahead for 2027: $14,280.00, 34 homes".

It goes live as 4.11's credit (§21.5, "They paid ahead"): a credit on the home, approved by the
board, held in Operating like any credit, and applied by the billing worker to January's real
charges in the community's apply order. January's charge is made by the live schedule at the live
rate, so a rate change needs no special rule: $400.00 of credit against a $420.00 January bill leaves
$20.00 to pay, and the owner's notice says "Covered by your credit: $400.00. Left to pay: $20.00."
A credit larger than January carries to February. Because the credit is applied to real charges,
each fund receives its share then, exactly as for a live payment.

**Timing.** These credits should be on the homes before the first live dues run, or owners who
paid in December receive a January bill. Package PB.A does only this and needs only 4.11, so it runs
ahead of the rest. If it is not ready, the first run's new-bill notices for those homes are held
(PB.A's fallback switch: "Hold January notices until paid-ahead credits are posted"), never sent and
corrected afterwards.

### 2.5 Into the books

- **Ask for an Adjustment** from a fund's total: opens 4.11's sheet filled in ("Move $8,000.00 from
  under review to Reserve savings, 2026"), with the frozen summary attached.
- **Bring Forward Balances** from the grid: pick the homes with a difference, review, send to the board
  as one batch (5.2's batch, built on 4.11's `broughtForwardCharges`). Owners get 4.11's notice only
  when the board approves.
- **Post Paid-Ahead Credits**: every paid-ahead line for months after the start, one credit per home,
  one batch to the board (§2.4a).
- A year can be **closed**: labels become read-only and the summary stops changing. Reopening is an
  admin action with a reason, written to the Community Ledger.

### 2.6 What goes live, and what stays a record

There is no switch that turns the worksheet's rows into live payments and charges. A past year goes
live as **its results**, each through a board approval, and the rows stay behind them as the
evidence.

| From the worksheet | Becomes, live | How |
|---|---|---|
| A fund's share of past cash | The fund's opening balance | Opening adjustment (4.11) |
| What a home still owed | "Balance brought forward" on the owner's account | Batch, board approval |
| What a home paid ahead | A credit applied to its first live bills | Batch, board approval (§2.4a) |
| "Operating owes Reserve savings $13,440.00" | A transfer between funds, confirmed by the bank feed | The existing transfer approval |
| The payer's bank name for each home | Suggestions on the live feed | At once, on confirming a row |
| The statements | Filed under Financial reports | At once, board audience |
| The year itself | A read-only **past year on record**: the summary for the board, and each home's history on its unit page ("Before Jan 1, 2027, from bank statements") | Closing the year |

Why the rows are not converted: a live payment has to pay a live charge, and making both for every
home and month of a past year would post income a second time (the cash is already in the opening),
reopen late fees and interest on old months, and put a year no accountant reviewed into every
owner's statement as if it were billed here. The results above carry the same information into the
books once, with the board's name on it.

### 2.7 Earlier history for owners (Peter, 2026-12-12)

The live account stays HOA Connect's own: the balance, the ledger, statements, receipts and the
year-end statement count only what was billed and paid here, plus any brought-forward balance or
credit. Past years are shown to owners **beside** it, as a reference that can never change a balance.

**Publishing.** A closed year has **Share with Owners** (admin or Treasurer; the board's choice per
year, off by default; it can be taken back). Before it is shared, the Treasurer can open any home's
page exactly as its owner will see it.

**What an owner sees.** On My account, under the live ledger, a section **Earlier history**, one
year at a time:

```
2026 · From the association's bank statements. For reference; not part of your balance.
            Owed        Paid       Paid on
January     $400.00     $400.00    Dec 28, 2025 (Zelle)
February    $400.00     $400.00    Feb 2
March       $400.00     $0.00
Roof        $1,200.00   $1,200.00  Mar 14
…
Year        $6,000.00   $5,600.00   Short by $400.00
```

Where a balance was brought forward, the year's foot links to it: "$400.00 was added to your
account on Jan 15, 2027 as Balance brought forward", so the reference and the live line agree and
the owner can see where the live figure came from. A year the board did not bring forward says
"No balance was carried into your account from this year."

**What an owner never sees:** another home; the bank's wording or the payer's name on a row (date,
amount, method and months only: the payer may be a spouse, a tenant or a previous owner); anything
dated outside their own ownership of the home, so a buyer does not read the seller's payments; rows
not yet confirmed by a person; the worksheet, the fund split or the community summary. Tenants see
nothing. Ask the HOA may answer from a shared year for that owner only, and says "from the
association's earlier records" each time.

**"Something Looks Wrong."** One action per year for the owner: a note, and optionally a photo of a
cheque or a bank confirmation. It reaches the Treasurer as an item on that home in the worksheet
and never changes a figure by itself. This is also the cheapest check the board has: sharing a year
**before** bringing balances forward lets every owner confirm their own months first (the
recommended order, and the sheet says so).

**History with no bank statements.** A community that has a ledger from its old system instead
(PayHOA's export, a spreadsheet) can load it as reference history: one row per home, date,
description, charged, paid. It shows to owners in the same section, headed "From the association's
earlier records", and feeds nothing else: no fund figures, no adjustment, no brought-forward
proposal. Mixing the two sources in one year for one home is refused.

**After sharing**, a change to a shared year (reopen, relabel) is listed on the year for the board,
and an owner whose figures changed sees "Updated Mar 4" on that year, not a notice.

---

## 3. Records (one script, one apply)

`scripts/add-past-books.ts`, dry run by default.

| Collection | Fields |
|---|---|
| `bank_transactions` (add) | `source` (`plaid` · `upload`, default `plaid`), `statement_import` (M2O), `running_balance` (decimal, null) |
| `bank_statement_imports` (new) | `organization`, `account`, `format` (`csv` · `ofx` · `pdf`), `period_start`, `period_end`, `opening_balance`, `closing_balance`, `row_count`, `adds_up` (boolean), `gap` (decimal), `file`, `report` (M2O `hoa_financial_reports`), `column_map` (JSON), `state` (`draft` · `imported` · `removed`), `client_key`, author fields |
| `bank_row_lines` (new) | `organization`, `row` (M2O `bank_transactions`, CASCADE), `amount`, `kind`, `unit`, `member` (null), `fund`, `category`, `for_months` (JSON: month and cents, null), `months_by` (`rule` · `person` · `assistant`), `vendor`, `note`, `suggested_from`, `confirmed_by`, `confirmed_at` |
| `past_years` (new) | `organization`, `year`, `state` (`working` · `closed`), `opening_owed` (JSON: per home, owed on the first day), `overrides` (JSON: per home and month), `closed_at/by`, `reopened_reason`, `old_records` (JSON: per home, the total paid and an optional dues and assessment split, from §2.3a; null) |
| `past_years` (add to the row above) | `shared_at`, `shared_by`, `unshared_at`, `source` (`statements` · `reference_ledger`) |
| `past_reference_rows` (new) | `organization`, `year`, `unit`, `date`, `description`, `charged`, `paid`, `import` — reference history loaded without bank statements |
| `past_year_notes` (new) | `organization`, `year`, `unit`, `member`, `note`, `file`, `state` (`open` · `answered`), `answer`, `answered_by/at` — an owner's "Something Looks Wrong" |
| `past_rates` (new) | `organization`, `from_month`, `scope` (`all` · `group` · `unit`), `units` (JSON ids), `method` (`equal` · `unit_rate` · `percent_interest`), `amount`, `unit_amounts` (JSON, null), `frequency` (`monthly` · `quarterly` · `yearly` · `once`), `due_date` (once only), `title`, `fund_lines` (JSON: fund and cents or share), `basis` (`record` · `from_payments`), `document` (file, null), author fields |
| `opening_adjustments` (add) | `past_year` (M2O), `worksheet_snapshot` (JSON: the figures as asked) |

All new collections join `SERVER_ONLY_COLLECTIONS` and the export map (full tier). Run
`pnpm snapshot:layout` after the apply.

---

## 4. Who

| Action | Who |
|---|---|
| See the worksheet and summary | admin, `money:read` seats, the `bookkeeper` grant (4.10) |
| Upload or remove a statement; add an unlinked account | admin, Treasurer, Secretary (`records:keep`, PB.9c) |
| Label, split, ignore | admin, `money:enter` seats, and the `bookkeeper` grant (decision W2) |
| Edit past rates and the per-home grid; close a year | admin, Treasurer, Secretary |
| Reopen a closed year | admin |
| Ask for an adjustment or bring balances forward, from the worksheet | admin, Treasurer, Secretary; the board decides, never the requester. 4.11's own writes stay admin, Treasurer |
| Share a closed year with owners, or take it back; set an owner's Owned Since | admin, Treasurer, Secretary |
| Billing owners (schedules, charges, unit rates, late fees) | admin, Treasurer (`money:bill`), unchanged |
| Owners | Their own home's shared years only (§2.7), and Something Looks Wrong. Never the worksheet |
| Tenants, managers without a grant | Nothing |

Gate: `requireAnyModule(payments, funds)`, not `bank_feed`, so a community with no Plaid link can
still upload (decision W3). Refused while QuickBooks leads and on demo communities (read only there).

---

## 5. Packages

Same status marks and conductor rules as plan-payments-easy §5 and §7.

| Id | Model | Depends | Package | Done when | Status |
|---|---|---|---|---|---|
| PB.0 | Opus | 4.11, 4.5a | Spec `docs/spec-past-books.md` from the code as it is then: the dedupe rule against feed rows, the line model beside `bank_transactions.unit`, every reader of `bank_transactions` checked for uploaded rows, the fixed category list, screens at 375 and 1280 | Committed; any new design call put to Peter in one message || ☑ `5d8bb7e5` (Opus), merged `54e03f15`: `docs/spec-past-books.md`; its §15 build order replaces PB.1–PB.9 below. Schema gaps filled: `past_years.opening_funds`, `past_rates.stream` (dues and an assessment side by side), `old_records.covers`; unlinked accounts as `manual:<uuid>` with a `statements` status; the worksheet gets its own access helper (the bookkeeper grant has no bank access); the new bank fields closed to HOA Admin. Three calls put to Peter (§17 P1, P9, P14) |
| PB.1 | Sonnet | PB.0 | Schema script (dry run), hand-written types, export map, `SERVER_ONLY_COLLECTIONS` | **Stop for Peter to apply** || ☑ `49ba8ecb` (Sonnet), fast-forward. `scripts/add-past-books.ts` (`pnpm add:past-books`): six new collections with no policy (`bank_statement_imports`, `bank_row_lines`, `past_years`, `past_reference_rows`, `past_year_notes`, `past_rates`), `bank_transactions.source`/`statement_import`/`running_balance`, `opening_adjustments.past_year`/`worksheet_snapshot`, the `statements` account status; hand-written types; FULL_ONLY export (P14). Conductor dry run from the main checkout 2026-12-13: 158 changes, no permission row touched (live has no write rule on the new bank fields). **Applied by Peter 2026-12-13** (158 changes; a rerun finds none); layout snapshotted and types regenerated from live (same fields as the hand-written ones, order and comments only), typecheck clean. For PB.2: `client_key` is unique table-wide, store it as `<organization>:<clientKey>` |
| PB.2 | Opus | PB.1 | Pure `core/shared/bank/statement-import.ts`: CSV (mapped columns, debit/credit or signed, quoted cells, US dates), OFX/QFX, the add-up proof, the dedupe against existing rows. Routes: preview, import, remove an import (only while none of its rows is labelled or matched) | A year of CSV and a year of OFX fixtures import, add up, and a second upload of the same file adds nothing; a file with a missing row is refused with the gap named || ☑ `7b774a59`, `9abbd153` (Opus), fast-forward. `statement-import.ts` (CSV signed or debit/credit, OFX/QFX, the add-up proof, the jump named, `dedupeImport`); `past-books/imports/*` (preview, import with replay on `<org>:<clientKey>`, remove) and `accounts.post.ts` (`manual:<uuid>`, status `statements`); `FEED_ONLY` in `past-rows.ts`; `past-access.ts` (§11) ready for PB.4. **P1 built:** record-payment, record-unidentified, payout match, deposit match and transfer pairing answer 409 `before_start` on a pre-start Plaid row; uploaded rows refused there, by the row patch (notes aside) and by the three match-undo routes; feed, matches, payout candidates, accounts trend, holdings, fund vs bank and the finances count leave uploaded rows, pre-start rows and `statements` accounts out (byte-for-byte fixture; turning `FEED_ONLY` off fails it). Departs from §3: match-undo still lets a pre-start Plaid row be unmatched, so an older match can be undone. Left for PB.3: the statement file and its Financial reports entry (`file`, `report` stay null); Setup › Bank needs its own list of `statements` accounts (`GET bank/accounts` leaves them out); the feed's `beforeStart` flag has no screen yet. Conductor checks: full suite 11,676 in 757 files, typecheck clean, lint 67, books green on all but transition-test |
| PB.3 | Sonnet | PB.2 | Upload sheet (file, account, column map remembered per account, preview with the proof), unlinked accounts in Setup › Bank, the statement filed under Financial reports | Walked on the test community with a real bank's CSV export, phone and desk || ☑ `96b0e903` (Sonnet), fast-forward. Upload sheet (column map per account, preview with the proof, already-here rows); the CSV/OFX filed with a draft board `bank_statement` report; past statements and This Is the Account I Uploaded in Setup › Bank (two new routes); "Before your start date" on the feed. Departs: pre-start rows keep Undo Match, Put Back and Choose Unit or Vendor; Ready to Record leaves them out and shows a count. **Walk moved to PB.9** (a real bank's CSV on phone and desk, and whether Directus accepts CSV/OFX file types). Gap until PB.5: Setup › Bank is admin-only, so the Treasurer cannot upload yet. Conductor checks: full suite 11,697 in 759 files, typecheck clean, lint 67, books green on all but transition-test |
| PB.4 | Opus | PB.1 | Pure `core/shared/bank/row-lines.ts` (lines sum to the row, kinds and what each requires, suggestions) and the label routes: set, split, bulk, ignore, clear. Confirming a home still remembers the payer's name through the existing route | Tests: a split that does not add up is refused; a bulk label of 11 rows is one request; a closed year refuses | ☑ (Opus, branch `claude/reverent-yonath-398657`). Pure `row-lines.ts` (`lineRefusal`: sum to the cent with the gap, sign per kind and per row, home/category/fund/note/months per kind, after-start and closed-year; `rowState`, `singleHomeOf`, `suggestLines`, `normaliseLine`); §5's `PAST_INCOME` keys in `categories.ts`. Routes: `PUT`/`DELETE rows/[id]/lines` (set, split, clear), `POST rows/[id]/ignore` (a `not_ours` line), `POST lines/bulk` (≤ 500; per-row lines or one label for the whole of each row; one delete, one create, one party write whatever the size), `GET`/`POST years`. The party writer is now `writeRowParties` (`core/server/utils/bank-party.ts`), shared by the feed's `party.post.ts` and labelling: one home → row's home set and the wording remembered; several → home cleared, nothing remembered; a different home already on the row → 409 `party_differs` unless `replaceParty`. A row's fiscal year is made on its first label (same one-source check). FD.6 mirror: `TYPED_MONTHS` in `past-lines.ts` is null; a test fails once a typed-months collection is in the schema types without being named there. Departs: owner payments may be confirmed with no fund or months (Split by Fund, PB.6a, fills them); `suggestLines` has no route yet (PB.5/PB.6a). Checks: 25 route + 18 pure tests, 29 neighbouring files (602) green, typecheck clean, audits green, lint clean on touched files, books green on payments-test. Conductor checks: full suite 11,740 in 761 files, typecheck clean, lint 67, books green on all but transition-test |
| PB.5 | Sonnet | PB.3, PB.4 | Past Years screen: year picker, month and account progress, the row table with inline label, split and bulk, filters (unlabelled, by home, by fund) | 200 rows labelled on the test community without leaving the page; keyboard-only labelling works at the desk || ☑ `66e707e7` (Sonnet), fast-forward. Past Years page (year progress, views and filters, inline editor, bulk label in one request, desk keys, phone sheet), upload for §11 roles (the bookkeeper sees none), nav for money readers and the bookkeeper; added `GET past-books/years/[year]` (PB.4 had no read route); refusal texts shared in `core/shared`. Departs: paging on screen, no year tabs, proof dots, Split by Fund (PB.6a) or computed suggestions. Walks moved to PB.9 (200 rows, keyboard-only incl. the home search, phone sheet, bookkeeper's way in). Conductor checks: full suite 11,762 in 762 files, typecheck clean, lint 67, books green on all but transition-test |
| PB.6 | Sonnet | PB.5 | Year summary (per account and month, per fund and category), its PDF and CSV, the per-home grid (owed from the past rates, paid, difference); **Compare with the treasurer's records** (§2.3a) | The summary's closing balance equals the December statement; every total opens its rows; pasted totals for 36 homes show the 4 that differ with their reasons, relabelling a row moves its difference, and no figure or label changes from the paste | ☑ `c5daf799` (Sonnet). Summary, Homes and Compare tabs on Past Years; `past-summary.ts`, `old-records.ts`; `GET years/[year]/summary` (+ `.pdf`, `.csv`, `?part=compared`), `PUT years/[year]` (old records only). Departs: the grid has no owed or difference columns and no `opening_owed` input (PB.6a, with the past rates); a payment on another home is offered as the clue only when that home shows that much too much; `past-<year>.csv` is not yet in 4.10's pack; no browser walk (PB.9). Conductor checks: full suite 11,791 in 766 files, typecheck clean, lint 67, books green on all but transition-test |
| PB.A | Opus | 4.11 | **Paid ahead before the start** (§2.4a), ahead of the rest and without the worksheet: a paste-in list or grid (home, amount, note), one batch to the board, each approved line posted as 4.11's credit and applied by the worker to the first live charges; the switch that holds new-bill notices for listed homes until the batch posts. No schema beyond 4.11's unless PB.0 finds one. PB.7 later fills the same batch from paid-ahead lines | 34 homes credited in one approval; the January run leaves $0.00 on a home that paid the live rate and $20.00 on one that paid the old rate; no new-bill notice goes to a held home before its credit posts; books check green | ☐ |
| PB.7 | Opus | PB.6, 4.11 | Into the books: Ask for an Adjustment and Bring Forward Balances (batch) from the worksheet with the frozen snapshot; Post Paid-Ahead Credits from the lines; close and reopen a year, and the read-only past year on record (§2.6). Books check rule 21: lines sum to their rows, every imported statement adds up, no allocation or charge points at a worksheet row, a posted adjustment's snapshot equals its amount | An approved $8,000.00 adjustment moves the line under review; five homes brought forward in one batch read the same as 4.11's single ones; books check green | ☑ (Opus, branch `claude/amazing-lichterman-9d88b3`). Pure `core/shared/bank/into-books.ts` (per-fund proposals `should hold − fundOpeningNow` capped by the line and `availableToMove`; brought-forward and paid-ahead proposals per home, paid-ahead net of every credit already on a paid-ahead list, PB.A's included, never taking one back; close problems). PB.A's batch generalised: `openingBatchOf` reads `{paidAhead: true}` and `{batch: "paid_ahead"\|"brought_forward"}`, `postOpeningBatch` posts both (credits, or 4.11 brought-forward charges with notices), the 4.11 ask and batch writers moved to `opening-writers.ts` and shared with the 4.11 routes. Routes under `years/[year]`: `GET books`, `POST adjustments` (with `past_year`, `worksheet_snapshot` and the summary PDF as its document), `POST brought-forward`, `POST paid-ahead`, `POST close` (refused while rows are unlabelled, the year does not add up or an adjustment from it waits), `POST reopen` (admin, reason required); ledger `past_year_closed`/`past_year_reopened`. UI: "Into the books" under Summary (funds) and Homes (lists), Close Year / Reopen Year on the worksheet; the summary PDF gains the per-fund table. Books check **rule 23** (rule 21 and 22 were already taken): lines sum to their row, imported statements add up, no payment, allocation or charge from an uploaded row and no match on one, no uploaded row on or after the start and no earlier row matched to a later deposit, a posted adjustment's snapshot equals its amount. Departs: rule number 23 not 21; brought-forward balances land in Operating (4.11's owner line has no fund split); asks only from the last year before the start; no screen for `opening_owed` or per-month overrides (§14 asks for none; route only, from PB.6a); no browser walk (PB.9). Checks: 11 route + 8 rule tests, 26 neighbouring files (500) green, typecheck clean, audits green, lint clean on touched files, books green on payments-test, demo, demo-classic (rule 23 checks 0 there: no past years yet); transition-test fails 1, 2, 13 as known. Merged `b2cc2de3`. Conductor checks: full suite 11,872 in 773 files, typecheck clean, lint 67, books green on all but transition-test. Brought-forward balances to Operating only: split by fund in PB.7b (Peter, 2026-12-13) |
| PB.7b | Opus | PB.7, PB.6a | Brought-forward balances split by fund (Peter, 2026-12-13): PB.7 posted every home's owed amount to Operating; split it by fund from PB.6a's past rates, one 4.11 owner adjustment per fund (`opening_adjustments.fund`), still one board approval per batch. Spec: `spec-past-books.md` §15 PB.7b | The driving case starts with assessment arrears in the assessment fund; books green | ☑ (Opus, branch `claude/pb-7b-fund-split-45bbcf`). Pure `broughtForwardFunds` in `into-books.ts`: per fund, owed (the owed table over every worksheet month; a line with no fund, or a closed fund, is Operating's) − paid (confirmed owner payments for those months carrying the fund) − brought forward already in that fund; the home's amount shared by those figures with `fundShares`, so exact arrears come out exact. No rate → Operating whole (`no_rate`); nothing owed by fund (a typed first-day balance) → Operating whole (`not_by_fund`); both named on the proposal (`fallbackWords`) and in the route's `toOperating`. `POST brought-forward` writes one 4.11 `owner` adjustment per fund, still ONE approval; the Operating part keeps `fund` null (4.11's default, so all-Operating homes are byte-for-byte PB.7's), any other fund is set and rides on the batch item (`fundId`). Each line's snapshot carries its own `amountCents` (rule 23) with `fundId` and `homeCents`. Posting was already by `adjustment.fund` (`broughtForwardCharges`), so the charge is in its fund and `allocatePayment` fills that fund. Batch phrases, the approvals queue, the outcome notice and Past Years' lists count homes, not lines (`batchHomes`). 4.11: an owner phrase names a fund when set ("… owed by Owner 1 to Special assessment"); a credit with a fund is refused (`credit_fund`: credits are held in Operating). `GET books` adds `funds`, `fallback`, `fallbackWords` per home; the Homes list shows the split and the fallback. No schema change. Checks: 11 pure + 2 route tests; 26 neighbouring files (896) green, full books check over the route fixture has no failing rule before or after posting; typecheck clean, 31 audits green, eslint clean on touched files; books green on payments-test, demo, demo-classic; transition-test fails 1, 2, 13 as known. No browser walk (PB.9: the split line and fallback under Homes). Conductor checks: full suite 11,885 in 774 files, typecheck clean, lint 67, books green on all but transition-test |
| PB.7a | Opus | PB.7 | **Earlier history for owners** (§2.7): Share with Owners per closed year, the owner's view on My account built from one pure reader (`core/shared/money/earlier-history.ts`: own home, own ownership dates, confirmed lines only, no bank wording), preview as an owner, the link to a brought-forward line, Something Looks Wrong, the reference-ledger CSV import, Ask the HOA reading a shared year. No balance, statement, notice or books-check reader touches it | An owner of a home bought in June sees June onward only; a two-home owner sees each home apart; the live balance, statement PDF and books check are byte-for-byte unchanged by sharing; an unshared year returns nothing to the owner's route; a note with a photo reaches the Treasurer || ☑ (Opus, branch `claude/quizzical-gates-71213c`). Pure `core/shared/money/earlier-history.ts` (`earlierHistory`: one home, one year, cut to the owner's own ownership dates by day, confirmed `owner_payment` / `paid_ahead` / `owner_refund` lines only, months by `for_months` so a January paid on Dec 28 shows in January; owed from `owedTable`; method word Check / Zelle / Bank transfer from the wording, which never leaves; foot, brought-forward link from posted owner adjustments of that year, "Updated Mar 4" when a line was confirmed after sharing; reference-ledger rows the same way; `ownershipOf`: owner links only) and `core/shared/bank/reference-ledger.ts` (parse home, date, description, charged, paid; match by PB.A's home key). Server `core/server/utils/earlier-history.ts`. Routes: `GET /api/org/my-account/earlier-history` (shared years only: `shared_at` set, `unshared_at` null; two reads), `POST …/earlier-history/notes` (multipart, photo to Records › Opening balances with the `record-` mark), `POST years/[year]/share` and `/unshare` (a statements year once closed, a reference year once it has rows; ledger `past_year_shared` / `past_year_unshared`, board only; **no email, no notice**), `GET years/[year]/owners`, `GET years/[year]/owner-view?unitId` (admins, Treasurer; cut at today's owner), `POST notes/[id]/answer` (owner reads it on My account; no email), `GET notes/[id]/file`, `POST reference` (`dryRun`, all or nothing; refuses a missing home, a row on or after the start, a statements year or typed months; makes `reference_ledger` years), `DELETE reference/[key]` (refused while shared). UI: My account › Earlier history (`Payment/EarlierHistory.vue`, `EarlierYear.vue`, one year at a time, Something Looks Wrong sheet with a photo); Past Years › Owners tab (`PastBooks/Owners.vue`: Share With Owners / Unshare, preview as an owner, notes with Answer, reference loads with Remove) and Load Earlier Records (`ReferenceSheet.vue`, desk only). Departs: Ask the HOA reading a shared year not built; a change after sharing shows the owner "Updated" but is not yet listed for the board; notes sit on the Owners tab, not on the home's rows; a link with no `start_date` counts as owned from the beginning; representatives see nothing (owners only). No browser walk (PB.9). Checks: 14 route, 16 pure, 3 import-graph, 4 parser, 5 component tests; 39 neighbouring files (764) green; typecheck clean; 31 audits green; lint 67. Conductor checks: full suite 11,925 in 779 files, typecheck clean, lint 67, books green on all but transition-test. Owner links with no `start_date`: fixed in PB.9 (Peter, 2026-12-13) |
| PB.6a | Opus | PB.6 | Pure `proposeFundSplit` (§2.2a) from the past rates: one month, several months, short, over, a mid-year rate change, and the months a payment is for (§2.4a rules 1–4); "Split by fund" on a row and in bulk; the per-fund "should hold / was moved / owes" figures on the summary. Reads what was owed from `core/shared/bank/past-rates.ts` (pure: rates in force per home and month, replaced by a later rate, overrides, a payment split by the rate of the month it covers) and the Past Rates sheet with "suggest from payments" | Tests for each case to the cent; a payment made in January for December is split at December's rate; a rate change in July changes only July onward; 40 Zelle rows for ten homes split in one bulk step and the fund totals equal the grid's | ☑ (Opus, branch `claude/recursing-turing-ca273c`). Pure `past-rates.ts` (`owedTable`: per stream and per home replacement, assessments side by side, once/quarterly/yearly, `equal`/`unit_rate`/`percent_interest` on today's weights, fund lines in cents or basis points through `fundShares`, overrides scaled; `rateRefusal`; `suggestRates`), `fund-split.ts` (`proposeFundSplit` with the §6.2 rules, `proposeFundSplits` in date order per home), `past-year-figures.ts` (`fundFigures` §7.4 with typed or carried first day and where each fund's money sits; `pastYearFigures` §7.5 for FD.5). Routes: `GET`/`PUT rates`, `POST rates/suggest`, `POST rows/split-by-fund` (proposes; confirming is `lines/bulk`), `PUT years/[year]` now also takes `openingFunds`, `openingOwed`, `overrides`; the summary answers `fundFigures`, `hasRates` and the grid's owed, owed at start, difference and months behind. UI: Rates tab (add, edit, remove, Suggest From Payments), Split by Fund in the selection bar (totals by fund, skipped rows named, one confirm), Homes owed/difference columns, Summary's "What each fund should hold" with Type First-Day Balances. Departs: a `once` rate replaces nothing; an assessment whose amount changed can only be expressed as two assessments (spec: assessments never replace); the first day's fund balances carry from the earlier worksheet year whether or not it is closed; no screen yet for `opening_owed` or per-month overrides (route only); fund figures are not in the PDF; the adjustment proposal (`should hold − fundOpeningNow`, capped by `availableToMove`) is left to PB.7. Checks: 50 new tests (21 rates, 14 split, 7 figures, 8 routes) plus component tests; 29 neighbouring files (603) green, typecheck clean, audits green, lint 67. No browser walk (PB.9). Merged `0413142a`. Conductor checks: full suite 11,849 in 770 files, typecheck clean, lint 67, books green on all but transition-test |
| PB.8 | Opus | PB.2 | PDF statements read by the AI assistant, under main's AI-access gate, held to the add-up proof, with a page-beside-rows fix screen | A 12-page statement PDF imports with the proof green, or names the rows in doubt; nothing imports unproved | ☑ (Opus, branch `claude/distracted-proskuriakova-4719b7`). Pure `core/shared/bank/statement-pdf.ts`: `stripIdentifiers` (lead-word numbers — acct, ref, conf, trace, card, ABA… — masked `XXXX6789`, any 5+ digit run with spaces or dashes, letter-and-digit codes of 6+, emails), `pdfStatementFrom` (the tool's input or the fix screen's edit, made safe and stripped), `readPdfStatement` (the same `ReadStatement` as CSV/OFX, `n` = place in the rows sent), `rowsInDoubt` (every row whose printed balance is not the one before plus its amount, re-anchoring after each, and the closing), the tool and system prompt. `POST imports/read-pdf`: `pastBooksGate` canUpload → `requireAiAccess("assistant", spends)` (feature switch, audience, member override, monthly cap) → empty wallet 402 → one model call (`MODEL_TIERS.standard`, the PDF as a document block, forced `bank_statement` tool) → charged as `ocr` → `prepareStatement`; answers the preview plus `pdf` (stripped, with each row's page) and `doubt`. The last four digits the PDF prints are only compared with the mask (`mask_differs`), never answered. AI history records "Read a bank statement PDF"/"N rows read", never the rows. Preview and import take `pdfStatement` (stripped again on the way in) and run the same dedupe and proof: a PDF without it is `needs_reading`, an unproved one 422 like any file; the original PDF is filed as a `bank_statement` report like CSV/OFX. UI: PDF in the upload sheet, read only on **Read the Statement** (credits); `PastBooks/PdfFix.vue` names the rows in doubt and unreadable rows, edits date/description/amount/balance and the balances, Add a Row Before, Remove Row, Show All, Check Again (preview, no second model call); on a computer the PDF shows above the rows at the row's page (object URL, stays in the browser), on a phone Open the PDF. Departs: the page shows above the rows, not beside (the sheet is one column); check numbers of four digits or fewer survive stripping (useful for labelling); the 5 MB file limit is the CSV/OFX one. No schema change (`format: pdf` was in PB.1). Checks: 22 pure + 14 route + 3 component tests (model mocked, never called); 16 neighbouring files (233) green; typecheck clean; 31 audits green; eslint clean on touched files. No browser walk (PB.9: a real bank's PDF on phone and desk, the page view in the sheet, credits charged). Conductor fix `a6b84ca6`: `readStatementPdf` added to `AI_MODEL_CALLS` (the registry test failed on merge) and the route marked for its in-util activity row. Conductor checks: full suite 11,964 in 781 files, typecheck clean, lint 67, 31 audits green, books green on all but transition-test. For PB.8a: whether its payload drops 4-digit check numbers |
| PB.8a | Opus | PB.5, PB.6a | **Review with the Assistant** (§2.2a): suggestions with reasons for home, kind and months covered; the look-at list; questions over the worksheet. Stripping of account and reference numbers is a pure, tested step before the call | On a fixture year: a nickname and an LLC payer are suggested to the right homes with reasons; nothing is labelled until confirmed; the sent payload holds no account or reference number; an org with the assistant off sees no button | ☑ (Opus, branch `claude/recursing-carson-92f044`). Pure `core/shared/bank/past-review.ts`: `stripForReview` (PB.8's `stripIdentifiers`, then check numbers: "CHECK 1042" → "CHECK", a lone "#1042" goes, "Unit #12" stays), `reviewPayload` (only the rows asked about, ≤ 250; homes with owners and dates owned and remembered payer names; funds when on; past rates; ≤ 150 earlier labels, one per wording; rows, homes and funds as keys R1/H1/F1, no id leaves), `REVIEW_TOOL`/`REVIEW_SYSTEM`, `reviewFrom` (keys checked, words stripped again, one suggestion a row, `unexplained` never suggested, look-at list). `POST review { orgId, year, rowIds? }`: `pastBooksGate` canUpload (§11 "ask") with one batched read (`reviewSpecs`) → rows not yet labelled (the selection, else the year's) → `requireAiAccess("assistant", spends)` → `reviewPastRows` (empty wallet 402, one `completeWithTools` call, `MODEL_TIERS.standard`, charged as `ask`, AI history "Reviewed N past bank rows"/"N suggestions", never the rows) → `answerReview`: each suggestion as `lines/bulk` lines, `suggested_from: assistant` with the reason; an owner payment with a home is split by fund from the past rates through `splitFromRead` (Split by Fund refactored to share its read and arithmetic); an expense takes the account's fund; lines the routes would refuse carry `problem`. Writes nothing. `reviewPastRows` added to `AI_MODEL_CALLS`. UI: Review with the Assistant beside the selection bar (desk and phone; only when `useAiAccess().can("assistant")`, canUpload, the year open) sends the selection or the view's open rows; `PastBooks/Review.vue` lists each suggestion with its reason and split, ticked unless refused, Accept N (one `lines/bulk`), Edit (the row's editor filled with the suggestion; saving confirms), Reject, the look-at list opening its rows. Lines answer `suggestedReason`; edited suggestions keep it. Decision: the payload drops check numbers (nothing in §2.2a matches on them). Departs: questions over the worksheet are not built; no vendor is suggested (the payload holds no vendor list); review needs canUpload while accepting needs canLabel, as §11 splits "ask" from "label". No schema change. Checks: 15 pure + 12 route + 4 component tests (model mocked, never called); 33 neighbouring files (601) green; full suite 11,995 in 783 files; typecheck clean; 31 audits green; eslint clean on touched files. No browser walk (PB.9: a real year's Zelle rows on desk and phone, the card at 375, credits charged once per review). Conductor checks: full suite 11,995 in 783 files, typecheck clean, lint 67, books green on all but transition-test; `audit:all` showed one red in the merged run (not named) and was green on two reruns |
| PB.9 | Opus | all | Review: full suite, typecheck, `check:books`, walks as admin, Treasurer, a board seat, the bookkeeper grant, and an owner (who must find nothing). Also (Peter, 2026-12-13): `past-<year>.csv` in the bookkeeper pack and the fund figures in the summary PDF. After PB.9: Peter deploys, which carries `5402075e` (every send honours `OUTBOUND_EMAIL_ONLY_TO`) to production; no real owner goes into production before that deploy. **Deployed by Peter 2026-12-13** (`b42edcc9`): every send in production now honours `OUTBOUND_EMAIL_ONLY_TO`. Also (Peter, 2026-12-13): an owner link with no `start_date` is not shown in earlier history (no longer owned-from-the-beginning), and Share with Owners is refused while any home in the year has such a link, naming the homes. | Clean | ☑ with findings (Opus, branch `claude/pb-9-review-9cf706`): `1e827c0e` (pack holds `past-<year>.csv` and `-compared.csv`, read-me names them; summary PDF gains the fund notes beside PB.7's table; an owner link with no `start_date` shows nothing, Share refused naming the homes, the preview says why), `5f0331d1` (`scripts/seed-past-year.ts`: payments-test only, dry run by default, idempotent; 2026 from Old checking ••4321, 198 rows over 11 imports, two homes, a July dues rise and a Reserve assessment), `86565b4f` and `f76bca0f` (walk fixes: page-header actions whose slot turns on after load now show (Upload Statement, Statements and Accounts and Load Earlier Records never appeared); a home asked for reads Waiting for the board; Close counts asks not lines; one bank row split into lines is one payment to the owner; unsigned paid out; Closed/Shared dates keep their space; check not cheque; the share hint only to someone who can share). Walked at 1280 and 375: admin (198 rows labelled, keyboard and bulk, phone sheet, Split by Fund, Summary/Homes/Compare/Rates with PDF and CSV, CSV and OFX upload, column map, bad row and after-start refusal, Ask for an Adjustment, Bring Forward, share, answer, reopen with reason), Treasurer (approved both asks, closed the year, pack/PDF/CSV), bookkeeper (reads and downloads, no upload, share or preview), owner (nothing before the share; after, both homes with no bank wording, Unit 202's $550 linked, Something Looks Wrong). Directus accepts CSV (`text/csv`), OFX (`application/x-ofx`), QFX and PDF uploads. **Not walked:** a board seat other than the Treasurer (no login), PDF reading and Review with the Assistant (payments-test has no AI credits; the refusal reads right), Post Paid-Ahead (nothing left to post), Before your start date (no feed row before Dec 1). **Left for Peter:** W1 not met: a worksheet adjustment reads "(2026, confirmed by the accountant)" and links "The accountant's document" (`openingPhraseOf` and the approvals page; needs `past_year` on the adjustment record); no screen sets an owner link's `start_date` (assign leaves it null, invite stamps today), so the PB.9 rule refuses sharing in most communities; minor: upload problems count data rows as "Line 2", Rates reads "Dues · Dues", the share hint stays after balances are brought forward, a co-owned home's preview names one owner. Checks: full suite 12,006 passed, typecheck clean, lint 0 errors 67 warnings, 31 audits green, books green on payments-test (rule 23 checks 410), demo, demo-classic; transition-test fails 1, 2, 13 as known. Merged `b959148c`. Conductor checks: full suite 12,006 in 785 files, typecheck clean, lint 67, 31 audits green, books green on all but transition-test. The two findings for Peter go to PB.9b |
| PB.9b | Sonnet | PB.9 | **PB.9's two findings** (Peter, 2026-12-13): worksheet adjustments read "from the past-books worksheet" and link the year summary (W1); **Owned since** on each owner row of the unit record, the share refusal linking each home with a per-home "Owned this home before <year>", and an optional "owned since" column for 5.1's import. Spec: `spec-past-books.md` §15 PB.9b | A year shares once every home has a date; the approval reads the worksheet wording | ☑ (Sonnet, branch `claude/pb-9b-owned-since-699b2e`). W1: an adjustment with `past_year` reads "(<year>, from the past-books worksheet)" and links "The <year> year summary" on the approval card and the opening record (`openingPhraseOf`, `openingDocumentLabel`; a paid-ahead credit names the statements' year, the one before the start); Post Paid-Ahead Credits now attaches the year summary, not the opening's statement. Owned Since: on each owner row of the unit record, current and past (admins, the Treasurer; `POST /api/hoa/member-units/start`; future or after the end date refused); the share refusal lists each home with a link to the owner row (`?owner=`) and "Owned This Home Before <oldest year>" per home (`POST past-books/years/[year]/owned-before`), which names any ownership recorded as ended since then; both write a board-only `owner_start_set` ledger line (Directus stamps `user_updated` with the app token's user, so the line holds the real author). 5.1 not built: its row already carries the column. No schema change. No browser walk. Checks: full suite 12,011 passed, typecheck clean, lint 0 errors 67 warnings, 31 audits green, books green on payments-test. Conductor checks: full suite 12,011 in 785 files, typecheck clean, lint 67, books green on all but transition-test |
| PB.9c | Sonnet | PB.9b | **The Secretary keeps records** (Peter, 2026-12-13): new capability `records:keep` (Treasurer, Secretary) for the past-books worksheet and owners' Owned Since; a worksheet ask's withdraw and notice hold follow it; billing owners stays `money:bill` | A Secretary uploads, asks, closes, shares and sets Owned Since; is refused live billing and cannot approve their own ask; a director is refused all of these | ☑ branch `claude/pb-9c-secretary-b97d59`. No schema change. No browser walk. Checks: full suite 12,024 in 785 files, typecheck clean, lint 0 errors 67 warnings, 31 audits green, books green on payments-test. Merged `d8ddc520`; conductor searched the screens (the worker's grep was blocked): Past Years buttons follow the routes' `canUpload`, the unit record checks `records:keep`; two comments fixed `66c7db45`. Conductor checks: full suite 12,024 in 785 files, typecheck clean, lint 67, books green on all but transition-test |
| PB.9a | Opus | PB.9 | **Billed in monthly installments** (Peter, 2026-12-13): a quarterly or yearly amount billed as monthly charges that add up exactly ($1,600 → $533.33, $533.33, $533.34), in past rates and in live dues (4.2). **Schema stop** for the live schedule field. Runs before PB.10 and before Phase 5. Spec: `spec-past-books.md` §15 PB.9a | 1033 Lenox's year with the switch shows no home a cent behind; live preview posts the three amounts | ☑ `c54c03cd` (Opus), fast-forward. Applied with `pnpm add:installment-fields --apply`, then `pnpm snapshot:layout` and `pnpm generate:types`. Dry run: 2 changes (`payment_schedules.bill_monthly` boolean not null default false; `past_rates.frequency` choices `quarterly_monthly`, `yearly_monthly`), no policy touched. Past rates bill installments with per-installment fund lines; a dues rate replacing one whose last bill still covers the month bills from after it. Live: `periodsFor` yields month installments, a fund group splits each installment of the whole, title "April 2027 (1 of 3 for April–June 2027)", `metadata.installment` on the charge, preview runs the first cycle, wizard "Bill it monthly" (shown once the field exists). Reads name the field only once it exists (`liveFieldsOf`; the worker asks Directus); the write refuses installments with 409 before. No browser walk. Checks: full suite 12,052 in 787 files, typecheck clean, lint 0 on touched files, 31 audits green, books green on payments-test, demo, demo-classic. **Applied by Peter 2026-12-13** (2 changes: `payment_schedules.bill_monthly`, two `past_rates.frequency` choices; a rerun finds none); layout snapshotted and types regenerated from live (`bill_monthly` optional, choice order only), typecheck clean |
| PB.10 | Sonnet | PB.9 | **Batch PDF upload** (Peter, 2026-12-13): many monthly PDF statements for one account in one drop, read in date order through PB.8, one list of months imported / already here / needs fixing, credits shown before starting. Spec: `spec-past-books.md` §15 PB.10. For 1033 Lenox's 2023–2024 Chase PDFs (QFX downloads cover the recent months) | 1033 Lenox's PDFs for one account load in one drop | ☑ (Sonnet, branch `claude/pb-10-batch-pdf-a8ce6f`). Several PDFs in the upload sheet are a batch: the account, the number of reads and about what they cost (456 credits each, an estimate) before anything is read; one at a time through PB.8's read, proof, dedupe and import; each month Imported, Already here, Needs fixing (Fix opens that month in the sheet's single view with PdfFix; no second read) or Not read; breaks in the balance chain named. Stop finishes the month being read; a closed sheet keeps the list; a file already filed for the account (name and size) or the same file twice is never read. No credits, assistant off or capped stops the batch. Not auto-imported: a month whose last four digits differ. Pure `core/shared/bank/statement-batch.ts`; `GET accounts` also answers each filed file's name and size (to uploaders). No new model call, no schema change. Departs: order before reading is the date in the file name (the period is known only after the read; the list and the chain use the period); after a page reload a month that was read but never imported is read again. Walk (no browser was used): 1033 Lenox's Chase PDFs, one account, one drop, phone and desk. Fast-forward. The two `past-books-into-books` failures the worker saw were older than PB.10 (they failed every evening): books rule 20 read a brought-forward balance's posting time as UTC; fixed by the conductor `97be497` with a regression test. Conductor checks: full suite 12,066 in 787 files, typecheck clean, lint 67, books green on all but transition-test |
| PB.11 | Opus | PB.10, PB.9c | **Past books helper** (Peter, 2026-12-13): time-limited access for a named **active** member (invited, accepted and active first; a grant never invites or emails), granted by admins, the President, the Treasurer or the Secretary (a property manager only if the board allows). Read and note, or read, note and suggest (labels confirmed by the Treasurer or Secretary). No live money, uploads, asks, close, share or approvals; expires, revocable, logged. May need a schema stop. Spec: `spec-past-books.md` §15 PB.11 | 1033 Lenox's former treasurer notes a year and the Treasurer confirms | ☑ `ef507a59` (Opus), fast-forward: spec §11.1 settles it. New `past_helpers` and `past_row_notes` (server token only, `organization`, no policy, `FULL_ONLY` export), `bank_row_lines.suggested_by` and the `helper` choice on `suggested_from`; `scripts/add-past-helpers.ts` (`pnpm add:past-helpers`, dry run default, 44 changes, nothing applied). `pastBooksGate` reads the caller's grant (once the layout knows the collections) and admits a helper to `canRead` only on routes marked `helper: true` (years, a year, summary, PDF, CSV); new `canNote`, `canSuggest`, `canGrant`. Routes: `GET/POST helpers`, `POST helpers/[id]/renew`, `/revoke`, `PATCH helpers/settings` (the board's switch for property managers, a `modules` key), `POST rows/[id]/notes`, `POST rows/[id]/suggest` (`labelRows` suggest mode). Ledger: `past_helper_granted/renewed/revoked/noted/suggested`, board-only. Nav: role context `pastHelper`, `past-years-helper` in the member layout. UI: Helpers section (header button for those who grant: list, Add a Helper sheet with the warning to tick, Renew, Take Back, the managers switch), a helper banner and Rows/Summary/Homes/Compare only, Notes on each row (`RowNotes.vue`), Suggest on unlabelled rows for the suggest level, "· by <helper>" on a helper's suggestion. Departs: confirming a helper's suggestion is anyone who labels (as PB.8a), not only the Treasurer and Secretary; a property manager allowed to grant but without the bookkeeper grant has no Past Years page to grant from. No browser walk. Tests: 13 route, 8 pure, 5 script. Checks: full suite 12,093 in 790 files, typecheck clean, lint 0 errors 67 warnings, 31 audits green, books green on payments-test (rule 23 checks 410). **Waits for Peter**: `pnpm add:past-helpers --apply`, then `pnpm snapshot:layout` and `pnpm generate:types`. **Applied by Peter 2026-12-13** (44 changes in two runs: the first stopped at 36 on a Directus 503 "Under pressure", the rerun added the last 8; a third run finds none); layout snapshotted and types regenerated from live (order and comments only), typecheck clean |
| PB.11a | Sonnet | PB.11 | **Who confirms a helper's suggestion** (Peter, 2026-12-13): admins (a property manager who is an admin), the President, the Treasurer and the Secretary, plus a property manager only while the board's switch for managing helpers is on. The assistant's suggestions and ordinary labelling keep their rules | Each allowed role confirms; a director, the bookkeeper grant without the switch and a helper are refused; the switched-on manager reads Past Years and confirms | ☑ built on `9b5c5805` (branch `claude/pb-11a-confirm-6e93ba`), not merged, not walked in a browser. `canConfirmHelper` (the set that grants); `POST rows/[id]/confirm` writes the stored lines; the label routes refuse a director sending the helper's answer (403 `helper_confirm`), and their own different answer drops the helper's name; the switched-on manager gets `canRead` and `past-years-mgr` (`pastManager`, manager and member layouts), and labels nothing else. Spec §11.1. Fast-forward. Conductor checks (with PB.11): full suite 12,102 in 790 files, typecheck clean, lint 67, books green on all but transition-test |

Order: **PB.A runs straight after 4.11**, before the first live dues run. PB.0 can be written beside any writer. PB.1 to PB.9 run after Phase 3's review (3.4) and before plan-payments-easy's Phase 5 (Peter, 2026-12-13). PB.8 can
wait for a later release without holding the rest. None of it blocks a January 1 start: 4.11 opens the
books with the line under review, and the worksheet shrinks it afterwards.

---

## 6. Decided

Peter, 2026-12-12: "go with your recommendations".

| # | Decision |
|---|---|
| W1 | A worksheet summary counts as the document 4.11 requires. The approval says "from bank statements, not reviewed by an accountant" unless an accountant's document is attached |
| W2 | An outside bookkeeper (4.10's grant) may label rows: label only, no upload, no asking the board |
| W3 | Upload works without a Plaid link, from the Collect level |
| W4 | The AI assistant may read PDF statements and review rows, as a per-community switch the admin turns on. The switch says owner names, amounts and memos go to the AI provider; account and reference numbers are stripped. CSV and OFX import work without it |
| W5 | Any year before the start date, one worksheet per year; the oldest year's "owed on the first day" is typed by hand |
| W6 | A rate may be entered "taken from payments" when no record is found; the summary and anything sent to the board say so, and the board accepts it by approving |

| W7 | Owners may see their own home's past years as **Earlier history** (§2.7): reference only, never in a balance; shared per year by the board, off by default; limited to the owner's own home and ownership dates. Peter, 2026-12-12 ("it would be nice to let organizations enter historical data for owners as a reference") |

## 7. Income

Per-payment fees do not fund the platform (plan §10.2), so this is a candidate for what does:

- **Catch-up year**: a one-time charge per community per past year unlocked, or included in a paid
  onboarding package. It is priced against an accountant's hours, not against software.
- **Statement reading**: PDF reading metered through the AI token plan that already exists.
- **Done for you**: the operator, or a partner bookkeeper holding the `bookkeeper` grant, labels the
  year as a service. The grant and the worksheet are the whole tooling it needs.
- As a sales line against PayHOA: "Bring your bank statements. Leave with opening balances the board
  has approved."

## 8. Left out on purpose

- Draft payments, charges or expenses in the real collections (§0).
- Recreating 2026 month by month as real charges and payments per owner. It would be a second set of
  books that no accountant checked.
- A chart of accounts, coding rules beyond "same as last time", month close. Still out of scope.
- Rows on or after the start date. The feed and the desk own those.
