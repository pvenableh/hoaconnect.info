# Spec — Payment plans (Phase 7 of plan-payments-easy)

Package 7.0 (Opus, 2026-12-14). Written from the code at `ddf1e8e5` (Phases 0–5 done, Phase 6
through 6.3). Its build order (§11) replaces the plan's 7.1–7.3 rows once committed.

An owner who is behind asks, from the overdue bill, to pay it off over a few months. The board
approves through money approvals (plan §4 Q7, Decided 7). Once approved, **the plan's installments
replace the old due dates**: the overdue charges are closed and the same money is billed again as
installments, each with its own due date. While every installment is paid on time, no late fee or
interest is charged on that money. When an installment is missed, late fees resume on it.

Worked case used throughout: Unit 12 at 1033 Lenox is behind $1,236.40 — October and November dues
($533.33 each: Operating $426.66, Reserve $106.67), a $25.00 late fee on each, and $119.74 of
interest. The owner asks for 6 monthly payments starting January 1.

---

## 0. What the code does today (facts this spec builds on)

| Area | What exists | Where |
|---|---|---|
| Charges | `payment_requests`: `amount`, `amount_paid`, `amount_remaining`, `status` (`draft`/`active`/`partially_paid`/`overdue`/`paid`/`canceled`), `due_date`, `fund` (null reads Operating), `request_type` (`monthly_dues`/`assessment`/`late_fee`/`interest`/`collection_cost`/`fine`/`other`/`balance_forward`), `source`, `source_id`, `dedupe_key` (**unique**), `metadata`. **`source: 'plan'` is already a choice and nothing writes it**; `source_id` is "id of the schedule/charge/plan named by `source`" | `PaymentRequest`, `core/shared/billing/engine.ts` `ChargeLike` |
| One fund per charge | A charge belongs to exactly one fund (plan §3 rule 3); a bill is a household's open charges for one unit due on one day, one line per charge | `core/shared/billing/bills.ts` `billsOf`, `billTitle` |
| Due dates are fixed once late | `dueDateLock`: a charge's due date cannot change once it is overdue, past due, or has a late fee. So a plan cannot "move" an overdue charge's date | `core/shared/money/charge-corrections.ts` |
| Lowering a charge | Only by an approved waiver: `applyCut` lowers `amount` and `amount_remaining`; nothing left reads `paid`; a charge nothing was paid on is `canceled`. Books rule 2 reads the cut inside `amount`; rule 18 adds waived cents back (`waivedCents`) when it recomputes interest | `settleWaiver` in `core/server/utils/money-approvals.ts`, `applyCut` |
| Allocations | A payment fills open charges **one after another** in the community's apply order (`applyOrderCompare`: `due_date_then_type` default, `due_date_only`, `fees_last`, `interest_first` for Florida, §19.4); what is left is a `credit` row in Operating. Held credit is applied by the worker before late fees (step 1b) | `core/shared/funds/allocate.ts`, `core/server/utils/allocations.ts` |
| Late fees | `lateFeesToApply`: per open charge past `due_date + grace`, once or monthly (`late_fee_repeat`), flat / percent of what is left / greater of flat and percent **of the installment** (`greater_of`, § 718.116(3)), capped per parent, keyed `late_fee:<charge>:<period>`; never on `late_fee`/`interest`/`collection_cost`/`balance_forward`; never on a charge in `onTheirWay`; a board skip (`metadata.fee_skips`) | `core/shared/billing/engine.ts` |
| Interest | Simple, Actual/365, on `monthly_dues` and `assessment` (and a brought-forward assessments part), from the day after the due date once past grace; lines per month keyed `interest:<charge>:<YYYY-MM>` in `dedupe_key`; never on a charge in `onTheirWay`; turning it on never reaches back | `core/shared/billing/interest.ts`, `interest-to-date.ts` |
| One plan of fees and interest | `planFeesAndInterest` is what the worker posts (steps 2, 2b) and what the desk's "will post" list shows the day before; open charges past grace flip to `overdue` | `core/shared/billing/collection-rules.ts`, `scripts/billing-worker.ts` |
| "Not late while…" | `onTheirWay`: a bank payment clearing, a held paid-ahead home, an autopay notice holding the charge. A charge in it gets no late fee, no interest, no `overdue` flip | `pending-payments.ts`, `billing-worker.ts` (per-org run) |
| Money approvals | `money_approvals.kind` `spend`/`void`/`waive`/`move`/`transfer`/`credit`/`refund`/`opening`; `requested_by` never decides; the rule (`evaluateApproval`: committee or majority of seats) decides; `settleApproval` carries it out per kind; `client_key` replays an ask; kinds map to modules (`APPROVAL_KIND_MODULES`). No policy has any rule on `money_approvals` (reads and writes are routes) | `core/server/utils/money-approvals.ts`, `approval-execute.ts`, `core/shared/money/approval-*.ts`, `scripts/lib/money-approval-perms.ts` |
| Asks on a charge | `POST /api/org/money/charges/[id]/waive` and `move`: role → `requireModule(payments)` → `requireNoAccountingLead` → `refuseMirroredCharge` → refusal checks → `openApproval`. A charge with an open waive or move is refused another | `core/server/api/org/money/charges/[id]/*` |
| Autopay | Runs on each charge's due date, never early, through the quote; scope `dues` (monthly dues and their fees and interest) or `all`; optional monthly ceiling; 10-day notice when the amount differs from the last run (Reg E 1005.10(d)), 3-day reminder, one retry after 3 days; no signed authorization, no run. A charge waiting on a notice is held (not late) | `core/shared/billing/autopay.ts`, `scripts/lib/autopay-pass.ts`, `autopay_authorizations` |
| Owner pay sheet | Bills from `GET /api/org/money/my-charges`, grouped by due date; Pay prices through `quote.ts` (server prices every payment, plan §3 rule 1) | `app/components/Home/PaySheet.vue`, `core/shared/billing/quote.ts` |
| Pay links | Signed link or letter code shows unit, amount due and lines only; pays without signing in | `core/shared/billing/pay-link*.ts`, `Payment/PayLinkPage.vue` |
| Books check | Rules 1–24 today; 6.2b adds 25 (payouts per account). Rule 2 (paid/remaining = allocations), rule 3 (statement, aging and open charges agree), rule 13 (desk agrees), rule 18 (interest and late fees follow the rules) are the ones a plan touches | `core/shared/money/books-check.ts` |
| Demo | `isDemoOrg`: demo communities refuse money writes | `core/server/utils/demo.ts` |
| Charge create through Directus | HOA Admin may still **create** `payment_requests` through Directus (the New charge form); no policy updates or deletes one (the charge cancel lock) | `scripts/lib/money-approval-perms.ts` |

Nothing named "payment plan" exists in routes, screens or collections.

---

## 1. Rules for every Phase 7 package

1. **A plan never changes what is owed, only when.** The installments add up to the money the plan
   closed, to the cent. No interest is added for the plan itself, and none is forgiven except as
   §4.6 says.
2. **The plan bills through charges.** Installments are ordinary `payment_requests` rows with
   `source: 'plan'`, so the pay sheet, the quote, autopay, pay links, allocations, statements,
   aging, the desk and Phase 6's routing need no new path for money. The plan row says what the
   charges are; the charges are what is owed.
3. **The board decides, the owner asks.** An owner (or staff on the owner's behalf) asks; the
   approval rule decides; whoever asked never decides (money approvals as they are).
4. **A payment goes where it would have gone.** Installments take the closed money in the
   community's apply order, so paying a plan pays the same funds in the same order as paying the
   same amounts without one (§3.3).
5. **A missed installment is late like any charge, once.** One late fee per missed installment, not
   one per line in it (§4.2); interest on its dues and assessment lines from its own due date.
6. Guards on every write, in order: role → `requireModule(payments)` → `requireNoAccountingLead` →
   demo read only (`isDemoOrg`, 403). A QuickBooks-mirrored charge is never in a plan. Reads
   batched (`readItemsBatch`).
7. Plain words on owner screens: "Payment plan", "Payment 3 of 6", "On track", "Payment 3 is late",
   "Paid off". Never "installment part", "allocation", "accelerate".

---

## 2. What a plan covers

### 2.1 Which charges

A plan is for **one household and one home** (`member`, `unit`). It covers every charge of that
member on that unit that is, on the day it is asked:

- open (`active`/`partially_paid`/`overdue`, `amount_remaining > 0`) and **past due** (`due_date <
  today`), or a late fee, interest or collection cost line whose parent is covered;
- not mirrored from QuickBooks (`source !== 'quickbooks'`), not a plan installment of another plan,
  not in `onTheirWay` (a bank payment clearing pays it; it is not behind);
- without an open waive or move approval (asking is refused instead, §5.1: "The board is deciding a
  waiver on October dues. Ask again when it has answered.").

The owner does not pick charges (one bill, plan §3 rule 3). Charges not yet due stay out: regular
dues keep billing and are paid as usual beside the plan (§4.4, N-8).

### 2.2 The total

`T` = Σ `amount_remaining` of the covered charges, in cents, **after** interest to the ask day is
posted (`interest-to-date.ts`, as before a quote). Held credit is not subtracted at the ask: the
worker applies it to the covered charges before approval, and §3.4 takes it off the end.

Unit 12: $533.33 × 2 + $25.00 × 2 + $119.74 = **$1,236.40**.

---

## 3. The plan in cents (pure, `core/shared/billing/payment-plan.ts`, 7.1)

### 3.1 Inputs and limits

`planInstallments({ totalCents, count, firstDue, rules })`:

- `count` from 2 to `rules.maxInstallments` (default **12**, N-7).
- `firstDue`: from 10 to 45 days after the ask (default: the 1st of the first month at least 10
  days away). Ten days leaves room for autopay's 10-day notice (Reg E) so the first payment is never
  held waiting on it.
- Monthly on the same day of the month, clamped to the month's last day (engine `daysInMonth`).
- Each installment `floor(T / count)`; **the extra cents go on the last one** (the PB.9a rule for
  monthly billing). Refused when `floor(T / count) < rules.minInstallmentCents` (default **$25.00**):
  "At most 4 payments for this amount."
- Refused when `T < rules.minTotalCents` (default **$100.00**): the owner can pay it now.

Unit 12, 6 payments from Jan 1: $206.06 × 5 and **$206.10** on Jun 1. Σ = $1,236.40.

### 3.2 Rules stored per community

`hoa_organizations.payment_plan_rules` (json, null = defaults, route-written):
`{ owners_may_ask: true, max_installments: 12, min_installment_cents: 2500, min_total_cents: 10000 }`.
Staff can always ask on an owner's behalf. `owners_may_ask: false` hides the owner's ask.

### 3.3 Lines of each installment

`planLines({ covered, installments, order })`: walk the covered charges in
`applyOrderCompare(order)` (the community's `allocation_order`) and fill installment 1, then 2, …,
exactly as `fill()` fills a payment. Each piece is a **line**: `{ n, from: <covered charge id>,
fund, requestType, part?, cents }`. Lines of one installment with the same `fund`, `requestType`
and `part` merge into one. A line becomes one charge (§3.5).

Unit 12 under `due_date_then_type` (oldest first, fees after charges of the same day): payments 1
and 2 are October's Operating line ($206.06 each); payment 3 finishes it ($14.54), takes October's
Reserve line ($106.67) and $84.85 of what comes next by due date (October's late fee, then November);
the interest lines land where their dates put them. Under Florida's
`interest_first`, the $119.74 interest and the $50 of fees fill payment 1 first ($169.74 + $36.32 of
October dues).

Why sequential and not pro rata by fund: it is what any partial payment does today, so a plan pays
each fund no sooner and no later than the same money paid without a plan; and a Florida condo's
installments obey § 718.116(3)'s order by construction (D-182).

### 3.4 Money that arrives before approval

Between the ask and the board's answer, a payment, held credit or a refund can change what the
covered charges owe. At approval, `T' = Σ amount_remaining` of the covered charges:

- `T' < T`: the difference comes **off the last installments** (the last one first; one that
  reaches $0.00 is dropped). The owner was ahead; their next payments are unchanged.
- `T' > T` (a refund or a return reopened a charge): the ask is closed as **superseded** and the
  owner is told to ask again with the new amount. Never re-priced silently.
- `T' = 0`: superseded; "It was paid while the board was deciding."

`settleInstallments(installments, T')` is pure and tested.

### 3.5 What approval writes

In this order, each step checking first so a rerun finishes a stopped one (as `settleWaiver`):

1. **Stamp the plan** `moved`: `[{ charge, fund, request_type, cents, amount_before }]`, one per
   covered charge, Σ cents = `T'`.
2. **Close the covered charges** with the waiver's cut: a charge nothing was paid on is `canceled`;
   a part-paid one has `amount` lowered by its cents (to what was paid) and reads `paid`.
   `metadata.plan = <plan id>` on each. Their open waive or move asks cannot exist (§2.1).
3. **Bill the installments**: one `payment_requests` row per line: `member`, `unit`, `fund`,
   `request_type` and `metadata.part` from the line, `amount` = `amount_remaining` = cents,
   `status: 'active'`, `due_date` = the installment's, `source: 'plan'`, `source_id: <plan id>`,
   `dedupe_key: plan:<plan>:<n>:<k>`, `title` "Payment plan 2 of 6", `metadata.plan_line = { n, of,
   from }`. Created on the app token, the author set to the approver in a second write (memory
   rule: `user_created` stamp).
4. **Plan** → `active`, `approved_at`; the approval executed; `payment_plan_approved` audit entry
   (board visibility); the owner hears it by email and in the app with the schedule.

The ledger never sees a payment: closing and re-billing are charge rows, and Σ charges owed by the
household is unchanged by steps 2 and 3 (books rule 26).

---

## 4. While the plan runs

### 4.1 Kept

An installment is **paid** when Σ `amount_remaining` of its charges is 0, **on its way** when every
open charge of it is in `onTheirWay`, **late** when neither and `today > due + grace` (the
community's `payment_grace_period_days`). The plan is **on track** while no installment is late.

`planState(plan, charges, today, graceDays)` → `{ state: 'on_track' | 'late' | 'paid_off',
paidCount, next: { n, due, cents } | null, late: [{ n, due, cents }] }`. Pure.

Nothing new holds the plan's money from late fees: the installments are not yet due, and the closed
charges are closed. **This is how "the plan stops late fees while it is kept"** (Q7), with no
change to the late-fee code for the kept case.

### 4.2 Missed

A late installment gets **one late fee**, not one per line (rule 5). `lateFeesToApply` (7.1) treats
the open charges of one installment (`source: 'plan'`, same `source_id` and `plan_line.n`; 7.3: not
the due date, so two installments an ending moves onto one day stay two) as one:

- the fee is computed on the installment: flat as set; `percent` of what is left of the installment;
  `greater_of` the flat amount or the percent of the installment's whole amount (§ 718.116(3):
  "5 percent of each delinquent installment");
- it is posted on the installment's first line in apply order that may carry a fee (not
  `late_fee`/`interest`/`collection_cost`/`balance_forward` fees part; a brought-forward balance's
  assessments part may); an installment of only fees and interest gets none; a fee already on a line
  the board later waived still counts for its installment (7.3);
- `repeat: monthly` and the cap work as today, per installment.

Interest runs on the installment's `monthly_dues` and `assessment` lines from their own due date
(as any charge, `earnsInterest` unchanged).

The worker stamps `payment_plans.late_since` (the first late installment's due date) and tells the
owner ("Payment 3 of your plan was due March 1. Pay $206.06 to keep it on track.") and the
treasurer, once per installment (`notices`). The plan does **not** end by itself (N-9): it stays
`active`, the late installment is late like any charge, and the desk shows "Plan behind". Paying the
late installment puts it back on track; `late_since` clears.

### 4.3 Paid off

When every installment charge is paid (worker, and the allocation write after a payment), the plan
→ `paid_off`, `ended_at`. The owner hears "Your payment plan is paid off."

### 4.4 Regular dues beside the plan

Dues and assessments that come due during the plan are not in it. They are billed, paid and late as
today. On the owner's screen they are separate bills; the plan card says "Your regular dues are
billed as usual." (N-8.)

### 4.5 Paying more than the installment

A payment fills open charges in apply order and due-date order, so extra money pays the next
installment(s) early; the plan card reads "Paid ahead through payment 4". Paying everything ends the
plan `paid_off`. The pay sheet offers "Pay off the plan" (ticks every plan bill).

### 4.6 Interest and fees while it is asked

From the ask until the board answers, the covered charges are **held** (they join the worker's
`onTheirWay` set, and the will-post list's): no late fee, no interest, no `overdue` flip. If
approved, nothing is charged for those days: the charges are closed with no unpaid days to count
(D-185). If rejected or withdrawn, the hold ends and the next run posts what the rules give, including
interest for the days held (`interestToPost` posts every unposted day; a `once` late fee already
posted is not posted again).

---

## 5. Asks, decisions and endings

### 5.1 Ask (owner or staff)

`POST /api/org/money/payment-plans` `{ orgId, memberId?, unitId, count, firstDue, autopay, note?,
clientKey }`. The owner asks for themselves (a member linked to the unit, or a manager of the
owner's account, as my-charges reads it); an admin, board seat or Treasurer may ask on the owner's
behalf (`memberId`). Guards (rule 6), then refused when: `owners_may_ask` is off for an owner;
nothing covered is past due; a plan for this member and unit is `asked` or `active`
(`open_key` unique, §9); a covered charge has an open waive or move; §3.1's limits.

It writes the `payment_plans` row (`asked`, `installments`, `covered` ids, `total_cents`) and opens
a `money_approvals` row `kind: 'plan'`, `payment_plan`, `requested_by`, `client_key`; the approvers
are told ("Unit 12 asks to pay $1,236.40 in 6 monthly payments of $206.06"). A replayed ask returns
the same plan.

`GET /api/org/money/payment-plans/preview` prices the schedule before the ask (pure §3.1, §3.3).

### 5.2 Decide

Through the approvals screen and `settleApproval` (`kind: 'plan'` → `settlePlan`), as every kind:
approved → §3.4 and §3.5; rejected → `rejected`, hold ends, the owner hears with the board's note.
`APPROVAL_KIND_MODULES.plan = ['payments']`. The board may change only the count and first date
before approving (a change opens the next round, as an amount change does today); never the total.

### 5.3 Withdraw

The owner (or whoever asked) may withdraw an `asked` plan: `withdrawn`, approval superseded, hold
ends. An `active` plan cannot be withdrawn: pay it off.

### 5.4 End early (board)

An admin or board seat asks to end an active plan (`kind: 'plan'`, `lines.action: 'end'`, reason
required); the rule decides. Approved: every unpaid installment charge's `due_date` becomes the
decision day (charges not yet due may move: `dueDateLock` allows it), so the rest is due now with
the usual grace; plan → `ended`, `end_reason: 'board'`; autopay stops carrying it. **Needs Peter
N-10.**

### 5.5 Home sold mid-plan

When the member stops owning the unit (the owner link's `owned_until` set, or the member removed),
the next worker run ends the plan: unpaid installment charges become due on the last day owned
(`end_reason: 'sold'`), so the estoppel figure and the closing collect it; the board is told. The
charges stay with the seller (as every charge does on a sale; a Move is still the board's ask).

### 5.6 Corrections on plan charges

- **Waive** a plan charge: allowed (the board forgives part of the plan); the plan's state reads the
  lower amount. The `plan_line` keeps the original cents for rule 26.
- **Move**, **withdraw**, **due date change**, **amount change** on a plan charge: refused, "It is
  part of a payment plan." (`moveRefusal`, `withdrawRefusal`, `dueDateLock`, `amountRefusal`.)
- A covered original is closed; it cannot be waived or moved after approval (it is not open).

---

## 6. Autopay carries the plan

`payment_plans.autopay` (the owner's choice at the ask, changeable on the plan card).

- `inScope` (autopay.ts) gains: a charge with `source: 'plan'` whose plan has `autopay: true` is in
  scope for **either** scope. Its fees and interest follow it (they hang off the plan charge).
- The installment runs on its due date like any charge, alone or with dues due the same day (one
  run per due date, as today). The ceiling counts it; over the ceiling holds the run and tells the
  owner (as today); the ask screen warns when ceiling < next dues + installment.
- Reg E: a plan changes the amount of the run → the 10-day notice goes out as for any changed amount
  (§3.1 keeps the first date ≥ 10 days out so it is never late waiting).
- An owner without autopay who turns it on at the ask signs the authorization in the same sheet
  (`AutopaySheet`, its text unchanged: it already covers "what I owe on each due date"). The plan
  ask and the authorization are separate records.
- Autopay off (owner, method removed, `member_left`): the plan is unchanged, paid by hand.
- A failed autopay installment retries once after 3 days (as today); if that makes it late, §4.2.

---

## 7. Refunds and returns

Nothing special: a returned bank payment or an approved refund reverses its allocations on the plan
charges; they reopen; if past due and grace they are late (§4.2). A returned-payment fee (Decided 6)
is its own charge outside the plan. A plan that was `paid_off` and reopens goes back to `active`
(the worker, `ended_at` cleared, the owner told).

---

## 8. Screens (7.2)

### 8.1 Owner (phone first, plan §3 rule 7)

- **On an overdue bill** (Home and payments page): primary stays **Pay**; secondary "Can't pay it
  all? Ask for a payment plan" when `owners_may_ask` and nothing is held.
- **Ask sheet** (`app/components/Payment/PlanAskSheet.vue`): the total and what it covers (tap
  opens the lines, rule 5 of plan §3); "How many payments?" (2…max, a segmented stepper); first
  date; the schedule ("6 payments: $206.06 on the 1st, Jan–May, $206.10 on Jun 1"); "Pay each one
  automatically" (with the saved method, or set up in place); a note to the board; **Send to the
  board**. Then "Asked on Dec 14. The board will answer." with **Withdraw**.
- **Plan card** (`Payment/PlanCard.vue`) once active: "Payment plan · 2 of 6 paid · Next $206.06 on
  Mar 1 · On track" / "Payment 3 is late"; tap opens the schedule with each payment's state. Bills
  for plan payments are titled "Payment plan 3 of 6" (`billTitle` when every line is `source:
  'plan'`). "Pay off the plan" on the card.
- **Pay link / letter** (no sign-in): shows plan bills like any bill; no ask from a pay link (D-188).
- **Statement**: the closed charges show "Moved to payment plan −$X" on the approval day; the
  installments are charges.

### 8.2 Board and staff

- **Approvals** (existing list): headline "Payment plan for Unit 12 — $1,236.40 in 6 payments", the
  covered lines, the schedule, the owner's note, past plans for the home (kept, ended, rejected),
  and approve / reject with a note; count and first date editable before approving.
- **Collections desk**: "On a plan" chip on the household; a "Plans" filter (active, behind, asked);
  "Ask for a plan" on a household row (staff on the owner's behalf) opens the same sheet.
- **Plan detail** (household page): schedule, state, notices sent, End plan (board ask).

All asks and decisions refuse in demo communities; the screens render (read only).

---

## 9. Schema: `scripts/add-payment-plan-fields.ts` (package 7.0, stop for Peter to apply)

Idempotent, dry run by default, `pnpm add:payment-plan-fields`. The new collection carries
`organization`, has **no Directus policy** (server token only), joins
`core/shared/export/collections.ts` (both tiers: it is the household's record, like
`payment_requests`). Hand-written types; after the apply `pnpm snapshot:layout` and `pnpm
generate:types` must match; reads name the new fields only once they exist (`liveFieldsOf`).

| Collection / field | Type | Notes |
|---|---|---|
| `payment_plans` (new) | — | Server token only |
| `.organization` | m2o `hoa_organizations`, required, CASCADE | |
| `.member` | m2o `hoa_members`, SET NULL | Who owes |
| `.member_name` | string | Kept if the member is deleted (as `autopay_authorizations`) |
| `.unit` | m2o `hoa_units`, SET NULL | The home |
| `.status` | choice `asked`/`active`/`paid_off`/`ended`/`rejected`/`withdrawn`, default `asked` | |
| `.open_key` | string, unique, null | `<org>:<member>:<unit>` while `asked`/`active`; null after. One open plan per home and owner |
| `.total_cents` | integer | `T` at the ask |
| `.installments` | json | `[{ n, due, cents }]`: asked, then as settled (§3.4) |
| `.covered` | json | Charge ids covered at the ask |
| `.moved` | json | `[{ charge, fund, request_type, cents, amount_before }]` at approval |
| `.autopay` | boolean, default false | Autopay carries the plan (§6) |
| `.note` | text | The owner's note to the board |
| `.approval` | m2o `money_approvals`, SET NULL | The ask's approval |
| `.requested_by` | m2o `directus_users`, SET NULL | Who asked |
| `.approved_at`, `.ended_at` | timestamp | |
| `.end_reason` | choice `board`/`sold`, null | Ended early |
| `.late_since` | date, null | The first late installment's due date; null on track |
| `.notices` | json | `[{ kind, n, at }]` sent (late, paid off, ended) |
| `.date_created`, `.date_updated` | timestamp | |
| `money_approvals.payment_plan` | m2o `payment_plans`, SET NULL | For `kind: 'plan'` |
| `money_approvals.kind` | add choice `plan` | |
| `payment_requests.source` | ensure choice `plan` | Already in the types; added if the field's choices lack it |
| `hoa_organizations.payment_plan_rules` | json, null | §3.2. Route-written: shut to HOA Admin create/update |

No permission row changes on `money_approvals` (no policy has one). HOA Admin's `*` write rules on
`hoa_organizations` are spelled out without `payment_plan_rules` (and without what is already
shut there). **One apply for Phase 7.** No data writes.

---

## 10. Books check

**Rule 26, payment plans (plan §8: "plans (7)"):** for each plan not `asked`/`rejected`/`withdrawn`:

1. Σ `installments.cents` = Σ `moved.cents` = Σ over its `source: 'plan'` charges of (`amount` +
   waived), to the cent; every installment's lines sum to its cents.
2. Every covered charge in `moved` reads `metadata.plan` = the plan, and its `amount` =
   `amount_before − cents` (less any waiver before the plan); none is open.
3. Every `source: 'plan'` charge names an existing plan of the same community, member and unit, in
   `dedupe_key` `plan:<plan>:<n>:<k>`, and none exists for an `asked`/`rejected`/`withdrawn` plan
   (catches a charge made by hand through Directus with `source: plan`).
4. No late fee on a plan charge before its due date + grace (of its day), at most one late fee per
   installment per period, and none on a covered charge dated on or after the ask.
5. `paid_off` plans have no open charge; `active` plans have one.

Rule 18 changes: interest lines and late fees on a covered charge recompute with the plan's `cents`
added back like a waiver (`waivedCents` reads `moved`); interest/late-fee lines that are themselves
plan charges (`source: 'plan'`) are checked by rule 26, not rule 18. Rules 2, 3 and 13 need no
change (the cut and the new charges are ordinary rows), which is the check that the design holds.

---

## 11. Build order (replaces the plan's 7.1–7.3 rows)

Same conductor rules (plan §7). One writer at a time.

| Id | Model | Depends | Files in scope | Tests | Done when |
|---|---|---|---|---|---|
| **7.0** | Opus | Phase 4 | This spec; `scripts/add-payment-plan-fields.ts`, `scripts/lib/payment-plan-fields.ts`, `tests/scripts/add-payment-plan-fields.test.ts`, `core/types/directus.ts`, `core/shared/export/collections.ts`, `admin-shut-fields.ts`, `package.json` | Fake client: dry run only GETs; rerun finds nothing; a field of another type aborts; no policy on `payment_plans`; `payment_plan_rules` shut | Committed; dry run shown. **Stop for Peter to apply**; then `snapshot:layout`, `generate:types` matches |
| 7.1a | Opus | 7.0 applied | `core/shared/billing/payment-plan.ts` (`planInstallments`, `planLines`, `settleInstallments`, `planState`, `coveredCharges`), engine `lateFeesToApply` one-fee-per-installment, autopay `inScope`, `charge-corrections.ts` refusals, books rule 26 and rule 18's add-back, `tests/shared/payment-plan.test.ts`, `tests/shared/books-check-plans.test.ts` | Unit 12 to the cent under `due_date_then_type` and `interest_first`; remainder on the last; limits; payment before approval off the end; refund before approval supersedes; kept / late / paid-off / paid-ahead states; one late fee per missed installment (flat, percent, greater_of); no fee while kept; autopay scope `dues` takes a plan charge only with `autopay`; rule 26 each seeded-bad row | Pure; every §12 edge case has a test |
| 7.1b | Sonnet | 7.1a | `core/server/api/org/money/payment-plans/*` (preview, ask, withdraw, end ask), `settlePlan` in `money-approvals.ts` (+ `approval-modules.ts`, headline), worker: hold while asked, `late_since`/notices, paid-off and sold endings (`scripts/billing-worker.ts`, `scripts/lib/`), `my-charges` and `desk` reading plans, statement "Moved to payment plan" rows | Route guards in order; replayed ask; open-key refusal; approve writes §3.5 once (rerun writes nothing); reject releases the hold and the next dry run posts the deferred interest; sold ends the plan; demo refused | On payments-test: an owner asks, two seats approve, installments appear, books check green |
| 7.2 | Sonnet | 7.1b | `Payment/PlanAskSheet.vue`, `Payment/PlanCard.vue`, overdue-bill entry on Home and payments page, approvals list headline and detail, desk chip and filter, household plan detail, `billTitle` for plan bills | Component tests for the sheet's schedule and refusals | Walked as the test owner (ask, autopay on, pay one installment by test bank, pay off) and as two board seats (approve), at 375 and 1280 |
| 7.3 | Opus | all | Review | Full suite, typecheck, lint, audits, `check:books` (rule 26) on payments-test and the demos; §13 walked; Unit 12's case to the cent | Clean |

---

## 12. Edge cases (each has a 7.1a test or a 7.1b route test)

| Case | What happens |
|---|---|
| Missed installment | Late after grace; one late fee on it (§4.2), interest on its dues/assessment lines; owner and treasurer told once; plan stays active; paying it puts the plan back on track |
| Partial payment | Fills the installment's lines in apply order; it is late until fully paid (or on its way) |
| Payment larger than the installment | Pays the next installments early (§4.5); everything paid → `paid_off` |
| A bill in two funds | Lines per fund, in apply order (§3.3); each plan charge has one fund, so Phase 6 routing and fund balances need nothing new |
| Home sold mid-plan | Ended `sold`; the rest due on the last day owned (§5.5) |
| Fee or interest already charged | Covered and moved into the plan like any line (N-11); no new fee or interest while asked (§4.6) or kept |
| Autopay on / off | §6; off leaves the plan unchanged |
| Refund or return | Reopens the plan charges it had paid (§7); a paid-off plan reopens to active |
| Payment or credit before approval | Off the last installments (§3.4) |
| Refund before approval | Ask superseded; ask again |
| Owner has two homes | One plan per home; each home's overdue charges only |
| Charge with an open waive or move | Ask refused until it is decided (§2.1) |
| Bank payment clearing on an overdue charge | That charge is not covered (it is being paid) |
| QuickBooks leads | Ask and decide refused (`requireNoAccountingLead`); mirrored charges never covered |
| Finance level lowered mid-plan (Decided 13) | Plan charges are already billed; they stay owed (as a paid-ahead payment's months do) |
| Demo community | Read only: asks and decisions 403 |

---

## 13. Decisions

Adopted unless Peter objects (D-180 to D-189):

| # | Decision | Recommendation / status |
|---|---|---|
| D-180 | Installments are ordinary charges (`source: 'plan'`); the covered charges are closed with the waiver's cut | Adopted: due dates of late charges are locked (`dueDateLock`), and every money path already reads charges |
| D-181 | One plan per owner per home, covering everything past due on it | Adopted (one bill; nothing for the owner to pick) |
| D-182 | Lines fill in the community's apply order, not pro rata by fund | Adopted (same as any partial payment; Florida's order by construction) |
| D-183 | Equal installments, extra cents on the last; first due 10–45 days out | Adopted (PB.9a's rule; Reg E's 10 days) |
| D-184 | One late fee per missed installment, computed on the installment | Adopted (§ 718.116(3) "each delinquent installment"; one installment is one bill) |
| D-185 | Charges are held while the ask waits; approved, those days earn nothing; rejected, they are charged | Adopted (the board's time to decide does not cost the owner who asked) |
| D-186 | Money arriving before approval comes off the last installments; a reopened charge supersedes the ask | Adopted (never re-price an agreed schedule upward) |
| D-187 | Autopay carries plan charges in either scope when the owner chose it | Adopted (Q5's scopes stay as signed; the plan ask is the owner's choice for this money) |
| D-188 | No ask from a pay link or letter; sign-in needed | Adopted (an ask is a request the board answers by name) |
| D-189 | A sale ends the plan and brings the rest due on the last day owned | Adopted (the estoppel figure must be the whole balance) |

| # | Needs Peter | Recommendation |
|---|---|---|
| **N-7** | **Longest plan and smallest payment** a community allows by default | **12 monthly payments, at least $25.00 each, at least $100.00 in all**, each a community setting **Decided (Peter, 2026-12-14): as recommended.** |
| **N-8** | **Must the owner also keep regular dues current** for the plan to count as kept? | **No.** Regular dues are billed and late as usual, outside the plan; the plan is kept by its own payments. Linking them makes one late dues bill break a plan, which is harder to explain and to check **Decided (Peter, 2026-12-14): as recommended.** |
| **N-9** | **Does a missed payment end the plan by itself?** | **No.** The missed payment is late (one fee, interest), the owner and treasurer are told, and the board may end the plan (N-10). Ending automatically surprises an owner who is a few days late **Decided (Peter, 2026-12-14): as recommended.** |
| **N-10** | **When the board ends a plan, is the rest due at once?** | **Yes, due on the decision day with the usual grace**, through money approvals with a reason. Whether a declaration allows calling the whole balance due is the board's and counsel's question; the app records the vote **Decided (Peter, 2026-12-14): as recommended.** |
| **N-11** | **Are late fees and interest already charged put in the plan, or waived by approving it?** | **Put in the plan.** Waiving stays its own ask (Waive), so the board decides it on its own and the books show it as a waiver **Decided (Peter, 2026-12-14): as recommended.** Late fees and interest stay the community's own settings (Settings › Payments, collection rules): a plan follows them and changes none. |
| **N-12** | **May owners ask at all, or only staff on their behalf?** | **Owners may ask by default**, with a community switch (`owners_may_ask`) to turn it off **Decided (Peter, 2026-12-14): as recommended.** |

---

## 14. The end-to-end case (the review walks it on payments-test)

1. Seed Unit 12 behind as above (two months, two late fees, interest on). Desk: "Behind $1,236.40".
2. As the test owner at 375: the overdue bill shows Pay and "Ask for a payment plan". Ask 6 payments
   from Jan 1 with autopay on (test bank). The sheet shows $206.06 × 5 and $206.10.
3. The worker's dry run the next day posts no late fee or interest on Unit 12 (held).
4. Record a $100 check on Unit 12 before the board answers. Two board seats approve: the schedule
   reads $206.06 × 5 and $106.10 (the $100 came off the last payment); the old charges read moved; the
   new charges are billed; books check green (rule 26).
5. Run the worker as of Jan 1: autopay pays payment 1 (after its 10-day notice). As of Feb 1 with the
   test bank failing: the retry fails; as of Feb 1 + grace: one late fee on payment 2; the plan reads
   "Payment 2 is late"; the treasurer is told.
6. Pay payment 2 by card: back on track. Pay off the plan from the card: `paid_off`; statement and
   aging agree (rule 3).
7. A second home: ask, then end the owner link (sold): the plan ends and the rest is due on the last
   day owned.
