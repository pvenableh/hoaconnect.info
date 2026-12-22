# Plan — Payments that are easy and exact (better than PayHOA)

> Drafted 2026-12-11 on `main` at `c4de6849`. Status: **closed (2026-12-14, package 8.3).** Every package is
> committed and merged; what shipped is in §15, with the operator steps still open.
> Written to be run by a **conductor session** that hands each package to a
> nested session on a non-Fable model (§7). Kickoff prompt in §11.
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
- A check that shows up in the bank feed becomes a recorded payment in two taps.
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

### Checked 2026-12-11 (S0)

Checked on `main` at cf45e94d (read-only; the plan's line numbers were hints and are corrected below). "Still true" means the claim holds as written; "partly" means the mechanism is real but the wording overstates or points at the wrong place.

**Defects**

| # | Verdict | Current evidence (file:line) |
|---|---|---|
| D1 | Still true | The amount is taken from the body: `paymentintent.post.ts:16` (schema) and `:164` (`amount: validatedData.amount`). The only charge check (`:117-131`) confirms that the named `payment_requests` row exists for this member and org; it never compares the amount to what is still owed. With no `paymentRequestId` there is no check at all. |
| D2 | Still true | Fee is added in the browser: `app/components/Payment/Methods.vue:127-131` (`stripeFee` = 2.9% + $0.30, hard-coded), total at `:133-144`, and `:transaction :amount="total"` goes to `StripeCard` (`Methods.vue:57-66`). Webhook books the whole intent: `core/server/api/stripe/webhook.post.ts:338` (`amountCents: paymentIntent.amount`). Excess becomes a credit: `core/shared/funds/allocate.ts:123-132` (`allocatePayment`, credit line at `:130`). |
| D3 | Partly true | Stale legacy path: `app/components/Home/PaySheet.vue:82` (`return-url="/payments?payment_success=true"`) is still there. The throw is narrower than stated: `app/components/Payment/StripeCard.vue:319` (`new URL(defaultReturnUrl.value)`) runs only in the no-redirect branch (succeeded/processing without a redirect, `:316-324`). `defaultReturnUrl` is `:150-151`. |
| D4 | Still true | `StripeCard.vue:183-202` (`createPaymentIntent`, no idempotency key; grep for `idempotenc` finds none in the payment path). It runs on every mount, `StripeCard.vue:354`. `Methods.vue:53-78` uses `v-if` / `v-else-if` with keyed `PaymentStripeCard`, so each tab switch remounts and creates a new intent. |
| D5 | Still true | Webhook switch (`webhook.post.ts:115-175`) handles `payment_intent.succeeded`, `payment_failed`, `canceled` only: no `payment_intent.processing`, no `charge.dispute.*` (grep). `handlePaymentIntentFailed` (`:385-409`) writes one `payment_transactions` row with status failed and nothing else. `core/server/utils/payment-notify.ts` notifies on received payments only (`:33`, `notifyPaymentReceived`), and its only caller is `webhook.post.ts:367`. |
| D6 | Still true (line corrected) | `core/shared/billing/engine.ts:509-523` (`autopayRunsFor`): a method runs only when `day === today.d` (`:519`, clamped to month end), so a failed attempt is not retried until next autopay day. Open charges are all included regardless of due date (`:503-505` doc comment, "a generated charge is a bill, regardless of its due date"). |
| D7 | Still true (lines corrected) | Form default grace 15: `app/components/Settings/PaymentSettingsForm.vue:133` (placeholder) and `:211`, `:230`, `:247`. Worker default 0: `scripts/billing-worker.ts:425` (`org.payment_grace_period_days ?? 0`), `:460`. No late-fee kind, repeat or cap field in the form (grep for `cap`/`repeat`/`kind` in the form finds nothing). The plan's `PaymentSettingsForm.vue:92` is the Late Fee card heading, not the default. |
| D8 | Partly true (line corrected) | "Collected" is `app/pages/[slug]/admin/payments/index.vue:115-117` (`totalCollected`, all-time `sum(amount_paid)`), shown at `:295` and `:339`. The activity feed (`:141`) includes only requests with `paid_at`, so partial payments and credit are not in it. |
| D9 | Still true (lines corrected) | Dues split: `core/shared/billing/engine.ts:357` (`splitCents`, ownership_pct weights) used at `:415-416`. Assessments: `core/server/utils/fund-assessments.ts:90-118`. There, `ownership_pct` weighs units by `voting_weight` (`:118`, `percentageInterest`), not by ownership %, and `rate: null` at `:117`. Per-unit rate hard-coded: `scripts/billing-worker.ts:859` (`unit_rate: 1`) and `engine.ts:425` (`Number(l.unit_rate ?? 1)`). |
| D10 | Partly true | The two stored-but-unread fields are still true: `default_monthly_dues` and `payment_instructions` are written in `app/components/Settings/PaymentSettingsForm.vue:207-262`, typed in `core/types/directus.ts:2046,2050`, and read nowhere else in app, core or scripts (tests only, `tests/server/public-org-fields.test.ts:73,78`). The pointer `webhook.post.ts:238` is no longer wrong: the comment describes `metadata.charge_ids`, which `scripts/billing-worker.ts:562` does send and `webhook.post.ts` does read. It overstates for the owner's "Pay" button: no file under `app/` sends `charge_ids`. `core/shared/finance/levels.ts:75` says "autopay": the worker exists, but no owner-facing autopay sign-up screen (see Missing). |

**Summary:** 7 still true (D1, D2, D4, D5, D6, D7, D9), 3 partly (D3, D8, D10), 0 no longer true.

**"Missing" (§2)**

Owner

| Item | Verdict | Proof |
|---|---|---|
| Autopay sign-up | Partly present | Server route `core/server/api/stripe/connect/setup-intent.post.ts`; worker `scripts/billing-worker.ts`. No caller of `setup-intent` under `app/`. No screen: `app/pages/[slug]/payments/[id].vue` only displays an autopay payment (`:10`, `:311`). |
| Pay several charges at once | Partly present (server only) | `webhook.post.ts` parses `charge_ids`; `allocate.ts` splits. The app's pay sheet sends one `paymentRequestId` (`PaySheet.vue`, `paymentintent.post.ts:117`). |
| Saved methods | Partly present | `paymentintent.post.ts` accepts `customer`/`saveCard`; `setup-intent.post.ts` exists; no UI caller under `app/`. |
| Chosen amount | Absent | `PaySheet.vue` takes the charge's amount; no custom-amount input found. |
| Wallets | Absent | No wallet code for owners found. |
| Running ledger on screen | Partly present, not fully inspected | `core/shared/ledger/entries.ts` and `core/shared/ledger/events.ts` exist. I did not confirm an owner-facing running ledger screen. |
| Receipt PDF | Partly present | `app/pages/payment/confirmation.vue:42-46` links to a receipt (Stripe's "View Receipt"). No PDF generation found. |
| Notice when a charge is posted | Absent for charges; received-payment notice present | `core/server/utils/payment-notify.ts:33` (received only). |
| Pay without signing in | Absent | `paymentintent.post.ts:61-96` requires the caller and binds the charge to the caller's member id. |

Manager

| Item | Verdict | Proof |
|---|---|---|
| Community-wide dues schedule | Partly present (one member only) | `app/components/Payment/ChargeForm.vue:57,79` requires `memberId` for a `payment_schedules` row. |
| Dues split across funds | Absent | No match for a fund-split feature. |
| Bulk charges | Absent | No bulk-charge code. (`BulkAddSheet` is units, `ImportSheet` is members.) |
| Fines as charges | Not found | No fine-charge kind found by search. Not exhaustively checked in `app/components/Receivables/`. |
| Manual credit | Absent | No manual-credit creation found. Automatic member credit exists (`allocate.ts:130`). |
| In-app refund | Partly present | Ops only: `app/components/Ops/RefundDialog.vue`, `core/server/api/ops/charges/[id]/refund.post.ts`. Community admins can reverse a payment (`app/components/Receivables/ReversePaymentSheet.vue`), which is not a Stripe refund. |
| Bulk statements | Partly present | `app/components/Receivables/StatementsTab.vue` (header): one statement per unit or household per period, not bulk. |
| "Collected this month" and collection rate | Absent | `payments/index.vue:115-117` is all-time; no rate. |
| Send a reminder now | Not found | `app/components/Settings/RemindersSettingsForm.vue` covers automatic reminders. No "send now" action found. |
| Per-unit opening balances | Partly present (not per unit) | "opening balance" appears in `Settings/PaymentSettingsForm.vue`, `Funds/FundSheet.vue`, `Finance/MissingRecords.vue`, `Payment/FinancialsReport.vue`. Not inspected in detail. |
| Stripe payouts stored or matched | Absent (stored); bank matching exists | `webhook.post.ts` payout handler (~`:760-772`) only `console.log`s. Bank deposit matching: `core/server/api/org/bank/matches/deposit.post.ts`. |
| Bank row becomes a payment | Partly present | `deposit.post.ts` matches a bank row to a closed deposit; it does not create a payment. |
| Payment plans | Absent | No payment-plan code found. |

Routing

- `bank_accounts.fund`: present. `core/types/directus.ts`, `core/server/bank/sync.ts:249` (new account reads as Operating), `core/server/utils/bank.ts:200,235`.
- "Operating owes Reserve": present. `app/components/pages/SettingsFundsPage.vue:87,122`, `core/server/api/org/funds/index.get.ts:6,15` (`dueToFunds`).
- Money is not routed: one destination per org, `paymentintent.post.ts:196-206` (`stripe_connect_account_id`, one connected account). Partly true as stated.

**Import and onboarding code (units, residents, PAY HOA)**

No spreadsheet parser (`xlsx`, `papaparse`, `exceljs`) is in `package.json`. No PAY HOA template reader exists. The matches for "payhoa" are docs and comments only (e.g. `scripts/create-billing-engine.ts:2`).

- `app/components/Members/ImportSheet.vue` (`:123` accepts `.csv,.tsv,.txt`): bulk invite from pasted rows or a CSV (name, email, unit, owner/tenant), with preview, then one request. Closest existing "residents file" import.
- `core/shared/members/bulk-members.ts`: parses pasted rows or CSV (tab or comma, quoted cells, header row) and validates them; shared by the sheet and the server.
- `core/server/api/hoa/invite-members.post.ts`: issues invitations for those rows (`issueInvitations`). It does not write `hoa_members` rows directly.
- `app/components/units/BulkAddSheet.vue` + `core/shared/units/bulk-units.ts` + `core/server/api/hoa/units/bulk-create.post.ts`: units from a floors/numbering pattern or pasted rows. Paste only, no file upload.
- `core/server/api/hoa/units/create.post.ts`: single unit.
- `core/shared/members/onboarding.ts`: portal onboarding state (has account / invited / not invited). Reads only; no import.
- `scripts/migrate-parking-spots.ts`: reads a CSV or JSON file of `vehicle, spot` (`readFileSync`), for parking spaces, not units or residents. Its header says `pnpm migrate:1033` writes `logs/1033-parking-spots.csv`.
- `scripts/migrate-1033.ts` and `scripts/migrate-1033/*.ts`: one-off 1033 Lenox migration; grep for `readFile`/`readFileSync` found no residents or units file read in them. Not read in full.
- `core/shared/transition/*`: grep for file reads found none.
- CSV output only (not import): `core/shared/export/csv.ts`, `app/pages/your-data.vue`, `core/server/api/org/receivables/aging.get.ts`.

**Corrections (for the plan)**

1. D1: add that the server checks the charge's existence only (`paymentintent.post.ts:117-131`), not its amount.
2. D3: the throw happens only in the no-redirect branch (`StripeCard.vue:316-324`), not on every card payment.
3. D4: the cause is `Methods.vue:53-78` remounting `StripeCard` on tab switch.
4. D6: `engine.ts:509-523`, not `503-523`.
5. D7: default 15 is `PaymentSettingsForm.vue:211`; worker default `billing-worker.ts:425`. Not line 92.
6. D8: `index.vue:115-117`, not `110-117`.
7. D9: assessments weigh `ownership_pct` by `voting_weight` (`fund-assessments.ts:118`). Add `engine.ts:415-416` and `:425` for dues.
8. D10: `webhook.post.ts:238` now describes real behaviour (`charge_ids`, sent by the worker at `billing-worker.ts:562`); the wrong part is the owner "Pay" button, which sends no `charge_ids`. `levels.ts:75` mentions autopay, which has no owner screen.
9. Missing "Pay several charges" and "Saved methods": server routes exist, no UI. Mark as partly present, not absent.
10. Missing "Bulk statements": `StatementsTab.vue` exists (one statement at a time). Mark partly present.
11. Missing "Stripe payouts stored": the payout webhook only logs. Mark absent.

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
| S0 | Haiku | Re-check §2 against the code; list any import or onboarding code that already reads a units file | A dated "Checked" note under §2; changed lines corrected || ☑ |
| R1 | Haiku | Card surcharge and convenience-fee rules (Visa, Mastercard, US states), NACHA notice rules for recurring debits of changing amounts. Official sources only | Findings in §12 with links; "unconfirmed" where not stated officially || ☑ |
| R2 | Sonnet | Stripe, test mode only: manual payouts with `destination` on an Express account with two external accounts; whether direct and destination charges can both feed it; balance-by-source reporting; Financial Connections balance check for ACH; wallet domain registration on Connect | A yes/no per item in §12 with the calls used. No live-mode call || ☑ |
| Q | Conductor | Put §4 to Peter in one message | Answers recorded in §10 | ☑ |

### Phase 1 — Exact (fix the money path)

Spec: [`docs/spec-payments-exact.md`](spec-payments-exact.md). Its §11 build
order replaces this phase's table (rule 3, §7): files in scope, tests and
done-when are there. Decisions D-A to D-G in its §10 are adopted on their
recommendations. One schema script (1.2's, carrying 1.10's field), one apply.

| # | Id | Model | Package | Status |
|---|---|---|---|---|
| 0 | 1.0 | Opus | Spec | ☑ |
| 1 | 1.1 | Opus | Quote and server pricing (D1) | ☑ `ea346f73` |
| 2 | 1.2 | Sonnet | Fee fields, webhook, receipt, "Who pays the fee" (D2); schema dry run | ☑ `bcd62cc1`; applied 2026-12-11 |
| 3 | 1.10 | Opus | Test mode per community; joins 1.2's apply | ☑ `cc567f7d`; applied 2026-12-11 |
| 4 | 1.3 | Sonnet | Pay sheet plumbing (D3, D4) | ☑ `26ef0944`; walked: card and bank test payments |
| 5 | 1.4 | Opus | Pending, failed, returned, disputed (D5) | ☑ `5446b0ea` |
| 6 | 1.5 | Sonnet | Autopay timing and notices (D6) | ☑ `381d56c1`; worker dry run clean, live autopay path first exercised in 1.11 |
| 7 | 1.6 | Sonnet | Late-fee settings, stale fields (D7, D10) | ☑ `e304a933`; walked, save not exercised |
| 8 | 1.7 | Sonnet | Money hub numbers (D8) | ☑ `d4b66a03`; walked on demo |
| 9 | 1.11 | Sonnet | Test users and reset | ☑ `2b20c94a`; walked card, bank, pending, autopay run; late-fee save 403 (below) |
| 10 | 1.8 | Opus | Books check | ☑ `7c8ba1b7`; green on demo, demo-classic, payments-test |
| 11 | 1.9 | Opus | Phase review | ☑ `f10b1667`; walked card and bank (pending → succeeded); books green on demo, demo-classic, payments-test; permission script applied on Peter's word 2026-12-11 |

Notes for 1.9 (conductor):
- `add-payment-fee-fields` applied on Peter's word, 2026-12-11; types regenerated and typecheck clean.
  `PAYMENT_FEE_FIELDS=1` is set in the worktree's `.env` only; 1.9 removes the gate now that the fields exist (or production needs the flag).
- `restrict-feature-locks-writes` re-checked: `payments_test_mode` is not writable by HOA Admin. It does **not** cover
  `convenience_fee_bank_cents` and `convenience_fee_card_bps`, which the spec says only the operator writes: 1.9 adds
  them to that script (a permission apply for Peter).
- From 1.4: an ACH return arriving as `charge.refunded` is not handled (only `charge.failed` on a booked payment counts as a
  return); confirm in Stripe's docs which event an ACH return sends. Two racing `succeeded` deliveries on one pending row can
  both book unless `FUNDS_DEDUPE_KEYS=1` is on: decide whether that flag is on everywhere or the guard needs no flag.
- From 1.5: the ceiling applies per run, but §10 item 5 says a **monthly** ceiling: make it a calendar-month total.
  No email to the owner on the first autopay failure (only on the stop after the retry): §10 item 5 and 1.4 want one.
  A notice counts as sent only when the email goes out, so autopay never runs without a SendGrid key: 1.11 needs a test
  email path for its autopay walk. The worker's send/run path has no tests: 1.9 adds them.
- From 1.6: the late-fee form's save to Directus was not walked (demo data left alone): 1.11 saves it on the test
  community. The pay sheet's no-fee line shows only when there is a fee.
- From 1.7: "Income vs expenses (all time)" and the Charges tab's Paid bar still sum all-time `amount_paid`. Pending and
  failed rows in the activity feed and the Collected dialog were not seen on screen: 1.11's walk covers them.
- From 1.11: **the late-fee/payment settings save returns 403 for HOA Admin**, because the form sends
  `convenience_fee_payer`, which that role cannot write. Must be fixed before `payments-easy` merges to `main`. 1.9 writes
  one permission script (dry run) that grants HOA Admin `convenience_fee_payer` and closes
  `convenience_fee_bank_cents`/`convenience_fee_card_bps` to it: one apply for Peter.
  Also: the worker reminds an owner about a charge whose bank payment is on its way; the Payouts panel says "Not
  connected" for the seeded test account; the Reset route ran only in unit tests (no operator sign-in), the seed's
  `--apply` reset path was used instead. Test sign-ins are in the gitignored `.env.test-users` of 1.11's worktree;
  re-running the seed makes new ones.
- From 1.8: the Books check panel was not seen on screen (no board sign-in in the browser). `transition-test` fails rules
  1–2 on one pre-allocation `manual_…` payment ($450.25): old data, `pnpm backfill:allocations --org <id>` fixes it.
  payments-test was empty when checked: re-run `check:books` after 1.9's walk with payments in it.

1.9 findings (review of every Phase 1 money path, 2026-12-11):
- **Fixed** — `PAYMENT_FEE_FIELDS` gate removed everywhere (fee fields and `payments_test_mode`/`livemode` always read).
- **Fixed** — ACH return: Stripe's docs (ACH Direct Debit, "Transaction failures") say a failure after `succeeded` comes
  as a **dispute** with reason `insufficient_funds`, `incorrect_account_details` or `bank_cannot_process`, not
  `charge.refunded`. `handleDispute` now treats those on a bank payment as a return (unbooks, returned-payment fee);
  card disputes are unchanged. The event sequence beyond the reason was not seen live.
- **Fixed** — pending → succeeded guard: two racing deliveries now book once without `FUNDS_DEDUPE_KEYS` (the booking
  re-reads its own rows and forces dedupe keys); a failed (declined) row is retried and booked on a later success, a
  returned row is never booked again.
- **Fixed** — autopay ceiling is a calendar-month total; first failure emails the owner (`failed_retry` notice); the
  worker's run/send path moved to `scripts/lib/autopay-pass.ts` with tests.
- **Fixed** — no reminder (worker or reminder tick) and no new quote (409 `on_its_way`) for a charge with a bank payment on its way.
- **Fixed** — Payouts "Not connected": the seed wrote `connect_onboarding_status: "complete"`, not a valid value; now `"active"`.
- **Fixed** (reviewer) — summary and the test-mode wall treat a null `livemode` as the community's mode; run-day
  late fee no longer charged on held charges; a pay intent with no charges is refused (it booked credit on the platform
  account); books rule 8 cap includes the absorbed fee; the intent idempotency key covers save-card/email/description.
- **Permission script** — `scripts/restrict-feature-locks-writes.ts` is now dry run by default: HOA Admin update row
  #98 gains `convenience_fee_payer` (76 → 77 fields); `convenience_fee_bank_cents`, `convenience_fee_card_bps`,
  `payments_test_mode` stay closed (#98 and #148). One apply for Peter; the Payment Settings save is 403 until then.
- **Listed** — "Income vs expenses (all time)" and the Charges tab's Paid bar still sum all-time `amount_paid` (Phase 2).
- **Listed** — `transition-test`'s pre-allocation $450.25 payment fails rules 1–2; `pnpm backfill:allocations --org <id>`.
- **Listed** — re-pricing trusts the client's `paymentMethodId` for card funding (debit/prepaid); needs a server-side
  confirm or a funding check in the webhook.
- **Listed** — an identical partial payment within 10 minutes returns the earlier intent (Phase 2 partial payments).
- **Listed** — an autopay notice that can't be emailed is never stamped, so the charge waits forever with no staff alert.
- **Listed** — the Reg E "amount changed" check compares subtotals, not fee-inclusive totals.
- **Listed** — `returned_payment_fee` has no settings field and HOA Admin can't write it.
- **Listed** — manual bank entry (microdeposits) leaves the pay sheet on "Pay" with only a console error
  ("Additional verification required"); the owner sees nothing. The walk verified it with Stripe's test amounts by CLI.
- **Listed** — `pnpm lint` fails on the warning cap (252 > 148); one is in a touched file (unused `subscriptionId`,
  `webhook.post.ts`, older than 1.9), the rest in untouched files.
- **Not walked** — the admin views (Books check panel, Payment Settings save, Payouts panel) in the browser: the
  admin's test sign-in could not be read in this session. Checked instead: `check:books` green, the seeded status is
  `active`, the dry run shows the 403's cause.

### Phase 2 — The owner's money screen

Spec: `docs/spec-payments-owner.md` (Opus), with a phone-width mockup of the
page and the pay sheet in the spec.

| Id | Model | Depends | Package | Done when | Status |
|---|---|---|---|---|---|
| 2.0 | Opus | Phase 1 | Spec and mockup | Committed | ☑ `987de94a`. The spec's §13 build order replaces 2.1–2.6 below (2.2 split into 2.2a on Opus and 2.2b; schema stop in 2.3). Building waits for W12.5 |
| 2.1 | Sonnet | 2.0 | **One bill, one Pay.** The pay sheet lists what is due, grouped as bills with a line per fund, everything due ticked; "Pay $X" follows the ticks; "Pay a different amount" applies oldest first and says what it will cover. Multi-unit owners see a unit heading per group | An owner with dues, a reserve line and an assessment pays all three in one payment and the receipt shows three lines | ☐ |
| 2.2 | Sonnet | 2.1 | Saved methods (bank first), "Use this next time" on by default; Apple Pay and Google Pay where R2 allows; ACH shown as the no-fee choice | Second payment takes two taps | ☐ |
| 2.3 | Sonnet | 2.2, 1.5 | **Autopay card** on the payments page and offered once after a successful payment: method, scope, ceiling, next run with its amount; off in one tap. Signing up and every run write to the owner's history | Sign up, run through the worker in test mode, turn off | ☐ |
| 2.4 | Sonnet | 2.0 | **My account**: a running ledger on screen (charge, payment, credit, fee waived, balance), filters for unit, fund and year; statement for any year; a server-made receipt PDF per payment; a year-end statement | Ledger's closing balance equals the statement's and the books check's | ☐ |
| 2.5 | Sonnet | 2.0 | Notices by email and push, in the community's branding: a charge was posted (with a Pay button), payment received (with the split), on its way, failed, autopay in three days. Each can be turned off by the owner except failure | Each arrives in the test inbox; wording follows button-type-case-system | ☐ |
| 2.7 | Sonnet | 2.4 | **Three balance lines** (§13 F). The owner's balance reads as: what is posted, payments on their way, and money received but not yet applied. While QuickBooks leads, the first line says "as of" the last sync. Ask the HOA answers a balance question from the same route, with the same three lines and the same date | The page, the statement and an Ask the HOA answer give the same three numbers | ☐ |
| 2.8 | Opus | 2.2a | **Pay ahead** (Peter, 2026-12-12). The pay sheet offers "Pay ahead: 3, 6 or 12 months" for a member's recurring dues. The months are the member's real future dues charges, made from their own schedules and split by fund exactly as the worker would make them, under the worker's own keys so it never makes them twice; they post only when the payment books, so an abandoned or failed payment leaves nothing behind. No late fee, interest or "new bill" notice on them; autopay skips them because they are paid. Never past a schedule's end date, never while QuickBooks leads or for a Records-level community. If the board changes the dues later, months already paid stay paid; billing the difference is the board's call (a charge, not automatic). The package writes its section into `docs/spec-payments-owner.md` before building | A 12-month bank payment posts twelve months by fund at one $3 fee; the next worker run makes none of them again; an abandoned payment posts nothing; books check green | ☐ |
| 2.6 | Opus | all | Review; browser walk as owner, multi-unit owner, representative and tenant, light and dark, 375px and 1280px; route-specific checks | Clean | ☐ |

Phase 2 status (the spec's §13 build order replaces the table above):

| Package | Status |
|---|---|
| 2.1 | ☑ `5fdc342b`, `cb0d0e03`. Walked as the test owner at 375 and 1280, light and dark; a $630 test-card payment booked three lines. Handed on: the in-app "payment received" notice lists the bills in one sentence, not a line each (2.5, `payment-notify.ts`); `charge_ids` metadata passes Stripe's 500-character limit above about 13 charges (2.2a); Stripe Link's "Bank $5 back" tab shows under Card (2.2b); the page re-reads at 1.5, 5 and 12 seconds after paying instead of waiting for the booking (2.6 reviews) |
| 2.2a | ☑ `88a20daf`, `8322dc1d` (Opus). Owner payments are direct charges on the connected account (D-1), booked through `planPayment` (D-60); `stripe_fee` is Stripe's cost alone, one test row restated; `charge_ids` split across metadata keys. Walked: card $550, bank $253 (application fee $0.98), saved card $125 through the route; books check 9/9. Handed on: the save switch (2.2b); `autopay-pass` still writes `charge_ids` as one key (2.3); wallet domains are not registered when a community verifies a custom domain, and the quote's `applicationFeeCents` still reports the old platform share (2.6). Walks need `stripe listen --api-key` with the platform test key, since the CLI's login is another account |
| 2.2b | ☑ `02378b68`. Saved bank and saved card pay in two taps; Remove; "Use this next time" on by default; microdeposits show "Check your bank"; Link off under Card. Walked at 375 and 1280, light and dark; books check 9/9. Handed on to 2.6: Google Pay not walked (the browser pane has no wallet: walk it in Chrome); Stripe's bank popup still offers "Save account with Link" |
| 2.3 | ☑ `6136d657`, `4e6e0875`, `3e876fc6`. Applied by Peter 2026-12-12 (`autopay_authorizations`, with `member_name` kept at signing); gate removed; walked on, off, on, off: two records, each closed. Monthly-limit wording, `text_version` 2; fee-inclusive compare; `charge_ids` split in `autopay-pass`. Found: a stale `directus-layout.json` made batched reads drop new fields for a minute after a server start, so **run `pnpm snapshot:layout` after every schema apply**. Handed on: an "Autopay" item in the header ⋯ (2.6); interest in dues-only autopay (4.9) |
| 2.4 | ☑ `e6541a0d`, merged with 2.3 in `00de11da`. My account (`/payments/account`), ledger and filters, period and year-end statements, receipt PDFs, books rule 10 (green on payments-test and demo). The owner walk was not done (the worker could not sign in): 2.7 walks My account. Design call, adopted by the conductor: the ledger and the statement count a charge from the day it posts, not its due day, so money paid ahead never shows as a negative balance (the walk saw −$375.00 for an owner owing $550 not yet due); built in 2.7 with the balance lines. Handed on: receipts read "Card ••4242" with no stored card for older test payments, and View Receipt on the pay sheet's done step (2.6); fully waiving a partly paid charge loses the paid part (older bug, 4.4b) |
| 2.7 | ☑ `30b48316`, amended as `1e102450` (Ask the HOA link layout). Walked after all with a pending $250 test bank payment: payments page, My account, Ask the HOA and statement PDF all read $550 posted, $250 on its way, $0 unapplied, $300 left; books 10/10. That payment never settles, so January dues for the owner's unit 201 stays "On its way" on payments-test. Held credit seen in unit tests only. Three balance lines on the payments page, My account, the statement PDF and Ask the HOA from one reader; charges count from the day they post (the two-unit owner reads $550 left to pay, not −$375); held credit reads "$X credit". Tests, lint, audits, `check:books` green; layout seen with stubbed data only. Merged with a fix to 2.2b's verify link (`3d54cbbe`, sheet-form gate). **Signed-in walks:** from 2.4 on, workers will not type the test owner's password, because sign-in goes to the shared Directus host, not a local or test host. Every signed-in owner walk of Phase 2 (2.4, 2.7, 2.8, 2.5) moves into 2.6, where Peter signs the test users in in the browser pane |
| 2.5 | ☑ `0df96928`. New-bill (skips `paid_ahead`), received (a line per bill), on its way, failed, verify-bank, autopay and year-end notices; blocked-autopay alert to the treasurer; four switches. `credit_issued` and `payment_refunded` left to 4.4. SendGrid accepted all eleven in sandbox mode, so nothing reached an inbox: real delivery and push are walked in 2.6. Before live: enable `payment_intent.requires_action` on the Stripe webhook; receipt and year-end email links show 401 to a signed-out reader (2.6 checks); a card declined at the sheet sends nothing; QuickBooks-led communities get no year-end notice |
| 2.6 | ☑ `65cc66f4`..`a5f1f4e5`, `17e15285` (Opus), merged. Fixed: the quote's `applicationFeeCents`; typecheck; one read after paying (new `booked` route) and View Receipt; custom domains registered for wallets; Autopay in ⋯; card names on receipts; email links send signed-out readers to sign in; two low security notes; the brought-forward bill title. Walked signed in as the test owner at 375 and 1280, light and dark: saved-Visa payment, receipt from the sheet and My account, autopay on and off, balance lines, an Ask the HOA balance answer, notices off and on. After merging `main`: full suite 10,590, typecheck clean, lint 67 of 67, audits green. Listed for Peter: turn off "Save account with Link" in the Stripe Dashboard; add `payment_intent.requires_action` to the webhook's events. Not testable: real email and push (example.com, SendGrid sandbox); no representative or tenant sign-ins. Ask answers show dates as "12 Dec 2026" (`main`'s shared `askDate`). Opening approvals need Payments or Expenses on, so a Funds-only community can't decide them (for 4.4) |
| 2.8 | ☑ `9d0ddca2` (Opus). Owner spec §2.9, D-90 to D-97; no schema. Months come from the worker's own engine and keys, travel in payment metadata, post only when the payment succeeds; one fee (12 months: $300 due + $3,600 ahead + $3.00). Refunds and returns leave the months unpaid on their own days. 25 new tests (webhook events delivered twice); worker dry run makes none again; books 10/10. Fix `22125bb3`: paid-ahead months join the payment's `charge_ids` (History listed each as its own row), and the pay sheet's line under Pay names the community (Peter). Walked live on payments-test with Peter signed in: 12 months ahead = March–December 2027 for two units, $3,750 + one $3 fee; nothing posted while the bank payment cleared, then 20 charges paid; worker dry run 0; books 10/10. Handed on: 2.5's new-bill notice skips `paid_ahead`; a representative cannot pay ahead for an owner (403) |

### Phase 3 — Pay from a letter or an email, no account

| Id | Model | Depends | Package | Done when | Status |
|---|---|---|---|---|---|
| 3.0 | Opus | Phase 2, Q4 | Spec `docs/spec-pay-link.md`: token shape (signed, per household, expiring, revocable), what the page may show, rate limits, what is logged | Committed | ☑ `ef6af24a`: `docs/spec-pay-link.md`, D-100 to D-122; its §12 build order replaces 3.1–3.4 (3.1 Opus, 3.5 Opus, 3.2, 3.3, 3.4). Schema stop in 3.1 (`scripts/add-pay-link-fields.ts`: `pay_links`, `stripe_webhook_events`). Operator steps for Peter in its §10: `PAY_LINK_SECRET`, a Vercel Firewall rule on `/api/pay/*` and `/p/*`, Radar defaults on the test account |
| 3.1 | Opus | 3.0 | Token module (pure, tested) and `GET/POST /api/pay/[token]`: reads the bill through the quote, creates the intent for that household only. Refuses demo, Records level, QuickBooks-led and switched-off communities | Tampered, expired and revoked tokens refused; no member data beyond unit label and lines | ☐ |
| 3.2 | Sonnet | 3.1 | Public page `/pay/[token]`: the bill, Pay, receipt by email, then "Create your account to turn on autopay" | Paid from a fresh browser with no session | ☑ `412cc8b9` (Sonnet), fast-forward into `payments-easy`. `/pay/[token]`, `/pay/invalid`, `/pay/expired` and `PayLinkPage.vue`; link mode in `Methods.vue` and `StripeCard.vue`; receipt and on-its-way emails from the webhook inside the 3.5 ledger (once per event), row counters, the signed-in email twin skipped; books rule 21; headers on `/pay/**` and `/p/**`. Route run on payments-test: GET $202.98 ticked, bank quote + $3.00, test intent $205.98 (cancelled), a changed total 409, an altered token 404. **Browser walk moved to 3.4** (Peter: no previews outside a review). Left: refusal screens cannot name the community or offer other ways to pay (3.1's answers carry neither); the card fee reads $0 until a card is entered, so the row may say "No fee" (3.4 checks). Conductor checks: full suite 11,534 in 745 files, typecheck clean, lint 67, books green on all but transition-test |
| 3.3 | Sonnet | 3.1 | The link in every charge and reminder email; a QR code and the short link on the statement PDF and the launch letter (Phase 5) | Scanned from a printed statement at phone width | ☑ `9def688d` (Sonnet), merged `beb55874`. The pay link in reminder, failed-payment, new-charge and statement emails and the billing worker's notices (`payCtasFor`); `pay-block.ts` and `drawPayBlock`: statement and year-end PDFs carry the QR and short code when money is owed (`uqr` added); copy and turn off links on the household sheet. Proof on payments-test: the statement's QR decoded to the issued link, the printed `/p/` code redirected to it, and a worker dry run's reminder (as of 2026-12-29) carried it. Differs from the spec: `issuePayLinks` takes no `directus` argument (§8.3, 5.3 reads it as built); My account downloads ask `payLink=1` so owners' statements get the block; representatives and residents keep `/payments`. **Scan walk and household sheet row moved to 3.4.** **Operator step done** (Peter, 2026-12-13): `PAY_LINK_SECRET` is in the GitHub Actions repository secrets, Vercel and the local `.env`. Conductor checks: full suite 11,576 in 749 files, typecheck clean, lint 67, books green on all but transition-test |
| 3.5 | Opus | 3.1 | **Webhook guards** (§13 G). Every Stripe event id is recorded and a second delivery is a no-op before any handler runs; an event from a connected account is refused unless `event.account` is the account of the community named in its metadata (every owner payment is a direct charge since Decided 10, so every dues event carries one) | Replay test per event type; a mismatched account is refused and logged | ☑ `14c4d685`, `64b6dd0d` (Opus), fast-forward into `payments-easy`. Every event claimed in `stripe_webhook_events` before any handler (second delivery answers `duplicate`; a claim under five minutes 409; stale or failed taken over); account guard refuses `account_mismatch` (logged, one support request per account and community), `unknown_org` and `platform_dues`; prune of rows over 180 days put in the support-uploads sweep (the spec named no cron); books rule 22 counts `pi_` payments since 2026-12-13. All 14 Stripe fixtures now carry `account`; replay blocks run with the same and a new event id; `stripe-webhook-guards.test.ts` covers 11 event types. Conductor checks: full suite 11,493 in 743 files, typecheck clean (needed a fix commit; run it alone with `NODE_OPTIONS=--max-old-space-size=8192`, it runs out of memory beside the suite), lint 67, books green on all but transition-test |
| 3.4 | Opus | all | Review, including the security review skill over the diff | Clean | ☑ `8dbf1857`..`2c71144c` (Opus), merged `f673886b`. **Phase 3 closed.** Fixed: refusal screens name the community and its other ways to pay (no household data); the receipt PDF names the home, not the owner; "No fee" wording in three cases (FL bans a card fee, so payments-test's card is $0); Stripe's fields open at once; a test that the pay-link secret stays server-only. The handed-on double-receipt risk is not real (stamped before sending). Spec §10 S1–S19 pass, each with a test; the security review found nothing at confidence 8+. Walked in a fresh browser with no session: card at 375 light and dark and 1280 dark ($202.98 booked, receipt sent), test bank at 375 light (on its way, then paid, receipt sent); the statement QR and typed short code open the page; Copy and Turn Off on the household sheet; `check:phone` at 375/768/1024/1440 light and dark. **Plan §9:** from a letter by card, scan + 1 tap + card details + 1 tap (2 taps); by bank, 1 tap plus Stripe's bank window (4 taps with the test bank). Follow-ups `48f43461`..`02cb2bc9`, merged `6e4f9fda`, fixed the low items: a reprice unsets dropped `charge_ids_N` keys; a reused link counts each send; only one retry takes over a failed ledger claim; a former member gets no invitation; statements carry the link only for staff who may record payments; opening the page makes no payment intent (made on Pay); a pay link's page is never recorded in activity (9 earlier rows holding tokens deleted); Turn Off names every unit. Left: app-wide plugins run on the public page when a session exists. **Operator steps for Peter:** a Vercel Firewall rate-limit rule on `/api/pay/*` and `/p/*`; confirm Radar defaults on the test connected account; host access logs record `/pay/<token>` paths. Conductor checks after the follow-ups: full suite 11,618 in 753 files, typecheck clean, lint 67, books green on all but transition-test |

### Phase 4 — The treasurer's and manager's desk

Spec: `docs/spec-payments-desk.md` (Opus). Schema: a dues rate on units and
schedule fields as the spec finds needed (one script).

| Id | Model | Depends | Package | Done when | Status |
|---|---|---|---|---|---|
| 4.0 | Opus | Phase 1 | Spec, including one meaning for each split method: `equal`, `unit_rate` (a per-unit amount stored on the unit), `percent_interest` (the unit's share of the whole, today's `voting_weight`); co-owner split named separately | Committed; D9's rename mapped | ☑ `0b3398f1`: `docs/spec-payments-desk.md`, D-18 to D-35; its build order replaces 4.1–4.6 (4.4 and 4.5 split, webhook and refund parts on Opus). Schema and permission stop in 4.1 (`scripts/add-desk-fields.ts`); 4.3 needs no new fields |
| 4.1 | Sonnet | 4.0 | Schema script (dry run), types, export map. Schedule writes move behind `POST/PATCH /api/org/money/schedules` (closes the open QuickBooks create gap in plan-funds-and-ar §9) | **Stop for Peter to apply** | ☐ |
| 4.2 | Sonnet | 4.1 | **Dues wizard** (Money › Recurring › Set Up Dues): who pays (every home, a group, one home), how much (same for all, per-unit amount, by percent interest), **where it goes** (for example $320 Operating and $80 Reserve savings: one schedule per fund, one bill to the owner), how often, first due date. The last step previews the exact charges and totals per fund | A community-wide split schedule made in the browser generates the previewed charges in a worker dry run | ☐ |
| 4.3 | Sonnet | 4.0 | **Collections desk** replacing the Overview: this month billed, collected, rate; who is late in three stages (reminded, past grace, 60 days); per household: Send Reminder Now, Record Payment, Statement; select several to send statements or reminders in bulk | Numbers equal the books check; a bulk send of three statements arrives | ☐ |
| 4.4 | Sonnet | 4.0 | Charges: bulk charge (pick homes, or all), a fine from a violation request as a charge, Issue a Credit (through approvals), Refund an online payment (Q8, through approvals, by line) | Each writes allocations the books check accepts | ☐ |
| 4.5 | Sonnet | 4.0 | **Bank row to payment.** A deposit row with a confirmed name gets "Record as Payment": the record sheet opens with the household, amount, date and method filled and the split proposed. Stripe payouts are stored and matched to bank rows, each showing the payments and funds inside it | A sample-bank check row becomes a payment in two taps; a payout row lists its payments | ☐ |
| 4.7 | Sonnet | 4.1 | **The unit is the account** (§13 D). Every charge and every payment carries its unit (manual charges and `payment_transactions` do not today). On a sale the seller's link ends and their history is kept as it was; what is unpaid stays visible on the unit for the board. Whether the buyer owes it is the board's call, not the app's | A unit sold mid-month keeps the seller's rows unchanged; aging by unit equals aging by household in total | ☐ |
| 4.8 | Sonnet | 4.5 | **Unidentified money and the clearing check** (§13 B, C). A deposit nobody can name is recorded as received with no household and no allocation, listed under "Needs a name", and assigned later through the record sheet. Books check rule: for every Stripe payout, payments in it, less Stripe's fees, the application fee, refunds and returns, equal the payout to the cent (direct charges, Decided 10) | An unnamed check is recorded, then assigned; a payout that does not add up is named by the check | ☐ |
| 4.9 | Opus | 4.0 | **Late fees, interest and the order payments apply, by the governing documents** (§13 E, Decided 12). (a) Late-fee rule "the greater of a flat amount or a percent of each late installment". (b) **Interest, an option per community**, off by default: an annual rate, simple, on unpaid assessment amounts only (never on interest, late fees or costs), from the due date until paid; posted by the worker as its own `interest` lines and brought up to the day in every quote, so a payoff figure is exact. (c) A `collection_cost` charge type for collection costs and attorney's fees, entered by staff. (d) A new apply order, **interest, then late fees, then collection costs, then assessments**, alongside the three that exist; the pay sheet's "Pay a different amount" and the record sheet both say what a payment will cover in that order. (e) A state preset: choosing "Florida condominium" sets the greater of $25 or 5%, 18% a year unless the declaration says otherwise, and the order in (d); every value stays editable and the screen says to check the declaration. (f) A "Fees and interest that will post" list on the collections desk the day before, with Skip per row. The 4.0 spec reads § 718.116(3) and § 720.3085 from the statute itself before any number is hard-coded into a preset | Engine tests: greater-of; interest over a partial payment and a rate change; a $100 payment against interest, a late fee and principal lands in that order; the list matches what the worker posts; books check accepts interest and cost lines | ☐ |
| 4.10 | Opus | 4.5, 4.8 | **Bookkeeper's pack** (§13 A). A monthly download for the outside bookkeeper, for QuickBooks Online, QuickBooks Desktop or anything else: one row per allocation (payout, settled date, how it was paid, unit, fund, assessment, class name, gross, fee, net, reference), a payout summary that returns to zero, and a separate list of what is not settled (on its way, failed, disputed, unidentified). Fund-to-class names are set once in Setup. A `bookkeeper` grant lets an outside firm download the pack and post reports, and nothing else. Hidden while QuickBooks leads | A payment split across Operating and an assessment exports two gross lines and one fee line; the summary ends at $0.00; the grant cannot record, waive or see bank controls | ☐ |
| 4.11 | Opus | 4.1 | **Start date and an opening balance under review** (Peter, 2026-12-12, for a community whose past books are being rebuilt by a CPA). A community sets a start date (January 1). Each fund's opening cash is entered from the bank statement for the day before, with the statement attached; what cannot yet be split between funds, or explained, sits in one **"Opening balance under review"** line, so the books balance from day one and the open question shows in one place on the Money hub and every report until it is zero. Owners start at zero for the past. As the CPA confirms a year, corrections post as dated **opening adjustments** (through money approvals, with the CPA's document attached), moving money from the line to a fund; a confirmed old owner balance posts as "Balance brought forward" with its reason, and earns a late fee or interest only from the day it is posted. Activity after the start date is never rewritten. Fields go into 4.1's one schema apply (4.0c amends the spec) | Opening cash by fund plus the line equals the bank statement; an adjustment moves money from the line to a fund and the books check stays green; a brought-forward balance earns no back-dated fee | ☐ |
| PB.A | Opus | 4.11 | **Paid ahead before the start** (from `docs/plan-past-books-worksheet.md` §2.4a and its §5 row, Peter, 2026-12-12). Money that arrived before the start date for months on or after it: a paste-in list or grid (home, amount, note), one batch to the board, each approved line posted as 4.11's credit (§21.5, "They paid ahead") and applied by the billing worker to the first live charges in the community's apply order, at the live rate (a $400.00 credit on a $420.00 January bill leaves $20.00; the notice says "Covered by your credit" and "Left to pay"); a larger credit carries to February. Fallback switch "Hold January notices until paid-ahead credits are posted": no new-bill notice goes to a listed home before its credit posts. No schema beyond 4.11's. The rest of that plan (PB.0–PB.9) runs after 3.4 and before Phase 5 (Peter, 2026-12-13, see §6); `docs/plan-finance-dashboard.md` waits until `payments-easy` merges to `main`; PB.7 later fills the same batch | 34 homes credited in one approval; the January run leaves $0.00 on a home that paid the live rate and $20.00 on one that paid the old rate; no new-bill notice goes to a held home before its credit posts; books check green | ☐ |
| 4.12 | Opus | 4.6 | **Replay keys and late-fee history** (left by the 4.6 review, which allowed no schema). (a) A unique key on every money write that can be sent twice, so a double submit, a retry or two people at once makes one thing: credit and refund asks (today the `clientKey` lives only in `money_approvals.lines` JSON, so two submits open two approvals); the paid-ahead batch and its lines in one write, or a key that lets a retry find the orphan approval; one bank row recorded once (one deposit, whoever records it); held credit applied once per charge between the worker and `applyCreditNow`; one schedule group per wizard submit; one statement send per request; one bank row matched to one payout. (b) Late-fee settings keep a dated history, as the interest rate already does, so books rule 18 checks a fee that is too low as well as too high. Schema script with a dry run first | **Stop for Peter to apply.** Two identical submits at once make one approval, one deposit, one schedule group and one payout match (a race test per write); after a late-fee setting change, rule 18 passes on fees posted under the old setting and fails a fee posted below the setting of its day; books check green | ☐ |
| 4.13 | Sonnet | 4.6 | **The three 4.6 calls** (Decided 13): Move and Waive asks refused for managers (board seats and admins only); an HOA Admin may approve a credit when the only board seat asked for it; lines billing a fund the finance level no longer offers pause, with a note on the schedule, and resume from the next due date when the level returns | A manager's Move or Waive is refused (403) and hidden; a one-seat board's credit is approved by an admin; at Collect a Reserve line posts nothing and the schedule says why; books check green | ☐ |
| 4.14 | Sonnet | 4.13 | **Managers may ask to Move or Waive, per community** (Decided 13, amended). A setting in Setup › Payments, off by default: when on, a manager with the `projects` grant may ask to Move or Waive a charge (the board still approves); when off, 4.13's 403 stands. No schema: stored in the community's existing settings JSON | Off: a manager's ask gets 403 and no button. On: the ask opens an approval, the manager cannot approve it, a board seat can. Only an admin or board seat can change the setting | ☐ |
| 4.15 | Sonnet | 4.14 | **A manager's Move and Waive buttons** (Peter, 2026-12-13: only managers with both grants). 4.14 left no button: no page a manager can open lists charges with actions. Put Ask to Waive and Move on the household sheet of the manager's Who Owes desk (`CollectionsDesk.vue`, where `chargeLinks` is false), for a manager holding **both** `projects` and `billing` in a community with the setting on. No new read access: `billing` already reads those open charges, and `receivables/people` already names the households for Move. `money/desk` answers whether the viewer may ask (the same test as `requireMoveWaiveAsk`) and, per charge, whether it can move and whether an approval is waiting; `ChargeCorrectionSheet` must work without the Charges read and the Directus member list, which a manager does not have. A manager with `projects` but no `billing` gets no button | Setting on, manager with both grants: the buttons open an approval and the charge then says it is waiting. Setting off, or either grant missing: no button and the route answers as 4.14 does. The manager gets no other new data. Browser walk as that manager | ☐ |
| 4.6 | Opus | all | Review; browser walk as admin, treasurer seat, manager with and without the `billing` grant | Clean | ☐ |


Phase 4 status (the desk spec's build order replaces the table above):

| Package | Status |
|---|---|
| 4.1 | ☑ `77c4071d`, `a2169aef` (create rules also leave out the restricted fields), `4d08898f`. **Applied by Peter 2026-12-12** ("apply this"): 126 changes, rerun finds none; old permission rows saved as `pay-4-1-permissions-before.json` in the notes. HOA Admin can no longer write schedules, collection rules or fund openings directly. Until this branch ships, the deployed app cannot create, pause or cancel schedules or save late-fee settings. 3 charges and 3 payments got no unit in the backfill. Still to do: remove the `DESK_FIELDS` gate (4.11 does it first), live HOA Admin 403 checks (4.6). Merged with `main`'s AI-access work: layout regenerated from the live schema, Ask the HOA test stubs the new gate |
| 4.11 | ☑ `6986bf9d`, merged. Open the books with a start date, statement figures and the file; the line under review; adjustments through approvals (the asker cannot approve); brought-forward balances with no late fee; a prepaid balance becomes a credit; books rule 20; `DESK_FIELDS` gate removed; `isCreditMemo` in `funds/balances.ts` for 4.4a. payments-test: books open Dec 1, 2026 at $60,500, $2,500 still under review. Not built: the owner sentence on screen (`underReviewSentence` is returned), the bank feed's "Before your start date" label and hint, component tests, a document link in `ApprovalPanel`, `FinancialsReport.vue`. Merge with `main` found its routes skip `requireModule` (being fixed) |
| 4.11b | ☑ `c7aed090`, merged. The owners' fund view says the opening under review; brought-forward lines carry the reason on statements and My account, bill lines name the part; year-end paid totals leave out credit memos. Not built: custom brought-forward notice wording, and D-77's start-date lines on My account, statements and year-end (no package has them) Handed to 4.4b: D-77's start-date lines on My account, statements and year-end, and the brought-forward notice wording |
| PB.A | ☑ `8a6ac3a0` (Opus), merged `b51a3d30`. Paste or grid on the opening record; the whole list is one `opening` approval (no new schema), posted as 4.11 credits held in Operating; the worker applies them at the live rate ("Covered by your credit … Left to pay …"), larger credits carry forward, the dry run plans them. The hold switch stamps `posted_notice_held` and also holds late fees, autopay and reminders for listed homes until their credit posts. Books rule 20 traces each line. Tests 157 across PB.A and 4.11b's files; books green on three communities. No full suite or typecheck yet (4.6) |
| 4.3 | ☑ `19dcede0` (Sonnet), merged. Collections tab replaces Overview (billed, collected, rate; late in three stages; per-household actions), manager's Who Owes, reminders and statements (`/api/org/money/reminders` replaces `/api/org/payments/remind`), Reports by fiscal year, returned-payment fee, books rule 13; the reminder tick skips PB.A-held homes. Limits: statements send 50 per request while the sheet is open, one PDF up to 200 households, manual reminders reach only households with an app account. Not seen on screen: Reports card, Who Owes tab, fee field (4.6) |
| 4.2 | ☑ `a84cf261` (Sonnet), merged `322b2f71`. Dues wizard, Recurring list and unit dues; preview, setup and unit-rates routes; the worker shares its charge code with the preview (dry run matched to the cent: $320 Operating + $80 Reserve, $105 credit). Differs from spec: the first due date is a month menu; the home picker is inline. Merge fixes: Collections tab plus the `?tab=recurring` link, two type errors, a typeless show-more button in `AppDataTable` |
| 4.4a | ☑ `05fe0163` (Opus), merged. Credits and refunds through approvals (credit, refund, withdraw, retry routes); `opening` still executes 4.11's `opening-post`; refunds booked once line by line from the webhook, a failed bank refund put back with the treasurer told; books rules 11 and 12; two optional owner notices. Each approval kind under its own modules, so Funds-only communities decide openings. Walk found and fixed: Stripe refuses `refund_application_fee` with no application fee; retries use one key per attempt and pick up a refund Stripe already made (differs from the spec's single key). **Operator step:** subscribe both Stripe webhook endpoints (Connect included) to `refund.failed` and `refund.updated`. Left: 4.4b's screens and retry button; a failed refund made in the Stripe dashboard is not put back; the statement label for credits |
| 4.7 | ☑ `76a6fbdd` (Sonnet), merged `98fe746f`. Charges and payments carry their home; End Ownership on the unit record; Money on this home; aging By Home; books rule 15. A mid-month sale run through the real routes on payments-test. One older payments-test payment given its home by hand. Screens not seen (4.6). Merge fixes: books-check read specs and tests joined, a typed `fields` in `member-units/remove`, the refund route's line type, the finance-off test now knows the approval guards |
| 4.5a | ☑ `d01ef67e` (Opus), merged (fast-forward). The five `payout.*` events stored in `stripe_payouts` (a replay writes nothing; a failed payout tells the treasurer once); a paid automatic payout links its payments and itemises the rest (`payouts.ts`, `payout-items.ts`); books rule 14; `sync-stripe-payouts.ts` refuses a live key or a live-mode community. A $10 test payout synced (apply once, second apply nothing). Stripe won't list a manual payout's contents, so itemising against real Stripe waits for the first automatic payout. **Operator steps:** subscribe the Connect endpoints (test and live) to `payout.created`, `payout.updated`, `payout.paid`, `payout.failed`, `payout.canceled`; after the first automatic payout, run `pnpm exec dotenv -- tsx scripts/sync-stripe-payouts.ts --org payments-test --apply`. No `stripe listen` walk (dev server start timed out). For 4.5b: payments-test has no bank account ending 6789 to link the payout to |
| 4.4b | ☑ `768b2156` (Sonnet), merged `3bcedf0a`. Bulk charges (Several Homes), fines from violation requests, credit and refund sheets on 4.4a's routes, Retry Refund; the handed-on items: a part-paid waiver keeps the paid part, D-77's start-date lines, the brought-forward notice, the credit label. Route walk on payments-test (left two $10 charges, one violation request and one fine there). Screens not seen in a browser (4.6). Left: Refund… is only on Receivables › Payments; an approval shows a refund's headline, not its lines. After merging 4.4b and 4.5a: full suite 10,980, typecheck clean after two type fixes, lint 67 of 67 |
| 4.5b | ☑ `c9696033` (Sonnet), merged. Offline booking moved to `record-offline.ts`; Record as Payment from a named deposit row; payout matching and records; a Payouts tab. Walked on payments-test (record, replay, match, undo); left a ••6789 account with three bank rows, and the $10 gate-fob charge paid. Not yet: screens (4.6); listing a payout's payments against real Stripe waits for the first automatic payout |
| 4.9a | ☑ `afb1025c` (Opus), merged `1f15a4a1`. Greater-of late fees, skips; no late fee on interest, fees or brought-forward; simple interest with rate history, one line per charge per month, interest to the day in quote and paymentintent; `interest_first` and the Florida presets (`fl_condo`, `fl_hoa`); dues-only autopay covers interest on dues; will-post and skip routes; books rule 18. payments-test set to `fl_condo`; one real $3.98 interest line on Olive's brought-forward balance. Handed to 4.9b: interest to the day in `record-offline.ts`; will-post must skip PB.A-held homes. After merging 4.5b and 4.9a: full suite 11,055, typecheck clean after one readonly fix, lint 67 of 67, books green on payments-test, demo and demo-classic (transition-test, another session's fixture, still fails rules 1, 2, 13) |
| 4.9b | ☑ `c1d4c3b3` (Sonnet), merged with 4.8 in `74c16f38`. "Late fees and interest" settings card (greater-of, interest switch and rate, apply order, "Use Florida's Rules…" sheet); "Fees and interest that will post tomorrow" on the Collections desk with Skip; `collection_cost` charge type; offline records post interest to the date received before splitting (`interestForRecord`, read-only `GET /api/org/receivables/interest`). Will-post already skipped PB.A-held homes (test added). Not walked in a browser (4.6). For 4.6 or a fix package: (1) `toAllocCharge` drops `metadata.part`, so a brought-forward fee balance ranks as an assessment under `interest_first` online, with no lines and for held credit; (2) the treasurer cannot add a collection cost to one household (charge route is admin-only; §19.5 names the treasurer); (3) a back-dated record does not take back interest already posted after the date received; (4) will-post can list a fee an autopay notice holds |
| 4.8 | ☑ `340bdacd` (Sonnet), merged `74c16f38` (one conflict in `RecordPaymentSheet.vue`: unnamed saves skip the interest gate; a 409 on Assign refreshes the list, otherwise re-reads interest). Record with no name from the record sheet ("Not known yet") or a bank row; "Needs a name"; Assign through the record sheet, second assign 409; books rules 16 and 17 (payout clearing names the account and the gap). Nothing recorded live; rule 17 proven by tests only (no payout with items read yet). Left over: Assign does not yet post interest to the day or show the interest preview; an unnamed payment cannot be reversed until named (bounced unidentified check); payouts itemised before direct charges would show a false gap (clear `items_read_at` to re-read). After the merge: full suite 11,107 in 723 files, typecheck clean, audits 31, books green on all but transition-test |
| 4.9c | ☑ `199e775a`..`446616ea` (Sonnet), fast-forward into `payments-easy`. Six fixes: Assign posts interest to the day; the treasurer can add a collection cost to one household; brought-forward fees rank as late fees everywhere money is split (`toAllocCharge` keeps `metadata.part`); back-dated money takes back later interest as a credit (a full reversal reverses it too); a bounced unnamed check reverses without a name and shows Returned; will-post leaves out fees a stored autopay notice holds, else reads "May be held by autopay". Left over: a partial reversal of a back-dated payment keeps the taken-back interest; the worker's held-credit path for brought-forward fees has no test of its own; refund reversal order, the QuickBooks mirror, the legacy backfill and demo receipts still ignore brought-forward fees |
| 4.10 | ☑ `1f535bf8` (Opus), merged `adcc068f`. No schema stop (`finance_funds.accounting_class` came in 4.1; `bookkeeper` is a grant key). `core/shared/money/bookkeeper-pack.ts`; `GET /api/org/money/bookkeeper-pack` (zip: postings, settlements, not-settled, read-me) and `…/summary`; Bookkeeper preset and grant (reads and posts reports, 403 everywhere else); Money › Reports card, `/manage/bookkeeping`, "Class name in your books" on funds; books rule 19. Plan test passes ($403 split $320/$80: two income rows, one fee row, settlement ends 0.00). Choices: rule 19 skips unread payouts; "on its way" covers this month and last; undeposited offline payments never reach a pack; the fund sheet now sends the opening balance only when changed. No bookkeeper user seeded live. After both merges: full suite 11,179 in 727 files, typecheck clean, lint 0 errors (67 warnings), books green on all but transition-test |
| 4.6 | ☑ 17 commits `0ad84d93`..`25c37177` (Opus), fast-forward into `payments-easy`. Review fixes: partial reversal reworks back-dated interest; the treasurer posts any one charge and credits are the board's ask; waived interest days never post again; books rules 18 and 20 read waivers and the opening date; a racing refund delivery writes the ledger once; worker held-credit test; no refund asks in the demo; a recorded split keeps the statutory order (400). Walk fixes: last-reminder date, dues to Operating when funds are off, clearing bank payment keeps its type, the late-fees card reads the rules on file, a zeroed split line is not a line, a stuck credit or refund no longer offers record-as-paid, roles cleared when another person signs in (`fea4ce31`), books check no longer double-counts a payment named before its deposit closed. Every Phase 4 screen walked as admin, treasurer, manager with billing, manager without grants and bookkeeper; live HOA Admin 403s held. Left on payments-test: CHECK 1188 recorded as $125 from Cole Coowner, held as credit. Full suite 11,195 in 727 files, typecheck clean, lint 0 errors, audits 31, books green on all but transition-test. **Open for Peter:** managers with the projects grant can still Move and Waive (specs disagree; recommend the desk spec §8, managers cannot); a one-seat board's treasurer cannot approve her own credit (second seat in test data, or let an admin approve); dropping the finance level to Collect keeps billing an existing Reserve line (pause or not). **Handed on:** a manager with billing has no screen to record a bank row (4.5 follow-up); unit page shows "Monthly dues: Not set" while a schedule bills it (5.x); replay keys and fee-settings history need schema (proposed 4.12); duplicate webhook and notice guards (3.5); deposit vs bank total (PB.2) |
| 4.13 | ☑ `c60d61b2`..`fba42c3b` (Sonnet), fast-forward into `payments-easy`. Decided 13 built: Move and Waive refused for managers (board seats and admins only); an HOA Admin approves a one-seat board's credit; dues lines billing a fund above the finance level pause and resume from the next due date with no back-billing (a pay-ahead priced before the pause still posts its months); lowering the level warns which lines stop; the autopay estimate leaves paused lines out. Not seen in a browser. The separate funds toggle still pauses lines without warning first (the Recurring tab explains it after) |
| 4.12 | ☑ `fe281db0`..`76556879` (Opus), merged after 4.13 and 3.1 (package.json kept both schema scripts; types and layout regenerated from live, 181 collections). Schema applied by Peter (26 changes). Replay keys with a race test each: `money_approvals.client_key` (credit, refund, paid-ahead; a retry finds the orphan approval), `payment_transactions.dedupe_key` (bank row recorded once, 409 `already_recorded`), `bank_transactions.payout_key` (409 `payout_taken`; Undo and sync clear it), `payment_allocations.application_key` (worker and `applyCreditNow` share one helper), `payment_schedules.dedupe_key` (wizard), `statement_sends.send_key` (`statements/send` needs a `requestKey`). `late_fee_history` written on every save; rule 18 reads the fee's day and fails a flat or greater-of fee below its setting (percent fees have no lower check). Test fake Directus now refuses duplicate unique and primary keys. After the merge: full suite 11,321 in 736 files, typecheck clean, books green on all but transition-test |
| 4.14 | ☑ `089dc255` (Sonnet), merged after 3.1b. Setting "Managers may ask to Move or Waive" in Setup › Payments, off by default, stored as one key in `hoa_organizations.modules` (no schema); on, a manager with `projects` may ask and only board seats approve; Issue a Credit stays board-only; each change writes an audit line. Gap: no page a manager can open lists charges, so with the setting on a manager can ask through the routes only (no button). A board seat who is not an admin can change the setting by route but cannot open Setup |
| 3.1b | ☑ `0a496fc0`..`d2393a19` (Opus), merged then 4.14 on top. Staff routes under `org/money/pay-links/` (revoke one home's links: admin, treasurer seat or billing manager; revoke all: admin; copy logged by id; switch and summary) with three audit event types; `POST /api/pay/resend` (address on file only, one sentence for every outcome); `POST /api/pay/[token]/account` (sign in, an invitation at most once a day per home that takes over the member record, or ask the association); Setup › Payments "Paying from a link" (switch, N active, Turn Off Every Link), admins only. Not run against a live server. After merging 3.1b and 4.14 (plus removing one unused import in `billing-worker.ts` so lint is back to 67): full suite 11,387 in 741 files, typecheck clean, books green on all but transition-test |
| 4.15 | ☑ `05d09e05`..`da0bd7b5` (Sonnet, in the 4.14 session at Peter's word), merged after 4.14. A manager's Ask to Waive and Move buttons on Who Owes, shown only while the 4.14 setting is on, for both grants Peter confirmed. Walked in the browser: Mina Manager asked to move the $10 "4.4b walk: gate fobs" charge, the treasurer approved it, and it now belongs to Cole Coowner; books unchanged. Not walked: sending a waiver from the manager's screen, the phone layout. After the merge: full suite 11,397 in 741 files, typecheck clean, lint 67 |
| 3.1 | ☑ `f8ef63a7`..`a364f196` (Opus), merged with 4.13 after it. Schema applied by Peter (32 changes: `pay_links`, `stripe_webhook_events`, no policy rules); layout snapshotted. `pay-link-token.ts` (signed with `PAY_LINK_SECRET`, previous secret accepted in rotation, links off if the secret is missing or short; short code stored only as a hash); `GET /api/pay/[token]` (bill through the quote, no interest posting on GET), `POST …/quote` and `…/intent` (that household only, direct charge, shared `buildDuesIntent` with the signed-in route, `paid_via: pay_link`); `GET /p/[code]` redirects on our origin only; rate limits and logs by row id. Every refusal tested in the spec's order; the answer's keys are exact. Hand-written pay-link types match generated ones (a fresh generate waits for `statement_sends` in the export map, 4.12). Not built yet: revoke, copy, resend, "Create your account", the Setup › Payments "Paying from a link" section (3.1b). After merging 4.13 and 3.1: full suite 11,294 in 733 files, typecheck clean, books green on all but transition-test |
| 4.7 | ◐ (Sonnet), on the unit-is-the-account commit. Every charge and payment route writes its home; End Ownership, Money on this home, aging By Home, books rule 15 (passes on payments-test, demo, demo-classic); a mid-month sale walked through the real routes on payments-test. End Ownership is on the unit record's owner row (the Units page has no owner rows). Not seen on screen: none of the new or changed screens |

### Phase 5 — Switching and launch (PayHOA's rollout, done better)

**Private until Peter says otherwise (Peter, 2026-12-13).** No real owner is
invited and no email reaches anyone but Peter. 5.1 imports owners without
inviting them; 5.3 builds the launch kit and its preview, and its send goes
only to `OUTBOUND_EMAIL_ONLY_TO` (set to Peter's address in every
environment, production included, until launch); 5.4's checklist shows
"Letter sent" and "Owners invited" as steps Peter takes himself. 1033 Lenox's
domain may move to HOA Connect quietly, with no logins invited.

| Id | Model | Depends | Package | Done when | Status |
|---|---|---|---|---|---|
| 5.0 | Opus | S0, Phase 4 | Spec `docs/spec-payments-onboarding.md` | Committed | ☑ (Opus): `docs/spec-payments-onboarding.md`, D-150 to D-160 adopted, N1–N7 **Needs Peter**. Its §10 build order replaces 5.1–5.5: **5.1a** schema stop (`scripts/add-onboarding-fields.ts`: `setup_imports`, `launch_kits`, `hoa_units.address`/`account_number`, `hoa_members.import_ref`, `hoa_organizations.payments_launch`), 5.1 import (Sonnet), 5.2 balances (Opus, one path through `writeOpeningBatch` with fees, `netBroughtForward` shared with PB.7, books rule 24), 5.3a letter and preview (Sonnet), 5.3b private-aware send (Opus), 5.4 checklist (Sonnet), 5.5 review (Opus) |
| 5.1a | Sonnet | 5.0 | Phase 5's one schema script (spec-payments-onboarding §9) | Dry run shown; Peter applies | ☑ **Applied by Peter 2026-12-13** (49 changes; a rerun finds none; layout and types regenerated from live, order only, `94be3a39`) (Sonnet): `pnpm add:onboarding-fields`, dry run 49 changes, nothing written. `address`, `account_number` and `payments_launch` joined `admin-shut-fields.ts`. `hoa_emails` has no `kind` field, so only `suppressed_reason` gains `private` (5.3b finds the send by `launch_kits.email`). After the apply: `pnpm snapshot:layout`, `pnpm generate:types`. Conductor checks: full suite 12,110 in 791 files (after `role-context-org-scope.test.ts` learned PB.11's helper read, which the PB.11 snapshot turned on), typecheck clean, lint 67, books green on all but transition-test |
| 5.1 | Sonnet | 5.0 | **Import** in Setup: accepts PayHOA's unit upload template unchanged and a plain CSV; maps columns, shows what will be made and what is wrong, then creates units, owners and co-owners (an optional "owned since" column sets each owner's start date: PB.9b) | PayHOA's blank template with five sample rows imports on a test org | ☑ (Sonnet) 2026-12-13: **Import Homes and Owners** on the Units page (file → columns → check), our CSV template, Past imports with Download, Undo and Finish, address and account number on the unit page. No invitation, no email. Run on payments-test through the real routes: 5 homes and 6 owners in, the same file again nothing new, undone back to where it was; books green. Full suite 12,142, typecheck clean, lint 67, audits green. **Not walked at 375 or 1280** (5.5). 4 MB limit, not the spec's 5 (the host's body limit); admins only, not yet the Secretary. Conductor checks: fast-forward; full suite 12,142 in 793 files, typecheck clean, lint 67, audits 31 green, books green on all but transition-test |
| 5.2 | Sonnet | 5.1 | **Opening balances per home, per fund**: a column in the import or a paste-in grid; each becomes a dated "Balance brought forward" charge or credit in its fund | Aging on the opening date equals the imported total | ☑ (Opus) 2026-12-13: **Balances on your first day** on the opening record (Add Balances; the import's success step gains **Check Balances**). `core/shared/money/opening-balances.ts` (`readBalanceGrid`, `planBalances`, `netBroughtForward`, `alreadyBroughtForward`); PB.7's `broughtForwardProposals` nets through `netBroughtForward`; `writeOpeningBatch` carries `feesCents` (to `fees_amount`) and a non-worksheet snapshot; routes `money/opening/balances/preview` and `money/opening/balances` (one `brought_forward` approval, one `paid_ahead` for credits, 409 `plan_changed`, replay by `clientKey`); `paidAheadHomes` now skips an owner whose link starts after the day (a buyer after the start is never charged the seller's debt). Books **rule 24** (`opening-balances-rule.ts`): no debt posted twice per home and fund, each list line equals its source, the owner on the start date owes it, no invitation with an import. Route test: five balances across two funds are one approval, aging on the posting day equals the batch ($3,731.66), a Past Years home asked once, a seeded double fails rule 24. Full suite 12,168 in 795 files, typecheck clean, lint 67, audits 31 green, books green on all but transition-test (rule 24 checked 6 on payments-test). **Not walked at 375 or 1280** (5.5); the dialog is 42 rem (the sheet's widest), not 56. Conductor checks: fast-forward; full suite 12,168 in 795 files, typecheck clean, lint 67, audits 31 green, books green on all but transition-test |
| 5.3 | Sonnet | 3.3 | **Launch kit**: a letter and an email per home with the owner's name, what they owe, the QR code and the link, in the community's branding, as one print-ready PDF and a queued send. Board previews one before sending all | A 10-home test org produces a 10-page PDF with working codes | ☑ **5.3a ☑** (Sonnet) 2026-12-13: **Launch letter** (Payments ⋯ → Launch letter): one page per billed household (two homes, one letter; co-owners named; tenants none), owed today and the first dues bill on separate lines, To pay now = due within 30 days (N3), the pay link's code at 144 pt with "Works until" and a fallback address (N4). Pure `core/shared/money/launch-kit.ts`, `launch-email.ts`; `server/utils/launch-kit.ts`, `launch-letter.ts`; `setup/launch-kit` GET/POST/PATCH, `letter.pdf`, `letters.pdf`, `email` (draft only); `?preview=1` shows a bill that intent, quote and account refuse. 10-home route test: 10 pages, each code decoded and opening that home's bill. Run on payments-test (2 households, 2 codes, $560.00 on letter and pay page). **Nothing is sent. Not walked in a browser, not scanned by a phone** (5.5). Full suite 12,190, typecheck clean, lint 67, audits 31 green, books green on payments-test, demo, demo-classic. 5.3a conductor checks: fast-forward, full suite 12,190 in 797 files, typecheck clean, lint 67, audits 31 green, books green on all but transition-test. **5.3b ☑** (Opus) 2026-12-13: **Send** (`setup/launch-kit/[id]/send`, `/preview-email`; `launch-send.ts`): one `hoa_emails` row found by `launch_kits.email` (compare-and-set, so two presses write one send), one queue row per address carrying that household's email with its **real** link (`launch_body` merge, raw-HTML path, essential class), key `launch:<kit>:<household>:<address>`. **Private check per row at enqueue** (`holdPrivateRows` in `email-send-enqueue.ts`): an address not on `OUTBOUND_EMAIL_ONLY_TO` is `suppressed: private`, never claimed; the kit's counts read "9 held (private), 1 sent" (`suppressedBy` in the queue's progress); every address held closes the email `failed` with a "Held" sentence, never sent. Email Me This Preview: asker only, `[Preview]`, `?preview=1`, 403 `not_allowed_private`. Page: preview mail, Send with the private confirm, the sends line. Tests (SendGrid mocked): allow-list set → 10 rows, only the allowed address delivered, 9 `private`; second press and two at once write nothing; preview to a non-allowed asker 403; no allow-list → all 10 delivered; 409 `not_previewed`/`kit_changed`. **No email sent while building; not run against live Directus; not walked** (5.5). Private check is the launch send's only; composer sends still read held as accepted (follow-up). Full suite 12,207 in 798 files, typecheck clean, lint clean on touched files, audits 31 green, books green on payments-test, demo, demo-classic 5.3b conductor checks (merged with 6.0): full suite 12,207 in 798 files, typecheck clean, lint 67, audits 31 green, books green on all but transition-test. |
| 5.4 | Sonnet | 5.1–5.3 | "Go live with payments" checklist on the setup progress: payouts connected, funds and accounts named, dues set up, balances in, letter sent, first payment received | Each step links to its screen and ticks itself | ☑ (Sonnet) 2026-12-13: **Go live with payments** on the setup checklist home, its own page (`/admin/payments/go-live`, Payments ⋯) and one line on Payments while a required step is open. Pure `core/shared/home/payments-launch.ts` (13 steps, 9 required; `law` shown, never required); `GET setup/payments-launch` (one batched read, money:read) and `POST …/mark` (Letter sent, Owners invited, No Old Balances: admin or Treasurer marks, admin or marker undoes, one board ledger line each, No Old Balances 409 while a balance waits; nothing invited or sent). Setup’s "Members invited" is now "Members added". Differs from the spec: any `owner` opening adjustment counts as a balance (a 4.11 single ask too); the start-dates step opens the Units page (no filter exists). Live read-only check of the facts on payments-test (7 of 9) and demo. Full suite, typecheck, lint 67, audits 31 green, books green on payments-test, demo, demo-classic. **Not walked in a browser** (5.5). Conductor checks: merged; full suite 12,232 in 800 files, typecheck clean, lint 67, audits 31 green, books green on all but transition-test |
| 5.5 | Opus | all | Review | Clean | ☑ code review and screen walk done; **phone scan done (Peter, 2026-12-14):** Unit 202's remade launch letter, QR code scanned from the screen with his phone, opened the live pay page (`www.hoaconnect.info/p/…`, deployed `b42edcc9`, same Directus) with no login. Walk (conductor, 2026-12-14, Peter signed in; payments-test at 375 and 1280, nothing written but a letter preview): launch letter, letter preview, go-live checklist, opening balances, Add Balances sheet, import sheet and past imports render, no sideways scroll at 375. Low findings, left for 6.5's pass: at 375 the launch letter's household picker cuts off the amount; at 375 the checklist's Owners invited row squeezes its words between Optional and Mark as Done; the checklist header counts required steps (8 of 9) while the folded chip counts all (10 done); the import sheet's file picker is the browser's unstyled control. The law step reads the old state field (FL, not done) until 6.1b rewires it to `governing_law`. Cross-fund netting: **Decided (Peter, 2026-12-14): net the home's total** when it has a Past Years line; built by the conductor (`opening-balances.ts`, rule 24(a) home total, spec §3.3), 12,246 tests. Earlier: (Opus, by the conductor's reviewer; the app refused a 5.5 session over Remote Control, so it ran as a subagent in this checkout). Fixes: `2a87f789` go-live checklist reads dates on the community's clock (a New York 8 pm Dec 31 payment no longer counts as Jan 1), the Mark as Done picker uses the community's today; `5c9ac667` Undo This Import refused while an imported owner has a live pay link (it would have deleted the printed code's link). **Finding for Peter (spec §3.3):** a home brought forward in Past Years (all in Operating) and then imported split across Operating and Reserve is asked for the Reserve part again, and rule 24(a) groups by fund so it doesn't catch it; recommend netting a home's total across funds when it has a Past Years line, and rule 24(a) comparing the home's total. Low findings in `5.5-review` notes: composer sends still count held mail as sent; a send killed mid-prepare stays 'preparing' until Make It Again; two tabs with two keys can send the same balances (rule 24(a) flags it once posted); two marks at once can lose one; start dates written one row at a time; each letters download stores a new copy; a read-only preview stamps the kit previewed; a mark's undo by someone who lost their seat; the kit's current-owner check ignores `start_date`. Workers' differs-from-spec items accepted. No email path escapes the allow-list (all three SendGrid paths, cc and bcc, checked). Checks: 12,235 in 800 files, typecheck clean, lint 67, audits 31 green, books green on payments-test (rule 24 checked 6), demo, demo-classic. **Left:** §13 walk at 375 and 1280 (needs Peter's sign-in: no `.env.test-users` here, and sign-in goes to the shared Directus host), and the phone scan of a letter's code |

### Phase 6 — Each fund's money in its own account

Starts only after Q3 is answered and R2 says yes or no. If R2 says no, 6.2 is
dropped and 6.3 becomes the product.

| Id | Model | Depends | Package | Done when | Status |
|---|---|---|---|---|---|
| 6.0 | Opus | R2, Q3, 4.5 | Spec `docs/spec-fund-routing.md`: **the law the community follows** (Decided 11: a region picker — a state, and within Florida, condominium Ch. 718 or HOA Ch. 720 — set by an admin in Settings, its schema field named for 6.1's schema stop, and what each choice turns on; read 718 and 720 from the statute and say whether either requires the two-payment switch), fund → account mapping screen, the daily routing rule in cents (what each account is owed from settled payments, less refunds and returns, never more than the Stripe balance), holdback for ACH not yet settled, what happens on a failed payout | Committed | ☑ (Opus): `docs/spec-fund-routing.md`, D-170 to D-179 adopted, N-1 to N-6 **Needs Peter**. Statute read: neither Ch. 718 nor Ch. 720 requires the two-payment switch on its text (718.111(14) allows commingling "for investment purposes only" and is silent on a processor's balance: counsel, N-1). New field `governing_law` (`fl_718`/`fl_719`/`fl_720`/`other`), written with `state`/`regime`/`governing_statute` by one picker. Its §11 build order replaces 6.1–6.5: **6.1a** schema stop (`scripts/add-fund-routing-fields.ts`: `payout_accounts`, `route_runs`, `governing_law(_detail)`, `fund_routing(_from)`, `finance_funds.payout_account`, `stripe_payouts.payout_account`/`route_key`/`route_lines`, `payment_transactions.available_on`), 6.1 routing + law modules (Opus), 6.1b law picker (Sonnet), 6.2a accounts and map (Opus), 6.2b daily job, books rule 25 (Opus), 6.3 sweep (Sonnet), 6.4 owner line (Sonnet), 6.5 review (Opus). Operator step before 6.2b: one real Express test account onboarded in the browser |
| 6.1a | Sonnet | 6.0 | Phase 6's one schema script (spec-fund-routing §9) | Dry run shown; Peter applies | ☑ **Applied** (Peter, 2026-12-14: 39 changes; rerun 0). Types and layout `8c641455`; full suite 12,244 (one flaky failure on the first run, clean on rerun), typecheck clean, lint 67, audits 31, books green except transition-test's known 1/2/13. Worker notes (Sonnet, 2026-12-13): `pnpm add:fund-routing-fields`, dry run 39 changes, nothing written. No permission row changes (no non-admin write rule grants a new field). Also shut from HOA Admin beyond §9's list: `payment_transactions.available_on`. `stripe_external_account_id` is unique outright (Stripe ids are). `payout_accounts` and `route_runs` are in the full export only. After the apply: `pnpm snapshot:layout`, `pnpm generate:types`. Conductor: merged (`cc93ea76`) with 5.5's fixes; full suite 12,244 in 801 files, typecheck clean, lint 67, audits 31 green; dry run from the main checkout 39 changes, nothing written |
| 6.1 | Opus | 6.1a | spec-fund-routing §11 row 6.1: `core/shared/funds/routing.ts` (`planRoutes`, `routeDay`, `routeKey`), `core/shared/law/governing-law.ts` (picker ↔ `governing_law(_detail)`, `lawTurnsOn`, `developerStillInControl`), pure | §4.5 to the cent; invariant property test | ☑ (Opus, 2026-12-14) `a4c12fe5`, merged `40c02432`; 41 tests (24 routing incl. a 400-case invariant property test, 17 law). Spec readings (never pays more than owed or available): under-$1 routes are carried, so the invariant is Σ routes + Σ carried + Σ held = available when short; a failing/pending account's money is **held** (new output), never given to Operating; refunds/returns count on their own date; negatives net inside a shared account (Operating first, restricted last); a closed fund's negative is a sweep item only past what its account nets; inputs are cents rows, `problems` typed `{ code }`, extra outputs `held`, `sweepItems`, `owedByFund`, `owedByAccount`, optional `bankMoves`; a Stripe return debited from the default bank can be passed as `otherDebits` (6.2b decides). Hand-over note for 6.1b/6.2a/6.2b/6.3: shared notes `6.1-routing.md`. Fresh worktrees need `npx nuxt prepare`. Conductor: full suite 12,287 in 803 files, typecheck clean, lint 67, audits 31, books green except transition-test 1/2/13 |
| 6.1b | Sonnet | 6.1 | §11 row 6.1b: law picker in Settings › Organization, `PATCH /api/org/settings/governing-law`, 5.4's `law` step reads `governing_law` (5.5 walk: it shows "FL, not done" today), late-fees preset suggestion, transfer sheet's reserve line | Route admin only, audit; picker both ways | ☑ (Sonnet, 2026-12-14) `a8a9161c`, `f0b2de73`, merged `8279911e`. New `GET`/`PATCH /api/org/settings/governing-law` (a GET because HOA Admin may not read the new fields: unchecked without Directus), `Settings/GoverningLaw.vue`, `Law/PresetSuggestion.vue`, `Law/ReserveTransferNote.vue` (two-line mount in `FundTransfers.vue`, conductor-approved), `useGoverningLaw.ts`; go-live law step reads `governing_law`; 1033 seed fills `governing_law` (`create-governing-docs.ts` only makes fields). Readings: no module gate on the picker; showing the late-fee suggestion records it, and it never shows where the preset is already in use (1033 and payments-test will likely show none); the approval line says "Attach the vote" but does not require it. Walk points: shared note `6.1b-law.md`. No browser walk yet |
| 6.2a | Opus | 6.1 | §11 row 6.2a: payout accounts and the fund map, Stripe.js bank element, `account.external_account.*` webhooks, operator routing switch | Token-only to Stripe; remove refused when mapped | ☑ (Opus, 2026-12-14) `6ab8f27d`, merged `d395bbcc`; 36 tests. `core/shared/funds/payout-accounts.ts` (owed and unmapped from `planRoutes`), `core/server/utils/payout-accounts.ts`, `api/org/money/payout-accounts/` (list, add by `btok_` only, `[id]` remove / default / bank-feed link, `map`), `api/ops/communities/[id]/fund-routing.post.ts` (route only, no console button), `account.external_account.*` webhook cases, audit event `payout_accounts_changed`, `Funds/PayoutMap.vue` + `PayoutMapBankForm.vue` mounted at the foot of Setup › Funds. Readings: Stripe `new`/`validated`/`verified` all count as in use; owed checked before mapped on remove; Operating may stay unmapped with an active default; back to sweep refused while routing owes; adding/changing default also refused in live mode unless `FUND_ROUTING_LIVE=1`; the first read adopts Stripe's existing banks (onboarding bank becomes default); Treasurer reads by API only (no Money › Funds screen). For 6.2b: `routeOwedInput` is a start, not the full read (no `available_on` refresh, dispute fees or Stripe balance; a lost dispute is approximated as a return). **Second test bank added (Peter, 2026-12-14)** on payments-test and Reserve mapped to it; two fixes on the way: `3e69cc11` adding a bank no longer sends `default_for_currency: false` (Stripe refuses it), `f9ec1d25` the map keeps the chosen account while it saves. **Operator step done (Peter, 2026-12-14):** the live-mode Connected-accounts webhook destination (it does **not** carry test-mode Connect events: see 6.2b) now includes `account.external_account.created/.updated/.deleted`; the deployed app ignores them until 6.2a is pushed. Shared note `6.2a-accounts.md`. Not rendered in a browser. Conductor (both merges): full suite 12,346 in 808 files, typecheck clean, lint 67, audits 31, books green except transition-test 1/2/13 |
| 6.2b | Opus | 6.2a | §11 row 6.2b: daily route job, cron, `route_lines`, Payouts tab and pack, books rule 25. **Operator step first:** Peter onboards one real Express test account with two test bank accounts | Two payouts of the right amounts in test mode | ☑ built (Opus, 2026-12-14) `b5a2ef07`, merged `12dd8551`; 19 new tests. With Stripe mocked an Operating + Reserve payment makes two payouts ($106.67 Reserve, $424.39 Operating after fees); rules 17 and 25 green. New `core/shared/funds/route-read.ts` (one read for the job, the map and rule 25), `core/server/utils/route-payouts.ts`, `api/money/route-payouts/run.ts` (GET: Vercel's scheduler sends GET), `scripts/route-payouts.ts` (`pnpm route:payouts --org …`, dry run unless `--apply`), daily 14:00 UTC cron + ops job entry, `payouts.ts` keeps `route_lines` and marks a failed routed payout's account `failing`, `core/shared/funds/route-check.ts` (rule 25), rule 17 covers routed payouts, Payouts tab/record and bookkeeper pack per fund. **Dispute double count was real and is fixed** (Reserve no longer shows owing back $106.67 it never kept); returned ACH after clearing now counted. Complete read: `available_on` from Stripe, dispute/return fees and returned platform fee charged to Operating and stored on the run, Stripe balance caps the plan. Readings: one payout per account per day (later money waits for tomorrow); rule 25 checks lines sum to amount, run ≤ balance and sent = planned, Operating never paid while a reserve is short, no fund sent more than it brought in; live only for a live community with `FUND_ROUTING_LIVE=1`. Shared note `6.2b-job.md`. Conductor (6.2b, 6.4, 7.0 merged together): full suite 12,407 in 813 files, typecheck clean, lint 67, audits 31, books green incl. rule 25 (0 routed payouts yet) except transition-test 1/2/13. **Test-mode proof done (Peter + conductor, 2026-12-14):** operator switch on for payments-test (audit `955f40a4`); Unit 202's $550.00 brought forward (Operating $350.00, Reserve $200.00) paid by card 0077; `route:payouts --apply` sent two payouts, Reserve $200.00 to the second bank `ba_…3B3hPGo5` and Operating $333.75 (after Stripe's $16.25) to the default `ba_…RNWC1cAV`, both `paid` in Stripe and in the app with their fund lines; a second same-day run sent nothing (held); rules 17 and 25 green; Payouts API shows both with fund lines. **Bug found and fixed `c8d1236d`:** the job counted only `method = online`, but the webhook stores an online payment with no method, so it would never have routed a real payment (its test seed set `method: online`; now empty, and 17 of 20 tests fail without the fix). The 6.3 sweep's `moneyInBank` had the same mistake (read such a payment as a check, so it could ask to move money still in Stripe, against D-179): now `methodOf`. Full suite 12,467, typecheck, lint 67, audits 31 green. **Test-mode Connect events reach no deployed webhook:** the live Connected-accounts destination does not carry them (6.2a's note was wrong; the payment's events were delivered nowhere). For the proof they were replayed signed to localhost; the `hoaconnect-stripe` launch entry and `.claude/dev-stripe.sh` (uncommitted) run the dev server for `stripe listen --api-key <app test key>`. Operator step below |
| 6.3 | Sonnet | 6.1 | §11 row 6.3: guided sweep (`sweep.ts`, SweepCard, I Moved It, bank match) | Owed returns to zero when matched | ☑ (Sonnet, 2026-12-14) `8a4966d7`, merged `c909ec3e`. New `core/shared/funds/sweep.ts`, `core/server/utils/fund-sweep.ts`, `api/org/funds/sweep/` (read + `moved`), `Funds/SweepCard.vue` (on the Funds and Bank pages); bank-pair match routes and `money-approvals.ts` link a pair to the open manual transfer. Owed counts only money in the bank (online once its payout is paid; checks and cash once the deposit closes); I Moved It makes one proposed transfer; whole-flow test returns owed to zero. Readings: routed communities see only returned-payment moves; a fund with no bank account is done on approval; a match needs the same two accounts, same amount, within 5 days; admins and board seats see the card. **For 6.2b:** a lost dispute may be double-counted (webhook refund rows plus the routing read's return row; read from code, not reproduced). **For 6.5:** the older "Money held for other funds" section still counts money in Stripe and its transfers won't link to a bank pair (hide its propose button for sweep communities). Shared note `6.3-sweep.md`. Conductor: full suite 12,366 in 810 files, typecheck clean, lint 67, audits 31, books green except transition-test 1/2/13 |
| 6.4 | Sonnet | 6.2b or 6.3 | §11 row 6.4: owner fund view line | Shown at 375 | ☑ (Sonnet, 2026-12-14) `7fdaa6ab`, merged `82573b0a`. Owners' fund cards say where the money is kept: routed "Kept in its own savings account · last arrived Dec 8"; sweep "Kept in the operating account until the board moves it · last moved Dec 9"; unmapped/failing "Kept with the operating account"; no bank digits in the owner answer (tested). Readings: Operating reads "Kept in the operating account"; two funds sharing a non-operating account read "a separate savings account"; unlinked to the bank feed reads "bank account". Walk notes: the demo has no completed transfer (Reserve line without a date); check Reserve is owner-visible. Shared note `6.4-owner-line.md`. Browser walk in 6.5 |
| 6.5 | Opus | all | §11 row 6.5: review, rule 25, walks, §13 end-to-end; also 5.5's low walk findings (launch picker clipping, Owners invited row at 375, checklist count mismatch, unstyled file picker); and from adding Reserve's test bank (2026-12-14): two banks with the same last four and bank name read the same in the map and its pickers, and the destination line wraps its arrow alone at 1280; and from the 6.2b proof: signed in as the platform admin (not a member) on `/payments-test/admin/receivables?tab=payouts`, the Payouts tab asked for the session's community (1033 Lenox) and showed "Not found": pages under a community's address should read that community (**fixed `4eb27f86`**: for the App Administrator the address's community wins while they are on it; their saved selection is left alone; checked in the browser) | Clean | ☑ (Opus, 2026-12-14) `ad3b0670`, `8f26f731`, `729d1234`, `0be15870`, merged `12fa213d` and `dc607b00` (merged by the session at Peter's word); **Phase 6 closed.** Money fixes: a payment whose Stripe fee is not yet known waits (the job fills the fee) instead of Operating being paid it from other money; routing turned off and on again counts only payouts since it was last turned on; a payout made at Stripe whose row failed to store leaves the run open, so the next run recovers it instead of paying twice; routed payouts name their own payout account; a failing bank stays failing until Stripe re-checks it; mapping a fund in live mode needs `FUND_ROUTING_LIVE=1`; payout metadata may name only the community's own account. §13 end-to-end and rule 25 as a Stripe-mocked test (Reserve $416.67, Operating $725.82 = the available balance; same-day rerun sends nothing; Roof refund carries −$230.00 and nets next collection). Security review: nothing at 8+. Lows fixed: alike banks read apart ('Bank account ••6789 · added Dec 14', 'default' once), the arrow no longer wraps alone at 1280, old 'Money held for other funds' section removed, launch picker amount at 375, Owners invited row at 375, checklist chip count, styled file picker; the App Admin stays on a community's admin pages (`nonMemberAdminNavigation`, after `4eb27f86`). Walk (Peter signed in, 1280 and 375): fund map, Payouts tab, payout record, sweep card hidden (nothing owed), owner's line (no bank details). **Left low:** `launch-kit-route.test.ts` 'draws 10 pages' flaky about 1 in 3 (QR decode); a refund before availability briefly makes a fund negative; a same-day retry reuses the idempotency key; the map's 'Waiting' figure and its UTC day grouping. Note `6.5-review.md`. Conductor: full suite 12,562 in 821 files, typecheck clean, lint 67, audits 31, books green except transition-test 1/2/13 |

### Phase 7 — Payment plans (Q7)

| Id | Model | Depends | Package | Done when | Status |
|---|---|---|---|---|---|
| 7.0 | Opus | Phase 4 | Spec `docs/spec-payment-plans.md`; schema script (dry run) for `payment_plans` | Committed; **stop for Peter to apply** | ◐ **Applied** (Peter, 2026-12-14: 5 changes, a Directus 503, then 26; rerun 0; types and layout `8068a83e`, 12,407 tests, typecheck clean). **N-7 to N-12 decided (Peter, 2026-12-14): as recommended**; late fees and interest stay each community's own settings and a plan follows them. Worker notes (Opus, 2026-12-14) `8041078f`, merged `eb5cd652`. Installments are ordinary charges with source `plan`; approval closes the covered overdue charges as a waiver does (overdue due dates cannot move today), so pay sheet, autopay, pay links, aging and routing need no new money path; one late fee per missed installment; no fees or interest while the board decides; Unit 12: $1,236.40 in 6 = $206.06 × 5 + $206.10. Books rule 26 and a rule 18 change; D-180 to D-189; build order 7.1a (Opus), 7.1b (Sonnet), 7.2 (Sonnet), 7.3 (Opus). Conductor dry run from the main checkout: **31 changes** (new `payment_plans`, no policy; `money_approvals.payment_plan` + `plan` kind; `hoa_organizations.payment_plan_rules`), no data writes, no permission changes. Apply: `pnpm add:payment-plan-fields --apply`, then `pnpm snapshot:layout`, `pnpm generate:types`. Shared note `7.0-spec.md` |
| 7.1a | Opus | 7.0 applied | spec-payment-plans §11 row 7.1a: pure `core/shared/billing/payment-plan.ts`, one late fee per installment, autopay scope, correction refusals, rule 26 and the rule 18 change | §12 edge cases as tests | ☑ (Opus, 2026-12-14) `e740c653`, merged `29134d76`; 59 new tests. Pure `core/shared/billing/payment-plan.ts` (`coveredCharges`, `planInstallments`, `planLines`, `settleInstallments`, `planState`, rules, keys); `lateFeesToApply` one fee per missed installment (flat, percent of what is left, `greater_of` of the whole installment; repeat and cap per installment); autopay scope follows the plan's own switch (`plansOnAutopay`); corrections refuse plan charges except Waive; `dueDateLock` refuses plan charges; books rule 26 (five checks) and rule 18 adds a plan's cut back; rule 20 fix for a canceled brought-forward balance. Unit 12 to the cent under both apply orders. **For 7.1b:** write `metadata.plan_line.k` and `dedupe_key` `plan:<plan>:<n>:<k>`; installments group by plan and due date (a board end's same-date installments draw one fee; grouping by `n` is a one-line change). Shared note `7.1a-rules.md`. Conductor: full suite 12,466 in 815 files, typecheck clean, lint 67, audits 31, books green incl. rule 26 (0 plans) except transition-test 1/2/13 |
| 7.1b | Sonnet | 7.1a | §11 row 7.1b: payment-plan routes (preview, ask, withdraw, end ask), `settlePlan` in money approvals, worker holds and endings | Route tests | ☑ (Sonnet, 2026-12-14) `764ee2d3`, merged `d38dc610`; 39 new tests. Routes preview, ask, withdraw, end ask, plus a fifth `[id]/schedule` (board changes count or first date before deciding, spec §5.2); `settlePlan` in money approvals closes covered charges and bills installments (`plan_line.k`, `dedupe_key` `plan:<plan>:<n>:<k>`), a stopped run finishes without billing twice; worker holds charges while asked, ends plans for sold homes, marks late / paid off / running again; owner charges, desk, autopay and statements read plans. Route tests cover the §12 route cases with rules 18 and 26 green on a fake database. **Not run:** the owner-asks, two-seats-approve walk on payments-test (goes to 7.2/7.3). **For 7.3:** a waiver or move can still be asked on a charge after a plan ask covers it, and approving the plan closes that ask silently; refusing it up front would be kinder. Shared note `7.1b-routes.md`. Conductor: full suite 12,506 in 817 files, typecheck clean, lint 67, audits 31, books green except transition-test 1/2/13 |
| 7.2 | Sonnet | 7.1b | §11 row 7.2: `PlanAskSheet`, `PlanCard`, overdue-bill entry, approvals headline, desk chip, household detail | Walked in the browser | ☑ built (Sonnet, 2026-12-14) `92f24d14`, merged `ac399268`; 45 new tests. `PlanAskSheet` (ask link inside the pay sheet), `PlanCard` and `PlanSchedule` on the owner's Payments page, `Finance/ApprovalPlan.vue` on approvals, desk chip, household detail; `core/shared/billing/payment-plan-view.ts`; a sixth route `payment-plans/[id]/autopay` (spec: autopay changes on the plan card). **Not walked in a browser** (7.3's walk list in `7.2-screens.md`). **For 7.3:** a covered charge can open as canceled with no 'moved to payment plan' line; a waive or move asked after a plan ask is superseded silently. Conductor: full suite 12,551 in 820 files, typecheck clean, lint 67, audits 31, books green except transition-test 1/2/13 |
| 7.3 | Opus | all | §11 row 7.3: review, rule 26, §14 end-to-end (Unit 12 to the cent) | Clean | ☑ (Opus, 2026-12-14) **Phase 7 closed.** `ea253ae6`, `5acf897c`, `e4979e85`, `d0fc0932`, merged `5bf7f1ca`. Fixes, each with a failing-first test: a household is excluded from deciding its own plan (ask, reschedule, end); a plan whose household was deleted is withdrawn only by its asker or an admin; canceled (waived) lines reach the engine, so no second late fee; installments group by `plan_line.n`, not due date (spec §4.2 edited); a brought-forward installment now draws its fee; a waive or move on a charge an asked plan covers is refused; a covered charge's page says 'Moved to your payment plan'. Security review: nothing at 8+. **§14 end-to-end on payments-test** (Olive, Unit 201, real routes in an uncommitted vitest harness, app token and notices stubbed): preview $206.06 × 5 + $206.10 = $1,236.40 (interest_first); worker dry run posted nothing Dec 14 and Dec 20 (held); a $100 check before the decision; Tess and Avery approved → $206.06 × 5 + $106.10, 13 installment charges across both funds; a $206.06 check settled payment 1; books green, rule 26 11 checked. Test data written: Avery Admin added as a second board seat (secretary); Unit 201 charges described '7.3 e2e'; Unit 202 a $300 assessment due Dec 13 ('7.3 walk'). Note `7.3-review.md`. Conductor: full suite 12,573 in 822 files, typecheck clean, lint 67, audits 31, books green incl. rule 26 (11 checked on payments-test) except transition-test 1/2/13. **Walk done (Peter signed in as Olive, himself, Tess, Olive; 1280 and 375, light and dark):** every 7.2 item passes — ask link and sheet (stepper, autopay sheet, send, withdraw), 'Waiting on the board', /approvals read-only as a non-seat and Change Payments / Decide as Tess (a decline went to Rejected), running plan card, schedule, pay off $930.34, skeleton, desk chip, Plans tab and filters, household sheet, End Plan, 'Decide it in Approvals'; demo desk has no Plans tab. Walk fixes `672e2cc6`, merged `63d40eb6`: a plan payment's name no longer doubled (new payments only), each plan card names its home when an owner has two, an installment's page says 'Part of payment 6 of 6, $106.10 in all'. Conductor after that merge: 12,580 tests, typecheck clean, lint 67, audits 31, payments-test books green. **Lows:** the desk household sheet's same-titled rows now name their fund, and only the pressed Decide button says 'Saving…' (**fixed by the conductor, Peter's word, 2026-12-14**); the collapsing header briefly overlapping at 375 (not plan-specific) goes to 8.3. Test data: Olive's Unit 202 ask declined by Tess, the $300 charge open again. **For Peter:** keep or end Avery Admin's secretary seat on payments-test |

### Phase 8 — Close

| Id | Model | Package | Done when | Status |
|---|---|---|---|---|
| 8.1 | Sonnet | Test-community seed (1.11) and demo seed cover a split dues schedule, an assessment, autopay, a pay link, a pending ACH, a returned payment and a routed or swept reserve amount | Seed dry run shown; run on Peter's word | ☑ (Sonnet, 2026-12-14) `00868ccb`, merged `44429567`. Both seeds now write a split dues schedule, assessments, autopay, a pay link, a pending ACH, a returned payment and a payment plan; reserve money: payments-test gets a routed payout, the demos keep their $1,500 transfer. Rows only (but payments-test's saved test card); nothing charged or paid out at Stripe. Dry runs: payments-test would delete its Phase 4–7 walk data (59 charges and allocations, 19 payments, 16 approvals, 8 opening adjustments and the opening, 3 pay links, 3 payouts, 3 schedules, 2 plans, 2 payout runs, 2 deposits, 1 saved card) and write 5 base charges, 2 split schedules, one of each payment state, fund openings $5,000 / $12,000; demo and demo-classic delete nothing, write 2 schedules and the payment states incl. a 6-payment plan. Writes simulated without saving: books green on all three. The 'Reset test data' button resets payments-test the same way. After a reset never run `sync-stripe-payouts.ts --apply` on payments-test (old payouts come back, rule 25 fails). Once deployed, the nightly demo reset writes these rows. Possible money bug read from code (a completed reserve sweep may count twice in fund balances), not reproduced: proposed as its own session. Note `8.1-seed.md`. Conductor (with 8.2): full suite 12,591 in 824 files, typecheck clean, lint 67, audits 31, books green except transition-test 1/2/13. **Seeds run for real (Peter's word, in the 8.1 session, 2026-12-14):** payments-test reset and reseeded, demo and demo-classic topped up; conductor check: books balance on all three Follow-up `f8d54a09` (merged by the conductor): the billing and digest workers, which call SendGrid directly, honour `OUTBOUND_EMAIL_ONLY_TO`; with Peter's OK the variable (his address only) is in the local `.env` of the main checkout and payments-easy. Conductor: 12,594 tests in 825 files, typecheck, lint 67, audits 31 |
| 8.2 | Haiku | Docs: mark stale lines in plan-payhoa-parity §1 and plan-funds-and-ar's header, update billing-cron.md, reminders.md and connect-activation-runbook paths, add the release note | Docs agree with the code | ☑ (Haiku, 2026-12-14) `4b7fbbe3`, merged `07e21f60`. `plan-payhoa-parity.md` §1: seven stale rows marked done (ACH partly: activation open); `plan-funds-and-ar.md` header coverage note; `billing-cron.md` rewritten to match `scripts/billing-worker.ts` (payment-plan pass, held charges, QuickBooks-led skip, per-due-date autopay, pay-link secrets) plus the 14:00 UTC route-payouts job and a table of every scheduled job; `reminders.md` (contract-end coverage, 7-day expired span, pay link in dues emails); `connect-activation-runbook.md` paths (`app/…`, repo root, `.env`); release note `2.2` (2026-12-14) in `core/shared/app/release-notes.ts`, live once `pnpm release:minor` bumps `package.json` from 2.1.0. Conductor: parity §2's 'never pays anyone out' annotated for routed payouts. Left: runbook §7 'payouts not yet matched' unverified; `public-policy-audit` job has no doc. Note `8.2-docs.md` |
| 8.3 | Opus | Full suite, typecheck, lint, audits, `check:phone`, `check:books` on both demo communities; role walk of every money screen; reproduce and fix the collapsing header that briefly overlaps the page title at 375 (from 7.3's walk) | All green; this file's status set to closed with a Shipped section | ☑ (Opus, 2026-12-14) `0568fcd4`, `c3fe230f`, `bd092167`, this close. **Sweep double count was real and is fixed** (`0568fcd4`): a done I Moved It transfer moved fund balances a second time (Reserve's $106.67 share read $213.34, Operating $319.99). Fund balances, the one-fund report and the fund page now leave out rows I Moved It wrote (`isBankMove`, known by the sentence it writes as the reason; no schema change, Peter's call); `dueBetweenFunds` still reads them as settlements; hand transfers, bank pairs and the demo's monthly contribution still move balances. **Header at 375 fixed** (`c3fe230f`): the bar's name and page title shared one cell and cross-faded over the same 240ms; now the line leaving goes in `--motion-fast` and the other waits (sampled in the browser: no frame with both visible). **Payout map Waiting** (`bd092167`, found in the walk): a returned bank payment that never cleared still counted ($880 for $700); each payment is now netted with its returns. Walked in the browser (port 3003, payments-test, Stripe test mode, `stripe listen` forwarding): owner (Olive) at 375 and desktop, paid $250 with the saved test Visa; Cole's pay link at 375, paid $450 with 4242; Tess: desk, household sheet, pay link copy, Payouts tab and sheet, Reports (26 checks pass), launch letter (not sent), 375 with no overflow; Olive asked a plan for a $210 test charge, Tess and Avery approved it; Avery (admin): Setup › Funds and payout map, desk Plans tab; manager: `/manage/receivables` and the household sheet at 375, kept out of Approvals; Peter as App Admin: desk and Go live checklist. `b670f5a8`'s two fixes seen on screen: same-titled charges name their fund (Operating / Reserve), and only the pressed Decide button says Saving…. Lows and design calls in §15 and note `8.3-final.md`. Checks at the close: full suite 12,600 tests in 827 files, typecheck clean, lint 0 errors / 67 warnings, 31 audits green, `check:phone` pass (on 3003), books balance on demo, demo-classic and payments-test. Conductor: merged `1b456eb4`; full suite 12,600 in 827 files, typecheck clean, lint 67, audits 31, books balance on payments-test, demo, demo-classic (transition-test 1/2/13 as known). **Plan closed 2026-12-14.** |

---

## 6. Order and what can run together

    Phase 0 ──► Phase 1 ──► Phase 2 ──► Phase 3 ──► Phase 5
                   │                                  ▲
                   └──────► Phase 4 ──────────────────┤
                               └──► Phase 6 ──► Phase 7 ──► Phase 8

**The past-books worksheet goes before Phase 5** (Peter, 2026-12-13). After 3.4,
the conductor runs `docs/plan-past-books-worksheet.md` §5 (PB.0 to PB.9, PB.A already done) under
these same §7 rules, then Phases 5 to 8. PB.1 is a schema stop. The worksheet's fund figures come
first because Phase 6 routes each fund's money and a community with mixed past money needs them
settled; Phase 5's import (5.1) reuses the worksheet's CSV parser where it can.

    Phase 3 (3.3, 3.4) ──► Past books (PB.0–PB.9) ──► Phase 5 ──► Phase 6 ──► Phase 7 ──► Phase 8

Packages run **one writer at a time** in the main checkout. Phases 2 and 4
touch different screens but share the quote, the record sheet and the nav
registry, so they are run in sequence, Phase 2 first: owners paying is the
product.

Read-only packages (S0, R1, R2, the spec packages) may run beside a writer.

### The site update is done (2026-12-12)

The UX rollout finished with W12.5 on `main`; the hold on Phase 2 onward is
lifted (Peter, 2026-12-12). The conductor keeps the `payments-easy` worktree:
each package's worker branches from `payments-easy`, the conductor
fast-forwards `payments-easy` to the checked commit and, while the main
checkout is quiet, fast-forwards local `main` to it too. If another session
starts work in the main checkout, `main` is merged into `payments-easy` before
every package and `payments-easy` goes back to `main` at the end of each phase.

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
| Treasurer records a check seen at the bank | 2 taps |
| Treasurer answers "who has not paid this month?" | 0 taps: it is the first screen |

---

## 10. Decided

(The conductor records Peter's §4 answers here, dated.)

1. **The owner pays the fee by default; each community can switch to absorbing
   it** (Peter, 2026-12-11). The switch is in Setup › Payments. With the owner
   paying, the association receives 100% of the dues. Bank payment carries a
   small flat fee and card a percentage, so owners are steered to bank. A free
   way to pay (a mailed check) always remains. Still open, under Q2: the
   amounts and the platform's share, with the bank share flat or capped.
   Package R1 checks card-network and state surcharge rules before 1.2 builds
   it; where a card type may not be surcharged, the community absorbs that fee.

2. **Fees and the platform's share** (Peter, 2026-12-11). Bank (ACH): the owner
   pays **$3.00 flat**. Credit card: the owner pays **3%** where card rules and
   the community's state allow it. Debit and prepaid cards, and states that ban
   surcharges (R1, §12), carry no owner fee; the association covers Stripe's
   cost. The platform keeps what is left of the owner's fee after Stripe's cost
   and never less than zero; when Stripe's cost is more than the fee (a bank
   payment over $375, at most $2), the association covers the gap. **Today's 2%
   application fee is removed.** Every number (bank fee, card percent, the
   banned-state list) is a setting, changeable without code. Per-payment fees
   will not fund the platform; platform revenue (for example a per-home
   subscription) is a separate decision outside this plan.

3. **Fund routing: Option A** (Peter, 2026-12-11), per R2: manual payouts with
   `destination`, the platform adds the accounts by API, our own ledger decides
   each amount. Fallback where an account is not added: "Operating owes Reserve
   $X", "I moved it", bank feed confirms. One real Express test account is
   onboarded in the browser before 6.2.

4. **Pay without signing in: yes** (Peter, 2026-12-11). Shows unit, amount due
   and lines only; expires after 60 days; can be turned off per community.

5. **Autopay scope** (Peter, 2026-12-11): "dues only" (default) or
   "everything, including assessments", optional monthly ceiling; runs on the
   due date, never early; one retry three days after a failure. **Notice per
   Reg E 1005.10(d) (R1): written notice at least 10 days before a run whose
   amount differs from the last one**, plus a reminder three days before every
   run. Sign-up is a written authorization the owner keeps a copy of.

6. **Returned-payment fee** (Peter, 2026-12-11): off by default; a flat amount
   per community, posted to Operating, waivable like any charge.

7. **Payment plans** (Peter, 2026-12-11): Phase 7, last, as §4 Q7 describes.

8. **In-app refunds: yes** (Peter, 2026-12-11): admin only, through money
   approvals, full or by line.

9. **Test mode per community, with test users who can pay** (Peter,
   2026-12-11). The test organization runs Stripe in test mode whatever the
   rest of the platform does, so the whole system can be demonstrated and
   tried: a signed-in test owner pays by test card and test bank, turns on
   autopay and uses a pay link; a test treasurer and a test manager work the
   other side. Built in packages 1.10 and 1.11. The open public demo, which
   anonymous visitors can enter, keeps refusing payments for now (my
   recommendation, not yet confirmed by Peter): opening it invites abuse of the
   test account even though no money moves.

10. **Owner payments are direct charges on the community's Stripe account**
   (Peter, 2026-12-12, spec-payments-owner D-1). Every owner payment, not only
   autopay, is charged on the connected account, with one Stripe customer per
   member there, so saved methods and autopay share one card or bank. The fee
   comes back as the application fee. The community's account pays Stripe's
   fees and carries disputes. Phase 1's quote and books-check rules for
   destination charges are revised in 2.2a (Opus). spec-payments-owner D-2 to
   D-17 are adopted as recommended.

11. **Open: restricted funds in one payment** (§13 H). Recommendation: keep
    one bill and one Pay; Phase 6's routed payouts put each fund's money in its
    own account. If the law for a community's state requires that reserve or
    assessment money never passes through the same balance as operating money,
    a per-community switch makes the one Pay tap two payments, one per account.
    Package 6.0 checks the rule for Florida from the statute before 6.1 starts.
    **Decided (Peter, 2026-12-13): A by default** (one bill, one Pay, routed
    payouts or the guided sweep). **Each community chooses the law it follows
    by region**: a state, and within Florida, condominium (Ch. 718) or HOA
    (Ch. 720); a community's choice is what Phase 6 (and anything later that
    depends on the statute) reads. 6.0 reads 718 and 720 from the statute and
    says whether either forbids the short shared Stripe balance; where one
    does, the two-payment switch (B) is that law's default. 1033 Lenox
    follows Ch. 718. The existing late-fee preset (`collection_rules_preset`,
    `fl_condo`/`fl_hoa`, 4.9) is a one-time preset, not this setting; 6.0
    says whether the new setting suggests it.

12. **Interest on late amounts: an option per community** (Peter, 2026-12-12; the
    statute reading in spec-payments-desk D-41 adopted by Peter the same day:
    simple interest for condos and HOAs, on unpaid assessments only, rate capped
    at 18%, a Florida HOA preset beside the condominium one, and the late-fee
    percent taken of each installment),
    off by default. Built in 4.9. From Peter's research on Fla. Stat.
    § 718.116(3) (the 4.0 spec confirms each point from the statute's text
    before a preset is built):
    - Condominium associations charge interest from the due date until paid,
      at the declaration's rate, or 18% a year if it gives none.
    - Interest is simple: on unpaid assessment amounts, not on earlier
      interest or late fees, unless the declaration says otherwise.
    - The administrative late fee needs the declaration or bylaws to allow it
      and is capped at the greater of $25 or 5% of each late installment.
    - **A payment must be applied to interest first, then late fees, then
      collection costs and attorney's fees, then the assessment**, whatever the
      owner writes on the check.

    What this changes: the app's default order today puts assessments before
    fees, the reverse of that rule, so a Florida condominium needs the new
    order in 4.9 before it collects late money through the app. Homeowners'
    associations fall under a different chapter (720); the spec checks it
    separately.

13. **Three calls left by the 4.6 review** (Peter, 2026-12-13, the
    conductor's recommendations). Built in 4.13.
    - **Move and Waive are the board's ask, not a manager's.** A manager with
      the `projects` grant can no longer ask to move or waive a charge; the
      desk spec §8 wins over the earlier approvals spec. Managers ask the board.
      Amended the same day (Peter): a per-community setting, **off by default**,
      lets managers with the `projects` grant ask to Move or Waive again; the
      board still approves every ask. Built in 4.14.
    - **A one-seat board can issue a credit.** When the only board seat asked
      for the credit, an HOA Admin may approve it; with two or more seats the
      asker still cannot approve her own.
    - **Lowering the finance level to Collect pauses Reserve lines.** A dues
      schedule line that bills a fund the level no longer offers stops
      generating charges, and the schedule shows a note saying why; raising
      the level again resumes it from the next due date, with no back-billing.
    - **Rulings on the pause** (Peter, 2026-12-13, after 4.13 built it):
      lines pause whenever funds are off (the level, an unset level, or the
      funds toggle); a bill that comes due while paused is never billed; a
      change to existing dues keeps a paused line, and a new line in another
      fund is refused. Lowering the level warns which dues lines will stop, and
      the autopay estimate leaves them out. **A pay-ahead payment priced before
      the pause still posts its months**: the owner paid them into that fund.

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

To hand the run to a new conductor mid-plan (first used 2026-12-13, after
Phase 4, 4.12–4.14, 3.1 and 3.1b), open a fresh Opus session in the main
checkout and paste:

```text
Resume docs/plan-payments-easy.md as conductor from Phase 3 (3.5 next, then 3.2, 3.3, 3.4), then Phases 5 through 8 to the end. Read §3, §5, §6, §7, §10 and every status row first; the payments-easy worktree is /Users/peterhoffman/Sites/hoaconnect/hoaconnect-payments-easy and main fast-forwards to it after each merge. Start each package in a fresh nested session (own worktree, source branch payments-easy) on the model its row names, merge and check it yourself (full suite, typecheck, lint at 67, check:books with transition-test the known exception), and record its status row. Worktrees have no .env: run Directus commands with npx dotenv -e /Users/peterhoffman/Sites/hoaconnect/hoaconnect/.env and never copy or print it; run a package's schema dry run yourself from the main checkout and give me the apply command. No browser previews except in a review package, which asks me first. Commit locally, never push, keep Stripe in test mode, do not use Fable unless the escalation rule is met (tell me first), and stop only for what §7 rule 2 lists.
```

## 12. Research findings

### R1 — Fee and notice rules (2026-12-11)

Scope: HOA Connect fee design from `docs/plan-payments-easy.md`. Card fee = processing fee passed to the owner (default) or absorbed by the community. ACH = flat fee. Check = always free. Research only; no repo files touched.

Legend: **[confirmed]** = read in an official text I fetched. **[snippet]** = official page seen only as a search snippet (page blocked to my fetcher). **[secondary]** = vendor, law-firm or news source. **UNCONFIRMED** = not stated in any official source I could read.

---

## 1. Card surcharge vs convenience fee

**Visa (credit only, cap, notice, disclosure)**
- Visa permits surcharges on **credit cards only**. Debit and prepaid are excluded. [confirmed, Visa Canada FAQ] https://www.visa.ca/content/dam/VCOM/regional/na/canada/Support/Documents/surcharging-faq-businesses-en.pdf
- US cap is **3%** (lowered from 4% effective 2023-04-15), and a surcharge may not exceed the merchant's discount rate. [secondary, law firm alert] https://www.afslaw.com/perspectives/alerts/visa-reduces-its-merchant-surcharge-cap-3-effective-april-15-2023-merchants . Stripe's official docs also state 3% for US credit cards. [confirmed, Stripe] https://docs.stripe.com/payments/cards/surcharge
- Notice: merchant must give advance notice (30 days cited) to its acquirer, and possibly to Visa. The Visa form is at https://usa.review.visa.com/Forms2-0/merchant-surcharge-notification-form.html . Whether Visa itself still needs notice is **UNCONFIRMED**; sources disagree.
- Disclosure: the surcharge amount must be shown at point of entry and at point of transaction, and on the receipt. [confirmed, Visa Canada FAQ; US Table 5-5 is UNCONFIRMED, I could not extract the US rules PDF]
- Refunds: the surcharge must be refunded in full on a full refund and pro-rated on a partial refund. [confirmed, Visa Canada FAQ and Stripe docs]
- Visa's Canadian FAQ says a merchant that surcharges Visa credit cannot also apply a service fee to Visa credit transactions. [confirmed, Visa Canada FAQ] US equivalent **UNCONFIRMED**.

**Mastercard**
- Mastercard permits surcharging of **credit cards only**; debit and prepaid are prohibited. [snippet, Mastercard US page] https://www.mastercard.com/us/en/business/support/merchant-surcharge-rules.html . The Canadian FAQ says the same. [confirmed, Visa Canada FAQ does not cover this; Mastercard CA PDF blocked]
- Cap: **4%** US ceiling, and never above the merchant's acceptance cost. [snippet] Same URL. Advance notice of at least 30 days to Mastercard and the acquirer. [snippet]
- Mastercard surcharge FAQ: a surcharge on Mastercard credit may be required to match other brands. **UNCONFIRMED** (FAQ PDF blocked).

**Surcharge vs convenience fee (the key distinction)**
- A **surcharge** is tied to the payment method (credit card), can be percentage-based, and is capped. [confirmed, Stripe convenience-fee page] https://stripe.com/resources/more/convenience-fees
- A **convenience fee** is tied to a bona fide *alternative payment channel* (e.g., online when the standard channel is in person or by mail), must be a **flat amount, not a percentage**, must appear as a separate line, and the customer must be able to cancel and use the standard channel. [confirmed, Stripe] Same URL.
- Stripe: no genuine standard channel means no convenience fee. [confirmed, Stripe] Same URL.
- Canada: Visa says convenience fees are **not permitted** in Canada. [confirmed, Visa Canada FAQ]. US convenience-fee rules in Visa and Mastercard rulebooks: **UNCONFIRMED**. I could not read them.
- **Applies to HOA dues?** Not determinable from sources. The "bona fide alternative channel" test depends on the community offering a check at no fee, which the decision already provides. So a flat fee on online ACH is the most defensible form. A percentage card fee is a surcharge and must follow surcharge rules. An interpretation that a flat card fee counts as a convenience fee is **UNCONFIRMED** and should not be relied on.

## 2. US states that ban or limit credit card surcharges

Source for the list: NCSL compilation, which cites statutes. https://www.ncsl.org/financial-services/credit-or-debit-card-surcharges-statutes [confirmed as to what NCSL says; the statutes themselves were checked only where noted]. The NCSL page is undated; its state count is not reconciled with vendor lists.

| State | Cite (per NCSL) | What it does | Debit? |
|---|---|---|---|
| California | Cal. Civ. Code §1748.1 | Bans credit card surcharge; treble damages for willful violation. Federal court declared unconstitutional in *Italian Colors* (2015), appeal pending per NCSL | Credit only (per NCSL text) |
| Colorado | Colo. Rev. Stat. §5-2-212 | Bans surcharge on credit or charge card | Credit/charge only |
| Connecticut | Conn. Gen. Stat. §42-133ff | Bans surcharge on **any method of payment**, including "electronic means" | **Yes, and ACH-type payments too** (per NCSL text) |
| Florida | Fla. Stat. §501.0117 | Bans surcharge; exempts a tuition/student convenience fee | Credit only |
| Kansas | Kan. Stat. Ann. §16a-2-403 | Bans surcharge on credit or debit card | **Yes** |
| Maine | 9-A M.R.S. §8-509 [confirmed, fetched] https://legislature.maine.gov/statutes/9-A/title9-Asec8-509.html | Bans surcharge on credit or debit card; governmental entities exempt if cost-based | **Yes** |
| Massachusetts | Mass. Gen. Laws ch. 140D §28A | Bans surcharge | Credit only (per NCSL) |
| Minnesota | Minn. Stat. §325G.051 [confirmed, fetched] https://www.revisor.mn.gov/statutes/cite/325G.051 | **Limit, not ban**: surcharge allowed up to **5%** of price, with oral and posted notice; $500 civil penalty and refund | Credit or charge card (per statute text) |
| New York | N.Y. Gen. Bus. Law §518 | Bans surcharge on credit or debit card; challenged (see *Expressions Hair Design v. Schneiderman*, US S. Ct. 2016 argument) | **Yes** (per NCSL) |
| Oklahoma | Okla. Stat. tit. 14A §2-211 | Bans surcharge on credit or debit card (money-transmitter exception in some subsections) | **Yes** |
| Texas | Tex. Bus. & Com. Code §604A.001 et seq. | Bans surcharge on **debit or stored-value card** (government entities exempt) | **Yes, debit/stored value only** |
| Puerto Rico | P.R. Laws Ann. tit. 10 §11 | Bans surcharge | Per NCSL |

- **Limits / disputed:** Florida and Texas statutes are reported unenforceable in some courts. [secondary]. New York's statute has been litigated. Status of each challenge is **UNCONFIRMED**.
- **Georgia** (Ga. Code §13-1-15): allows a nonrefundable convenience fee on "electronic means" payments, including electronic checks, at actual cost or average cost, but only with a free check/cash option and only for listed loan and contract types. HOA dues are **not** in the listed scope. [confirmed in NCSL excerpt; scope section (e) read]
- **Not checked:** the other ~35 states. Per NCSL, they have no statute. **UNCONFIRMED** until checked against each state's current code.
- **Whether HOA dues count as a "sale" or "sales transaction"** under these statutes is **UNCONFIRMED**. Several (CT, ME, KS, OK, NY) say "seller in a sales transaction".
- Vendor counts (3 bans, 11 states, 22 states) disagree. Use the table, not a vendor count. [secondary]

## 3. Fee on ACH / bank payment: network or state limit

- **Network (Nacha):** no cap on fees charged to the owner for an ACH payment found in any source I could read. Nacha's rule text is behind a paywall. The Nacha page I could reach does not contain the rule text. [confirmed as to absence in the pages I read: https://www.nacha.org/rules ] Nacha fee rules: **UNCONFIRMED**.
- **Card network:** Visa and Mastercard surcharge rules apply to card transactions only, so a flat ACH fee is outside them. [derived from section 1]
- **Reg E:** no fee cap. Reg E governs disclosure and authorization, not fee amount. [confirmed: https://www.consumerfinance.gov/eregulations/1005-10/2013-06861 ]
- **State:** CT's ban covers electronic means (see table). Georgia's convenience-fee statute allows it but is out of scope for HOA dues (see section 2). Other states: **UNCONFIRMED**.
- Net: a flat ACH fee has **no identified network cap**, but is blocked in CT, and state-by-state checking is still needed.

## 4. NACHA and Reg E notice for varying-amount autopay

**Reg E (consumer accounts, ACH debits) — confirmed**
- 12 CFR 1005.10(b): preauthorized EFTs from a consumer account must be authorized by a writing signed or similarly authenticated by the consumer, and the person obtaining it must give the consumer a copy. [confirmed: https://www.consumerfinance.gov/eregulations/1005-10/2013-06861 ]
- 12 CFR 1005.10(d)(1): when a preauthorized EFT **varies in amount** from the previous transfer under the same authorization, or from the preauthorized amount, the payee or institution must send written notice of the amount and date **at least 10 days before** the scheduled transfer. [confirmed, same URL]
- 12 CFR 1005.10(d)(2): the consumer may be offered the option of notice only when a transfer falls outside a specified range or differs by more than an agreed amount. The consumer must be told of the right to notice of all varying transfers. The range must be one the consumer could reasonably anticipate and must be disclosed at authorization. [confirmed, same URL and Interp. 10(d)(2)]
- Interpretation 10(d)(1): a preexisting authorization does not violate the regulation if the payee failed to give varying-amount notice. [confirmed: https://www.consumerfinance.gov/rules-policy/regulations/1005/Interp-10 ]

**Nacha — UNCONFIRMED**
- Secondary sources (First Horizon guide, SHAZAM newsletter) say the originator must send notice of a changed amount **10 calendar days** before the debit when the amount changes or falls outside the agreed range, and **7 calendar days** for a schedule-date change. [secondary] https://www.firsthorizon.com/-/media/Files/UnderstandingACH.pdf
- Nacha's rule text was not readable. Treat 10 days as the working figure (it matches Reg E), but confirm the Nacha OR section and any 7-day schedule rule before implementation.

**Card autopay**
- Reg E does not govern credit card autopay. Notice rules for varying card recurring charges under Visa/Mastercard rules: **UNCONFIRMED**.

## 5. What this means for 1.2 and 1.5

**For 1.2 (card fee / pay sheet)**
1. **Do not surcharge debit, prepaid, or stored-value cards.** Surcharge only credit cards (Visa and Mastercard credit; per official rules, Visa Canada FAQ and Mastercard snippet).
2. **Credit-card % fee is a surcharge, not a convenience fee.** It must not exceed 3% (Visa) or 4% (Mastercard) US caps and never the merchant's acceptance cost. Stripe's `surcharge` feature is limited to credit cards in the US with a 3% max. [confirmed, Stripe]
3. **Before the fee can be charged:** notify the acquirer (and Visa, if still required; UNCONFIRMED) at least 30 days ahead. Store the notice date. Block the fee for the community until it is sent.
4. **Pay sheet must show, before payment:** the exact surcharge dollar amount and total, that the surcharge is charged by the community, and that it applies to credit cards only. Show a cancel or choose-another-method option. [confirmed, Stripe docs and Visa Canada FAQ]
5. **Receipt:** show the surcharge as a separate line. [confirmed]
6. **Refunds and disputes:** refund the surcharge in full on a full refund and pro-rata on a partial refund. [confirmed]
7. **State block list:** do not surcharge at all in CT, ME, MA, FL (except tuition), KS, OK, NY, TX (debit only), CA, CO, PR. Confirm each state's current code and whether HOA dues count as a "sale". Minnesota allows up to 5% with posted and oral notice. Treat all of this as UNCONFIRMED until checked.
8. **Flat ACH fee:** not covered by card network rules. Design it as a flat convenience fee on an alternative channel with a free check option. Check CT and any other states before launch.

**For 1.5 (autopay notice)**
1. For ACH autopay with a **varying amount**, send written notice of the amount and date **at least 10 days before** each debit. [confirmed, 12 CFR 1005.10(d)(1)] Nacha's 10-day figure matches but is UNCONFIRMED.
2. **Authorization text** must be a writing signed or similarly authenticated by the owner, and the owner must receive a copy. [confirmed, 12 CFR 1005.10(b)]
3. If the owner opts for "notice only outside a range", the authorization must state the range, and it must be one the owner could reasonably anticipate. [confirmed, 1005.10(d)(2) and Interp.]
4. Any fee that varies with the amount (e.g., percent card fee) on autopay: treat as a surcharge with the same 30-day notice, and the notice must go out before the first charge. UNCONFIRMED for card autopay.
5. Reg E does not reach card autopay. Card autopay notice rules are UNCONFIRMED and need separate research.

---

## Gaps and next steps
- Visa US Core/Product rules text (Table 5-5, 30-day notice, US convenience-fee rules) not extracted; the PDF uses glyph-ID encoding. Fetch via a PDF tool or get the Visa rules from the acquirer.
- Mastercard US surcharge rules and FAQ: blocked (403). Fetch from a browser or get from the acquirer.
- State statutes: only CT (secondary), CA, FL, KS, MA, OK, NY, TX, PR cited via NCSL. Check each state's official code before launch.
- Nacha rule text (variable amount, schedule change): paywalled; not read.
- Reg E 10-day rule is confirmed. The Nacha equivalent is unconfirmed.

### R2 — Stripe routing proofs (2026-12-11, test mode)

Key used: `STRIPE_SECRET_KEY_TEST` (checked `sk_test_` before every run; `/balance` returned `livemode:false`). No live call made. Test objects: one Express account (`acct_1Ulb15…`) and one Custom account (`acct_1Ulb1b…`), both **deleted** afterwards; the platform payment-method-domain `example.com` could not be deleted and was set `enabled:false`.

**Caveat on method.** An Express account cannot be finished by API: `tos_acceptance` is refused ("cannot accept the ToS on behalf of accounts where requirement_collection=stripe, which includes Standard and Express"), so it stays `charges_enabled:false` without the hosted onboarding. Money-movement proofs below therefore ran on a **Custom** account with the same payout settings; the Express account was used for the external-account calls only. Charge and payout behaviour belongs to the account's balance, not to its dashboard type, but a real Express test account should be onboarded once in the browser before Phase 6 builds on it.

**1. Payout to a chosen external account — YES (mechanics); second account via API — YES; via Express dashboard — UNCONFIRMED**
- `POST /v1/accounts` (`settings[payouts][schedule][interval]=manual`) → schedule `manual`.
- `POST /v1/accounts/{id}/external_accounts` ×3 more, all USD → accepted; list shows 4 USD bank accounts, one `default_for_currency:true`. Same on the Express account (3 USD accounts, API accepted).
- `POST /v1/payouts` with `Stripe-Account`, `destination=ba_…`, `amount=3000` → `paid`, `destination` = the chosen account (not the default). A second payout to a second account (`000123456789`) → `pending`. Stripe's test account `000111111116` deliberately fails the payout (`failed`, `payout_failure` balance txn) — useful for the failed-payout path in 6.0.
- On the Express account, `POST /payouts` with `destination` of a non-default account got past validation and failed only for "insufficient funds" (no balance).
- Who adds: platform API works for Express (above); docs: ["Manage payout accounts for connected accounts"](https://docs.stripe.com/connect/payouts-bank-accounts) say to use the create-bank-account endpoint to add rather than replace, and the new one is default only if `default_for_currency=true`. Whether the Express dashboard lets the owner add a second **same-currency** account: docs found only cover non-primary currencies, so **unconfirmed**. Plan on the platform adding accounts by API (bank details via Stripe.js bank-account token), not on the owner doing it in the dashboard.
- Gotcha: `GET /balance_transactions?payout=po_…` is **refused for manual payouts** ("can only be filtered on automatic transfers"). So "what is inside a payout" must come from our own ledger and the metadata we set (`metadata[fund]` on the payout), not from Stripe's payout reconciliation.

**2. Direct and destination charges both feed the balance and pay out — YES**
- Direct: `POST /payment_intents` with `Stripe-Account`, `application_fee_amount` → succeeded; balance txn `charge`, fee 275 (processing) + app fee.
- Destination + `on_behalf_of`: `transfer_data[destination]`, `on_behalf_of` → succeeded; connected balance gets a `payment` txn (`py_…`).
- Destination, no `on_behalf_of`: succeeded, same balance txn type.
- All three were paid out from the same balance with `destination=` (3000 and 2000 payouts above).
- App today: **destination charge without `on_behalf_of`**, plus `application_fee_amount` (default 2%) — `core/server/api/stripe/paymentintent.post.ts:204-206` (falls back to a platform charge if the org has no active connected account). `on_behalf_of` is not used. `core/server/api/stripe/connect/setup-intent.post.ts:70` uses `stripeAccount` (direct, for saving methods).

**3. Per-charge availability — YES, with one extra hop for destination charges**
- Direct charge: balance txn on the connected account has `source=ch_…`; `GET /charges/{id}?expand[]=balance_transaction` gives `status` (`pending`/`available`) and `available_on` (a card `pm_card_visa` charge: `pending`, `available_on` 2026-12-15 for a 2026-12-11 charge; `pm_card_bypassPending` is `available` at once).
- Destination charge: the connected balance txn source is `py_…`. Chain: `py_` → `source_transfer` (`tr_…`) → `tr.source_transaction` = platform `ch_…` → `payment_intent`. `tr.transfer_group` = `group_<pi_id>`; `ch.metadata` carries our `fund`. The `py_` and the platform charge are different balance transactions; `available_on` for the money the owner association can pay out is the `py_` one on the connected account.
- So "collected and now available per fund" = sum `net` of connected-account balance txns with `status=available`, grouped by the fund we stored in metadata/allocations, minus refunds, fees and earlier payouts. Pending/available is queryable per txn, so a holdback window is simple. Also: put `metadata[fund]` on the PaymentIntent *and* on `transfer_data`-side charges; our own allocations remain the source of truth.

**4. Financial Connections balance check before ACH — PARTLY (API available; price not confirmed from an official page)**
- Test-mode calls that succeeded on a connected account (`Stripe-Account`): `POST /setup_intents` with `payment_method_options[us_bank_account][financial_connections][permissions][]=payment_method&…=balances` → accepted; `POST /financial_connections/sessions` with `account_holder[type]=customer` and `permissions=[balances,payment_method]` → created.
- Real flow: collect via Stripe.js Financial Connections / Payment Element with the `balances` permission, then `POST /v1/financial_connections/accounts/{id}/refresh` with `features[]=balance`, read `balance` (async; `next_refresh_available_at`), compare with the amount before confirming the PaymentIntent. Docs: [Access balances](https://docs.stripe.com/financial-connections/balances), [Refresh](https://docs.stripe.com/api/financial_connections/accounts/refresh).
- Cost: Stripe's [Connect cost passthrough page](https://docs.stripe.com/connect/cost-passthrough) lists a "Connections balance refresh" fee but I could not get a US dollar figure from an official page (one Swiss page shows CHF 0.10 per successful balance call; the US verification fee shown is $1.50 per instant verification). **Treat the per-refresh price as unconfirmed; read it from stripe.com/pricing before Phase 6/2.x decides.** Not run end to end: it needs the hosted bank-login UI.

**5. Apple Pay / Google Pay domain registration — YES**
- `POST /v1/payment_method_domains` with `domain_name=…` and `Stripe-Account: acct_…` → created; `apple_pay.status=active`, `google_pay.status=active` (test mode does not need the verification file). Same call without the header registers on the platform.
- Docs ([Register domains](https://docs.stripe.com/payments/payment-methods/pmd-registration), [Account capabilities](https://docs.stripe.com/connect/account-capabilities)): **direct charges** → register on each connected account (API with `Stripe-Account`, not the Dashboard); **destination charges / separate charges and transfers** → register on the platform account; the domain must be registered for whichever account runs the charge. Works for both. Direct and `on_behalf_of` charges also need the wallet capability on the connected account. Our app (destination charges, no `on_behalf_of`) needs only the **platform** registration of each domain it serves wallets on (the main domain and each community subdomain/custom domain, each separately).

**Verdict on Option A: YES, feasible in test mode** — manual payouts with `destination` to a chosen bank account worked on an account with four USD external accounts, fed by direct and destination charges. Build it with the platform adding accounts by API and our own ledger deciding the per-account amounts (Stripe cannot itemise a manual payout); confirm the Express-dashboard path for adding a second account and onboard one real Express test account before 6.2.

---

## 13. Reviewed: the QuickBooks Bridge plan (2026-12-12)

Source: `~/Projects/HOA Connect/# Plan: QuickBooks Bridge, Explicit Paym.md`.
It was written without sight of this codebase: it names collections that do not
exist (`payment_attempts`, `occupancies`, `close_snapshots`) and says there is
no `pnpm typecheck`. Its ideas are judged here on their merits.

### What the conductor does with this section

The Phase 2 and Phase 4 specs were written before these packages existed.
Before any build package starts:

1. **4.0b (Opus):** amend `docs/spec-payments-desk.md` for 4.7 to 4.10, and
   fold every field they need into `scripts/add-desk-fields.ts` so Phase 4
   still has **one** schema apply: the unit on `payment_transactions` and on
   manual charges; a payment with no household (unidentified); the interest
   rate and switch; the `interest` and `collection_cost` charge types; the new
   apply order as an `allocation_order` choice; fund class names for the pack;
   the `bookkeeper` grant.
2. **2.0b (Opus):** amend `docs/spec-payments-owner.md` for 2.7, and so that
   the pay sheet's "what this covers" text follows the community's apply order.
3. 3.5 joins the Phase 3 spec when 3.0 is written.

Status (conductor, 2026-12-12): 4.0b ☑ `a92932d0` (desk D-36 to D-52, build
order 4.1, 4.3, 4.2, 4.4a, 4.4b, 4.5a, 4.5b, 4.7, 4.9a, 4.9b, 4.8, 4.10, 4.6;
still one schema apply). 2.0b ☑ `1de70170` (owner D-60 to D-66, 2.7 after 2.4),
reconciled with 4.0b in `6f5b5e08`. D-41 (the statutes against Decided 12)
waits for Peter.

4.0c ☑ `97c1ee07` (desk §21, books rule 20, D-70 to D-80; D-76 and D-78 built as recommended unless Peter objects). 4.11 (Peter, 2026-12-12) needs **4.0c (Opus)**: amend the desk spec for 4.11 and fold its fields into
`scripts/add-desk-fields.ts`. So that a community can start in January, the conductor runs
Phase 4 straight after Phase 2 (4.0c, then 4.1's apply, 4.11, then the rest of Phase 4), and Phase 3
after it; Phase 3 depends only on Phase 2.

### Adopted

| | Idea | Where it went |
|---|---|---|
| A | A CSV posting pack for the outside bookkeeper, one row per allocation, fees apart, payouts returning to zero. Works for QuickBooks Online and Desktop with no Intuit approval | 4.10 |
| B | Payout clearing returns to $0.00 | 4.8, as a books-check rule |
| C | Unidentified deposits stay unmatched with no allocation | 4.8 |
| D | Unit-first accounts that survive a sale; history frozen, never rewritten | 4.7 |
| E | Late fee as "greater of flat or percent"; preview before posting | 4.9; interest is Decided 12 |
| F | Balance shown as posted, since, and pending; AI answers from the same source | 2.7 |
| G | Stripe event-id dedupe and an `event.account` check | 3.5 |
| H | No commingling of restricted funds | Open decision 11; Phase 6 is the answer |
| — | A firm role with export rights and no money rights | 4.10's `bookkeeper` grant |

### Already built

- Gross credit with the fee apart (Phase 1, `convenience_fee`).
- ACH on its way shown apart from settled, and never charged a late fee or
  reminded while it clears (1.4, 1.9).
- One charge origin per community: the QuickBooks lead lock.
- Rails in one model (`method`: online, check, ach, cash, money order, wire).
- Late fees off by default, settings per community, waivers as their own
  approved records.
- No Stripe Billing for dues; bank shown first; no percentage platform fee
  (Decided 2).
- Raw-body signature check and a test/live mode check on the webhook.

### Not adopted, and why

- **QuickBooks as the only ledger for every community.** (2026-12-22: `docs/plan-fund-ledger.md` supersedes this. HOA Connect keeps the books itself and QuickBooks is frozen behind `QUICKBOOKS_PUSH`.) Self-managed boards
  have no bookkeeper; for them the app's own rows are the record. Where
  QuickBooks leads, the mirror already defers to it.
- **Never apply a payment oldest-first.** Owners pay round amounts. The quote
  shows exactly what a payment will cover before it is made, staff can edit
  every line, and the order is a community setting. Refusing to apply would
  leave money unposted.
- **Block paying two funds in one checkout by default.** It contradicts one
  bill, one Pay. See open decision 11.
- **No Intuit connection until firms have closed months from the CSV.** The
  read-only mirror is already built; the pack (4.10) now comes first for any
  community without it, which is the same order the document wants.
- **Month close with frozen snapshots.** Worth having later so a published
  statement never changes, but it is a period-lock feature of its own and not
  needed for the pack. Not in this plan.
- Its collection names and its nine-collection data contract: the existing
  collections already carry these facts.


## 14. After the plan (Peter, 2026-12-14)

- **One saving state for the whole app: done 2026-12-15.** `docs/spec-saving-state.md` has the
  pattern and what is left, `docs/spec-saving-state-inventory.md` every screen, and
  `pnpm audit:saving-states` keeps it. What was asked: There is no shared "saving, hold on" state today: each
  screen disables its button its own way (about 15 components carry their own `aria-busy`), and a
  form can go blank or jump while it saves. Peter saw it adding Reserve's test bank (the Add a Bank
  Account form emptied while Stripe answered; the fund picker snapped back until `f9ec1d25`). Once
  Phases 7 and 8 are done, start a session to: find every form and sheet that saves, pick one
  pattern (keep the entered values, freeze the inputs, show "Saving…" in place, then the result),
  build it as a project component or composable (never in `app/components/ui`), and move the
  screens onto it.
- **Operator step: a test-mode Connect webhook for the deployed app.** Found in the 6.2b proof:
  the live Connected-accounts destination does not receive test-mode events, so on the deployed
  site a test-mode payment on a connected account is never recorded. In the Stripe Dashboard,
  test mode: add a destination for `https://app.hoaconnect.info/api/stripe/webhook` listening to
  **connected accounts** (the same events as the live one), then put its signing secret in Vercel
  as `STRIPE_WEBHOOK_SECRET_CONNECT_TEST` (the app already accepts it). Needed before any
  test-mode payment on the deployed site, not for local work.

---

## 15. Shipped (closed 2026-12-14)

What the plan delivered, phase by phase. Each package's row in §5 has its commits.

**Phase 0: survey, research, decisions.** The money path was surveyed against the code (§2),
fee and notice law researched (R1), Stripe's routing tested in test mode (R2), and Peter answered
the open questions (§10).

**Phase 1: exact.** The server prices every payment itself and never trusts the amount the browser
sends. Fees are stored and shown on the receipt, with "who pays the fee" a community setting.
Each community has a test mode. Payments on their way, failed, returned and disputed have their own
states. Autopay runs on the due date with notices before it. Late-fee settings were cleaned up, the
Money hub's numbers corrected, and test users plus a reset were added for the test community. A
standing books check now runs (26 rules by the end; 27 since "A transfer's kind", §15).

**Phase 2: the owner's money screen.** One bill and one Pay button, grouped by home with a line per
fund. Saved bank accounts and cards. Autopay with a scope and a monthly limit, off in one tap. "My
account", with statements and receipts. Notices by email and push. Three balance lines: posted, on
its way, received but not applied. Pay ahead 3, 6 or 12 months.

**Phase 3: pay with no login.** A signed pay link per household (and a short code and QR), on every
charge and reminder email, the statement and the launch letter. The page shows only what that home
owes. Webhook guards: every Stripe event is recorded once, and an event from a connected account
must match its community.

**Phase 4: the treasurer's and manager's desk.** A dues wizard (who pays, how much, which fund), the
collections desk (billed, collected, late in three stages, a household sheet with reminders, pay
link, statement and credits), bulk charges, credits and refunds through approvals, and "Record as
Payment" from a bank row. The unit is the account through a sale. Unidentified money has a clearing
step. Late fees, interest and the order payments apply follow the governing documents. There is a
bookkeeper's pack, a start date with an opening balance under review, replay keys on every money
write, and Move or Waive for managers where a community allows it.

**Phase 5: switching and launch.** Import from PayHOA's unit template or a plain CSV. Opening
balances per home and per fund. A launch letter and email per home, with the QR code and link, as
one PDF. A "Go live with payments" checklist.

**Phase 6: each fund's money in its own bank.** The community's governing law picker. Payout
accounts and a fund map. A daily job pays each fund's share to its own bank account (restricted
funds first, never more than Stripe holds). A guided sweep ("I Moved It") for communities that
keep one bank. Owners see where each fund's money is kept. Books rule 25 checks the routing.

**Phase 7: payment plans.** An owner asks for a plan on a past-due balance; two board seats approve
it (never the household itself). Installments are billed across the funds of the charges they cover,
with no late fee while the board decides, one late fee per installment after, autopay per plan, pay
off, and endings on a sale. Books rule 26 checks every plan.

**Phase 8: close.** Both seeds (payments-test and the demos) cover every payment state. The docs
agree with the code, and release note 2.2 is written. The final review (8.3) fixed three things: a
completed reserve sweep counted twice in fund balances, the phone header's title overlap, and the
payout map's Waiting figure counting a returned payment. It walked every money screen as owner,
treasurer, a second seat, manager and App Admin.

Checks at the close: full suite 12,600 tests in 827 files, typecheck clean, lint 0 errors / 67 warnings, 31 audits green, `check:phone` pass (on 3003), books balance on demo, demo-classic and payments-test.

### Left for Peter (from 8.3)

Lows (all three **fixed by the conductor, Peter's word, 2026-12-14, `a5916726`**: the rate now reads "72% of December bills paid"; the autopay card leaves out runs dated after today; a payment that didn't go through has no sign and reads muted, struck through):
- **Desk header numbers.** It reads "Billed $900.00 · Collected $1,100.00 · 72% collection rate":
  Collected is all money taken in the month (early payments included), the rate is the month's bills
  paid. Suggest naming them apart, or showing the bills paid beside the rate.
- **Autopay "Last payment".** On payments-test it shows "Jan 25 · $250.00 · Received", read from a
  test-mode Stripe intent left by an earlier worker run dated ahead. The 8.1 reset clears Directus,
  not Stripe. Suggest the card ignore runs dated after today.
- **Recent activity.** A returned payment reads "Didn't go through … +$180.00": the plus sign on
  money that did not arrive.

Design call:
- **What a fund transfer means.** `fund_transfers` serves both as a fund move (a board's "$5,000
  to reserves") and as a bank move that settles "Operating holds $X for Reserve" (`dueBetweenFunds`
  reads every done transfer that way). 8.3 separated only I Moved It's rows, by their reason. A
  transfer proposed by hand from "Operating owes Reserve" or a confirmed bank pair still counts both
  ways. A `kind` (fund move / bank move) on the row, a schema change, settles it: built,
  below, "A transfer's kind".

### A transfer's kind (follow-up, 2026-12-15)

Status: built 2026-12-15. Field applied by Peter (3 rows, all `fund_move`; none was a bank move);
every writer and reader uses it and the sentence matching is gone. **After the next deploy, run
`pnpm add:fund-transfer-kind` once more** (dry run, then `--apply`). Conductor, 2026-12-15: merged `a6c2682c`;
full suite 12,625 in 830 files, typecheck clean, lint 67, audits 31, books balance on payments-test, demo and
demo-classic with rule 27 (transition-test 1/2/13 as known). Seen in a browser on demo-classic (2026-12-15):
proposing, the board's headline, a pair already recorded, and the question on an unrecorded pair (its save is
covered by tests only). Nothing to fix.

**The field.** `fund_transfers.kind`, string, not null, default `fund_move`:

| Value | Means | Fund balances | Who holds whose money |
|---|---|---|---|
| `fund_move` | Money changes funds, and the cash goes with it: the board's "$5,000 to reserves" | Change | No change |
| `bank_move` | A fund's own money changes banks: Reserve's share leaves the operating account | No change | Settles what was held |

A **fund move leaves the dues alone** because `done` already means the cash moved: the form says
"Record the transfer as moved" and takes the day and the bank reference, and an approved transfer
not yet moved counts nowhere. Reserve gains $5,000 and Reserve's bank gains $5,000, so what
Operating holds for Reserve is what it was. Today `dueBetweenFunds` takes the $5,000 off it.

`kind` is not `source`: `source` says who wrote the row (`manual`, `bank_pair`), `kind` what it does.

**Writers**

| Writer | Kind |
|---|---|
| I Moved It (`funds/sweep/moved.post`) | `bank_move`, always |
| Propose a transfer (`funds/transfers/index.post`) | Takes `kind`, default `fund_move`. The form asks "What is this money?" with K-1's two answers |
| Bank pair that links to a recorded transfer | Keeps that row's kind |
| Bank pair with no recorded transfer (`bank/matches/transfer.post`) | What whoever confirms it answers (K-1) |
| Demo seed, "Monthly reserve contribution" | `fund_move` |
| Test seed, "Reserve sweep" $400 (`payment-states.ts`) | `fund_move`, and its reason becomes "Board contribution to reserves": no Reserve payment stands behind it, so there is nothing to sweep |

`done.post`, `void.post`, `settleTransfer` and `transfer.delete` change status only, never `kind`.

**A pair must find a transfer proposed by hand.** `openTransferForPair` needs the same two bank
accounts, and a transfer proposed by hand has none, so its pair makes a second transfer and the
money counts twice. The match also takes a row with no accounts: same funds, same amount, and the
day it moved within five days; while it is open with no day, a pair dated on or after the day it
was proposed. Linking writes nothing on a proposed transfer, so undoing a wrong pair leaves it as
it was; approval finishes it from its linked rows, dated by the bank (`bankPairOf`).

**Readers**

| Reader | `fund_move` | `bank_move` |
|---|---|---|
| `fundBalances` (funds list, fund page, close a fund, finance level, bank accounts, books check) | Counts | Skipped |
| `transferEntriesForFund` (one-fund report and its PDF) | Counts | Skipped |
| The fund page's rows (`funds/[id].get`) | Listed | Left out, as now |
| `dueBetweenFunds` / `dueToFunds` (funds list, Bank page, sweep) | Skipped | Settles |
| Sweep "waiting" (`waitingFor`, the double-click check in `moved.post`) | Ignored | Any open one counts, with or without a day |
| `returnedPaymentMoves` (routing, payout map, books rule 25) | Ignored | A closed fund to Operating settles the returned payment; the `source` test goes |
| `keptIn`, "last moved" (owners) | Counts | Counts: the cash arrived either way |
| Opening (`money/opening`): transfers before the start date | Counts | Counts |
| Transfers list, Approvals, Ledger entry | As now | Says it moves between banks and changes no fund balance |
| Export | The column goes along | The column goes along |

Every read that feeds one of these must ask for `kind` (`readFundRows`, `fund-sweep.ts`,
`route-payouts.ts`, `booksReadSpecs`, `TRANSFER_FIELDS`, the pair's candidates). A row read
without one is a `fund_move`.

**Backfill** (in the schema script). A row whose reason ends with I Moved It's sentence, with a day
and not a bank pair, becomes `bank_move` in any status: an open one must keep the sweep card
waiting. Every other row is a `fund_move`. The dry run lists every row. A `fund_move` that had been
settling a due stops doing so, and the sweep card may then ask for that money: read the dry run for
bank pairs and hand transfers that were really sweeps. The deployed app shares this Directus and
writes no `kind` until it is deployed, so **run the script once more after the deploy**. Only then
is it safe everywhere that `isBankMove` no longer reads the sentence.

**Books check, rule 27: "A move between banks changes no fund's balance".** Every done transfer has a known
kind; each fund's balance equals its opening, allocations, paid expenses and fund moves added up
without the bank moves; and the one-fund report agrees with it.

**Tests.** A hand-entered bank move: balances unchanged, the due settled once. A hand-entered fund
move: balances changed once, the due unchanged. A pair for a transfer proposed by hand links to it
and makes no second one. A pair on its own counts once, under
either answer (K-1).

**K-1, decided (Peter, 2026-12-15): whoever confirms a bank pair nobody recorded says what it is.**
Two bank rows show $640 leaving Operating's account and reaching Reserve's. The bank cannot say if
that was Reserve's own share or new money, so confirming asks, with the likely answer picked:

- **Reserve's own money, moved to its bank** (`bank_move`): picked when Operating holds at least
  that much for Reserve.
- **New money for Reserve** (`fund_move`): picked otherwise.

The board's approval shows the answer. It is not asked for a pair within one fund, or for one that
links to a recorded transfer. The route requires `kind` when it would make a new transfer and never
guesses. Turned down: always `fund_move` (Reserve's share moved without I Moved It would count
twice, and the sweep card would ask for it again), and deciding without asking (new money sent
while a share is owed would be recorded wrongly with nobody told). This replaces "the board
ratifies the fund move" in spec-bank-accounts, Decided 4.

### Operator steps still open (§14)

- **A test-mode Connect webhook for the deployed app**: a destination for
  `https://app.hoaconnect.info/api/stripe/webhook` on connected accounts in test mode, its secret in
  Vercel as `STRIPE_WEBHOOK_SECRET_CONNECT_TEST`. Needed before any test-mode payment on the
  deployed site. Locally, a walk needs `stripe listen --forward-connect-to` (8.3 found that without
  it a payment shows "Payment received" but is recorded only once the event arrives).
- **One saving state for the whole app**: done 2026-12-15, see `docs/spec-saving-state.md`.
- From earlier rows, to confirm or do: the Vercel Firewall rule on `/api/pay/*` and `/p/*` and
  Radar defaults (3.4); `refund.failed` / `refund.updated` on both webhook endpoints (4.4a);
  `payout.*` on the Connect endpoints (4.5a); and counsel's answer on N-1 before 1033 goes live with
  routed payouts.

### Test data the 8.3 walk left on payments-test

- Olive (Unit 201) paid December dues, $250.00, with the saved test Visa.
- Cole paid the Elevator reserve assessment, $450.00, through his pay link with 4242.
- Cole has two "Landscaping assessment" charges, $40.00 Operating and $60.00 Reserve, due Jan 20.
- Olive has a "Pool deck repair assessment", $210.00, due Dec 13, now in a 6-payment plan
  ($35.00 from Jan 1), asked by Olive ("8.3 walk test ask") and approved by Tess and Avery.
