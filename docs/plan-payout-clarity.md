# Plan — Payouts a treasurer can follow, and fees a budget can count on

> Drafted 2026-12-17 on `main` at `6c3c1414`. Status: **shipped 2026-12-17** (packages 0.1 to 3.2; §5 status lines and §11).
> Written to be run by a **conductor session** that hands each package to a
> nested session on a non-Fable model (§7). Kickoff prompt in §9.
>
> Reviews `~/Projects/HOA Connect/Feature Proposal: Stripe Clearing Accoun.md`.
> Companions: [plan-payments-easy.md](plan-payments-easy.md) (shipped
> 2026-12-14; §10 holds the fee decisions), [spec-payments-desk.md](spec-payments-desk.md)
> (§7.2 payouts, §11 books rules, §18.2 clearing rule),
> [spec-fund-routing.md](spec-fund-routing.md), [plan-finance-dashboard.md](plan-finance-dashboard.md).

---

## 0. What this plan is for

Stripe pays a community in lumps: several owners' payments, less fees, less
refunds, on Stripe's schedule. A treasurer looking at the bank statement sees
"$4,212.40" and cannot tell whose dues that is. The proposal answers this with a
new clearing ledger. Most of that ledger already exists here under other names.

This plan does two things:

1. **Clear.** Close the four real gaps between the proposal and the code (§2),
   without a second ledger.
2. **Countable.** Make processing fees show up where a board builds its budget,
   so dues income is always the full assessment and the cost of collecting it
   is one honest expense line.

---

## 1. Verdict on the proposal

**The accounting idea is right and standard.** A clearing account that takes
gross payments in, fees and refunds out, and payouts out, and must return to
zero, is how QuickBooks and Xero bookkeepers handle Stripe. Keep the idea.

**The build it describes is wrong for this codebase**, for five reasons:

1. **It duplicates what is there.** `payment_transactions` already holds gross,
   `stripe_fee`, `platform_fee`, `convenience_fee`, `absorbed_fee`,
   `net_amount`, `available_on` and a link to its payout. `stripe_payouts`
   holds gross, fees, refunds, other and the itemised lines. Books rule 17
   already proves each payout clears to $0.00. A `clearing_ledger_entries`
   table would be a second copy of the same money that can drift from the
   first.
2. **Its payout step does not work for our payouts.** Since Phase 6 the app
   sends **manual** payouts, one per fund's bank account. Stripe will not list
   the balance transactions inside a manual payout, so
   `balanceTransactions.list({ payout })` returns nothing useful. Our own
   records decide what is in each one (`route_lines`, books rule 25).
3. **It leaves out the owner's fee and the platform's share.** Charges are
   direct charges with an application fee. Gross is dues **plus** the owner's
   fee; what leaves is Stripe's cost **and** the application fee. The
   proposal's four-row table has no row for either.
4. **Its invariant is incomplete.** Stripe takes a payout out of the balance
   when the payout is **created**, not when it is paid, and puts it back if it
   fails. "Clearing balance = Stripe pending + available" only holds if
   payouts in flight are counted as a third bucket.
5. **It asks for a register screen.** A running-balance ledger page is the kind
   of reconciliation view that made the 1033 financials too heavy. The same
   information belongs in the export a bookkeeper opens, not on a board screen.

No backfill is needed: every organization is test data.

**What to take from it:** the invariant (one number that must match Stripe),
the balance-transaction id as the source of truth, and the CSV for bookkeepers.

---

## 2. Where the code is today (surveyed 2026-12-17)

| Proposal asks for | Status | Where |
|---|---|---|
| Gross credit to the member | Built | `payment_allocations`; the owner's fee is never allocated |
| Exact fee from Stripe, not computed | Built | `payment_transactions.stripe_fee` from the charge's `fee_details` |
| Refunds and disputes tracked | Partly | Refunds: allocations of kind `refund`. Disputes: a flag on the payment plus payout items; no record of the dispute fee on its own |
| Each payout itemised | Built for automatic payouts | `core/server/utils/payouts.ts` (`itemisePayout`) |
| Each payout clears to $0.00 | Built | `core/shared/billing/payout-clearing.ts`, books rule 17; rule 25 for routed payouts |
| Payout drill-down | Built | `admin/payouts/[id].vue`, `PayoutPanel.vue` |
| Bank deposit matched to payout | Built | `core/shared/bank/payout-match.ts`, `Bank/PayoutMatch.vue` |
| Webhook idempotency, account guard | Built | `stripe_webhook_events`, `stripe-event-ledger.ts` |
| ACH processing, failed, returned | Built | `webhook.post.ts` |
| Export for a bookkeeper | Built | `core/shared/money/bookkeeper-pack.ts` |
| **Balance transaction id stored** | **Missing** | Only figures derived from it are kept |
| **One "what Stripe holds" number, checked against Stripe** | **Missing** | Rule 17 checks each payout, not the money still waiting |
| **Fees as an expense in the finance view and budget** | **Missing** | `bank_fees` category exists but nothing fills it from Stripe |
| Register screen with running balance | Not built, **left out on purpose** (§8) | |

Also found: `STRIPE_CONNECT_FEE_PERCENT` is still in `core/nuxt.config.ts` and
`docs/stripe-setup.md` though nothing reads it.

---

## 3. How fees work, and how other products handle them

### What is decided here (plan-payments-easy §10.1, §10.2)

The owner pays by default: **$3.00 flat by bank, 3% by credit card**. A
community can switch to absorbing. Debit and prepaid cards, and states that ban
surcharges, carry no owner fee. A mailed check is always free. The platform
keeps what is left of the owner's fee after Stripe's cost, never less than zero.

### What other products do

| Product | Who pays | Amounts | Source |
|---|---|---|---|
| PayHOA | Association picks absorb or charge, separately for card and bank, for the whole community | Card 3.5% + $0.50 (debit too), bank $2.45, checks free | PayHOA help article 3496921, pricing page |
| HOALife | Owner can cover all fees so the HOA gets the full amount | Not published | HOALife changelog |
| Condo Control | Describes three models: HOA absorbs, card fee passed with free bank, or bank only | No prices | Condo Control blog |
| Zego via Vantaca | Owner pays | $3.95 e-check on one association's guide; card a percentage | One association's guide; may be dated |
| Buildium | Association's own rates; resident fee possible | Card 2.99%, bank $2.35 | Partly confirmed |

AppFolio, Enumerate, CINC, RunHOA and HOA Start published nothing usable.

In PayHOA, absorbed fees are taken out of each payment before the payout and
posted to an expense category; owner-paid fees never reach the association.

### Why the industry lands on "owner pays, bank is cheap"

- **The budget is built on the full assessment.** A board adopts a budget,
  divides it by homes, and that is the dues. If 3% of every card payment goes
  missing, the year comes up short by an amount nobody voted on. Condo
  Control's example: 200 homes at $300 a month with 60% on cards costs about
  $13,000 a year.
- **The assessment is fixed by the governing documents.** A fee on top, with a
  free way to pay, does not change the assessment. (FirstService tells boards
  to get legal advice before passing fees on. I found no source that states
  the governing-document point outright; it is my reading.)
- **Fairness.** Owners who mail a check should not subsidise owners who earn
  card points. (My inference; no source says it.)
- **Steering.** A flat bank fee against a percentage card fee moves owners to
  bank, where the cost is lowest and disputes are rare.

### What this means for the budget

Income is always the **full assessment billed**. Fees are a **cost of
collecting**, shown as one expense line. Never budget dues net of fees.

With the owner paying, that expense line is small but not zero. The
association still covers:

- Debit and prepaid cards, and all cards in surcharge-ban states: Stripe's
  full cost.
- Credit card payments under about $300: Stripe's 30¢ fixed part is more than
  the 3% cap leaves room for.
- Bank payments over $375: Stripe's 0.8% passes the $3.00 fee, by at most $2.
- Dispute fees and returned bank payments (the returned-payment fee, off by
  default, can recover the second).

So "the association receives 100% of the dues" is close to true, not exactly
true. Phase 2 makes the difference visible and gives the budget a number for it.

### Ideas, for Peter to pick from (§4)

- **A. Fees appear as spending on their own.** What the association covered
  shows under "Bank and processing fees" in Finances with no one typing it in.
- **B. The budget suggests the line.** When a budget is started, "Bank and
  processing fees" is pre-filled from the last twelve months, or from the dues
  schedule when there is no history, with one sentence saying why.
- **C. The switch shows its price.** In Setup › Payments, beside "the community
  covers fees": "About $X a year, Y% of dues, at how your owners pay now."
- **D. Bank fee follows Stripe's cost above $375.** The owner's bank fee
  becomes $3.00 or Stripe's cost, whichever is more (never above $5.00). Then
  a bank payment always delivers the full dues.
- **E. Platform income.** Today the platform earns only on small bank payments
  (about $1.40 on $200; nothing above $375) and close to nothing on cards.
  PayHOA charges owners more ($2.45 bank looks lower, but 3.5% + $0.50 on
  every card, debit included). Raising our numbers is a pricing decision
  outside this plan; §10.2 already says per-payment fees will not fund the
  platform. Noted so it is not lost.

---

## 4. Decisions for Peter (answer once, before Phase 1 starts)

| # | Question | Recommendation |
|---|---|---|
| Q1 | Build the proposal's ledger table, or derive the clearing balance from the records we have? | **Derive.** One source of truth |
| Q2 | A register screen with a running balance? | **No.** One line on the Payouts tab, and the running balance in the bookkeeper's CSV |
| Q3 | Idea A: covered fees show as spending automatically? | **Yes** |
| Q4 | Ideas B and C: the budget suggestion and the price on the switch? | **Yes to both** |
| Q5 | Idea D: bank fee follows Stripe's cost above $375? | **Yes.** It makes the promise exact for the cheapest method. It changes what owners are quoted, so the pay screen and receipt must show it |
| Q6 | A separate record for each dispute (amount, fee, outcome)? | **Not now.** The flag and the payout line are enough until a real community has one |

---

## 5. Phases and packages

Model column: H = Haiku, S = Sonnet, O = Opus. "Stop" marks a package that
waits for Peter.

### Phase 0 — decisions and spec

| Id | Model | What | Done when |
|---|---|---|---|
| 0.1 | H | Confirm §2 against the code with file and line for each row; list every place `stripe_fee`, `platform_fee`, `absorbed_fee` are read; say whether the Stripe Balance API is called anywhere | Findings appended as §10 |
| 0.2 | — | Conductor puts Q1 to Q6 to Peter in one message. **Stop** | Answers recorded in §6 |
| 0.3 | O | Write `docs/spec-payout-clarity.md` from the code: the "held by Stripe" formula with payouts in flight, the new books rule, the covered-fee formula, the budget estimate, screens in plain words. Its build order replaces the tables below | Spec committed |

**Status:** 0.1 done `c83accc0` (Haiku), §2 checked, findings in §10. 0.2 done (Peter, §6). 0.3 done `063c29df` (Opus), the spec.

### Phase 1 — clear

| Id | Model | What | Done when |
|---|---|---|---|
| 1.1 | S | Schema script: `balance_transaction` on `payment_transactions`. Idempotent, dry run shown. **Stop for the apply**, then `pnpm snapshot:layout`, types by hand | `pnpm generate:types` matches |
| 1.2 | S | Webhook stores the balance transaction id with the fee; `scripts/restate-stripe-fee.ts` fills it for existing test payments | Tests for card, bank, and a replayed event |
| 1.3 | O | Pure function "held by Stripe": payments received and not yet in a payout, less what Stripe and the platform took, less refunds and returns, split into **waiting** (with the date each becomes available) and **on its way** (payouts created, not paid). New books rule 28 compares the total with the connected account's Stripe balance and names the difference in plain words | Rule 28 green on demo, demo-classic and payments-test; unit tests for a failed payout, a refund after payout, a dispute |
| 1.4 | S | Payouts tab: one line above the list, "With Stripe now: $X. $Y arrives by Dec 19, $Z is on its way to Operating ••1234." Each deposit row reads as a sum: "14 payments $4,300.00, fees $87.60, deposited $4,212.40". Fill only what the walk shows is missing; the panel exists | Walked as test treasurer after a test card and a test bank payment |
| 1.5 | S | Bookkeeper's pack: a "Stripe account" sheet, one row per movement with a running balance that ends at the "With Stripe now" figure | Sheet total equals rule 28's figure in a test |
| 1.6 | H | Remove `STRIPE_CONNECT_FEE_PERCENT` from config and docs | grep finds none |

**Status:** 1.1 done `ec1708a9`, `ca9ba666` (Sonnet), field applied by Peter. 1.2 done `d6df2a35` (Sonnet), fill seen only by a mocked test. 1.3 done `45aaacb2`, `d4359371` (Opus), rule 28 on the seeds. 1.4 done `8d486c70` (Sonnet), walked. 1.5 done `cff2a8c0` (Sonnet), sheet added. 1.6 done `0b13e64e`, `a65305e4` (Haiku), setting words removed.

### Phase 2 — countable

Skipped packages follow Peter's §4 answers.

| Id | Model | What | Done when |
|---|---|---|---|
| 2.1 | O | Covered fee per payment = what Stripe and the platform took, less what the owner paid, never below zero. Feed it into the finance rows as spending under `bank_fees`, dated by payment, derived not stored. Prove it cannot double count with a bank-feed row (Q3) | Finances total for a seeded month equals the sum of covered fees in a test |
| 2.2 | S | Budget: pre-fill "Bank and processing fees" when a budget is started, from twelve months of 2.1 or from the dues schedule; one sentence of explanation; the board can change it (Q4) | Walked: start a budget on payments-test |
| 2.3 | S | Setup › Payments: the yearly price beside the "community covers fees" switch (Q4) | Walked |
| 2.4 | O | Bank fee follows Stripe's cost above $375: quote, pay screen, receipt, autopay notice, books check (Q5). A setting, on by default | Quote tests at $375, $376, $625, $2,000; the association's net equals the dues in each |

**Status:** 2.1 done `54f1b14f` (Opus), covered fees as spending. 2.2 done `a47a8f8d` (Sonnet), budget pre-fill. 2.3 done `9eea88b0` (Sonnet), price beside the switch. 2.4 done `22bfecaf` (Opus), bank fee follows Stripe's cost.

### Phase 3 — close

| Id | Model | What | Done when |
|---|---|---|---|
| 3.1 | O | Review: full suite, typecheck, lint, audits, books check on all three seeds; walk Payouts, a payout, Finances, Budget, Setup › Payments as treasurer and the pay screen as owner | Report in ten lines; fixes committed |
| 3.2 | H | Docs agree with the code; release note; this plan's status and §11 "Shipped" | Committed |

**Status:** 3.1 done `7407d6c8`, `a7d83547`, `1d701b5d`, `ea2f7afb` (Opus), review fixes committed. 3.2 done in this commit (Haiku), docs and release note.

---

## 6. Decided

Peter accepted all six §4 recommendations on 2026-12-17. Package 0.2 is done;
no Phase 2 package is skipped.

1. **Q1: derive.** No clearing ledger table; the balance comes from the
   records we have.
2. **Q2: no register screen.** One line on the Payouts tab; the running
   balance goes in the bookkeeper's CSV.
3. **Q3: yes.** Covered fees show as spending under "Bank and processing fees"
   automatically.
4. **Q4: yes to both.** The budget pre-fills the line, and the "community
   covers fees" switch shows its yearly price.
5. **Q5: yes.** The owner's bank fee is $3.00 or Stripe's cost, whichever is
   more. Build it as "Stripe's cost plus a setting" with the setting at zero,
   so a platform amount on bank payments can be added later without a rebuild.
   Whether to add one is a pricing decision still open, outside this plan.
6. **Q6: not now.** No disputes collection.

After the close (2026-12-17), Peter decided the two calls left open:

7. **D-4: yes.** Covered fees lower Operating's fund balance, built in one
   place so every reader of fund balances gets them. No new screen elements.
   Built as its own package after this plan.
8. **Bank platform amount: $0.** `DEFAULT_BANK_OVER_COST_CENTS` stays 0. The
   platform earns from a per-home subscription, not per-payment fees
   (2026-12-11).

---

## 7. How to run this plan: conductor and nested sessions

The parent session is the **conductor**. It writes no feature code. It starts
one nested session per package, checks what comes back, and fills the status
here.

### Models

| Model | Used for |
|---|---|
| **Haiku** | 0.1, 1.6, 3.2 |
| **Sonnet** | Default for every build package |
| **Opus** | The conductor; 0.3, 1.3, 2.1, 2.4, 3.1 |
| **Fable** | Only after Opus has failed the same package twice. The conductor tells Peter before starting it |

### Keeping the token count down

1. **The conductor reads this file's §4 to §7 and nothing else up front.** It
   does not read the specs, the webhook or the proposal; workers do.
2. **One package, one fresh session.** Never fork the conductor's conversation
   into a worker. The brief is five lines: package id, spec section, files in
   scope, checks to run, done-when. No pasted spec text.
3. **Workers report in ten lines or fewer:** what changed, commands run and
   results, anything left undone.
4. **Verify with small reads:** `git diff --stat`, the package's tests, the
   one file the done-when names. Never re-read a worker's whole diff.
5. **One writer at a time.** 1.5 and 1.6 touch nothing 1.4 touches and may run
   beside it; everything else is in order.
6. **Checks sized to the change.** Per package: its own tests, lint on touched
   files, the pre-commit audits. Full suite and typecheck once, in 3.1.

### Rules

1. **Run to the end.** Start the next package as soon as the last checks out.
   Do not ask between packages.
2. **Stop only for:** the §4 answers (0.2), the schema apply (1.1), a design
   call the spec raises with no recommendation, a Fable escalation.
3. **Commit to local `main`, never push.** One commit per package.
4. **Stripe is test mode throughout.** Walks use the seeded test users on
   payments-test. No walk, seed or script emails 1033 Lenox.
5. **Every org is test data.** No migration or backfill plan.
6. **Remote Control:** new sessions can only start on a turn Peter typed. If he
   is leaving, say plainly which package the chain will stop at.

### Standing constraints for every worker brief

- Never edit `app/components/ui`; wrap shadcn in a project component.
- Follow `docs/ux-standards.md`; never raise an audit baseline.
- Finance screens stay simple: no register page, no new dashboard panels.
- Directus reads serialize: cut the read count (`readItemsBatch`).
- Role check, then `requireModule`, then `requireNoAccountingLead` on every
  money write.
- Schema goes through repo scripts; the `directus-hoaconnect` MCP may be down.
  Run `pnpm snapshot:layout` after every apply.
- A new MAJOR.MINOR needs an entry in `core/shared/app/release-notes.ts`.
- Never read `node_modules/`, `.nuxt/`, `.output/`, `dist/`,
  `.claude/worktrees/` or lockfiles.

---

## 8. Left out, on purpose

- A `clearing_ledger_entries` table (§1, reason 1).
- A register screen with a running balance (the CSV carries it).
- A general ledger or journal entries (plan-payhoa-parity scope).
- Backfill of historical payouts (no live organizations).
- A disputes collection (Q6).
- Changing what the platform earns per payment (§3, idea E).

---

## 9. Kickoff prompt for the conductor

Open a new session in this repo, set its model to **Opus**, then paste:

```text
Run docs/plan-payout-clarity.md as conductor. Read §4 to §7 only and follow the conductor rules exactly. Start 0.1 on Haiku in a fresh nested session and put the §4 questions to me in one message. When I have answered, record the answers in §6, run 0.3 on Opus, then run Phase 1 to Phase 3 to the end in fresh nested sessions on the model each package names, one writer at a time, skipping any Phase 2 package my answers rule out. Do not use Fable unless the escalation rule is met, and tell me first. Commit locally, never push, keep Stripe in test mode, and stop only for what §7 rule 2 lists.
```

## 10. Findings from 0.1 (2026-12-17)

Read-only survey, package 0.1. No feature code changed. The §5 table has no
status column, so "done" is recorded here.

### 10.1 §2 rows checked against the code

| §2 row | Result | Where (file:line) |
|---|---|---|
| Gross credit to the member | Confirmed. The gross stays in `amount`; the owner's fee goes to `convenience_fee`, not allocated. The absorbed fee *is* allocated (the whole payment is, per test). | `core/server/api/stripe/webhook.post.ts:530` (also 682); allocations split at `webhook.post.ts:567`; `tests/server/payment-fee-booking.test.ts:145,161` |
| Exact fee from Stripe | Confirmed. `stripe_fee` = `stripe_fee` + `tax` entries of `fee_details`, not `fee`. Also backfilled from balance transactions. | `core/shared/billing/fee-booking.ts:83` (`stripeCostOf`); written `webhook.post.ts:1154`; backfill `core/server/utils/route-payouts.ts:470-475` |
| Refunds and disputes tracked | Confirmed, as worded. Refunds are `refund` allocations. Disputes: a flag plus payout items; the dispute fee is read at payout time only, with no stored row. | Refund rows `webhook.post.ts:825`; dispute balance txns `core/server/utils/route-payouts.ts:282-287` |
| Each payout itemised | Confirmed, automatic payouts only. | `core/server/utils/payouts.ts:299` (`itemisePayout`), called `payouts.ts:168` and `core/server/api/org/money/payouts/[id].get.ts:43` |
| Each payout clears to $0.00 | Confirmed. | `core/shared/billing/payout-clearing.ts:72` (`clearPayout`); called `core/shared/money/books-check.ts:821`; rule 17 at `books-check.ts:812`; rule 25 at `books-check.ts:952` |
| Payout drill-down | Confirmed. Paths are under `app/`, and the page is under `[slug]`. | `app/pages/[slug]/admin/payouts/[id].vue`; `app/components/panels/PayoutPanel.vue` |
| Bank deposit matched to payout | Confirmed. | `core/shared/bank/payout-match.ts`; `app/components/Bank/PayoutMatch.vue` |
| Webhook idempotency, account guard | Confirmed. The file is `core/server/utils/stripe-event-ledger.ts` (not `core/shared/...`). | `core/server/utils/stripe-event-ledger.ts`; `core/server/api/stripe/webhook.post.ts` |
| ACH processing, failed, returned | Confirmed. | `webhook.post.ts:431` (returned); `webhook.post.ts:639` (ACH clearing) |
| Export for a bookkeeper | Confirmed. Also `core/server/utils/bookkeeper-pack.ts` holds the field list. | `core/shared/money/bookkeeper-pack.ts:406` |
| **Balance transaction id stored** (Missing) | Confirmed missing. No `balance_transaction_id` field exists in `core/`, `app/` or `scripts/`. `charge.balance_transaction` is read transiently only. | `webhook.post.ts:1086-1089` |
| **"What Stripe holds" number** (Missing) | Confirmed missing. Rule 17 checks each payout. The one `available` read is for a routed payout, not the held figure. | `core/server/utils/route-payouts.ts:309` (`readAvailableCents`), used at `route-payouts.ts:491` |
| **Fees as an expense** (Missing) | Confirmed. `bank_fees` exists as a category; nothing writes a `bank_fee` line from Stripe. | `core/shared/finance/categories.ts:23`; `core/shared/bank/row-lines.ts:75` |

**Row that is slightly wrong.** Line 90 of §2 says `STRIPE_CONNECT_FEE_PERCENT`
has "nothing" reading it. It is still read in two places: the public runtime
config (`core/nuxt.config.ts:347,405`) feeds the display-only percentage in
`app/components/Settings/ConnectPayoutsCard.vue:113`. No server fee calculation
reads it; `tests/server/paymentintent.test.ts:278` asserts that. The §1.6 removal
should therefore also touch `ConnectPayoutsCard.vue` and the public config key.
The config and docs locations listed in §5 1.6 are confirmed: `.env.example:103`,
`docs/stripe-setup.md:32`, `docs/connect-activation-runbook.md:112`,
`docs/stripe-account-checklist.md:58,99`, `.github/workflows/billing-worker.yml:49`.

### 10.2 Reads of the three fee columns (production code)

Counts are read sites in `core/`, `app/` (no hits), excluding writes, types,
select lists kept for a read, tests and fixtures. A select list counts as one read.

**`stripe_fee`: 11 read sites in 9 files**
- `core/server/utils/payout-view.ts:114`: payout total fee (stripe + platform).
- `core/server/utils/route-payouts.ts:76`: select list, routed payouts.
- `core/server/utils/bookkeeper-pack.ts:16`: select list, bookkeeper pack.
- `core/server/api/org/money/refunds/index.get.ts:27,65`: select list and `stripeFeeCents` on refunds.
- `core/server/api/org/money/payouts/[id].get.ts:55`: select list, payout drill-down.
- `core/shared/money/bookkeeper-pack.ts:406`: fee in the pack (skipped when the destination is direct).
- `core/shared/funds/route-read.ts:146,248`: `feeKnown` and `stripeFeeCents`.
- `core/shared/billing/payout-clearing.ts:88`: amount less fees, the clearing sum.
- `core/shared/money/books-check.ts:566-575,1645`: rule 8 cap, and select list.
- Also read by `scripts/restate-stripe-fee.ts:89,113` (one-off script).

**`platform_fee`: 9 read sites in 8 files**
- `core/server/utils/payout-view.ts:114`: payout total fee.
- `core/server/utils/route-payouts.ts:76`: select list.
- `core/server/utils/bookkeeper-pack.ts:16`: select list.
- `core/server/api/org/money/payouts/[id].get.ts:55`: select list.
- `core/shared/money/bookkeeper-pack.ts:406`: fee in the pack.
- `core/shared/funds/route-read.ts:249`: `platformFeeCents`.
- `core/shared/billing/payout-clearing.ts:88`: clearing sum.
- `core/shared/money/books-check.ts:572-574,1645`: rule 8 ("no dues money in platform_fee"), and select list.

**`absorbed_fee`: 2 read sites in 1 file**
- `core/shared/money/books-check.ts:575`: rule cap, `convenience_fee + absorbed_fee`.
- `core/shared/money/books-check.ts:1645`: select list.
- Not counted: writes to the column (`webhook.post.ts:530,682`) and the `absorbed_fee_cents` *metadata* key read in `core/shared/billing/fee-booking.ts:33`, which is a different field.

Nothing in `app/` reads these columns. Only the server, books-check and the
funds read model use them.

### 10.3 Stripe Balance API

**Yes, it is called, in server code only.** Three call sites:
- `stripe.balance.retrieve`: `core/server/utils/route-payouts.ts:309` (`readAvailableCents`, the connected account's `available` USD balance). Called from `route-payouts.ts:491`.
- `stripe.balanceTransactions.list`: `core/server/utils/route-payouts.ts:205` (paged, since the oldest gap, to fill fees and `available_on` for routed payments).
- `stripe.balanceTransactions.list`: `core/server/utils/payouts.ts:254` (items of an automatic payout, `payout=po_…`).

No call uses a literal `/v1/balance` URL; the SDK makes them. None of them reads the
"held by Stripe" figure (pending plus in-flight balance), which is what §2 says is missing.

### 10.4 Notes for 0.3

- The spec should name `readAvailableCents` (`route-payouts.ts:309`) as the one existing balance read to reuse or replace.
- `books-check.ts:566-575` is the only place that uses `absorbed_fee` as a column; the covered-fee formula must keep that cap.

## 11. Shipped (2026-12-17)

Packages 0.1 to 3.2 are on local `main`. What people now see, in plain words:

**Treasurers**

- **Payouts tab:** one line at the top, "With Stripe now": the money from online
  payments that has not reached the bank yet, with the day the waiting part is
  released and where the rest is going. Each deposit reads as a sum: payments,
  fees, and what was deposited.
- **Bookkeeper's pack:** a "Stripe account" sheet, one row per movement, with a
  running balance that ends at the "With Stripe now" figure. Books rule 28
  checks that figure against Stripe's own balance and names any difference.
- **Finances:** "Bank and processing fees" includes what the association covered
  on online payments, dated by the payment's day, without anyone typing it in.
- **Budget:** when a budget starts, "Bank and processing fees" is filled in from
  the last twelve months, or from the dues schedule when there is no history,
  with one sentence saying why. The board can change it.
- **Setup › Payments:** the "community covers fees" choice shows its yearly price
  and its share of the dues.

**Owners**

- **Bank payments:** the owner's fee is $3.00 or Stripe's cost, whichever is
  more. Above about $372.63 it rises, to $5.00 at most. The pay screen shows the
  fee before the owner pays, and the receipt shows it after (walked in 2.4:
  $3.02 on $375 on both).

### 3.1 review report (ten lines)

1. Full suite 973 files and 15,104 tests pass; `nuxt typecheck` 0 errors (after `ea2f7afb`); lint 0 errors, 66 warnings (cap 67); `audit:all` 34/34, no baseline raised.
2. Books: demo and demo-classic pass every rule (rule 28 "Not checked": no Stripe account). payments-test is red only on rule 28, by +$4,177.31, which is Stripe's pre-reseed history (spec §3.4). Fixed after the close (2026-12-17): see the last note below.
3. Treasurer walk: Payouts, one payout, Finances, Budget at 375 px and 1280 px, no sideways scroll; budget pre-fill "About $55 a year".
4. Admin walk: Setup › Payments shows $55 and $79 a year; nothing saved. Owner pay screen: bank fee $3.00 on $300, $3.23 on $400.
5. Settings shape test mock fixed (`7407d6c8`).
6. "Unauthorized" toast is a Nuxt DevTools chip, dev only; no 4xx; not app code.
7. Finances "Online payment fees" line now reads the month, "Dec 2026" (`a7d83547`).
8. Setup › Payments walked as admin at both widths.
9. `stripe-account.csv`: an unread-Stripe-side refund now dates from its last refund record (`1d701b5d`, with a test).
10. Two typecheck errors in `fee-estimate.get.ts` from 2.2 fixed (`ea2f7afb`). Nothing pushed.

### Known limits

- **Books rule 28 is green on payments-test** (fixed 2026-12-17, after the close). It was red by $4,177.31: 33 Stripe movements from before the Dec 16 reseed, which a reset cannot clear from Stripe. A test-data reset now stamps `hoa_organizations.stripe_books_from`, and the rule leaves out Stripe movements from before it (spec §3.5). Field applied on Peter's word; payments-test stamped at the start of Dec 16, Eastern. Demo and demo-classic pass.
- **1.2's fill, seen on real test data (2026-12-17).** A $300 card payment by the test owner (`pi_3UnjWw…`, community covers fees) got `balance_transaction` `txn_3UnjWw…`, `stripe_fee` $9.00 and `available_on` from the webhook (`stripe listen --forward-connect-to`). Cleared by hand, `restate-stripe-fee.ts --org payments-test --apply` put the same `txn_` back; a second dry run reads "already right 4". The script also filled the $378.02 bank payment from the 2.4 walk, which had no fee or id (most likely its events reached the server without the connected account, so the charge was read on the platform; not reproduced). No new bank payment was made: Stripe's test bank sheet asks to accept Link's terms. The $183.00 bank payment from 3.1 already had its `txn_` from the webhook. Books 28/28 green after.
- **No real automatic payout row, and none can be made as payments-test stands.** Its connected account's schedule is `manual` because routed payouts are on (`fund-routing.post.ts` sets `manual` on, `daily` off). The one automatic payout in Stripe (`po_1UmN7F…`, $5,103.00, Dec 14) predates the Dec 16 reset. To get one: send what funds are owed (`route:payouts --apply`, since turning routing off is refused while any fund is owed), turn routing off in Ops (schedule becomes `daily`; Peter's word), wait for Stripe's next daily payout with `stripe listen` running so `payout.paid` is itemised, walk it, then turn routing back on.
- **Covered fees lower Operating's fund balance** (spec D-4, §6.2; built 2026-12-17 after Peter's yes, §6 item 7). One read (`coveredFeeTxSpec`) rides `readFundRows`' batch; `fundBalances` requires `coveredFees`, so every reader gets them. Only Operating's figure moves; no screen gained an element. Demo and demo-classic have no counted payments, so nothing changes there.
