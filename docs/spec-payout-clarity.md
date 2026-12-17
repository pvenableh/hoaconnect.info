# Spec — Payout clarity: what Stripe holds, and the fees a community covers

> Package 0.3 of [plan-payout-clarity.md](plan-payout-clarity.md). Written
> 2026-12-17 on `main` at `c83accc0`, from the code. Status: **shipped 2026-12-17**
> (packages 1.1 to 3.2; see the plan's §11). Peter's decisions are the plan's §6 (Q1 to Q6, all accepted). §10
> of this spec is the build order; it replaces the plan's §5 tables for
> Phases 1 to 3.
>
> Companions: [spec-payments-desk.md](spec-payments-desk.md) (§7.2 payouts,
> §11 books rules, §18.2 clearing, §20 the pack),
> [spec-fund-routing.md](spec-fund-routing.md) (§4 routed payouts),
> [spec-payments-exact.md](spec-payments-exact.md) (§1.1 the quote),
> [spec-finance-dashboard.md](spec-finance-dashboard.md), `docs/ux-standards.md`.

---

## 1. Words

These words are used on screens and in the files. They are the only names
the treasurer sees for this money.

| Word | Means | Never say |
|---|---|---|
| **With Stripe now** | Online money received that has not reached a bank account yet: **waiting** plus **on its way** | clearing account, balance, ledger |
| **Waiting** | Still in the community's Stripe account | pending balance, available balance |
| **Ready by Dec 19** | Waiting money Stripe has not released yet; the date is when the last of it is released | available_on |
| **Ready to send** | Waiting money Stripe has released; it goes out with the next payout | available |
| **On its way** | A payout Stripe has made that the bank has not received yet | in transit, pending payout |
| **Online payment fees** | What Stripe and the platform took from a payment beyond what the owner paid as a fee | absorbed fee, net fee, covered fee |

"Covered fee" is this spec's word for the last row; screens say "online
payment fees".

---

## 2. What Stripe holds (package 1.3)

### 2.1 Why it is derived

Q1 settled it: no ledger table. Every figure comes from rows already kept:
`payment_transactions` (gross, `stripe_fee`, `platform_fee`,
`convenience_fee`, `fee_refunded`, `net_amount`, `available_on`, `payout`),
`payment_allocations` (the `refund` rows a refund, a return or a lost dispute
wrote), `stripe_payouts` (amount, status, `arrival_date`, `payout_account`,
`route_key`) and the debits the routed-payouts job stores on its run
(`route_runs.plan.debits`, `route-payouts.ts` `runPlanJson`).

`booksReadSpecs` (`books-check.ts:1624`) already reads all of these, so
rule 28 adds no Directus read. It needs one new field in the transactions
select list: `balance_transaction` (§4).

### 2.2 Which payments count

A payment counts when Stripe put money in the community's account for it:

- online: `method` null or `online` (as `countedPaymentFilter`,
  `route-payouts.ts:85`);
- a real PaymentIntent (`stripe_payment_intent_id` starts `pi_`) with a
  `stripe_charge_id`;
- taken: `succeeded`, `refunded`, or `failed` after it had succeeded (the
  test is `wasTaken` in `payout-clearing.ts`; move it to an export and reuse
  it). A bank payment still processing, or one that failed while clearing,
  never reached the balance and is left out.

QuickBooks mirrors (`qbo_id`), credit memos and offline money never count.
Legacy destination charges (before D-1) are not supported: every community
is test data, and one would show as a difference in rule 28.

### 2.3 The formula

Integer cents. `asOf` is a day in the community's time zone (today for the
screen and rule 28, a month's last day for the pack). Each term counts only
rows dated on or before `asOf`.

For each counted payment `p`:

```
in(p)   = amount − stripe_fee − platform_fee
out(p)  = what left Stripe's balance for p after the charge:
          if a Stripe read of p exists (§2.5): duesBack(p) + debit(p)
          else:                                refunded(p)
refunded(p) = amount − net_amount   (net_amount null: all of it when status is refunded or failed, else 0)
duesBack(p) = Σ p's `refund` allocations, made positive   (route-read.ts `duesTakenBackCents`)
debit(p)    = the stored or fresh `PaymentDebit` for p, in cents (route-payouts.ts `stripeDebitFor`);
              0 when p was read and Stripe took nothing more (p is in the read set, no debit)
```

For each payout `po` of the community:

```
made(po)    = amount   when status is pending, in_transit or paid; 0 when failed or canceled
arrived(po) = amount   when status is paid; else 0
```

Then:

```
waiting         = Σ in(p) − Σ out(p) − Σ made(po)
on its way      = Σ amount of payouts whose status is pending or in_transit
with Stripe now = waiting + on its way  =  Σ in(p) − Σ out(p) − Σ arrived(po)
```

Why the split matters (plan §1, reason 4): Stripe takes a payout out of the
balance when it is **created**, not when it is paid, and puts it back if it
fails. So **waiting** is what must equal Stripe's balance, and **on its way**
is money that has left Stripe and not reached the bank.

**Ready by and ready to send.** A payment whose `available_on` is after
`asOf` cannot be in a payout yet, so all of what it holds is waiting:

```
not yet released = Σ max(0, in(p) − out(p))  over counted p with available_on > asOf
ready by         = the latest such available_on
ready to send    = waiting − not yet released
```

A payment with no `available_on` and created in the last seven days counts
as not yet released, dated seven days after it was created; §4 makes this
rare by storing the day at once.

`ready to send` can be below zero (a refund or a dispute after the money
left). Then it is shown as money Stripe is owed (§8.1).

### 2.4 Cases (each a unit test in 1.3)

| Case | What happens | Test expects |
|---|---|---|
| Card payment $253.00, Stripe $7.64, platform $0.00 | in = $245.36 | waiting $245.36 until a payout is made |
| Payout made, then paid | made at creation: waiting falls, on its way rises; at `paid` on its way falls | with Stripe now falls only at `paid` |
| **Failed payout** | `made` returns to 0, so waiting rises again; Stripe also puts the money back | waiting equals Stripe's balance before and after |
| **Refund after payout** | out(p) grows; waiting goes below zero by the refund | ready to send is negative; rule 28 still balances |
| **Dispute** (open, then lost) | the job's or the check's Stripe read gives debit(p) = withdrawal + $15 fee − dues taken back; a lost dispute's `dispute:<dp>` refund rows are duesBack | out(p) = amount + fee while open; with a win, the reversal brings it back |
| ACH return | `fail:<pi>` refund rows are duesBack; Stripe's return fee comes in debit(p) | as dispute |
| Bank payment still processing | not counted | no change |
| Two payments, one not released | not yet released = the later one's in − out, dated its `available_on` | split is exact |

### 2.5 The Stripe-only part

Some money leaves the balance that only Stripe knows: a dispute's withdrawal
and fee, an ACH return's fee, the application fee given back with a refund.
The code already reads these, per refunded, returned or disputed payment, in
`readStripeDebits` (`route-payouts.ts`), and the daily routed job stores them
on its run.

- **The screen and the pack** use what is stored: the last run's debits
  (`storedDebitsOf`), each dated, so an `asOf` in the past drops later ones.
  With no stored debit the ledger's `refunded(p)` stands in. No Stripe call
  on page load.
- **Rule 28** reads them fresh, with the balance (§3.2).

So the screen and the pack can be a dispute fee behind Stripe until the next
run. Rule 28 is where that shows.

### 2.6 Where it lives

`core/shared/billing/stripe-held.ts`, pure:

```ts
stripeHeld(rows: {
  transactions, allocations, payouts,
  debits?: PaymentDebit[],     // fresh or stored; absent = the ledger's figures
}, opts: { asOf: string; timeZone: string }): {
  waitingCents, onItsWayCents, withStripeNowCents,
  notYetReleasedCents, readyBy: string | null, readyToSendCents,
  onItsWay: Array<{ payoutId, cents, accountLabel, arrivalDate }>,
  unknownFees: string[],       // counted payments with no stripe_fee yet
  rows: HeldMovement[],        // §5.3's sheet rows, oldest first
}
```

`unknownFees` are payments whose `stripe_fee` is still null: their `in(p)`
uses `estimateStripeCostCents` (`quote.ts`) on the amount and
`stripe_payment_method`, and rule 28 names them.

---

## 3. Books rule 28 (package 1.3)

### 3.1 The rule

Title in `RULES`: **"What Stripe holds matches our books"**.

`waiting` (§2.3, `asOf` today, fresh debits) equals the connected account's
Stripe balance: `available` plus `pending`, US dollars only, summed. Both may
be negative. No tolerance: a cent is a failure (the codebase never adds a
balancing line).

`checked` is 1 when the comparison ran, 0 when it did not: no connected
account, or Stripe could not be asked. A rule that did not run passes, as
rule 25 does before its apply, and carries a `skipped` sentence (§3.3).

### 3.2 What the callers do

`checkBooks` stays pure. `BooksRows` gains:

```ts
stripe?: { balanceCents: number; debits: PaymentDebit[]; readAt: string } | { failed: string } | null;
```

The two callers fill it with one balance read and one debit read:

- `core/server/api/org/money/books-check.get.ts` and `scripts/check-books.ts`,
  after the Directus read, with the Stripe client of the community's mode
  (`modeOfOrg`; test communities use the test key);
- the balance: rename `readAvailableCents` (`route-payouts.ts:309`, the one
  balance read today, finding 10.4) to `readBalanceCents` returning
  `{ availableCents, pendingCents }`; `runRoutePayouts` keeps using
  `availableCents` and its `Math.max(0, …)`;
- the debits: `readStripeDebits` unchanged, over `paymentsNeedingStripe`.

Read Stripe **after** Directus, so a payment booked between the two reads
shows as Stripe holding more, never less.

### 3.3 Messages

The failure names the two figures and the difference, then every cause it
can see. Words, as `clearingWords` does:

- "Stripe holds $5,400.00; our books say $5,412.40 (−$12.40)."
- "Stripe's fee on 2 payments is not read yet: Ana Ruiz $253.00, Unit 4 $412.00." (`unknownFees`)
- "Jane Doe's payment of $300.00 is disputed; its $15.00 fee may not be in our books." (a `disputed` payment with no debit read)
- "A payment or payout in the last hour may not have reached our books yet. Run the check again in a few minutes." (a counted payment or payout created within an hour of `readAt`)
- Test mode only: "A test top-up adds money our books never had."

Skipped: "Not checked: the community has no Stripe account." or "Not checked:
Stripe could not be asked (…)."

`BooksRuleResult` gains `skipped?: string`; the board's books-check panel
shows it as the rule's grey meta line.

### 3.4 Done-when

Green on demo, demo-classic and payments-test (`pnpm check:books`); a seeded
bad row (a payout row deleted) fails with the difference named. Demo
communities without a connected account show "Not checked".

### 3.5 Counting from a test-data reset (added 2026-12-17)

A test-data reset clears a community's payments, payouts and allocations, but
Stripe keeps a test account's history: it cannot be deleted. Before this, rule
28 on payments-test read red by $4,177.31, which was exactly 33 Stripe
movements from Dec 11–15 that the Dec 16 reseed had removed from the books.
The movements the books did know added up to the books' figure to the cent.

- **Field:** `hoa_organizations.stripe_books_from`, a nullable timestamp, shut
  to admins like `fund_routing_from`. Script: `pnpm add:stripe-books-from-field`.
- **Who sets it:** only the reset (`resetTestData`), to the moment it starts
  clearing, in both the seeded and the plain test-community paths. Every real
  community leaves it empty, and rule 28 then counts everything as before.
- **What the rule does:** when it is set, `readStripeForBooks` lists the
  balance transactions created before it (`readStripeBefore`, at most 20 pages
  of 100) and the rule compares the books with the balance less their net sum.
  A failure says how many movements were left out and from before which day.
  More history than that reads "Not checked".
- **Not hidden:** a movement after the stamp that the books never had still
  fails the rule. Only what predates the reset is left out.

---

## 4. The balance transaction id (packages 1.1, 1.2)

- **Field** `payment_transactions.balance_transaction`, string, nullable,
  Stripe's `txn_…`. No index; nothing filters on it. Admin-shut like
  `available_on` (`core/shared/roles/admin-shut-fields.ts`).
- **Webhook** (`handleChargeSucceeded`, `webhook.post.ts:1109`): `stripeFeeOf`
  already expands the charge's balance transaction. Return the whole of it,
  and write `balance_transaction` and `available_on` (its UTC day, as
  `utcDayOfUnix` reads it) in the same `updateItem` as `stripe_fee`. A replay
  writes the same values. A row whose fee was read writes nothing new.
- **Routed job** (`readAvailableOn`): when it fills a fee or a day from a
  balance transaction, it writes the id too.
- **Script** `scripts/restate-stripe-fee.ts`: fill `balance_transaction` and
  `available_on` where null, in the same read as the fee. Test rows only, dry
  run by default, as now.

Why store it: the sheet (§5.3) names each payment by Stripe's id, and a
bookkeeper can find it in Stripe's own export. Nothing derives from it.

---

## 5. Screens and files for Phase 1

### 5.1 Payouts tab (package 1.4)

`app/components/Receivables/PayoutsTab.vue`, fed by
`/api/org/money/payouts` (`payouts/index.get.ts`).

**One line above the list**, an `AppFactsLine` (ux-standards: summary numbers
are one sentence). Parts with nothing in them are left out:

> **With Stripe now $5,412.40.** $1,200.00 is ready to send, $800.00 is ready
> by Dec 19, and $3,412.40 is on its way to Operating ••1234, arriving Dec 18.

- Two accounts on their way: "to Operating ••1234 and Reserve ••5678". Three
  or more: "to 3 accounts", the earliest arrival.
- Nothing anywhere: the line is "Nothing is with Stripe now."
- Ready to send below zero: "Stripe is owed $45.00 for a refund or dispute;
  it comes out of the next payments."
- Account labels: as `payoutOut` names them (`routedName`, then the bank
  account, then "Account ••1234").

The route adds, to its one batch: counted transactions (§2.2 fields),
`refund` allocations, every payout (amount, status, arrival, account; the
list's own read stays at 100) and the last route run's `plan`. It returns
`held: { withStripeNow, readyToSend, notYetReleased, readyBy, onItsWay[] }`
from `stripeHeld`. Four more collections in one batch; no Stripe call.

**Each payout row reads as a sum.** For an automatic payout with its items
read, the meta line becomes:

> Dec 17 · 14 payments $4,300.00, fees $87.60 · Operating ••1234 · Paid

from the stored `gross` and `fees` and the count of transactions linked to
it (free from the read above). Refunds or other items, when not zero, add
"refunds $40.00". A routed payout keeps "Sent to Operating, Reserve" (its
payments are not named one by one, spec-fund-routing). A payout not yet
itemised keeps today's line.

The payout's record (`PayoutPanel.vue`) already shows payments, items, fund
lines and "Adds up". No change unless the walk finds one missing.

### 5.2 Books check panel

Rule 28 joins the list in Money › Reports with its title and messages
(§3.3). Nothing else changes.

### 5.3 Bookkeeper's pack: the Stripe account sheet (package 1.5)

A new file in the zip, **`stripe-account.csv`**, built in
`core/shared/money/bookkeeper-pack.ts` from `stripeHeld(…).rows` with stored
debits (§2.5). It is a clearing account a bookkeeper can post from.

Columns: `date, kind, payer, reference, gross, fees, net, balance`.

| kind | Row | gross | fees | net |
|---|---|---|---|---|
| `opening` | With Stripe at the start of the month | | | the figure at the month's first day minus one |
| `payment` | Each counted payment, dated by its `date_created` day | amount | stripe_fee + platform_fee | in(p) |
| `refund` / `return` / `dispute` | Each out(p) movement: the refund rows by date, a stored debit by its date | | | −cents |
| `payout` | Each payout on the day it **arrived** (status paid) | | | −amount |

`reference`: `balance_transaction` for a payment when stored, else the
PaymentIntent; `po_…` for a payout; `re_…`/`dp_…` from the allocation's
`refund_ref`. `payer` as `postings.csv` names it.

The last row's `balance` is `with Stripe now` at the month's last day.
`read-me.txt` gains two lines:

> stripe-account.csv: every movement in the Stripe account this month, with a
> running balance. A payout leaves on the day it reached the bank. The last
> balance is what was with Stripe at month end: waiting, plus payouts on
> their way.

Test: for a seeded month the last `balance` equals
`stripeHeld(rows, { asOf: monthEnd }).withStripeNowCents`; with a failed
payout in the month it never appears as a row.

### 5.4 Old platform fee words (package 1.6)

`STRIPE_CONNECT_FEE_PERCENT` is still read for one sentence (finding 10.1):
`ConnectPayoutsCard.vue:11` says "A 2% platform fee applies to each dues
payment", which is wrong. Remove the key from `core/nuxt.config.ts` (347 and
405), `.env.example:103`, `docs/stripe-setup.md:32`,
`docs/connect-activation-runbook.md:112`, `docs/stripe-account-checklist.md`
(58, 99) and `.github/workflows/billing-worker.yml:49`; delete
`feePercentLabel` and its sentence. The card's intro becomes:

> Connect a Stripe account so owners' online payments go straight to your
> association's bank.

Who pays the processing fee is said once, in Setup › Payments.

---

## 6. Online payment fees as spending (package 2.1)

### 6.1 The formula

For each counted payment `p` (§2.2) whose `stripe_fee` is known:

```
covered(p) = max(0, stripe_fee + platform_fee − feeKept(p))
feeKept(p) = heldByPayment(p).feeKeptCents       (books-check.ts:338: the owner's fee less what refunds gave back)
```

| Payment | stripe_fee | platform_fee | owner's fee kept | covered |
|---|---|---|---|---|
| $200 by bank, owner pays $3.00 | 1.62 | 1.38 | 3.00 | 0.00 |
| $500 by bank, owner pays $3.00 (before 2.4) | 4.02 | 0.00 | 3.00 | 1.02 |
| $500 by bank after 2.4 | 4.03 | 0.00 | 4.03 | 0.00 |
| $253 debit card, no owner fee | 7.64 | 0.00 | 0.00 | 7.64 |
| $100 credit card, owner pays 3% | 3.29 | 0.00 | 3.00 | 0.29 |
| Community pays, $300 by card | 9.00 | 0.00 | 0.00 | 9.00 |
| Refunded in full, fee given back | 7.64 | 0.00 | 0.00 | 7.64 |

Never below zero: when Stripe's actual cost comes in a cent under the
quote's estimate the owner paid a cent more than was taken. That cent stays
with Operating (routing already counts it, `routing.ts` rule 1); it is not
shown as income.

`absorbed_fee` is not used: it is the quote's estimate. Rule 8's cap
(`books-check.ts:566-575`, finding 10.4) keeps using it unchanged.

A payment with no `stripe_fee` yet is left out until the webhook, the routed
job or the script fills it. A dispute fee is not a covered fee: it is Stripe
taking money back, and stays in the payout's items (Q6: no disputes record).

### 6.2 Into Finances

`core/shared/reporting/covered-fees.ts`, pure:
`coveredFeeEntries(transactions, { operatingFundId, timeZone })` returns
ledger entries: direction `out`, category `bank_fees`, fund Operating, dated
the payment's `date_created` in the community's time zone, amount
`covered(p)`, title "Online payment fees". Derived, not stored.

- `financeRowSpecs` (`core/server/utils/finance-rows.ts`) gains a
  `transactions` spec (counted online payments, §2.2 fields). So both the
  Finances route and a budget started from last year's actuals
  (`budgets/index.post.ts`) get them, as that file intends.
- `buildFinances` takes `coveredFees` and adds them to `spent` **before** the
  typed-year and fund filters (`reporting/finances.ts`, the `live` list), so a
  typed year or a shared past year drops them like any recorded row.
- Fund balances get them too (D-4, built 2026-12-17). `coveredFeeTxSpec`
  (`covered-fees.ts`) is the one read of counted payments: `financeRowSpecs`,
  `readFundRows` and the search reads all take it, and `readFundRows` rides
  it in its existing batch and returns `coveredFees`. `fundBalances` takes
  `coveredFees` as a required input and adds each to **Operating's** money out
  on the payment's day, skipped before Operating's `opening_balance_date` and
  after `asOf` as any row is. Required, so a reader that forgets them fails
  typecheck. Every reader passes them: the funds list, one fund (one row a
  month, "Online payment fees", so its rows still add up), closing a fund,
  the finance level, bank accounts (fund against bank), the search answer,
  the books check (from the transactions it already reads) and the Reports
  tab (`funds/report` returns them; the report's money out and its fund rows
  both count them). Books rules 4 and 27 add them to both sides. Other funds
  never change. No screen gained an element; Operating's figure is lower by
  the fees.

### 6.3 No double count

The covered fee is the only way Stripe's fees enter spending. The 2.1 test
proves each line:

1. **No code writes an expense from Stripe.** Spending in a live year is
   `payment_expenses` plus these entries; grep finds no writer of a
   `payment_expenses` row from a payment, payout or fee.
2. **Stripe never takes a fee from the bank.** Direct charges take fees from
   the payment before the payout; the deposit is the net. A payout's bank row
   is money in, matched `payout` (`payout-match.ts`), never an expense.
3. **Bank rows with no category are not spending.** Open money-out rows feed
   the "no category yet" line only (`bankRowsWithoutCategory`). A row Stripe
   takes from the bank (a negative balance) is matched to its payout, never
   labelled `bank_fee`: `bank_row_lines` take lines only before the books
   start or when uploaded (`row-lines.ts` rule 1).
4. **Typed months and past years stand alone.** Proven by the `live` filter.

Test (2.1's done-when): a seeded month with three card payments, one debit
card, one bank payment over $372.62 before 2.4, and a $15.00 bank service fee
typed as an expense under `bank_fees`. The category total equals $15.00 plus
the sum of `covered(p)`; the derived line alone equals the sum; a typed month
over the same month shows only the typed figure.

### 6.4 On the Finances screen

"Bank and processing fees" includes them with no one typing anything. Tapped,
its lines show one row per month for the derived part:

> Dec 2026 · Online payment fees · 14 payments · $41.20

then the typed bank fees as today. An owner sees the category total only, as
now ("Fees as one figure").

---

## 7. The budget estimate and the price beside the switch (packages 2.2, 2.3)

### 7.1 One estimator

`core/shared/billing/fee-estimate.ts`, pure, used by both screens:

```ts
feeEstimate(input: {
  fee: FeeSettings; communityState: string | null;
  installments: Array<{ cents: number; perYear: number }>;  // one per home per schedule
  mix: { bank: number; credit: number; debit: number; offline: number };  // shares, sum 1
  trailing?: { coveredCents: number; months: number };      // §6 over the last 12 months
}): { communityPays: number; ownerPays: number; duesYear: number; basis: "history" | "schedule" | "assumed" }
```

- **Per installment** it calls `quote()` for each way to pay at that amount
  and takes `absorbedFeeCents` (so 2.4's bank rule flows in by itself). A
  debit card is `cardFunding: "debit"`. Offline costs nothing.
- **Installments**: the active dues schedules (amount per home, `frequencyOf`
  for how many a year). Assessments are left out: they are one-off.
- **Mix**: the community's counted online payments over the last twelve
  months, by `stripe_payment_method` and card funding, plus offline payments
  in the same months. With fewer than 10 online payments the mix is the
  assumed one, `DEFAULT_PAY_MIX` = bank 50%, credit card 20%, debit card 10%,
  check 20% (§9, D-6).
- **History first**: when the first counted online payment is twelve months
  old or more, `ownerPays` (or `communityPays`, whichever the community is
  on) is the real trailing figure from §6, not a model. The other figure is
  always the model.

`GET /api/org/money/fee-estimate?orgId` returns it: admin or Treasurer
(`money:read`), then `requireModule("payments")`. One batch: schedules,
homes, twelve months of transactions.

### 7.2 Budget (package 2.2)

When a budget is started (`budgets/index.post.ts`):

| Started from | "Bank and processing fees" line |
|---|---|
| Nothing | The estimate |
| Last year's actuals | The year's typed bank fees, with the online part replaced by the estimate |
| Last year's budget | The board's line, kept |

The estimate is the figure for whoever pays now. Under the line, one
sentence, chosen by `basis`:

- history: "About $480 a year: what the association covered in online
  payment fees over the last twelve months."
- schedule: "About $480 a year: estimated from your dues and how owners pay
  now."
- assumed: "About $480 a year: estimated from your dues, assuming most
  owners pay by bank."

When the line was kept from last year's budget and differs from the
estimate, the sentence ends "Use $480" as a link that sets it. The board can
type any figure; nothing resets it. Lines are dollars, rounded up to the
dollar.

### 7.3 Setup › Payments (package 2.3)

In the "Who pays the processing fee" sheet (`PaymentSettingsForm.vue:117`),
each choice gets one more meta line from the estimate:

- **The owner** — "The association still covers about $120 a year: debit
  cards and small card payments."
- **The association** — "About $2,940 a year, 3.1% of dues, at how your
  owners pay now."

The percentage is `communityPays / duesYear`, one decimal. With the assumed
mix the second line ends "…, if most owners pay by bank." While the estimate
loads the lines are absent; a failed read leaves them absent (the choice
still works).

---

## 8. The owner's bank fee follows Stripe's cost (package 2.4)

### 8.1 The rule

Q5 with §6's refinement: the owner's bank fee is **$3.00 or Stripe's cost
plus a platform setting, whichever is more**. The setting is zero.

```
c = Stripe's estimated cost on the whole payment, the fee included:
    the c with c = estimate("us_bank_account", subtotal + c + over)     (as cardCostOnTotalCents does for cards)
fee = max(bankFlatCents, c + over)
```

- `over` is `FeeSettings.bankOverCostCents`, read by `feeSettingsOf` from a
  community field when one exists and otherwise from the platform default
  `DEFAULT_BANK_OVER_COST_CENTS = 0` in `fee-settings.ts`. No field is added
  now (§9, D-7): a later pricing decision adds one, and nothing else changes.
- The rule is always on when the owner pays by bank. It does not apply when
  the community pays, in a surcharge-ban state, or when the flat fee is zero
  (`feeWaived` is unchanged).
- Stripe's bank price caps at $5.00, so the fee never passes $5.00 while
  `over` is zero.
- The application fee is unchanged: `max(0, fee − c)`, which is `over` above
  the break and `flat − c` below it. `absorbedFeeCents` is 0 for every
  owner-paid bank payment: the association's net equals the dues.

`QUOTE_VERSION` becomes `"2"`.

### 8.2 Where it bites

Stripe's 0.8% (half-up, `bpsOf`) on the total first passes $3.00 when the
total reaches $375.63, so for **dues of $372.63 and over**, not $375 as the
plan rounded it.

| Dues | Owner's fee | Total | Stripe's cost | Association receives |
|---|---|---|---|---|
| $372.62 | $3.00 | $375.62 | $3.00 | $372.62 |
| $372.63 | $3.01 | $375.64 | $3.01 | $372.63 |
| $375.00 | $3.02 | $378.02 | $3.02 | $375.00 |
| $376.00 | $3.03 | $379.03 | $3.03 | $376.00 |
| $625.00 | $5.00 | $630.00 | $5.00 | $625.00 |
| $2,000.00 | $5.00 | $2,005.00 | $5.00 | $2,000.00 |

These are 2.4's quote tests, plus one with `over = 50`: $625 gives $5.50 and
an application fee of $0.50.

### 8.3 Where owners see it

| Place | File | Words |
|---|---|---|
| Pay screen | the quote route; already shows `feeCents` | "Bank transfer fee $3.02" — no change in code, the figure follows |
| Receipt | `feeNote` | "$378.02 (includes a $3.02 processing fee)" — no change |
| Autopay sheet | `autopay-fee-words.ts` (priced at $100) | "$3.00 fee, up to $5.00 on larger payments" |
| Autopay notice before a charge | the quote at the real amount | the real fee, as now |
| Launch letter | `launch-kit.ts` `feeWords` | "pay by bank ($3.00, up to $5.00 on payments over $372) or card (3%)" |
| Setup › Payments, the owner choice | §7.3 | unchanged; the estimate includes the rule |

The fee shown before confirming is the fee charged: the quote is the only
price (spec-payments-exact §1.1).

### 8.4 Books check

Rule 8 gains one line: for a bank payment quoted at version 2 that the owner
paid a fee on, Stripe's cost is no more than that fee. Failure: "Payment
pi_…: Stripe took $3.04 for the bank transfer, the owner paid $3.03. Stripe's
bank price may have changed." This catches a change in Stripe's price, which
is the only way the promise can break.

---

## 9. Design calls the code forces (recommendations)

None of these is open; each is a recommendation the build follows unless
Peter says otherwise.

| # | Call | Recommendation | Why |
|---|---|---|---|
| D-1 | Count payouts as "with Stripe" until created or until paid? | **Both, as two parts.** Waiting ends at creation (Stripe's balance); "with Stripe now" ends at `paid` | Rule 28 can only match Stripe's balance on creation; a treasurer only sees money at the bank on arrival |
| D-2 | Stripe-only debits (dispute fees, ACH return fees, application fee refunds): store them? | **No new storage.** Screen and pack use the routed job's stored debits; rule 28 reads Stripe fresh | Q1 and Q6 rule out new records; the read exists (`readStripeDebits`) |
| D-3 | A one-cent difference in rule 28 | **A failure**, with causes named | The books never add a balancing line (bookkeeper pack, rule 17) |
| D-4 | Do covered fees lower Operating's fund balance (`fundBalances`, Reports, rule 4)? | **Not in this plan.** Finances and the budget only | Nine callers would need transaction reads; plan §5 scopes 2.1 to Finances. Routing already charges the fees to Operating's payouts, so the bank is right; only the book balance of Operating stays gross. A later plan can add them to the ledger in one place. **Changed 2026-12-17: Peter said yes** (plan §6 item 7): they lower Operating's balance, built in one place. **Built 2026-12-17** (§6.2): `fundBalances` takes `coveredFees` (required) and books them to Operating; the one read is `coveredFeeTxSpec`, riding `readFundRows`' batch. Books rules 4 and 27 and the Reports tab count them on both sides |
| D-5 | Finances date for a fee | **The payment's day** in the community's time zone | The plan says "dated by payment"; allocations carry the same day |
| D-6 | Estimate with no payment history | **An assumed mix, said in the sentence** (bank 50%, credit card 20%, debit 10%, check 20%) | An estimate of $0 would mislead; the board can change the line |
| D-7 | Where "Stripe's cost plus a setting" lives | **A platform default in `fee-settings.ts`, read through `FeeSettings`**; no schema field now | The same pattern as the other fee defaults: a null field means the default, so adding a per-community field later needs no data change |
| D-8 | The bank rule's switch (plan §5 said "a setting, on by default") | **No switch.** Always on for owner-paid bank payments | §6 replaced the switch with the margin setting; a community that wants owners to pay less can choose "The association" |
| D-9 | Rule 28 when Stripe cannot be asked | **Passes with "Not checked" and the reason** (`skipped`) | A Stripe outage is not a books fault; rule 25 already passes before its apply |
| D-10 | Store `available_on` at charge time (not only in the routed job) | **Yes**, in 1.2 | "Ready by" needs it for every community, routed or not |

## Open for Peter

None.

---

## 10. Build order (replaces the plan's §5 tables for Phases 1 to 3)

Model: H = Haiku, S = Sonnet, O = Opus. **Stop** waits for Peter. Every
package: its own tests, lint on touched files, the pre-commit audits; one
commit to local `main`. 1.5 and 1.6 may run beside 1.4 (they touch nothing
it touches); everything else in order.

### Phase 1 — clear

| Id | Model | What and files in scope | Done when |
|---|---|---|---|
| 1.1 | S | **Schema.** `scripts/add-balance-transaction-field.ts`: `payment_transactions.balance_transaction` (string, nullable), idempotent, dry run first. Add it to `core/shared/roles/admin-shut-fields.ts`; types by hand in `core/types/directus.ts`. **Stop for the apply**, then `pnpm snapshot:layout` | Dry run shown; after the apply `pnpm generate:types` matches the hand-written types |
| 1.2 | S | **Store the id and the day** (§4). `core/server/api/stripe/webhook.post.ts` (`stripeFeeOf` returns the balance transaction; `handleChargeSucceeded` writes `balance_transaction`, `available_on`), `core/server/utils/route-payouts.ts` (`readAvailableOn` writes the id), `scripts/restate-stripe-fee.ts`; `balance_transaction` into `booksReadSpecs`, `PACK_TX_FIELDS`, `ROUTE_PAYMENT_FIELDS` | Tests: a card charge, a bank charge, a replayed event writing nothing new; script dry run on payments-test lists the fills |
| 1.3 | O | **What Stripe holds and rule 28** (§2, §3). New `core/shared/billing/stripe-held.ts`; `core/shared/money/books-check.ts` (`RULES`, `BooksRows.stripe`, `skipped`); `core/shared/billing/payout-clearing.ts` (export `wasTaken`); `core/server/utils/route-payouts.ts` (`readBalanceCents`); `core/server/api/org/money/books-check.get.ts`, `scripts/check-books.ts`; the books-check panel's `skipped` line | Unit tests for every §2.4 case (failed payout, refund after payout, dispute open and lost, ACH return, processing, not yet released); rule 28 green or "Not checked" on demo, demo-classic and payments-test; a seeded bad row fails with the difference named |
| 1.4 | S | **Payouts tab** (§5.1). `core/server/api/org/money/payouts/index.get.ts`, `core/server/utils/payout-view.ts`, `app/components/Receivables/PayoutsTab.vue`, `app/components/Bank/payouts.ts` (types, words) | Walked as the test treasurer on payments-test after a test card and a test bank payment: the line reads as §5.1 and each itemised row reads as a sum; 375 px checked |
| 1.5 | S | **Stripe account sheet** (§5.3). `core/shared/money/bookkeeper-pack.ts` (`stripeAccountCsv`, `readMe`), `core/server/utils/bookkeeper-pack.ts` (specs: refund allocations already read; add the last route run), `core/server/api/org/money/bookkeeper-pack.get.ts` (the new file in the zip) | Test: the sheet's last balance equals `stripeHeld(…, monthEnd).withStripeNowCents`; a failed payout makes no row |
| 1.6 | H | **Old platform fee words** (§5.4). `core/nuxt.config.ts`, `.env.example`, `docs/stripe-setup.md`, `docs/connect-activation-runbook.md`, `docs/stripe-account-checklist.md`, `.github/workflows/billing-worker.yml`, **`app/components/Settings/ConnectPayoutsCard.vue`** (finding 10.1: delete `feePercentLabel` and its sentence; new intro) | `grep -r STRIPE_CONNECT_FEE_PERCENT` and `grep -r stripeConnectFeePercent` find nothing outside `docs/plan-*`; `tests/server/paymentintent.test.ts` still passes |

### Phase 2 — countable

| Id | Model | What and files in scope | Done when |
|---|---|---|---|
| 2.1 | O | **Fees as spending** (§6). New `core/shared/reporting/covered-fees.ts`; `core/server/utils/finance-rows.ts` (transactions spec), `core/shared/reporting/finances.ts` (`coveredFees` into `live`; the monthly derived line), `core/server/api/org/money/finances.get.ts`, `core/server/api/org/money/budgets/index.post.ts` (actuals include them) | The §6.3 test: a seeded month's category total equals the typed bank fee plus Σ covered; the derived line equals Σ covered; a typed month shows only its figure; grep shows no expense written from Stripe |
| 2.2 | S | **Budget pre-fill** (§7.1, §7.2). New `core/shared/billing/fee-estimate.ts` and `core/server/api/org/money/fee-estimate.get.ts`; `core/shared/finance/budget.ts` (`startFromLines` takes the estimate), `budgets/index.post.ts`, the budget screen's line sentence and "Use $X" link | Estimator tests (history, schedule, assumed); walked: start a budget on payments-test from nothing and from last year's budget |
| 2.3 | S | **Price beside the switch** (§7.3). `app/components/Settings/PaymentSettingsForm.vue` (reads `/api/org/money/fee-estimate`) | Walked: both choices show their line; a failed estimate read leaves the sheet working |
| 2.4 | O | **Bank fee follows Stripe's cost** (§8). `core/shared/billing/fee-settings.ts` (`bankOverCostCents`, default), `core/shared/billing/quote.ts` (`bankCostOnTotalCents`, `QUOTE_VERSION = "2"`), `core/shared/billing/autopay-fee-words.ts`, `core/shared/money/launch-kit.ts` (`feeWords`), `core/shared/money/books-check.ts` (rule 8's line) | Quote tests at $372.62, $372.63, $375, $376, $625, $2,000 and $625 with `over = 50`; the association's net equals the dues in each; walked as owner: pay screen and receipt show $3.02 on $375 |

### Phase 3 — close

| Id | Model | What and files in scope | Done when |
|---|---|---|---|
| 3.1 | O | **Review.** Full suite, typecheck, lint, `pnpm audit:all`, `pnpm check:books` on the three seeds; walk Payouts, one payout, Finances, Budget and Setup › Payments as treasurer, and the pay screen as owner, at 375 px and desk | Report in ten lines; fixes committed |
| 3.2 | H | **Docs and release.** This spec's status, the plan's status and §11 "Shipped", `docs/stripe-setup.md` fee words, an entry in `core/shared/app/release-notes.ts` (new MAJOR.MINOR) | Committed |
