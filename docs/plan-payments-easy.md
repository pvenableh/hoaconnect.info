# Plan — Payments that are easy and exact (better than PayHOA)

> Drafted 2026-12-11 on `main` at `c4de6849`. Status: **proposed, nothing built.**
> Written to be run by a **conductor session** that hands each package to a
> nested session on a non-Fable model (§7). Kickoff prompt in §11.
>
> **Hold (Peter, 2026-12-11): Phase 2 onward waits for the site update that
> follows the new home page.** Run Phase 0 and Phase 1 now, then stop. See §6.
>
> Companions: [plan-payhoa-parity.md](plan-payhoa-parity.md) (scope),
> [plan-funds-and-ar.md](plan-funds-and-ar.md) (funds, receivables, bank feed,
> QuickBooks: all built and merged), [spec-funds.md](spec-funds.md),
> [spec-receivables.md](spec-receivables.md),
> [spec-bank-accounts.md](spec-bank-accounts.md), [ux-standards.md](ux-standards.md).

---

## 0. What this plan is for

The engine exists: funds, allocations, receivables, deposits, the bank feed,
approvals, the billing worker. What is missing is the last mile. An owner
cannot pay everything at once, cannot turn on autopay, and is charged an amount
the server never checks. A treasurer cannot set up "every home pays $400 a
month, $80 of it to reserves" without a seed script. And the money for three
funds still lands in one bank account.

This plan does three things, in this order:

1. **Exact.** Fix the money-path defects in §2 and add a standing books check.
2. **Easy.** One bill, one Pay button, autopay, pay-by-link for owners; a dues
   wizard, a collections desk and a bank-row-to-payment step for managers.
3. **Routed.** Each fund names the bank account its money belongs in, and the
   app gets it there (or tells the treasurer exactly what to move).

The scope decisions in plan-payhoa-parity (no general ledger, no bill pay) and
plan-funds-and-ar §0 (fund tagging, not fund accounting) stand.

---

## 1. What PayHOA sells (the three files in `~/Projects/1033/PAY HOA`)

| File | What it shows | What we take from it |
|---|---|---|
| `PAYHOA_Introduction_Corporate.pptx` (12 slides, a board pitch) | Online dues and assessments by ACH and card; scheduled and recurring payments; automated reminders and late fees; real-time dashboards; delinquency tracking over time; exportable reports; rollout = import units, residents **and balances**, board reviews templates, launch letter and email to residents | Every claim is a checkbox we must tick visibly. The rollout steps are a product in themselves (Phase 5) |
| `Welcome to PayHOA- Owners.docx` (owner launch letter) | Owner waits for an activation email, or self-registers by typing a long URL, waits to be granted access, sets a password, watches two YouTube videos, adds a payment method, then pays | **Their weakest point.** Five steps and two videos before a first payment. Ours: scan the code on the letter, see the bill, pay. Account optional (Phase 3) |
| `Unit + Upload + Template (NEW-BLANK) (3).xlsx` | One row per unit: address, unit number, up to three owners with email and phone, mailing address, account number, custom fields | Our import accepts this file unchanged, plus a balance column per fund (Phase 5) |

PayHOA's feature menu (slides 4–5) lists Invoicing & Payments, Accounting,
Budgets & Reports, Bank Integrations, Payables, Bookkeeping Services. Nothing in
the material mentions funds, reserves, or where assessment money lands. That is
the opening: **"Dues, reserves and assessments each go where they belong, and
every owner can see it."**

Where we beat them, stated as tests a board member could run:

- An owner with no account pays from a letter in under a minute.
- One Pay covers dues, the reserve contribution and an assessment, and the
  receipt shows the split.
- The treasurer sets up dues for the whole community in one sheet and sees the
  exact charges before they go out.
- A cheque that shows up in the bank feed becomes a recorded payment in two taps.
- Reserve money reaches the reserve account without a spreadsheet.
- The books check is green, and anyone on the board can open it.
- A board that is deciding can try all of it on a test community, with test
  cards and a test bank, before a dollar moves.

---

## 2. Where the code is today (surveyed 2026-12-11)

Package S0 re-checks this section before anything is built; line numbers are hints.

### Defects on the money path (Phase 1 fixes all of these)

| # | Defect | Where |
|---|---|---|
| D1 | **The server charges whatever amount the browser sends.** It is never compared to what the charge still owes | `core/server/api/stripe/paymentintent.post.ts:16,164` |
| D2 | **The card fee is booked as the owner's credit.** The browser adds 2.9% + $0.30 (hard-coded), the webhook allocates the whole `paymentIntent.amount`, the excess becomes a `credit` line in Operating, and the worker applies it to the owner's next charge. The owner gets the fee back and Operating is overstated | `app/components/Payment/Methods.vue:127-144`, `core/server/api/stripe/webhook.post.ts:338`, `core/shared/funds/allocate.ts:123-132` |
| D3 | The pay sheet passes a relative return URL to `new URL(...)`, which throws; a paid owner may see "Payment Error". It also points at the legacy `/payments` page | `app/components/Home/PaySheet.vue:82`, `app/components/Payment/StripeCard.vue:319` |
| D4 | A new PaymentIntent on every tab switch, with no idempotency key | `StripeCard.vue:183-202` |
| D5 | ACH `payment_intent.processing` is not handled: the charge looks unpaid for days and the owner may pay twice. A failed payment notifies nobody. `charge.dispute.*` is not handled | `webhook.post.ts` |
| D6 | Autopay retries a failure only on next month's autopay day, and charges things not yet due | `core/shared/billing/engine.ts:503-523` |
| D7 | Late-fee kind, repeat and cap have no setting. Grace days default to 15 in the form and 0 in the worker | `app/components/Settings/PaymentSettingsForm.vue:92`, `scripts/billing-worker.ts` |
| D8 | "Collected" on the Money hub is the all-time sum of `amount_paid`; partial payments and credit are missing from the activity feed | `app/pages/[slug]/admin/payments/index.vue:110-117` |
| D9 | `ownership_pct` means "split one unit among co-owners" in dues and "split the total across units" in assessments. `per_unit_rate` is hard-coded to 1 because units carry no rate | `engine.ts:357`, `core/server/utils/fund-assessments.ts:90-118`, `billing-worker.ts:859` |
| D10 | Stale or dead: `default_monthly_dues` and `payment_instructions` are edited and never read; `webhook.post.ts:238` and `core/shared/finance/levels.ts:75` describe things that do not exist | — |

### Missing

Owner: autopay sign-up (the route and worker exist, no screen), paying several
charges at once, saved methods, a chosen amount, wallets, a running ledger on
screen, a receipt PDF, a notice when a charge is posted, pay without signing in.

Manager: a community-wide dues schedule (the form makes one for one member
only), a dues split across funds, bulk charges, fines as charges, a manual
credit, an in-app refund, bulk statements, "collected this month" and collection
rate, send-a-reminder-now, per-unit opening balances, Stripe payouts stored or
matched, a bank row that becomes a payment, payment plans.

Routing: one Express account, one payout destination. `bank_accounts.fund` and
"Operating owes Reserve" exist; the money itself is not routed.

---

## 3. Product rules (every package follows these)

1. **The server prices every payment.** The browser sends charge ids and a
   method. The server answers the amount, the fee and the total.
2. **A fee is never dues.** It has its own field on the transaction, is left
   out of allocation, and appears as its own line on the receipt.
3. **One bill.** Charges due on the same day show to the owner as one bill with
   a line per fund. A charge still belongs to exactly one fund (spec-funds).
4. **The owner never chooses a fund or an account.** The charge carries the
   fund; the fund names the account.
5. **Every number opens its rows.** A total on any money screen can be tapped
   to show what it is made of.
6. **Plain words.** "Reserve savings", "Roof assessment", "On its way" (ACH
   pending), "Covered by your credit". No "allocation", "AR" or "ledger entry"
   on an owner screen.
7. **Owner screens work at phone width first** and for older residents: one
   primary action, 44px targets, no hover-only controls.
8. **Nothing moves money without a person**, except what the owner signed up
   for (autopay) and payouts to the association's own bank accounts.
9. Cents inside, dollars at the edges. Pure logic in `core/shared/<area>/` with
   Vitest. Routes under `core/server/api/org/`. Role check, then
   `requireModule`, then the QuickBooks lead lock on every money write.

---

## 4. Decisions for Peter (answer once, before Phase 1 starts)

The conductor records the answers in §10 and proceeds. Each has a recommendation.

| # | Question | Recommendation |
|---|---|---|
| Q1 | **Who pays the processing fee?** | **Decided, see §10.** The amounts are still open: see Q2 |
| Q2 | **Platform revenue per payment.** Today 2% of gross on both card and ACH | Keep a platform share inside the Q1 fee; cap the ACH share at a flat amount so a $5,000 assessment by ACH is not charged $100. Peter sets the numbers |
| Q3 | **How money reaches each fund's account** (Phase 6) | Option A: the association adds each account in its Stripe Express dashboard, payouts switch to manual, and a daily job sends one payout per account for exactly what that account's funds collected. Fallback where an account is not added: today's "Operating owes Reserve $X" with a one-tap "I moved it" that the bank feed confirms. R2 proves A in test mode before anything is built |
| Q4 | **Pay without signing in** from a signed link or the code on a letter | Yes. The link shows the unit, the amount due and the lines, nothing else, expires after 60 days, and can be turned off per community |
| Q5 | **Autopay scope** | Owner picks "dues only" (default) or "everything, including assessments", with an optional monthly ceiling. It runs on the due date, never early, emails three days before with the amount, and retries a failure once after three days |
| Q6 | **Returned-payment fee** when an ACH comes back | Off by default; a flat amount per community, posted to Operating, waivable like any charge |
| Q7 | **Payment plans** | Phase 7, last. Owner asks, the board approves through money approvals, the plan replaces the due dates and stops late fees while it is kept |
| Q8 | **In-app refunds** for online payments | Yes, admin only, through money approvals, full or by line. Today it needs the Stripe dashboard |
| Q9 | **Test mode for demonstrations** | **Decided, see §10.** |

---

## 5. Phases and packages

Status: ☐ not started · ◐ in progress · ☑ committed · ✗ blocked (say why).
Each phase opens with a spec package and ends with a review package. One
schema script per phase, so Peter is asked to apply once per phase at most.

### Phase 0 — Survey, research, decisions (parallel)

| Id | Model | Package | Done when | Status |
|---|---|---|---|---|
| S0 | Haiku | Re-check §2 against the code; list any import or onboarding code that already reads a units file | A dated "Checked" note under §2; changed lines corrected | ☐ |
| R1 | Haiku | Card surcharge and convenience-fee rules (Visa, Mastercard, US states), NACHA notice rules for recurring debits of changing amounts. Official sources only | Findings in §12 with links; "unconfirmed" where not stated officially | ☐ |
| R2 | Sonnet | Stripe, test mode only: manual payouts with `destination` on an Express account with two external accounts; whether direct and destination charges can both feed it; balance-by-source reporting; Financial Connections balance check for ACH; wallet domain registration on Connect | A yes/no per item in §12 with the calls used. No live-mode call | ☐ |
| Q | Conductor | Put §4 to Peter in one message | Answers recorded in §10 | ☐ |

### Phase 1 — Exact (fix the money path)

Spec: `docs/spec-payments-exact.md` (Opus). No schema is expected except the
fee fields in 1.2.

| Id | Model | Depends | Package | Done when | Status |
|---|---|---|---|---|---|
| 1.0 | Opus | S0, Q | Spec: server pricing, fee model, pending and failed states, autopay timing, the books check's invariants | Spec committed with a numbered build order | ☐ |
| 1.1 | Opus | 1.0 | `core/shared/billing/quote.ts` (pure): from charge ids, held credit, method and the community's fee setting to lines, fee and total, in cents. `POST /api/org/money/quote`. `paymentintent.post.ts` takes charge ids, prices through the quote, writes `charge_ids` and the fee to metadata, uses an idempotency key, and refuses an amount it did not compute | D1 closed; tests for partial, several charges, credit, a foreign charge id, replay | ☐ |
| 1.2 | Sonnet | 1.1 | Fee as its own thing: schema script (dry run) for `payment_transactions.convenience_fee` and the community's fee settings; the webhook allocates amount minus fee; the receipt and statement show the fee line; Setup › Payments gets "Who pays the fee" | D2 closed; a card payment leaves no credit; **stop for Peter to apply the script** | ☐ |
| 1.3 | Sonnet | 1.1 | Pay sheet plumbing: one intent per sheet, updated when the method changes; success shown in the sheet; absolute slug-aware return URL; legacy `/payments` and `/payment/confirmation` redirect | D3, D4 closed; walked in the browser with a test card and a test bank | ☐ |
| 1.4 | Opus | 1.1 | Webhook: `payment_intent.processing` books a pending transaction and the charge reads "On its way"; a later failure or ACH return reverses it, reopens the charge, notifies the owner and the treasurer, and posts the Q6 fee if on; `charge.dispute.created/closed` flags the payment and notifies the board | D5 closed; replay tests for each event | ☐ |
| 1.5 | Sonnet | 1.0 | Autopay timing per Q5: runs on the due date, due charges only, one retry after three days, an email three days before and on failure | D6 closed; engine tests | ☐ |
| 1.6 | Sonnet | 1.0 | Late-fee settings complete (kind, repeat, cap, grace) with one default in shared code and a plain-language preview ("A $25 fee is added 15 days after the due date, once"). Wire `payment_instructions` into the pay sheet's "Pay another way"; remove `default_monthly_dues`; fix the stale comments | D7, D10 closed | ☐ |
| 1.7 | Sonnet | 1.0 | Money hub numbers from allocations: collected this month, billed this month, collection rate, outstanding by fund; the activity feed reads payments, not paid charges | D8 closed | ☐ |
| 1.8 | Opus | 1.1–1.7 | **Books check.** `core/shared/money/books-check.ts` (pure) and `pnpm check:books`: for every transaction, allocations + fee = amount; for every charge, paid = sum of its allocations; statement total = aging total per household on the same day; fund balances sum to the all-funds balance; no credit line that equals a card fee. A board-only panel in Money › Reports shows it green or names the rows | Runs clean on both demo communities; a seeded bad row is caught by a test | ☐ |
| 1.10 | Opus | 1.1 | **Test mode per community** (Decided 9, §10). A `payments_test_mode` flag on the community that only the platform operator can set (schema script, dry run; joins 1.2's apply). `getStripe`, the webhook secrets, the Connect account and the billing worker choose test or live **by community**, not by the global `STRIPE_MODE`; test communities get their own test connected account. A "Test mode" band on every money screen, receipt, statement, pay link and email. The pay sheet offers Stripe's published test card and test bank as one-tap fills. Transactions carry `livemode`; test rows are left out of platform revenue. Hard wall: a community with any live payment cannot be switched to test, and a live community never reads a test key | Route tests prove a test community never reaches a live key and a live one never a test key; the wall refuses the switch; **stop for Peter to apply (with 1.2)** | ☐ |
| 1.11 | Sonnet | 1.10 | **Test users.** The seed makes a test owner (two units, one with a co-owner), a test treasurer seat and a test manager with the `billing` grant on the test community, with their sign-ins written to the project's example-config file, never to chat or a commit message. "Reset test data" (operator only) returns the test community to its seeded state: charges, payments, autopay, deposits. The public demo keeps refusing payments | The test owner signs in, pays a bill by test card and by test bank, turns on autopay and sees it run in a worker pass; the treasurer sees each payment arrive; reset puts it all back | ☐ |
| 1.9 | Opus | all | Review of the phase's money paths; `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm audit:all` | Findings fixed or listed here | ☐ |

### Phase 2 — The owner's money screen

Spec: `docs/spec-payments-owner.md` (Opus), with a phone-width mockup of the
page and the pay sheet in the spec.

| Id | Model | Depends | Package | Done when | Status |
|---|---|---|---|---|---|
| 2.0 | Opus | Phase 1 | Spec and mockup | Committed | ☐ |
| 2.1 | Sonnet | 2.0 | **One bill, one Pay.** The pay sheet lists what is due, grouped as bills with a line per fund, everything due ticked; "Pay $X" follows the ticks; "Pay a different amount" applies oldest first and says what it will cover. Multi-unit owners see a unit heading per group | An owner with dues, a reserve line and an assessment pays all three in one payment and the receipt shows three lines | ☐ |
| 2.2 | Sonnet | 2.1 | Saved methods (bank first), "Use this next time" on by default; Apple Pay and Google Pay where R2 allows; ACH shown as the no-fee choice | Second payment takes two taps | ☐ |
| 2.3 | Sonnet | 2.2, 1.5 | **Autopay card** on the payments page and offered once after a successful payment: method, scope, ceiling, next run with its amount; off in one tap. Signing up and every run write to the owner's history | Sign up, run through the worker in test mode, turn off | ☐ |
| 2.4 | Sonnet | 2.0 | **My account**: a running ledger on screen (charge, payment, credit, fee waived, balance), filters for unit, fund and year; statement for any year; a server-made receipt PDF per payment; a year-end statement | Ledger's closing balance equals the statement's and the books check's | ☐ |
| 2.5 | Sonnet | 2.0 | Notices by email and push, in the community's branding: a charge was posted (with a Pay button), payment received (with the split), on its way, failed, autopay in three days. Each can be turned off by the owner except failure | Each arrives in the test inbox; wording follows button-type-case-system | ☐ |
| 2.6 | Opus | all | Review; browser walk as owner, multi-unit owner, representative and tenant, light and dark, 375px and 1280px; route-specific checks | Clean | ☐ |

### Phase 3 — Pay from a letter or an email, no account

| Id | Model | Depends | Package | Done when | Status |
|---|---|---|---|---|---|
| 3.0 | Opus | Phase 2, Q4 | Spec `docs/spec-pay-link.md`: token shape (signed, per household, expiring, revocable), what the page may show, rate limits, what is logged | Committed | ☐ |
| 3.1 | Opus | 3.0 | Token module (pure, tested) and `GET/POST /api/pay/[token]`: reads the bill through the quote, creates the intent for that household only. Refuses demo, Records level, QuickBooks-led and switched-off communities | Tampered, expired and revoked tokens refused; no member data beyond unit label and lines | ☐ |
| 3.2 | Sonnet | 3.1 | Public page `/pay/[token]`: the bill, Pay, receipt by email, then "Create your account to turn on autopay" | Paid from a fresh browser with no session | ☐ |
| 3.3 | Sonnet | 3.1 | The link in every charge and reminder email; a QR code and the short link on the statement PDF and the launch letter (Phase 5) | Scanned from a printed statement at phone width | ☐ |
| 3.4 | Opus | all | Review, including the security review skill over the diff | Clean | ☐ |

### Phase 4 — The treasurer's and manager's desk

Spec: `docs/spec-payments-desk.md` (Opus). Schema: a dues rate on units and
schedule fields as the spec finds needed (one script).

| Id | Model | Depends | Package | Done when | Status |
|---|---|---|---|---|---|
| 4.0 | Opus | Phase 1 | Spec, including one meaning for each split method: `equal`, `unit_rate` (a per-unit amount stored on the unit), `percent_interest` (the unit's share of the whole, today's `voting_weight`); co-owner split named separately | Committed; D9's rename mapped | ☐ |
| 4.1 | Sonnet | 4.0 | Schema script (dry run), types, export map. Schedule writes move behind `POST/PATCH /api/org/money/schedules` (closes the open QuickBooks create gap in plan-funds-and-ar §9) | **Stop for Peter to apply** | ☐ |
| 4.2 | Sonnet | 4.1 | **Dues wizard** (Money › Recurring › Set Up Dues): who pays (every home, a group, one home), how much (same for all, per-unit amount, by percent interest), **where it goes** (for example $320 Operating and $80 Reserve savings: one schedule per fund, one bill to the owner), how often, first due date. The last step previews the exact charges and totals per fund | A community-wide split schedule made in the browser generates the previewed charges in a worker dry run | ☐ |
| 4.3 | Sonnet | 4.0 | **Collections desk** replacing the Overview: this month billed, collected, rate; who is late in three stages (reminded, past grace, 60 days); per household: Send Reminder Now, Record Payment, Statement; select several to send statements or reminders in bulk | Numbers equal the books check; a bulk send of three statements arrives | ☐ |
| 4.4 | Sonnet | 4.0 | Charges: bulk charge (pick homes, or all), a fine from a violation request as a charge, Issue a Credit (through approvals), Refund an online payment (Q8, through approvals, by line) | Each writes allocations the books check accepts | ☐ |
| 4.5 | Sonnet | 4.0 | **Bank row to payment.** A deposit row with a confirmed name gets "Record as Payment": the record sheet opens with the household, amount, date and method filled and the split proposed. Stripe payouts are stored and matched to bank rows, each showing the payments and funds inside it | A sample-bank cheque row becomes a payment in two taps; a payout row lists its payments | ☐ |
| 4.6 | Opus | all | Review; browser walk as admin, treasurer seat, manager with and without the `billing` grant | Clean | ☐ |

### Phase 5 — Switching and launch (PayHOA's rollout, done better)

| Id | Model | Depends | Package | Done when | Status |
|---|---|---|---|---|---|
| 5.0 | Opus | S0, Phase 4 | Spec `docs/spec-payments-onboarding.md` | Committed | ☐ |
| 5.1 | Sonnet | 5.0 | **Import** in Setup: accepts PayHOA's unit upload template unchanged and a plain CSV; maps columns, shows what will be made and what is wrong, then creates units, owners and co-owners | PayHOA's blank template with five sample rows imports on a test org | ☐ |
| 5.2 | Sonnet | 5.1 | **Opening balances per home, per fund**: a column in the import or a paste-in grid; each becomes a dated "Balance brought forward" charge or credit in its fund | Aging on the opening date equals the imported total | ☐ |
| 5.3 | Sonnet | 3.3 | **Launch kit**: a letter and an email per home with the owner's name, what they owe, the QR code and the link, in the community's branding, as one print-ready PDF and a queued send. Board previews one before sending all | A 10-home test org produces a 10-page PDF with working codes | ☐ |
| 5.4 | Sonnet | 5.1–5.3 | "Go live with payments" checklist on the setup progress: payouts connected, funds and accounts named, dues set up, balances in, letter sent, first payment received | Each step links to its screen and ticks itself | ☐ |
| 5.5 | Opus | all | Review | Clean | ☐ |

### Phase 6 — Each fund's money in its own account

Starts only after Q3 is answered and R2 says yes or no. If R2 says no, 6.2 is
dropped and 6.3 becomes the product.

| Id | Model | Depends | Package | Done when | Status |
|---|---|---|---|---|---|
| 6.0 | Opus | R2, Q3, 4.5 | Spec `docs/spec-fund-routing.md`: fund → account mapping screen, the daily routing rule in cents (what each account is owed from settled payments, less refunds and returns, never more than the Stripe balance), holdback for ACH not yet settled, what happens on a failed payout | Committed | ☐ |
| 6.1 | Opus | 6.0 | `core/shared/funds/routing.ts` (pure): from settled allocations, refunds and earlier payouts to one amount per account. Tests for refunds after payout, a closed fund, an unmapped fund (goes to the default account and is reported) | Sum of the planned payouts equals the available balance to the cent | ☐ |
| 6.2 | Sonnet | 6.1 | Routed payouts: a guided step to add the second account in the Express dashboard, the switch to manual payouts, the daily job, payout rows per account, failure notices. Test mode only until Peter turns it on for a community | In test mode, a payment with an Operating line and a Reserve line produces two payouts of the right amounts | ☐ |
| 6.3 | Sonnet | 6.1 | **Guided sweep** for communities without routed payouts: "Move $640 from Operating to Reserve savings" with the payments behind the number, Mark as Moved, and the bank feed confirming the pair | The owed figure returns to zero when the pair is matched | ☐ |
| 6.4 | Sonnet | 6.2 or 6.3 | Owner view: each fund card says where its money is kept and when it last arrived | Shown on the demo | ☐ |
| 6.5 | Opus | all | Review; the books check gains "payouts per account = what its funds collected" | Clean | ☐ |

### Phase 7 — Payment plans (Q7)

| Id | Model | Depends | Package | Done when | Status |
|---|---|---|---|---|---|
| 7.0 | Opus | Phase 4 | Spec `docs/spec-payment-plans.md`; schema script (dry run) for `payment_plans` | Committed; **stop for Peter to apply** | ☐ |
| 7.1 | Sonnet | 7.0 | Pure plan module; owner asks from an overdue bill; the board approves through money approvals; installments replace the due dates; late fees pause while the plan is kept and resume on a missed installment | Tests for kept, missed and paid-off plans | ☐ |
| 7.2 | Sonnet | 7.1 | Owner and board screens; autopay can carry the plan | Walked in the browser | ☐ |
| 7.3 | Opus | all | Review | Clean | ☐ |

### Phase 8 — Close

| Id | Model | Package | Done when | Status |
|---|---|---|---|---|
| 8.1 | Sonnet | Test-community seed (1.11) and demo seed cover a split dues schedule, an assessment, autopay, a pay link, a pending ACH, a returned payment and a routed or swept reserve amount | Seed dry run shown; run on Peter's word | ☐ |
| 8.2 | Haiku | Docs: mark stale lines in plan-payhoa-parity §1 and plan-funds-and-ar's header, update billing-cron.md, reminders.md and connect-activation-runbook paths, add the release note | Docs agree with the code | ☐ |
| 8.3 | Opus | Full suite, typecheck, lint, audits, `check:phone`, `check:books` on both demo communities; role walk of every money screen | All green; this file's status set to closed with a Shipped section | ☐ |

---

## 6. Order and what can run together

    Phase 0 ──► Phase 1 ──► Phase 2 ──► Phase 3 ──► Phase 5
                   │                                  ▲
                   └──────► Phase 4 ──────────────────┤
                               └──► Phase 6 ──► Phase 7 ──► Phase 8

Packages run **one writer at a time** in the main checkout. Phases 2 and 4
touch different screens but share the quote, the record sheet and the nav
registry, so they are run in sequence, Phase 2 first: owners paying is the
product.

Read-only packages (S0, R1, R2, the spec packages) may run beside a writer.

### Waiting on the site update (Peter, 2026-12-11)

A separate plan is updating the site to follow the new home page. The owner's
pay sheet lives in `app/components/Home/` and the home plans define new sheet
and tile primitives, so the screens in this plan are built once, on top of that
work, not before it.

- **Run now:** Phase 0 and Phase 1. Phase 1 is server and shared code, plus
  light edits to three existing screens (1.3 the pay sheet's return link and
  success state, 1.6 the late-fee settings form, 1.7 the Money hub numbers).
  Keep those edits small: fix behaviour, do not restyle.
- **Then stop.** The conductor ends its run after package 1.9 and reports.
- **Held:** Phase 2 through Phase 8. When the site update is committed, the
  Phase 2 spec (2.0) starts by reading what it changed and builds on its
  primitives.
- **If the site update is running at the same time**, this plan's conductor
  works in its own worktree on branch `payments-easy`, merges `main` into it
  before every package, and merges back into `main` after 1.9 on Peter's word.
  If the main checkout is quiet, it commits to local `main` as §7 says.

---

## 7. How to run this plan: conductor and nested sessions

The parent session is the **conductor**. It writes no feature code. It starts
one nested session per package, checks what comes back, and updates the status
columns here.

### Models

| Model | Used for |
|---|---|
| **Haiku** | Surveys, official-doc lookups, doc edits, type regeneration |
| **Sonnet** | Default for every build package |
| **Opus** | The conductor; specs; money-path logic (quote, webhook, routing, books check, pay token); each phase's review |
| **Fable** | Only after Opus has failed the same package twice. The conductor says so in the status column and tells Peter before starting it |

### Rules

1. **Run to the end.** Start the next package as soon as the last one checks
   out. Do not ask between packages. Handle stalls and restarts yourself.
2. **Stop only for:** the §4 answers (once, in Phase 0), a schema or Directus
   permission apply (packages 1.2, 4.1, 7.0 and any other the specs add),
   turning on anything in Stripe live mode, a design call a spec raises with no
   recommendation, and a Fable escalation. While stopped on one, keep running
   every package that does not depend on it.
3. **Spec first, per phase**, written from the code as it is. The spec's build
   order replaces the phase's table once committed.
4. **One package, one fresh session.** Never fork the conductor's conversation
   into a worker. The brief names the package id, the spec section, the files
   in scope, the checks to run and the done-when line. Do not paste spec text.
5. **Workers report in ten lines or fewer:** what changed, the commands run
   and their results, anything left undone.
6. **Verify, do not trust.** For each package: `git diff --stat`, the
   package's tests, and the files the done-when line names. For anything with a
   screen, the worker walks it in the browser preview and says what it saw.
7. **Checks sized to the change.** Per package: its own tests and lint on the
   touched files, plus `pnpm audit:all` (the pre-commit hook runs it). The full
   suite and typecheck run once, in each phase's review package.
8. **Commit to local `main`, never push.** One commit per package. The working
   tree has unrelated untracked files (`docs/home-mockups-*.html`,
   `docs/plan-home-*.md`): never stage, move or delete them.
9. **Schema scripts** are idempotent, shown as a dry run, and applied only on
   Peter's word for that script. New collections carry `organization`, have no
   Directus policy, and join `core/shared/export/collections.ts` in the same
   package. Hand-write the types; `pnpm generate:types` must match after the
   apply. Reads that name a new field are gated until it exists.
10. **Stripe is test mode throughout.** No live-mode call, no change to a real
    connected account's payout schedule. From package 1.11 on, every browser
    walk in this plan is done as the seeded test users on the test community,
    with real test payments, not by reading the screen.
11. **Every org is test data.** No migration or backfill plan is needed.

### Standing constraints for every worker brief

- Never edit `app/components/ui`; wrap shadcn in a project component.
- Follow `docs/ux-standards.md`; never raise an audit baseline.
- Creates through the app token are authored as the token's user; set the real
  author in a second write.
- Directus reads serialize: cut the read count (`readItemsBatch`), do not just
  parallelize.
- Role check, then `requireModule`, then `requireNoAccountingLead` on every
  money write; refuse mirrored charges.
- A new MAJOR.MINOR needs an entry in `core/shared/app/release-notes.ts`.
- Never read `node_modules/`, `.nuxt/`, `.output/`, `dist/`,
  `.claude/worktrees/` or lockfiles.
- The `directus-hoaconnect` MCP server may not be running. Schema work goes
  through the repo's scripts, not through it.

---

## 8. How we know it is right (accuracy)

- **The quote is the only source of an amount.** The pay sheet, the pay link,
  autopay and the record sheet all price through `quote.ts`.
- **The books check** (1.8) runs in each phase's review, in CI against
  fixtures, and on the board's Reports page. It grows a rule with each phase:
  fees (1), ledger (2), pay links (3), bulk and refunds (4), opening balances
  (5), payouts per account (6), plans (7).
- **Replay tests** for every webhook event added, in the style of
  `tests/server/stripe-webhook-replay.test.ts`.
- **Three numbers must agree** on any day for any household: the owner's
  ledger, the statement PDF and the aging report.

## 9. How we know it is easy

Each review package times these on the demo community at 375px and records the
tap count in the Shipped section. Targets:

| Task | Target |
|---|---|
| Owner pays everything due, signed in, saved bank | 2 taps |
| Owner pays from a letter, no account | Scan, 1 tap, bank or card details, 1 tap |
| Owner turns on autopay after paying | 2 taps |
| Treasurer sets up split dues for the whole community | One sheet, 5 steps, preview before save |
| Treasurer records a cheque seen at the bank | 2 taps |
| Treasurer answers "who has not paid this month?" | 0 taps: it is the first screen |

---

## 10. Decided

(The conductor records Peter's §4 answers here, dated.)

1. **The owner pays the fee by default; each community can switch to absorbing
   it** (Peter, 2026-12-11). The switch is in Setup › Payments. With the owner
   paying, the association receives 100% of the dues. Bank payment carries a
   small flat fee and card a percentage, so owners are steered to bank. A free
   way to pay (a mailed cheque) always remains. Still open, under Q2: the
   amounts and the platform's share, with the bank share flat or capped.
   Package R1 checks card-network and state surcharge rules before 1.2 builds
   it; where a card type may not be surcharged, the community absorbs that fee.

9. **Test mode per community, with test users who can pay** (Peter,
   2026-12-11). The test organization runs Stripe in test mode whatever the
   rest of the platform does, so the whole system can be demonstrated and
   tried: a signed-in test owner pays by test card and test bank, turns on
   autopay and uses a pay link; a test treasurer and a test manager work the
   other side. Built in packages 1.10 and 1.11. The open public demo, which
   anonymous visitors can enter, keeps refusing payments for now (my
   recommendation, not yet confirmed by Peter): opening it invites abuse of the
   test account even though no money moves.

## 11. Kickoff prompt for the conductor

Open a new session in this repo, set its model to Opus, then paste (this runs
Phase 0 and Phase 1 only; a second prompt below resumes after the site update):

```text
Run docs/plan-payments-easy.md as conductor. Read §3, §5, §6 and §7 first and follow the conductor rules exactly. Check git status first: if another session has work in the main checkout, use the payments-easy worktree as §6 says. Start Phase 0 now: S0 and R1 on Haiku and R2 on Sonnet, each in its own fresh nested session, and put the open §4 questions to me in one message (Q1 and Q9 are already decided in §10). When I have answered, record the answers in §10 and run Phase 1 to the end in fresh nested sessions on the model each package names, one writer at a time. Stop after package 1.9 and report: Phase 2 onward waits for the site update. Do not use Fable unless the escalation rule is met, and tell me first. Commit locally, never push, keep Stripe in test mode, and stop only for what §7 rule 2 lists.
```

After the site update is committed, resume with:

```text
Resume docs/plan-payments-easy.md as conductor from Phase 2. The site update is committed: remove the hold note at the top and in §6, have package 2.0 read what the site update changed before writing its spec, then run Phase 2 through Phase 8 to the end under the §7 rules.
```

## 12. Research findings

(R1 and R2 write here.)
