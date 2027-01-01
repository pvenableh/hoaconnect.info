# Plan — Loan tracking

Written 2026-12-31. A plan only: nothing is built and no schema has changed. Builds on
`spec-past-books.md` (§4 lines, §7.4 fund figures, §14.4 questions), `spec-fund-ledger.md` (account
`2300`, L18, L28) and `spec-finance-dashboard.md`. It replaces "a loan payment is an expense, category
Other" (`spec-bank-history-import.md` F18). Every name and figure here is made up.

**Run by a Sonnet conductor that hands each package to a nested session** (§12). Never Fable. Start with the
first sentence in [prompts/loan-tracking-conductor.md](prompts/loan-tracking-conductor.md).

**Status:** run 1 done and gate A passed on 2026-12-31. The schema is applied. Run 2
done on local `main` the same day, not pushed or deployed (§13).

**Aim:** a board records a bank loan once, says which bank rows belong to it, and can always see what
is owed, what it costs and when it ends. Principal is never counted as spending. Interest and fees are.

---

## 1. Open design calls (Peter)

**Answered by Peter on 2026-12-31: every recommendation is taken (D1 to D11), and the mockup is
approved.** The schema apply is a separate yes, given in S2's session (§12.2).

| # | Question | Recommendation |
|---|---|---|
| **D1** | **Schema:** add four collections (`hoa_loans`, `hoa_loan_terms`, `hoa_loan_entries`, `hoa_loan_files`), two fields and some new choices (§3)? | Yes. Nothing that exists can hold a rate that changes, a draw or a lender's balance |
| **D2** | **New spending category "Loan interest"?** It becomes the 13th category, with its own ledger account | Yes. In "Other" the cost of borrowing is hidden, and it can be a large cost. Loan fees stay in "Bank and processing fees" |
| **D3** | What does "It's a loan" do with a payment whose interest is not known yet? | Leave it "Not yet labelled" and list it on the loan until someone gives the interest. Guessing would put wrong spending in front of owners |
| **D4** | What do owners see? | The card: what it paid for, owed, rate, next payment, paid off by, interest this year. Not the promises, warnings, documents, limit or bank account |
| **D5** | Is the card shown to owners from the start? | No. A **Show This to Owners** switch on each loan, off until the board turns it on. It also needs Finances to be shown to owners and the loan's fund to be visible to them |
| **D6** | Do owners see the lender's name? | Only where the community shows vendors to owners, the rule Finances already has |
| **D7** | Who may add or change a loan? | Admins and the Treasurer. Labelling bank rows stays with whoever labels today |
| **D8** | Do warnings also send notices? | Not at first. They show on the loan and as one line on Finances. A bell notice can follow |
| **D9** | How does a budget show principal? It is not spending, but dues or an assessment must still cover it | First version: the budget page says "Loan principal of $40,380 this year is not in this budget", with no new budget line. Decide on a real line after the CPA answers F6 |
| **D10** | Owners paying their share over time with interest: build it now? | No. It needs its own plan and a lawyer's answers first (§9) |
| **D11** | May the Assistant read a lender's statement or schedule PDF? | Later. Start with typing and a CSV. PDF reading spends the community's AI credits |

---

## 2. What a loan is here

- One loan is one debt to one lender, for one fund. A line of credit that becomes a term loan is **one
  loan with two stages**, not two loans.
- The lender's own deposit accounts are ordinary bank accounts in the app. Nothing new is needed.
- A loan **between funds** is a different thing and stays on the Transfers screen. The new page is
  called **Bank Loans** so the two are not confused.
- The app never moves money, never pays the lender and gives no advice on whether to borrow.
- The lender's figure is the true one. Anything the app works out says "worked out by HOA Connect".

**The example used below.** Palm Court borrows up to $600,000 for a roof.

| Date | What happens | Owed after |
|---|---|---|
| Mar 3, 2026 | Draws $400,000, at 7.00%, interest only | $400,000.00 |
| Jun 10, 2026 | Draws $150,000 | $550,000.00 |
| Each month to Dec 31, 2026 | Pays interest only (about $3,208.33 on $550,000) | $550,000.00 |
| Jan 1, 2027 | Rate becomes 6.50%. 120 equal payments of $6,245.14 from Feb 1 | $550,000.00 |
| Feb 1, 2027 | First payment: $2,979.17 interest, $3,265.97 principal | $546,734.03 |
| Jul 1, 2027 | Sixth payment | $530,136.89 |
| Jul 15, 2027 | Pays $100,000 early. The payment is reset to $5,067.12 over the 114 left | $430,136.89 |

These use a twelfth of the yearly rate each month, and leave out the interest for Jul 1 to 15. A lender
may count days instead (§5.3).

---

## 3. The loan record, and the schema it needs

Yes or no is needed on this section (D1). All four collections are read and written only by the
server, with no permission rows, like `past_questions`. All go in the full export only. Money is
`decimal(12,2)` and rates are `decimal(7,4)`. Each collection also has `id`, `organization` (required)
and the usual author and date fields.

### 3.1 `hoa_loans` (new): what does not change

| Field | Type | Holds |
|---|---|---|
| `title` | string, required | "Roof loan" |
| `purpose` | text | What it paid for, one or two plain sentences. Owners read this |
| `lender` | M2O `hoa_vendors`, SET NULL | The lender. A vendor, so its interest and fees total on its page |
| `loan_mask` | string(4) | Last four of the loan number. Never the whole number |
| `fund` | M2O `finance_funds`, SET NULL | Whose loan it is. Empty reads as Operating |
| `credit_limit` | decimal | The most that can be drawn |
| `draw_until` | date | Last day to draw |
| `start_date` | date, required | Day of closing |
| `opening_owed`, `opening_owed_on` | decimal, date | For a loan whose start is older than the community's records: what the lender said was owed, and on what day. Both empty when every draw is recorded |
| `pay_from` | M2O `bank_accounts`, SET NULL | The account payments leave from |
| `autopay_required` | boolean, default false | A promise |
| `deposit_required` | decimal | A promise: the least to keep at the lender |
| `deposit_accounts` | json | Ids of the accounts that count toward it |
| `deposit_note` | string(500) | How the lender measures it ("average for the month") |
| `rate_if_broken` | string(500) | What happens when a promise is broken, in the lender's words |
| `early_note` | text | The rules on paying early: until when, and from which money there is no penalty |
| `assessments_pledged` | boolean, default false | Assessments are promised to the bank |
| `owner_visible` | boolean, default false | D5 |
| `status` | string: `active` · `paid_off` · `removed`, default `active` | Never deleted once it has entries |
| `client_key` | string, unique | A double press makes one loan |

### 3.2 `hoa_loan_terms` (new): what changes, one row per change

| Field | Type | Holds |
|---|---|---|
| `loan` | M2O `hoa_loans`, CASCADE, required | |
| `from_date` | date, required | The day these terms begin |
| `rate` | decimal(7,4), required | Yearly percent |
| `pays` | string: `interest_only` · `equal` · `none`, required | `none` when nothing is due yet |
| `payment` | decimal | The equal payment, as the lender set it |
| `first_due` | date | First payment under these terms. Its day of the month repeats |
| `last_due` | date | Last payment under these terms |
| `final_payment` | decimal | A large last payment, when there is one |
| `day_count` | string: `month` · `actual_360` · `actual_365`, default `month` | How the lender works out interest |
| `schedule` | json | The lender's own list: `[{ due, interest, principal }]` in cents |
| `reason` | string: `start` · `rate_change` · `new_stage` · `early_paydown` · `other` | Why there is a new row |

One row covers a rate change, the end of the interest-only stage and a payment reset. Old rows stay, so
the page can show how the terms changed.

### 3.3 `hoa_loan_entries` (new): what happened, when no past bank row says it

| Field | Type | Holds |
|---|---|---|
| `loan` | M2O `hoa_loans`, CASCADE, required | |
| `date` | date, required | |
| `kind` | string: `draw` · `payment` · `early_paydown` · `added` · `statement` | `added`: a fee or interest the lender adds to what is owed. `statement`: what the lender says is owed that day. It checks and changes nothing |
| `principal`, `interest`, `fee` | decimal | The parts. All positive |
| `lender_owed` | decimal | `statement` only |
| `lender_interest_ytd` | decimal | `statement` only: interest paid this year, when printed |
| `bank_row` | M2O `bank_transactions`, SET NULL, unique | The feed row it is, after the books start |
| `bank_account` | M2O `bank_accounts`, SET NULL | Where the money moved |
| `interest_expense`, `fee_expense`, `direct_expense` | M2O `payment_expenses`, SET NULL | The spending this entry made. `direct_expense`: a bill the lender paid straight to a contractor |
| `note` | string(500) | |
| `voided_at`, `voided_by`, `void_reason` | timestamp, M2O `directus_users`, string | Undone, never deleted |
| `client_key` | string, unique | |

### 3.4 `hoa_loan_files` (new): the documents

| Field | Type | Holds |
|---|---|---|
| `loan` | M2O `hoa_loans`, CASCADE, required | |
| `entry` | M2O `hoa_loan_entries`, SET NULL | The lender statement an entry came from |
| `file` | M2O `directus_files`, required, RESTRICT | Kept private under a new `record-loan` file mark |
| `kind` | string: `agreement` · `change` · `statement` · `schedule` · `board_vote` · `other` | |
| `title`, `dated` | string, date | |

`hoa_documents` cannot be used: every member sees what is published there. `hoa_financial_reports` can
be board-only, but its files can also be read by the assistant's document search, which loan papers
should not reach.

### 3.5 Changes to what exists

| Where | Change |
|---|---|
| `bank_row_lines.kind` | New choices `loan_draw`, `loan_principal` |
| `bank_row_lines.loan` | **New field**, M2O `hoa_loans`, SET NULL. Which loan a line belongs to: draw, principal, interest or fee |
| `bank_transactions.match_kind` | New choice `loan` |
| `ledger_lines.loan` | **New field**, M2O `hoa_loans`, SET NULL. Which loan a `2300` line is for |
| `bank_row_lines.category`, `payment_expenses.category`, `hoa_vendors.default_category` | New choice `loan_interest` (D2). `budget_lines.category` lists no choices, so it needs none |

No row that exists is changed by the script. It is a dry run unless told to apply, runs safely twice, and
stops before writing if a field exists as another type. After Peter's apply: `pnpm snapshot:layout`,
then `pnpm generate:types`.

---

## 4. Labelling bank rows

### 4.1 What each thing becomes

| What happened | Line or lines | Counts as |
|---|---|---|
| Loan money arrives | **Loan money received** (`loan_draw`) | Not income. More is owed |
| Interest-only payment | Expense, Loan interest | Spending |
| Equal payment | Expense, Loan interest **+ Loan principal** (`loan_principal`) | Interest is spending. Principal is not; less is owed |
| Fee paid from the bank (closing, a rate change) | Expense, Bank and processing fees, with the loan named | Spending |
| Early paydown | Loan principal. Add an interest or fee line if the lender took some | Principal is not spending |
| Penalty for paying early | Expense, Bank and processing fees, with the loan named | Spending |

Rules for the two new kinds, in `row-lines.ts`:

- `loan_draw` is money in and `loan_principal` is money out. A line of the wrong sign is refused.
- Both need a loan ("Choose the loan."). Neither has a category, home or vendor.
- Their fund is **the loan's fund**, not the account's. When a roof fund's loan is paid from the
  Operating account, Operating has paid on the roof fund's behalf. The fund figures must say so, as
  they do for an expense.
- An expense line may name a loan only when its category is Loan interest or Bank and processing fees.
- They are not offered to past books helpers, who cannot see loans.

### 4.2 Cases that would go wrong without a rule

- **A fee held back from a draw.** The lender lends $400,000, keeps $2,500 and sends $397,500. The row
  is a $397,500 draw. The $2,500 is an `added` entry of kind fee, so $400,000 is owed. A row's lines
  must all have the row's sign, so the fee cannot be a line on the deposit. The loan page says: "The
  $2,500 fee was never in your bank account, so it is not in the spending from your statements."
- **A draw the lender pays straight to a contractor.** No bank row exists. The person records a draw
  marked **Paid Straight to a Contractor**, with who, how much and the category. After the books start
  it also makes the expense. Before the books start it appears on the loan only, with the same sentence
  as above, because Past Years counts only what the statements show.
- **A returned loan payment.** Its label is cleared, and the returned row is labelled the same way as
  other returned payments. A `loan_principal` line on money in is refused, so nothing is netted silently.
- **Moving to a new lender.** The old loan gets a last payment and the new loan its first draw, both
  marked as not passing through the bank when that is so. The old loan becomes Paid Off.
- **One bank payment for two loans.** Add Line already splits it: each line names its own loan.

### 4.3 "It's a loan": yes, split one payment into two

Today the answer makes the whole payment spending and leaves principal hidden. New behaviour:

1. **Which loan?** With none recorded, the answer opens a short form: name, lender, and what is known.
   With one, it is chosen already.
2. **Money in** becomes a `loan_draw`.
3. **Money out** is split. The interest comes from the first of these that has an answer:
   1. the lender's own schedule, where a line has the same due month and total;
   2. what the app works out from the rate, the stage and what was owed that day;
   3. nothing. The row is left alone and listed on the loan as "Needs its interest amount" (D3).
4. **The preview shows every row's two parts** and where they came from: "$2,979.17 interest, $3,265.97
   principal. Worked out at 6.50%." The person can change the interest; principal is always the rest.
5. An amount that is not the expected payment is never split by guess. It is offered as "An early
   paydown?" or left. Confirm All never takes a loan row.

Rows are worked out **oldest first**, because each split needs what was owed the day before. If an
earlier payment is unlabelled, the later ones say "Label Mar 1 first" instead of showing a wrong split.
Correcting one split does not rewrite later rows a person confirmed. The loan's check (§5.2) shows any
difference.

### 4.4 Payments labelled the old way

Rows already labelled "Expense, Other, Loan payment" and "Transfer, Loan" stay as they are until a
person acts. On the loan: **"14 payments are labelled as other spending. Split Them"**, with the same
preview. They are found by the lender as vendor or by those exact notes. Never changed silently:

- a closed year must be reopened first;
- a month shared with owners is protected (`spec-finance-year-parts.md` §4.2). The board shortens the
  sharing, relabels, then shares again. The page says so and names the months.

### 4.5 After the books start

Lines belong to Past Years, and a feed row after the start takes none. Today the feed can record an
owner payment, unidentified money or an expense, so a draw has nowhere to go. New: **Record for a
Loan** on a feed row, for money in or out.

It writes one `hoa_loan_entries` row, makes a paid expense for the interest and one for any fee (so
spending, vendor totals and budgets work with no change), and marks the row `match_kind: loan`. Undo voids
all of it together. A second press makes nothing new. A community without a bank feed adds the same entry
from the loan's page, where a bank account is chosen by hand.

---

## 5. What is owed

### 5.1 One sum

```
opening_owed (when typed)
+ draws         past loan_draw lines, and draw entries
+ added         fees or interest the lender added
− principal     past loan_principal lines, and payment and early_paydown entries
= owed
```

- Only confirmed lines and entries not voided count.
- Lines cover days **before** the books start and entries with a bank row cover days **from** the
  start, so a payment is in one place only. An entry with no bank row may have any date. If a bank row
  of the same amount is within 5 days, the form asks "Is it this one?" first.
- With `opening_owed_on` set, nothing dated on or before that day is added.
- "Still to draw" is the limit less all draws. Paying principal down does not make room to draw again
  unless the board says the line works that way; the first version assumes it does not.
- More drawn than the limit, or more repaid than owed, is shown as a problem and never hidden.

### 5.2 Checked against the lender

A lender statement is typed as a `statement` entry: the day and what is owed, with the paper attached.
The app compares it with its own sum for that day.

- Equal: **"Matches the lender on Jul 31, 2027."**
- Not equal: **"On Jul 31 the lender says $430,136.89. Your records say $433,402.86. $3,265.97 apart."** Then the
  likely reasons it can see, in order: a payment to this lender not labelled; a payment needing its
  interest amount; a payment within 5 days of the statement; a difference equal to one payment's
  principal; splits that were worked out rather than taken from the lender.
- There is **no button that forces them to agree**. The usual cause is a cent or two between interest
  and principal, so the answer is to correct a payment's split.
- When the statement prints interest paid this year, that is compared too.

### 5.3 What the app works out

`core/shared/loans/` (pure, whole cents): the interest due for a period by `day_count`, the split of a
payment, the next payment, the last payment date and the interest left to pay. Rounding is to the cent
each period, and the last payment takes what is left. The payment is always **the lender's figure as
typed**. If it differs from the worked-out one by more than a dollar, the form says so and accepts it.

"Paid off by" is the last date in the current terms. If payments at the current rate would not clear the
loan by then, it reads "Jan 1, 2037, with a last payment of about $X". Without enough facts it is left
out, not guessed.

### 5.4 In Past Years, before the books start

- `past-year-figures.ts` leaves both kinds out of money in and money out. This includes the figures
  dated by bank day, the year summary's totals, the CSV and the money totals owners see in earlier
  history. The year summary lists them on their own lines, "Loan money received" and "Loan principal
  repaid", as it lists Transfers.
- **Fund figures:** a new figure, "Loan money, less principal repaid", is part of what a fund should
  hold. Without it a fund that drew $400,000 looks $400,000 over.
- Closing a year does not need the loan to match the lender. The page says when it does not.

### 5.5 In the fund ledger, after the books start

Account `2300` stops being "adjusting only" and may carry a loan. Three posting rules:

| Rule | Event | Lines, all in the loan's fund (G3 when the bank account is another fund's) |
|---|---|---|
| **L38** | A draw | Dr `1000` the account, Cr `2300`. Paid straight to a contractor: Dr the expense's account, Cr `2300`, in place of that expense's L18 |
| **L39** | Principal repaid | Dr `2300`, Cr `1000`. Interest and bank-paid fees are expenses and post by L18 as today |
| **L40** | A fee or interest added to what is owed | Dr `5080` or `5120`, Cr `2300` |

- New account `5120` **Loan interest** (D2). `chart.ts` pairs categories with codes **by position**, so
  the new category must be paired by name or added last. Inserted in the middle, it would move every
  code after it.
- **The opening entry (L28)** gains Cr `2300` for what is owed at the start, and `3000` takes the rest.
  Cash is unchanged, so rule R-L7 still holds. Example: a roof fund with $40,000 in the bank and
  $550,000 owed opens with a fund balance of −$510,000. That is what the records say when a repair was
  paid for with borrowed money. The statement gets a note explaining it, and it is F5 for the CPA.
- A loan added **after** the books opened corrects the opening entry: Dr `3000`, Cr `2300`, by L29's
  rules for signed-off months.
- **An accountant may already have entered the loan by hand** in `2300`. If that account has a balance
  from an adjusting entry, recording the loan stops and shows it, so the debt is not counted twice.
- **Fund balances** (`funds/balances.ts`) are worked out from payments, expenses and transfers, so a draw
  would be missing. They gain a required `loans` input, as `coveredFees` is required, so no reader can
  forget it. `dueBetweenFunds` gains the same, and must skip an expense the lender paid.
- The balance sheet and the cash flow statement already have a loans line. The **report of cash
  receipts and expenditures does not**: it needs "Loan money received" and "Loan principal repaid", or
  it will not tie to cash.
- New check **R-L11** (`R-L10` was already in use): the `2300` balance of each loan equals §5.1's sum. Adjusting entries that name no
  loan are listed apart.
- The rules version goes up to 2, with a change-log line and a rebuild, as `spec-fund-ledger.md` §7 says.
- Communities whose books are kept in QuickBooks or elsewhere get the loan page and the card. No ledger
  is kept for them, and nothing is sent to QuickBooks.

---

## 6. What people see

### 6.1 The card on Finances

One card, below the totals. One per active loan, and none when there is no loan.

```
Roof loan
Replaced the roof and drains in 2026
$430,136.89 owed
6.50% · Next payment $5,067.12 on Aug 1 · Paid off by Jan 1, 2037
Interest paid this year: $17,607.73           [See the Loan]
Matches the lender on Jul 31
```

- One thin bar: repaid so far, out of everything drawn. No other chart.
- "Interest paid this year" is the Loan interest category for this loan and the year on the page.
- One line under the money in and out figures, only in a period where it applies: "$119,863.11 of
  loan principal repaid is not counted here."

### 6.2 Who sees what

| | Owners (D4 to D6) | Board and bookkeeper | Admin, Treasurer |
|---|---|---|---|
| Purpose, owed, rate, next payment, paid off by, interest this year | Yes, once shown | Yes | Yes |
| Lender's name | Only where vendors are shown | Yes | Yes |
| Not counted line | Yes, the totals only | Yes | Yes |
| Draws, payments, how terms changed, lender check | No | Yes | Yes |
| Promises, warnings, paid-from account, limit | No | Yes | Yes |
| Documents | No | Yes | Yes |
| Add, change, record, void | No | Label rows only | Yes |

- The server leaves out what a person may not see. The owner answer has no ids of loans, accounts,
  vendors or files.
- **What owners see must not run ahead of what is shared.** Owners see Past Years only for shared
  months. If the loan has lines in a month that is not shared, the owner card shows what is owed now but
  shows interest for shared months only, and says which.
- Owners have rights to see records on request (F4). A hidden document is a choice about this page, not
  an answer to a records request, and the page tells the board so.

### 6.3 The loan's page (Finances › Bank Loans)

In order: the card; warnings; "What happened", newest first, each opening its bank row; "How the terms
changed"; "Promises to the bank"; Documents. Actions: **Record a Payment**, **Record a Draw**, **Add a
Lender Statement**, **Change the Terms**.

**Adding a loan is four short steps**, and only the first is required, so nobody has to find the papers first:

1. What is it for, and who lent it?
2. How much was borrowed? (a limit and draws, or one amount, or "we don't know the start: this is what
   we owed on this day")
3. The rate and payments now.
4. Promises and documents.

Words on screen: "owed", "loan money received", "principal (what you borrowed)", "promises to the bank",
"the lender's list of payments". Never: liability, amortization, covenant, compensating balance, accrual.

---

## 7. Warnings worth showing

Shown on the loan's page to the board only. The worst one is also a line on Finances, like the month
check line. Each says what was seen, from what day, and what to do.

| Warning | When | Words |
|---|---|---|
| Deposit too low | The chosen accounts' latest balances add up to less than the promise | "You promised to keep $75,000 at First Harbor Bank. On Jul 14 there was $61,200, $13,800 short. Your rate can go up." |
| Deposit close | Within 10% above the promise | "$2,100 above what you promised to keep." |
| Can't tell | A chosen account has no balance in the last 45 days | "We can't check the deposit: Savings ••4410 was last updated May 31." Never shown as fine |
| Payment not seen | 5 days after a due date, no payment labelled, and the account's rows reach that day | "The Aug 1 payment has not been seen in the bank." |
| Paid another way | Autopay is promised and a payment left a different account | "The Aug 1 payment came from Savings. The bank requires autopay from Checking." |
| Not enough for the next payment | Within 7 days, the pay-from account holds less than the payment | "The payment on Aug 1 is $5,067.12. Checking has $3,900." |
| Something is about to change | 60 days before a rate change, the end of interest only, the last day to draw, or a large last payment | "On Jan 1 the payment goes from about $3,208 to $6,245.14." |
| Does not match the lender | The last lender statement differs | §5.2's sentence |
| Payments need work | Rows to this lender not labelled, or needing interest | "3 payments need their interest amount." |

Two reminders, at the moment they matter:

- **Recording an early paydown** shows the `early_note` first: "Paying early from anything but owners'
  assessments can cost 1% until Jan 1, 2030." The app does not judge which money it was.
- **Starting a special assessment** on a fund whose loan has pledged assessments: "Assessments are
  promised to First Harbor Bank. Check the loan agreement before you change them." It never blocks.

The deposit check is only as good as the balance on that day. When `deposit_note` says the bank uses a
monthly average, the warning says so and does not claim a promise was broken.

---

## 8. What stays out

Loan offers or comparisons, paying the lender, scenarios ("what if we pay $50,000 more"), sending loans to
QuickBooks, reading PDFs (D11), a line of credit that refills as it is repaid, variable rates that follow
an index (each change is typed), and splitting the balance sheet into what is due within a year.

---

## 9. Owners paying their share over time

**What exists.** The assessment wizard divides a special assessment into dated installments that add up
to the total exactly, **with no interest**. Payment plans restructure what an owner already owes late,
also with no interest of their own. `add-installment-fields` only bills quarterly or yearly **dues** by the
month; it has nothing to do with loans. The only interest an owner can be charged is late interest.

**In scope now:** nothing new is charged. A board may already bill an assessment in installments to the
loan's fund. The loan's page adds one plain comparison for that fund: "Assessments still to come in:
$212,000. Owed to the bank: $430,136.89."

**Waits for its own plan:**

- a choice per home, pay in full or over time, with a last day to choose;
- interest on the share, its own kind of charge. It must **not** reuse late interest, which starts on
  lateness, follows other rules and has a legal limit in Florida;
- paying the rest early, a home that is sold, a missed payment, and changing every home's payment when
  the association pays the bank early;
- homes that paid in full must not pay the loan's interest through their dues;
- autopay, statements, estoppel letters and the opening balances for all of the above.

**In Past Years,** an owner's payment that included such interest is labelled Assessment for the whole
amount, with a note. The home's owed figure must then include the interest. The guide says this until the
later plan adds a proper kind.

---

## 10. Florida: for a lawyer or a CPA, not decided here

The app states none of these as advice. Statutes read 2026-12-31, 2026 edition, on flsenate.gov. Numbers
marked † were seen in summary only. Counsel should check all of them.

| # | Question | What was read | Who |
|---|---|---|---|
| F1 | Must owners vote before the association borrows? | Depends on the declaration, bylaws and the use. For certain **reserve** items, s. 718.112(2)(f)2.c allows loans and lines of credit with a majority of total voting interests. It also lets some associations secure a loan for milestone or structural-study work, and does not plainly say whether that needs the vote. General power to borrow comes from s. 617.0302 for nonprofit corporations, subject to the articles and bylaws. Whether it covers a given homeowners association was not checked | Lawyer |
| F2 | May assessments be pledged to the bank? | s. 617.0302(6) allows pledging income, subject to the articles and bylaws. Chapters 718 and 720 name pledging only in their emergency powers (s. 718.1265, s. 720.316) | Lawyer |
| F3 | May loan payments come from a fund other than the one the owners were told about? | Special assessment money may be used only for the purpose in its notice (s. 718.116(10)). Reserve money has its own vote rules (s. 718.112(2)(f)3) | Lawyer |
| F4 | Can an owner ask to see the loan agreement? | Contracts of the association are official records (s. 718.111(12)(a)9). A loan agreement is not named | Lawyer |
| F5 | How is borrowed money spent on common property shown, and must a large negative fund balance be explained? | Accounting practice, not settled by the statute | CPA |
| F6 | Is principal in the budget, and in which fund? | Not found in the statute as read | CPA and lawyer |
| F7 | Are closing fees a cost at once, or spread over the loan? | The plan counts them when paid. A CPA may spread them with an adjusting entry | CPA |
| F8 | Is interest counted when paid, or as it builds up? | The plan counts it when paid, as other expenses (ledger C6). Year-end interest owed is an adjusting entry | CPA |
| F9 | What must the yearly financial report say about a loan? | A loan for the structural-study work in F1 must be in the annual financial statement (s. 718.112(2)(f)2.c, pointing to s. 718.111(13)†) and be told to buyers (s. 718.503, not read) | CPA and lawyer |
| F10 | May owners be charged interest to pay their share over time, how much, and does lending law apply? | Late interest is s. 718.116(3); this is a different charge | Lawyer |
| F11 | Is interest received from owners taxable to the association? | Not researched | CPA |
| F12 | Does a loan mean the structural reserve study must be updated? | s. 718.112(2)(g)4.c speaks to a study done before a loan | Lawyer |

F1 to F4 and F9 do not stop the build: the app records what the board did. **F5 to F8 should be answered
before LN.8 is used by a community that signs off its months.** F10 and F11 stop §9's later plan.

---

## 11. Packages

Each package is one commit on local `main`; nothing is pushed. The Id order is not the build order: §12
says which session builds what, and when. "Read" is all of the specs a session needs besides this plan's
named sections. The two big specs are about 40,000 tokens together, so nobody reads them whole.

| Id | Model | What | Read | Tests that prove it | Status |
|---|---|---|---|---|---|
| **LN.0** | Opus | The design at 375 and 1280, on §1's recommendations: the card, the loan's page, the four steps, the split preview. One mockup, `docs/mockup-loan-tracking.html`, and its words | §2, §4.3, §6, §7 | None. Peter approves it at gate A | Done `ceea397d`, `259a2a74`. Approved |
| **LN.1** | Sonnet | The schema script (§3), dry run, export entries, the private file mark. After Peter's apply: the layout snapshot and types | §3; `scripts/lib/past-questions-fields.ts` as the pattern | Against a fake client: a dry run only reads; a second run changes nothing; a field of another type stops it; a policy on a new collection stops it. The export completeness test names all four | Done `729ba388`, `d68c2483`. Applied |
| **LN.2** | Sonnet | `core/shared/loans/` (pure): what is owed, interest by each way of counting, the split, next payment, paid off by, the lender check with its reasons | §2, §5.1 to §5.3 | §2's table to the cent, every row. The parts always add to the payment. The last payment ends at exactly 0. Actual/360 over a leap February. Missing facts give "not known", never 0. An opening balance ignores earlier rows | Done `c55d3543` |
| **LN.3** | Sonnet | The Loan interest category, the two line kinds, and every reader of lines and categories. No screen beyond the line editor | §4.1, §4.2, §5.4; `spec-past-books.md` §4, §7.4, §7.5 | A draw changes neither money in nor money out; a payment adds only its interest. The same in both datings, the year summary, the CSV and owners' totals. Fund figures equal the bank after a draw, also when paid from another fund's account. Wrong sign or no loan is refused. All twelve old categories keep their ledger codes. A year with no loan gives an identical answer | Done `21ca0eba` |
| **LN.4** | Sonnet | Routes and screens for the loan: add, change the terms, entries, lender statements, files. Money entries dated on or after the books start are refused until LN.7 | §3, §5.2, §6.2, §6.3, the mockup | Each role against each action. Another community's loan, account, fund or file is 404. A double press makes one loan. A loan with entries cannot be deleted. The file does not open for an owner | Done `cbc511be`, merged `786f43ca`. Seen in S9 |
| **LN.5** | Sonnet | "It's a loan" in both the card and "say it in a sentence", the split preview, and relabelling old payments | §4.3, §4.4, the mockup; `spec-past-books.md` §14.4; `spec-finance-year-parts.md` §4.2 | Schedule before worked out before nothing. An unlabelled earlier payment stops later splits. An odd amount is not split. Confirm All skips loan rows. Shared months and closed years are untouched and named. The Assistant is sent no loan figures | Done, S5. Seen in S9 |
| **LN.6** | Sonnet | The Finances card and the not-counted line, board and owner | §6, the mockup; `spec-finance-year-parts.md` §2.7 | The owner answer has no promise, warning, file, account or id. Absent when the switch, the fund or Finances is hidden. Interest stops at shared months. No loan: the page is unchanged. The board card reads the same as the loan's page | Done `3eaf7a56`. Seen in S9 |
| **LN.7** | Sonnet | Record for a Loan on feed rows and by hand, with undo. Lifts LN.4's refusal | §4.5 | One entry, its expenses and the match are written together or not at all. A replay makes nothing. Undo leaves no expense. A row before the start is refused. A row already matched is refused | Done `c4178df7`, `dcf27ad2`. Seen in S9 |
| **LN.8** | Opus | Fund balances and the ledger: L38 to L40, `5120`, the opening entry, the cash report, R-L11, rules version 2 | §5.5; `spec-fund-ledger.md` §2, §4.0, L18, L28, L29, §7, §8; `spec-month-close.md` §6.3 | A worked example per rule, zero in every fund. Rebuild twice gives the same ledger. Fund balance equals bank after draw, payment and paydown, also across funds. The cash report ties to cash. A loan already entered by hand stops the save. A community with no loan rebuilds to the same lines | Done `223f92f1`, merged `59fc1f1f` |
| **LN.9** | Sonnet | Warnings and the Finances line | §7 | Each warning just before, on and after its limit. An old balance says "can't check", never fine. Owners get none | Done `6b3e8273`. Seen in S9 |
| **LN.10** | Sonnet | Upload the lender's list of payments as a CSV; the pledged-assessments reminder; the budget page's principal note (D9); the loan page's assessments comparison (§9); the guide and release notes | §4.3, §7, §9 | A list that does not add up is refused with the row. Uploading a new list keeps confirmed splits. No em dash or accounting word from §6.3's list on screen | Done `24c3f0c5`. Its screens not seen (§13) |
| **LN.11** | Opus | Review of the whole for leaks and double counting, the full test suite and typecheck, `check:books`, and a walk as admin, Treasurer, director, bookkeeper, helper and owner through §2's example | §2, §4, §5, §6.2 | Everything passes, the example ends at $430,136.89, and the owner finds nothing they should not | Done `5827f2ac`, `0569998f`, `8fe061b5` |

**Why LN.8 comes before LN.7.** Without LN.8, fund balances would miss loan money recorded after the books
start. Building it first means no button has to be hidden, and LN.4's refusal covers the gap.

**The riskiest piece is LN.3.** Many readers treat a line as income or spending by leaving out named kinds,
so a new kind is counted by default. It starts by listing every reader of `bank_row_lines` (among them
`past-lines`, `past-report`, `vendors`, `month-check`, `earlier-history` and `finances.get`) and adds a
test that fails when a line kind is in no reader's list.

---

## 12. How a conductor runs it

The prompts are in [prompts/loan-tracking-conductor.md](prompts/loan-tracking-conductor.md). A
**Sonnet** conductor starts one fresh nested session per row below. **Fable is used nowhere.**

### 12.1 Sessions

| Session | Model | Packages, in order | Starts when | Where | Cap |
|---|---|---|---|---|---|
| **S1** | Opus | LN.0 | Run 1 | Shared checkout | 100k |
| **S2** | Sonnet | LN.1 (script and dry run), LN.2, then the apply | With S1 | Shared checkout | 150k |
| | | **Gate A: Peter** | S1 and S2 are in | | |
| **S3** | Sonnet | LN.3 | Run 2 | Shared checkout | 200k |
| **S4** | Sonnet | LN.4 | With S3 | Own worktree | 200k |
| **S5** | Sonnet | LN.5 | S3 and S4 merged | Shared checkout | 150k |
| **S6** | Opus | LN.8 | With S5 | Own worktree | 250k |
| **S7** | Sonnet | LN.6, LN.9 | S5 and S6 merged | Shared checkout | 200k |
| **S8** | Sonnet | LN.7, LN.10 | S7 is in | Shared checkout | 200k |
| **S9** | Opus | LN.11 | S8 is in | Shared checkout | 250k |

Nine sessions, three of them on Opus: the design, the ledger and the last review, where a mistake costs the
most to find later. The caps are limits to stop at, not forecasts. Together they allow 1.7M tokens.

Packages share a session only when they work on the same files (LN.6 and LN.9 both build on Finances and
the loan's page). Sessions run side by side only when their files are apart: S3 has the lines and
categories, S4 the new routes and pages; S5 has Past Years questions, S6 the ledger and funds.

### 12.2 Gate A: everything Peter must do, in one place

1. Answer §1. "Take the recommendations" is enough.
2. Approve or change the mockup.
3. Say yes to the schema apply **in S2's own session**. A nested session does not accept a yes passed on
   by the conductor.

After that, run 2 needs nothing from him. The CPA's answers (F5 to F8) do not hold up the build. They are
needed before a community that signs off its months uses it.

### 12.3 Spending few tokens

- **The conductor stays small.** It reads this plan's §1, §11, §12 and §13, reports, `git log --oneline` and
  `git show --stat`. It reads no code, no diffs and no other spec, and writes no code.
- **Fresh sessions, never forks.** A brief names the package, its "Read" column and what done means. It
  repeats nothing the plan already says.
- **Search, then read by range.** `grep -n` for the heading or function, then only those lines.
- **Haiku for sweeps.** LN.3's list of readers and LN.8's list of callers of `fundBalances` and
  `dueBetweenFunds` each go to one read-only Haiku subagent, which returns `file:line` and one phrase each.
  The session checks the list against its own `grep` count. No other subagents.
- **Checks sized to the change.** Per package: its own tests, and eslint on touched files. Typecheck runs in
  S3 (a new line kind can break a file nobody touched), S6 and S9. The full suite runs once, in S9.
- **Browser walks only in S9.** Earlier screens are proved by component tests, plus one look at 375 and
  1280 by the session that built them.
- **Short reports.** Eight lines at most. Anything longer goes in §13.
- **At its cap** a session commits what passes, says what is left, and stops. The conductor starts one fresh
  session for the rest.
- **One retry.** A failed Sonnet package gets one fresh try on Opus. A failed Opus package gets one fix
  message, then is marked failed, and the run goes on with what does not depend on it.

### 12.4 Rules for every session

- Commit to local `main` only, one commit per package. Never push or deploy.
- Other sessions may be editing the shared checkout. Commit only your own files, by name. Never stash, reset
  or switch its branch. Before a worktree branch is merged, check that no uncommitted file there is one the
  merge would touch. If one is, wait and say so.
- Nothing sends email. Real communities' rows are never read or written. Walks use made-up loans in
  `payments-test` only.
- Only LN.1's apply changes the schema. If another field is needed, stop that package and report it.
- A design question that §1, §6 or the mockup does not answer takes the simplest choice that hides nothing,
  written in §13 as "taken by the run". A posting rule is never made up.
- Never edit `app/components/ui`. Never read `node_modules`, `.nuxt`, `.output`, `dist` or lockfiles.

---

## 13. Run log

The conductor writes here: session, commits, checks and results, calls taken by the run, what is left.

| Session | Date | Commits | Result |
|---|---|---|---|
| S1 | 2026-12-31 | `ceea397d`, `259a2a74` | LN.0 done, approved by Peter with its seven small calls. Built on Sonnet (the app would not start it above the conductor), then reviewed and fixed on Opus |
| S2 | 2026-12-31 | `729ba388`, `c55d3543`, `d68c2483` | LN.1 and LN.2 done. **The schema is applied** after Peter's yes: 115 changes, a second dry run finds 0, all 28 new links have their foreign keys. The first apply stopped partway on a 503 and a second run finished it. Loan, schema-script and export tests and eslint pass. Typecheck not run (S3 runs it). Loan documents are left out of the shareable export |

**Taken by the run (S2):** with monthly counting, interest is worked out on what was owed the day before
the due date. New terms apply only from their first payment date. An interest-only stage with no later
terms and no final payment shows no "paid off by" date.

**For run 2:** a conductor on Sonnet could not start a session on Opus. S6 and S9 need their model set to
Opus before their first turn does any work, or the conductor itself needs to run on Opus.

**Run 2, 2026-12-31:** not started. The app refused both starts (S3 and S4): the conductor's turn came
from another session's task, and it starts sessions only on Peter's own words in the conductor's session.
Peter then said start, on Opus, and both were refused again: over Remote Control, a conductor that another
session started cannot start sessions. Nothing was built. Next: S3 and S4 together, from a conductor Peter
opens himself on Opus, or from this one in the desktop app.

**Run 2, later on 2026-12-31:** Peter asked the run 1 conductor to carry on, and it conducts run 2 itself
on Sonnet. The other run 2 conductor was told to stand down.

| Session | Commits | Result |
|---|---|---|
| S3 | `21ca0eba` | LN.3 done. Typecheck and eslint pass. A broad run passed 9,446 of 9,448; both failures fixed and rerun. Full suite not run. Haiku's reader list matched the grep count (19 files) |
| S4 | `cbc511be`, merged `786f43ca` | LN.4 done. Typecheck and 446 tests pass. After the merge, 102 loan tests pass on `main` |

**Taken by the run (S3):** ledger account `5120` is added already, under "other" in the cash report.
Interest or a fee that names a loan defaults to that loan's fund. The year summary lists loan money apart
from its totals; each account's monthly In and Out stay as the bank shows them; the CSV lists every line.
S3 also made a vendor merge move a loan's lender, which S2's new link had broken.

**Taken by the run (S4):** entries create no spending rows yet. Documents are up to 4 MB and removing one
keeps the stored file. A loan can be deleted only with no history or documents. There is a Change the Loan
button, and documents are added on the loan's page rather than in step 4.

**Left, given to S7:** nobody has looked at the loan screens or the line editor's loan picker at 375 or
1280, and the picker has no component test. "Add an Earlier Rate" (in the mockup) and a button for "Added
by the lender" are missing. The lender check does not yet count unlabelled payments or missing interest
(S5 and S7).


**Waiting, 2026-12-31:** the app refused to start S5 and S6 on a turn that only session reports had
started (Remote Control). Nothing of LN.5 or LN.8 is built. Next: S5 and S6 together, when Peter sends a
message to the conductor's session. S6 gets a one-word first turn, is set to Opus, then gets its brief.

**Taken by the run (S5):** an unsplit earlier payment stops later ones even where the lender's list would
answer. A row is this lender's by its vendor, the bank wording of a payment already labelled to it, or
the lender's name in the row, from the day the loan was signed. A note alone ("Loan payment") marks an old
label only when there is one loan. Confirm All also skips a payee whose suggestion names a lender. With no
loan, the card opens the four-step Add a Loan form, not the mockup's short form. Split Them shows to admins
and the Treasurer.

**S5 and S6 are in (2026-12-31).** S5 `550b1582`: LN.5 done, its new tests pass; typecheck not run. Two of
its listed tests are missing ("Confirm All skips loan rows", "the Assistant is sent no loan figures"). The
lender check now counts unlabelled payments and missing interest. S6 `223f92f1` on Opus, merged
`59fc1f1f` with no conflict: LN.8 done, typecheck and eslint clean, 10,610 related tests pass. After the
merge, 1,796 of 1,797 ledger, fund and loan tests pass on `main`. The one failure is from LN.4
(`nav-hubs.test.ts` lacks its two pages) and is back with S4.

**Taken by the run (S6):** the new check is `R-L11`, since `R-L10` was taken, and it also blocks marking a
month checked. `5120` is now in the statements, which LN.3 had left it out of. A loan recorded after the
books opened posts its own L29 on the start date, or in the earliest open month if that one is signed off.
Listed as gaps and not posted: an entry with no bank account, an "added" amount that is neither interest
nor a fee, and a contractor draw that does not match its expense.

**Left from S5 and S6:** S7 looks at the split preview, the loan screens and the Financials report's loan
column at 375 and 1280, and adds S5's two missing tests. LN.7 must lift LN.4's refusal of entries dated from
the books start, or L38 to L40 post nothing for entries added in the app. After a deploy, each community
with a ledger needs `pnpm ledger:rebuild`.

**Waiting:** S7 (LN.6, LN.9) starts when Peter sends a message to the conductor's session.

**S4's fix (2026-12-31):** `43b4e456` adds the two loan pages to the navigation test's fixture and is merged;
it passes on `main`. Owners can open the pages' addresses, as with other Finances subpages, but the server
refuses their reads and writes.

**S7 is in (2026-12-31).** LN.6 `3eaf7a56`, LN.9 `6b3e8273`, leftovers `034d40c1` (the two buttons and the
three missing tests). 843 loan, past books and fund tests pass on `main`; typecheck and full suite wait for
S9.

**Taken by the run (S7):** cards follow the fund filter and fiscal year. Owners' not-counted total covers
only loans shown to them, and leaves typed months out. The Finances line ranks a short deposit, then a
missed payment, then too little for the next one; a missed payment needs a "paid from" account. The loan's
page counts interest by calendar year and Finances by fiscal year. "Add an Earlier Rate" is on the loan's
page, not in Add a Loan as drawn.

**Left for S9:** **no loan screen has been looked at in a browser** (S4, S5, S6 and S7 all skipped it), so
the walk must check layout at 375 and 1280 as well as behaviour. S9 also judges the calendar-year and
fiscal-year difference.

**Waiting:** S8 (LN.7, LN.10) starts when Peter sends a message to the conductor's session.

**S8 is in (2026-12-31).** LN.7 `c4178df7`, LN.10 `24c3f0c5`, and "Paid Straight to a Contractor"
`dcf27ad2`, which §4.2 asked for and no package's "Read" column covered. 1,411 loan, past books, fund and
ledger tests pass on `main`; typecheck and full suite wait for S9.

**Taken by the run (S8):** from the books start, money typed on the loan's page needs a bank account and
Add a Loan refuses such draws. A fee "added by the lender" makes expenses too. Undo frees the bank row for
recording again, and a loan's expenses cannot be linked to another row. Record for a Loan shows to admins
and the Treasurer once a loan exists. The lender's list goes on all current terms, not later ones. Budget
principal is paid plus still due, without early paydowns. With no books start, a contractor draw makes the
expense too. "Who" is typed and linked to a vendor on an exact name. It is not offered in Add a Loan's
draws.

**Left for S9:** every loan screen at 375 and 1280; what happens when the bank removes a row already
recorded for a loan (the sync was not changed).

**Waiting:** S9 (LN.11) starts when Peter sends a message to the conductor's session. It is an Opus
session: a one-word first turn, set it to Opus, then its brief.


**S9, part way (2026-12-31).** `5827f2ac`, `0569998f`: review fixes (lender names were blank everywhere;
rows taken back by the bank or a statement still counted; a payment with unknown interest was saved as all
principal; changing the terms reset the way of counting interest; a hand-typed entry's bank account was
ignored by the warnings). Typecheck and eslint pass. Full suite: 17,904 pass, 3 fail in `my-account-route`
and `payment-notify`, which pass with the clock set to Dec 15. `check:books` ran on `payments-test` only:
rule 23 fails on 198 items. **The walk has not run:** Directus at `admin.hoaconnect.info` was answering 502,
and still was at 19:17 EST. LN.11 is not done.

**Walk held, 2026-12-31 19:45 EST.** Directus went down twice around the walk's requests (502; the first
lasted at least 17 minutes and ended after Peter restarted it). The conductor told S9 to send no more
requests until Peter has looked. `8fe061b5` fixes both loan pages saying "Unauthorized" on a refresh,
confirmed on the list only. The example ends at $430,136.89. Two "Walk" loans, their rows, expenses and a
vendor are still in `payments-test`.

**S9 is in (2026-12-31).** LN.11 `5827f2ac`, `0569998f`, `8fe061b5`. Typecheck and eslint
pass. Full suite: 17,904 pass and 3 fail, in `my-account-route` and `payment-notify`; both files pass with the
clock set to Dec 15, so the date breaks them, not the loans. `check:books` was run on `payments-test` only:
rule 23 fails on 198 items, the ones seen being uploaded rows dated after the books start.

**Found and fixed (S9):** lender names were blank, because loans read a vendor's `name` and not its `company`;
a refresh of either loan page said "Unauthorized"; rows taken back by the bank or a statement still counted on
the loan; a payment with unknown interest was saved as all principal; changed terms lost the lender's way of
counting interest; a typed entry's bank account was missing from the warnings; typecheck errors in LN.5 and LN.9.

**Taken by the run (S9):** when the bank removes a row recorded for a loan, the entry stays, the loan says so,
and recording the same money again asks first. The loan's page counts interest by calendar year, as a lender
does; Finances names the fiscal year where it differs. A payment's interest must be given, 0 included.

**Walked (S9), through the app's routes:** §2's example, dated a year earlier because future dates are refused,
ends at $430,136.89 and matches the lender. Undo, a second press and a removed row count money once. Treasurer
changes; bookkeeper and director read only; owner and a manager without the grant are refused; the owner's
card shows only once switched on. Not walked: the past books helper.

**Screens (S9), after Peter said to go on:** the list, the four-step form, the loan's page, the payment, draw,
statement and terms sheets, the split, Finances for the board and for an owner, and an owner opening a loan's
address all fit and work at 375 and 1280. Record for a Loan was walked at 1280 only: on a phone the Bank page
says to match on a computer. The walk's data is removed from `payments-test` and its Reserve is back to $730.
Lines the walk wrote to the audit log stay.

**Directus:** it returned 502 twice during the walk, each time just after four sign-ins at once. The cause is
not known. The rest of the walk, one sign-in and one page at a time, ran with no fault.

**Not looked at in a browser:** uploading the lender's list, "Added by the Lender", adding a document, the
budget and assessment notes, the "It's a loan" card in Past Years, and the Financials report's loan column.

**Left:** the past books helper was not walked (the refusal is covered by a test); the fund ledger was not
walked with a loan, as `payments-test` keeps none; three date-bound tests outside the loans; rule 23 in
`payments-test`; and, after a deploy, `pnpm ledger:rebuild` for each community with a ledger.
