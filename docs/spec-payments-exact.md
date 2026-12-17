# Spec — Payments exact (Phase 1 of plan-payments-easy)

> Package 1.0. Written 2026-12-11 from the code on `main` at `0041e373` (the
> `payments-easy` branch adds docs only). Line numbers are as read that day.
> Reconciled with the plan's §2 S0 note, §10 items 1–9 and §12 R1/R2.
> Workers: read the section your package names; §11 is the build order.

## 0. What the code does today (facts this spec builds on)

| Area | Fact | Where |
|---|---|---|
| Pricing | Route takes `amount` (cents) from the body and charges it. Never compares it to what the charges owe. Writes `payment_request_id`, never `charge_ids` | `core/server/api/stripe/paymentintent.post.ts:16,164-178` |
| Platform fee | `application_fee_amount` = the owner's fee less Stripe's cost on destination charges (owner pay). The percent setting was removed 2026-12-17 | `paymentintent.post.ts:201-206` |
| Autopay fee | Same 2% on autopay, but autopay is a **direct charge** on the connected account (`stripeAccount` header), not a destination charge | `scripts/billing-worker.ts:547-570` |
| Card fee | Browser adds 2.9% + $0.30 for card, $0 for bank; sends the grossed-up total as `amount` | `app/components/Payment/Methods.vue:127-144` |
| Booking | Webhook allocates the whole `paymentIntent.amount`; the excess over the charges becomes a `credit` line in Operating | `webhook.post.ts:332-341`, `core/shared/funds/allocate.ts:123-132` |
| Amount field | `payment_transactions.amount` is decimal **dollars**; `processing_fee` holds Stripe's `application_fee_amount` in dollars (the platform's share, despite the name) | `core/types/directus.ts` `PaymentTransaction`; `webhook.post.ts:448` |
| Stale write | `charge.succeeded` writes `payment_method_type`, which is not a field (the field is `stripe_payment_method`) | `webhook.post.ts:443` |
| Events handled | `payment_intent.succeeded/payment_failed/canceled`, `charge.succeeded/refunded`, Connect `account.updated`, `payout.*`. Not `payment_intent.processing`, not `charge.failed` after processing, not `charge.dispute.*` | `webhook.post.ts:114-177` |
| Failure | `payment_failed` writes a `failed` transaction row; nobody is notified; the charge is untouched | `webhook.post.ts:385-409` |
| Stripe mode | One global switch: `STRIPE_MODE` → `NODE_ENV`. Worker: `BILLING_STRIPE_MODE` | `core/server/utils/stripe.ts:28-34`; `billing-worker.ts:116` |
| Autopay | `autopayRunsFor` picks methods whose `autopay_day` (1–28) is today and charges **every open charge**, due or not. No retry until next month | `core/shared/billing/engine.ts:509-548` |
| Autopay sign-up | `POST /api/stripe/connect/setup-intent` saves the method on the connected account and sets `is_autopay`, `autopay_day` | `core/server/api/stripe/connect/setup-intent.post.ts` |
| Late fees | `late_fee_kind`, `late_fee_repeat`, `late_fee_cap` already exist on `hoa_organizations` and the engine reads them; the settings form edits only enabled, amount, grace. Form defaults grace to 15 and `|| 15` turns a saved 0 into 15; worker defaults to 0 | `engine.ts:448-500`; `billing-worker.ts:418-426`; `app/components/Settings/PaymentSettingsForm.vue:207-265` |
| Money hub | "Collected" = all-time sum of `amount_paid` over loaded charges; activity = paid charges | `app/pages/[slug]/admin/payments/index.vue:110-117` and below |
| Return URL | `new URL(defaultReturnUrl)` with a relative `/payments?...` throws | `StripeCard.vue:319`; `Home/PaySheet.vue:82` |
| Intents | `createPaymentIntent` runs on each method switch, no idempotency key | `StripeCard.vue:183-202` |

## 1. Server pricing — the quote (package 1.1)

### 1.1 Module

`core/shared/billing/quote.ts` (pure, integer cents, Vitest).

```ts
export type PayMethod = "us_bank_account" | "card";
export type CardFunding = "credit" | "debit" | "prepaid" | "unknown";

export interface QuoteCharge {       // as read by the route, this member's only
  id: string; fundId: string | null; remainingCents: number;
  dueDate: string | null; requestType: string | null; createdAt: string | null;
  title: string; source: string | null;   // "quickbooks" → refused
}
export interface FeeSettings {       // from hoa_organizations (§2)
  payer: "owner" | "community";      // convenience_fee_payer
  bankFlatCents: number;             // 300
  cardPercentBps: number;            // 300 = 3.00%
}
export interface QuoteInput {
  charges: QuoteCharge[]; chargeIds: string[];   // ids the owner ticked
  amountCents?: number | null;                   // "pay a different amount" (Phase 2); null = all ticked
  heldCreditCents: number;
  method: PayMethod; cardFunding?: CardFunding; communityState?: string | null;
  fee: FeeSettings; order: ApplyOrder;
}
export interface QuoteLine { chargeId: string; fundId: string; title: string; cents: number }
export interface Quote {
  lines: QuoteLine[];            // what this payment pays, per charge (allocate.ts fill order)
  creditUsedCents: number;       // held credit applied first (informational; the worker applies it)
  subtotalCents: number;         // sum(lines)
  feeCents: number;              // charged to the owner (0 when the community absorbs)
  absorbedFeeCents: number;      // fee the community bears (payer=community, or surcharge not allowed)
  totalCents: number;            // subtotal + feeCents — the only amount Stripe is asked for
  stripeCostEstimateCents: number;
  applicationFeeCents: number;   // rule 7
  associationNetCents: number;   // what reaches the association before payout
  feeReason: "owner_pays" | "community_pays" | "card_not_surchargeable" | "state_disallows" | "none";
}
export function quote(input: QuoteInput): Quote;   // throws QuoteError("foreign_charge" | "nothing_due" | "below_minimum" | "over_balance")
```

Rules:

1. Every `chargeIds` entry must be in `charges` (the route reads only this
   member's, this org's, open charges). Any other id → `foreign_charge`.
2. Held credit reduces what is due first (same `fill` order as
   `allocate.ts`), so the owner is never asked for money credit covers.
3. `amountCents` absent → subtotal = sum of the ticked charges' remaining less
   credit. Present → must be ≥ 50 and ≤ that sum (`over_balance` otherwise:
   overpaying is not offered online; credit only arises from checks).
4. Stripe's cost is estimated by a pure `estimateStripeCostCents(method,
   totalCents)` in the same module, from constants in
   `core/shared/billing/fee-settings.ts`: bank 0.8% capped at $5.00; card
   2.9% + 30¢. The actual cost is recorded later (§1.4); the estimate only
   prices.
5. Fee to the owner (§10 item 2):
   - bank: `bankFlatCents` (300) flat, whatever the amount.
   - credit card: `min(round(subtotal × cardPercentBps / 10000), card cost
     estimate)`, half-up. Card rules (§12 R1) cap a surcharge at 3% **and** at
     the merchant's cost of acceptance, so the owner never pays more than
     Stripe's cost on card; the platform keeps about nothing on card, as §10
     expects.
   - `fee.payer = "community"` → `feeCents = 0`; the association covers
     Stripe's cost (`absorbedFeeCents` = the estimate), `community_pays`.
   - card with `cardFunding` debit or prepaid → `feeCents = 0`, absorbed as
     above, `card_not_surchargeable` (Visa and Mastercard: credit only).
   - the **community's** state (`hoa_organizations.state`) in the
     disallowed data → absorbed, `state_disallows`. The data lives in
     `core/shared/billing/surcharge-rules.ts`, one entry per state from §12
     R1 with its citation and what it covers: `{ card: 'credit' | 'credit_debit'
     | 'debit_only', bank: boolean }`. CT covers card **and bank**; KS, ME, NY,
     OK cover credit and debit; TX debit only; CA, CO, FL, MA, PR credit. Each
     entry carries `confirmed: false` until the statute is read (R1 used
     NCSL); unconfirmed entries still apply (conservative). MN is a 5% limit,
     not a ban: no entry needed at 3%.
   - `cardFunding = "unknown"` → priced as credit for display; re-priced at
     confirm (§1.3, D-A).
6. `totalCents = subtotal + feeCents`. Stripe's minimum (50¢) applies to the total.
7. Platform share and gap (§10 item 2): `applicationFeeCents =
   max(feeCents, stripeCostEstimate)` on destination charges. The platform
   keeps `feeCents − stripeCost` when positive; when Stripe's cost is larger
   (a bank payment over $375, or any absorbed fee) the difference comes out of
   the association's transfer, so the platform never pays Stripe from its own
   pocket and never keeps more than the owner's fee. The quote returns
   `applicationFeeCents` and `associationNetCents = subtotal −
   (applicationFeeCents − feeCents)`.
8. Card surcharging in live mode needs the 30-day notice to Stripe (the
   acquirer) and possibly the networks (§12 R1). Test mode needs none. Until
   Peter turns live surcharging on, `cardPercentBps` defaults to 300 in test
   and the live default is **community absorbs card** — a platform setting,
   not code. (Live mode is outside Phase 1.)

### 1.2 Route

`POST /api/org/money/quote` (`core/server/api/org/money/quote.post.ts`). Body
`{ organizationId, chargeIds, method, amountCents?, paymentMethodId? }`.
Membership, `requireModule('payments')`, not QuickBooks-led, not demo (same
order as `paymentintent.post.ts:84-148`, including the representative path via
`ownerOfManagedCharge`). One batched read: the charges (by ids, org, member,
open statuses), the member's credit allocation rows, the org's fee and order
fields. Returns the `Quote` in cents.

### 1.3 Intent

`paymentintent.post.ts` (dues path only; the AI-credits path is unchanged):

- Body loses `amount` for dues. Takes `chargeIds[]` (replaces
  `paymentRequestId`; one id is still accepted for the legacy sheet),
  `method`, optional `amountCents`, optional `quoteTotalCents` (what the sheet
  showed).
- Prices through `quote()`; if `quoteTotalCents` is sent and differs, 409
  `{ reason: "quote_changed", quote }` so the sheet re-shows the amount.
- Writes metadata: `charge_ids` (comma list), `subtotal_cents`,
  `convenience_fee_cents`, `absorbed_fee_cents`, `fee_payer`, `quote_version`
  (`"1"`), `organization_id`, `member_id`, paid-by keys.
- Idempotency key: `pay:<org>:<member>:<sha1(sorted chargeIds|amount|method)>:<10-minute bucket>`.
- **Card funding:** the card's funding type is only known once the method is
  attached. Card intents are created with `payment_method_types: ['card']`
  and the fee in the amount; on `payment_intent` confirm the sheet first
  calls `POST /api/org/money/quote` with `paymentMethodId` (from
  `stripe.createPaymentMethod`), the route reads `card.funding` from Stripe
  and, if debit/prepaid, updates the intent amount down (`paymentIntents.update`)
  before confirm. **Decision needed D-A** below.
- Application fee: §10 removed the 2% platform fee (the percent setting was
  removed 2026-12-17). `application_fee_amount` = the quote's
  `applicationFeeCents` (rule 7), never a percent of dues.
- The pay sheet discloses the fee before the owner pays, as its own line
  ("Card fee 3%" / "Bank fee $3.00"), and shows the no-fee way (check,
  `payment_instructions`). Disclosure wording is 1.3's.

### 1.4 What the platform keeps and what Stripe costs

Stored per transaction (§2): `convenience_fee` (owner-paid fee),
`absorbed_fee` (fee the community bore), `platform_fee` (our
`application_fee_amount`), `stripe_fee` (Stripe's actual cost, from the
balance transaction on `charge.succeeded` via `expand: ['balance_transaction']`
on the platform account for destination charges; on the connected account for
autopay direct charges). Platform margin = `platform_fee − stripe_fee` on
destination charges, where Stripe bills the platform.

`application_fee_amount` follows §1.1 rule 7. Autopay is a **direct** charge
on the connected account (`billing-worker.ts:547-570`), where Stripe bills the
connected account, not the platform. There `application_fee_amount =
max(0, feeCents − stripeCostEstimate)`, so the association's net and the
platform's share come out the same as on a destination charge. Moving autopay
to destination charges is Phase 2's (saved methods) to decide, not Phase 1's.

Tests (`tests/shared/billing-quote.test.ts`, `tests/server/paymentintent.test.ts`
extended): partial amount, several charges across funds, held credit covering
part and all, a foreign charge id, a QuickBooks charge, card vs bank fee,
community absorbs, debit card, disallowed state, replay of the same body →
same idempotency key, a tampered `quoteTotalCents` → 409.

Files: `core/shared/billing/quote.ts` (new), `core/shared/billing/surcharge-rules.ts`
(new), `core/server/api/org/money/quote.post.ts` (new),
`core/server/api/stripe/paymentintent.post.ts`, tests above.

## 2. Fee model and fields (package 1.2 — the one schema script)

Script: `scripts/add-payment-fee-fields.ts` (idempotent, `--dry-run` default,
`--apply`), applied with 1.10's field in one stop.

`payment_transactions`:

| Field | Type | Meaning |
|---|---|---|
| `convenience_fee` | decimal(10,2), null | Fee the owner paid on top of dues. Never allocated |
| `absorbed_fee` | decimal(10,2), null | Fee the community bore |
| `platform_fee` | decimal(10,2), null | `application_fee_amount` (replaces the misnamed use of `processing_fee`) |
| `stripe_fee` | decimal(10,2), null | Stripe's cost from the balance transaction |
| `livemode` | boolean, default false | From the event (1.10) |
| `pending_since` | timestamp, null | Set on `processing` (1.4) |
| `disputed` | string enum `none/open/won/lost`, default `none` | 1.4 |

`processing_fee` is kept and stops being written (every org is test data;
no backfill). **Decision needed D-C:** drop it in the script instead.

`hoa_organizations`:

| Field | Type | Default |
|---|---|---|
| `convenience_fee_payer` | string enum `owner` / `community` | `owner` |
| `convenience_fee_bank_cents` | integer, null | null = platform default (300) |
| `convenience_fee_card_bps` | integer, null | null = platform default (300) |
| `returned_payment_fee` | decimal(10,2), null | null = off (§10 item 6) |
| `payments_test_mode` | boolean | false (1.10) |

`payment_methods` (for 1.5, same script):

| Field | Type | Default |
|---|---|---|
| `autopay_scope` | string enum `dues` / `all` | `dues` |
| `autopay_ceiling` | decimal(10,2), null | null = none |
| `autopay_authorized_at` | timestamp, null | set at sign-up (Reg E 1005.10(b)) |
| `autopay_authorization_text` | text, null | the exact words the owner agreed to; emailed as their copy |

Platform defaults (300 / 300, Stripe cost constants) live in
`core/shared/billing/fee-settings.ts`; a null community field means the
default, so changing the default needs no data change.

Bank and card amounts are per-community fields so the platform operator can
change them without a deploy; only the operator writes them (ops route), the
community writes only `convenience_fee_payer`.

Webhook (`handlePaymentIntentSucceeded`): `amountCents` passed to
`allocateTransaction` = `paymentIntent.amount − metadata.convenience_fee_cents`.
The transaction row's `amount` stays the gross; `convenience_fee` is written on
it. Receipt (`core/server/utils/payment-notify.ts`), the ledger entry
(`recordPaymentInLedger`) and the statement (`core/shared/receivables/statement.ts`,
`core/shared/reporting/statement-pdf.ts`) show "Processing fee" as its own line.
Refunds (`core/shared/billing/refund.ts`, `reverseTransaction`): a full
refund returns the fee too; the reversal reaches allocations only for
`refund − fee share` (fee refunded last). Setup › Payments gets "Who pays the
processing fee" (owner / the association) in `PaymentSettingsForm.vue`.

Remove `Methods.vue:127-144` fee maths; the sheet shows the quote's lines.
Fix `webhook.post.ts:443` (`payment_method_type` → `stripe_payment_method`).

Files: the script, `core/types/directus.ts`, `webhook.post.ts`,
`core/server/utils/allocations.ts` (amount in), `payment-notify.ts`,
`statement.ts`, `statement-pdf.ts`, `refund.ts`, `Methods.vue`,
`PaymentSettingsForm.vue`, `core/server/api/org/...` settings write.

## 3. Pending and failed states (package 1.4)

| Event | Action |
|---|---|
| `payment_intent.processing` (ACH) | Create the transaction `status: 'pending'`, `pending_since`; write allocations **as pending** — see D-D. Charges read "On its way" (`my-charges` derives it from a pending transaction naming the charge in `charge_ids`). Autopay and late fees skip a charge with a pending payment on it |
| `payment_intent.succeeded` after processing | Flip the same row to `succeeded` (match on PI id; today's guard looks for `succeeded` only, so it must look for `pending` too), complete the booking, notify |
| `payment_intent.payment_failed` after processing (ACH failure) or `charge.failed` | Reverse what the pending row booked (`reverseTransaction`, `refundRef = fail:<pi>`), status `failed`, notify owner and treasurer, post the Q6 returned-payment charge if `returned_payment_fee` is set (Operating, `request_type: 'other'`, title "Returned payment fee", waivable) |
| `charge.refunded` with `refunds.data[].reason` of an ACH return after success | Same as failure: reverse, notify, Q6 fee |
| `charge.dispute.created` | `disputed = 'open'`; notify the board; no ledger change (funds withdrawn by Stripe are shown, not booked) |
| `charge.dispute.closed` | `won` → nothing; `lost` → reverse like a refund for the disputed amount, notify |

Every handler is idempotent on (PI id, event kind) through `dedupe_key`.
Replay tests per event in `tests/server/stripe-webhook-replay.test.ts`.

Files: `webhook.post.ts`, `core/server/utils/allocations.ts`,
`core/server/utils/payment-notify.ts`, `core/server/api/org/money/my-charges/*`,
`engine.ts` (skip pending), tests.

## 4. Autopay timing (package 1.5)

Replace `autopayRunsFor`'s day-of-month rule:

- Runs per **charge due date**, never early: a run on day D takes the member's
  open charges with `due_date ≤ D` and no pending payment, in scope.
- Scope on `payment_methods`: `autopay_scope` `dues` (default: `monthly_dues`
  and its late fees) / `all`; `autopay_ceiling` decimal null. Over the
  ceiling → no charge, notify owner and treasurer. (Two more fields: they join
  the 1.2 script.)
- **Notices (§10 item 5, Reg E 1005.10(d)):** a pure
  `autopayNotices(methods, charges, lastRuns, today)` decides them.
  - **10-day notice** when a run's amount differs from the previous run under
    the same authorization (or there is no previous run): amount and date,
    sent on D−10 or earlier. A run whose amount differs and whose notice could
    not go out 10 days ahead **moves** to notice + 10 days; the charge's late
    fee does not accrue while it waits (the engine treats a charge held by an
    autopay notice as not late).
  - **3-day reminder** before every run (amount and date), whatever the
    amount.
  - We do not offer the 1005.10(d)(2) "range" option: every changed amount
    gets the 10-day notice.
- **Authorization (1005.10(b)):** sign-up (route only in Phase 1; the screen
  is Phase 2.3) stores `autopay_authorized_at` and the exact
  `autopay_authorization_text`, and emails the owner a copy.
- Retry: one retry 3 days after a failure (idempotency key
  `autopay:<org>:<member>:<D>:retry`), then stop and notify the owner and the
  treasurer. A retry is not a changed amount and needs no new notice.
- Fee: autopay prices through `quote()` with the saved method's type.
- `autopay_day` is dropped from use (field kept).

Tests: `tests/shared/billing-engine.test.ts` — not yet due, due today, due
yesterday after a failure, ceiling, scope, notice day, posted inside the
window, retry once.

Files: `engine.ts`, `billing-worker.ts`, `setup-intent.post.ts` (scope,
ceiling), notification templates.

## 5. Late-fee settings (package 1.6)

The fields exist (`late_fee_enabled/amount/kind/repeat/cap`,
`payment_grace_period_days`); no schema. One default in
`core/shared/billing/late-fee-defaults.ts`: grace 15, kind flat, repeat once,
cap null. Form and worker both read it; the form keeps a saved 0 (`??` not
`||`). Plain-language preview from a pure `lateFeeSentence(policy)`.
`payment_instructions` feeds "Pay another way" on the pay sheet;
`default_monthly_dues` leaves the form (field stays). Fix the comments at
`webhook.post.ts:238` and `core/shared/finance/levels.ts:75`.

Files: `PaymentSettingsForm.vue`, `engine.ts`, `billing-worker.ts`,
`late-fee-defaults.ts` (new), `Home/PaySheet.vue`, tests.

## 6. Money hub numbers (package 1.7)

From `payment_allocations` (kinds `payment` and `credit_applied`, less
`refund`), dated in the community's time zone:

- Collected this month = Σ allocation rows dated this month (excludes fees, credit lines).
- Billed this month = Σ charges with `due_date` this month, not canceled.
- Collection rate = collected toward charges due this month ÷ billed this month.
- Outstanding by fund = Σ `amount_remaining` of open charges by fund.
- Activity feed = transactions (succeeded, pending, failed), not paid charges.

One server route `GET /api/org/money/summary` (pure maths in
`core/shared/money/summary.ts`), one batched read.

Files: `app/pages/[slug]/admin/payments/index.vue`, the new route and module, tests.

## 7. Test mode per community (package 1.10)

- `payments_test_mode` on `hoa_organizations`, written only by an ops route
  (`core/server/api/ops/communities/[id]/payments-mode.post.ts`).
- `core/server/utils/stripe.ts`: `stripeModeFor(orgId)` → `'test'|'live'`
  (org flag, else `isStripeLiveMode()`); `getStripeFor(orgId)`,
  `getStripeWebhookSecrets()` returns both modes' secrets; the webhook picks
  the key by `event.livemode` and refuses an event whose `livemode` disagrees
  with the org's mode.
- Connected account: a test community needs a test-mode Express account.
  **Decision needed D-E:** add `stripe_connect_account_id_test` vs. reuse the
  one field (the wall makes the field's mode unambiguous).
- Worker: per-org key, not `BILLING_STRIPE_MODE`.
- Wall: switching to test refused if any `payment_transactions.livemode = true`;
  a live org never reads a test key (route tests).
- "Test mode" band on money screens, receipts, statements, emails (one
  component wrapping the existing badge).

## 8. Test users (package 1.11)

`scripts/seed-test-community.ts`: test owner (two units, one with a co-owner),
treasurer seat, manager with `billing` grant; sign-ins written to
`.env.example`-style `docs/test-users.example.env` **(not committed with real
values)**. Ops "Reset test data" route deletes the test org's charges,
transactions, allocations, methods, deposits and reseeds. Demo stays refused.

## 9. Books check invariants (package 1.8)

`core/shared/money/books-check.ts` (pure) and `pnpm check:books`
(`scripts/check-books.ts`). For an org, as of a day:

1. Per succeeded transaction: Σ allocations (all kinds, under it) + `convenience_fee` = `amount` − refunded.
2. Per charge: `amount_paid` = Σ its `payment` + `credit_applied` + `refund` rows; `amount_remaining` = `amount` − `amount_paid` − waived.
3. Per household: statement closing balance (`buildStatement`) = aging total (`/api/org/receivables/aging` logic) = Σ open `amount_remaining` − held credit.
4. Σ fund balances (`fundBalances`) = all-funds balance.
5. No `credit` allocation equal to the transaction's `convenience_fee` (the D2 signature).
6. Pending transactions have no settled allocations (per D-D).
7. Test rows (`livemode = false`) never in a live org (1.10).
8. Per transaction: `platform_fee` ≤ max(`convenience_fee`, `stripe_fee`) and
   no dues money is in `platform_fee` (the 2% is gone).

Board-only panel in Money › Reports. Seeded-bad-row tests per rule.

## 10. Decisions needed

Each has a recommendation; the conductor proceeds on it unless Peter says
otherwise (plan §7 rule 2).

| Id | Question | Recommendation (adopted) |
|---|---|---|
| D-A | Debit/prepaid cards: re-price before confirm, or always absorb card fees on unknown funding? | Re-price before confirm (one extra round trip, exact) |
| D-B | When the community absorbs, how much does it bear? | Stripe's cost only (§10 item 2 says "the association covers Stripe's cost"; platform revenue is a separate decision). Taken from the association's transfer through `application_fee_amount` (§1.1 rule 7) |
| D-C | Drop `processing_fee`? | Keep, stop writing; drop in Phase 8 |
| D-D | ACH pending: allocate at `processing` or at `succeeded`? | Allocate at `succeeded`; at `processing` record the transaction and mark the charges "On its way" only |
| D-E | One connect-account field or a test-mode one? | One field; the wall keeps it single-mode |
| D-F | Card fee above Stripe's cost (3% > 2.9% + 30¢ above $300)? | Cap the owner's card fee at the cost estimate (card rules forbid a surcharge above cost of acceptance) |
| D-G | Which state decides the surcharge ban? | The community's (`hoa_organizations.state`), where the sale is made |

## 11. Build order

One writer at a time, in this order. Each package: its own tests and lint on
touched files, `pnpm audit:all` (pre-commit). Full suite and typecheck in 1.9.

| # | Id | Model | Spec | Files in scope | Tests | Done when |
|---|---|---|---|---|---|---|
| 1 | 1.1 | Opus | §1 | `core/shared/billing/quote.ts`, `fee-settings.ts`, `surcharge-rules.ts` (new); `core/server/api/org/money/quote.post.ts` (new); `core/server/api/stripe/paymentintent.post.ts` | `tests/shared/billing-quote.test.ts` (new), `tests/server/paymentintent*.test.ts` | D1 closed: the server refuses any amount it did not compute; partial, several charges, credit, foreign id, QuickBooks charge, debit card, banned state (CT bank too), absorb, replay, tampered total |
| 2 | 1.2 | Sonnet | §2 | `scripts/add-payment-fee-fields.ts` (dry run only), `core/types/directus.ts`, `webhook.post.ts`, `core/server/utils/allocations.ts`, `payment-notify.ts`, `statement.ts`, `statement-pdf.ts`, `refund.ts`, `Methods.vue` (fee maths out), `PaymentSettingsForm.vue` ("Who pays the processing fee"), its settings write route | webhook fee tests, statement and refund tests | D2 closed: a card payment leaves no credit line; receipt and statement show the fee line. Reads of new fields gated until applied. **Stop for Peter to apply — together with 1.10's field** |
| 3 | 1.10 | Opus | §7 | `core/server/utils/stripe.ts`, webhook secret choice, ops mode route (new), `billing-worker.ts` key choice, `payment_transactions.livemode` write, test-mode band component (wraps the existing badge; not in `app/components/ui`), pay sheet test fills | route tests: test org never reaches a live key, live org never a test key, wall refuses the switch | Same apply stop as 1.2 |
| 4 | 1.3 | Sonnet | §0, §1.3 | `StripeCard.vue`, `Methods.vue`, `Home/PaySheet.vue` (behaviour only, no restyle), redirects for `/payments` and `/payment/confirmation` | component tests where present; browser walk with test card and test bank | D3, D4 closed: one intent per sheet, updated on method change; absolute slug-aware return URL; fee line and no-fee way shown |
| 5 | 1.4 | Opus | §3 | `webhook.post.ts`, `allocations.ts`, `payment-notify.ts`, `my-charges` route, `engine.ts` (skip pending) | `tests/server/stripe-webhook-replay.test.ts` per event | D5 closed |
| 6 | 1.5 | Sonnet | §4 | `engine.ts`, `billing-worker.ts`, `setup-intent.post.ts`, notification templates | `tests/shared/billing-engine.test.ts` cases in §4 | D6 closed |
| 7 | 1.6 | Sonnet | §5 | `PaymentSettingsForm.vue`, `engine.ts`, `billing-worker.ts`, `late-fee-defaults.ts` (new), `Home/PaySheet.vue`, comments at `webhook.post.ts:238`, `levels.ts:75` | form + engine tests, `lateFeeSentence` tests | D7, D10 closed; a saved grace of 0 stays 0 |
| 8 | 1.7 | Sonnet | §6 | `app/pages/[slug]/admin/payments/index.vue`, `core/shared/money/summary.ts` and `GET /api/org/money/summary` (new) | summary tests | D8 closed; every number opens its rows |
| 9 | 1.11 | Sonnet | §8 | seed script, ops reset route, example-config file for sign-ins | walk as the test users with real test payments | Test owner pays by card and bank, turns on autopay (route), sees it run in a worker pass; treasurer sees each; reset restores |
| 10 | 1.8 | Opus | §9 | `core/shared/money/books-check.ts`, `scripts/check-books.ts`, `pnpm check:books`, board panel in Money › Reports | one seeded bad row per rule | Clean on both demo communities and the test community |
| 11 | 1.9 | Opus | all | review of every Phase 1 money path | `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm audit:all` | Findings fixed or listed in the plan |
