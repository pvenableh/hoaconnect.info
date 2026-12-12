# Spec — The treasurer's and manager's desk (Phase 4 of plan-payments-easy)

> Package 4.0. Written 2026-12-12 from the code on `payments-easy` at
> `9329470f` (main merged: the UX rollout's waves 0–12 are in, W12.5 committed).
> Line numbers are as read that day. Builds on
> [spec-payments-exact.md](spec-payments-exact.md) (Phase 1, built),
> [spec-payments-owner.md](spec-payments-owner.md) (Phase 2, written, not
> built; its D-1 to D-17 are adopted, D-1 is Peter's decision of 2026-12-12),
> the plan's §3 rules, §10 decisions and §12 R1/R2, and the UX rollout
> ([plan-ux-rollout.md](plan-ux-rollout.md) §2.7–2.9, [ux-standards.md](ux-standards.md)).
> Workers: read §0, §1 and the section your package names. §15 is the build
> order and replaces the plan's Phase 4 table (plan §7 rule 3).
>
> **Phase 4 builds after Phase 2** (plan §6: they share the quote, the record
> sheet and the nav registry). Three parts lean on Phase 2 work: refunds on
> direct charges (2.2a), the server PDF renderer (2.4), and charge-posted
> notices (2.5). §16 lists the points where this spec and Phase 2 meet.
> Stripe stays in test mode throughout.

---

## 0. What the code does today (facts this spec builds on)

| Area | Fact | Where |
|---|---|---|
| Money hub | `admin/payments`: `AppPageHeader` "Payments" with New charge (admin). On a phone, `PaymentWhoPaid` leads (W10.1). At the desk, an `AppStatBand` of four tiles (Outstanding, Collected in <month>, Billed for <month>, Paid so far), each opening its rows in a `Dialog`, then `AdminMoneyGlance`. Tabs `Overview · Charges · Recurring · Reports` (`AppTabLine`). Overview = "Income vs expenses (**all time**)" card (`totalCollected` = Σ `amount_paid` over loaded charges) + Recent activity (summary's transactions merged with expenses) | `app/pages/[slug]/admin/payments/index.vue` |
| Summary | `GET /api/org/money/summary` → `summariseMoney` (collected, billed, rate, outstanding by fund, `chargeRows` with `memberId`, `activity`), one batched read, `requireMoneyReadFrom` (admin, board seats) | `core/shared/money/summary.ts`, `core/server/api/org/money/summary.get.ts` |
| Who paid | `whoPaid` (pure, sums only the summary's `remaining`): billed households, paid ones, unpaid sorted longest late. `PaymentWhoPaid` shows the facts sentence, the unpaid list, a household sheet (open charges, Record a Payment, Remind), Select → Remind Selected | `core/shared/money/who-paid.ts`, `app/components/Payment/WhoPaid.vue` |
| Remind | `PaymentRemindSheet` sends a **plain email through the composer's routes** (`useEmailSystem` save + send); names no amount; admin only. W10.1 deviation: "a dedicated reminder route belongs to payments-easy Phase 4.3" | `app/components/Payment/RemindSheet.vue`, plan-ux-rollout W10 log |
| Automatic reminders | The worker sends 7 days before, on the due day, past grace, and stamps `metadata.reminders` on the charge; skips a charge with a bank payment on its way (1.9) | `scripts/billing-worker.ts`, `core/server/utils/reminders.ts` |
| Charges | `POST /api/org/money/charges`: **one** charge to **one** member, admin only, fund checked; `request_type` ∈ `monthly_dues/assessment/late_fee/other`; `source` ∈ `schedule/manual/late_fee/plan/quickbooks`; `dedupe_key` (unique) | `core/server/api/org/money/charges/index.post.ts`; `PaymentRequest` in `core/types/directus.ts:3240-3290` |
| Corrections | Edit, Withdraw (admin); Ask to Waive, Move (`money:enter`) open a `money_approvals` row (`kind` ∈ `spend/void/waive/move/transfer`); the rule decides from board seats; the requester never decides; the daily settle cron re-checks | `core/server/api/org/money/charges/[id]/*.post.ts`, `core/server/utils/money-approvals.ts`, `core/shared/money/approval-rule.ts`, `core/server/api/money/approvals/settle.ts` |
| Schedules | **Written straight to Directus by the browser**: `ChargeForm.vue` `createSchedule` (one member only), `payments/index.vue` `updateSchedule` (Pause/Resume/Cancel). Read through `GET /api/org/money/schedules`. Update/delete are locked while QuickBooks leads (Directus item filter on `quickbooks_leads`); **create is not** (plan-funds-and-ar §9, review (c)) | `app/components/Payment/ChargeForm.vue:32,79`, `payments/index.vue:24,211` |
| Schedule fields | `amount`, `frequency`, `cadence`, `start_date`, `next_payment_date`, `end_date`, `status`, `member`, `audience` (`{all:true}` / `{units:[…]}`), `amount_source` (`fixed/per_unit_rate/ownership_pct`), `generate_days_ahead`, `last_generated_period`, `fund` | `PaymentSchedule`, `core/types/directus.ts:3290-3326` |
| Dues engine | `chargesDueForPeriod`: `ownership_pct` splits the **base amount of each unit among its co-owners** by `ownership_percentage`; `fixed` and `per_unit_rate` bill the responsible owner (`responsibleLink`: primary unit first); `per_unit_rate` multiplies by `l.unit_rate ?? 1`, and the worker passes `unit_rate: 1` (units carry no rate). Charge key per (schedule, unit, period, member) | `core/shared/billing/engine.ts:341-440`, `scripts/billing-worker.ts:275,1019` |
| Assessments | `planAssessment`: `equal`; `per_unit_rate` (weight = rate, missing → 1; route passes `rate: null`); `ownership_pct` = **unit weight by `voting_weight`** (any missing → equal for all) **and** co-owner split inside the unit. Wizard `Funds/AssessmentWizard.vue` (Amount, Split, Dates, Review), preview = publish | `core/shared/funds/assessment.ts`, `core/server/utils/fund-assessments.ts:90-118` |
| Units | `hoa_units.voting_weight`: "percentage interest as the declaration states it". No dues rate | `core/types/directus.ts:2882` |
| Receivables access | `billing` grant (manager): read every household's charges, payments, deposits, aging, statements; record offline payments; open/close deposits; **not** reverse (admin), expenses, funds, transfers or approvals | `core/server/utils/billing-access.ts` |
| Record payment | `POST /api/org/payments/record` (`memberId, amount, method, reference, receivedOn, lines?, depositId?, clientKey`): `offline_<clientKey>` replay key, allocations dated by the day received, apply order or the recorder's lines; admin, seats (`money:enter`), billing manager | `core/server/api/org/payments/record.post.ts`, `Receivables/RecordPaymentSheet.vue` |
| Bank feed | `bank_transactions`: `amount` (+ in), `match_kind` ∈ `none/deposit/transfer/expense/ignored`, `deposit`, `unit` / `vendor` confirmed by a person (`party_by`, `party_at`). `POST matches/deposit` matches an inflow to a **closed deposit** (`canMatchDeposits`: admin, seats with `money:enter`, billing manager). `admin/bank` is `AppDeskOnly` on phones: balance and unmatched count (W12.2) | `core/types/directus.ts:260-300`, `core/server/api/org/bank/*`, `core/shared/bank/access.ts`, `app/pages/[slug]/admin/bank.vue` |
| Payouts | `payout.paid/failed/canceled` are only logged; nothing stored | `core/server/api/stripe/webhook.post.ts:198-202,1253` |
| Refunds | Ops only (`Ops/RefundDialog.vue`, `api/ops/charges/[id]/refund.post.ts`). `charge.refunded` books a **delta** (`planChargeRefund`), reversing allocations **fee last** (`splitRefundForFee`). Community admins can only *reverse* an offline payment | `core/shared/billing/refund.ts`, `core/shared/billing/fee-booking.ts`, `Receivables/ReversePaymentSheet.vue` |
| Credit memo | `payment_transactions.method` already has `credit_memo`: the QuickBooks mirror writes one transaction "held whole as credit until a payment applies it". Nothing in the app makes one | `core/shared/quickbooks/mirror.ts:15,561,716` |
| Violations | `hoa_requests.type = 'violation'` with `unit` and `member` (the subject); worked on `manage/inquiries` (areas `inquiries`, `violations`) | `core/types/directus.ts:2519-2540`, `core/shared/nav/registry.ts:272` |
| Books check | Rules 1–8 (Phase 1); Phase 2 adds 9 (fee on debit) and 10 (my-account closing). Pure `checkBooks`, `pnpm check:books`, board panel | `core/shared/money/books-check.ts` |
| Desk-only shell | `AppDeskOnly` (slot = read-only view and away-from-desk verbs, then "… on a computer · Copy link") | `app/components/App/DeskOnly.vue` |

### 0.1 Items handed to Phase 4

| Item | From | Taken by |
|---|---|---|
| "Income vs expenses (all time)" and the Charges tab's Paid bar sum all-time `amount_paid` | 1.9, spec-payments-owner §0 | 4.3 (§5.6) |
| `returned_payment_fee` has no settings field and HOA Admin can't write it | 1.9 | 4.1 (permission), 4.3 (field, §5.6) |
| A dedicated reminder route (Remind goes through the composer) | W10.1 deviation | 4.3 (§5.4) |
| Schedule create is open while QuickBooks leads | plan-funds-and-ar §9 (c) | 4.1 (§3.4) |
| Billing-schedule writes don't check the finance level | plan-funds-and-ar §9 Phase 2 listing (6) | 4.1 (the route calls `requireModule`) |
| D9: `ownership_pct` means two things; `per_unit_rate` hard-coded to 1 | plan §2 | 4.0 (§2), 4.1, 4.2 |
| "A card fee was charged on a debit card: refund $19.50" (D-16, rule 9) has no in-app refund | spec-payments-owner §3.3 | 4.4 (the refund sheet's fee line, §6.4) |

---

## 1. Rules for every Phase 4 package

1. Plan §3 holds: the server prices and writes every amount; a fee is never
   dues; every number opens its rows; nothing moves money without a person.
2. Every money write: role check → `requireModule` → `requireNoAccountingLead`
   (QuickBooks leads → 409 `quickbooks_leads`) → refuse mirrored charges. Demo
   refused for anything that reaches Stripe.
3. One batched read per route (`readItemsBatch`); writes in batches
   (`createItems` ≤ 100 per call), never a write per row in a loop of awaits.
4. Integer cents in every new pure module; dollars only at the edges. Pure
   logic in `core/shared/<area>/` with Vitest. Routes under
   `core/server/api/org/money/` unless they belong to the bank.
5. A preview is the publish: a wizard's or sheet's preview comes from the same
   pure function the write uses, so the preview equals what is written
   (as `planAssessment` already does).
6. Every write the app token makes is authored as the token's user: set
   `requested_by` / `recorded_by` / the real author in the same row's own
   fields, or a second write where Directus stamps `user_created`.
7. Replays write nothing: each write carries a key (`clientKey`, `runKey`,
   `dedupe_key`, a Stripe id) and the second call answers as the first did.
8. Staff words may be precise ("Collection rate", "Credit memo",
   "Payout"); owner-facing notices keep the owner words of spec-payments-owner §1.
9. Buttons `AppButton` Title Case; row labels sentence case; theme tokens
   only; `AppStatusDot` for state; one Filter button; no money on a swipe
   (plan-ux-rollout §2.3, 2.9 "Money"). Ratchets go down, never up.
10. Test mode: `PaymentTestModeBand` on every desk screen and in every sheet
    that moves money; refunds and payouts in a test community use the test key
    only (`getStripeFor(orgId)`).

---

## 2. One meaning for each split method (the 4.0 row; D9)

Two questions, asked separately and stored separately:

**A. How much does each unit owe?** — `split_method`

| Value | Meaning | Reads | Missing data |
|---|---|---|---|
| `equal` | The same amount for every unit billed | the schedule's `amount` (per unit per period) | — |
| `unit_rate` | Each unit's own amount, **stored on the unit** (`hoa_units.dues_rate`, a monthly amount; D-19) | `dues_rate × months in the period` (monthly 1, quarterly 3, semiannual 6, annual 12) | A unit with no `dues_rate` is not billed and is named (D-20) |
| `percent_interest` | The unit's share of a whole, by **percentage interest** (`hoa_units.voting_weight`, today's field and meaning) | the schedule's `amount` = the community total per period; unit share = total × weight ÷ Σ weights of the units billed | Any billed unit without a weight > 0 → the whole schedule refuses and names them (D-20) |

**B. Who in the unit pays it?** — `co_owner_split` (the **co-owner split**, named
separately, never a split method)

| Value | Meaning |
|---|---|
| `primary` (default) | The unit's responsible owner pays the unit's amount (`responsibleLink`: primary-unit owner, then the earliest) |
| `ownership` | The unit's amount is split among its current owners by `hoa_member_units.ownership_percentage`; equal when any is missing (today's `splitCents`) |

Rounding: whole cents by largest remainder; ties go to the first unit (by
`unit_number`, natural sort), then the first owner, then the first fund in the
group (§3.2), so every level sums exactly to its parent. One pure module,
`core/shared/billing/split.ts`:

```ts
export type SplitMethod = "equal" | "unit_rate" | "percent_interest";
export type CoOwnerSplit = "primary" | "ownership";
export interface SplitUnit { unitId: string; label: string; duesRateCents: number | null; weight: number | null; links: BillableLink[] }
export type SplitRefusal = { reason: "no_rate" | "no_weight" | "no_owner"; unitIds: string[] };
export function unitAmounts(method: SplitMethod, amountCents: number, units: SplitUnit[], monthsInPeriod: number):
  { amounts: Map<string, number>; skipped: SplitRefusal[] } | { refused: SplitRefusal };
export function ownerShares(unitCents: number, links: BillableLink[], split: CoOwnerSplit): Array<{ memberId: string; cents: number }>;
export function fundShares(totalCents: number, shares: Array<{ fundId: string | null; bps: number }>): number[];  // Σ = total
export const LEGACY: Record<string, { split_method: SplitMethod; co_owner_split: CoOwnerSplit }>; // the map below
```

`unit_rate` with a missing rate **skips** that unit (others are billed;
the unit is named); `percent_interest` with a missing weight **refuses** the
whole run, because every other unit's share would be wrong (D-20). A unit with
no owner link is never billed under any method (today's `unbilledUnits`).

### 2.1 D9's rename, mapped

| Where | Today | After (fields) | Behaviour change |
|---|---|---|---|
| Dues schedule | `amount_source: fixed` | `split_method: equal`, `co_owner_split: primary` | none |
| Dues schedule | `amount_source: per_unit_rate` | `split_method: unit_rate`, `co_owner_split: primary` | The rate now comes from `hoa_units.dues_rate` and **is** the amount (today: `amount × 1`) |
| Dues schedule | `amount_source: ownership_pct` | `split_method: equal`, `co_owner_split: ownership` | none (it always meant the co-owner split) |
| Assessment | `method: equal` | `equal` + `primary` | none |
| Assessment | `method: per_unit_rate` | `unit_rate` + `primary`: each unit's share of the total is weighted by its `dues_rate` | The weight is the unit's dues rate (today 1 for every unit, so equal) |
| Assessment | `method: ownership_pct` | `percent_interest` + `ownership` | A unit missing a weight refuses the plan instead of falling back to equal for all (D-20) |

`amount_source` stays on the row and stops being read once `split_method`
exists (reads go `split_method ?? LEGACY[amount_source]` until the apply, then
the fallback goes, as `PAYMENT_FEE_FIELDS` did); Phase 8 drops it (D-18). The
assessment routes and wizard take `split_method` + `co_owner_split` instead of
`method`; `planAssessment` calls `unitAmounts` and `ownerShares`, so dues and
assessments share one split. Every org is test data: the 4.1 script rewrites
existing schedules by the map (dry run shows each row).

---

## 3. Schema and the schedules route (package 4.1) — **stop for Peter to apply**

### 3.1 The script

`scripts/add-desk-fields.ts` (`pnpm add:desk-fields`), idempotent, dry run by
default, `--apply`. One script for the phase (plan §5), applied once:

| Collection | Change | Why |
|---|---|---|
| `hoa_units` | + `dues_rate` decimal(10,2), null — "Monthly dues for this unit" | §2 `unit_rate` (D-19) |
| `payment_schedules` | + `split_method` string `equal/unit_rate/percent_interest`, null; + `co_owner_split` string `primary/ownership`, default `primary`; + `schedule_group` uuid string, null — the wizard's set of per-fund schedules; + `fund_share_bps` integer, null — a `unit_rate` group's fund share (D-21); + `created_by` M2O `directus_users` | §2, §4 |
| `payment_schedules` (data) | rewrite each row's `split_method` / `co_owner_split` from `amount_source` by §2.1 | test data only |
| `payment_requests` | `request_type` + choice `fine`; `source` + choices `bulk`, `violation` | §6.1, §6.2 (D-27) |
| `payment_transactions` | + `fee_refunded` decimal(10,2), null — fee given back by refunds; + `payout` M2O `stripe_payouts`, null | §6.4, §7.2 |
| `money_approvals` | `kind` + choices `credit`, `refund`; + `member` M2O `hoa_members` (credit); + `transaction` M2O `payment_transactions` (refund); + `lines` JSON (refund lines, §6.4); + `executed_at` timestamp; + `execution` JSON (`{ stripeRefundId?, transactionId?, error?, attempts }`) | §6.3, §6.4 (D-28, D-29, D-30) |
| `stripe_payouts` (new) | see §7.2; carries `organization`; **no Directus policy** (server token only); joins `core/shared/export/collections.ts` | §7.2 (D-32) |
| `bank_transactions` | `match_kind` + choice `payout`; + `payout` M2O `stripe_payouts`, null | §7.3 |

Permissions in the same apply (D-23, D-34), shown in the dry run with each
policy row's field count before and after:

- HOA Admin policy: **remove** create, update and delete on `payment_schedules`
  (every write goes through §3.4); keep read.
- HOA Admin policy: `hoa_units` update **without** `dues_rate` (written by the
  wizard's route only, §4.4).
- HOA Admin policy: `hoa_organizations` update **gains** `returned_payment_fee`.
- `stripe_payouts`: no policy rows.

Types hand-written in `core/types/directus.ts` (`StripePayout`, the new fields
and choices); `pnpm generate:types` must match after the apply. Reads that name
a new field are gated behind `DESK_FIELDS=1` until the apply, then the gate is
removed in the first package after it (as 1.9 did for `PAYMENT_FEE_FIELDS`).

### 3.2 Schedule groups

A **group** is the set of schedules the dues wizard makes for one "dues"
decision, one per fund ("$320 Operating, $80 Reserve savings"). All members of
a group share `schedule_group`, `title`, `cadence`, `start_date`,
`generate_days_ahead`, `audience`, `member`, `split_method`, `co_owner_split`
and `status`; each has its own `fund` and its own `amount` (`equal`,
`percent_interest`) or `fund_share_bps` (`unit_rate`, Σ = 10000 across the
group). Because the owner's bill (spec-payments-owner §2.1) groups charges by
unit and due day, a group's charges arrive as **one bill with a line per
fund**. A schedule made before Phase 4 is a group of one (`schedule_group`
null).

The worker generates per schedule as today (key per schedule, unit, period,
member), but `unit_rate` reads its siblings' `fund_share_bps` (one read per org,
already batched) so each fund's cut of a unit's rate is `fundShares(rate,
group)[i]` and the cuts sum to the rate.

### 3.3 Types and shared modules (4.1)

- `core/shared/billing/split.ts` (§2) with `tests/shared/billing-split.test.ts`.
- `engine.ts`: `chargesDueForPeriod(schedule, links, asOf, opts)` takes
  `opts.units: SplitUnit[]` and `opts.group` and calls `unitAmounts` /
  `ownerShares` / `fundShares`; `splitCents` stays for its other callers.
- `scripts/billing-worker.ts`: reads `dues_rate`, `voting_weight`,
  `schedule_group`, `fund_share_bps` (gated) and passes them; a refused or
  skipped unit is logged per run and, once per schedule per period, tells the
  treasurer (bell + email, fallback admins): "December dues skipped Unit 4B:
  it has no dues rate." (`metadata.split_told` on the schedule).
- `core/shared/funds/assessment.ts`: `planAssessment` on `split.ts`.

### 3.4 The schedules route (closes the QuickBooks create gap)

`core/server/api/org/money/schedules/` (the existing `schedules.get.ts` moves to
`schedules/index.get.ts`, unchanged):

| Route | Body | Does |
|---|---|---|
| `POST /api/org/money/schedules` | `{ orgId, clientKey, group: GroupInput }` | Creates one schedule per fund line of the group (one `createItems`), `created_by` = caller. Replay of `clientKey` (stored as `schedule_group`) returns the first group |
| `POST /api/org/money/schedules/preview` | `{ orgId, group: GroupInput, periods?: 1–3 }` | `planDuesRun` (§4.3): the exact charges of the first period(s), per unit and per fund, totals, skipped and refused units. Writes nothing |
| `PATCH /api/org/money/schedules/[id]` | `{ orgId, status?, title?, end_date?, amount?, fund_share_bps?, wholeGroup?: boolean }` | Pause, Resume, Cancel, rename, end, change an amount (from the next ungenerated period). `wholeGroup` (default **true** when the row has a group) applies status/title/end to every sibling. An amount change on a `unit_rate` group must keep Σ bps = 10000 (send all siblings' shares) |

```ts
interface GroupInput {
  title: string;                                  // "Monthly dues"
  who: { all: true } | { units: string[] } | { member: string };   // a group, or one home's owner
  split_method: SplitMethod; co_owner_split: CoOwnerSplit;
  cadence: "monthly" | "quarterly" | "semiannual" | "annual";
  start_date: string;                             // first due date
  end_date?: string | null; generate_days_ahead?: number;           // default 14
  funds: Array<{ fundId: string | null; amount?: number; bps?: number }>;   // ≥ 1; dollars at the edge
}
```

Guards, in order: `requireMoneyBill` (admin or the Treasurer office, D-22) →
`requireModule(payments)` → `requireNoAccountingLead` (409 `quickbooks_leads`:
**this closes the create gap**) → each fund open and the community's →
`split.ts` refusals as 422 with the unit labels. `frequency` (display) is
written from `cadence`. One batched read (units, links, members, funds,
existing group).

`ChargeForm.vue`'s Recurring switch and `payments/index.vue`'s
Pause/Resume/Cancel call these routes; `useDirectusItems("payment_schedules")`
leaves the app (grep must find none).

**Done when:** dry run shown; the routes and the worker pass their tests with
the gate off and on; **stop for Peter to apply**; after the apply,
`pnpm generate:types` matches, a real HOA Admin session gets 403 on a direct
Directus create of `payment_schedules`, and `POST /schedules` answers 409 while
QuickBooks leads.

---

## 4. The dues wizard (package 4.2)

### 4.1 Where

Money › Payments › Recurring: the tab's primary **Set Up Dues** (empty state
action too; New charge's Recurring switch stays for a one-home schedule and
opens the wizard on step 1 with "One home" chosen). Also `+ New → Dues` and
Spotlight via `useCreateIntent("dues")`. A large `AppBottomSheet` (a centred
dialog at the desk, 40 rem), five steps with a step line ("1 of 5 · Who pays")
and Back / Next; the last step's primary is **Start Dues**. Editing an
existing group opens the same sheet on the step tapped from the group's row.

Phone-first: every step fits 375 px; the per-unit rate grid (step 2,
`unit_rate`) is a grouped list of units with an amount field each, searchable,
not a table (D-31 does not apply; this is not on the 2.8 list).

### 4.2 The steps

1. **Who pays.** Radio rows: "Every home" (count: "40 homes"), "A group of
   homes" (a unit picker sheet with search and select-all; counts),
   "One home" (unit, then shows the owner who will pay). Below: "When a home
   has more than one owner" → "The primary owner pays" (default) / "Split by
   ownership share" (`co_owner_split`).
2. **How much.** Radio rows:
   - "Same for every home" → amount per home per period.
   - "Each home's own amount" (`unit_rate`) → the grid of units with
     `dues_rate` ("Monthly"; prefilled from the unit; empty ones flagged
     "Needs an amount"). Saving writes the rates through `PATCH
     /api/org/money/unit-rates` (§4.4) before Next.
   - "By percentage interest" → the community's total per period; a line
     "Shares from each home's percentage interest (Settings › Units)"; units
     without one listed with a link to fix; Next disabled until none.
3. **Where it goes.** One row per fund line: fund (`FundsFundSelect`, open
   funds only) and its part: dollars for `equal` / `percent_interest`
   ("$320.00" Operating, "$80.00" Reserve savings), percent for `unit_rate`
   ("80%" / "20%"). **Add a Fund**; the remainder shows live ("$400.00 a home,
   all placed" / "$20.00 not placed"); Next needs every dollar or 100% placed.
   One line under it, in plain words: "Owners see one bill a month with a line
   for each fund. Reserve savings money is set aside in that fund."
4. **When.** Cadence (Monthly, Quarterly, Twice a Year, Yearly), first due date
   (`DateInput`), end (Never / On a date), "Post bills <14> days before they are
   due" (`generate_days_ahead`). Late-fee sentence from Phase 1's
   `lateFeeSentence(policy)` with a link to Payment settings.
5. **Check and start.** The preview (§4.3) of the first period: a facts line
   ("40 homes · $16,000.00 a month · Operating $12,800.00 · Reserve savings
   $3,200.00"), then per home: unit, who pays, amount, and the fund lines
   (grouped list on a phone; a table at the desk, sortable, with a CSV
   download). Skipped units with why. **Start Dues** → `POST /schedules`; the
   toast "Dues start Jan 1. Bills post Dec 18."

### 4.3 The plan (pure)

`core/shared/billing/dues-plan.ts` `planDuesRun(group, units, links, funds,
asOf, periods)` → `{ periods: [{ key, due, charges: Array<{ unitId, memberId,
fundId, cents }>, byFund, totalCents }], skipped, refused }`. It calls exactly
what the worker calls (`chargesDueForPeriod` on each sibling with the same
`opts`), so **the preview is the worker's first run** (the plan's done-when).

### 4.4 Unit rates route

`PATCH /api/org/money/unit-rates` `{ orgId, rates: Array<{ unitId, dues_rate:
number | null }> }` (≤ 1000, one `updateItems` batch); `requireMoneyBill` →
module → QuickBooks lock. The unit record (`units/[id]`) shows "Monthly dues
$400.00" as a read-only grouped row with Edit → this route (a one-field sheet).

### 4.5 The Recurring tab after the wizard

Rows are **groups**: title, who ("Every home", "12 homes", a member), the
per-period total per home or "Each home's own amount", the funds as meta
("Operating · Reserve savings"), next due (desk), status dot. The row's ⋯ (and
the record sheet a phone row opens): Edit (the wizard on step 3), Pause,
Resume, End on a Date, Cancel (`useConfirm`: "Cancel Monthly dues? Bills
already posted stay."). No swipe (money).

**Done when (plan):** a community-wide dues group with Operating $320 and
Reserve savings $80 is made in the browser on the test community, and
`pnpm billing:worker --dry-run --org <test>` on the first due period lists the
previewed charges to the cent (a test compares the preview's JSON with the
worker's dry-run JSON).

---

## 5. The collections desk (package 4.3)

### 5.1 What replaces the Overview

The Payments page's tabs become `Collections · Charges · Recurring · Reports`;
**Collections** is first and default, and `PaymentWhoPaid` grows into it
(`app/components/Payment/CollectionsDesk.vue`; `WhoPaid.vue` becomes its phone
list part). The "Income vs expenses" card and Recent activity move to Reports
(§5.6). The desk stat band's four tiles stay above the tabs at the desk.

### 5.2 Data: `GET /api/org/money/desk`

`?orgId=&month=YYYY-MM` (default this month in the community's time zone) →

```ts
{
  month: { key, start, end };
  figures: { billedCents, collectedCents, ratePercent: number | null,       // summariseMoney's, same rows
             outstandingCents, byFund: Array<{ fundId, name, cents }> };
  stages: Array<{ stage: "reminded" | "past_grace" | "sixty"; households: number; cents: number }>;
  households: Array<{
    key: string; memberId: string | null; name: string; unitLabels: string[];
    owedCents: number; oldestDue: string | null; daysLate: number;
    stage: "current" | "reminded" | "past_grace" | "sixty";
    lastReminder: { at: string; how: "auto" | "manual" } | null;           // from charges' metadata.reminders
    onItsWayCents: number;                                                 // pending bank payments (not owed less)
    autopay: boolean; email: boolean;                                      // reachable
    chargeIds: string[];
  }>;
  graceDays: number;
  access: { canRecord: boolean; canRemind: boolean; canStatements: boolean; canBill: boolean };
}
```

Pure `core/shared/money/desk.ts` `collectionsDesk(summaryInput, reminders,
pending, graceDays, today)`, built on `summariseMoney` and `whoPaid` (no second
money maths). Stages (D-24), from the household's **oldest open due charge**,
`d` = days past due:

| Stage | Rule | Word on screen |
|---|---|---|
| `current` | `d = 0` | not listed in a stage |
| `reminded` | `1 ≤ d ≤ grace` | "Reminded" (the worker reminds on day 0 and past grace; a manual one counts) |
| `past_grace` | `grace < d < 60` | "Past grace" (late fees apply) |
| `sixty` | `d ≥ 60` | "60+ days" |

A household whose only open charges have a bank payment on its way is
`current` with "On its way". One batched read: the summary's specs + the
charges' `metadata` + pending transactions + `hoa_members.email` + autopay
methods. Access: `requireReceivablesReadFrom` (admin, seats, billing manager).

### 5.3 The screen

Phone (lead, plan-ux-rollout 2.9 "Money"):

```
Payments                                   [ ⋯ ]
31 of 40 households paid · $3,465.00 outstanding
Billed $16,000 · Collected $12,535 · 78%           ← AppFactsLine, each figure opens its rows
─ Late ─────────────────────────────────────────
Reminded 4 · Past grace 3 · 60+ days 2              ← AppTabLine (plain counts), default = the
                                                      longest-late stage that has anyone
● Jane Smith · Unit 4B            $812.00          ← grouped rows: name, units, amount,
  64 days late · reminded Dec 3                      status dot, one meta line
● …
[ Select ]
```

A row opens the household sheet (today's W10.1 sheet, extended): open charges
as grouped rows (each opens the charge record), "Last reminded Dec 3 (by
email)", "Autopay on" when it is, and three verbs: **Record Payment**
(`ReceivablesRecordPaymentSheet` on that household), **Send Reminder Now**
(§5.4), **Statement** (a sheet: period, Email Statement / Download). Select (or
long press) → `AppSelectionBar` with **Remind**, **Send Statements** and ⋯
(Download Statements at the desk only).

Desk (1280): stat band above the tabs; Collections = the facts line, the stage
tab line plus "Current", and an `AppDataTable`: checkbox, Household, Units,
Owed, Oldest due, Days late, Stage (dot), Last reminder, Autopay; sortable;
row ⋯ = the three verbs; header bulk bar = Remind Selected, Send Statements,
Download Statements (one combined PDF). Keys from W5.5 (`j/k/x/Enter`).

### 5.4 Send Reminder Now (D-25)

`POST /api/org/money/reminders` `{ orgId, memberIds: string[] (≤ 500), note?:
string (≤ 500) }`. Who: admin, `money:enter`, billing manager. Module, then
QuickBooks lock (reminders name amounts the books hold). Per member: their open
charges (not on its way), the worker's reminder template (same wording, branding
and `essential` class as the automatic past-due reminder), the amount owed and
the Pay button; one email per household per day (a second the same day is
skipped and counted: "2 already reminded today"). Stamps
`metadata.reminders += { at, how: "manual", by }` on each charge in one batched
update. Answer `{ sent, skipped: { today, noEmail, nothingOwed } }`.
`PaymentRemindSheet` calls it instead of the composer; its confirm stays
("Remind 3 households?") and now shows what each owes (the server's numbers).

### 5.5 Statements in bulk (D-26)

`POST /api/org/money/statements/send` `{ orgId, memberIds (≤ 500), from, to }`
→ one email per household with its period statement as a server-made PDF
attachment, and `GET /api/org/money/statements/batch.pdf?orgId=&from=&to=&memberIds=`
(desk; one PDF, a page group per household). Both through Phase 2's
`renderMoneyPdf` (`core/server/utils/money-pdf.ts`, 2.4) with a new
`buildPeriodStatementDoc` in `core/shared/reporting/statement-pdf.ts` fed by
`buildStatement` (the same lines as My account, waivers and pending
included). Over 50 households the send is queued through the email send queue
(docs/spec-email-send-queue.md) and the sheet says "Sending 120 statements.
You'll get an email when they've gone."

### 5.6 Leftovers this package closes

- "Income vs expenses" moves to Reports and reads **this fiscal year** from
  `payment_allocations` (`summariseMoney` over the fiscal year: a
  `yearBounds(fiscalStartMonth, today)` beside `monthBounds`), with a year
  picker; the all-time `amount_paid` sum goes.
- The Charges tab's Paid/Outstanding bars read the summary's figures for the
  month, not Σ `amount_paid`.
- Payment settings gain "Returned payment fee" (a dollar field, empty = off)
  in its existing card (no new card: `settings-boxes` stays 4).

**Done when (plan):** the desk's billed, collected, rate and outstanding equal
books rule 13 (§11) and the summary route on the test community; a bulk send of
three statements arrives in the test inbox with the right PDFs.

---

## 6. Charges: bulk, fines, credits and refunds (package 4.4)

### 6.1 Bulk charge

The New charge sheet gains "Who" at the top: **One Household** (today) /
**Several Homes** (unit picker: all, or chosen) — the rest of the form is the
same (type, title, amount per home, due date, fund, description), with
"When a home has more than one owner" (`co_owner_split`).

`POST /api/org/money/charges/bulk` `{ orgId, runKey (uuid, made when the sheet
opens), units: "all" | string[], charge: { request_type, title, amount,
due_date, fund, description }, co_owner_split, preview?: boolean }`. `preview`
answers the drafts (`unitAmounts("equal")` + `ownerShares`), the total and the
skipped units; the write makes the same drafts with `source: "bulk"`,
`source_id: runKey`, `dedupe_key: bulk:<runKey>:<unit>:<member>` (a replay is a
no-op), in `createItems` batches, then Phase 2's `chargePostedNotices`. Who:
`requireMoneyBill` (D-22). The sheet's last step shows "40 charges · $4,000.00
· Operating" and **Post 40 Charges** (`useConfirm` names the count and total).
Late fees are never bulk-made (the worker makes them).

### 6.2 A fine from a violation (D-27)

On a violation request's record (`manage/inquiries/[id]`, `admin/requests/[id]`)
the ⋯ gains **Add a Fine** for whoever may bill (admin, Treasurer office; a
manager needs the `violations` area **and** the `billing` grant). A medium
sheet: amount, title (prefilled "Fine: <request title>"), due date (default
30 days), fund (Operating, changeable), a required tick "The owner was given
the notice and the chance to be heard that our rules require", **Add Fine**.

`POST /api/org/money/fines` `{ orgId, requestId, clientKey, amount, title,
due_date, fund?, noticeGiven: true }` → one charge `request_type: "fine"`,
`source: "violation"`, `source_id: requestId`, the request's `unit`, billed to
the request's `member` if they are a current owner of that unit, else the unit's
responsible owner; `dedupe_key: fine:<clientKey>`; `metadata.notice_given_at`.
A request activity line "Fine of $100.00 added by Pat Lee" and Phase 2's
charge-posted notice. The request shows its fines (amount, status) as grouped
rows. A fine is waived, moved or withdrawn like any charge. `fine` charges:
`dues`-scope autopay never pays them; late fees apply as to `other`; owner
label "Fine" (bills.ts `billTitle`/line label: the charge's title).

### 6.3 Issue a Credit (D-28)

For goodwill, a correction or an overpayment found later. From the household
sheet (§5.3) and a member's money tab: **Issue a Credit** (`money:enter`: admin,
board seats; not a billing manager). Sheet: amount, reason (required), "Apply it
to what they owe now" (on, default) → **Ask the Board**.

- `POST /api/org/money/credits` `{ orgId, memberId, amount, reason, clientKey }`
  opens a `money_approvals` row `kind: "credit"`, `member`, `amount`, `reason`,
  `requested_by`; approvers told (`notifyApprovers`). Nothing is booked yet.
- On approval (the decide route and the settle cron share `executeApproval`):
  one `payment_transactions` row `method: "credit_memo"`, `status:
  "succeeded"`, `amount`, `stripe_payment_intent_id: credit_<approvalId>`
  (unique: a second execution books nothing), `member`, `recorded_by` =
  requester; one `credit` allocation (Operating, as `allocate.ts` holds credit);
  if "apply now", `planCreditApplications` for that member at once
  (`credit_applied` rows in apply order), else the worker applies it next run.
  `executed_at` stamped; the owner gets a `credit_issued` notice ("A $50.00
  credit was added to your account") — optional, owner can turn it off.
- **A credit memo is not money in** (D-28): `summariseMoney`'s collected,
  `fundBalances`/ledger income and the Reports income leave out allocations
  under a `credit_memo` transaction (pure predicate `isCreditMemo(tx)` in
  `core/shared/funds/balances.ts`, used by all three). This also corrects
  QuickBooks-mirrored credit memos, which are counted as income today.
  Statements show "Credit · <reason>" (kind `credit`), then "Credit applied".

### 6.4 Refund an online payment, by line (D-29, D-30)

Q8: admin only, through money approvals, full or by line.

**Ask.** On a payment (Receivables › Payments row, the activity row, the
transaction's receipt view), ⋯ **Refund…** for admins on succeeded online
payments (`stripe_payment_intent_id` starting `pi_`), not disputed, within
Stripe's window (card: 180 days; bank: 180 days, else "Refund it by cheque").
The sheet lists the payment's lines (its allocations: "December dues ·
Operating $320.00") each with a tick and an amount (≤ what the line still
holds), plus the fee line ("Card fee $19.50"), a reason, and the total.
Ticking lines adds the fee's share **pro rata** (`round(fee × lines ÷
subtotal)`, the last refund takes the remainder; a full refund returns the
whole fee: card rules, plan §12 R1); the fee line alone can be ticked (the
D-16 case: "Refund the card fee charged on a debit card"). **Ask the Board**.

- `POST /api/org/money/refunds` `{ orgId, transactionId, lines: Array<{
  chargeId, cents }>, feeCents, reason, clientKey }`. Checks: admin; module;
  QuickBooks lock; the transaction is this community's, succeeded, not a
  credit memo or offline; each line ≤ what the allocation still holds after
  earlier refunds; `feeCents` ≤ fee − `fee_refunded`; no open refund approval
  on the transaction (409). Opens `kind: "refund"`, `transaction`, `lines`,
  `amount` (Σ lines + fee), `reason`. Pure checks in
  `core/shared/billing/refund-lines.ts` (`planLineRefund`).
- **On approval** `executeApproval` refunds on the account that took the
  charge, with the test or live key of the community (`getStripeFor`):
  - **direct charge (D-1, every owner payment from 2.2a on):**
    `stripe.refunds.create({ payment_intent, amount, refund_application_fee:
    true, metadata: { approval_id, lines, fee_cents, organization_id } },
    { stripeAccount, idempotencyKey: "refund:<approvalId>" })`. The refund
    comes out of the community's Stripe balance; the platform's application
    fee is returned in proportion, so the platform never keeps a fee on money
    given back. Stripe's own processing fee is not returned (Stripe's rule);
    the community bears it, shown in the sheet: "Stripe keeps its $0.80 fee."
  - **destination charge (test payments made before 2.2a):** the same on the
    platform with `reverse_transfer: true` as well.
  - success → `execution.stripeRefundId`, `executed_at`; failure (insufficient
    balance, too old) → `execution.error`, the approval stays approved, the
    requester and treasurer are told, and the approval shows **Retry Refund**
    (admin; same idempotency key).
- **Booking stays in the webhook** (one path for in-app and dashboard
  refunds): `charge.refunded` on the Connect endpoint (`event.account`) or the
  platform. When the refund's `metadata.lines` is present, `planLineRefund`
  reverses **those** charges' allocations by those amounts and adds
  `fee_cents` to `fee_refunded`; without metadata (a dashboard refund),
  today's fee-last split. Refund rows `refund_ref: refund:<re_id>`. A bank
  refund that later fails (`refund.failed` / `charge.refund.updated` with
  `failed`) re-books the reversed rows and tells the treasurer.
- The owner gets `payment_refunded` ("We refunded $339.50 to Visa ••4242") —
  optional.

### 6.5 Tests (4.4)

See §14.

**Done when (plan):** a bulk charge to 5 test homes, a fine on a test
violation, an approved credit applied to dues, and an approved refund of one
line of a card payment (direct charge, test mode) each leave `check:books`
green, rules 11 and 12 included.

---

## 7. Bank row to payment; payouts (package 4.5)

### 7.1 Record as Payment (D-31)

A bank row that is an inflow, posted, unmatched, with a **confirmed unit**
(`unit` set by a person) gets **Record as Payment** (row ⋯ at the desk; the
phone list in §9). It opens `ReceivablesRecordPaymentSheet` filled: household
= the unit's billing owner (the responsible owner, or the household that owes
on that unit), amount = the row's, received on = the row's date, method
"Cheque" when the bank's wording says so (`CHECK`, `CHK`, `DEPOSIT ITEM`), else
"Bank transfer", reference = the cheque number parsed from the name if any,
and the split proposed (`allocatePayment` preview in apply order; editable as
today). **Record Payment** = the second tap.

`POST /api/org/bank/transactions/[id]/record-payment` `{ orgId, clientKey,
memberId, method, reference?, lines? }`: `canMatchDeposits` (admin, seats with
`money:enter`, billing manager) → Track module → payments module → QuickBooks
lock. In one route: the offline payment (the booking extracted from
`record.post.ts` into `core/server/utils/record-offline.ts`, so both routes
book the same way), a **closed one-payment deposit** (`source: "bank"`,
`bank_account` = the row's account), and the row's match (`match_kind:
"deposit"`). Replay on `clientKey` answers as the first. The row then shows
"Recorded · Jane Smith · Unit 4B" with Undo Match (unmatch only) and the
payment's own Reverse (admin) as today.

### 7.2 Payouts stored (D-32)

New collection `stripe_payouts`:

| Field | Type | Meaning |
|---|---|---|
| `id` | uuid | |
| `organization` | M2O `hoa_organizations`, required | |
| `stripe_payout_id` | string, unique | `po_…` |
| `stripe_account` | string | `acct_…` |
| `amount` | decimal(10,2) | what reaches the bank |
| `status` | `pending/in_transit/paid/failed/canceled` | |
| `arrival_date` | date | |
| `automatic` | boolean | Phase 6 makes manual ones |
| `destination_last4` | string | |
| `bank_account` | M2O `bank_accounts`, null | the community's account it went to (matched by last4 among `receives_payments` accounts) |
| `gross` / `fees` / `refunds` / `other` | decimal(10,2) | the payout's makeup |
| `items` | JSON | non-payment items: `[{ type, amount, ref }]` (refunds, disputes, adjustments, application-fee refunds) |
| `items_read_at` | timestamp, null | |
| `failure_message` | string, null | |
| `livemode` | boolean | |
| `bank_transaction` | M2O `bank_transactions`, null | the matched row |

Webhook (Connect endpoint): `payout.created`, `payout.updated`, `payout.paid`,
`payout.failed`, `payout.canceled` upsert by `stripe_payout_id`. On `paid` (and
on demand) for an **automatic** payout, `readPayoutItems` lists
`balance_transactions?payout=po_…` on the connected account (paged, R2: allowed
for automatic payouts): `charge` / `payment` sources resolve to our
transactions by `payment_intent` (direct charges: `ch_` → PI; legacy
destination: `py_` → transfer → platform charge → PI, R2 item 3) and get
`payout` set (one batched update); everything else goes to `items`. Manual
payouts (Phase 6) are refused that filter by Stripe; their contents will come
from our ledger (spec-fund-routing). A failed payout tells the treasurer.
`scripts/sync-stripe-payouts.ts --org <id>` (dry run default, **test key
only**) backfills the test account's recent payouts.

### 7.3 Payouts matched to bank rows

Pure `core/shared/bank/payout-match.ts` `payoutCandidates(payout, rows)`: an
unmatched inflow on the payout's `bank_account` (or any `receives_payments`
account when unknown), amount equal to the cent, date from `arrival_date − 1`
to `+ 4` business days. Exactly one candidate → suggested with **Confirm
Match** (one tap, a person confirms, as deposits are); several → a pick list;
none → "Not in the bank yet". `POST /api/org/bank/matches/payout` `{ orgId,
transactionId, payoutId }` (`canMatchDeposits`) sets `match_kind: "payout"`,
both links, a `payout_matched` ledger entry (board); `DELETE` undoes.

**The payout record** (desk: a slide-over from the bank row or Receivables ›
Payouts; phone: a page `/admin/payouts/[id]`): "$1,284.50 to Chase ••6789 ·
Arrived Dec 15", status dot, the payments inside as grouped rows (household,
what, fund, gross, fee), the other items, and a by-fund line ("Operating
$1,027.60 · Reserve savings $256.90"), so "each showing the payments and funds
inside it" holds. Receivables gains a **Payouts** tab (list: arrival, amount,
account, status, matched dot).

**Done when (plan):** on the test community, a sample-bank cheque row with a
confirmed unit becomes a payment in two taps (Record as Payment, Record
Payment), and a test payout (from test card payments, `pm_card_bypassPending`
so funds are available) is stored, lists its payments, and matches a seeded
sample-bank row; `check:books` green, rule 14 included.

---

## 8. Roles

`money:bill` is new (D-22): admin and the **Treasurer** office
(`board_treasurer`); a code change in `core/shared/permissions.ts`
(`CAPABILITIES["money:bill"] = ["board_treasurer"]`) and `requireMoneyBill` in
`money-access.ts`. No Directus permission carries it: every write is a route.

| What | Admin | Treasurer seat | Other board seat | Manager + `billing` | Manager, no `billing` |
|---|---|---|---|---|---|
| Collections desk (read, figures, stages) | ✓ | ✓ | ✓ | ✓ (on `manage/receivables`, §9) | — |
| Record Payment, Send Reminder Now, Statements (send, download) | ✓ | ✓ | ✓ | ✓ | — |
| Dues wizard, unit rates, schedule edits | ✓ | ✓ | read | — | — |
| One charge, bulk charge, fine | ✓ | ✓ | — | fine only with the `violations` area too | — |
| Ask to Waive, Move, Issue a Credit (asks) | ✓ | ✓ | ✓ | — | — |
| Refund an online payment (asks) | ✓ | — (Q8) | — | — | — |
| Decide credits and refunds | by the approval rule (board seats only; the requester never) | | | — | — |
| Bank row → payment, payout match | ✓ | ✓ | ✓ (`money:enter`) | ✓ (`canMatchDeposits`) | — |
| Payout records | ✓ | ✓ | ✓ | ✓ | — |
| Returned-payment fee setting | ✓ | — | — | — | — |

A manager without `billing` sees no money screen: nav hidden by the registry,
routes 403 ("Board, admin or billing access required").

---

## 9. Phone and desk, per screen (consistent with plan-ux-rollout §2.8)

None of Phase 4's screens is added to the 2.8 exception list except where
named; the bank feed stays on it with one new away-from-desk verb (D-31).

| Screen | Phone-first (375) | Desk keeps | `AppDeskOnly`? |
|---|---|---|---|
| Collections desk (`admin/payments`, Collections) | Facts sentence, stage tab line, late households, household sheet (Record, Remind, Statement), Select → Remind / Send Statements | Stat band, table with every column and sort, checkbox bulk, Download Statements, keys | No |
| `manage/receivables` (billing manager) | A **Who Owes** tab first: the same `CollectionsDesk` component in read + record + remind mode | Same as admin | No |
| Dues wizard | All five steps; the rate grid as a searchable grouped list | Same sheet as a dialog; the preview as a table with CSV | No |
| Recurring tab | Group rows, record sheet with Edit/Pause/End/Cancel | Table | No |
| Bulk charge, fine, credit, refund sheets | Whole flow (sheets, medium or large) | Same, as dialogs | No |
| Approvals (credit, refund) | Review one by one, as other approvals (`AppReviewMode`) | List | No |
| Bank feed (`admin/bank`) | `AppDeskOnly` as today, its slot gaining **Ready to Record**: inflows with a confirmed unit, unmatched, as grouped rows with Record as Payment (sheet), and **Payouts to Confirm** with Confirm Match. The two-sided matching table stays desk-only | Full matching | **Yes** (existing; slot extended) |
| Payout record | A page (records are pages on phones) | Slide-over | No |
| Payouts tab (Receivables) | Grouped rows: arrival, amount, matched dot | Table | No |
| Unit rate on the unit record | Grouped row, Edit sheet | Same | No |
| Statements batch PDF download | ⋯ "Download on a computer" (a 40-page PDF on a phone helps no one) | Download | Line only, via `AppDeskOnly` without a slot |

---

## 10. States and copy

| Screen | Loading | Empty | Error |
|---|---|---|---|
| Collections | facts line skeleton, six skeleton rows (figures never show $0.00 before they load) | No one late: `AppEmptyState` "Everyone is paid up", "Households that owe will show here, longest late first." Nothing billed: "No bills this month", "Set up dues to bill every home each month." + **Set Up Dues** (`money:bill`) | "The desk could not be loaded." + Try Again |
| A stage tab with no one | — | "No one is <past grace>." (not an empty state: a one-line note) | — |
| Dues wizard preview | "Working out every home's bill…" skeleton table | No homes with an owner: "No homes have an owner to bill yet." + link to Units | 422 refusal: the units, each a link ("Unit 4B has no percentage interest") |
| Recurring | rows skeleton | "No recurring charges", "Set up dues once and every home is billed on time." + **Set Up Dues** | Try Again |
| Bulk charge | — | No homes picked: Post is disabled with "Pick at least one home." | 409 QuickBooks: "QuickBooks makes this community's charges. Add it there." |
| Fine | — | Request has no unit: "Link this request to a home first." | — |
| Credit / refund asks | — | Nothing refundable left: "This payment has been refunded in full." | 409 open approval: "A refund of this payment is waiting on the board." |
| Refund executed with an error | — | — | On the approval: "The refund did not go through: Stripe says the community's balance is too low. Try again after the next payments arrive." + **Retry Refund** |
| Ready to Record (phone) | rows skeleton | "Nothing to record. Bank rows with a confirmed home show here." | — |
| Payouts | rows skeleton | "No payouts yet. Online payments reach your bank in a payout every few days." | — |
| Payout record, items not read | — | "Reading this payout from Stripe…" then the list | "Stripe could not list this payout's payments." + Try Again |

Words: "Collections", "Billed", "Collected", "Collection rate", "Reminded",
"Past grace", "60+ days", "On its way", "Send Reminder Now", "Record
Payment", "Set Up Dues", "Start Dues", "Each home's own amount", "By
percentage interest", "Where it goes", "Add a Fine", "Issue a Credit", "Ask
the Board", "Refund…", "Retry Refund", "Record as Payment", "Confirm Match",
"Payout". Never "AR", "allocation" or "ledger entry" on a screen a manager
reads aloud to an owner (the household sheet, statements, notices).

---

## 11. Books check: rules 11–14

Added to `RULES` and `checkBooks` with a seeded-bad-row test each
(`tests/shared/books-check.test.ts`); `booksReadSpecs` reads the new fields.

| # | Rule | Package |
|---|---|---|
| 11 | Every `credit_memo` transaction made in the app (`credit_<id>`) has an **approved** `credit` approval of the same amount and member; its allocations are counted neither as collected nor as fund income | 4.4 |
| 12 | Every in-app refund (`refund_ref` from a refund whose metadata has `approval_id`) matches an approved, executed `refund` approval: per charge, reversed ≤ approved line; `fee_refunded` ≤ `convenience_fee`; rule 1 reads `fee_refunded` when set instead of fee-last | 4.4 |
| 13 | The desk agrees: Σ stage `cents` + current owed = outstanding = rule 3's aging total; collected and billed recomputed from the rows equal `summariseMoney`'s | 4.3 |
| 14 | Every stored **automatic** payout with `items_read_at`: Σ its transactions' net (gross − fee − refunds since) + Σ `items` = `amount`; no transaction in two payouts | 4.5 |

---

## 12. Decisions (adopted on these recommendations unless Peter objects)

Numbered on from spec-payments-owner's D-17. **Schema** = needs the 4.1 apply;
**Money path** = changes how an amount is computed, booked or moved.

| Id | Question | Recommendation | Flag |
|---|---|---|---|
| D-18 | Rename in place or new fields for the split? | New fields `split_method` + `co_owner_split`; `amount_source` read only as a fallback until the apply, dropped in Phase 8 | **Schema** |
| D-19 | What `dues_rate` means | A **monthly** amount on the unit; a quarterly schedule bills 3×, semiannual 6×, annual 12×. One field serves every cadence | **Schema** |
| D-20 | A unit missing its rate or its percentage interest | `unit_rate`: skip that unit, name it, tell the treasurer. `percent_interest`: refuse the whole run (every share would be wrong). Assessments lose today's silent "equal for all" fallback | **Money path** (assessments) |
| D-21 | How the fund split is stored | One schedule per fund in a `schedule_group`; dollars per fund for `equal` and `percent_interest`, basis points (`fund_share_bps`, Σ 10000) for `unit_rate` | **Schema** |
| D-22 | Who sets up dues and makes charges | Admin and the **Treasurer office** (`money:bill`, new capability). Other seats read, record and ask. Today only admins make charges | Changes who may bill (no schema) |
| D-23 | Schedule writes | Only through `/api/org/money/schedules`; the 4.1 apply removes HOA Admin's create/update/delete on `payment_schedules` and update on `hoa_units.dues_rate` | **Permission apply** |
| D-24 | The three late stages | From the oldest open due charge: Reminded = 1…grace days, Past grace = grace+1…59, 60+ days. A bank payment on its way keeps a household current | — |
| D-25 | Send Reminder Now | A dedicated route with the worker's reminder template, once per household per day; admin, `money:enter`, billing manager (W10.1 had admin only). Replaces the composer path | — |
| D-26 | Bulk statements | Server-made period statements on Phase 2's renderer, emailed one per household (queued over 50); the desk can download one combined PDF. Needs 2.4 first | — |
| D-27 | Fines | `request_type: fine` + `source: violation`; Operating by default; late fees apply as to `other`; dues-only autopay never pays one; the sheet requires a notice-and-hearing tick, stored on the charge | **Schema** (choices) |
| D-28 | Issue a Credit | A `credit_memo` transaction through a `credit` approval (`money:enter` asks, the board decides), applied at once in apply order by default. Credit memos are never collected money or fund income, which also corrects QuickBooks-mirrored credit memos | **Schema**, **money path** (summary, fund balances, Reports income) |
| D-29 | Refunds under D-1 | Admin asks, the board decides (Q8). On approval the server refunds on the connected account (`stripeAccount`, `refund_application_fee: true`), legacy destination charges also with `reverse_transfer`. The fee is refunded pro rata by line, in full on a full refund (R1), and recorded in `fee_refunded`; the webhook books by the refund's metadata lines. Stripe's own fee stays with the community | **Schema**, **money path** (Stripe refunds, webhook booking, books rule 1) |
| D-30 | When an approved refund fails at Stripe | Approval stays approved with `execution.error`; Retry Refund (same idempotency key); requester and treasurer told | **Schema** |
| D-31 | Bank feed on a phone | Stays on the 2.8 list; `AppDeskOnly`'s slot gains Ready to Record and Payouts to Confirm (one-row verbs that make sense away from a desk). Amends 2.8's bank row | UX rule change |
| D-32 | Payouts | `stripe_payouts` (no policy, exported), `payment_transactions.payout`, `bank_transactions.payout` + `match_kind: payout`. Contents from Stripe for automatic payouts; Phase 6's manual ones from the ledger. A person confirms each match | **Schema** |
| D-33 | The Overview's charts | Collections replaces Overview; Income vs expenses moves to Reports and reads this fiscal year from allocations; the Paid bar reads the month's summary | — |
| D-34 | Returned-payment fee setting | A field in Payment settings' existing card; HOA Admin may write it (joins 4.1's apply) | **Permission apply** |
| D-35 | Split 4.4 and 4.5 by model | 4.4a (Opus: credits, refunds, approvals execution, webhook refund booking) and 4.4b (Sonnet: bulk, fines, sheets); 4.5a (Opus: payout webhook, itemising, rule 14) and 4.5b (Sonnet: bank row to payment, payout screens). Plan §7 puts webhook and money-path logic on Opus | — |

**Stops for Peter:** one — the 4.1 apply (`scripts/add-desk-fields.ts`: fields,
choices, the new collection, the data rewrite and the permission changes of
D-23 and D-34). No live-mode Stripe call anywhere in the phase;
`sync-stripe-payouts.ts` refuses a live key.

---

## 13. Data and API summary

| Route | Package | Change |
|---|---|---|
| `GET /api/org/money/schedules` | 4.1 | moves to `schedules/index.get.ts`; answers groups and the new fields |
| `POST /api/org/money/schedules`, `POST …/schedules/preview`, `PATCH …/schedules/[id]` | 4.1 | new |
| `PATCH /api/org/money/unit-rates` | 4.2 | new |
| `GET /api/org/money/desk` | 4.3 | new |
| `POST /api/org/money/reminders` | 4.3 | new |
| `POST /api/org/money/statements/send`, `GET …/statements/batch.pdf` | 4.3 | new (on 2.4's renderer) |
| `GET /api/org/money/summary` | 4.3 | + `year` mode for Reports' income vs expenses; credit memos excluded |
| `POST /api/org/money/charges/bulk` | 4.4 | new |
| `POST /api/org/money/fines` | 4.4 | new |
| `POST /api/org/money/credits`, `POST /api/org/money/refunds` | 4.4 | new (open approvals) |
| `POST /api/org/money/approvals/[id]/decide` | 4.4 | executes `credit` and `refund` on approval (`executeApproval`); `POST …/[id]/retry` new |
| `webhook.post.ts` | 4.4, 4.5 | `charge.refunded` by metadata lines on either endpoint, `refund.failed`; `payout.*` stored and itemised |
| `POST /api/org/bank/transactions/[id]/record-payment` | 4.5 | new |
| `POST/DELETE /api/org/bank/matches/payout` | 4.5 | new |
| `GET /api/org/money/payouts`, `GET …/payouts/[id]` | 4.5 | new |

New pure modules: `core/shared/billing/split.ts` (4.1),
`core/shared/billing/dues-plan.ts` (4.2), `core/shared/money/desk.ts` (4.3),
`core/shared/billing/refund-lines.ts` (4.4), `core/shared/bank/payout-match.ts`,
`core/shared/billing/payout-items.ts` (4.5); additions to `engine.ts`,
`funds/assessment.ts`, `funds/balances.ts` (`isCreditMemo`), `money/summary.ts`,
`money/books-check.ts` (rules 11–14), `reporting/statement-pdf.ts`
(`buildPeriodStatementDoc`), `permissions.ts` (`money:bill`).

New server utils: `record-offline.ts` (4.5, extracted), `approval-execute.ts`
(4.4), `payouts.ts` (4.5). Schema: **one script**, `scripts/add-desk-fields.ts`.

---

## 14. Tests each package needs

| Package | Tests |
|---|---|
| 4.1 | `tests/shared/billing-split.test.ts` (new): each method; rounding sums to the cent at unit, owner and fund level; `unit_rate` skip; `percent_interest` refuse; co-owner `primary` vs `ownership`; months per cadence; `LEGACY` map. `tests/shared/billing-engine.test.ts`: a two-fund group yields one charge per fund per unit with the same due day; `unit_rate` bps split. `tests/shared/funds-assessment.test.ts`: the new methods, the lost fallback. `tests/server/money-schedules-route.test.ts` (new): admin and Treasurer 200; other seat, billing manager 403; QuickBooks leads 409; closed fund 400; refusal 422 with labels; replay of `clientKey`; `wholeGroup`; read count one batch. `tests/scripts/add-desk-fields.test.ts`: dry run lists every change, second run skips all. A grep test: no `useDirectusItems("payment_schedules")` under `app/` |
| 4.2 | `tests/shared/dues-plan.test.ts` (new): preview = `chargesDueForPeriod` output for the same inputs; the worker dry-run JSON equals the preview (fixture). `tests/server/unit-rates-route.test.ts`. `tests/components/dues-wizard.test.ts` (new): steps gate Next; placed/unplaced remainder; percent step blocks on missing weights; Start Dues posts one group; edit opens on step 3 |
| 4.3 | `tests/shared/money-desk.test.ts` (new): stages at grace boundaries and 60; on-its-way current; Σ stages = outstanding. `tests/server/money-desk-route.test.ts`: access per role; one batch. `tests/server/money-reminders-route.test.ts`: once per day; no email counted; stamps `metadata.reminders`; QuickBooks 409. `tests/server/statements-send.test.ts`: one email per household with a PDF; >50 queued. `tests/components/collections-desk.test.ts`: phone lead, stage tabs, household sheet verbs by role, bulk bar ≤ 3 verbs, no money on a swipe. `tests/shared/books-check.test.ts`: rule 13. Update `admin-payments-phone` and `who-paid` suites |
| 4.4a | `tests/shared/refund-lines.test.ts` (new): pro-rata fee, remainder on last, full refund returns the whole fee, fee-only refund, over-refund refused. `tests/server/money-credits-route.test.ts`, `tests/server/money-refunds-route.test.ts` (new): who may ask; open approval 409; execution on approve books once (replayed decide, settle cron); Stripe called with `stripeAccount`, `refund_application_fee`, idempotency key; destination legacy adds `reverse_transfer`; failure leaves `execution.error`, retry works. `tests/server/stripe-webhook-replay.test.ts`: `charge.refunded` with metadata lines (direct, `account` set) reverses those charges only; replay books nothing; dashboard refund still fee-last; `refund.failed` re-books. `tests/shared/money-summary.test.ts` and `funds-balances.test.ts`: credit memos excluded. Books rules 11, 12 |
| 4.4b | `tests/server/money-charges-bulk.test.ts` (new): preview = write; replay of `runKey`; co-owner split; 1000 cap; posted notices once per bill. `tests/server/money-fines.test.ts` (new): billed member rule; notice tick required; manager needs both grants; request activity line. `tests/components/charge-form.test.ts`: Several Homes; `fine-sheet`, `credit-sheet`, `refund-sheet` component tests (lines, fee share shown, totals) |
| 4.5a | `tests/server/stripe-webhook-replay.test.ts`: each `payout.*` upserts once; `paid` itemises (direct `ch_` and legacy `py_` chains) with a stubbed balance-transaction list; manual payout skips itemising. `tests/shared/payout-items.test.ts`. Books rule 14. `tests/scripts/sync-stripe-payouts.test.ts`: refuses a live key |
| 4.5b | `tests/shared/payout-match.test.ts` (new): one, several, none; business-day window; account preference. `tests/server/bank-record-payment.test.ts` (new): books like `record.post.ts` (same allocations), closed one-payment deposit, row matched, replay, unit not confirmed 409, billing manager 200, no-billing manager 403. `tests/server/bank-payout-match.test.ts`. `tests/components/bank-desk-only.test.ts`: Ready to Record and Payouts to Confirm in the phone slot |
| 4.6 | `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm audit:all`, `check:books` on demo, demo-classic, payments-test; `check:phone --role admin,manager,board` at 375/768/1024/1440, light and dark; the security review skill over 4.4a's and 4.5a's routes |

---

## 15. Build order

One writer at a time. Each package: its own tests, lint on touched files,
`pnpm audit:all` (pre-commit); full suite and typecheck in 4.6. Before each:
merge `main`, re-read the files in scope, and stop if Phase 2 rewrote one
differently from what this spec assumes. Browser walks as the seeded test
users on the test community (plan §7 rule 10); 1.11's seed gains a manager
**without** `billing` and a Treasurer seat if missing.

| # | Id | Model | Spec | Files in scope | Done when |
|---|---|---|---|---|---|
| 1 | 4.1 | Sonnet | §2, §3 | `scripts/add-desk-fields.ts` (new, **dry run only**), `core/types/directus.ts`, `core/shared/export/collections.ts`, `core/shared/billing/split.ts` (new), `engine.ts`, `funds/assessment.ts`, `fund-assessments.ts`, assessment routes and `Funds/AssessmentWizard.vue` (method names only), `scripts/billing-worker.ts`, `core/server/api/org/money/schedules/*` (new + moved GET), `permissions.ts` + `money-access.ts` (`money:bill`), `Payment/ChargeForm.vue`, `payments/index.vue` (schedule writes only) | §3.4's done-when; **stop for Peter to apply** |
| 2 | 4.3 | Sonnet | §5 | `core/shared/money/desk.ts` (new), `summary.ts` (not the credit-memo exclusion, which is 4.4a's), desk, reminders, statements routes (new), `statement-pdf.ts`, `Payment/CollectionsDesk.vue` (new), `WhoPaid.vue`, `RemindSheet.vue`, `payments/index.vue`, `ReceivablesPage.vue` (Who Owes tab), `PaymentSettingsForm.vue` (returned-payment fee), `books-check.ts` (rule 13) | Needs no new field, so it may run while Peter applies 4.1 (it must not touch 4.1's files). §5.6's done-when; walked at 375 and 1280 as admin and billing manager |
| 3 | 4.2 | Sonnet | §4 | `core/shared/billing/dues-plan.ts` (new), unit-rates route (new), `Payment/DuesWizard.vue` (new), Recurring tab in `payments/index.vue`, the unit record's dues row | After the apply. §4.5's done-when |
| 4 | 4.4a | **Opus** | §6.3, §6.4 | `money_approvals` utils, `approval-execute.ts` (new), decide route + retry, settle cron, credits and refunds routes (new), `refund-lines.ts` (new), `webhook.post.ts` (refund booking, `refund.failed`), `allocations.ts`, `fee-booking.ts`, `summary.ts`, `funds/balances.ts`, ledger income, `books-check.ts` (rules 1, 11, 12), notices `credit_issued`, `payment_refunded` | After the apply and after 2.2a (direct charges). Credit applied and line refund (direct, test mode) leave `check:books` green |
| 5 | 4.4b | Sonnet | §6.1, §6.2 | bulk and fines routes (new), `ChargeForm.vue` (Several Homes), `Payment/FineSheet.vue`, `CreditSheet.vue`, `RefundSheet.vue` (new; call 4.4a's routes), request record ⋯ (`Requests`/`Inquiries` record), `bills.ts` label for `fine` if 2.1 has landed | §6.5's done-when |
| 6 | 4.5a | **Opus** | §7.2 | `webhook.post.ts` (payouts), `core/server/utils/payouts.ts` (new), `payout-items.ts` (new), `scripts/sync-stripe-payouts.ts` (new, test key only), `books-check.ts` (rule 14) | A test payout stored and itemised; rule 14 green |
| 7 | 4.5b | Sonnet | §7.1, §7.3 | `record-offline.ts` (extracted from `record.post.ts`), record-payment and payout-match routes (new), `payout-match.ts` (new), payouts routes (new), `admin/bank.vue` (row ⋯, the `AppDeskOnly` slot), `Receivables/PayoutsTab.vue`, payout record page/slide-over, `RecordPaymentSheet.vue` (prefill props) | §7.3's done-when |
| 8 | 4.6 | Opus | all | Review of every Phase 4 path | Browser walk as admin, Treasurer seat, a board member, manager with and without `billing`, at 375 and 1280, light and dark; plan §9 tap counts recorded (split dues: one sheet, 5 steps, preview before save; a cheque seen at the bank: 2 taps; who has not paid: 0 taps); findings fixed or listed in the plan |

Order notes: 4.3 runs during the apply stop (plan §7 rule 2: keep running what
does not depend on it). 4.4a waits for Phase 2's 2.2a and 4.3 waits for 2.4's
renderer (D-26); plan §6 already runs Phase 2 first. 4.5a and 4.4a both touch
`webhook.post.ts` and `books-check.ts`: never at the same time.

---

## 16. Where this meets the Phase 2 spec (conflicts and hand-offs)

1. **Refund events on the Connect endpoint.** spec-payments-owner §3.1 lists
   the webhook paths 2.2a must accept with `event.account` (booking, fees,
   pending, failure, return, dispute) but not `charge.refunded`. Under D-1 a
   dashboard refund of an owner payment arrives there. **2.2a should add
   `charge.refunded` with `account` to its replay tests**; if it does not,
   4.4a does it first.
2. **Fee on refunds.** Phase 1 books every refund fee-last
   (`splitRefundForFee`); card rules (R1) want the surcharge returned pro rata
   on a partial refund. This spec keeps fee-last for dashboard refunds and
   books in-app refunds by their metadata (pro rata), with `fee_refunded`
   stored and books rule 1 reading it. Phase 2's D-16 "refund $19.50" message
   now links to the refund sheet's fee line.
3. **`fine` as a request type.** Phase 2's `bills.ts` (2.1) labels lines by
   fund for dues and by title otherwise, so a fine reads by its title; no
   change needed, but `autopay.ts`'s "dues" scope must list request types it
   includes (it does: `monthly_dues` and its late fees), so fines stay out.
4. **Credit memos and My account.** Phase 2's ledger (`buildStatement`)
   shows a `credit` line; an in-app credit memo reads "Credit · <reason>".
   No shape change; the reason travels in the transaction's `notes`.
5. **Charge-posted notices.** Phase 2's `chargePostedNotices` (2.5) is called
   by bulk charges and fines (§6.1, §6.2) as spec-payments-owner §6.3 expects.
   If 4.4b lands before 2.5, it leaves the call out and 2.5 adds it.
6. **New owner notices** `credit_issued` and `payment_refunded` join Phase 2's
   `PAYMENT_NOTICES` (optional, D-12's semantics). Not in Phase 2's table.
7. **Desk-only and the owner page.** Phase 2 §12 says no owner screen uses
   `AppDeskOnly`; this spec adds none to owner screens.
8. **No conflict** with D-2 to D-15 or D-17: the desk reads the same
   allocations, the record sheet keeps its booking, and payouts read the
   connected balance that D-1's direct charges feed (R2 item 2).
