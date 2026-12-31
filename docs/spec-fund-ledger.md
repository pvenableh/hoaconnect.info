# Spec — the fund ledger

Package L.S of `docs/plan-fund-ledger.md`. Written 2026-12-22; revised the same day for plan §7 calls 10 to 13
(rule L37 added, adjusting entries and permissions follow the oversight grants). Draft rules version **1**.

What this spec settles: the ledger collections and their fields (§2), the chart of accounts (§3), the posting
rules with a worked example each (§4, **the posting table, for gate A**), what posts nothing and why (§5), how
cash figures are read from accrual lines (§6), rules versions (§7), the rebuild (§8), permissions (§9), books-check
rules (§10) and the map from every write site in the survey to its rule (§11). The month check, lock, adjusting
entries, year close, statements and the year-end pack are in `docs/spec-month-close.md`.

Rules marked **CPA to confirm** are the ones the research does not settle. Each is written as the rule this spec
recommends, so the build can go ahead (plan §7 call 9); they are collected in §12 and in
`docs/notes/fund-ledger-cpa-questions.md`.

## 1. Ground rules

1. **Scope.** The ledger is kept for a community when `FUND_LEDGER=1`, its finance level is Collect or Track, and
   its setup is A (`payment_setup` is `hoa_connect` or null). Setups B, C and D keep no ledger (another system
   keeps the books; QuickBooks is frozen, plan §3.4). 605 Lincoln's rows are never read or written by the ledger
   writer, the rebuild or any seed.
2. **An entry per event.** Each money event (§4) writes one entry, in the same request as the source row. An entry
   has lines. Each line carries one account (§3), one fund, and a signed amount in whole cents: **debit positive,
   credit negative.**
3. **Every entry sums to zero in each fund** (and so in total). Money that belongs to one fund but sits in, or
   leaves from, another fund's bank account is carried by a pair of lines: *Due from* in the fund that owns the
   money, *Due to* in the fund whose bank holds it (§4.0, G3).
4. **Accrual stored, cash shown.** A charge posts to the owners' receivable when it falls due; a payment clears
   it. Expenses post when paid (plan §7 call 8). Cash reports are read from the same lines (§6).
5. **Entries are never edited or deleted.** A wrong entry is undone by a reversal entry (every line negated) and,
   where needed, a new entry. The only deletes are the rebuild's, in open months (§8).
6. **Dates.** `entry_date` is a calendar day in the community's time zone (`localIsoDate`). `period` is its
   `YYYY-MM`. An entry whose natural date falls in a signed-off month is dated the first day of the earliest open
   month and names the month it belongs to in `corrects_period` (spec-month-close §3).
7. **Null fund reads as Operating**, as today. The writer resolves it to the Operating fund's id; a line never
   stores a null fund.
8. **Money in cents inside, dollars at the edges.** Examples below are written in dollars for reading.

## 2. Collections and fields

Created by L.0's schema script. Only adds; no existing field changes. Month-check collections are in
`spec-month-close.md` §8 and go in the same script.

### `ledger_entries`

| Field | Type | Notes |
|---|---|---|
| `id` | uuid | |
| `organization` | m2o `hoa_organizations` | required |
| `entry_date` | date | community-local day |
| `period` | string(7) | `YYYY-MM` of `entry_date`; indexed with `organization` |
| `kind` | string | `event`, `reversal`, `opening`, `adjusting`, `closing` |
| `rule` | string | the posting rule id, `L1` … `L37` (§4); `L33` and `L37` adjusting, `L34` closing |
| `rules_version` | integer | §7 |
| `source_collection` | string | e.g. `payment_allocations`; null for adjusting and closing |
| `source_id` | string | id of the source row; for a rule that reads several rows, the row named in §4 |
| `source_key` | string | idempotency key, unique per `organization` (§4.0 G6) |
| `reverses` | m2o `ledger_entries` | set on a reversal |
| `corrects_period` | string(7) | set when the natural date fell in a signed-off month |
| `memo` | string | short, plain; no member contact details |
| `made_by` | string | `app`, `rebuild`, `accountant` (an adjusting entry by someone holding the accountant set), `board` (any other adjusting entry, including L37) |
| `approval` | m2o `money_approvals` | adjusting entries (the second person's approval), and events that went through an approval |
| `author` | m2o `directus_users` | the person behind an adjusting entry; null for app entries (memory note "Directus user_created stamp": set it explicitly) |
| `created_at` | timestamp | |

### `ledger_lines`

| Field | Type | Notes |
|---|---|---|
| `id` | uuid | |
| `entry` | m2o `ledger_entries` | required |
| `organization` | m2o | denormalised for reads |
| `entry_date`, `period` | date, string(7) | denormalised from the entry |
| `line_no` | integer | order within the entry |
| `fund` | m2o `finance_funds` | required, never null |
| `account` | string | chart code (§3), e.g. `1100` |
| `amount_cents` | bigint | signed; debit positive |
| `bank_account` | m2o `bank_accounts` | required on `1000` lines; null elsewhere |
| `counter_fund` | m2o `finance_funds` | required on `1200`, `1210`, `2200`, `2210`; never equal to `fund` |
| `charge` | m2o `payment_requests` | required on `1100` lines |
| `member` | m2o `hoa_members` (the existing member collection) | required on `1100` and `2100` lines |
| `unit` | m2o units | from the charge; null when the charge has none |
| `loan` | m2o `hoa_loans` | the bank loan a `2300` line is for; required on every one the app posts, null on an adjusting entry |

### `ledger_account_labels`

An accountant's own names for lines (plan §3.1). `organization`, `account` (code), `label`, `group_label`, `sort`.
Changes names in reports and the journal file only. Keys never change.

### `ledger_rebuilds`

One row per rebuild run (§8): `organization`, `started_at`, `finished_at`, `rules_version`, `dry_run`,
`entries_removed`, `entries_written`, `refused` (json: months it would have changed but could not), `result`.

### Invariants the writer enforces before it saves

- Per entry: for every fund, the sum of `amount_cents` is 0.
- Per entry: for every pair of funds F and G, the `1200`/`2200` lines in F naming G equal, with the sign turned,
  the `2200`/`1200` lines in G naming F; the same for `1210`/`2210`.
- Required references are present (`bank_account`, `counter_fund`, `charge`, `member`) as the table above says.
- `entry_date` is not in a signed-off month, unless `kind` is `adjusting` in an open fiscal year
  (spec-month-close §5).
- An entry that fails any of these is not saved, and the source write fails with it (same request).

## 3. The chart of accounts

Fixed, in code (`core/shared/ledger/chart.ts`, package L.1). Boards never edit it. "Per" says which reference a
line on that account carries. "Adjusting only" accounts are never posted by the app; only an accountant's
adjusting entry uses them. "Cash class" is the line the account feeds in the report of cash receipts and
expenditures (spec-month-close §6.1). "1120-H" is the tax tag kept for later (plan §7 call 8; not used in this
plan's screens).

| Code | Name | Type | Per | Posted by | Cash class | 1120-H |
|---|---|---|---|---|---|---|
| 1000 | Cash — *bank account name* | asset | bank account | app | cash | — |
| 1050 | Payments not yet deposited | asset | — | app | cash | — |
| 1060 | Stripe in transit | asset | — | app | cash | — |
| 1100 | Owners' receivable | asset | charge, member | app | — | — |
| 1150 | Disputed payments held by Stripe | asset | — | app | — | — |
| 1190 | Allowance for uncollectible assessments | contra-asset | — | adjusting only | — | — |
| 1200 | Due from *fund* | asset | counter fund | app | — | — |
| 1210 | Loan to *fund* | asset | counter fund | app | — | — |
| 1300 | Prepaid expenses | asset | — | adjusting only | — | — |
| 2000 | Accounts payable | liability | — | adjusting only (L33, and the board's L37) | — | — |
| 2010 | Accrued expenses | liability | — | adjusting only | — | — |
| 2100 | Paid ahead (prepaid assessments) | liability | member | app | — | — |
| 2110 | Unidentified money | liability | — | app | — | — |
| 2200 | Due to *fund* | liability | counter fund | app | — | — |
| 2210 | Loan from *fund* | liability | counter fund | app | — | — |
| 2300 | Loans payable (bank) | liability | loan | app (L28, L29, L38–L40), and adjusting entries | — | — |
| 2400 | Assessments received in advance — reserve (contract liability) | liability | — | adjusting only | — | — |
| 3000 | Fund balance | fund balance | — | app (opening, closing) | — | — |
| 3100 | Transfers between funds | fund balance | — | app | transfers | — |
| 3200 | Surplus returned to owners | fund balance | — | app | refunds | — |
| 4000 | Regular assessments | income | — | app | receipts: assessments | member assessment |
| 4010 | Special assessments | income | — | app | receipts: special assessments | member assessment |
| 4100 | Late fees | income | — | app | receipts: fees | member other |
| 4110 | Interest charged to owners | income | — | app | receipts: fees | member other |
| 4120 | Fines | income | — | app | receipts: fees | member other |
| 4130 | Collection costs charged | income | — | app | receipts: fees | member other |
| 4150 | Processing fees paid by owners | income | — | app | receipts: fees | member other |
| 4200 | Interest earned | income | — | app | receipts: interest | investment |
| 4300 | Other income | income | — | app | receipts: other | non-member (default; CPA may retag) |
| 4900 | Waivers and write-offs | contra-income | — | app | — | — |
| 5000 | Insurance | expense | — | app | insurance | — |
| 5010 | Landscaping and grounds | expense | — | app | lawn care | — |
| 5020 | Utilities | expense | — | app | refuse and utilities | — |
| 5030 | Repairs and maintenance | expense | — | app | building maintenance | — |
| 5040 | Management | expense | — | app | professional and management fees | — |
| 5050 | Legal and professional | expense | — | app | professional and management fees | — |
| 5060 | Administration | expense | — | app | administration and salaries | — |
| 5070 | Taxes and licenses | expense | — | app | taxes | — |
| 5080 | Bank and processing fees | expense | — | app | administration and salaries | — |
| 5090 | Reserve projects | expense | — | app | reserves (capital and deferred maintenance) | — |
| 5100 | Amenities | expense | — | app | recreation | — |
| 5110 | Other | expense | — | app | other | — |
| 5120 | Loan interest | expense | — | app | other | — |

43 accounts. The 5000-series codes are paired by name with the thirteen keys in `core/shared/finance/categories.ts`
(`insurance` → 5000 … `other` → 5110, `loan_interest` → 5120). Charge types map to income: `monthly_dues` → 4000,
`assessment` → 4010, `late_fee` → 4100, `interest` → 4110, `fine` → 4120, `collection_cost` → 4130, `other` →
4300; `balance_forward` and `source = opening` charges are part of the opening entry (L28), never income.

**Reserve accounts.** Each fund of kind `reserve` is one reserve account in the sense of Rule 61B-22.006 (a pooled
reserve is one fund; a reserve per component is one fund per component). Its `3000` balance, with the 4000/4200
additions, 5090 spending and 3100 transfers, is the per-account schedule (spec-month-close §6.2). No separate
component collection is added. **CPA to confirm (C12).**

## 4. The posting table

### 4.0 General rules every row follows

- **G1 Fund of a line.** Receivable and income lines take the charge's fund. Payment lines take the allocation's
  fund (`payment_allocations.fund`, required today). Expense lines take the expense's fund. Fees, owner-paid
  processing fees and unapplied credit are Operating's (as `allocate.ts` and `balances.ts` do today).
- **G2 Fund of a bank line.** A `1000` line always sits in its bank account's own fund (`bank_accounts.fund`;
  null is Operating). `1050` and `1060` are clearing accounts, not bank accounts: their lines take the money's
  fund (G1). Only a real bank account has a home fund.
- **G3 Crossing funds.** When a line's money belongs to fund F but the bank line sits in fund H (F ≠ H), the
  writer adds in F a `1200` *Due from H* line and in H a `2200` *Due to F* line of the same size, so each fund
  balances. The sign follows the bank line: money arriving in H's bank is a debit to `1200` in F and a credit to
  `2200` in H (L6, L7, L10); money leaving H's bank is a credit to `1200` in F and a debit to `2200` in H (L12, L18,
  L21, L30). Every rule that moves money through a bank uses this one form, whichever fund the bank belongs to
  (L20, L21 and L22 apply it once per bank, so a bank that is neither fund's own needs no special case). Revised
  2026-12-22 (plan call 14): L18's example had used `2200` in the spending fund.
- **G4 Receiving account of a payment.** By `payment_transactions.method`: `online` → `1060`; `check`, `cash`,
  `money_order` → `1050`; `zelle`, `ach`, `wire`, `other` → `1000` for the bank account it landed in
  (`core/shared/ledger/books/landed-bank.ts`: the bank row it was recorded from, else its deposit's bank account,
  else the pay-to account's bank account (the notice it answered, then its charges' funds, the evidence order of
  `core/shared/quickbooks/landed.ts`), else Operating's first bank account; never the account set to receive
  payments today); a transaction first posted as unidentified (L23) → `2110`; `credit_memo` → L14.
- **G5 Settled money only.** A transaction posts when it is counted money under `isCountedMoney(a, mode)`
  (spec-one-set-of-books): settled, not a credit memo, this community's Stripe mode. Pending, failed and
  other-mode rows post nothing until they settle.
- **G6 Idempotency.** `source_key` = `<rule>:<source_collection>:<source_id>[:<part>]`; a reversal's key is
  `rev:<key of the entry it reverses>:<n>`. A replayed webhook or a retried request finds the key and writes
  nothing.
- **G7 Reversal.** Undoing an event posts a `reversal` entry: every line of the original, negated, dated the day
  of the undoing (G8 applies). Rows below that say "reversal of Lx" mean this.
- **G8 Locked months.** See §1 rule 6.
- **G9 Paid before it falls due.** A payment allocation (or credit applied) to a charge whose L1 has not posted
  yet (pay ahead makes future charges early, `core/server/utils/pay-ahead.ts`) credits `2100` instead of `1100`,
  carrying the charge and member. When that charge's L1 posts on its due day, the same entry adds Dr `2100`, Cr
  `1100` for what was paid ahead on it. So a charge paid ahead never shows as receivable, and `2100` is everything
  owners have paid that is not yet due.
- **G10 Stripe fees that arrive late.** When Stripe's fee is learned after L4 posted (`charge.succeeded` with the
  fee on the balance transaction, the route-payouts run, `scripts/restate-stripe-fee.ts`), the writer posts the
  difference: Dr `5080`, Cr `1060` (or the reverse), in Operating, dated the payment's date (G8 applies), with
  `source_key` `L4fee:<transaction id>:<n>`.

In the examples: a Florida condominium with three funds, **OP** (Operating), **RS** (Reserve, pooled) and **SA**
(Roof special assessment, its money kept in Operating's bank account), and two bank accounts, **OPB** (fund OP)
and **RSB** (fund RS). Dr is a positive amount, Cr negative. "Check" is the per-fund sum, which must be 0.

**G9 example.** On May 20 an owner pays June's $340 OP charge ahead by Zelle into OPB (the pay-ahead flow made the
June charge early). May 20:

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 1000 Cash — OPB | 340.00 | |
| OP | 2100 Paid ahead (June charge) | | 340.00 |

June 1, the charge's L1 with G9's line:

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 1100 Owners' receivable (June charge) | 340.00 | |
| OP | 4000 Regular assessments | | 340.00 |
| OP | 2100 Paid ahead (June charge) | 340.00 | |
| OP | 1100 Owners' receivable (June charge) | | 340.00 |

Check: OP 0 in each; the June charge's `1100` ends at 0, and `2100` for it at 0.

**G10 example.** The L4 payment posted with no Stripe fee known; `charge.succeeded` later reports $0.80.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 5080 Bank and processing fees | 0.80 | |
| OP | 1060 Stripe in transit | | 0.80 |

Check: OP 0.

### L1 — A charge falls due (dues)

Source: `payment_requests` with `status` not `draft` or `canceled`, `origin` app, `source` not `opening` or
`plan`, `request_type` not `balance_forward`. Dated: `due_date`. Posted by the daily billing run on its due day,
or at once when a charge is made with a due date on or before today. **CPA to confirm (C1):** an assessment is
earned on its due date (not its billing date, not spread over the month).

Lines: Dr `1100` (charge, member, unit) · Cr income by `request_type` (§3). Both in the charge's fund.

Example: May dues of $400 billed as two charges, $340 to OP and $60 to RS.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 1100 Owners' receivable | 340.00 | |
| OP | 4000 Regular assessments | | 340.00 |
| RS | 1100 Owners' receivable | 60.00 | |
| RS | 4000 Regular assessments | | 60.00 |

Check: OP 340 − 340 = 0; RS 60 − 60 = 0.

### L2 — A special assessment charge falls due

As L1, income `4010`, in the special assessment's fund.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| SA | 1100 Owners' receivable | 1,000.00 | |
| SA | 4010 Special assessments | | 1,000.00 |

Check: SA 0.

### L3 — A late fee, interest, fine, collection cost or other charge falls due

As L1, income `4100` late fee, `4110` interest, `4120` fine, `4130` collection cost, `4300` other, in the charge's
fund (Operating unless the charge names another). Made today by `scripts/billing-worker.ts` and the charge
routes.

Example: a $25 late fee.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 1100 Owners' receivable | 25.00 | |
| OP | 4100 Late fees | | 25.00 |

Check: OP 0.

### L4 — An online payment settles (Stripe)

Source: the `payment_transactions` row (method `online`) and its `payment_allocations` of kind `payment` and
`credit`. Dated: the day the payment succeeded (`received_on`). One entry per transaction.

Lines: per allocation, Dr `1060` in the allocation's fund, Cr `1100` (kind `payment`) or Cr `2100` (kind `credit`).
In Operating: Dr `1060` for the owner's fee (`convenience_fee`), Cr `4150` for the same; Dr `5080` for what
Stripe and the platform kept (`stripe_fee` + `platform_fee`), Cr `1060` for the same. So `1060` across the funds
ends at the transaction's `net_amount`. **CPA to confirm (C2):** owner-paid fees are gross income with the
processor's fees as an expense, not netted.

Example: $400 paid by bank debit on the L1 charges, owner pays a $3.00 fee, Stripe keeps $0.80 and the platform
$1.50. Net $400.70.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 1060 Stripe in transit | 340.70 | |
| OP | 5080 Bank and processing fees | 2.30 | |
| OP | 1100 Owners' receivable | | 340.00 |
| OP | 4150 Processing fees paid by owners | | 3.00 |
| RS | 1060 Stripe in transit | 60.00 | |
| RS | 1100 Owners' receivable | | 60.00 |

Check: OP 340.70 + 2.30 − 340 − 3 = 0; RS 0. (`1060` total 400.70 = net.) When the community absorbs the fee
(Florida cards: no owner fee), there is no `4150` line and OP's `1060` is 337.70.

### L5 — An offline payment is recorded (check, cash, money order)

Source: the transaction and its allocations. Dated: `received_on`. Receiving account `1050` (G4), in each
allocation's fund.

Example: a $400 check on the L1 charges.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 1050 Payments not yet deposited | 340.00 | |
| OP | 1100 Owners' receivable | | 340.00 |
| RS | 1050 Payments not yet deposited | 60.00 | |
| RS | 1100 Owners' receivable | | 60.00 |

Check: OP 0; RS 0.

### L6 — A deposit is taken to the bank

Source: `payment_deposits` when it closes with a `bank_account`. Dated: the day it closed. (A later bank match
links the bank row and does not move the date, so a rebuild gives the same entry; the month check reads the gap
as money on the way.) If the deposit's bank account is changed after it posted, the writer posts the reversal
and a new L6. Lines: Dr `1000` the deposit's bank account (its fund), Cr `1050` per fund
of the payments in it that were received into `1050` (a direct payment recorded from a bank row also has a deposit,
and its L7 already debited the bank); G3 for funds other than the bank's.

Example: the L5 check deposited to OPB.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 1000 Cash — OPB | 400.00 | |
| OP | 1050 Payments not yet deposited | | 340.00 |
| OP | 2200 Due to RS | | 60.00 |
| RS | 1200 Due from OP | 60.00 | |
| RS | 1050 Payments not yet deposited | | 60.00 |

Check: OP 400 − 340 − 60 = 0; RS 0.

### L7 — A payment lands straight in a bank (Zelle, ACH, wire)

Source: the transaction and its allocations (recorded by hand, from a member's notice, or from a bank row).
Dated: `received_on`. Receiving account: `1000` of the account it landed in (G4); G3 across funds.

Example: $400 by Zelle into OPB, on the L1 charges.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 1000 Cash — OPB | 400.00 | |
| OP | 1100 Owners' receivable | | 340.00 |
| OP | 2200 Due to RS | | 60.00 |
| RS | 1200 Due from OP | 60.00 | |
| RS | 1100 Owners' receivable | | 60.00 |

Check: OP 0; RS 0.

### L8 — Money paid ahead (overpayment)

Part of L4, L5 or L7: an allocation of kind `credit` (always Operating, `allocate.ts`) credits `2100` with the
member. Dated with its payment.

Example: $500 by Zelle into OPB on the $400 of L1 charges; $100 is held.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 1000 Cash — OPB | 500.00 | |
| OP | 1100 Owners' receivable | | 340.00 |
| OP | 2100 Paid ahead | | 100.00 |
| OP | 2200 Due to RS | | 60.00 |
| RS | 1200 Due from OP | 60.00 | |
| RS | 1100 Owners' receivable | | 60.00 |

Check: OP 500 − 340 − 100 − 60 = 0; RS 0.

### L9 — Credit held is put on a charge

Source: the `credit_applied` allocations of one application (`applyCredit`: a positive line per charge in the
charge's fund, one negative line in Operating). Dated: the allocation date. Lines: Dr `2100` (Operating, member),
Cr `1100` per charge; G3 when a charge is in another fund (the cash already sits in Operating's bank).

Example: the $100 held is applied to next month's charges once they fall due; in the community's apply order it
pays the $60 RS charge in full and $40 of the $340 OP charge.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 2100 Paid ahead | 100.00 | |
| OP | 1100 Owners' receivable | | 40.00 |
| OP | 2200 Due to RS | | 60.00 |
| RS | 1200 Due from OP | 60.00 | |
| RS | 1100 Owners' receivable | | 60.00 |

Check: OP 100 − 40 − 60 = 0; RS 0.

### L10 — A Stripe payout reaches the bank

Source: `stripe_payouts` when paid. Dated: Stripe's arrival date for the payout. Lines: Dr `1000` the payout account's bank account (its fund), Cr `1060` per fund for that fund's share of
the payout (from the payout's items: the `1060` lines of the entries it settles); G3 across funds. Refunds,
disputes and fees inside the payout were already posted against `1060` (L4, L11, L13), so the shares sum to the
payout's net. A routed payout (one per payout account) posts one entry per payout.

Example: one payout of the L4 payment, all to OPB.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 1000 Cash — OPB | 400.70 | |
| OP | 1060 Stripe in transit | | 340.70 |
| OP | 2200 Due to RS | | 60.00 |
| RS | 1200 Due from OP | 60.00 | |
| RS | 1060 Stripe in transit | | 60.00 |

Check: OP 400.70 − 340.70 − 60 = 0; RS 0. Routed instead: OP Dr OPB 340.70 / Cr 1060 340.70, and RS Dr RSB 60 /
Cr 1060 60, as two entries.

### L11 — A refund

Source: `payment_allocations` of kind `refund` (negative, with `refund_ref`), and the transaction's
`fee_refunded`. Dated: the refund's date. Lines: for each refund allocation, Dr `1100` (if the refunded allocation
was a payment: the charge opens again; Dr `2100` with the charge when that payment was held as paid ahead, G9) or Dr `2100` (if it was credit), Cr the paying account: `1060` for Stripe,
the `1000` account it was paid from for a check or bank transfer (G3). The owner's fee comes back last
(`fee-booking.ts`): Dr `4150`, Cr `1060`. A platform fee Stripe returns: Dr `1060`, Cr `5080`.

Example: the whole L4 payment refunded, owner's fee included; Stripe keeps its fee.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 1100 Owners' receivable | 340.00 | |
| OP | 4150 Processing fees paid by owners | 3.00 | |
| OP | 1060 Stripe in transit | | 343.00 |
| RS | 1100 Owners' receivable | 60.00 | |
| RS | 1060 Stripe in transit | | 60.00 |

Check: OP 340 + 3 − 343 = 0; RS 0.

### L12 — A payment comes back (bounced check, returned ACH)

Source: the transaction turning `failed` (or its return row) after it had posted. Posts the reversal of the
payment's entry (G7), dated the return day, and for a deposited check also the deposit's share: the bank line
comes off the bank account the money was in. The bank's or Stripe's return fee is L26 or a `5080` line from
Stripe's balance.

Example: the L5 check, deposited in L6, bounces; OPB is debited $400.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 1100 Owners' receivable | 340.00 | |
| OP | 2200 Due to RS | 60.00 | |
| OP | 1000 Cash — OPB | | 400.00 |
| RS | 1100 Owners' receivable | 60.00 | |
| RS | 1200 Due from OP | | 60.00 |

Check: OP 340 + 60 − 400 = 0; RS 0. If the community then charges a returned-payment fee, that is a new charge
(L3, `other` or `fine` as its rules say).

### L13 — A dispute (chargeback)

Source: the transaction's `disputed` change and Stripe's dispute events. Opened: Stripe takes the amount and its
dispute fee from the balance: Dr `1150` per allocation fund, Dr `5080` the fee (Operating), Cr `1060`. Won: Dr
`1060`, Cr `1150` (and the fee back, Dr `1060` Cr `5080`, if Stripe returns it). Lost: Dr `1100` (the charges
open again; Dr `2100` with the charge for paid-ahead money, G9, and Dr `2100` with the member for credit), Cr `1150`. **CPA to confirm (C10):** money under dispute is an asset until decided.

Example: a $400 card payment (community absorbed fees) disputed, $15 fee, then lost.

Opened:

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 1150 Disputed payments | 340.00 | |
| OP | 5080 Bank and processing fees | 15.00 | |
| OP | 1060 Stripe in transit | | 355.00 |
| RS | 1150 Disputed payments | 60.00 | |
| RS | 1060 Stripe in transit | | 60.00 |

Lost:

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 1100 Owners' receivable | 340.00 | |
| OP | 1150 Disputed payments | | 340.00 |
| RS | 1100 Owners' receivable | 60.00 | |
| RS | 1150 Disputed payments | | 60.00 |

Check: each fund 0 in each entry.

### L14 — A credit given to a household (credit memo)

Source: a `credit_memo` transaction (approval kind `credit`) and its allocations. Dated: the approval's decision
day. Lines: Dr `4900`, Cr `1100` (allocation of kind `payment`) or Cr `2100` (kind `credit`), in the allocation's
fund. No cash. **CPA to confirm (C3):** waivers, credits and write-offs are contra-income, not bad-debt expense.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 4900 Waivers and write-offs | 50.00 | |
| OP | 1100 Owners' receivable | | 50.00 |

Check: OP 0.

### L15 — A charge is waived or written off

Source: the `money_approvals` row of kind `waive` once applied (`applyCut` lowers the charge's `amount`; the cut is
kept in the charge's `waived`). Dated: the decision day; if that is before the charge falls due, the same day as
its L1. Lines: Dr `4900`, Cr `1100`, in the charge's fund. A board write-off of a delinquency is the same row.
An accountant who prefers an allowance uses `1190` in an adjusting entry instead.

Example: the L3 late fee waived.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 4900 Waivers and write-offs | 25.00 | |
| OP | 1100 Owners' receivable | | 25.00 |

Check: OP 0. L1 for a waived charge posts the charge's full amount before the cut (`amount + waived`), so the
waiver stays visible.

### L16 — A charge is canceled or voided

Source: approval kind `void`, or `status` → `canceled`. If its L1 has posted: the reversal of that L1 (G7), dated
the decision day. If not yet due: nothing (it never posted).

Example: the L2 assessment canceled after it fell due.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| SA | 4010 Special assessments | 1,000.00 | |
| SA | 1100 Owners' receivable | | 1,000.00 |

Check: SA 0.

### L17 — A posted charge is corrected (amount, fund, owner or type changed; approval kind `move`)

The reversal of its L1 and a new L1 with the new facts, both dated the correction day, in one entry pair. An edit
before the charge falls due posts nothing.

Example: a $340 OP dues charge moved to RS.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 4000 Regular assessments | 340.00 | |
| OP | 1100 Owners' receivable | | 340.00 |
| RS | 1100 Owners' receivable | 340.00 | |
| RS | 4000 Regular assessments | | 340.00 |

Check: OP 0; RS 0. If the charge was already partly paid, the existing allocations stay where they are; the
books check flags a payment allocation whose fund is not its charge's fund (§10, R-L6).

### L18 — An expense is paid

Source: `payment_expenses` reaching `paid`. Dated: `paid_date`. Lines: Dr the category's 5000-series account in
the expense's fund, Cr `1000` the bank account it was paid from (`paid_at_bank`, else the fund's own bank account,
else Operating's); G3 when that account is another fund's. Draft, submitted, approved and rejected expenses post
nothing; expenses post when paid (plan §7 call 8; **CPA to confirm (C6)**).

Example: $1,200 insurance paid from OPB; and a $5,000 reserve roof repair (fund RS) also paid from OPB.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 5000 Insurance | 1,200.00 | |
| OP | 1000 Cash — OPB | | 1,200.00 |

| Fund | Account | Dr | Cr |
|---|---|---|---|
| RS | 5090 Reserve projects | 5,000.00 | |
| RS | 1200 Due from OP | | 5,000.00 |
| OP | 2200 Due to RS | 5,000.00 | |
| OP | 1000 Cash — OPB | | 5,000.00 |

Check: each fund 0 in each entry.

### L19 — A paid expense is voided, or the vendor pays money back

Void after paid, or delete of a paid expense: the reversal of its L18. An edit to a paid expense's amount,
category, fund, paid date or bank account posts the reversal and a new L18 dated the edit day; other edits post
nothing. A vendor refund that arrives as a bank row recorded against the
expense: Dr `1000` the account it landed in, Cr the same 5000-series account and fund (G3 across funds).

Example: $200 back from the insurer into OPB.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 1000 Cash — OPB | 200.00 | |
| OP | 5000 Insurance | | 200.00 |

Check: OP 0.

### L20 — Money moved from one fund to another (`fund_transfers`, kind `fund_move`, status `done`)

Dated: the day the transfer is marked done. A done transfer that is voided posts its reversal (G7). Lines: Dr `3100` in
the giving fund, Cr `3100` in the receiving fund. If the transfer names both bank accounts and the money moved:
Cr `1000` the giving account, Dr `1000` the receiving account. If the money did not move between banks (the
receiving fund keeps its money in the giver's account, or no account is named): Cr `2200` *Due to receiver* in the
giver, Dr `1200` *Due from giver* in the receiver. Florida guard rails (vote, SIRS) run before the transfer can be
done, as today. **CPA to confirm (C4):** transfers are shown in changes in fund balances, not as income or
expense.

Example: the budgeted $1,000 reserve contribution, moved from OPB to RSB.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 3100 Transfers between funds | 1,000.00 | |
| OP | 1000 Cash — OPB | | 1,000.00 |
| RS | 1000 Cash — RSB | 1,000.00 | |
| RS | 3100 Transfers between funds | | 1,000.00 |

Check: OP 0; RS 0. Without a bank move: OP Dr 3100 1,000 / Cr 2200 Due to RS 1,000; RS Dr 1200 Due from OP 1,000
/ Cr 3100 1,000.

### L21 — A fund's own money changes banks (`fund_transfers`, kind `bank_move`, status `done`)

Dated as L20. Lines: Cr `1000` the account the money left, Dr `1000` the account it reached. When the two accounts
belong to different funds, the move settles what one owes the other: Dr `2200` in the fund whose bank it left, Cr
`1200` in the fund that owns it. Between two accounts of one fund: two bank lines in that fund. No fund balance
moves.

Example: RS's $60 that sat in OPB (L6) moved to RSB.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 2200 Due to RS | 60.00 | |
| OP | 1000 Cash — OPB | | 60.00 |
| RS | 1000 Cash — RSB | 60.00 | |
| RS | 1200 Due from OP | | 60.00 |

Check: OP 0; RS 0.

### L22 — A loan between funds, and its repayment (`fund_transfers` with `is_loan`; repayment rows have `repays`)

Dated as L20. Lending fund: Dr `1210` *Loan to borrower*, Cr `1000` its bank (or Cr `1200` if the money it lends
already sits in the borrower's bank). Borrowing fund: Dr `1000` its bank (or Dr `2200`), Cr `2210` *Loan from
lender*. Repayment is the same lines turned round. No fund balance moves. The Florida vote rule runs first, as
today; a SIRS fund cannot lend (`sirsBlocks`). **CPA to confirm (C5):** loans are kept apart from day-to-day due
to / due from. Florida counsel question 3 in `docs/research/payments-options/florida.md` still stands.

Example: RS lends OP $2,000, moved RSB → OPB.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| RS | 1210 Loan to OP | 2,000.00 | |
| RS | 1000 Cash — RSB | | 2,000.00 |
| OP | 1000 Cash — OPB | 2,000.00 | |
| OP | 2210 Loan from RS | | 2,000.00 |

Check: RS 0; OP 0.

### L23 — Unidentified money, and naming it later

Source: a bank row recorded as unidentified (a transaction with `unidentified` true and no member). Dated: the
bank row's date. Lines: Dr `1000` the account, Cr `2110`, in the account's fund. When it is named, its payment
posts as L7 with receiving account `2110` instead of `1000` (G4), dated the day it is named; G3 across funds.
Unidentified money that is returned to the sender: Dr `2110`, Cr `1000`.

Example: $250 arrives in OPB; a week later it is named as an owner's payment of a $250 OP charge.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 1000 Cash — OPB | 250.00 | |
| OP | 2110 Unidentified money | | 250.00 |

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 2110 Unidentified money | 250.00 | |
| OP | 1100 Owners' receivable | | 250.00 |

Check: OP 0 in each.

### L24 — Interest earned on a bank account

Source: a bank row recorded as interest (bank row line of kind income with the interest key). Dated: the bank row's
date. Lines: Dr `1000`, Cr `4200`, both in the bank account's fund, so reserve interest stays in the reserve
(s. 718.112(2)(f)3., s. 720.303(6)(h)).

| Fund | Account | Dr | Cr |
|---|---|---|---|
| RS | 1000 Cash — RSB | 18.00 | |
| RS | 4200 Interest earned | | 18.00 |

Check: RS 0.

### L25 — Other money in from a bank row (not an owner payment)

Source: a bank row recorded as other income (bank row lines with a fund and an income key). Lines: Dr `1000`, Cr
`4300` per line in the line's fund; G3 when the line's fund is not the account's.

Example: $75 of laundry money into OPB.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 1000 Cash — OPB | 75.00 | |
| OP | 4300 Other income | | 75.00 |

Check: OP 0.

### L26 — Money out from a bank row (bank charges and other spending recorded from the feed)

Source: a bank row recorded as an expense. Today that creates a `payment_expenses` row marked paid, so it posts as
L18. A bank row split into lines with categories posts one L18-shaped line pair per line.

Example: a $12 returned-item fee taken from OPB.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 5080 Bank and processing fees | 12.00 | |
| OP | 1000 Cash — OPB | | 12.00 |

Check: OP 0.

### L27 — Charges moved into a payment plan

Source: the plan's approval once applied: the old charges are cut (`waive` with a plan) and the instalment
charges are made (`source = plan`). Dated: the decision day. Lines: Cr `1100` for each old charge's cut, Dr `1100`
for each instalment charge, member and fund kept. No income line: the debt is restructured, not forgiven or
billed again. The instalment charges do not post L1 when they fall due. **CPA to confirm (C11).**

Example: $900 of overdue OP dues (three charges) into three $300 instalments.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 1100 Owners' receivable (instalments 1–3) | 900.00 | |
| OP | 1100 Owners' receivable (old charges) | | 900.00 |

Check: OP 0. A plan's charge that later goes unpaid and is cut back is L15.

### L28 — The opening entry

Source: `books_openings` / `hoa_organizations.books_start_date`, each fund's `opening_balance`, the opening charges
(`source = opening`, `balance_forward`) and opening credits. Dated: the books start date (one entry, `kind`
`opening`). Lines per fund: Dr `1000` each bank account's opening balance (in its own fund), Dr `1100` each
owner's open opening charges, Cr `2100` each owner's opening credit, G3 lines for a fund whose opening cash sits
in another fund's bank account, Cr `2300` what each bank loan owed at the start (in the loan's fund), and Cr `3000`
the remainder. The fund's
`opening_balance` must equal its cash (bank lines plus due from less due to); the writer refuses the entry if it
does not and books check says which fund.

Example: OPB holds $15,000, of which $3,000 is SA's; RSB holds $40,000; owners owe OP $1,500 and one owner holds
$200 of credit.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 1000 Cash — OPB | 15,000.00 | |
| OP | 1100 Owners' receivable | 1,500.00 | |
| OP | 2100 Paid ahead | | 200.00 |
| OP | 2200 Due to SA | | 3,000.00 |
| OP | 3000 Fund balance | | 13,300.00 |
| RS | 1000 Cash — RSB | 40,000.00 | |
| RS | 3000 Fund balance | | 40,000.00 |
| SA | 1200 Due from OP | 3,000.00 | |
| SA | 3000 Fund balance | | 3,000.00 |

Check: OP 15,000 + 1,500 − 200 − 3,000 − 13,300 = 0; RS 0; SA 0.

**Mid-year start (plan §3.5, call O4).** When the books start inside a fiscal year, the same entry also carries
the year's income and expense to date, by account and fund, from the old books, and `3000` takes the rest.
Example, OP's year to date: $30,000 regular assessments, $25,000 spent ($10,000 insurance, $15,000 repairs):

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 1000 Cash — OPB | 15,000.00 | |
| OP | 1100 Owners' receivable | 1,500.00 | |
| OP | 5000 Insurance | 10,000.00 | |
| OP | 5030 Repairs and maintenance | 15,000.00 | |
| OP | 2100 Paid ahead | | 200.00 |
| OP | 2200 Due to SA | | 3,000.00 |
| OP | 4000 Regular assessments | | 30,000.00 |
| OP | 3000 Fund balance | | 8,300.00 |

Check: OP 41,500 − 41,500 = 0 (RS and SA as above).

### L29 — An opening balance is corrected later

Source: an approved `opening_adjustments` row (and the past-books worksheet's results, which enter only this way,
`into-books.ts`). Dated: the decision day (G8). Lines: the asset or liability that changes against `3000` in the
same fund (a prior-period adjustment). **CPA to confirm (C8).**

Example: an owner turns out to have owed OP $500 more at the start.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 1100 Owners' receivable | 500.00 | |
| OP | 3000 Fund balance | | 500.00 |

Check: OP 0.

**A bank loan recorded after the books opened** (after `books_openings.opened_at`) also posts here, from `hoa_loans`: Dr
`3000`, Cr `2300` for what it owed at the start, in the loan's fund. `kind` is `opening` and it is dated the books start
date, so every open month shows the debt; when that month is signed off, G8 moves it to the earliest open month. A later
change to what was owed at the start is dated the same way.

### L30 — A special assessment fund closes with money left (s. 718.116(10) close-out)

Source: the fund's `close_out` record. Surplus returned in cash: Dr `3200` in the fund, Cr `1000` (G3 when the
money sits in another fund's bank). Surplus credited to owners for future assessments: Dr `3200`, Cr `2100` per
owner, in Operating (credit held is Operating's, G1; L9 then spends it there). The cash stays where it is, so the claim moves between the closing fund F and Operating: cash in Operating's bank, F Cr `1200` and Operating Dr `2200`; cash in F's own bank, F Cr `2200` and Operating Dr `1200`. Cash in a third fund's bank is not written. Surplus moved to another fund: L20. **CPA to confirm (C9).** (Revised 2026-12-22, plan call 19.)

Example: SA's $400 surplus returned by check from OPB (SA's money is kept there).

| Fund | Account | Dr | Cr |
|---|---|---|---|
| SA | 3200 Surplus returned to owners | 400.00 | |
| SA | 1200 Due from OP | | 400.00 |
| OP | 2200 Due to SA | 400.00 | |
| OP | 1000 Cash — OPB | | 400.00 |

Check: SA 0; OP 0.

### L31 — A payout fails, or a deposit is voided

The reversal of its L10 or L6 (G7), dated the day it failed or was voided. The money goes back to `1060` or
`1050`.

Example: the L10 payout fails and returns to Stripe.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 1060 Stripe in transit | 340.70 | |
| OP | 2200 Due to RS | 60.00 | |
| OP | 1000 Cash — OPB | | 400.70 |
| RS | 1060 Stripe in transit | 60.00 | |
| RS | 1200 Due from OP | | 60.00 |

Check: OP 0; RS 0.

### L32 — A payment's allocations are corrected (append-only correction rows)

Allocations are never edited; a correction writes new rows (a negative row taking money off one charge or fund, a
positive row putting it on another). Each correction row posts its own lines by the rule of its kind (L4–L9),
dated the correction day, with the same receiving account as the original payment (so a correction moves
receivable between charges or funds and touches no cash).

Example: $60 posted to an OP charge belonged on an RS charge (payment was by Zelle into OPB).

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 1100 Owners' receivable (OP charge) | 60.00 | |
| OP | 2200 Due to RS | | 60.00 |
| RS | 1200 Due from OP | 60.00 | |
| RS | 1100 Owners' receivable (RS charge) | | 60.00 |

Check: OP 0; RS 0.

### L33 — Adjusting entries

Typed or loaded by someone holding the "approve adjusting entries" grant, approved by a different holder of it
(never the author), `kind` `adjusting`, `made_by` `accountant` when the author holds the accountant set and `board`
otherwise (spec-month-close §5, §7). Any account except `1000`, `1050`, `1060`, `1100` and `2100` (bank-agreed months stay agreed and the
owners' sub-ledger stays tied; owner-level changes go through the app's own events). Must sum to zero per fund.
Full rules in `spec-month-close.md` §5.

Example: insurance of $6,000 paid in November covers the next twelve months; at the December 31 year end the
accountant defers ten months.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 1300 Prepaid expenses | 5,000.00 | |
| OP | 5000 Insurance | | 5,000.00 |

Check: OP 0.

### L34 — The year-end closing entry

Dated the last day of the fiscal year, `kind` `closing`, written when the year closes (spec-month-close §6). The lock refuses every entry dated in a signed-off month except an adjusting entry in an open fiscal year and this one: the closing entry is allowed in a signed-off month, by the year close only. Per
fund: every income, contra-income and expense account, `3100` and `3200` brought to zero against `3000`.

Example: OP's year: $50,000 regular assessments, $1,000 late fees, $200 waived, $45,000 of expenses (shown as one
line here; the entry has one line per account), $1,000 transferred to RS.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 4000 Regular assessments | 50,000.00 | |
| OP | 4100 Late fees | 1,000.00 | |
| OP | 4900 Waivers and write-offs | | 200.00 |
| OP | 5000–5110 (each expense account) | | 45,000.00 |
| OP | 3100 Transfers between funds | | 1,000.00 |
| OP | 3000 Fund balance | | 4,800.00 |

Check: OP 51,000 − 200 − 45,000 − 1,000 − 4,800 = 0. (RS closes its 3100 credit of 1,000 into 3000 the other way.)

### L35 — Interest taken back from an owner

Source: `core/server/utils/interest-back.ts` (`takeBackInterest`: a refund-type transaction and a `credit`
allocation). Interest the owner already paid is handed back as credit. Dated: the day it is taken back. Lines: Dr
`4900`, Cr `2100` (member), in Operating. When the interest charge is still open instead, it is a waiver (L15).
Undone (`returnInterestTakenBack`): the reversal (G7).

Example: $6 of paid interest returned as credit.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 4900 Waivers and write-offs | 6.00 | |
| OP | 2100 Paid ahead | | 6.00 |

Check: OP 0.

### L36 — A recorded payment is edited or reversed by hand

Source: `PATCH /api/org/payments/:id` and `POST /api/org/payments/:id/reverse`. A reversal posts the reversal of
the payment's entries (its L4/L5/L7 and any L6 or L10 share already posted for it, G7), dated the reversal day; the
charges open again. An edit that changes amount, date, method, landed account or member posts the reversal and a
new entry with the new facts, dated the edit day. An edit to a note or reference posts nothing.

Example: the L7 Zelle payment was recorded against the wrong owner and is reversed.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 1100 Owners' receivable | 340.00 | |
| OP | 2200 Due to RS | 60.00 | |
| OP | 1000 Cash — OPB | | 400.00 |
| RS | 1100 Owners' receivable | 60.00 | |
| RS | 1200 Due from OP | | 60.00 |

Check: OP 0; RS 0. Recording it again against the right owner is a new L7, or L23 if the payer is not yet known.

### L37 — Unpaid bills at year end, entered by the board (plan §7 call 10)

Source: the year-close screen's unpaid-bills step (spec-month-close §5.1), one approved `money_approvals` row of
kind `adjust` holding the bills. For a community that keeps its own books without an accountant. Dated: the fiscal
year's last day (allowed in a signed-off December, as an adjusting entry). `kind` `adjusting`, `made_by` `board`,
marked to reverse on the first day of the next fiscal year. Lines: per bill, Dr the bill's expense category
(5000-series) in the bill's fund, Cr `2000` Accounts payable in the same fund. No bank line, so no due to / due
from. The reversal (G7) is written when the year closes, dated the next year's first day; when the bill is paid
in January its L18 posts the expense again, so the year it is paid shows nothing for it and the year it belongs to
shows it once. **CPA to confirm (C20).**

Example: at the December 31 year end the treasurer enters two bills not yet paid: $800 of December landscaping
(OP) and a $3,000 roofer's invoice for reserve work finished in December (RS).

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 5010 Landscaping and grounds | 800.00 | |
| OP | 2000 Accounts payable | | 800.00 |
| RS | 5090 Reserve projects | 3,000.00 | |
| RS | 2000 Accounts payable | | 3,000.00 |

Check: OP 800 − 800 = 0; RS 3,000 − 3,000 = 0.

January 1, the reversal:

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 2000 Accounts payable | 800.00 | |
| OP | 5010 Landscaping and grounds | | 800.00 |
| RS | 2000 Accounts payable | 3,000.00 | |
| RS | 5090 Reserve projects | | 3,000.00 |

Check: OP 0; RS 0. January 12, the roofer is paid from RSB (L18):

| Fund | Account | Dr | Cr |
|---|---|---|---|
| RS | 5090 Reserve projects | 3,000.00 | |
| RS | 1000 Cash — RSB | | 3,000.00 |

Check: RS 0. In the new year, 5090 nets to 0 for this bill (Cr 3,000 reversal, Dr 3,000 payment); the old year
carries the $3,000.

### L38 — A bank loan is drawn

Source: a `hoa_loan_entries` row of kind `draw`, dated from the books start. Dated: its day. Lines, in the loan's fund: Dr
`1000` the account it reached (the entry's, else its bank row's), Cr `2300`; G3 when that account is another fund's. Paid
straight to a contractor (`direct_expense`): Dr that expense's account, Cr `2300`, in place of the expense's L18. An entry
with no account, or whose expense differs in fund or amount, is a gap.

Example: SA draws $400,000 into OPB; the lender then pays a roofer $150,000.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| OP | 1000 Cash — OPB | 400,000.00 | |
| OP | 2200 Due to SA | | 400,000.00 |
| SA | 1200 Due from OP | 400,000.00 | |
| SA | 2300 Loans payable | | 400,000.00 |

| Fund | Account | Dr | Cr |
|---|---|---|---|
| SA | 5090 Reserve projects | 150,000.00 | |
| SA | 2300 Loans payable | | 150,000.00 |

Check: each fund 0 in each entry.

### L39 — Bank loan principal is repaid

Source: a `hoa_loan_entries` row of kind `payment` or `early_paydown` with principal. Lines, in the loan's fund: Dr `2300`,
Cr `1000`; G3 when the account is another fund's. Its interest and any fee are expenses and post by L18.

Example: a $6,245.14 payment from SA's own bank account, $2,979.17 of it interest (that part is L18's).

| Fund | Account | Dr | Cr |
|---|---|---|---|
| SA | 2300 Loans payable | 3,265.97 | |
| SA | 1000 Cash — SAB | | 3,265.97 |

Check: SA 0.

### L40 — The lender adds a fee or interest to what is owed

Source: a `hoa_loan_entries` row of kind `added`. Lines, in the loan's fund: Dr `5080` the fee, Dr `5120` the interest, Cr
`2300`. No cash moves. An expense the entry made posts no L18.

| Fund | Account | Dr | Cr |
|---|---|---|---|
| SA | 5080 Bank and processing fees | 2,500.00 | |
| SA | 2300 Loans payable | | 2,500.00 |

Check: SA 0.

## 5. Events that post nothing, and why

| Event | Why nothing |
|---|---|
| Draft charge; a charge before its due date; a schedule or its next run | Not yet earned (L1 posts on the due day) |
| A charge edited before it falls due | It has not posted |
| Instalment charges falling due (`source = plan`) | Already in the receivable through L27 |
| Opening charges (`source = opening`, `balance_forward`) falling due | Part of the opening entry L28 |
| A member's "I've sent it" notice (`payment_notices`) | Not money; L7 posts when the payment is recorded |
| A pending, processing or failed online payment never settled; a test-mode row in a live community or a live row in a test community | Not counted money (G5) |
| Autopay authorisations, saved payment methods, pay links | No money moves |
| An approval proposed, rejected or waiting (`money_approvals`, `money_approval_decisions`) | Only the applied effect posts (L14–L17, L20–L22, L27, L29) |
| An expense drafted, submitted, approved or rejected | Expenses post when paid (L18) |
| A transfer proposed, approved but not done, rejected | Posts when done (L20–L22) |
| A bank row matched to a deposit, payout, transfer or expense | The matched row posts; the match only links them (used by the month check) |
| A bank row marked ignored | Not the association's money event (e.g. a duplicate); the month check lists it if it changes the bank balance |
| A deposit batch opened or edited while open | Posts when closed (L6) |
| Charges, payments and allocations mirrored from QuickBooks (`origin = quickbooks`), `external_ledger` rows | Setups B, C, D keep no ledger (§1) |
| Any write for a community not on setup A, with `FUND_LEDGER` off, or at the Records level | No ledger kept (§1) |
| Past-years worksheet rows, `month_totals`, uploaded reports (`hoa_financial_reports`) | Outside the books; past years enter only as L29 |
| Budgets and budget lines | Not money; read by statements for the budget column |
| Fund settings (name, target, purpose, owner visibility, routing), bank account settings, pay-to accounts | Not money |
| Statement sends, receipts, reminders, estoppel letters | Not money |
| The platform's own subscription billing (`billing_accounts`) | HOA Connect's money, not the association's |
| A Stripe payout created but not yet paid | Posts when paid (L10) |
| Changing setup (`change-setup.ts`) into setup A | Starts the ledger with an opening entry (L28) on the new setup's start date; moving out of A stops it (no entries after) |

## 6. Cash read from accrual lines

Board screens, the Finances page and the cash report read cash figures from the same lines; nothing is stored
twice.

- **Cash at the bank, per fund:** the sum of `1000` lines, by the line's fund, to the day. Per bank account: by
  `bank_account`. Money on the way (`1050`, `1060`) is shown apart, as today.
- **Money in (cash income) for a period:** the lines of entries L4, L5, L7, L8, L11, L12, L13, L23 (naming),
  L24, L25 and L32 in the period, read as follows:
  - a Cr `1100` line counts as income of its charge's income account (the charge says which: §3 map), in the
    line's fund; a Dr `1100` line in a refund, return or lost dispute counts the same way, negative;
  - a Cr `2100` line (money paid ahead) counts when it arrives: as its charge's income account when it names a
    charge (G9), else as regular assessments; a Dr `2100` in L9 or in G9's due-day line counts nothing (that money
    counted when it arrived); a Dr `2100` in a refund counts negative;
  - `4150`, `4200`, `4300` lines count as themselves;
  - L1–L3, L14–L17 and L27 lines count nothing (accrual only).
  This is the same rule `incomeEntriesFromAllocations` keeps today (credit counts when it arrives, credit applied
  does not), so L.4's rule can prove the Finances "Income" equals it.
- **Money out (cash expenses):** the 5000-series lines in the period (they post when paid), less L19 refunds.
  Processing fees inside L4 and L13 count here as `5080`, as `balances.ts` counts absorbed fees today.
- **Owed (dues owed):** the `1100` balance, by fund, by member, by charge. It must equal `openCharges` gross
  (spec-one-set-of-books, decision 1); books check rule R-L2.
- **Credit held:** the `2100` lines with no charge, by member; equals `unappliedCredit`. The `2100` lines that
  name a charge are payments on charges not yet due (G9).

## 7. Rules versions

- The posting table is code (`core/shared/ledger/rules.ts`) with `RULES_VERSION = 2`. Every entry stores the
  version that wrote it.
- A change to any rule's lines raises the version and needs a line in this spec's §13 change log, and a test per
  changed row.
- While no community has signed off a month (true today: plan §2), a new version is applied by rebuilding every
  ledger (§8).
- After that, a new version applies to entries written from then on. The rebuild compares the open months only;
  for signed-off months, `pnpm ledger:rebuild --org <slug> --catch-up` posts, in the earliest open month, one
  entry per changed source with the difference (`corrects_period` set), and lists them for the accountant.

## 8. Rebuild

`pnpm ledger:rebuild --org <slug> [--dry-run] [--from YYYY-MM] [--catch-up]` (script, `scripts/ledger-rebuild.ts`,
package L.2).

1. Reads every source row of the community (§11) and derives every entry with the current rules, from the books
   start date.
2. Refuses (and changes nothing) when a derived entry differs from a stored one in a signed-off month, unless
   `--catch-up` (§7). The refusal lists the months and sources.
3. Otherwise, source by source: where what stands already equals the derived entry, keeps it with its corrections (a
   correction stays on its edit day, L17, L19, L36; the money rows do not say that day, so it cannot be derived
   again). Where it differs, or a reversal is dated after the entry that replaced it, deletes the source's stored
   `event`, `reversal` and `opening` entries in open months (never `adjusting` or `closing`) and writes the derived
   one on its own date. The opening entry's corrections always fold into one entry on the books start date (L28).
   Logs the run in `ledger_rebuilds`.
4. Running it twice gives the same ledger (same `source_key`s, same lines, same order).
5. Refuses communities not in scope (§1) and 605 Lincoln by name.
6. `--dry-run` writes nothing and prints the differences and the run row it would write.

## 9. Permissions

- `ledger_entries`, `ledger_lines`, `ledger_rebuilds`: no Directus role has create, update or delete. Only the
  app's server token writes them, through `core/server/utils/ledger-writer.ts` and the rebuild script. This
  narrows the 2026-12-15 decision that direct Directus writes stay open, for these collections alone (plan §7
  call 6).
- Reading goes through app routes only, which check the caller: admins, and anyone holding an oversight grant
  (`books_view` or any grant that includes it: `month_check`, `month_signoff`, `adjust_approve`,
  `transfer_approve`), held in person or through a committee (spec-month-close §7). Anyone whose grants are only
  `books_view`, and anyone holding the accountant set, sees owners by name, unit and balance only. Owners without a
  grant never see ledger lines; their statement stays as it is.
- `ledger_account_labels`: written through an app route by a holder of `adjust_approve` or an admin.
- Adjusting entries (L33, L37) are written by the app after a second person's approval, never by the person who
  entered them (spec-month-close §5, §5.1); no grant holder writes ledger rows directly.

## 10. Books-check rules added (package L.3)

| Rule | Checks |
|---|---|
| R-L1 | Every entry sums to zero in each fund; due to / due from and loans are reciprocal (§2 invariants) |
| R-L2 | `1100` by member and by charge equals the open charges (`openCharges`, `owedCents`, gross) |
| R-L3 | `2100` lines with no charge, by member, equal `unappliedCredit`; `2100` lines naming a charge equal what was paid on charges not yet due |
| R-L4 | Stored equals derived: re-deriving every source row gives the stored entries (by `source_key` and lines) |
| R-L5 | `1000` by fund equals `fundBalances` (`core/shared/funds/balances.ts`) for that fund's own bank money, and `1200` less `2200` equals `dueToFunds` |
| R-L6 | A payment allocation's fund equals its charge's fund, or the line pair through due to / due from is present |
| R-L7 | Each fund's `opening_balance` equals its cash in the opening entry |
| R-L8 | No `1060` balance older than 10 days without a payout; no `1050` balance older than 10 days without a deposit |
| R-L9 | Trial balance by fund sums to zero, and all funds together sum to zero |
| R-L10 | Every number in spec-one-set-of-books equals its ledger figure |
| R-L11 | `2300` by loan equals what the loan's own record says is owed (`docs/plan-loan-tracking.md` §5.1). Adjusting entries that name no loan are listed apart. A month cannot be marked checked while it fails |

## 11. Every write site in the survey, and its rule

The survey (`docs/notes/fund-ledger-survey.md`, package 0.1) lists every place a money row is written, by row
number. Each row maps to a rule or to a reason it posts nothing. A write site found later that is not here is a gap
and stops L.2 until this table has a row for it. "Nothing" rows cite §5 or say why.

| Survey rows | Write | Posts |
|---|---|---|
| 1 | Billing run makes a dues charge | L1 on its due day (instalments, `source = plan`: nothing, §5) |
| 2, 3, 20, 21, 218 | Late fee, interest, returned-payment fee, fine charges | L3 |
| 4, 48, 47 | Held credit put on charges (charge updates and `credit_applied` rows) | L9; the charge update itself posts nothing |
| 5, 6, 7, 8, 9, 11, 12, 17, 211 | Overdue mark, notice and reminder stamps, plan-pass bookkeeping on plans and approvals | Nothing: status and metadata, no money |
| 10, 18, U2 | Charges patched by the plan pass, the reminders button, an AI action (due date) | Nothing before the charge posts; after it posts, a change to amount, fund, member, type or due date is L17 |
| 13 | Charge edited on screen | As 10 |
| 14 | Charge withdrawn (canceled) | L16 |
| 15, 25 | Charge linked to a waiver; waiver amount set on the approval | Nothing until settled |
| 16 | Charge made by a setup change | L28 when the change brings the community into setup A (its opening); otherwise no ledger (§1) |
| 19 | Pay-ahead charge made early | L1 on its due day, with G9 for what was paid before it |
| 22, 23, 220 | Plan settled: old charges cut or moved, instalment charges made | L27 |
| 24 | Waiver settled (charge lowered or canceled by the waiver) | L15 |
| 26 | Move settled (member, unit changed) | L17 |
| 27 | Move's fee charge canceled | L16 |
| 28, 62, 63, 173, 174, 191 | Opening adjustment posted (charges, credit transaction and allocation, fund opening balance) | Before the books start: part of L28. After: L29 |
| 29, 64, 65, 193 | Paid-ahead opening batch (charges, transactions, allocations) | Part of L28 (Cr 2100 per owner); G9 when those charges fall due |
| 30–35 | Payment plan rows asked, withdrawn, rescheduled, autopay | Nothing: the plan record; its money effect is L27 |
| 36–39, 57–61, 105, 195–205, 213 | QuickBooks mirror and push | Nothing: setups B and C keep no ledger (§1, §5) |
| 40, 41, 42, 43–46, U9 | Stripe payment succeeded; its allocations and charge updates | L4 (with L8 for any credit), once per transaction when allocation completes |
| 221 | Offline payment recorded, with its allocations | L5 (check, cash, money order) or L7 (Zelle, ACH, wire, other), L8 for credit, G9 for charges not yet due |
| 49, 50 | Credit to a household executed on approval | L14 |
| 51, 52, 154 | Unidentified money named as a payment | L23 (naming) |
| 222 | Unidentified money recorded from a bank row | L23 |
| 53 | Payment edited | L36 |
| 54, 55, 56 | Payment processing, or failed before settling | Nothing (G5) |
| 66, 68–74, 90, 115, 116, 120, 121, 125, 130, 169–172, 175, 176, 178 | Approvals opened, amended, superseded, decided, withdrawn; opening asks; refund asked; expense submitted, approved or rejected; transfer approval linked | Nothing: only the applied effect posts (§5) |
| 67 | Payment reversed by hand | L36 |
| 75, 89 | Interest taken back as credit | L35 |
| 88 | Interest taken back, undone | Reversal of L35 (G7) |
| 76, 77 | Payment returned (ACH return, failed charge after settling) | L12 |
| 78–82 | Dispute opened, won, lost; amount taken back | L13 |
| 83–86 | Refund booked (Stripe or in-app) | L11 |
| 87 | Refund failed | Reversal of that L11 (G7) |
| 91, 92, 93, 96, 97, 209 | Stripe payout booked or changed; routed payout stored | L10 when paid; L31 when failed or canceled after it posted; nothing while pending |
| 94, 95, U8 | Payout items linked | Nothing: links only; L10 reads its fund shares from them |
| 98, 103, 104, 207 | Stripe fee recorded or restated on a transaction | G10 |
| 99–102 | Payout matched to or unmatched from a bank row | Nothing: links only (L10 is dated by Stripe's arrival date) |
| 106, 107 | Expense made from a bank row (paid) | L18 (L26) |
| 108, 118, 162 | Bank row linked to or released from an expense | Nothing: links only |
| 109 | Expense drafted | Nothing (§5) |
| 110 | Expense edited | L19 (reversal and new L18) when paid and a money fact changes; else nothing |
| 111 | Expense deleted | Reversal of L18 if it was paid; else nothing |
| 112, 117 | Expense voided | L19 |
| 113 | Expense paid | L18 |
| 114, 119, U5 | Receipt attached; vendor reference tidied | Nothing |
| 122, 124, 129, 131 | Transfer voided | Reversal of its L20/L21/L22 if it was done; else nothing |
| 123, 128, 133 | Transfer done (by hand, by bank match, by approval) | L20, L21 (`bank_move`) or L22 (`is_loan`, `repays`) |
| 126, 127, 132, 134 | Bank rows paired or unpaired as a transfer | Nothing: links only |
| 135–137, 139–142, 208 | Fund rows made, edited, deleted; payout and pay-to settings | Nothing: fund settings (§5) |
| 138 | Fund closed out | L30 |
| 143, 224, 225, 226 | Transfer proposed (also loans and repayments) | Nothing until done |
| 144–150, 161, 167, 168, 212, 147 | Bank feed rows stored, edited, party set, learned rules | Nothing: a bank row posts only through the row it is recorded as (L7, L18, L23, L24, L25) |
| 151, 152, 153 | Payment recorded from a bank row; its deposit closed and matched | L7 for the payment if it landed directly; L5 and L6 when it went through a deposit |
| 155, 156 | Bank row matched to a deposit; deposit's bank account set | L6 when that closes the deposit; if a posted deposit's bank account changes, reversal and a new L6 |
| 157, 158 | Deposit unmatched; its bank account cleared | Reversal of its L6 if posted; posts again when matched |
| 159 | Deposit voided | L31 (reversal of L6), and the payments in it go back to 1050 |
| 160, 223 | Deposit opened or edited while open | Nothing until it closes (§5) |
| 163–166, 181–190, 194 | Past-books imports, accounts, years, rates, lines, seeds | Nothing: outside the books (§5); results enter only as L29 |
| 177 | Opening funds opened | L28 |
| 179, 180 | `external_ledger` imported | Nothing: setup D (§5) |
| 192 | Opening screen write (PUT, not traced) | L.2 traces it; any money row it writes posts by that row's rule (L28 or L29) |
| 206 | Billing worker, all writes | As rows 1–12, 48 |
| 210 | Daily approvals re-settle | The settled effect's rule: L14, L15, L16, L17, L20–L22, L27, L29 |
| 214 | Platform billing reband | Nothing: HOA Connect's own billing (§5) |
| 215 | Demo seed money rows | Seeds write source rows; the ledger comes from the rebuild (§8) |
| 216, 217 | Charges made by hand or in bulk | L1, L2 or L3 by `request_type` |
| 219 | Special assessment charges from the wizard | L2 |
| U1, U3, U4, U6 | Generic item writer, AI undo, file writer, batch helper | U4: nothing (files). U1 and U3: L.2 makes them refuse the ledger collections, and a money row they change posts through the writer like any other site; R-L4 catches any that slips past. U6: as its callers |
| U7 | Routes that only call helpers | Covered by the helper's rows |
| U10 | Stripe Connect account events | Nothing: not money |
| (new, C.3) | The board's unpaid-bills step at year end (spec-month-close §5.1), not yet built | L37 |
| (new, C.3) | Adjusting entries entered and approved (spec-month-close §5) | L33 |

## 12. Rules marked "CPA to confirm"

| # | Rule | Where |
|---|---|---|
| C1 | An assessment is earned (posted to receivable and income) on its due date | L1–L3 |
| C2 | Owner-paid processing fees are income (4150), with the processor's fees as an expense (5080), not netted | L4, L11 |
| C3 | Waivers, credits and write-offs are contra-income (4900), not bad-debt expense | L14, L15 |
| C4 | Transfers between funds go through fund balance (3100, changes in fund balances), not income or expense | L20 |
| C5 | Loans between funds are kept in their own accounts (1210 / 2210), apart from due to / due from | L22 |
| C6 | Expenses post when paid; the accountant accrues unpaid bills and prepaid items with adjusting entries | L18, L33 |
| C7 | Reserve assessments are reserve-fund revenue in the books; the ASC 606 contract-liability presentation is the accountant's adjusting entry (2400) | L1, §3 |
| C8 | An opening balance found wrong later is a prior-period adjustment to fund balance (3000) | L29 |
| C9 | A special assessment's surplus returned or credited to owners is a fund-balance distribution (3200) | L30 |
| C10 | A disputed payment is an asset (1150) until the dispute is decided | L13 |
| C11 | Moving charges into a payment plan restructures the receivable with no income effect | L27 |
| C12 | One reserve fund equals one reserve account for the Rule 61B-22.006 schedule | §3 |
| C20 | A board without an accountant may accrue its unpaid year-end bills (Dr expense, Cr 2000, reversed the next year's first day); listed with the month-close rules | L37 |

## 13. Change log

- Version 1 (2026-12-22): this draft.
- Version 1, revised (2026-12-22): L37 added (board's unpaid bills at year end); L33 and §9 follow the oversight
  grants (spec-month-close §7). No existing rule's lines changed, so the version number stays 1 (nothing is built).
- Version 2 (2026-12-31): bank loans. L38, L39 and L40 added; L28 carries what each loan owed at the start, and L29 a
  loan recorded later; `2300` is posted by the app; `5120` Loan interest added; R-L11 added. Run `pnpm ledger:rebuild`
  for every community that keeps a ledger; one with no loan keeps the same lines.
