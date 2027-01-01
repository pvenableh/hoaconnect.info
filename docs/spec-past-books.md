# Spec — Past books worksheet (PB.0)

> Package PB.0 of [plan-past-books-worksheet.md](plan-past-books-worksheet.md). Written 2026-12-13 from
> `payments-easy` at `8e6b8e4a` (Phase 3 closed, PB.A built). Read only: no code, no schema.
> Its build order (§15) replaces the plan's §5 table for PB.1–PB.9 once committed.
> Plan rules hold throughout: plan-payments-easy §3 and §7; the worksheet plan §1 (nothing in the
> worksheet is money in the books; only dates before the start; the bank is the proof; the past
> reaches the books only through 4.11's approvals).

---

## 0. What the code does today (facts this spec builds on)

| Fact | Where |
|---|---|
| `bank_transactions.external_id` is **required and unique** ("Plaid transaction_id: the replay key"). An uploaded row needs one of its own | `core/types/directus.ts` `BankTransaction` |
| `bank_accounts.external_id` is required and unique (Plaid `account_id`); an account the sync does not know is **created** under the connection. An account typed by hand today does not exist | `core/server/bank/sync.ts` step 2 |
| The sync finds stored rows only by `external_id` / `pending_external_id` (`storedFor`). A row with an id Plaid never sent is never touched, updated or removed by the sync | `sync.ts` `storedFor`, `core/shared/bank/plaid-map.ts` `applySyncPage` |
| Plaid's `date` (posted date) is what is stored; money in is positive | `plaid-map.ts:109` |
| A row's party is one `unit` **or** one `vendor`, confirmed by a person, with `party_by/at`. `party.post.ts` with `remember` writes the bank's wording to `payment_names` for that unit or vendor | `transactions/[id]/party.post.ts`, `core/shared/bank/payment-names.ts` |
| `match_kind` is `none · deposit · transfer · expense · ignored · payout` | `BankTransaction` |
| The bank routes are gated by `requireModule(…, "bank_feed")` (Track). `canReadFeed` = admin or `money:read`; `canMatch` = that plus `money:enter`. The `bookkeeper` grant is **not** in bank access | `core/server/utils/bank.ts` `bankGate`, `core/shared/bank/access.ts:37-38` |
| `bank_transactions` is **not** server-only: HOA Admin's policy writes it except `payout` (`ADMIN_SHUT_FIELDS`). It travels in both export tiers | `core/shared/roles/admin-shut-fields.ts:49`, `core/shared/export/collections.ts:419` |
| **"Before your start date" on the feed is not built.** Spec-payments-desk §21.7 says pre-start rows are set aside, left out of the unmatched count and Ready to Record. No server route and no Bank component reads `books_start_date`; `record-payment`, `record-unidentified`, the matches proposals and the payout candidates all take pre-start rows today. 4.11's "feed hint" (walk-back balance for Dec 31) is not built either | grep of `app/components/Bank`, `core/server/api/org/bank`, `core/server/utils/bank-row-deposit.ts` |
| `books_openings` holds the draft start date before the books open (`openingOf`: `state: draft`, its chosen day); `hoa_organizations.books_start_date` is set last, when they open. Statement lines carry `bankAccountId`, `endingCents`, `unclearedCents`, `inTransitCents` | `core/shared/money/opening.ts:68-190` |
| PB.A's paid-ahead batch: one `money_approvals` row whose `lines` JSON is `{ paidAhead: true, hold, items: [{ adjustmentId, memberId, unitId, cents }] }`; each item an `owner` `opening_adjustments` row with a negative amount. No schema | `core/shared/money/paid-ahead.ts` |
| An opening adjustment needs a document (`documentId` required) and draws a fund move from `availableToMove` | `opening.ts` `adjustmentRefusal` |
| `finance_funds.kind`: `operating · reserve · special_assessment · other`; `status: active · closed`. `fundShares(total, [{fundId, bps}])` splits cents by basis points; the dues engine's split methods are `equal · unit_rate · percent_interest` | `core/shared/billing/split.ts` |
| `hoa_financial_reports.report_type` already has `bank_statement`; `audience: owners · board`; `status: draft · published · withdrawn`; `fiscal_year` = the year it ends in | `HoaFinancialReport` |
| AI audiences per community are `hoa_organizations.ai_access` (JSON); no new field is needed for W4's switch | `scripts/add-ai-access-fields.ts` |
| Each schema script keeps its own `SERVER_ONLY_COLLECTIONS` in `scripts/lib/<name>-fields.ts`, tested in `tests/scripts/` | `scripts/lib/desk-fields.ts:45`, `scripts/lib/finance-dashboard-fields.ts:28` |

---

## 1. Rules added by this spec

1. **Past is a date, not a source.** A row dated before the start is the worksheet's, whoever brought
   it in. The start is `books_start_date`, else the draft opening's day (`openingOf(...).startDate`).
   `source: upload` rows are always before the start (§2.4) and are the extra case: they are never
   feed rows, at any date.
2. **Live readers never see an uploaded row** (§3): every read of `bank_transactions` outside the
   worksheet adds `source: { _neq: "upload" }` (written as `_or: [{ source: { _null: true } }, { source:
   { _eq: "plaid" } }]` until the field is non-null everywhere; PB.1 sets the default so it is). One
   helper, `FEED_ONLY` in `core/server/utils/bank.ts`, so a new reader cannot forget it.
3. **The feed's actions refuse past rows** (§3, "refuse"): Record as Payment, Record as
   Unidentified, payout match, deposit match **to a deposit dated on or after the start**, transfer
   pairing across the start. This closes the 4.11 gap above for Plaid rows too, and is built in
   PB.2 (it is small, and the worksheet is unsafe without it).
4. **Lines are worksheet records.** `bank_row_lines` is read by worksheet routes, the year
   summary, `pastYearFigures`, `earlierHistory` and books rule 21. Nothing else.

---

## 2. Getting rows in: uploaded rows and the dedupe rule

### 2.1 An uploaded row

A `bank_transactions` row with:

| Field | Value |
|---|---|
| `source` | `upload` |
| `statement_import` | the import |
| `external_id` | OFX/QFX: `ofx:<bank_accounts.id>:<FITID>`. CSV and PDF: `upload:<import id>:<n>` (n = 1-based line in the file after the header). The prefixes cannot collide with a Plaid id, so the sync never matches one |
| `date`, `amount`, `name` | the statement's posting date, signed amount (money in positive), description trimmed to the column |
| `running_balance` | the statement's balance after the row, when the file has one |
| `pending` | false; `match_kind` `none`; `merchant`, `category_hint` null |

Before writing, the import route checks the account's start and refuses any row dated on or after it
(422 `after_start`, the rows named), unless the person asks to upload only the earlier rows. Pending
rows, stray days of an earlier year and closed years: `docs/spec-bank-history-import.md` §3. An OFX re-upload replays on `external_id` (FITID) and adds nothing.

### 2.2 An account with no link

`bank_accounts` row: `connection` null, `external_id` `manual:<uuid>`, `name`, `mask` (last four),
`fund`, `owner_visible` false, `receives_payments` false, **`status: statements`** (new choice,
"From uploaded statements"). Every live reader that today skips `hidden` also skips `statements`
(§3), so an unlinked account never shows a balance, a trend, a holding, an owner figure or a
deposit destination.

**Linking it later.** When Plaid later brings the same account (a new row under the connection), Setup
› Bank offers **This Is the Account I Uploaded** on the new row when masks match: the uploaded rows
and imports move to the linked account (one batched update), duplicates are settled by §2.3 with the
feed row kept and the uploaded twin's lines moved onto it, and the `statements` account is deleted.
Refused while any twin pair has lines on both sides (409, rows named).

### 2.3 Dedupe against rows already stored

Per account. **Key** = (date, amount in cents). Within the file, rows of the same key are numbered
in file order; the stored rows of the account with that key (any source, not `removed_at`, not
`pending`) are numbered by `date_created`, then `id`.

- An incoming row whose key and number exist among stored rows is **already here**: not written,
  counted in the preview ("31 rows are already here").
- **On a linked account the feed wins.** The feed's horizon is the date of its oldest stored Plaid
  row on the account. Incoming rows dated on or after the horizon are never written as new by default:
  each is either already here (exact key) or listed **Not in the bank feed** with a tick box (off).
  A person ticks the rows the feed is really missing (a gap in Plaid's history); only those are
  written. Feed rows in the statement's period that the statement does not hold are listed **In the
  feed, not on this statement**. Rows dated before the horizon are new unless already here.
- **No near matching.** Plaid stores the posted date, as statements do; a same-amount row a day apart
  is two rows unless a person says otherwise. The add-up proof (§2.5) catches a doubled row, because
  it is checked over stored rows, not over the file.

The rule is pure: `dedupeImport(incoming, stored, { horizon })` in
`core/shared/bank/statement-import.ts` → `{ create, alreadyHere, notInFeed, notOnStatement }`.

### 2.4 Formats (PB.2, PB.8)

- **CSV**: a `column_map` per account (date column and format `MM/DD/YYYY` · `YYYY-MM-DD` ·
  `M/D/YY`; description; one signed amount column, or debit and credit; balance, optional; a known
  bank's header row, Chase's for now, needs no map, and `.qbo` is read as OFX), remembered
  on the account's latest import and offered next time. Quoted cells, commas in quotes, `$`, `(12.00)`
  negatives, a trailing total line refused as a row. Opening and closing balance: from the balance
  column when present (first row's balance − its amount; last row's balance), else typed.
- **OFX/QFX** (SGML 1.x and XML 2.x): `STMTTRN` rows (`DTPOSTED`, `TRNAMT`, `FITID`, `NAME`/`MEMO`),
  `LEDGERBAL` as closing, opening = closing − Σ rows. `BANKACCTID` is never stored; its last four
  are checked against the account's mask and a mismatch is a warning.
- **PDF** (PB.8): the assistant returns rows and balances; the same proof decides. Nothing imports
  unproved. A daily ending balance table is not read as rows. A month with no activity (no rows, both dates, the same balance at each end) is ready,
  writes no rows and is kept; it is judged against the start by its last day. A statement that starts
  in an earlier year keeps those days when an older statement of the account is in the drop or filed.
  A row dated more than 7 days outside the printed period must be corrected first. When it does not add up,
  the rows whose running balance jumps are named (`doubt`), else the days the statement's own table of daily
  balances disagrees with (`doubtDays`).

### 2.5 The add-up proof (rule 3)

For an import with period `[start, end]` on account A:

```
opening_balance + Σ amount of stored rows on A dated start..end (any source, not removed, not pending,
                  plus the rows this import will write) = closing_balance   → adds_up, gap = 0
```

Checked in the preview and again in the import write. A file that does not add up is **refused**,
not imported with a warning; the preview names the gap and, where the file has a balance column,
the first row where the running balance disagrees ("The balance jumps by $412.00 after Mar 14:
a row may be missing"). An import of a period the feed already holds writes no rows and still
records the statement's balances and file: it is the proof for those feed months.

A month's proof on the summary: the import(s) covering it add up, and consecutive imports chain
(one's closing = the next's opening). A month with no statement reads **Not proved** (Plaid gives no
statement balance), never red.

### 2.6 The file

Saved through the existing records upload (`storeRecordUpload`, as 4.11's opening files) and filed
as `hoa_financial_reports`: `report_type: bank_statement`, `audience: board`, `status: draft`,
`fiscal_year` from `period_end`, title "Operating checking ••6789 · March 2026". The import keeps
`file` and `report`. Removing an import (refused while a row has a line or a match, unless the person
also removes the labels) marks it `removed` and deletes its rows. A report never published is deleted
with its file; a published one is withdrawn. An empty statements account can be removed
(`docs/spec-bank-history-import.md` §4).

---

## 3. Every reader of `bank_transactions`, and what it must do with past rows

"Feed only" = add `FEED_ONLY` (no uploaded rows). "Refuse" = 409 `before_start` ("This row is from
before your books start on Jan 1, 2027. Label it in Past Years.") when the row's date is before the
start; uploaded rows are refused the same way (they always are). PB.2 makes these edits.

| Reader | What it reads | Today with an uploaded row | Must |
|---|---|---|---|
| `core/server/bank/sync.ts` (`storedFor`, `applySyncPage`) | rows by `external_id` | Never matched (prefixes) | Nothing; test that an `upload:` row survives a sync page that removes and modifies other rows |
| `core/server/api/org/bank/transactions/index.get.ts` (the feed, Ready to Record, deposit hints, BankFeed) | paged rows, suggestions | Would list it | Feed only; plus rows dated before the start carry `beforeStart: true` and Ready to Record (`ReadyToRecord.vue`) asks `from = start` |
| `core/server/api/org/bank/accounts/index.get.ts` (`balanceTrend`) | last 32 days | Would bend the walk-back | Feed only; skip `statements` accounts |
| `core/server/api/org/bank/matches/index.get.ts` (transfers, deposits, expenses proposals) | every open row | Proposed as a transfer half, deposit or expense | Feed only, and open rows dated on or after the start only |
| `core/server/utils/payout-view.ts` (`payoutBankSpecs`: candidates) | open inflows | Could be a candidate | Feed only, dated on or after the start |
| `core/server/api/org/bank/matches/payout.post.ts` / `.delete.ts` | one row | Would match | Refuse |
| `core/server/api/org/bank/matches/deposit.post.ts` / `.delete.ts` | one row | Would match | Refuse uploaded rows; a Plaid row before the start may match only a deposit dated before the start (§21.7's cleared checks) |
| `core/server/api/org/bank/matches/transfer.post.ts` / `.delete.ts` | two rows | Would pair | Refuse uploaded rows; both halves on the same side of the start |
| `core/server/api/org/bank/transactions/[id].patch.ts` (note, ignore, link expense) | one row | Would ignore or link | Uploaded rows: refuse `expense` and `match_kind` (Past Years has "Not ours" instead); note allowed. Plaid rows before the start: unchanged (an expense dated before the start may be linked) |
| `core/server/api/org/bank/transactions/[id]/party.post.ts` | one row | Sets `unit`/`vendor`, remembers the name | **Allowed** on every row: confirming a home in Past Years goes through it (plan §2.2: the 2027 feed learns the name). PB.4 calls it, not a copy |
| `core/server/api/org/bank/transactions/[id]/record-payment.post.ts` | one row | Would make a live payment | Refuse (the core of rule 1) |
| `core/server/api/org/bank/transactions/[id]/record-unidentified.post.ts` | one row | Would make a live payment | Refuse |
| `core/server/utils/bank-row-deposit.ts` (`refuseUnrecordableRow`, `closeAndMatch`) | one row | — | The refusal lives here, once, for both record routes |
| `core/server/api/org/funds/index.get.ts` (`bankHoldings`: matched rows → accounts) | rows with `deposit`/`expense` | Never matched (refused above) | Feed only, as a belt |
| `core/server/api/org/money/finances.get.ts` → `core/shared/reporting/finances.ts` `bankRowsWithoutCategory` | debits for "N payments at the bank have no category" | Counted for a past period | Feed only and dated on or after the start; a past year's untagged money is FD.5's "Not yet labelled" from lines |
| `core/server/utils/money-approvals.ts:843-873` (transfer void unmatches its rows) | rows by `transfer` | Never paired | Nothing |
| `core/shared/bank/pairing.ts`, `deposit-match.ts`, `expense-match.ts`, `payout-match.ts` | rows given | — | Pure; their callers filter. Test each caller |
| `core/shared/demo/bank.ts`, `core/shared/bank/demo-ids.ts` | the sample bank | — | Nothing |
| `core/shared/export/collections.ts` | the collection | Exported | Unchanged: uploaded rows are the community's records (`BOTH`); `bank_row_lines` follows (§11) |
| `core/shared/roles/admin-shut-fields.ts` | HOA Admin's writes | Could write `source` | Shut `source`, `statement_import`, `running_balance` on create and update |
| Books check (`core/shared/money/books-check.ts`), bookkeeper pack, opening record | do not read `bank_transactions` | — | Rule 21 (PB.7) reads it; nothing else changes |
| Client: `BankFeed.vue`, `ReadyToRecord.vue`, `depositHints.ts`, `BankMatches.vue`, `PartySheet.vue`, `RecordPaymentSheet.vue` | through the routes above | — | Show "Before your start date" on `beforeStart` rows with no Record actions (BankFeed's row ⋯); nothing else |
| `scripts/create-bank-feed.ts`, `add-payment-names.ts`, `lib/desk-fields.ts`, `lib/replay-keys.ts` | schema | — | Nothing; PB.1's script adds the fields |

Reads that name `bank_accounts.status` and skip `hidden` must also skip `statements`:
`transactions/index.get.ts`, `matches/index.get.ts`, `payout-view.ts`, `accounts/index.get.ts`
(owner view already shows only `active`), `core/shared/bank/holdings.ts:65`,
`core/shared/bank/balances.ts` (`fundVsBank`), and the deposit's bank-account picker in
`RecordPaymentSheet.vue`.

Test (PB.2): a fixture community with one Plaid row and one uploaded row on the same day and amount
before the start, and one Plaid row after: every route above answers byte-for-byte what it answers
without the uploaded row, and each refusing route answers 409 `before_start` for both past rows.

---

## 4. Lines: the model beside `bank_transactions.unit`

### 4.1 What a row's fields mean, and what a line means

- `unit` / `vendor` on the row stay what they are: **who the row is with**, confirmed by a person,
  for the feed's suggestions and the payer's remembered name. They are not money.
- `bank_row_lines` say **what the row is**, in parts that add to the row. Only lines carry kind,
  fund, category and months.
- **Keeping them in step.** Labelling a row whose lines all name one home calls `party.post.ts` with
  `remember: true` for that home (if the row has none, or a different one, after asking). A split
  across homes leaves the row's `unit` empty and remembers nothing (a joint deposit's wording names no
  one). A row that already has a confirmed `unit` starts its first line on that home. Clearing lines
  leaves a bank feed row's party alone. On an uploaded row only labelling set it, so clearing (or
  relabelling to lines that name no home) empties it.

**An assessment with no home** (Peter, 2026-12-30). An owner payment whose category is Assessment may
be saved with no home, for a deposit the bank gives no name for. It counts in the year's totals and its
fund, in no home's history, reads "No home yet" on the row, in its own view and in the year's CSV.
It is suggested only when the amount is exactly an assessment that more than one home owes (§6.4);
every other suggestion names a home, and Confirm All never takes one with none.

### 4.2 Kinds

| Kind | Sign of row | Needs | Category | Fund |
|---|---|---|---|---|
| `owner_payment` | in | `unit`, `for_months` (§6), fund per line | income key from the rate's fund line (`dues` · `assessment` · `late_fee`) | from the rate |
| `paid_ahead` | in | `unit`, months on or after the start | none (shown on its own row) | Operating (held as credit, as 4.11) |
| `expense` | out | category; vendor optional | one of `EXPENSE_CATEGORY_KEYS` | required when funds are on; null = Operating |
| `transfer` | either | the other account (and its row, when found) | none | from/to the accounts' funds |
| `bank_interest` | in | — | `bank_interest` | the account's fund |
| `other_income` | in | note | `other_income` | required when funds are on |
| `bank_fee` | out | — | `bank_fees` | the account's fund |
| `owner_refund` | out | `unit` | none | the fund it is refunded from |
| `not_ours` | either | note | none | none |
| `unexplained` | either | — | none | none — `proposeFundSplit`'s leftover, "Not explained yet" |

A line with an amount whose sign disagrees with its kind is refused, except `transfer`, `not_ours`
and `unexplained`. A split's lines carry the row's sign; Σ lines = row amount to the cent, or 422
`lines_do_not_add_up` with the difference.

On an uploaded row an `expense` may also be money in: a vendor's refund or a returned payment
(`docs/spec-bank-history-import.md` F18).

A transfer that names its other row labels both at once, and clearing one clears both; pairs are
found by the bank's transaction number first (`docs/spec-bank-history-import.md` §5).

Before the dues rule, an owner's payment is suggested for the sender's home: what their confirmed rows were
labelled, a name saved on a home, or a person on a home that day (`docs/spec-bank-history-import.md` F7).

### 4.3 States

A line is **confirmed** when `confirmed_by` is set. Lines with `suggested_from` (`assistant` ·
`same_payee` · `dues_amount` · `pairing` · `split_rule`) and no `confirmed_by` are suggestions: every
total, the grid, the summary, the comparison and `earlierHistory` read them as unlabelled. A row is
**labelled** when it has confirmed lines summing to it and none is `unexplained`.

### 4.4 Pure module `core/shared/bank/row-lines.ts` (PB.4)

```ts
export type LineKind = "owner_payment" | "paid_ahead" | "expense" | "transfer" | "bank_interest"
  | "other_income" | "bank_fee" | "owner_refund" | "not_ours" | "unexplained";
export interface LineDraft { amountCents: number; kind: LineKind; unitId?: string | null; memberId?: string | null;
  fundId?: string | null; category?: string | null; forMonths?: Array<{ month: string; cents: number }> | null;
  monthsBy?: "rule" | "person" | "assistant" | null; vendorId?: string | null; note?: string | null }
export function lineRefusal(row: { amountCents: number; date: string; source: string }, lines: LineDraft[],
  ctx: { startDate: string; fundsOn: boolean; yearClosed: boolean; units: Set<string>; funds: Set<string> }):
  null | { reason: "lines_do_not_add_up" | "sign" | "needs_unit" | "needs_category" | "needs_fund"
    | "months_after_start" | "paid_ahead_before_start" | "year_closed" | "after_start"; lineIndex?: number; gapCents?: number };
export function rowState(lines): "unlabelled" | "suggested" | "labelled" | "partly";
export function suggestLines(row, facts): LineDraft[];  // same payee as last time, equal to a home's dues, pairing
```

`suggestLines` is now wired. `GET past-books/years/:year` computes suggestions on read for rows with no lines, in the order in `docs/spec-bank-learner.md` §4. They are never stored. With past rates
it also reads each payment's amount against the home's bills (§6.4); such a suggestion may carry
`parts` (two lines or more) or `misfit`.

---

## 5. Categories (the fixed list)

From `core/shared/finance/categories.ts`, unchanged: the twelve `EXPENSE_CATEGORY_KEYS` (insurance,
landscaping, utilities, maintenance, management, professional, admin, taxes_licenses, bank_fees,
reserve_projects, amenities, other) and `INCOME_GROUPS` (dues, assessments, fees, past_balances,
paid_ahead, other).

PB.4 adds to the same file one list for worksheet income lines, each mapped to an income group so
FD.5 reads a past year in the live reader's shape:

| Key | Label | `INCOME_GROUPS` key |
|---|---|---|
| `dues` | Dues | `dues` |
| `assessment` | Assessments | `assessments` |
| `late_fee` | Late fees | `fees` |
| `bank_interest` | Interest earned | `other` |
| `other_income` | Other income | `other` |

`bank_interest` is not the charge type `interest` (interest charged to an owner, a fee); the
different key keeps them apart. Paid ahead is not income of the past year (plan §2.4a); it shows as
its own summary row and as `paid_ahead` only in the live year it was for. No chart of accounts.

---

## 6. What each home owed: past rates, and `proposeFundSplit`

### 6.1 `core/shared/bank/past-rates.ts` (pure, PB.6a)

```ts
export interface PastRate { id: string; fromMonth: string /* YYYY-MM */; scope: "all" | "group" | "unit";
  unitIds: string[]; method: "equal" | "unit_rate" | "percent_interest"; amountCents: number;
  unitAmounts: Record<string, number> | null; frequency: "monthly" | "quarterly" | "yearly" | "once";
  dueDate: string | null; title: string; fundLines: Array<{ fundId: string; cents?: number; bps?: number }>;
  stream: "dues" | "assessment"; basis: "record" | "from_payments" }
export function owedTable(rates: PastRate[], units: UnitFacts[], months: string[],
  overrides: Record<string, Record<string, number | null>>): Map<string /*unit*/, Array<{ month: string;
  lines: Array<{ rateId: string; stream: "dues" | "assessment"; fundId: string; cents: number }> }>>;
```

- **Replacement** is per `stream` and per home: a later dues rate for a home replaces the earlier dues
  rate for it from its `fromMonth`; an assessment rate never replaces a dues rate, and two
  assessments run side by side. (The plan's table shows a once-only roof assessment beside dues; the
  driving case's 40-year assessment is a monthly assessment stream beside monthly dues.) `stream` is
  a new field (§12).
- `once` bills its month only; `quarterly` the `fromMonth` and every third month after; `yearly`
  each anniversary month.
- `percent_interest` and `unit_rate` read `UnitFacts` (`unitFactsOf`, as the dues wizard does) **as
  they are today**: past weights are assumed unchanged, and the sheet says so. A home whose weight
  changed is an override.
- Fund lines are fixed cents per home (as the plan's table) or basis points (`fundShares`); Σ = the
  home's amount, else refused on save.
- An override (`past_years.overrides[unit][month]`) replaces the month's owed total for that home
  (null = owes nothing: a waiver, a sale); its fund lines scale by the rate's shares.
- A home's ownership: the owed table is per **unit**; Earlier history (PB.7a) cuts by the owner's dates.

### 6.2 `proposeFundSplit` (pure, `core/shared/bank/fund-split.ts`, PB.6a)

```ts
export function proposeFundSplit(input: {
  payment: { amountCents: number; date: string; unitId: string; months?: string[] /* typed or memo */ };
  owed: OwedMonth[];             // this home, from owedTable
  paid: Array<{ month: string; stream; fundId; cents }>;  // this home's confirmed lines so far
  applyOrder: "due_date_then_type" | "due_date_only" | "fees_last" | "interest_first";  // the community's
  startDate: string;
}): { lines: LineDraft[]; why: string[] };
```

0. **An assessment first** (§6.4): with no typed or memo months, a payment of exactly an open
   one-time assessment's amount, or that plus one open month's dues, covers it, even when it is billed
   up to six months after the payment arrived. An amount that is also one month's open dues follows
   the usual order, as does an assessment billed month after month.
1. **Months it covers** (plan §2.4a rules 1–4): typed or memo months first; else open months oldest
   first; else the next unpaid months; an amount equal to next month's owed and not this month's
   goes to next month, with the reason.
2. **Within a month**, by the community's apply order (`allocation_order`; `due_date_then_type`
   puts dues before an assessment due the same day). Each owed line is paid in full before the next.
3. **Short**: the last line taken gets the rest; the month shows short on the grid.
4. **Over**: what remains after every open month up to the last month before the start goes to the
   next months of the year in order; anything for months on or after the start is a `paid_ahead`
   line; anything left after that is `unexplained` ("Not explained yet: $40.00").
5. Every month is owed at its **own** rate, and the split follows the month, not the arrival date.
6. Cents: each line is a whole owed amount or the remainder; no rounding happens except inside
   `fundShares` for basis-point fund lines, whose remainder rule is the live engine's.

Output lines have `suggested_from: split_rule`, `months_by: rule`; a person confirms them (one tap
per row, or in bulk: "Split 40 rows by fund").

### 6.3 Suggest rates from payments

`suggestRates(rows with confirmed owner lines, units)`: per home, the most common monthly amount
and the month it changed. Grouped into proposed rates ("31 of 36 homes paid $400.00 a month from
January; 5 paid $460.00 from July"), each saved with `basis: from_payments` (W6) and no fund lines
until a person sets them.

### 6.4 What an amount is: `core/shared/bank/past-charges.ts` (pure)

`chargesByHome(owedTable(…), startMonth)` gives each home its past bills: a month's dues, and each
assessment's amount. `matchCharge(home, cents, date)` answers, in this order:

| Amount | Answer |
|---|---|
| One month's dues | dues |
| An assessment billed by six months after the date | assessment, dated to its month |
| That plus one month's dues | two lines, assessment and dues |
| 2 to 12 months of dues | dues |
| Anything else, for a home with dues on record | neither |

- The home comes from the row, the sender or the dues rule, as before. This answer beats the
  account's default, so a known payer's assessment is not offered as dues.
- **Neither** keeps the home, names no category (a special assessment account still says assessment),
  says "$500.00 is not this home's dues or an assessment. Check what it is.", and is `misfit`.
- With no home known: an amount only one home owes names that home; one several homes owe is
  suggested as an assessment with no home (§4.1). Only an exact assessment, never a combination.
- **Confirm All** (by payee) holds back a payee with a misfit row or a row with no home, and says why.
- With no rates, or no dues rate and no matching assessment, nothing changes.

---

## 7. The year summary, the grid, and the fund figures (PB.6, PB.6a)

### 7.1 Per account and month

Opening, money in, money out, closing, and **Adds up · Not proved · Does not add up** (§2.5).
December's closing (the last month before the start) is compared with 4.11's statement line for the
same `bankAccountId`: equal → "Matches your opening statement"; else "Your opening says
$58,210.00; the statements end at $58,180.00 (−$30.00)" (shown, not refused).

### 7.2 Per fund and category

Confirmed lines, by fund then category (§5), each total opening its lines. Unlabelled dollars and
`unexplained` lines show as **Not yet labelled**, by account.

### 7.3 The grid, one row per home

Owed on the first day (typed in `past_years.opening_owed`, 0 by default, or the previous closed
year's closing difference), owed for the year (from `owedTable`), paid (confirmed `owner_payment`
lines for months in the year, by `for_months`), difference, and the months behind each. Paid ahead
for after the start is its own column.

### 7.4 The fund figures (what the opening adjustment asks for)

The plan's "should hold / was moved / owes" needs a starting point the plan's records do not have: a
fund's balance on the first day of the oldest worksheet year. **`past_years.opening_funds`** (JSON:
per fund, cents; typed for the oldest year, marked "typed, not from statements"; carried from the
earlier closed year otherwise). New field (§12).

Per fund, for the year:

```
on the first day      opening_funds[fund]
+ collected for it    Σ confirmed owner_payment lines with this fund (by month covered, within the year)
+ other income        Σ bank_interest and other_income lines with this fund
− spent from it       Σ expense, bank_fee and owner_refund lines with this fund
± moved               Σ transfer lines into or out of this fund's accounts
= should hold at the end of the year
```

and, per account, what the statements say it held. Where a fund has no account of its own (the
driving case), the money sits in another fund's account, and the summary says so: "Operating
checking ••6789 holds $41,300.00 that belongs to the Special assessment." The **adjustment
proposal** for the year before the start is, per fund: `should hold at Dec 31 − fundOpeningNow`,
never more than `availableToMove`; a negative difference is proposed as a move back to the line. A
real bank transfer to separate the money is the board's (and Phase 6's), never proposed as an
adjustment.

### 7.5 `pastYearFigures(year)` (for FD.5)

`core/shared/bank/past-year-figures.ts`: confirmed lines → `LedgerEntry[]` with income categories by
§5's group key, `transfer` and `not_ours` left out, `unexplained` and unlabelled dollars as one "Not
yet labelled" entry. Since 2026-12-29 ([spec-finance-year-parts.md](spec-finance-year-parts.md) §2.2)
Finances asks with `datedBy: "bank"`: every entry is dated by its bank row, whatever month it was for,
and `paid_ahead` counts as "Paid ahead" when it arrives. Without it, owner payments are dated by
`for_months` and `paid_ahead` is left out.

---

## 8. Compare with the old treasurer's records (§2.3a), and one source per year

### 8.1 What is stored

`past_years.old_records` (JSON, null):

```json
{ "covers": [2025, 2026], "enteredBy": "…", "enteredAt": "…", "file": "<file id or null>",
  "rows": [{ "home": "4B", "unitId": "…", "paidCents": 960000, "duesCents": 480000, "assessmentCents": 480000 }],
  "unmatched": ["Lot 9"] }
```

Stored on the **last** year it covers. `covers` lets a spreadsheet with no dates that spans several
years (the driving case may be one) be compared against the sum of those years; every covered year
must have a worksheet (`source: statements`), or the paste is refused naming the missing year.
Homes are matched by `homeKey` (PB.A's matcher in `paid-ahead.ts`, reused), the unmatched listed.

### 8.2 The comparison (pure, `core/shared/bank/old-records.ts`)

Per home: old records, labelled (Σ confirmed `owner_payment` + `paid_ahead` lines by row date within
the covered years: the old records counted cash received, not months), difference, and a reason:

| Case | Words |
|---|---|
| difference 0 | Agrees |
| old > bank, and the difference equals one confirmed-elsewhere or unlabelled inflow of that size | One payment may be labelled to another home or not yet labelled ($480.00 on Mar 3) |
| old > bank | Money in the old records that the labelled bank rows do not show |
| bank > old | A deposit not in the old records |
| bank 0, old > 0 | No deposits labelled to this home |
| home only in bank | Not in the old records |

Where `duesCents`/`assessmentCents` are given, the bank side is the split's arithmetic and a
difference there is marked **For the accountant**, never "differs". The foot: old total, labelled
owner money, and dollars not yet labelled.

### 8.3 What it never does

No route that reads `old_records` writes anything else. It is not a **source**: no figure, grid,
fund figure, adjustment, `pastYearFigures`, chart or owner screen reads it. It appears in the year
summary's PDF ("Compared with the treasurer's records: 32 agree, 4 differ") and the CSV pack as
`past-<year>-compared.csv`.

### 8.4 One source per year in Past Years

A fiscal year in Past Years is kept from bank statements or from a reference ledger, never both. Months
the board typed (FD.6) no longer refuse either: on Finances each **month** has one source
([spec-finance-year-parts.md](spec-finance-year-parts.md) §2, 2026-12-29).

| Source | Record | Feeds |
|---|---|---|
| Bank statements (the worksheet) | `past_years` `source: statements` | Summary, fund figures, adjustments, brought forward, Earlier history, FD.5 |
| Reference ledger (PayHOA export, spreadsheet) | `past_years` `source: reference_ledger` + `past_reference_rows` | Earlier history only |
| Typed monthly totals (FD.6) | FD.6's own records | Finances page and chart 3 only |

- `past_years` is unique per (organization, year) (`scope_key` = `<org>:<year>`, as FD.1's
  `budgets.scope_key`), so statements and a reference ledger cannot share a year.
- **Typing a month is refused** only while owners read that month from Past Years; starting, uploading to
  or sharing a year with typed months is allowed (spec-finance-year-parts.md §2.3).
- The comparison (§8.1) is allowed only on `statements` years and is not a source.
- The worksheet year number is the **fiscal** year (`fiscalYearRange`, the year it ends in), the same
  numbering as FD and `hoa_financial_reports`. A year that the start date cuts (start not at the
  fiscal year's start) holds only the months before the start.

---

## 9. Into the books (PB.7)

- **Ask for an Adjustment** (per fund, from §7.4): opens 4.11's sheet filled, `kind: fund`, `year`,
  reason "From bank statements, 2026", `documentId` = the year summary PDF generated and stored
  through `opening/files` (W1), and the frozen figures in `worksheet_snapshot` with `past_year`.
  Guards and posting are 4.11's, unchanged.
- **Bring Forward Balances** (batch): 5.2 is not built, so PB.7 generalises PB.A's batch:
  `money_approvals.lines` `{ batch: "paid_ahead" | "brought_forward", hold?, items }` (PB.A's
  `paidAhead: true` is read as `batch: "paid_ahead"`; `paidAheadBatchOf` accepts both). Each item is
  an `owner` adjustment with `broughtForwardCharges`' parts. Owners get 4.11's notice on approval.
- **Post Paid-Ahead Credits**: per home, the worksheet's `paid_ahead` total **minus** what PB.A
  already credited that home (posted or waiting `owner` adjustments with a negative amount in a
  paid-ahead batch). A home already credited in full is listed "Credited on Jan 3 (pasted list)" and
  not asked again; a larger worksheet figure proposes the difference; a smaller one is listed for a
  person (a credit is never taken back by the batch).
- **Close and reopen** a year: closing needs every statement month proved or explained, every row
  labelled or `not_ours`, and no open adjustment proposal for the year; it writes `closed_at/by`.
  Reopening is admin only, with a reason, a Community Ledger line, and leaves posted adjustments as
  they are (a wrong one is answered by another, 4.11's rule). Closing does not share a year and sharing
  does not need it closed. Reopening takes nothing back from owners: shared months stay read only until
  the sharing is shortened (spec-finance-year-parts.md §4).
- **Books check rule 21**: confirmed lines sum to their rows; every `imported` import adds up; no
  `payment_allocations`, `payment_transactions` (by deposit) or `payment_requests` points at an
  uploaded row or a pre-start row via a deposit dated on or after the start; each posted adjustment
  with a `past_year` has a snapshot whose amount equals it; no uploaded row is dated on or after the
  start. "Not used" with no `past_years` row.

---

## 10. Earlier history for owners (PB.7a)

As the plan §2.7, with one pure reader `core/shared/money/earlier-history.ts`: input the home, the
owner's `hoa_member_units` dates, the shared year's confirmed lines and owed table (or its reference
rows); output months with owed, paid, paid-on date and method word (from `methodFromRow`), never
`name`, payer, account or note. The owner route reads only `shared_at` not null and
`unshared_at` null years, and of a statements year only the months through `shared_through`: the board
shares by month, closed or not, once each month is ready (spec-finance-year-parts.md §4). A payment that
reached the bank after the shared months is left out, and the page says so. No balance, statement, notice or books-check reader imports it (a test
greps for imports).

A month may be shared with rows not yet labelled (2026-12-30, spec-finance-year-parts.md §4). So a
statements year also answers, for its shared months and in totals only (no payer, wording or account):

- The community's money in and money out, counted as Finances counts it (transfers between own
  accounts and Not ours left out), with the part not yet labelled named. Shown only where the
  community lets owners see Finances (`owners_see_finances`).
- While money in is unmatched (not labelled, or an assessment with no home, in any shared month from
  the one before the year's first shared month on): "No payment matched yet" in place of "Not paid",
  "$X with no payment matched yet" in place of "Short by", and "Some money is not matched to a home
  yet. If you paid and it is not shown, tell us." with Something Looks Wrong. This shows whatever the
  Finances setting says.
- "Updated <date>" also counts a label made after sharing.

The board's preview as an owner shows the same.

---

## 11. Who and gates

- A new access helper, `pastBooksAccess` in `core/shared/bank/past-access.ts` (pure), because bank
  access has no `bookkeeper`: **read** admin, `money:read`, `bookkeeper`, a property manager the
  board's helpers switch admits (PB.11a); **confirm a helper's suggestion** §11.1; **upload, unlinked
  accounts, rates, grid, close, share, ask** admin, `money:bill` and `records:keep` (the Treasurer
  and the Secretary, PB.9c); **label** admin, `money:enter`, `bookkeeper` (W2); reopen: admin.
- **Owned Since** (the unit record and "Owned This Home Before <year>"): the same three. Billing
  stays `money:bill` (the Treasurer): dues schedules, charges, unit rates, late fees, and the live
  opening's own writes. An ask made from the worksheet (`past_year` set) may also be withdrawn, and
  a paid-ahead list's notices held, by the Secretary. Who approves is unchanged: the committee rule,
  never the requester.
- Guards on every write, in order: role → `requireAnyModule(payments, funds)` (W3, not `bank_feed`)
  → `requireNoAccountingLead` → demo read only → year not closed (labels, rates, grid).
- **Ask a question** (`canAsk`, `plan-finance-open-questions.md` §6): admin, the President and
  `records:keep`. Never a property manager through the helpers switch (`canGrantHelpers` with
  `manager: false`). Whoever reads Past Years reads every question; anyone else (a helper) only
  those put to them, and another's id is 404. The person asked answers while their membership is
  active with that login and they can open Past Years; they must be able to when asked or passed on
  to. Questions take the same write guards, and a closed year takes them.
- The party route call from labelling (§4.1) is made by the worksheet route on the server with the
  worksheet's own access check, not by the client calling `party.post.ts` (whose gate is `bank_feed`).

### 11.1 The past books helper (PB.11, settled 2026-12-13)

- **Who**: a named member whose membership is `active` with a login (invited, accepted, active).
  A pending, archived or inactive membership, or one with no login, is refused; a grant creates,
  invites and emails no one. A grant holds only while that membership stays active with that login.
- **Granted by** admins, the President, `records:keep` (the Treasurer, the Secretary); a property
  manager only when `hoa_organizations.modules.managers_may_grant_past_helpers` is true (an admin
  or a board seat sets it on the Helpers section; off unless set).
- **Levels**: `read_note` (years list, a year's rows, summary, Homes, Compare, PDF and CSV; notes on
  rows) and `suggest` (also `POST rows/[id]/suggest`: lines with `suggested_from: helper`,
  `suggested_by` the helper, `confirmed_by` empty; only on rows with nothing confirmed; no home put
  on the row, no payer name remembered); confirming keeps `suggested_by`.
- **Confirming a helper's suggestion** (PB.11a, Peter 2026-12-13): admins (a property manager who
  is an admin among them), the President, the Treasurer and the Secretary, and a property manager
  only while `managers_may_grant_past_helpers` is on (`canConfirmHelper`, the same people who
  grant). `POST rows/[id]/confirm` writes the stored lines, never the body's, and refuses a
  suggestion changed since it was read. A director without an office, or the bookkeeper grant
  alone, sees the suggestion but is refused (403 `helper_confirm`) on that route and on the label
  routes when they send the helper's answer (kind, amount, home, fund, category, payee, other row;
  months and notes aside). Their own different answer is ordinary labelling, without the helper's
  name. PB.8a's assistant suggestions stay `canLabel`'s.
- **The switched-on property manager** also reads Past Years without the bookkeeper grant (so they
  can grant and confirm), and finds it in the nav (`past-years-mgr`, `pastManager`). They label
  nothing else.
- **Never**: upload, accounts, rates, the grid's writes, asks, review, close, reopen, share, owners,
  the books' preview, approvals, live money. `pastBooksGate` admits a helper to `canRead` only on a
  route that opts in (`helper: true`), so a route added later never shows them more.
- **Storage**: `past_helpers` (one grant: `member`, `user`, `level`, `expires_at`, `granted_by`,
  `renewed_at/by`, `revoked_at/by`, author fields) and `past_row_notes` (`row` CASCADE, `past_year`,
  `note`, `author`, `helper` when written under a grant, author fields), both server token only and
  `FULL_ONLY` in the export; `bank_row_lines.suggested_by` and the `helper` choice on
  `suggested_from`. Script `pnpm add:past-helpers` (dry run by default). Until it is applied the
  reads name none of it and the writes answer 409 `not_ready`.
- **Time**: 60 days unless 1–365 are chosen; Renew sets a new end that many days from today; Take
  Back ends it at once (a taken-back grant is granted again, not renewed).
- **Logged** (board-only ledger lines): `past_helper_granted`, `_renewed`, `_revoked` under the
  granter's name; `past_helper_noted` (the note in the payload) and `past_helper_suggested` under
  the helper's. Notes by the board are kept on the row, not logged. A helper's answer to a question
  writes `past_helper_answered` under their name, the answer in the payload, each time they change
  it; the Assistant and search never read that answer (`core/shared/ai/ask.ts`), and
  for a property manager who cannot open Past Years the Ledger page, search and the Assistant leave
  out the answer, the note and the bank row (payer and amount) a noted or suggested line names
  (`entriesForViewer`). The Assistant's stored answers are kept apart for them too.
- **Warning** before every grant, acknowledged in the request: "A helper sees every past year's bank
  rows, including other owners' payments and the homes they paid for."
- **Nav**: role context answers `pastHelper`; the member layout gains `past-years-helper` while a
  grant holds.

---

## 12. The schema script: `scripts/add-past-books.ts` (PB.1, dry run default)

Command `pnpm add:past-books -- --dry-run`; work in `scripts/lib/past-books-fields.ts` taking the
client as an argument (as `finance-dashboard-fields.ts`); tests in
`tests/scripts/add-past-books.test.ts`. Idempotent; aborts before writing if an existing field has
another type or a policy names a server-only collection.
`SERVER_ONLY_COLLECTIONS = ["bank_statement_imports", "bank_row_lines", "past_years",
"past_reference_rows", "past_year_notes", "past_rates"]`.

Types: `decimal(12,2)` for money (as `bank_transactions.amount`), `uuid` ids, `timestamp`s.
"Author fields" = `user_created`, `date_created` (special), `user_updated`, `date_updated`.

**`bank_transactions` (add)**

| Field | Type | Notes |
|---|---|---|
| `source` | string, choices `plaid` · `upload`, not null, default `plaid` | existing rows read `plaid` |
| `statement_import` | M2O `bank_statement_imports`, SET NULL | |
| `running_balance` | decimal(12,2), null | |

**`bank_accounts` (change)**: `status` gains choice `statements` ("From uploaded statements").

**`bank_statement_imports` (new)**

| Field | Type |
|---|---|
| `id` | uuid |
| `organization` | M2O `hoa_organizations`, CASCADE, required |
| `account` | M2O `bank_accounts`, CASCADE, required |
| `format` | string: `csv` · `ofx` · `pdf` |
| `period_start`, `period_end` | date |
| `opening_balance`, `closing_balance` | decimal(12,2) |
| `row_count` | integer (rows written) |
| `already_here` | integer (rows not written as duplicates) |
| `adds_up` | boolean, default false |
| `gap` | decimal(12,2), default 0 |
| `file` | M2O `directus_files`, SET NULL |
| `report` | M2O `hoa_financial_reports`, SET NULL |
| `column_map` | json, null |
| `state` | string: `draft` · `imported` · `removed`, default `draft` |
| `client_key` | string, unique per org (replay) |
| `removed_reason` | text, null |
| author fields | |

**`bank_row_lines` (new)**

| Field | Type |
|---|---|
| `id` | uuid |
| `organization` | M2O, CASCADE, required |
| `row` | M2O `bank_transactions`, **CASCADE**, required |
| `past_year` | M2O `past_years`, SET NULL (denormalised for reads by year) |
| `position` | integer (order within the row) |
| `amount` | decimal(12,2), required, signed |
| `kind` | string, the ten kinds of §4.2 |
| `unit` | M2O `hoa_units`, SET NULL |
| `member` | M2O `hoa_members`, SET NULL |
| `fund` | M2O `finance_funds`, SET NULL |
| `category` | string, null (choices: §5's income keys and `EXPENSE_CATEGORY_KEYS`) |
| `for_months` | json, null (`[{ month: "2026-03", cents }]`); on an expense, the months it covers, in no figure (spec-finance-dashboard.md §9) |
| `months_by` | string: `rule` · `person` · `assistant`, null |
| `vendor` | M2O `hoa_vendors`, SET NULL |
| `other_row` | M2O `bank_transactions`, SET NULL (a transfer's other half) |
| `note` | string(500), null |
| `suggested_from` | string: `assistant` · `same_payee` · `dues_amount` · `pairing` · `split_rule`, null |
| `suggested_reason` | text, null |
| `confirmed_by` | M2O `directus_users`, SET NULL |
| `confirmed_at` | timestamp, null |
| author fields | |

**`past_years` (new)**

| Field | Type |
|---|---|
| `id` | uuid |
| `organization` | M2O, CASCADE, required |
| `year` | integer (fiscal year it ends in), required |
| `scope_key` | string, **unique** (`<org>:<year>`) |
| `source` | string: `statements` · `reference_ledger`, default `statements` |
| `state` | string: `working` · `closed`, default `working` |
| `opening_owed` | json, null (per unit, cents) |
| `opening_funds` | json, null (per fund, cents; §7.4) |
| `overrides` | json, null (per unit and month) |
| `old_records` | json, null (§8.1) |
| `closed_at`, `closed_by` | timestamp, M2O users |
| `reopened_reason` | text, null |
| `shared_at`, `shared_by`, `unshared_at` | timestamp, M2O users, timestamp |
| author fields | |

**`past_rates` (new)**

| Field | Type |
|---|---|
| `id`, `organization` | as above |
| `from_month` | string `YYYY-MM`, required |
| `stream` | string: `dues` · `assessment`, default `dues` (§6.1) |
| `scope` | string: `all` · `group` · `unit` |
| `units` | json, null (unit ids) |
| `method` | string: `equal` · `unit_rate` · `percent_interest` |
| `amount` | decimal(12,2) |
| `unit_amounts` | json, null |
| `frequency` | string: `monthly` · `quarterly` · `yearly` · `once` |
| `due_date` | date, null (once only) |
| `title` | string |
| `fund_lines` | json (`[{ fundId, cents? , bps? }]`) |
| `basis` | string: `record` · `from_payments` |
| `document` | M2O `directus_files`, SET NULL |
| author fields | |

**`past_reference_rows` (new)**: `id`, `organization`, `year` (integer), `unit` (M2O, SET NULL),
`date` (date), `description` (string 500), `charged`, `paid` (decimal), `import_key` (string: the
upload's id, to remove one load whole), author fields.

**`past_year_notes` (new)**: `id`, `organization`, `year` (integer), `unit` (M2O), `member` (M2O),
`note` (text), `file` (M2O files, SET NULL), `state` (`open` · `answered`), `answer` (text),
`answered_by` (M2O users), `answered_at` (timestamp), author fields.

**`opening_adjustments` (add)**: `past_year` (M2O `past_years`, SET NULL), `worksheet_snapshot`
(json, null).

**Not added**: no field for W4's switch (a key in `hoa_organizations.ai_access`); no field on
`hoa_organizations` (the start is 4.11's).

**Also in PB.1**: hand-written types in `core/types/directus.ts`; the six new collections in the
export map as `FULL_ONLY` (the plan's "full tier"; `past_year_notes` and lines name owners), with
`bank_row_lines` as `via(... "bank_transactions", "row")`; `ADMIN_SHUT_FIELDS` for the three new
`bank_transactions` fields; after Peter's apply: `pnpm generate:types` must match, then `pnpm
snapshot:layout`.

---

## 13. Routes (all under `core/server/api/org/past-books/`, one batched read each)

| Route | Package | Does |
|---|---|---|
| `POST imports/read-pdf` `{ orgId, file }` | PB.8 | Reads one PDF (AI credits); answers `{ pdf, last4, credits }` (`last4` checked against the PDF's own text); takes no account; refuses before spending what the import would refuse (QuickBooks leads, demo, no start, full storage) |
| `GET accounts/:id/rows.csv` `?orgId&statement=` or `&year=` | PB.10 | `Date, Description, Amount` for QuickBooks (money in positive): the account's stored rows in the period, before the books' start; whoever reads Past Years, a helper too |
| `GET accounts` | PB.2 | Accounts with their statements, the start and `closedMonths` |
| `POST imports/preview` (multipart) | PB.2 | Parses, dedupes, proves; writes nothing; answers rows, already here, not in feed, the proof |
| `POST imports` `{ clientKey, … , includeNotInFeed: rowIds }` | PB.2 | Writes the import, rows and report in that order; replay on `clientKey` |
| `DELETE imports/[id]` | PB.2 | Only while its rows have no lines, party or match |
| `POST accounts` / `POST accounts/[id]/same-as` | PB.2, PB.3 | Unlinked account; link to the Plaid account (§2.2) |
| `GET years`, `GET years/[year]` | PB.4, PB.6 | Progress; rows with lines (paged, 200); the summary; the grid |
| `PUT rows/[id]/lines`, `POST lines/bulk`, `DELETE rows/[id]/lines` | PB.4 | Set, split, bulk (one request, ≤ 500 rows), clear; `not_ours` is a kind, not `ignored` |
| `GET/PUT rates` | PB.6a | Past rates; `POST rates/suggest` |
| `POST rows/split-by-fund` `{ rowIds }` | PB.6a | `proposeFundSplit` per row, answers suggestions; confirming is `lines/bulk` |
| `PUT years/[year]` | PB.6 | `opening_owed`, `opening_funds`, `overrides`, `old_records` |
| `GET years/[year]/summary.pdf`, `.csv` | PB.6 | Summary and lines; comparison included |
| `POST years/[year]/close`, `/reopen`, `/share`, `/unshare` | PB.7, PB.7a | |
| `POST years/[year]/adjustments`, `/brought-forward`, `/paid-ahead` | PB.7 | Into 4.11's routes' writers (not by HTTP) |
| `POST review` | PB.8a | The assistant's suggestions |
| `POST say` `{ orgId, year, sentence, questions }` | Q3 | Reads a sentence against the open questions; writes nothing |
| `GET /api/org/my-account/earlier-history?unit=` | PB.7a | The owner's reader |
| `GET questions[?closed=1]` | OQ.2 | Questions the caller may see, their rows' facts (past rows only), `waiting`, `canAsk`; a helper only their own |
| `GET questions/people` | OQ.2 | Who can be asked: board and admins, property managers, helpers with their end date. Askers only |
| `POST questions` `{ question, askedMemberId, rowIds?, year?, accountId?, statementId?, follows? }` | OQ.2 | Ask; every id checked to be this community's, rows past |
| `POST questions/[id]/answer` `{ answer, seen }` | OQ.2 | Answer, change it, or (an asker) write it down |
| `POST questions/[id]/pass` `{ askedMemberId, seen }` | OQ.2 | Ask someone else; open questions only |
| `POST questions/[id]/close` `{ note?, seen }` | OQ.2 | Close; the note is required with no answer. Never reopens. A stale `seen` is 409 with the question as it is |

---

## 14. Screens, at 375 and 1280

As built by `docs/plan-past-years-simpler.md` (SP.1 to SP.6, 2027-01-01). Other sections of this file that say
"the Homes, Rates or Compare tab" mean those parts of Summary and Setup below. The answer list has its own spec,
`spec-past-years-answer-list.md`. Faster labelling: `docs/plan-past-years-labelling-speed.md`.

**Upload Statements** (`docs/plan-bank-pdf-wizard.md`, "Wizard design") opens a wizard for every
file: all accounts' monthly PDFs in one drop (Files, then Check and fix), each read once, the account
asked and never guessed. A CSV, OFX, QFX or QBO goes to the upload sheet. On a phone PDFs, CSV and
OFX all go in through **Choose Files**; adding an account and mapping columns are for a computer.

Money › Bank has a pill **Past Years** (registry row beside the feed, `section: "payments"`,
needs `money:read` or the bookkeeper grant, `mod("payments")` or `mod("funds")`). shadcn only through
project components; `AppTabLine` for the sections and the views.

### 14.1 Desk, 1280

```
Past Years                                                            [⋯]  [Upload Statements]
[2023 ▾]  170 of 204 to do
Rows · Summary · Setup 1
┌ All 204 · To do 170 · Money in 120 · Money out 84 ───────┐ ┌ Help label these rows ────────┐
│ [Filter]                                                 │ │ 11 to answer · most money first│
│ [Search by name, amount or date                        ] │ │ Say it in a sentence [       ] │
│ ☐ Mar 3  ZELLE FROM PAT LEE   +$400.00                   │ │ [Confirm All 4 Ready]          │
│   ○ Not labelled               [Note or Ask]  [Label]    │ │ Harbor Pool Service · 12 rows  │
│ ☐ Mar 9  FPL                  −$312.18                   │ │ Suggested: Pool                │
│   ● Labelled · 1 note          [Note or Ask]  [Change]   │ │ [Confirm] [Change]             │
└──────────────────────────────────────────────────────────┘ └────────────────────────────────┘
```

**Header.** Upload Statements, and a ⋯ menu with what the viewer may open, in this order: Statements and
Accounts, Earlier Records (computer only), Helpers, Open Questions, How This Works, and Review with the
Assistant (on Rows, for who may use it). With no year yet, Statements and Accounts is open on the page and the
upload button is there, not in the header.

**Year bar.** One line: the year and "170 of 204 to do". To do is a row not labelled, partly labelled, only
suggested, "Not explained yet" or still to explain, counted once. A closed year adds "Closed Feb 2, 2027 by Pat
Lee. It is read only." with Reopen Year; a year with shared months adds "Owners see …".

**Rows.** Four views: **All**, **To do**, **Money in**, **Money out**. Money in and out go by the bank's plus or
minus, labelled or not, loan rows too; Summary lists loan money apart and says why the two differ. A row of $0.00
is only in All and To do. Everything else is in **Filter**: account, home, fund, month, and **Show only** (No home
yet, Ignored, Has a note, Has an open question; all but Ignored are offered only when a row has it). Rows still
to explain are reached by See Them in the answer list and show as a chip.

- **A row** has one button: Label, Change, or View when it is read only (a helper who may suggest: Suggest or
  Change Suggestion). A suggested row also has Confirm. **Note or Ask** is beside it: a menu of Write a Note and
  Ask Someone, or just the one the viewer may do. A note or an open question shows as a mark on the row.
- **The form** is a panel on the right from 1200 px, in the answer list's place; below that it opens under the row. It
  has kind, home (search), months, fund lines, category and note. **Add Line** splits, with the remainder live.
  **Add a Home** and **Split Evenly** share a deposit across homes (`docs/spec-bank-history-import.md` §8).
- **Ticking.** Each row has its box. Select all shown, Select All N, Label N Rows, Ask About N Rows, Split by Fund
  and Clear Selection show only after a search, a one-payee filter or a tick; Tick by amount after the first two.
- **Keys:** ↑/↓ rows, Enter opens, Space ticks, `h` home, `c` category, ⌘Enter saves and moves on.

**Summary**, one page with Go to links:

1. Download PDF, Download Summary CSV, See Where the Money Went, Close Year; "From bank statements. Not
   reviewed."; the start of your books; each account's rows labelled, with **Rows for QuickBooks**.
2. **The year's figures:** per account and month (opening, in, out, closing, proof); per fund and category; loans; the
   fund figures card with **Ask for an Adjustment** per fund.
3. **Homes:** the grid (§7.3), with Bring Forward Balances and Post Paid-Ahead Credits.
4. **Compare with your old records:** paste or upload, the table (§8.2), the foot.

**Setup**, never for a helper: **Rates** (the rate list, Add Rate, Suggest From Payments), then **What owners
see** (months shared one at a time, and owners' messages). The Setup tab counts the messages that need an answer
**in the year on screen**, and a line at its top goes to them. Another year's messages count only once that year is
chosen.

**Money through another fund's account** (derived on read, nothing stored): a confirmed line whose
fund is not its bank account's fund (else Operating) is marked on its row, "Paid from Operating
checking ••1234" for money out, "Received in …" for money in. Transfers, paid ahead, Not ours and
Not explained yet are never marked, nor is a line with no fund. Loan money received and loan
principal are marked by the loan's fund (none: Operating), as the fund figures count them
(`plan-loan-tracking.md` §4.1). There is no view for these rows: the Fund and Account filters find
them, and `past-<year>.csv` has the same words in its last column. The year summary PDF says only how many rows there are ("14 payments moved through
another fund's account. The year's CSV lists them."). It is a note for reference, not a fault.

### 14.2 Phone, 375

```
Past Years                 [⋯]  [Upload]
[2023 ▾]  170 of 204 to do
Rows · Summary · Setup
11 to answer                     [Open]
[Name, amount or date]  [Filter]
────────────────────────────────
Mar 3 · ZELLE FROM PAT LEE  +$400.00
Suggested: Unit 7
○ Suggested, not counted  [Confirm] [Note or Ask] [Change]
```

- The answer list is one line that opens (`spec-past-years-answer-list.md` §10). The views are inside Filter, and any
  but All shows as a chip.
- **Label** opens a full-height sheet with the remainder fixed at the bottom. Targets are 44 px.
- Only on a computer: ticking, Earlier Records, the column map and the Compare paste. Upload takes OFX, PDFs and a
  CSV whose account already has a column map.

Between 768 and 1199 px the answer list is above the rows, held to 45% of the screen's height (70% with an item
open).

### 14.3 States and copy

- No start and no draft opening: "When do your books start?" with **Choose the Start Date** → the opening record.
- Upload refused: "This statement does not add up: it starts at $12,400.00, its rows add $3,210.00,
  and it ends at $15,580.00 (−$30.00). The balance jumps after Mar 14."
- A suggestion is not counted until a person confirms it: "Suggested, not counted".
- Closed year: read only. No answer list; rows have View and Note or Ask.
- A year from earlier records has no answer list, no charts, no Close Year and no Rows for QuickBooks.
- Past Years switched off: "Past Years is off", with the button to turn it on for who may.

### 14.4 Questions about the rows

`core/shared/bank/past-questions.ts` (pure, no model call) finds them; they are shown as items of the one answer list
(`AnswerList.vue`, `AnswerItem.vue`; `spec-past-years-answer-list.md`). Rows with lines, transfers and the bank's own
interest and fees are never asked about.

**Rows in months shared with owners are asked about.** One with no label may be labelled once
(`spec-finance-year-parts.md` §4.2), so it stays in the list, and "Owners already see …" says so before the press.
Only Review with the Assistant leaves those months out.

| Kind | Raised when | Answers |
|---|---|---|
| amount | 3+ deposits of one amount of $100 or more that no past rate reads as dues or an assessment | Opens the rate form in Setup, filled in: assessment (once, to the special assessment fund when there is one) or monthly dues, from the earliest row's month |
| assessment | 3+ rows of one amount the rates read as an assessment, naming a home or nobody | Labels them as suggested |
| home | A named payer of money in with no suggested home | A home; other income; a loan; our own account |
| payee | A payee of money out with nothing to confirm, on 2+ rows or $1,000+ | Category and vendor; a loan payment; our own account |
| repeat | 3+ deposits from one company, not a person rail, in 3+ months, each under a month's dues ($500 with none on record) | Other income ("Laundry"); an owner's home; a loan; our own account |

- **Preview, then Label N Rows.** `planAnswer` gives each row's lines, checked with `lineRefusal`,
  and the rows left out with why. Nothing is written until confirmed; the write is `lines/bulk`, so
  a home answer also saves the payer's name.
- A home answer reads each amount as a suggestion would (§6.4): dues, assessment or both. A misfit
  is left out.
- "A Loan" or "A Loan Payment" picks the loan and shows its split preview: money in is loan money
  received, money out is interest and principal (`plan-loan-tracking.md` §4.3). Confirm All never takes one.
- An assessment answer may save deposits with no home. The preview says how many; Confirm All still
  never does (D1).
- **Ask Me Later** and **I Don't Know** put the item away until the page is left.
- **Undo:** Show Them lists the rows just labelled; Clear Label on each removes it, except in a month owners see.
  The payer's saved name stays, so those rows are then suggested for that home.
- The year's read sends `charges` (each home's past bills) to those who label an open year, and each
  fund's `kind`.

**Say it in a sentence** (Q3, `past-say.ts`, `POST say`). A box in the answer list, for who may review with
the Assistant (admin, Treasurer, Secretary, with the assistant on). "Jane pays for unit 312" fills
the answer in and shows the same preview; nothing is saved until Label N Rows.

- The screen sends the sentence (300 characters) and up to 40 items, the open one first, as kind and row ids.
  The server rebuilds each from its own rows. A sentence may answer any of them; the list moves to it.
- The model reads stripped words, homes with owners and payer names, and vendors, all under short
  keys. It answers one tool call, taking only an answer that question offers: home, vendor and
  category, loan, our own account, other income, yes to an assessment, or for a repeated amount the
  rate (which opens the rate form; it is saved there). Anything else is "I couldn't tell".
- It never adds a vendor or a home. A vendor is filled in only when one on file matches.
- Gates and cost as `POST review`: `requireAiAccess` (spends), the community's credits, one line of
  AI history without the sentence. Model: the standard tier.

### 14.5 Open questions

A question put to a named person about the old finances (`docs/plan-finance-open-questions.md`; routes
and rules are OQ.2). Mockup: `docs/mockup-finance-open-questions.html`. OQ.4 builds everything here not
marked **OQ.5**. Words in quotes are the exact copy. `{name}` is the person asked.

**Two rules for the whole feature.** It fails on its own: a question read that is loading or fails never
holds up or replaces Past Years. And typed words are never lost to a refusal.

#### Parts

All in `app/components/PastBooks/`. Nothing in `components/ui` changes.

| File | What it is | Built from |
|---|---|---|
| `open-questions.ts` | Types of the route's answer; the pure words and grouping below | — |
| `use-open-questions.ts` | One store, made in `Worksheet.vue` and passed as `:store`: `answer`, `failed`, `load()`, `replace(question)`, `drafts`, `kept` | — |
| `QuestionsWaiting.vue` | "Waiting for you" | `ios-card p-4 space-y-3` |
| `QuestionList.vue` | "Open questions" | `ios-card p-4 sm:p-6 space-y-4`, as `Helpers.vue` |
| `QuestionCard.vue` | One question, its buttons and its forms. The same card in both lists and in a row's Notes panel (`compact`) | `AppButton`, `AppTextarea`, `Label`, native `<select>`, `useSaving` |
| `QuestionKept.vue` | Words that could not be saved | `ios-card card-attention p-4` |
| `AskForm.vue` | Ask a Question, and a follow-up | `AppBottomSheet`, `:detents="['large']"` |

The answer list (§14.4) is a different thing: it asks the person labelling about rows, and puts nothing to anyone.

#### Reading

- `GET questions?orgId&closed=1`, started with the years list and not awaited by it. One read holds
  everything; the screen filters. It is read again, quietly, after each write here and after Helpers
  grants, renews or takes back.
- **Loading:** nothing is drawn, no spinner. **`ready: false`:** nothing is drawn, ever.
- **Failed:** one line under the header, `role="alert"`, `text-sm text-destructive`: "Questions could not
  be loaded." and a link button "Try Again". If an earlier answer is on screen, it stays.
- Changing community empties the store, drafts included.

#### Order on the page

Header → helper banner → failed line → kept words → **Waiting for you** or **Open questions** → Helpers →
Statements and Accounts → year bar → sections. While Open questions is open, Waiting for you is not drawn: its
questions are in that list, so none shows twice there. These sections also show when there is no start date or
no past year yet.

#### In the ⋯ menu

"Open Questions · 5", after **Helpers**, `data-testid="questions-toggle"`. The number is every question not closed; at zero it reads "Open
Questions". Shown when `ready` and the viewer is not a helper (`!helperView`). It opens the section in
the page, as Helpers does. Opening moves focus to the section's heading (`tabindex="-1"`).

#### Waiting for you

Drawn only when `waiting` is not empty. Heading (`h2 type-card`) "Waiting for you", count beside it in
`type-meta`: "2". Cards in the order `waiting` gives, divided by `divide-y`, no card inside a card.

**A helper** has no Open questions list, so the questions put to them that no longer wait are one line
below the card (or alone, when nothing waits): a link button "Your Earlier Questions · 2",
`aria-expanded`, opening the same cards under "Your earlier questions": answered, then closed, newest
first. One closed without an answer is there too, with its closing note. Not drawn at zero.

#### One question (`QuestionCard`)

From top to bottom:

1. The question: `text-sm font-medium t-text whitespace-pre-line break-words`, `tabindex="-1"`. Over 6
   lines it is clamped, with a link button "Show All" / "Show Less".
2. Who and when, `text-xs t-text-muted`: "Pat Lee asked · Dec 31 · 3 days ago". Days are whole days from
   `askedAt`: "today", "yesterday", "{n} days ago". In `compact` it starts "Pat Lee asked {name}".
3. What it is about, `text-sm t-text-muted tabular-nums`, one line each, only what is set, never in
   `compact` for the rows:
   - year and account, on one line: "About 2024 · Operating checking ••4417", or either alone;
   - statement: "Statement, Mar 1 to Mar 31, 2024" with a link "Download CSV" (`rowsCsvUrl` with
     `{ statement }`, `accountId` from the statement); removed: "Statement, Mar 1 to Mar 31, 2024. It was
     removed." and no link;
   - rows: the first 3, each its `text`, or the route's `note` when it has no text. A removed row is its
     text, then "This row was removed with its statement." More than 3: link button "Show All {n} Rows".
4. A follow-up: "Follows up: {first 80 characters of the first question}…". Only when `follows` is among
   the questions read.
5. The answer, when there is one: a block with `border-l-2 pl-3`, first "{name} answered · Jan 2", "You
   answered · Jan 2" for the person themselves, or "Written down by Pat Lee, for {name} · Jan 2"; then
   the answer, `whitespace-pre-line`, clamped as 1.
6. When closed: "Closed by Pat Lee · Jan 4", then the closing note on its own line.
7. Access, only when `state` is `open`, `access` is set and `access.open` is false: `text-sm
   text-warning`, "{name}'s access ended Dec 12." or, with no date, "{name} can no longer open Past
   Years." Under it, "Give Access Again" (needs `canGrant` and `askedFor.memberId`) and "Ask Someone
   Else".
8. The buttons, in one wrapping row, then the form that is open.

| Shown when | Button | Variant |
|---|---|---|
| `can.answer`, open | Answer | default |
| `can.answer`, answered | Change My Answer | outline |
| `can.close`, answered | Close Question | default |
| `can.writeDown`, open | Write Down an Answer | outline |
| `can.writeDown`, answered | Change the Answer | outline |
| `canAsk`, answered or closed | Ask a Follow-up | ghost |
| `can.pass`, and 7 is not shown | Ask Someone Else | ghost |
| `can.close`, open | Close Question | ghost |
| a row is `here`, not `compact` (**OQ.5**) | See the Row / See the {n} Rows | ghost |

In that order. `size="sm"`, `min-h-11 sm:min-h-0`. While a form is open the row of buttons is hidden, so
the form's own button is the only filled one. One form open per card.

#### The forms in a card

Each opens in place, at both widths. `:ref="saving.root"`, `Label` over the field, the message line
(`text-sm text-destructive`, `role="alert"`), then Cancel (ghost) and the save button (default) on the
right. The save button is disabled while the needed field is empty, or unchanged when changing an answer.

| Form | Label | Placeholder | Line under the field | Save button | Toast |
|---|---|---|---|---|---|
| Answer | Your answer | What you remember, even if you are not sure | The board, admins and the bookkeeper can read it. You can change it until the question is closed. | Save Answer | Answer saved |
| Change my answer | Your answer | — (filled in) | Same | Save Answer | Answer saved |
| Write down | What {name} said | What they told you, by phone or in person | It shows as written down by you, for {name}. | Save Answer | Answer written down |
| Change the answer | What {name} said | — (filled in) | Same | Save Answer | Answer saved |
| Ask someone else | Who to ask instead | the people list | It will no longer wait for {name}. | Ask This Person | Now waiting for {new name} |
| Close, answered | Closing note (optional) | — | {name} can read this note. A closed question is kept, but does not open again. | Close Question | Question closed |
| Close, open | Why close it without an answer? | We found the invoice | Same | Close Question | Question closed |

Answers are `rows="4"`, notes `rows="2"`. `maxlength` is 4,000 and 2,000; from 200 left the line under
the field ends "{n} characters left". After a save the route's `question` replaces the one on screen.

#### Open questions

Heading "Open questions". Under it, `text-sm t-text-muted`: "Questions about the old finances, and who
each one waits for. They never show on owners' pages." On the right, for askers (`canAsk`): **Ask a
Question** (default, `size="sm"`).

Groups, each an `h3 type-micro` with its count, questions inside oldest first, `divide-y`:

1. "Waiting for you · 1": open, `askedFor.isMe`;
2. "Waiting for {name} · 2": open, one group per person asked, by name;
3. "Answered, to read and close · 1";
4. "Closed · 8", newest first, only with the switch on.

At the foot, `AppSwitch` "Show closed questions", as the Helpers switch is laid out; not drawn when none
is closed. **Empty**, nothing open: `AppEmptyState` icon `lucide:message-circle-question`, title "No open
questions", description "Ask someone who knows the old books, such as a former treasurer." for askers,
"Questions the board asks about the old finances show here." for others.

#### Ask a Question

`AppBottomSheet`, a sheet on a phone and a dialog on the desk. Title "Ask a question"; "Ask about 4 rows"
from rows; "Ask a follow-up".

| Field | Detail |
|---|---|
| **Who to ask** | `<select>`, first option "Choose a person". An `<optgroup>` per group from `GET questions/people`, read when the sheet opens; helpers read "Sam Ortiz · until Mar 1". While loading: disabled, "Loading people…". Failed: "The list of people could not be loaded." and "Try Again" in its place. Under it, a link button "Not listed? Give Them Access First" |
| **Question** | `AppTextarea rows="4"`, 2,000. Placeholder "What was this payment for?" |
| **About** | From rows: the first 3 rows' words and "and {n} more", no fields. Otherwise three selects, "Year (optional)", "Account (optional)" and, once an account with imported statements is chosen, "Statement (optional)" ("Mar 1 to Mar 31, 2024"). First options "Any year", "Any account", "Any statement". Accounts and statements come from `past` (`canUpload` only); without it, accounts are the shown year's and there is no statement. Changing the account clears the statement |
| Line at the end | "The board, admins and the bookkeeper can read this too. It never shows on owners' pages." |

Footer: Cancel, **Ask**. Disabled until there is a person and a question. It sends `rowIds` only when
asked from rows, and then no year, account or statement. Toast: "Question saved. {name} sees it in Past
Years." (OQ.6 adds the bell and changes nothing here.) On success the sheet closes and its draft is
cleared.

**A follow-up** shows the first question and its answer above the fields, clamped to 3 lines. The same
person is chosen if they are still in the list, else nobody. No About fields: "About the same rows, year
and account as the first question." It sends `follows` and the first question's year, account and
statement (left out when removed), never `rowIds`; the server takes the rows.

**Give them access first.** The sheet closes with its draft kept. Helpers opens, scrolled to, with its
Add a Helper sheet open. Helpers shows a line at its top while a question is parked: "Your question is
kept." with a link button "Go Back to Your Question". When access is granted, the person is chosen in the
draft and the question's sheet opens again. The same link under **Ask someone else** returns to that
form. "Give Access Again" opens Add a Helper with the person chosen; if they are not in its list, no one
is chosen and the sheet says "{name} is not an active member with a login. Invite them first."
`Helpers.vue` gains props `start?: { memberId?: string; name?: string }` and `parked?: boolean`, and
emits `granted(memberId)`, `changed` and `back`.

#### `seen`, refusals and typed words

- `seen` is the `version` of the question **as the card draws it when the button is pressed**. It changes with
  the state, the person asked, the answer and the answer's file (a mark, never the file's id), so a file
  added since the card was drawn is never removed or replaced unseen.
- What is typed is kept in `store.drafts`, by `"{question id}:{form}"`; the ask sheet's by `"new"` and
  `"follow:{id}"`. So closing a section, changing year or a reread loses nothing. A draft is cleared when
  it is saved, or on Cancel. Cancel with words typed asks through `useConfirm`: "Discard what you typed?",
  "Discard", "Keep Writing". While any draft has words, `useUnsavedWork().guardUnsaved` holds app updates
  back. A page reload does lose them.
- **Every refusal** leaves the form open with its words, and shows the route's own sentence (`errorOf`) on
  the message line. That covers QuickBooks leading, the demo community, a person who cannot be asked, a
  row now after the start and a failed connection; the screen has no flag for these and hides nothing.
- **409 with `data.question`** also replaces the question on screen. If the same action is still in the
  new `can`, the form stays and the next press sends the new `version`. The route says: "This question
  changed since you opened it. Read it as it is now, then try again."
- **The action is gone** (closed, passed on, `their_answer`, `not_yours`, 404, access ended): the form
  closes and its words move to `QuestionKept`, under the header. It takes focus and scrolls into view.

| Reason | `QuestionKept` says |
|---|---|
| `closed` | "This question was closed while you were writing. Your words were not saved." |
| `their_answer`, or `answered` on Ask Someone Else | "{name} answered while you were writing. Your words were not saved." |
| `not_found`, `not_yours` | "This question is no longer waiting for you. Your words were not saved." |
| any other 403 | The route's sentence, then "Your words were not saved." |

Below it the question in `t-text-muted`, the words in a read-only `AppTextarea` labelled "What you wrote",
and the buttons **Copy** (outline; reads "Copied" for 2 seconds), **Ask a Follow-up** (askers, when the
question is still readable) and **Done** (ghost, clears it). With no words typed (Ask Someone Else, or an
empty note) it is a `toast.error` of the same first sentence instead. A reread that removes the action
from an open form does the same.

- **Access ended while on the page.** The next read or write is refused as above. On a reload, Past Years
  shows its own "Past Years isn't available". Kept words stay until the page is left.

#### On a row (OQ.5)

- **Ask Someone**, in the row's **Note or Ask** menu (`NoteOrAsk.vue`), or an **Ask** button for someone who
  cannot leave notes. `min-h-11` on a phone, `aria-label` with the date and name. Shown when `ready`, `canAsk` and the year is not earlier
  records (`source !== 'reference_ledger'`). It works in a closed year and on a locked row.
- **Mark**, beside "2 notes", same style: "Question for Sam Ortiz", "Question for you", or "Sam Ortiz
  answered". Two or more not closed: "2 open questions". Closed ones leave no mark.
- **Notes panel**: above the notes, `p type-micro` "Questions" and this row's questions as `compact`
  cards, closed ones too, newest first; then `p type-micro` "Notes". Neither heading when the row has no
  question. The panel opens for anyone who can note, as today.
- **`PastRow.questions?: { id, state, forName, forMe }[]`**, not-closed ones, is written onto the year's
  rows by a watcher on the store and the year. Never copy the rows: labelling changes them in place.

**Ticked rows.** In the bar, after Label: **Ask About 4 Rows** (outline, `size="sm"`). Over 100 ticked it
is disabled and the bar adds "Ask about 100 rows or fewer." After the question is saved the ticks are
cleared. An open year ticks as today. In a **closed year** an asker on the desk may tick every row,
and once one is ticked the bar shows only Select all shown, the count, Ask About N Rows and Clear Selection: no labelling,
no Split by Fund, no Tick by amount, and the label form never docks. No ticking on a phone.

**See the Rows.** Goes to Rows, view All, clears the filters and sets `only` to the `here` rows. Rows in
several years open the first year; a line above the list says "2 more rows are in 2023." with "Show
2023" per year. For this `rowOut` adds each `here` row's `year` (`fiscalYearOf`, with the start month the
gate already reads): the one route change in OQ.5, with its test. Changing year this way keeps the filter.

**The `only` chip** takes its words from what set it, in `onlyText`: labelling "Rows you just labelled";
a question "Question: {first 40 characters}", with "…" when cut. Clearing `only` clears `onlyText`.

**Show only** `question`, "Has an open question", in `SHOWS` (in Filter), offered when a row has one. Keeps a row
whose `questions` is not empty.

#### A link to one question

`?question=<id>` (the bell, OQ.6): after the read, open the place that holds it (Waiting for you; else
Open questions, with closed ones shown if it is closed; for a helper, Your Earlier Questions), scroll to
it and focus its words. Not found: `role="status"` line where the failed line goes, "That question can't
be shown. It may have been put to someone else." Then take `question` out of the address.

#### Finances (OQ.6)

Under `MonthCheckLine`, same card and shape, icon `lucide:message-circle-question`, chevron, a link to
Past Years: "1 finance question waits for you" / "{n} finance questions wait for you" (`waiting.length`).
Board view only. Nothing while loading, at zero or on a failed read.

#### Focus and keyboard

| When | Focus goes to |
|---|---|
| A form opens | Its first field |
| Saved, the card stays | The question's words |
| Saved, the card leaves the section | The next card's words, else the section's heading, else the page's heading |
| Cancel | The button that opened the form |
| The ask sheet closes | The button that opened it (the sheet does this) |

Escape in a form is Cancel. ⌘↩ or Ctrl+↩ in a text field saves. The desk keys of the row list (`h`, `c`,
Space, Enter, arrows) do nothing inside a question, a form or a button: `onKeydown` returns early when the
target is in `[data-question-card]`. Targets are 44 px on a phone. No state is said by colour alone.

#### Widths

- **375:** one column. Card buttons wrap; the form's buttons sit on the right. Ask is a full-height sheet. No ticking.
- **1280:** the same sections across the page; text columns and forms are at most `max-w-2xl`. In the ask
  dialog Year and Account share a row. The questions are never beside the rows.

#### What each person sees

| | Asker | Rest of the board, bookkeeper, admitted manager | Helper |
|---|---|---|---|
| Open Questions in the ⋯ menu, and its list | Yes | Yes, no Ask, Close or Ask Someone Else | No |
| Waiting for you | Put to them, answers to theirs, and answers whose asker can no longer ask | Put to them | Put to them |
| Ask on rows | Yes | No | No |
| Row mark, Notes panel | Every question | Every question | Only their own |

#### Files (OQ.7, built 2026-12-31)

Not in the mockup. One photo or PDF (JPEG, PNG, WebP or PDF, 4 MB) on a question, and one on its answer.
The control, label and refusals are Something Looks Wrong's (`QuestionFileInput.vue`): "A photo of a
check or a bank confirmation (optional)". A chosen file of the wrong kind or over 4 MB is said under the
control at once and nothing is sent; the server checks the bytes again.

- **Where.** In the Ask sheet under the question, with "{name} will be able to open this file." once a
  person is chosen. In Answer, Change My Answer, Write Down an Answer and Change the Answer under the text.
  Ask Someone Else says "{name} will be able to open the file on this question." when it has one.
- **On the card,** "Open the File" under the question and under the answer, 44 px on a phone, opening in a
  new tab. The card never has the file's id.
- **Words first.** The question or answer is saved, then the file. If only the file fails, the words stand.
  The sheet becomes "Attach the file" with "Try the File Again" and "Close Without the File". A card's form
  stays open with "Your answer is saved. The file was not attached." and the same two buttons; the card
  stays in Waiting for you until one is pressed.
- A new file takes the old one's place and the old one is deleted. A changed answer with no new file keeps
  its file. A question's file is chosen only when asking and cannot be removed. A follow-up carries none.
- **The answer's file stays unless removed** (Peter, 2026-12-31). Whoever may change an answer that has a
  file sees it by name in the form, with **Remove** and **Undo**. Remove only marks it: the file is deleted
  after the answer is saved, and a refused save leaves it. So when the person asked replaces a written-down
  answer, the written-down file stays under theirs unless they remove it or attach their own. Their form says
  "Added by {asker} with the written-down answer"; on the card, a file the answer's writer did not add keeps
  "Added by {name}" (from the file's `uploaded_by`; "Added with the written-down answer" if that names no
  one).

**Routes.** `POST questions/[id]/answer` takes `removeFile: true`. `POST questions/[id]/file` (multipart `orgId`, `which` = `question` or `answer`, `seen`, `file`)
and `GET questions/[id]/file?orgId&which` (`core/server/utils/past-question-files.ts`). On a question:
askers, while open. On an answer: `answerAs`'s rules, and the person asked only once the words are theirs.
Opening: whoever `mayRead`s the question; a helper's own only, nothing after access ends or a pass.

**When the file's name cannot be read** the questions are listed all the same: "Open the File" stays, the form
says "The file", and nothing is said of who added it.

**Kept from every other way in.** Filed in Records › Opening balances, marked `record-past-question`. The
asset proxy, the file routes, the library's lists, email attachments and the shareable export leave it out.
The full export, which has the questions, has their files too (`core/shared/export/files.ts`): each is named
with the id its question gives. The shareable copy says it left them out. Storage counts it.

#### Tests

OQ.7: wrong kind and over 4 MB refused; storage counted and given back; a replaced file deleted; a helper
opens only their own question's files; nothing opens after access ends, a pass or for another community;
a closed question and an old `seen` refused; the words stand when the file fails; a written-down answer's
file is kept by default, removed when chosen, replaced by a new one and unchanged after a refused save, and
says who added it; the asset proxy and
email refuse the file.
OQ.4: loading, not ready and failed draw no section and never hide the years; card absent when nothing
waits; the list grouped by person; ended access shows both ways on; a helper sees no button and no
people read is made; each refusal reason keeps the words (form or `QuestionKept`) and the next save sends
the new `version`; parking a question for Helpers brings it back with the person chosen.
OQ.5: the `question` Show only keeps open and answered, not closed; ticked rows send those ids; a closed year ticks but
never docks the label form; the chip names what set it; a removed row shows its words; rows in two years.

---

## 15. Build order (replaces the plan's PB.1–PB.9 rows)

Same conductor rules (plan-payments-easy §7). PB.A is done.

| Id | Model | Depends | Files in scope | Tests | Done when |
|---|---|---|---|---|---|
| **PB.1** | Sonnet | PB.0 | `scripts/add-past-books.ts`, `scripts/lib/past-books-fields.ts`, `tests/scripts/add-past-books.test.ts`, `core/types/directus.ts`, `core/shared/export/collections.ts`, `core/shared/roles/admin-shut-fields.ts`, `package.json` script | Script test against a fake client: dry run makes GETs only; a rerun finds nothing; a field of another type aborts; no policy on the six collections | Dry run shown. **Stop for Peter to apply**; then `generate:types` matches and `snapshot:layout` |
| PB.2 | Opus | PB.1 | `core/shared/bank/statement-import.ts` (CSV, OFX, proof, `dedupeImport`), `core/server/api/org/past-books/imports/*`, `accounts.post.ts`; `FEED_ONLY` and the `before_start` refusals in `core/server/utils/bank.ts`, `bank-row-deposit.ts` and every route of §3; `holdings.ts`, `balances.ts` `statements` skip | Fixtures: a year of CSV (signed and debit/credit) and a year of OFX import and add up; the same file again adds nothing; a file with a row removed is refused with the gap and the jump named; a statement overlapping the feed writes only ticked rows; the §3 byte-for-byte fixture; each refusing route 409s on a Plaid row before the start | All of that, plus books green on payments-test |
| PB.3 | Sonnet | PB.2 | Upload sheet (`app/components/PastBooks/UploadSheet.vue`), column map, preview with proof, unlinked accounts and **This Is the Account I Uploaded** in Setup › Bank (`BankSettings.vue`), statement filed under Financial reports, "Before your start date" on the feed (`BankFeed.vue`, `ReadyToRecord.vue`) | Component tests for the preview states | Walked on the test community with a real bank's CSV export, phone and desk |
| PB.4 | Opus | PB.1 | `core/shared/bank/row-lines.ts`, `core/shared/bank/past-access.ts`, §5's keys in `categories.ts`, `core/server/api/org/past-books/rows/*`, `lines/bulk.post.ts`, `years` (create, with the one-source check) | A split that does not add up is refused; wrong sign refused; a bulk label of 11 rows is one request; a closed year refuses; a single-home label remembers the payer name through the party writer; a multi-home split remembers none; a bookkeeper labels and cannot upload; the FD.6 mirror-check test | All tests pass |
| PB.5 | Sonnet | PB.3, PB.4 | `app/pages/[slug]/admin/past-years.vue`, `app/components/PastBooks/*` (rows, inline editor, filters, bulk), registry row | — | 200 rows labelled on the test community without leaving the page; keyboard-only labelling at the desk; phone label sheet walked |
| PB.6 | Sonnet | PB.5 | Summary, grid, Compare tab and their routes; `core/shared/bank/old-records.ts`; PDF and CSV | Comparison cases of §8.2; a paste changes no label or figure (before/after snapshot) | Summary closing equals the December statement; every total opens its rows; 36 homes pasted show the 4 that differ with reasons; relabelling moves a difference |
| PB.6a | Opus | PB.6 | `past-rates.ts`, `fund-split.ts`, `past-year-figures.ts`, rates routes and sheet, Split by Fund, fund figures (§7.4) | Each §6.2 rule to the cent; a payment made in January for December split at December's rate; a July rate change affects July on only; dues and an assessment stream side by side; basis-point remainders as `fundShares` | 40 Zelle rows for ten homes split in one bulk step and fund totals equal the grid's; the driving case fixture (§16) gives its fund figures |
| PB.7 | Opus | PB.6a, 4.11 | Ask for an Adjustment, Bring Forward Balances, Post Paid-Ahead Credits (batch generalised in `paid-ahead.ts`), close/reopen, books rule 21 | PB.A batch still reads; paid-ahead credits net of PB.A's; rule 21 names a seeded allocation on an uploaded row | An approved $8,000.00 adjustment moves the line; five homes brought forward in one batch read as 4.11's single ones; books green |
| PB.7b | Opus | PB.7, PB.6a | Brought-forward balances split by fund (Peter, 2026-12-13): each home's owed amount at the start splits into one line per fund (dues → Operating and its fund lines, an assessment → its fund) from PB.6a's past rates and the year's fund lines, through 4.11's owner adjustment with `opening_adjustments.fund` set; the batch still one board approval; 4.11's single brought-forward reads the same with a fund; collecting it later fills the right fund | A home behind $1,200 dues and $800 assessment brings forward two lines in two funds; remainders by `fundShares`; a home with no rate falls back to Operating and is named; PB.A and PB.7 batches still read; books rule 23 and the fund balances agree | The driving case (§16) starts with the assessment arrears in the assessment fund; books green |
| PB.7a | Opus | PB.7 | `earlier-history.ts`, owner route, My account section, Share/Unshare, preview as owner, Something Looks Wrong, reference-ledger import | Ownership-date cut; no wording in the answer; no live reader imports it | As the plan's PB.7a row |
| PB.8 | Opus | PB.2 | PDF reading under the AI gate (`ai_access` key), fix screen | Stripping test; proof gate | A 12-page PDF imports proved or names the rows in doubt |
| PB.8a | Opus | PB.5, PB.6a | Review with the Assistant | Payload holds no account or reference number | As the plan's PB.8a row |
| PB.9 | Opus | all | Review, plus two file gaps (Peter, 2026-12-13): `past-<year>.csv` (and `past-<year>-compared.csv` where old records were pasted) in the bookkeeper pack (`core/server/utils/bookkeeper-pack.ts`), and the fund figures ("What each fund should hold", PB.6a) in the year summary PDF (`past-report-files.ts`); and an owner link with no `start_date` is not shown in earlier history (no longer owned-from-the-beginning), and Share with Owners is refused while any home in the year has such a link, naming the homes. (`earlier-history.ts`, the share route) | Full suite, typecheck, `check:books`, walks as admin, Treasurer, board seat, bookkeeper, owner (finds nothing unshared) | Clean |
| PB.9b | Sonnet | PB.9 | Two PB.9 findings (Peter, 2026-12-13). (1) **W1 wording:** a worksheet opening adjustment reads "(<year>, from the past-books worksheet)" and links "The <year> year summary" (its stored PDF), not 4.11's accountant wording — read `past_year` into the adjustment view (`approval-views.ts`, opening wording helpers), update the expectations. (2) **Owned since:** an editable start date on each owner row of the unit record, beside 4.7's End Ownership (admins and the Treasurer, and the Secretary since PB.9c; written through the existing owner-link writer with its author); Share with Owners' refusal links each named home to its owner row and offers, per home, "Owned this home before <oldest year>" (a confirmation per home, never a blanket default); 5.1's import takes an optional "owned since" column (note in 5.1's row if 5.1 is not built) | Wording test for a worksheet adjustment and an accountant one; setting Owned Since lets the share through; the per-home confirmation sets the date to the oldest year's first day and is logged; a home not confirmed stays refused | A year shares once every named home has a date; the approval reads the worksheet wording |
| PB.9a | Opus | PB.9 | **Billed in monthly installments** (Peter, 2026-12-13): an amount per quarter or per year billed as monthly charges that add up exactly, the extra cents in the cycle's last month ($1,600 a quarter → $533.33, $533.33, $533.34; 1033 Lenox's pattern since the board allowed monthly payments). Past rates (`past-rates.ts`, `fund-split.ts`, the Rates sheet): a frequency such as `quarterly_monthly` / `yearly_monthly` (no schema change for past rates unless the field's choices need it). Live dues (4.2's wizard, `dues-form.ts`, `dues-setup.ts`, `core/shared/billing/engine.ts`, the recurring worker): the schedule keeps the period amount and bills installments — **its own schema stop** (a script, dry run by the conductor, Peter applies, then `snapshot:layout` and `generate:types`). Fund lines split per installment with `fundShares` so each fund's three installments add up to its quarterly share. Late fees treat each installment as its own charge (4.9) | Each installment pattern to the cent over a year (quarterly→3, yearly→12, $1,600 and an amount that divides evenly); fund lines per installment add up per fund per quarter; a rate that changes from quarterly to installments mid-year bills each month once; the live worker posts $533.33, $533.33, $533.34 and the dues preview shows them; late fee on one installment | 1033 Lenox's past year with the switch to monthly shows no home a cent behind; live preview matches |
| PB.10 | Sonnet | PB.9 | Batch PDF upload (Peter, 2026-12-13): drop many monthly PDF statements for one account at once; they are read one by one in date order through PB.8's read route (each read is a credit spend, shown before starting, stoppable), each runs PB.8's proof and dedupe, and one list shows every month as imported, already here, or needs fixing (opening PB.8's fix screen for that month); a month whose opening balance does not equal the previous month's closing is named | Three months in one drop import in order; a duplicate month adds nothing; a month that does not add up stops only that month; the batch can be stopped and resumed without re-reading imported months; credits charged once per month read | 1033 Lenox's 2023–2024 Chase PDFs for one account load in one drop |
| PB.11 | Opus | PB.10, PB.9c | **Past books helper** (Peter, 2026-12-13): a named person — a former treasurer, a board member, an owner — given time-limited access to the worksheet. **Only an active member can be granted** (invited first, accepted and active; no grant creates or invites a login, so it sends no email). Granted by admins and the President, and by the Treasurer and Secretary (`records:keep`); a property manager only if the board turns that on (off by default). Two levels: **Read and note** (every past year's rows, summary, compare; notes on rows) and **Read, note and suggest** (also labels rows as suggestions, `suggested_from: helper`, confirmed by admins, the President, the Treasurer or the Secretary, or a property manager if the board allows; §11.1). Never: live money, upload, asks, close, share, approvals. Expires (60 days default, renewable), revocable at once, every action logged under the helper's name, a warning before granting that the helper will see other owners' payments. The spec settles storage (a grant record and row notes; a schema stop if needed) | Granting a non-active member is refused; a helper reads and notes but cannot upload, ask, close or share; a suggest-level label is a suggestion until confirmed; an expired or revoked grant reads nothing; the grant and each note are logged | 1033 Lenox's former treasurer, once active, notes a year's Zelle rows and the Treasurer confirms them |

PB.2 and PB.4 can run in either order after PB.1 (different files); one writer at a time.

---

## 16. The driving case, end to end

A treasurer kept operating dues and a 40-year special assessment in one checking account, took lump
Zelle payments with no memos, and kept a spreadsheet of per-home totals with no dates.

1. **Start**: the board saves a draft opening for Jan 1, 2027 (4.11). Statement lines: checking ••6789.
2. **Statements in**: the account is linked, so 2025–2026 rows are already in the feed (730 days).
   The treasurer uploads 24 monthly PDFs or CSVs as **proof only** (§2.5: nothing written, the
   months turn "Adds up"); any month Plaid missed rows is shown and the rows ticked in. With no link:
   a `statements` account and 24 CSV uploads.
3. **Funds**: `Operating` exists; `Special assessment` (kind `special_assessment`) exists live because
   the assessment continues after 2027. `opening_funds` for 2025 typed from what the board knows
   (0 if nothing, marked typed).
4. **Past rates**: dues $380 a month from Jan 2025 → Operating; assessment stream $120 a month from
   Jan 2025 → Special assessment; a dues change from Jan 2026. If unknown, **Suggest From Payments**
   proposes them (`from_payments`, W6).
5. **Homes named**: each Zelle row's payer is matched by the remembered names, then the assistant
   (PB.8a) for nicknames and spouses; a person confirms; each confirmation remembers the name for
   the live feed.
6. **`proposeFundSplit`**: a lump $1,500 from Unit 4B on Mar 3 → Mar dues $380 + Mar assessment $120
   + Apr dues $380 + Apr assessment $120 + May dues $380 + $120 to May's assessment, months by rule.
   Bulk-confirmed for the year.
7. **Cross-check**: the spreadsheet is pasted on 2026 with `covers: [2025, 2026]` if it spans both;
   32 homes agree, 4 differ, each with a reason; relabels follow; dues/assessment columns that
   differ are "For the accountant".
8. **Fund figures**: Special assessment should hold $41,300.00 at Dec 31, 2026; it has no account,
   so Operating checking holds it.
9. **Opening adjustment**: Ask for an Adjustment moves $41,300.00 from under review into Special
   assessment (or proposes the correction if the board had put it all in Operating: a move back to
   the line from Operating, then into Special assessment, as two adjustments), with the summary PDF
   as the document (W1). The board approves. Phase 6 later moves the cash to its own account.

---

## 17. Decisions

Adopted on these recommendations unless Peter objects. **Needs Peter** marks the ones that change
what the plan said or touch owners' money.

| # | Call | Recommendation | |
|---|---|---|---|
| P1 | 4.11's "Before your start date" on the feed is not built, and the feed can turn a pre-start row into a live payment today | Build it in PB.2 with the refusals (§1 rule 3, §3). It is a fix to shipped work, not new scope | **Decided (Peter, 2026-12-13): build it in PB.2** |
| P2 | Dedupe: plan says same date, amount and position | Exact key only, no near matching; on a linked account the feed wins and statement-only rows in the feed's period are imported only when ticked (§2.3) | adopted |
| P3 | An unlinked account needs an id and must stay out of live balances | `external_id: manual:<uuid>` and a new `status: statements` (§2.2, §12) | adopted |
| P4 | Linking a Plaid account later that was uploaded by hand | **This Is the Account I Uploaded**: moves rows and imports, feed row wins (§2.2) | adopted |
| P5 | Fund figures need a balance on the first day of the oldest year | New `past_years.opening_funds`, typed and marked (§7.4) | adopted |
| P6 | Dues and an assessment for the same home at once (the driving case) | `past_rates.stream` (`dues` · `assessment`); replacement is per stream (§6.1) | adopted |
| P7 | A treasurer's spreadsheet may span several years | `old_records.covers`, stored on the last year, compared against the sum (§8.1) | adopted |
| P8 | Old records compare cash by arrival date, not months covered | Compare by row date within the covered years (§8.2) | adopted |
| P9 | One source per year with FD.6 (not built) | Unique `past_years` per year; each side refuses the other; worksheet years are fiscal years (§8.4) | **Decided (Peter, 2026-12-13): a past year is the fiscal year** |
| P10 | Bring Forward in a batch needs 5.2, which is not built | Generalise PB.A's batch (`batch: "brought_forward"`) in PB.7 (§9) | adopted |
| P11 | PB.A already credited paid-ahead homes from a pasted list | PB.7 proposes only the difference per home; never takes a credit back (§9) | adopted |
| P12 | `percent_interest`/`unit_rate` past rates read today's unit weights | Assume unchanged, say so, override per home (§6.1) | adopted |
| P13 | Bank interest vs the charge type `interest` | Key `bank_interest`, "Interest earned", grouped with Other (§5) | adopted |
| P14 | Export tier of the new collections | `FULL_ONLY` as the plan says; uploaded `bank_transactions` rows stay `BOTH` like all bank rows | **Decided (Peter, 2026-12-13): full export only** |
| P15 | W4's AI switch | A key in `hoa_organizations.ai_access`, no new field | adopted |
| P16 | Proving months the feed already holds | A statement upload over feed months writes nothing and records the balances as proof (§2.5); a month with no statement is "Not proved", not red | adopted |
