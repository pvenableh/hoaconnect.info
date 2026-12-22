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
>
> **Amended by 4.0b (2026-12-12)** for the packages plan §13 added: 4.7 the
> unit is the account (§17), 4.8 unidentified money and the payout clearing
> check (§18), 4.9 late fees, interest and the apply order by the governing
> documents (§19, with what Fla. Stat. § 718.116 and § 720.3085 say), 4.10 the
> bookkeeper's pack (§20). Their fields join the one apply (§3.1), their
> decisions are D-36 to D-52 (§12), and the build order (§15) slots them in.
>
> **Amended by 4.0c (2026-12-12)** for package 4.11, a start date and an
> opening balance under review (§21), for a community whose past books a CPA
> is rebuilding and which starts keeping its books here on January 1. Its
> fields join the one apply (§3.1), its decisions are D-70 to D-80 (§12), its
> books rule is 20 (§11), and it builds **straight after 4.1's apply** (§15):
> the conductor runs Phase 4 before Phase 3 so a community can start in
> January.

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
| Apply order (4.0b) | `ApplyOrder` = `due_date_then_type` (default: oldest due first; on a due day, dues before late fees) / `due_date_only` / `fees_last`; only `late_fee` counts as a fee. The org's `allocation_order` is read by `record.post.ts:230` and the worker (`:378`, `:594`), but the Directus type lists one choice and **no screen sets it** | `core/shared/funds/allocate.ts:16,78`, `core/types/directus.ts:2110` |
| Late fees (4.0b) | `lateFeesToApply`: flat, or percent **of what is still owed** (`amount_remaining`); `once` or `monthly`; a cap per charge; skipped while a bank payment clears or an autopay notice holds it. Applies to every type except `late_fee` itself. Inserted one row per draft into Operating (`lateFeeFundFor`), `unit` copied from the charge. Settings written **straight to Directus** by `PaymentSettingsForm.vue:211,283` | `core/shared/billing/engine.ts:450-500`, `late-fee-defaults.ts`, `scripts/billing-worker.ts:448-495` |
| Units on money rows (4.0b) | `payment_requests.unit` exists: schedule charges, late fees and assessments set it; `POST /money/charges` (one manual charge) does **not** take a unit. `payment_transactions` has **no** unit. `payment_transactions.member` is optional in the type | `charges/index.post.ts:18-30`, `core/types/directus.ts:3328` |
| Owner links on a sale (4.0b) | Removing an owner from a unit **deletes** the `hoa_member_units` row (`deleteItem`), so the seller's link and its dates are gone; the engine already reads `start_date`/`end_date` when a link has them | `core/server/api/hoa/member-units/remove.post.ts:56`, `engine.ts:45-60` |
| Stripe's fee on a direct charge (4.0b) | `stripeFeeOf` stores the balance transaction's whole `fee`. On a **direct** charge that `fee` includes the application fee (Stripe lists `stripe_fee` and `application_fee` apart in `fee_details`), so autopay rows today hold Stripe's cost **plus** the platform's fee in `stripe_fee` (D-40) | `core/server/api/stripe/webhook.post.ts:876-887` |
| Manager grants (4.0b) | Grants are keys of `AREAS` with a gate (`core/shared/transition/grants.ts`), stored in the Property Manager membership's `manager_permissions` JSON; `billing` and `security` are granted on purpose, in no preset. Financial reports: read and post by admin, `money:read`/`money:enter` seats, or the `documents` grant | `grants.ts:81,145`, `access-snapshot.ts:364`, `financial-reports.ts:70-90` |
| Funds (4.0b) | `finance_funds`: name, kind, status, opening balance, purpose, target; no accounting class. Written through `PATCH /api/org/funds/[id]` | `core/types/directus.ts:474-503` |
| Desk-only shell | `AppDeskOnly` (slot = read-only view and away-from-desk verbs, then "… on a computer · Copy link") | `app/components/App/DeskOnly.vue` |
| Fund openings (4.0c) | Each fund has `opening_balance` (may be negative) and `opening_balance_date` ("rows dated before it are inside the balance"). `fundBalances` = opening + allocations − paid expenses ± done transfers, **skipping rows dated before the fund's opening date**; the Reports tab (`openingBalanceFromFunds`, `entriesSinceFundOpenings`), books rule 4 and `dueBetweenFunds` (opening balances not counted) cut the same rows. There is no community-wide start date: each fund has its own | `core/shared/funds/balances.ts:11,111`, `core/shared/reporting/ledger.ts:247-283`, `books-check.ts:321-337`, `core/shared/bank/holdings.ts` |
| Fund opening writes (4.0c) | `POST /api/org/funds` and `PATCH /api/org/funds/[id]` take `opening_balance` and `opening_balance_date` from an **admin at any time**, with no approval, no audit line and **no QuickBooks lead check**: changing an opening today silently rewrites every balance and report back to it | `core/server/api/org/funds/index.post.ts:22,35`, `[id].patch.ts:3,38` |
| Bank balances (4.0c) | `bank_accounts.balance_current/available/at` come from the last Plaid sync (today's figure, never a past day's); `fund` maps an account to the fund it holds (null = Operating). `balanceTrend` walks the current balance back through the feed to past days; `fundVsBank` sets each fund's balance beside its accounts'. No statement balance is stored anywhere | `core/types/directus.ts:259-290`, `core/shared/bank/balances.ts` |
| Money approvals (4.0c) | `kind` ∈ `spend/void/waive/move/transfer`, each with its own subject field (`expense`, `charge`, `transfer`); no file on an approval. Decided by `decide.post.ts`, re-checked by the daily settle | `core/server/utils/money-approvals.ts:48`, `core/server/api/org/money/approvals/[id]/decide.post.ts`, `core/server/api/money/approvals/settle.ts` |
| Record files (4.0c) | A record's file goes to the community's Records folder for its kind with a `record-` mark (`storeRecordUpload`: PDF or photo, 4 MB); kinds `receipt`, `lease`, …, `financialReport` (Records › Financial reports). Expense receipts open only to books readers (`canReadMoney`) | `core/shared/records/files.ts:25-56`, `core/server/utils/private-uploads.ts:80`, `expense-receipts.ts`, `org-storage.ts:78` |
| Financial reports (4.0c) | Board reports are **uploaded PDFs** (`financial_reports`, fiscal year from `fiscal_year_start_month`), read and posted by admin, `money:read`/`money:enter` seats or the `documents` grant. The Reports tab's figures (`Payment/FinancialsReport.vue`) are computed: an "Opening" column per fund and an "Opening balance (date)" first CSV row | `core/server/utils/financial-reports.ts:60-110`, `app/components/Payment/FinancialsReport.vue:81-96,180,295` |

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
| A fund's opening can be changed by an admin at any time, unaudited, while QuickBooks leads too | 4.0c survey | 4.11 (§21.3: locked once the books are open; changes only as approved opening adjustments) |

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
| `payment_transactions` (4.7, 4.8) | + `unit` M2O `hoa_units`, null — the home a payment is for; null = several homes, or not known (D-36). `member` made **nullable** if it is not (the dry run says which). + `unidentified` boolean, default false — received, nobody named yet (D-39); + `assigned_at` timestamp, null; + `assigned_by` M2O `directus_users`, null | §17.2, §18.1 |
| `payment_requests` (4.9) | `request_type` + choices `interest`, `collection_cost`; `source` + choice `interest` | §19.3, §19.5 (D-43, D-45) |
| `payment_requests`, `payment_transactions` (data, 4.7) | Backfill: a charge with no `unit` gets its member's responsible unit on the charge's due date (`responsibleLink`, the engine's rule); a payment with no `unit` gets the one unit its allocations' charges share, else stays null. Rows the rule cannot place are listed and left null | test data only (D-38) |
| `hoa_organizations` (4.9) | `late_fee_kind` + choice `greater_of`; + `late_fee_percent` decimal(5,2), null — the percent part of "greater of" (the flat part stays `late_fee_amount`); + `interest_enabled` boolean, default false; + `interest_rate` decimal(5,2), null — percent a year, simple; + `interest_rate_history` JSON, null — `[{ from: "YYYY-MM-DD", rate }]`, appended by the route on each change; + `collection_rules_preset` string `fl_condo`/`fl_hoa`, null — which preset was last applied; `allocation_order` choices set to the full list `due_date_then_type`, `due_date_only`, `fees_last`, `interest_first` (today's Directus field lists one) | §19 (D-42, D-43, D-44) |
| `finance_funds` (4.10) | + `accounting_class` string(100), null — "Class name in your books", the fund's class or location in QuickBooks or the bookkeeper's software | §20.2 (D-50) |
| `hoa_organizations` (4.11) | + `books_start_date` date, null — "First day of this community's books in HOA Connect". Null = no start date (today's behaviour, each fund its own opening date) | §21.1 (D-70) |
| `books_openings` (new, 4.11) | One row per community (`organization` unique): `state` string `draft/open`, default `draft`; `statement_lines` JSON — `[{ bankAccountId: uuid\|null, label, mask, endingCents, unclearedCents, inTransitCents }]`; `statement_total` decimal(12,2) — Σ (ending − uncleared + in transit); `fund_lines` JSON — `[{ fundId, cents }]`, each fund's opening cash **as entered**; `under_review_opening` decimal(12,2) — the line as opened (= total − Σ fund lines; may be negative); `files` JSON — file ids of the statements (≥ 1 to open); `note` text, null; `opened_at` timestamp, null; `opened_by` M2O `directus_users`, null; `created_by` M2O `directus_users`. Carries `organization`; **no Directus policy**; joins `core/shared/export/collections.ts` | §21.2 (D-71, D-72) |
| `opening_adjustments` (new, 4.11) | `organization`; `kind` string `fund/statement/owner`; `fund` M2O `finance_funds`, null (fund, owner); `amount` decimal(12,2) — signed: + moves money **from the line into** the fund, − back to the line (fund); the change to the statement total (statement); the assessments owed, or − a credit (owner); `fees_amount` decimal(12,2), null — the part of an old owner balance that is late fees, interest or costs (owner); `member` M2O `hoa_members`, null; `unit` M2O `hoa_units`, null; `year` integer, null — the year the CPA confirmed; `reason` text, required; `document` M2O `directus_files`, required — the CPA's letter, schedule or workpaper; `status` string `proposed/posted/rejected/withdrawn`, default `proposed`; `approval` M2O `money_approvals`, null; `requested_by` M2O `directus_users`; `posted_at` timestamp, null; `posted_rows` JSON, null — `{ chargeIds?, transactionId? }`; `client_key` string, unique. No date field: an adjustment is always dated the start date (D-73). Carries `organization`; **no Directus policy**; exported | §21.4, §21.5 (D-73, D-76) |
| `money_approvals` (4.11) | `kind` + choice `opening`; + `opening_adjustment` M2O `opening_adjustments`, null | §21.4 |
| `payment_requests` (4.11) | `request_type` + choice `balance_forward`; `source` + choice `opening` | §21.5 (D-76) |
| `directus_folders` (data, 4.11) | Each community's Records gains **Opening balances** (`records/opening`), made if missing, as the other Records folders are (`org-storage.ts` `STORAGE_TREE`) | §21.2 |

Permissions in the same apply (D-23, D-34, D-47, D-51, D-72), shown in the dry run with each
policy row's field count before and after:

- HOA Admin policy: **remove** create, update and delete on `payment_schedules`
  (every write goes through §3.4); keep read.
- HOA Admin policy: `hoa_units` update **without** `dues_rate` (written by the
  wizard's route only, §4.4).
- HOA Admin policy: `hoa_organizations` update **gains** `returned_payment_fee`.
- HOA Admin policy: `hoa_organizations` update **loses** `late_fee_enabled`,
  `late_fee_amount`, `late_fee_kind`, `late_fee_repeat`, `late_fee_cap`,
  `payment_grace_period_days` and `allocation_order`, and does **not** gain
  the new 4.9 fields: the collection rules are written only through
  `PATCH /api/org/money/collection-rules` (§19.6, D-47), which keeps the rate
  history and the audit line.
- HOA Admin policy: `finance_funds` gains nothing (`accounting_class` is
  written by the existing `PATCH /api/org/funds/[id]`, §20.2).
- HOA Admin policy: `payment_transactions` gains nothing (`unit`,
  `unidentified`, `assigned_*` are written by routes with the app token).
- `stripe_payouts`: no policy rows.
- HOA Admin policy (4.11, D-72): `finance_funds` create and update **lose**
  `opening_balance` and `opening_balance_date` if the policy has them (the
  dry run says which); every opening write is a route. `hoa_organizations`
  update does **not** gain `books_start_date` (written by
  `PUT /api/org/money/opening` only).
- `books_openings`, `opening_adjustments`: no policy rows. The Property
  Manager assertion's list gains both.
- **The `bookkeeper` grant (D-51)** needs no Directus field (grants live in
  `manager_permissions` JSON). The script **asserts** instead: the Property
  Manager role's policies read none of `payment_transactions`,
  `payment_allocations`, `payment_requests`, `payment_deposits`,
  `stripe_payouts`, `bank_accounts`, `bank_transactions`, `money_approvals`,
  `finance_funds`, `books_openings`, `opening_adjustments` (every money read
  is a route). The dry run prints the rows
  it finds; any row found stops the apply with its id, so a bookkeeper can
  never read money around the routes.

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

4.1 also writes, for the 4.0b packages, only what the apply needs to be
whole: the types (`PaymentTransaction.unit/unidentified/assigned_at/assigned_by`,
`member` optional; `request_type` and `source` choices; the org's new fields
and `ApplyOrder` gaining `interest_first` **as a type only**, not yet
handled by `applyOrderCompare`, which 4.9a does; `FinanceFund.accounting_class`;
for 4.11 `BooksOpening`, `OpeningAdjustment`, `HoaOrganization.books_start_date`,
`MoneyApproval.kind` + `opening` and `opening_adjustment`, `request_type`
`balance_forward` and `source` `opening`, and `RECORD_FILE_MARKS.opening` /
`RECORD_FOLDER_KEYS.opening = "records/opening"` with the `STORAGE_TREE` entry)
and the first cut of `PATCH /api/org/money/collection-rules` (§19.6) taking
**today's** fields only (`late_fee_enabled/amount/kind/repeat/cap`,
`payment_grace_period_days`; admin → module → QuickBooks lock; one audit line),
with `PaymentSettingsForm.vue`'s late-fee save calling it instead of
`useDirectusItems`. The apply removes HOA Admin's direct update on those
fields, so the form must already use the route when Peter applies; 4.9a
extends the route with the new fields.

**Done when:** dry run shown; the routes and the worker pass their tests with
the gate off and on; **stop for Peter to apply**; after the apply,
`pnpm generate:types` matches, a real HOA Admin session gets 403 on a direct
Directus create of `payment_schedules` and on a direct update of
`hoa_organizations.late_fee_amount`, the Property Manager assertion printed
"no money reads", and `POST /schedules` answers 409 while QuickBooks leads.
For 4.11: `books_openings` and `opening_adjustments` exist with no policy
rows, a real HOA Admin session gets 403 on a direct Directus update of
`finance_funds.opening_balance` (where the policy had it) and of
`hoa_organizations.books_start_date`, and every test community's Records has
an Opening balances folder.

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
Stripe's window (card: 180 days; bank: 180 days, else "Refund it by check").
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
"Check" when the bank's wording says so (`CHECK`, `CHK`, `DEPOSIT ITEM`), else
"Bank transfer", reference = the check number parsed from the name if any,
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

**Done when (plan):** on the test community, a sample-bank check row with a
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
| Money on a home (unit record, aging by home) (4.7) | ✓ | ✓ | ✓ | ✓ | — |
| End Ownership (4.7; today's Remove) | ✓ | — | — | — | — |
| Record a payment with no name; Assign it (4.8) | ✓ | ✓ | ✓ (`money:enter`) | ✓ | — |
| Collection rules: late fee, interest, apply order, preset (4.9) | ✓ | — | — | — | — |
| Collection cost charge (4.9) | ✓ | ✓ | — | — | — |
| Skip a fee or interest that will post (4.9) | ✓ | ✓ | — | — | — |
| Bookkeeper's pack (download) (4.10) | ✓ | ✓ | ✓ (`money:read`) | — | — |
| Fund class names (4.10) | ✓ | — | — | — | — |
| Opening: see it, its statements and adjustments; the line on the hub and reports (4.11) | ✓ | ✓ | ✓ (`money:read`) | — | — |
| Set the start date, enter opening cash, **Open the Books** (4.11, D-74) | ✓ | ✓ | — | — | — |
| Ask for an opening adjustment or a balance brought forward (4.11, D-73, D-76) | ✓ | ✓ | — | — | — |
| Decide them (4.11) | by the approval rule (board seats only; the requester never) | | | — | — |
| Withdraw an adjustment still waiting (4.11) | the requester, or an admin | | | — | — |

The **`bookkeeper` grant** (D-51) is a column of its own, for an outside firm
signed in as a Property Manager membership with that grant and no other:

| What | Manager + `bookkeeper` |
|---|---|
| Download the bookkeeper's pack, any month | ✓ |
| Read and post financial reports (Money › Reports, `financial-reports.ts`) | ✓ (`readsBooks`, `writes`) |
| Record, remind, bill, waive, credit, refund, assign, match, skip | — (403) |
| Collections desk, household sheets, statements | — |
| Bank feed, bank accounts, payouts' bank details, Stripe settings | — |
| Setup › class names | — (the treasurer or admin sets them) |
| The opening, its statements, adjustments and their documents; **Download the Opening File** (4.11, D-80) | ✓ (read only) |
| Enter the opening, ask for or decide an adjustment (4.11) | — (403) |

A manager holding both `billing` and `bookkeeper` has the union; no preset
carries `bookkeeper` except the new **Bookkeeper** preset, which carries it
alone. A manager without `billing` sees no money screen: nav hidden by the
registry, routes 403 ("Board, admin or billing access required"); with only
`bookkeeper` the nav shows **Bookkeeping** and **Financial reports** and
nothing else under Money.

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
| Money on a home (unit record section, 4.7) | Grouped rows by who each charge is billed to; Ask to Move from the row's sheet | Same, plus aging-by-home table in Receivables › Aging (a By Home / By Household switch) | No |
| End Ownership sheet (4.7) | Whole flow (date, what stays owed) | Same, dialog | No |
| Needs a name (4.8) | Grouped rows (amount, received, reference) → Assign (the record sheet) | Table in Receivables › Payments, filter "Needs a name" | No |
| Record as Unidentified on a bank row (4.8) | Not in the bank feed's slot, which keeps confirmed rows only; on a phone an unnamed check is recorded from the record sheet ("Not known yet") | Bank row ⋯ | Bank feed stays **Yes** |
| Payout clearing (rule 17, 4.8) | On the payout record: "Adds up" or the gap, one line | Same, plus the books panel | No |
| Collection rules (Payment settings, 4.9) | All fields; the preset sheet | Same | No |
| Fees and interest that will post (4.9) | A section on the Collections desk: grouped rows, Skip per row (`useConfirm`) | Table, Skip per row | No |
| Bookkeeper's pack (Reports tab, `manage/bookkeeping`, 4.10) | The month picker and the totals; **Download** says "Download on a computer" (a zip of CSVs is for the bookkeeper's software) | Month picker, totals, Download | Download only, via `AppDeskOnly` without a slot; the totals show on a phone |
| Fund class names (4.10) | Fund record, one grouped row "Class name in your books", Edit sheet | Same | No |
| Opening setup (`admin/settings/funds` › Opening, 4.11) | `AppDeskOnly`: the read view (start date, statement total, opening cash by fund, the line, the statements as links) and **Ask for an Adjustment** in the slot; "Enter the opening on a computer · Copy link" | The setup sheet: start date, statement lines, fund grid with the running line, files, Open the Books | **Yes** (Funds settings is already on the 2.8 list; this extends its slot, as D-31 did for the bank feed) |
| Opening record (`admin/payments/opening`, 4.11) | A page: the facts line, grouped rows for statements, funds, adjustments (posted and waiting), brought-forward balances | Same, adjustments as a table | No |
| Opening adjustment and Balance brought forward sheets (4.11) | Whole flow: a short form and one file (a photo or PDF from the phone) | Same, as dialogs | No |
| Approvals (opening) | Review one by one (`AppReviewMode`), the CPA's document opens in the file viewer | List | No |
| The line on the Money hub, Reports and owner fund views (4.11) | One warning row under the facts line, tap → the opening record | Same, beside the stat band | No |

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
| Money on a home (4.7) | three skeleton rows | "Nothing is owed on this home." | "Could not load this home's money." + Try Again |
| End Ownership (4.7) | — | Nothing owed: "Jane Smith owes nothing on Unit 4B." | — |
| Needs a name (4.8) | rows skeleton | "Every payment has a name." | — |
| Assign (4.8) | — | — | 409 already assigned: "Pat Lee assigned this payment to Jane Smith a moment ago." |
| Fees and interest that will post (4.9) | rows skeleton | "Nothing will post tomorrow." (one line, not an empty state) | — |
| Collection rules preset (4.9) | — | — | 422 rate over 18%: "The rate can be at most 18% a year." |
| Bookkeeper's pack (4.10) | totals skeleton | "Nothing settled in November." + the not-settled count if any | 409 QuickBooks: "QuickBooks keeps this community's books, so the pack is off. Your bookkeeper reads QuickBooks." |
| Opening setup (4.11) | form skeleton | No start date: `AppEmptyState` "Start your books", "Pick the first day, enter each account's balance from the bank statement for the day before, and attach the statement. Anything you cannot split between funds yet stays under review." + **Set a Start Date** | 409 open charges before the start: "3 charges are due before Jan 1, 2027. Withdraw them, or pick an earlier start." 422 no statement: "Attach the bank statement for Dec 31, 2026." 409 QuickBooks: "QuickBooks keeps this community's books. Set its opening there." |
| Opening record (4.11) | facts skeleton, rows skeleton | No adjustments: "No adjustments yet. When your accountant confirms a year, ask for one here." (one line) | "The opening could not be loaded." + Try Again |
| The line (4.11) | — | Zero: the row is gone, and the opening record says "Every opening dollar is in a fund." | — |
| Adjustment sheets (4.11) | — | — | 422 more than the line holds: "Only $12,400.00 is under review." 422 no file: "Attach the accountant's document." 409 one waiting on the same fund: "An adjustment to Reserve savings is waiting on the board." |
| Before the start date (4.11) | — | Reports for a period that ends before it: "Your books in HOA Connect start Jan 1, 2027." (one line, no figures) | — |

Words: "Collections", "Billed", "Collected", "Collection rate", "Reminded",
"Past grace", "60+ days", "On its way", "Send Reminder Now", "Record
Payment", "Set Up Dues", "Start Dues", "Each home's own amount", "By
percentage interest", "Where it goes", "Add a Fine", "Issue a Credit", "Ask
the Board", "Refund…", "Retry Refund", "Record as Payment", "Confirm Match",
"Payout". 4.0b adds "Money on this home", "End Ownership", "Billed to",
"Owner until", "Needs a name", "Not known yet", "Assign", "Adds up",
"Interest", "Collection costs", "The greater of", "Apply payments to",
"Fees and interest that will post", "Skip", "Bookkeeper's pack", "Class name
in your books", "Settled", "Not settled". 4.0c adds "Start date", "Opening
cash", "Opening balance under review", "Open the Books", "Opening
adjustment", "Ask for an Adjustment", "Bring Forward a Balance", "Balance
brought forward", "Bank statement", "Accountant's document", "Checks not yet
cleared", "Deposits not yet credited", "Download the Opening File". Never "AR", "allocation", "ledger
entry", "suspense" or "clearing" on a screen a manager reads aloud to an owner
(the household sheet, statements, notices); "clearing" and "suspense" appear
only in the pack's CSV and its read-me, which are for a bookkeeper.

---

## 11. Books check: rules 11–20

Added to `RULES` and `checkBooks` with a seeded-bad-row test each
(`tests/shared/books-check.test.ts`); `booksReadSpecs` reads the new fields.

| # | Rule | Package |
|---|---|---|
| 11 | Every `credit_memo` transaction made in the app (`credit_<id>`) has an **approved** `credit` approval of the same amount and member; its allocations are counted neither as collected nor as fund income | 4.4 |
| 12 | Every in-app refund (`refund_ref` from a refund whose metadata has `approval_id`) matches an approved, executed `refund` approval: per charge, reversed ≤ approved line; `fee_refunded` ≤ `convenience_fee`; rule 1 reads `fee_refunded` when set instead of fee-last | 4.4 |
| 13 | The desk agrees: Σ stage `cents` + current owed = outstanding = rule 3's aging total; collected and billed recomputed from the rows equal `summariseMoney`'s | 4.3 |
| 14 | Every stored **automatic** payout with `items_read_at`: Stripe's listing is whole — Σ of the balance transactions read (the payments' and every item's net) = `amount`; no transaction in two payouts. (Rule 17 then checks that **our** books say the same.) | 4.5 |
| 15 | **Every money row has its home.** In a community with units: every charge has a `unit` (mirrored QuickBooks charges excepted, listed as "no home: from QuickBooks"); every succeeded payment with one home has `unit`, and a payment's `unit`, when set, is the unit of every charge its allocations pay. Aging by home totals equal aging by household (both less held credit) | 4.7 |
| 16 | **Unnamed money holds nothing.** `unidentified = true` ⇒ `member` null, no allocations, method offline (not `online`, not `credit_memo`), status `succeeded`. `unidentified = false` and offline and succeeded ⇒ `member` set. Rule 1 skips unidentified rows (they keep nothing in a fund yet); `assigned_at` set ⇒ `unidentified = false` and allocations exist | 4.8 |
| 17 | **Each payout clears to $0.00** (D-40). For every payout with `items_read_at`: Σ over its payments of (`amount` − `stripe_fee` − `platform_fee`) + Σ its refund items (negative) + Σ its application-fee refunds (positive) + Σ its returns (`payment_failure_refund`, negative) + Σ its disputes and adjustments = `amount`, to the cent. Every refund or return item matches a booked reversal of the same `re_`/charge and amount; every payment in it is `succeeded`. A gap names the payout and the difference: "Payout po_… to Chase ••6789: our books say $1,284.50, Stripe paid $1,283.70 (−$0.80)" | 4.8 |
| 18 | **Interest and fees follow the rules.** `interest` charges: only on `monthly_dues`/`assessment` parents; for each parent the posted ranges (`period_start`…`period_end`) never overlap; each line's amount equals `interestFor(parent, range, history)` recomputed from the rows (± 0 cents). `late_fee` under `greater_of`: amount = max(flat, round(percent × parent `amount`)), within the cap. No late fee or interest on an `interest`, `late_fee` or `collection_cost` parent | 4.9a |
| 19 | **The pack returns to zero.** For the month: every settlement (payout or deposit) in `buildPack` sums to $0.00 (settled amount − Σ its rows' net); Σ the postings' `income` and `reclass` rows by fund equals the month's fund income from `incomeEntriesFromAllocations` for settled money; nothing appears in both the postings and the not-settled list except unidentified receipts (which are in both by design, D-49) | 4.10 |

| 20 | **The opening holds** (only when `books_start_date` is set and the opening is `open`). (a) Every fund active on the start date has `opening_balance_date` = the start date, and a fund opened later has opening 0 dated its own creation day or later. (b) Each fund's `opening_balance` = its entered `fund_lines` cents + Σ its **posted** `fund` adjustments (a fund missing from `fund_lines` entered 0). (c) The line now = `under_review_opening` − Σ posted `fund` adjustments + Σ posted `statement` adjustments. (d) **Σ fund openings + the line = `statement_total` + Σ posted `statement` adjustments**, to the cent: opening cash by fund plus the line equals the bank statement. (e) Every posted adjustment has an approved `opening` approval with the same amount, and a `document`. (f) No open charge (not paid, not canceled) is due before the start date except a `balance_forward`, whose `due_date` is on or after its adjustment's `posted_at` day; every `balance_forward` charge and every `opening_<id>` credit memo traces to one posted `owner` adjustment and matches its amounts. A failure names the fund: "Reserve savings opens at $41,000.00, but its entered $40,000.00 and posted adjustments of $500.00 make $40,500.00" | 4.11 |

Rule 20 is built first (4.11 runs straight after 4.1), before 11–19 exist
in code; `RULES` stays sorted by number and gaps are fine. Rule 4 is
unchanged: the line is not a fund (D-72), and because a posted adjustment is
written into the fund's `opening_balance`, rule 4's two readings both see it.

Rule numbers 15–19 assume Phase 2 took 9 and 10 only; if 2.0b's amendment
(2.7) took a number above 10, the later package renumbers its own rules on
the next free number and says so in its commit.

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

#### Added by 4.0b (packages 4.7–4.10)

| Id | Question | Recommendation | Flag |
|---|---|---|---|
| D-36 | Where does "the unit" live on a payment? | `payment_transactions.unit` when the payment is for one home (the common case); null when it covers several (one Pay for a two-unit owner, spec-payments-owner §2.5) or is not known. Each line's home is its charge's `unit`; a held credit's home is the payment's `unit` (null = the household's). **No unit on allocations**: it would repeat the charge's. Manual charges (`POST /money/charges`) gain a required `unit` when the member owns one | **Schema** |
| D-37 | What a sale does | Ending an owner's link sets `end_date` (the closing date) and keeps the row; a link with any money history is **never deleted** (`remove.post.ts` deletes only a link with no charges on that unit for that member). The seller's charges stay billed to the seller, unchanged. What is unpaid shows on the unit for the board, with the seller's name. Moving it to the buyer is the board's call through the existing **Move** approval; the app never moves it by itself. In Florida, state law makes the buyer jointly and severally liable with the seller (§ 718.116(1)(a), § 720.3085(2)(b)); the sheet says so as a fact for a Florida community and decides nothing | Changes who may do what (Remove becomes End Ownership; admin only, as today) |
| D-38 | Rows made before 4.7 have no unit | The 4.1 apply backfills them by the engine's own rule (responsible owner's unit on the due date); what it cannot place is listed and left null. Test data only | **Schema** (data step) |
| D-39 | Money nobody can name | A `payment_transactions` row with `unidentified = true`, `member` null, **no allocations**, in its deposit as usual. Listed under **Needs a name**; **Assign** (record sheet, amount locked) sets the member and unit, books allocations in the apply order **dated the day it was received**, stamps `assigned_at/by`. Who: whoever may record (admin, `money:enter`, billing manager). It is no fund's income until assigned; the bank side reads it as "Unidentified $X" | **Schema**, **money path** (rule 1 exception; a receipt in no fund) |
| D-40 | How a payout clears under D-1 | On a direct charge the connected account receives the gross and pays Stripe's fee **and** the application fee out of it; refunds come out of its balance, the application fee comes back in proportion (`refund_application_fee`), Stripe's fee does not. So: payout = Σ (gross − Stripe's fee − application fee) + refunds + application-fee refunds + returns + disputes and adjustments (rule 17). **This needs `stripe_fee` to be Stripe's cost alone**: today `stripeFeeOf` stores the balance transaction's whole `fee`, which on a direct charge includes the application fee. Fix: sum `fee_details` of type `stripe_fee` (and `tax`) only; a one-off script restates existing test rows. Belongs in **2.2a** (it touches `webhook.post.ts` booking); if 2.2a has landed without it, 4.8 does it first | **Money path** (stored fee, books rules 8 and 17) |
| D-41 | Where the statutes differ from plan §10 item 12 | See §19.1. (a) § 718.116(3) does **not** say interest is simple; § 720.3085(3) does, "notwithstanding the declaration or bylaws". The app computes **simple interest only**, for both. (b) Neither statute says interest may not be charged on late fees or on interest; the app's base is unpaid **assessment** amounts only (plan's rule kept, as the cautious reading). (c) Plan item 12's "unless the declaration says otherwise" for simple interest is not in § 718.116(3)'s text; dropped. (d) Both cap the declaration's rate at "the rate allowed by law"; the app caps the setting at **18%** (D-43). (e) § 720.3085(3)(b) has the same apply order and the same greater-of fee as condominiums, so a **Florida HOA** preset is added beside the condominium one. (f) The percent is of **each installment** (§ 718.116(3): "each delinquent installment"; § 720.3085(3)(a): "the amount of each installment"), not of what is left owing | **Decided (Peter, 2026-12-12): yes, as recommended** (changes what the presets set; money path) |
| D-42 | Late fee "the greater of" | `late_fee_kind: greater_of`: fee = max(`late_fee_amount`, round(`late_fee_percent` % × the late charge's `amount`)), cap and repeat as today. `flat` and `percent` unchanged (`percent` stays "of what is still owed") | **Schema**, **money path** |
| D-43 | How interest works | Off by default. Simple, Actual/365, accrued daily on each `monthly_dues`/`assessment` charge's unpaid amount from the day after its due date until paid; a partial payment lowers the base from the day it is dated; a rate change applies from its `from` date (`interest_rate_history`). The worker posts one `interest` line per charge per month for the month before (`interest:<charge>:<YYYY-MM>`); a quote or a recorded payment posts the days since the last line ("to the day") first, so a payoff is exact. Nothing posts on a charge paid in full within the grace period (the association may forgo it; owners would not understand 3 cents). Not while a bank payment clears; not while QuickBooks leads. Lands in Operating, like late fees (Q4). Rate 0–18% | **Schema**, **money path** |
| D-44 | The new apply order | `interest_first`: interest, then late fees, then collection costs, then assessments (dues and special assessments), oldest due first within each; then fines and other charges, oldest first. The default stays `due_date_then_type`; a Florida preset sets `interest_first`. "Apply payments to" is a setting in Payment settings for the first time. The record sheet's proposed lines and the pay sheet's "what this covers" follow it (spec-payments-owner 2.0b) | **Money path** |
| D-45 | Collection costs | `request_type: collection_cost` ("Collection costs" to the owner), entered by `money:bill` from New charge, Operating by default, never earns a late fee or interest, never paid by "dues only" autopay | **Schema** (choice) |
| D-46 | Skip a fee or interest before it posts | "Fees and interest that will post" lists tomorrow's from the same pure functions; **Skip** (`money:bill`) stamps `metadata.fee_skips += { kind, period, by, at }` on the parent charge, which the worker reads; a ledger line. No approval, because nothing is booked yet: a posted fee is waived through approvals as today | Changes who may do what (Treasurer may forgo a fee without the board) |
| D-47 | Who sets the collection rules | Admin only, as today, but **through a route** (`PATCH /money/collection-rules`) that keeps the rate history and an audit line; the 4.1 apply removes HOA Admin's direct update on the late-fee fields and `allocation_order` | **Permission apply** |
| D-48 | Split 4.9 by model | 4.9a (**Opus**: engine, interest, apply order, quote and record booking, worker, collection-rules route, rule 18) and 4.9b (Sonnet: Payment settings, preset sheet, the will-post list, New charge's collection-cost type). Plan §7 puts money logic on Opus, as D-35 did | — |
| D-49 | The pack's shape | A zip per month: `postings.csv` (one row per allocation, plus one fee row per payment, plus refund, return, dispute, unidentified and reclass rows), `settlements.csv` (one row per payout or deposit, returning to $0.00), `not-settled.csv` (on its way, failed, disputed, unidentified), `read-me.txt`. Online money is settled in the month its payout **arrived**; offline money in the month its deposit closed. An unidentified receipt posts to "Unidentified receipts" (so the deposit clears) **and** is listed as not settled; when assigned, a later month's pack carries reclass rows (out of Unidentified, into the funds). Credit memos are not money and are left out. CSV only: QuickBooks Online and Desktop, Xero and others import it with no Intuit approval | — |
| D-50 | Fund class names | `finance_funds.accounting_class`, set on the fund record (Setup), blank = the fund's name in the pack | **Schema** |
| D-51 | The `bookkeeper` grant | A manager grant key (`AREAS`, gate `bookkeeper-access.ts`), granted on purpose (`GRANTED_ON_PURPOSE`), carried by no preset but a new **Bookkeeper** preset that holds it alone. Download the pack; read and post financial reports. Nothing else: no record, remind, bill, waive, credit, refund, match; no bank feed, bank accounts or Stripe settings. The apply asserts no Property Manager policy reads a money collection | Changes who may do what; **permission apply** (assertion only) |
| D-52 | The pack while QuickBooks leads (2026-12-22: `docs/plan-fund-ledger.md` supersedes this. HOA Connect keeps the books itself and QuickBooks is frozen behind `QUICKBOOKS_PUSH`.) | Off (409, nav hidden): QuickBooks is then the books, and the bookkeeper reads it. The mirror's own rows never enter a pack | — |

#### Added by 4.0c (package 4.11)

Numbered from D-70 (spec-payments-owner holds D-60 to D-66). **Who** = changes
who may do what.

| Id | Question | Recommendation | Flag |
|---|---|---|---|
| D-70 | What a start date is | `hoa_organizations.books_start_date`: the first day of the community's books here. Opening the books sets **every** active fund's `opening_balance_date` to it, so the rule that already exists (rows dated before a fund's opening date are inside its opening) becomes one date for the community. Must be the first day of a month; the sheet suggests the first day of the fiscal year (`fiscal_year_start_month`), so January 1 for Peter's community. Null keeps today's behaviour | **Schema**, **money path** (every balance and report cuts at it) |
| D-71 | How opening cash is entered | From the bank statement for the day before, **one line per account**: ending balance, less checks not yet cleared, plus deposits not yet credited (both optional, default 0), the statement attached (PDF or photo, at least one file to open). A linked account's row is labelled from `bank_accounts` and shows, as a hint only, the feed's walk-back figure for that day (`balanceTrend`); the statement is the figure. Then **opening cash per fund**, as much as the board can say today; whatever is left is the line | **Schema** |
| D-72 | Where the line lives | **Not a fund.** `books_openings.under_review_opening`, less posted adjustments. A fund would appear in every picker (charges, expenses, schedules, transfers, owners' fund list, the pack) and could be spent from. The fund side stays in `finance_funds.opening_balance`: opening the books writes each fund's entered figure there, and a posted adjustment adds to it in the same step, so `fundBalances`, the Reports tab, rule 4 and `dueBetweenFunds` need no new input. The entered figures stay in `fund_lines` for the record. Fund openings are written by routes only: the apply removes HOA Admin's direct write, and `PATCH /api/org/funds/[id]` refuses `opening_*` once the books are open | **Schema**, **permission apply**, **money path** |
| D-73 | Opening adjustments | An `opening_adjustments` row through a `money_approvals` row of kind `opening`: asked by admin or the Treasurer office (`money:bill`), decided by the approval rule (board seats; never the requester), the accountant's document required. Kinds: `fund` (from the line into a fund, or back), `statement` (correct a mistyped statement figure; only the line moves). **Always dated the start date**; posting writes only `finance_funds.opening_balance` and the adjustment row, never a row dated after the start. A posted adjustment is never edited: a wrong one is corrected by another | **Schema**, **money path**, **Who** |
| D-74 | Who opens the books | Admin or the Treasurer office, **without an approval**: the figures are the bank's, and anything the board cannot yet place goes to the line instead of being guessed. Once open, the start date, the statement lines and the entered fund lines are fixed; every change is an adjustment (D-73). Undoing an opening is a support task (an ops script for a test community), not a screen | **Who** |
| D-75 | Rows already dated before the start | Allowed and inside the opening, as the fund rule already reads them (a December check for January dues is in the December 31 statement). **Open charges due before the start refuse the opening** (409, counted and listed): owners start at zero for the past, and a real old balance comes in as a balance brought forward. Bank feed rows dated before the start leave the unmatched count and Ready to Record, and show "Before your start date" | **Money path** |
| D-76 | Old owner balances | An `owner` adjustment, through the same approval, for one household and home: **assessments owed** and **late fees, interest and costs owed** apart, the reason and the accountant's document. Posting makes one `balance_forward` charge per non-zero part (`source: opening`, title "Balance brought forward", the reason under it, due **the day it is posted**, Operating unless the sheet names a fund, the home's `unit`). It earns no late fee ever (it is not an installment, and old fees are already in the second part); with interest on (4.9), the **assessments part only** earns interest from the day after it is posted. Dues-only autopay never pays it. An old **credit** (the owner paid ahead) posts as a credit memo held as credit (`opening_<adjustmentId>`), never counted as money in, because the money is already in the opening cash | **Schema**, **money path**. **Decided (Peter, 2026-12-12): yes, as recommended** (no late fee on a brought-forward balance) |
| D-77 | How reports and statements read before the start | Reports and the board's figures: a period that ends before the start shows no figures, only "Your books in HOA Connect start Jan 1, 2027."; a period that spans it starts on it. Owner statements and My account: a period that starts before is read from the start date with the line "Your account in HOA Connect starts Jan 1, 2027."; no year-end statement for a year before the start year | — |
| D-78 | Who sees the line | The Money hub, Payments › Reports, the funds report, the Reports CSV and the opening record show it with its amount until it is zero. Owners' fund view shows one sentence while it is not zero: "$12,400.00 of the association's opening cash is not yet assigned to a fund while the accountant confirms past years." (owners are entitled to the association's financial records, and an unexplained difference in the fund totals would otherwise look like an error) | **Decided (Peter, 2026-12-12): yes, as recommended** (owners see the amount) |
| D-79 | While QuickBooks leads (2026-12-22: `docs/plan-fund-ledger.md` supersedes this. HOA Connect keeps the books itself and QuickBooks is frozen behind `QUICKBOOKS_PUSH`.) | Opening, adjustments and brought-forward balances refuse (409 `quickbooks_leads`): QuickBooks is then the books and holds its own opening. The line is not shown. `PATCH /api/org/funds/[id]`'s `opening_*` fields gain the same lock (a gap today) | **Money path** (lead lock on fund openings) |
| D-80 | What the outside accountant gets | The `bookkeeper` grant (D-51) reads the opening record, the statements and every adjustment's document, and downloads the **Opening File**: a zip of `opening.csv` (start date, statement lines, fund lines, the line), `adjustments.csv` (every adjustment, status, amounts, year, reason, approvers, posted day), `brought-forward.csv`, and the files. Read only: the accountant sends the confirmation, the Treasurer asks the board | **Who** |

**Stops for Peter:** one — the 4.1 apply (`scripts/add-desk-fields.ts`: fields,
choices, the new collections, the data rewrite and backfill, and the permission
changes of D-23, D-34, D-47 and D-72 with the D-51 assertion). D-76 and D-78
were decided by Peter on 2026-12-12 (as recommended). D-41 was decided by Peter on 2026-12-12 (as recommended); the rest are
adopted on these recommendations unless he objects. No live-mode Stripe call anywhere in the
phase; `sync-stripe-payouts.ts` refuses a live key.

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
| `PATCH /api/org/money/collection-rules` | 4.1 (today's fields), 4.9a (the rest) | new |
| `POST /api/org/money/charges` | 4.7, 4.9b | + `unit` (required when the member owns one); `request_type` + `collection_cost` |
| `GET /api/org/receivables/aging` | 4.7 | + `?by=unit` |
| `GET /api/org/units/[id]/money` | 4.7 | new: what is owed on the home, by who it is billed to |
| `POST /api/hoa/member-units/end` | 4.7 | new: End Ownership (`end_date`); `remove.post.ts` refuses a link with money history (409, "End the ownership instead") |
| `POST /api/org/payments/record` | 4.7, 4.8 | + `unit`; `memberId` optional when `unidentified: true` |
| `POST /api/org/payments/[id]/assign` | 4.8 | new |
| `POST /api/org/bank/transactions/[id]/record-unidentified` | 4.8 | new |
| `GET /api/org/money/will-post`, `POST …/will-post/skip` | 4.9a (route), 4.9b (screen) | new |
| `GET /api/org/money/bookkeeper-pack` (`?month=`; `.zip`), `GET …/bookkeeper-pack/summary` | 4.10 | new |
| `PATCH /api/org/funds/[id]` | 4.10 | + `accounting_class` |
| `webhook.post.ts` | 2.2a or 4.8 (D-40) | `stripe_fee` from `fee_details` |
| `GET /api/org/money/opening`, `PUT …/opening` (draft), `POST …/opening/open`, `POST …/opening/files` | 4.11 | new: the opening record; save the draft (start date, statement lines, fund lines); Open the Books; upload a statement |
| `POST /api/org/money/opening/adjustments`, `POST …/adjustments/[id]/withdraw` | 4.11 | new: ask (kind `fund`, `statement` or `owner`, with the document) → `opening` approval; withdraw while waiting |
| `GET /api/org/money/opening/files/[id]`, `GET …/opening/file.zip` | 4.11 | new: a statement or document (books readers and the bookkeeper); the Opening File (D-80) |
| `POST /api/org/money/approvals/[id]/decide`, `approvals/settle.ts` | 4.11 | settle `opening` approvals: post the adjustment (`opening-post.ts`); 4.4a later moves the call into `executeApproval` |
| `PATCH /api/org/funds/[id]`, `POST /api/org/funds` | 4.11 | `opening_*` refused once the books are open (409 "Change an opening through an opening adjustment."), and while QuickBooks leads; a fund opened after the start opens at 0 on its own day |
| `GET /api/org/money/summary`, `GET /api/org/funds/report`, `GET /api/org/bank/accounts` | 4.11 | + `opening: { startDate, underReviewCents, adjustedSince }` (null without a start date) |
| `GET /api/org/money/my-account`, statements | 4.11 | periods read from the start date (D-77); `balance_forward` lines |

New pure modules: `core/shared/billing/split.ts` (4.1),
`core/shared/billing/dues-plan.ts` (4.2), `core/shared/money/desk.ts` (4.3),
`core/shared/billing/refund-lines.ts` (4.4), `core/shared/bank/payout-match.ts`,
`core/shared/billing/payout-items.ts` (4.5); additions to `engine.ts`,
`funds/assessment.ts`, `funds/balances.ts` (`isCreditMemo`), `money/summary.ts`,
`money/books-check.ts` (rules 11–19), `reporting/statement-pdf.ts`
(`buildPeriodStatementDoc`), `permissions.ts` (`money:bill`).

4.0b adds: `core/shared/reporting/ledger.ts` `agingByUnit` (4.7);
`core/shared/money/unit-money.ts` (4.7); `core/shared/money/unidentified.ts`
and `core/shared/billing/payout-clearing.ts` (4.8);
`core/shared/billing/interest.ts`, `core/shared/billing/collection-rules.ts`
(presets, `coverageLines`), additions to `engine.ts` (`greater_of`, type
exclusions), `allocate.ts` (`interest_first`) and `quote.ts` (interest to the
day) (4.9a); `core/shared/money/bookkeeper-pack.ts` (4.10).

4.0c adds: `core/shared/money/opening.ts` (4.11: `openingPlan`,
`underReview`, `adjustmentRefusal`, `broughtForwardCharges`), and
`isCreditMemo` in `funds/balances.ts` moves from 4.4a to 4.11 (an old credit
brought forward is the first credit memo the app makes).

New server utils: `opening-post.ts` (4.11: posts an approved adjustment, one
replay key per adjustment), `record-offline.ts` (4.5, extracted), `approval-execute.ts`
(4.4), `payouts.ts` (4.5), `interest-to-date.ts` (4.9a: posts the days since
the last line before a payment is priced or recorded), `bookkeeper-access.ts`
(4.10). Schema: **one script**, `scripts/add-desk-fields.ts`.

---

## 14. Tests each package needs

| Package | Tests |
|---|---|
| 4.1 | `tests/shared/billing-split.test.ts` (new): each method; rounding sums to the cent at unit, owner and fund level; `unit_rate` skip; `percent_interest` refuse; co-owner `primary` vs `ownership`; months per cadence; `LEGACY` map. `tests/shared/billing-engine.test.ts`: a two-fund group yields one charge per fund per unit with the same due day; `unit_rate` bps split. `tests/shared/funds-assessment.test.ts`: the new methods, the lost fallback. `tests/server/money-schedules-route.test.ts` (new): admin and Treasurer 200; other seat, billing manager 403; QuickBooks leads 409; closed fund 400; refusal 422 with labels; replay of `clientKey`; `wholeGroup`; read count one batch. `tests/scripts/add-desk-fields.test.ts`: dry run lists every change, second run skips all; **4.0b's fields and choices** (each row of §3.1 named); the unit backfill places a charge by the responsible owner on its due date and lists what it cannot place; `allocation_order` ends with exactly four choices; HOA Admin loses the late-fee fields and `allocation_order` and gains none of 4.9's; the Property Manager assertion stops the apply on a seeded money-read row; **4.0c's rows**: `books_start_date`, both new collections with `organization` and no policy rows (and in the export map), `money_approvals.kind` ends with `opening`, `request_type` gains `balance_forward`, HOA Admin's `finance_funds` loses `opening_*` where it had them, the Opening balances folder is made once per community and skipped on the second run. `tests/server/collection-rules-route.test.ts` (new, today's fields): admin 200, Treasurer 403, QuickBooks 409, audit line. A grep test: no `useDirectusItems("payment_schedules")` under `app/`, and `PaymentSettingsForm.vue` writes no `late_fee_*` through `useDirectusItems` |
| 4.2 | `tests/shared/dues-plan.test.ts` (new): preview = `chargesDueForPeriod` output for the same inputs; the worker dry-run JSON equals the preview (fixture). `tests/server/unit-rates-route.test.ts`. `tests/components/dues-wizard.test.ts` (new): steps gate Next; placed/unplaced remainder; percent step blocks on missing weights; Start Dues posts one group; edit opens on step 3 |
| 4.3 | `tests/shared/money-desk.test.ts` (new): stages at grace boundaries and 60; on-its-way current; Σ stages = outstanding. `tests/server/money-desk-route.test.ts`: access per role; one batch. `tests/server/money-reminders-route.test.ts`: once per day; no email counted; stamps `metadata.reminders`; QuickBooks 409. `tests/server/statements-send.test.ts`: one email per household with a PDF; >50 queued. `tests/components/collections-desk.test.ts`: phone lead, stage tabs, household sheet verbs by role, bulk bar ≤ 3 verbs, no money on a swipe. `tests/shared/books-check.test.ts`: rule 13. Update `admin-payments-phone` and `who-paid` suites |
| 4.4a | `tests/shared/refund-lines.test.ts` (new): pro-rata fee, remainder on last, full refund returns the whole fee, fee-only refund, over-refund refused. `tests/server/money-credits-route.test.ts`, `tests/server/money-refunds-route.test.ts` (new): who may ask; open approval 409; execution on approve books once (replayed decide, settle cron); Stripe called with `stripeAccount`, `refund_application_fee`, idempotency key; destination legacy adds `reverse_transfer`; failure leaves `execution.error`, retry works. `tests/server/stripe-webhook-replay.test.ts`: `charge.refunded` with metadata lines (direct, `account` set) reverses those charges only; replay books nothing; dashboard refund still fee-last; `refund.failed` re-books. `tests/shared/money-summary.test.ts` and `funds-balances.test.ts`: credit memos excluded (the predicate and its tests come from 4.11; 4.4a adds the `credit_<id>` case). Books rules 11, 12 |
| 4.4b | `tests/server/money-charges-bulk.test.ts` (new): preview = write; replay of `runKey`; co-owner split; 1000 cap; posted notices once per bill. `tests/server/money-fines.test.ts` (new): billed member rule; notice tick required; manager needs both grants; request activity line. `tests/components/charge-form.test.ts`: Several Homes; `fine-sheet`, `credit-sheet`, `refund-sheet` component tests (lines, fee share shown, totals) |
| 4.5a | `tests/server/stripe-webhook-replay.test.ts`: each `payout.*` upserts once; `paid` itemises (direct `ch_` and legacy `py_` chains) with a stubbed balance-transaction list; manual payout skips itemising. `tests/shared/payout-items.test.ts`. Books rule 14. `tests/scripts/sync-stripe-payouts.test.ts`: refuses a live key |
| 4.5b | `tests/shared/payout-match.test.ts` (new): one, several, none; business-day window; account preference. `tests/server/bank-record-payment.test.ts` (new): books like `record.post.ts` (same allocations), closed one-payment deposit, row matched, replay, unit not confirmed 409, billing manager 200, no-billing manager 403. `tests/server/bank-payout-match.test.ts`. `tests/components/bank-desk-only.test.ts`: Ready to Record and Payouts to Confirm in the phone slot |
| 4.7 | `tests/shared/unit-money.test.ts` (new): a unit's open charges grouped by who they are billed to, seller flagged by `end_date`. `tests/shared/reporting-ledger.test.ts`: `agingByUnit` totals = `delinquencyAging` totals; charges with no unit in "No home". `tests/server/member-units-end.test.ts` (new): End Ownership sets `end_date`, keeps the row, admin only; `remove` refuses a link with money history (409) and still deletes one without. `tests/shared/billing-engine.test.ts`: **a unit sold mid-month** (seller's link ends the 14th, buyer's starts the 15th): this month's charge stays the seller's unchanged; next month's goes to the buyer; no row of the seller's is rewritten. `tests/server/money-charges.test.ts`: `unit` required for an owner, must be one of the member's (current or past) units. `tests/server/record-payment.test.ts`: `unit` stored; several units → null. Books rule 15 with seeded bad rows |
| 4.8 | `tests/shared/unidentified.test.ts` (new): record → no allocations; assign → allocations in apply order dated `received_on`; second assign 409. `tests/server/payments-assign.test.ts` (new): who may (admin, `money:enter`, billing manager 200; no-billing manager, bookkeeper 403); replay of `clientKey`; QuickBooks 409. `tests/server/bank-record-unidentified.test.ts` (new): closed one-payment deposit, row matched, `unidentified` set. `tests/shared/payout-clearing.test.ts` (new): a direct charge $403.00 with Stripe's fee $3.00 and application fee $0.00 clears; with an application fee, clears only when `stripe_fee` excludes it (D-40, the bug case named); a partial refund with `refund_application_fee` in a later payout; an ACH return; a dispute; a gap of −$0.80 named. `tests/server/stripe-webhook-replay.test.ts`: `stripe_fee` from `fee_details` (direct: stripe only; destination: unchanged). Books rules 16 and 17 |
| 4.9a | `tests/shared/billing-interest.test.ts` (new): Actual/365 simple on one charge; **interest over a partial payment** (base drops on the payment's date); **a rate change** mid-month (two segments, one line, rounded once); no interest on `interest`, `late_fee`, `collection_cost`, `fine`, `other`; paid within grace → none; clearing bank payment → none; to-the-day line then the month's line never overlap. `tests/shared/billing-engine.test.ts`: **greater-of** ($25 vs 5% of $400 → $25; of $1,000 → $50; cap honoured); late fees skip `interest` and `collection_cost`. `tests/shared/funds-allocate.test.ts`: **a $100 payment against $6.58 interest, a $25 late fee and $400 dues lands $6.58, $25.00, $68.42 in that order** under `interest_first`; the three old orders unchanged. `tests/shared/collection-rules.test.ts` (new): each preset's values; `coverageLines` words. `tests/server/collection-rules-route.test.ts`: new fields; history appended once per change; rate > 18 → 422. `tests/server/will-post.test.ts` (new): **the list equals what a worker dry run for tomorrow posts** (fixture); Skip stamps the parent and the worker then skips it. `tests/server/record-payment.test.ts` and the quote tests: interest to the day posted once, then priced. Books rule 18; **rules 1–3 accept interest and collection-cost lines** |
| 4.9b | `tests/components/payment-settings.test.ts`: greater-of fields, interest switch and rate, "Apply payments to", preset sheet fills every value and all stay editable, the "check your declaration" line; `settings-boxes` still 4. `tests/components/collections-desk.test.ts`: the will-post section and Skip by role. `tests/components/charge-form.test.ts`: Collection costs type for `money:bill` only |
| 4.10 | `tests/shared/bookkeeper-pack.test.ts` (new): **a payment split across Operating and an assessment gives two income rows and one fee row**; a payout's settlement row ends at $0.00; an absorbed fee gives a negative fee row; a refund in a later payout; an unidentified check in postings and not-settled, then reclass rows the month it is assigned; credit memos absent; class names used, blank → fund name; CSV escaping (commas, quotes, leading `=`/`+`/`-`/`@` neutralised). `tests/server/bookkeeper-pack-route.test.ts` (new): admin, seats (`money:read`), bookkeeper 200; billing manager, plain manager 403; QuickBooks leads 409; one batch read. `tests/server/bookkeeper-grant.test.ts` (new): **with only `bookkeeper`, every record, remind, bill, waive, credit, refund, assign, match, skip and bank route answers 403**, and financial-reports post answers 200. Books rule 19 |
| 4.11 | `tests/shared/money-opening.test.ts` (new): `openingPlan` — statement total = Σ (ending − uncleared + in transit); the line = total − Σ fund lines, negative allowed; a start date not on the 1st refused; open charges due before the start refuse and are listed; rows dated before the start counted as inside. `adjustmentRefusal` — a `fund` adjustment larger than the line (or than the fund, going back) refused; no document refused; a second waiting one on the same fund refused. `broughtForwardCharges` — two parts make two charges due on the posting day, one part makes one, a negative makes a credit memo, never a late fee. `tests/shared/funds-balances.test.ts`: a $40,000 Reserve opening on Jan 1, a December allocation is inside it, a January one is not; `isCreditMemo` exclusions (moved from 4.4a). `tests/shared/billing-engine.test.ts`: `lateFeesToApply` skips `balance_forward`. `tests/server/money-opening-route.test.ts` (new): admin and Treasurer save and open, other seat and billing manager 403, bookkeeper reads 200 and writes 403; open writes every fund's `opening_balance`/`opening_balance_date` and `books_start_date` in one step and only once (replay); no statement 422; QuickBooks 409; one batch read. `tests/server/opening-adjustments-route.test.ts` (new): ask opens an `opening` approval; requester cannot decide; approve posts once (decide replayed, settle cron); posting changes the fund's `opening_balance` and **no row dated on or after the start** (a test reads every allocation, expense, transfer and charge before and after); reject and withdraw post nothing; an `owner` adjustment makes the charges or the credit memo with the reason. `tests/server/funds-patch.test.ts`: `opening_*` 409 once open and while QuickBooks leads; other fields still 200. `tests/server/my-account-route.test.ts` and the statement tests: a period from before the start reads from it, with the line; a `balance_forward` line shows its reason. `tests/components/opening-setup.test.ts` (new): the line updates as fund figures are typed; Open the Books disabled without a file; the phone shows the `AppDeskOnly` read view with Ask for an Adjustment. `tests/components/money-hub.test.ts`: the warning row while the line is not zero, gone at zero. Books rule 20 with seeded bad rows (a fund opening edited directly; an adjustment with no approval; an open charge due before the start) |
| 4.6 | `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm audit:all`, `check:books` on demo, demo-classic, payments-test; `check:phone --role admin,manager,board` at 375/768/1024/1440, light and dark; the security review skill over 4.4a's, 4.5a's, 4.8's and 4.10's routes, and over the `bookkeeper` grant |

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
| 1 | 4.1 | Sonnet | §2, §3 | `scripts/add-desk-fields.ts` (new, **dry run only**), `core/types/directus.ts`, `core/shared/export/collections.ts` (with 4.11's two collections), `core/shared/records/files.ts` and `org-storage.ts` (the `opening` record kind and folder, 4.11), `core/shared/billing/split.ts` (new), `engine.ts`, `funds/assessment.ts`, `fund-assessments.ts`, assessment routes and `Funds/AssessmentWizard.vue` (method names only), `scripts/billing-worker.ts`, `core/server/api/org/money/schedules/*` (new + moved GET), `permissions.ts` + `money-access.ts` (`money:bill`), `Payment/ChargeForm.vue`, `payments/index.vue` (schedule writes only), `core/server/api/org/money/collection-rules.patch.ts` (new, today's fields) and `PaymentSettingsForm.vue` (late-fee save only) | §3.4's done-when; **stop for Peter to apply** |
| 2 | 4.11 | **Opus** | §21 | `core/shared/money/opening.ts` (new), `funds/balances.ts` (`isCreditMemo`, from 4.4a), `summary.ts` (credit-memo exclusion and `opening`), `reporting/ledger.ts` (credit-memo income, the start-date cut for periods), `engine.ts` (`lateFeesToApply` skips `balance_forward`), `allocate.ts` (`chargeKindOf`: `balance_forward`), `autopay.ts` (dues scope leaves it out), `books-check.ts` (rule 20; `booksReadSpecs` reads the opening), opening routes and `opening-post.ts` (new), `money-approvals.ts`, `decide.post.ts` and `approvals/settle.ts` (kind `opening`), `funds/index.post.ts` and `funds/[id].patch.ts` (`opening_*` lock), `bank/accounts/index.get.ts` and the bank feed's unmatched count (rows before the start), `my-account.get.ts`, `statement.ts`, `statement-pdf.ts` and the year-end route (D-77), `bills.ts`/owner labels ("Balance brought forward"), `Payment/OpeningSetup.vue`, `OpeningRecord` page, `OpeningAdjustmentSheet.vue`, `BroughtForwardSheet.vue` (new), the Money hub, `FinancialsReport.vue` and the owners' fund view (the line), approvals list and review (kind `opening`) | **First after the apply**, before any other package that needs it. §21.9's done-when; walked at 375 and 1280 as admin, Treasurer seat, a board member and a seeded `bookkeeper` |
| 3 | 4.3 | Sonnet | §5 | `core/shared/money/desk.ts` (new), `summary.ts` (not the credit-memo exclusion, which is 4.4a's), desk, reminders, statements routes (new), `statement-pdf.ts`, `Payment/CollectionsDesk.vue` (new), `WhoPaid.vue`, `RemindSheet.vue`, `payments/index.vue`, `ReceivablesPage.vue` (Who Owes tab), `PaymentSettingsForm.vue` (returned-payment fee), `books-check.ts` (rule 13) | Needs no new field, so it may run while Peter applies 4.1 (it must not touch 4.1's files). §5.6's done-when; walked at 375 and 1280 as admin and billing manager |
| 4 | 4.2 | Sonnet | §4 | `core/shared/billing/dues-plan.ts` (new), unit-rates route (new), `Payment/DuesWizard.vue` (new), Recurring tab in `payments/index.vue`, the unit record's dues row | After the apply. §4.5's done-when |
| 5 | 4.4a | **Opus** | §6.3, §6.4 | `money_approvals` utils, `approval-execute.ts` (new), decide route + retry, settle cron, credits and refunds routes (new), `refund-lines.ts` (new), `webhook.post.ts` (refund booking, `refund.failed`), `allocations.ts`, `fee-booking.ts`, `summary.ts`, `funds/balances.ts`, ledger income, `books-check.ts` (rules 1, 11, 12), notices `credit_issued`, `payment_refunded` | After the apply and after 2.2a (direct charges). Credit applied and line refund (direct, test mode) leave `check:books` green |
| 6 | 4.4b | Sonnet | §6.1, §6.2 | bulk and fines routes (new), `ChargeForm.vue` (Several Homes), `Payment/FineSheet.vue`, `CreditSheet.vue`, `RefundSheet.vue` (new; call 4.4a's routes), request record ⋯ (`Requests`/`Inquiries` record), `bills.ts` label for `fine` if 2.1 has landed | §6.5's done-when |
| 7 | 4.5a | **Opus** | §7.2 | `webhook.post.ts` (payouts), `core/server/utils/payouts.ts` (new), `payout-items.ts` (new), `scripts/sync-stripe-payouts.ts` (new, test key only), `books-check.ts` (rule 14) | A test payout stored and itemised; rule 14 green |
| 8 | 4.5b | Sonnet | §7.1, §7.3 | `record-offline.ts` (extracted from `record.post.ts`), record-payment and payout-match routes (new), `payout-match.ts` (new), payouts routes (new), `admin/bank.vue` (row ⋯, the `AppDeskOnly` slot), `Receivables/PayoutsTab.vue`, payout record page/slide-over, `RecordPaymentSheet.vue` (prefill props) | §7.3's done-when |
| 9 | 4.7 | Sonnet | §17 | `core/server/api/org/money/charges/index.post.ts` (`unit`), `record-offline.ts` and `record.post.ts` (`unit`), `RecordPaymentSheet.vue` (For: home), `ChargeForm.vue` (home picker), `paymentintent.post.ts` and the worker's autopay intent (write `unit` when one home), `core/server/api/hoa/member-units/remove.post.ts`, `end.post.ts` (new), `UnitsPage.vue` (End Ownership), `reporting/ledger.ts` (`agingByUnit`), `receivables/aging.get.ts`, `unit-money.ts` (new), units `[id]/money.get.ts` (new), the unit record's money section, `Receivables` Aging switch, `books-check.ts` (rule 15) | After the apply (needs `payment_transactions.unit`) and after 4.5b (`record-offline.ts`). §17.6's done-when |
| 10 | 4.9a | **Opus** | §19 (not §19.7–19.8's screens) | `allocate.ts` (`interest_first`), `engine.ts` (`greater_of`, exclusions), `interest.ts`, `collection-rules.ts` (new), `late-fee-defaults.ts`, `quote.ts` (interest to the day), `interest-to-date.ts` (new), `record-offline.ts`, `paymentintent.post.ts` (calls it before pricing), `scripts/billing-worker.ts` (interest step, skips), `collection-rules` route (extend), `will-post` routes (new), `autopay.ts` (dues scope includes dues interest), `books-check.ts` (rule 18; rules 1–3 read the new types) | After the apply. Runs after 4.7 (both touch `record-offline.ts`). §19.9's engine done-when |
| 11 | 4.9b | Sonnet | §19.7, §19.8 | `PaymentSettingsForm.vue`, `Payment/CollectionRulesPresetSheet.vue` (new), `CollectionsDesk.vue` (will-post section), `ChargeForm.vue` (Collection costs), `bills.ts`/owner labels for `interest` and `collection_cost` if 2.1 has landed | §19.9's screen done-when |
| 12 | 4.8 | Sonnet | §18 | `record-offline.ts` (unidentified), `record.post.ts`, assign route and bank record-unidentified route (new), `unidentified.ts`, `payout-clearing.ts` (new), `RecordPaymentSheet.vue` (Not known yet; Assign mode), `Receivables` Payments filter, `admin/bank.vue` row ⋯, payout record (clearing line), `books-check.ts` (rules 16, 17), and **`webhook.post.ts` `stripeFeeOf` + `scripts/restate-stripe-fees.ts` only if 2.2a did not do D-40** | After 4.5a/4.5b and 4.9a (record-offline). §18.5's done-when |
| 13 | 4.10 | **Opus** | §20 | `bookkeeper-pack.ts` (new), pack routes (new), `bookkeeper-access.ts` (new), `grants.ts` (`bookkeeper`, preset), `financial-reports.ts` (`readsBooks`/`writes` for the grant), nav registry (`manage/bookkeeping`, Reports tab entry), `manage/bookkeeping.vue` (new), `Payment/BookkeeperPack.vue` (new), fund record (class name row), `funds/[id].patch.ts`, `books-check.ts` (rule 19) | After 4.5, 4.7, 4.8 and 4.9a (the pack reads payouts, units, unidentified rows and interest lines). §20.6's done-when |
| 14 | 4.6 | Opus | all | Review of every Phase 4 path | Browser walk as admin, Treasurer seat, a board member, manager with and without `billing`, at 375 and 1280, light and dark; plan §9 tap counts recorded (split dues: one sheet, 5 steps, preview before save; a check seen at the bank: 2 taps; who has not paid: 0 taps); findings fixed or listed in the plan |

Order notes: 4.3 runs during the apply stop (plan §7 rule 2: keep running what
does not depend on it). **4.11 is the first package once the apply is done**
(plan §13: Phase 4 runs before Phase 3 so a community can start on
January 1); if 4.3 is still running then, 4.11 waits for it, because both
touch `summary.ts`, `books-check.ts` and the Money hub page. 4.11 takes
`isCreditMemo` and its three exclusions (summary, fund balances, ledger
income) from 4.4a, which then only adds the `credit` approval and rule 11;
4.11's `opening-post.ts` is the first thing an approval executes, and 4.4a's
`approval-execute.ts` calls it for kind `opening` rather than rewriting it. 4.4a waits for Phase 2's 2.2a and 4.3 waits for 2.4's
renderer (D-26); plan §6 already runs Phase 2 first. 4.5a and 4.4a both touch
`webhook.post.ts` and `books-check.ts`: never at the same time.

4.0b's packages: 4.7, 4.9a, 4.8 all touch `record-offline.ts` and
`books-check.ts`, so they run one after another in that order. 4.9b and 4.3
both touch `CollectionsDesk.vue` and `PaymentSettingsForm.vue`: 4.9b comes
after 4.3. 4.10 is last before the review because it reads everything the
others write. 4.6's walk adds: a sale on a test unit (End Ownership, the
seller's charge stays, Ask to Move), an unnamed check recorded then
assigned, a payout that clears, the Florida condominium preset with
interest on and a partial payment, and the pack downloaded as a seeded
`bookkeeper` user who then gets 403 on Record Payment. 1.11's seed gains that
bookkeeper. 4.0c adds to the walk: the test community opened on a start date
with two statements and a line under review, one fund adjustment and one
brought-forward balance approved by two board seats, and the line's row
leaving the Money hub when it reaches zero.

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
9. **`stripe_fee` on direct charges (D-40).** 2.2a owns the webhook's booking
   on the Connect endpoint; it should store Stripe's cost alone
   (`fee_details` type `stripe_fee`, plus `tax`), keep the application fee in
   `platform_fee` only, and restate the test rows autopay has written. If it
   lands without this, 4.8 does it first. Rule 8's cap is not loosened by it.
10. **The apply order on the pay sheet (2.0b).** The pay sheet's "Pay a
    different amount" and "what this covers" read the community's
    `allocation_order`, which can now be `interest_first`: they call 4.9a's
    `coverageLines(order, charges, cents)` (pure, `collection-rules.ts`), so
    the owner sees "Interest $6.58 · Late fee $25.00 · December dues $68.42"
    in the order the books will apply it. If 2.0b's amendment names its own
    function, 4.9a uses that one instead of making a second.
11. **Interest to the day in the quote.** Phase 2's quote (`quote.ts`) prices
    ticked charges; with interest on, 4.9a's `interest-to-date.ts` posts the
    days since the last interest line before the quote is made, so the quote
    prices only posted lines and stays the one source of the amount.
    `paymentintent.post.ts` (2.2a's direct-charge path) calls it first.
12. **New charge types to the owner.** `interest` reads "Interest" and
    `collection_cost` "Collection costs" on the bill, statement and My
    account (2.1's `bills.ts` line labels, 2.4's ledger). Dues-only autopay
    includes `interest` whose parent is `monthly_dues` (as it includes dues'
    late fees) and never `collection_cost`.
13. **The unit on payments (2.7, balance as posted).** 2.0b's 2.7 reads
    balances by household; 4.7 adds `unit` to payments without changing a
    household's balance. A two-home owner's balance stays one figure.
14. **Balance lines and a start date (2.7, 4.11).** 2.7's `ownerBalance`
    reads `buildStatement` over all time. With a start date nothing changes
    in its sums: owners start at zero, and open charges before the start are
    refused (D-75), so "all time" and "since the start" give the same posted
    line. A `balance_forward` charge is an ordinary posted charge there (its
    due day is the day it posts, so it is never "not yet due"), and an old
    credit brought forward is held credit, so it lands in "Received, not yet
    applied". The line under review is never an owner figure and never
    enters the balance lines. `accruedInterestCents` (§5.7.2) counts a
    brought-forward assessments part from the day after it posts.
15. **Statements and My account (2.4).** `my-account`'s `years` start at the
    start year; a period statement from before the start is read from it
    with "Your account in HOA Connect starts Jan 1, 2027." (D-77); no
    year-end PDF for a year before the start year. A `balance_forward` line
    reads "Balance brought forward · <reason>"; the fees part reads "Balance
    brought forward, fees and interest · <reason>".
16. **Charge kind for the pay sheet (2.1, 2.0b).** `chargeKindOf` maps
    `balance_forward` to the assessment rank, and its fees part (marked by
    `metadata.part = "fees"`) to the fee rank, so "what this covers" and the
    record sheet apply a payment in the community's order. The owner label is
    "Balance brought forward"; dues-only autopay leaves both parts out.
17. **Phase 5's 5.2, opening balances per home.** 4.11 owns the type
    (`balance_forward`, `source: opening`), the two-part rule, the no-late-fee
    and interest-from-posting rule (D-76), the credit-memo path for an old
    credit, the labels, and `broughtForwardCharges` (pure). **5.2 keeps** the
    bulk path for a community switching from another system: the import
    column and the paste-in grid, many homes in one go at the start date, a
    preview that equals what is written, and one approval for the whole
    batch (5.0 decides whether a batch needs one). 5.2 calls
    `broughtForwardCharges` per row, so a home brought forward one at a time
    in 4.11 and a home imported in 5.2 read the same everywhere.
18. **The bookkeeper's pack (4.10).** Opening adjustments move no money, so
    they are never in `postings.csv`; the pack for the start month and for
    any month an adjustment posts carries `opening.csv` (the opening's
    statement lines, fund openings and the line, and the month's posted
    adjustments, with class names). A brought-forward charge, once paid,
    posts as `income` with `charge_type` `balance_forward`, so the
    accountant can clear the receivable they carried in the old books.

---

## 17. The unit is the account (package 4.7, plan §13 D)

### 17.1 What changes

Every charge and every payment says which home it is for. A sale ends the
seller's link and keeps it; the seller's rows are never rewritten; what is
unpaid stays on the home for the board to see, and whether the buyer owes it
is the board's call (D-37). The household stays the payer: a statement,
My account and the collections desk still read by household, and a two-home
owner still pays once.

### 17.2 Data

- `payment_transactions.unit` (D-36): set where the row is written —
  `record-offline.ts` (the recorder's "For" choice, else the one home of the
  lines), the pay sheet's intent (`paymentintent.post.ts`: the one home of
  the ticked charges, else null), the worker's autopay intent (same), 4.4a's
  credit memo (the household's home when it has one), 4.8's assign. The
  QuickBooks mirror leaves it null (rule 15 lists those as "from QuickBooks").
- `payment_requests.unit`: already on schedule charges, late fees and
  assessments; `POST /money/charges` gains `unit` (uuid). Required when the
  member has any owner link; must be a unit the member is or was linked to
  (else 422 "Jane Smith is not an owner of Unit 9."); the form preselects the
  responsible unit. Bulk charges and fines already carry it (§6.1, §6.2).
  Interest and collection costs (4.9) copy the parent's or ask, as above.
- Backfill in the apply (D-38).

### 17.3 A sale (End Ownership)

`POST /api/hoa/member-units/end` `{ orgId, assignmentId, endDate, clientKey }`
(admin, as Remove is today): sets `end_date` on the link; nothing else
changes. `remove.post.ts` keeps deleting a link **with no money history**
(no charge with that member and unit) and answers 409 "This owner has
charges on this home. End the ownership instead." otherwise.

The Units page's owner row ⋯ gains **End Ownership** in place of Remove when
the link has history. Sheet (medium): "Last day as owner" (`DateInput`,
default today), then the facts the server answers before the write
(`GET /api/org/units/[id]/money?member=`): "Jane Smith owes $812.00 on Unit
4B. It stays billed to Jane." and one plain line: "Whether the new owner pays
it is the board's decision, by your governing documents and state law." For a
community whose state is Florida a second line: "Florida law makes a new
owner liable with the previous owner for assessments that came due before
the sale (§ 718.116(1)(a) for condominiums, § 720.3085(2)(b) for homeowners'
associations)." **End Ownership**. The engine already bills by link dates:
the period that started before `end_date` stays the seller's; the next goes
to whoever is responsible then.

### 17.4 Money on a home

`GET /api/org/units/[id]/money` (`requireReceivablesReadFrom`; one batch) →

```ts
{ unit: { id, label };
  open: Array<{ memberId: string; name: string; current: boolean; ownerUntil: string | null;
                owedCents: number; oldestDue: string | null; charges: Array<{ id, title, due, remainingCents }> }>;
  totalCents: number; heldCreditCents: number }
```

Pure `core/shared/money/unit-money.ts` `unitMoney(unit, charges, links,
allocations, txs)`. The unit record gains a **Money on this home** section:
grouped rows per person billed ("Jane Smith · Owner until Nov 14 · $812.00",
"Sam Ortiz · Owner · $0.00"), each opening the household sheet (§5.3); a
former owner's row adds **Ask to Move to Sam Ortiz** (the existing `move`
approval, `money:enter`), which `moveRefusal` already limits to charges with
nothing paid.

Receivables › Aging gains a **By Home / By Household** switch
(`?by=unit`): `agingByUnit` in `reporting/ledger.ts` buckets each open
charge by its `unit` (no unit → "No home"), held credit by the payment's
`unit` (null → the household's responsible unit, else "No home"). Its total
equals the household aging total (rule 15).

### 17.5 What does not change

Statements, My account, the desk, reminders and autopay read by household.
The seller keeps receiving reminders for what is billed to them; their
autopay pays nothing new (nothing new is billed to them).

### 17.6 Done when (plan)

A test unit sold mid-month (End Ownership on the 14th, the buyer linked from
the 15th): the seller's December charge, its payment and its allocations are
byte-for-byte unchanged (a test reads them before and after), January bills
the buyer, the unit shows the seller's open amount; aging by home equals aging
by household in total; `check:books` green, rule 15 included.

---

## 18. Unidentified money and the payout clearing check (package 4.8, plan §13 B, C)

### 18.1 Money nobody can name (D-39)

**Record.** Two ways in:

- the record sheet: the household picker's first option is **Not known
  yet**; the lines step is hidden ("It will be split when you name who it is
  from."); method, amount, received on, reference, deposit as today →
  **Record Payment**. `POST /api/org/payments/record` with `unidentified:
  true` and no `memberId`.
- a bank inflow row with no confirmed name, desk ⋯ **Record as
  Unidentified**: `POST /api/org/bank/transactions/[id]/record-unidentified`
  `{ orgId, clientKey, method, reference? }` books like §7.1 (a closed
  one-payment deposit, the row matched), with no household.

Both write one `payment_transactions` row: `unidentified: true`, `member`
null, `method` offline, `status: succeeded`, `received_on`, `recorded_by`,
`deposit`; **no allocations**. Guards: `requireReceivablesRecordFrom` →
module → QuickBooks lock.

**Needs a name.** Receivables › Payments gains a filter chip **Needs a
name** (count), and the Collections desk's facts line adds "2 payments need a
name · $450.00" when any (tap → the list). Rows: amount, received, method,
reference, deposit.

**Assign.** A row → the record sheet in Assign mode: amount, date and method
locked; household and home chosen; lines proposed in the apply order and
editable → **Assign Payment**. `POST /api/org/payments/[id]/assign` `{ orgId,
memberId, unit?, lines?, clientKey }`: same guards; 409 if no longer
unidentified ("Pat Lee assigned this payment to Jane Smith a moment ago.");
writes the allocations through `record-offline.ts`'s booking (dated
`received_on`), sets `member`, `unit`, `unidentified: false`, `assigned_at`,
`assigned_by` in one update; a ledger line "Payment of $450.00 received Dec 3
assigned to Jane Smith by Pat Lee". Undo is the payment's Reverse (admin), as
today.

Fund balances and income leave an unidentified row out (it has no
allocation). Reports' bank-side figure shows it as "Unidentified $450.00" so
the bank and the funds still reconcile.

### 18.2 The clearing rule under D-1 (D-40)

How a direct charge books on the connected account (spec-payments-owner
§3.1): the owner pays the gross `amount` (dues plus any owner fee) to the
community's Stripe account; Stripe takes its fee and the platform's
`application_fee_amount` from that charge's balance transaction; the rest
joins the balance and leaves in a payout. A refund leaves the balance;
`refund_application_fee: true` brings the platform's fee back in proportion
(an `application_fee_refund` balance transaction); Stripe's own fee is not
returned. A bank payment that returns leaves the balance as a
`payment_failure_refund`. A dispute takes the amount and Stripe's dispute fee.

So for one payout (rule 17):

```
amount = Σ payments in it  (amount − stripe_fee − platform_fee)
       + Σ refund items      (negative)
       + Σ application-fee refunds (positive)
       + Σ returns           (negative)
       + Σ disputes and adjustments
```

checked to the cent. This holds only if `stripe_fee` is Stripe's cost alone:
on a direct charge the balance transaction's `fee` is Stripe's fee **plus**
the application fee, and `stripeFeeOf` stores the whole `fee` today
(`webhook.post.ts:876-887`), so every autopay row already written carries the
platform's fee twice over in the subtraction. The fix (D-40) reads
`fee_details` and keeps the `stripe_fee` (and `tax`) parts; a restating
script (`scripts/restate-stripe-fees.ts`, dry run default, test key only)
re-reads the balance transactions of existing rows.

Rule 14 (4.5a) checks Stripe's listing is whole; rule 17 checks our rows
say the same thing. Destination charges made before 2.2a pay out from the
platform's transfer instead; their payout items are `py_` payments whose
`amount` is the transfer, and rule 17 reads `amount − platform_fee` for them
(the platform paid Stripe's fee). Manual payouts (Phase 6) are out of rule 17
until spec-fund-routing defines their contents.

### 18.3 The screen

The payout record (§7.3) gains one line under its amount: "Adds up: $1,284.50
of payments less fees and refunds" (success dot) or "Does not add up: our
books say $1,284.50, Stripe paid $1,283.70 (−$0.80)" (warning dot) with the
rows behind it. The books panel lists failing payouts by rule 17.

### 18.4 Pure modules

`core/shared/money/unidentified.ts` (`isUnidentified`, the assign plan
reusing `allocatePayment`), `core/shared/billing/payout-clearing.ts`
(`clearPayout(payout, txs, refunds, items)` → `{ ok, expectedCents,
gapCents, rows }`), used by rule 17 and the payout record.

### 18.5 Done when (plan)

On the test community: a check recorded with **Not known yet** shows under
Needs a name with no allocation and `check:books` green; it is assigned to a
household and its lines land in apply order dated the day received. A test
payout from test card payments (direct charges) adds up; a seeded payout row
with $0.80 more than its payments is named by rule 17.

---

## 19. Late fees, interest and the apply order, by the governing documents (packages 4.9a, 4.9b; plan §13 E, Decided 12)

### 19.1 What the statutes say (read 2026-12-12)

Read from the Florida Senate's statute pages, 2026 edition
(`https://www.flsenate.gov/Laws/Statutes/2026/718.116`, `…/720.3085`); the
2025 text of every subsection below is the same. Plan §10 item 12 was
written from Peter's research; each point is checked here.

**§ 718.116(3) (condominiums):**

- Interest: assessments and installments not paid when due "bear interest at
  the rate provided in the declaration, from the due date until paid." "The
  rate may not exceed the rate allowed by law." If the declaration is silent,
  "interest accrues at the rate of 18 percent per year."
- Simple or compound: **not stated.** Nothing on interest on late fees or on
  interest.
- Late fee: "If provided by the declaration or bylaws, the association may,
  in addition to such interest, charge an administrative late fee of up to
  the greater of $25 or 5 percent of each delinquent installment for which
  the payment is late." It is "in addition to" interest; "A late fee is not
  subject to chapter 687 or s. 718.303(4)."
- Apply order: "Any payment received by an association must be applied first
  to any interest accrued by the association, then to any administrative
  late fee, then to any costs and reasonable attorney fees incurred in
  collection, and then to the delinquent assessment." This applies
  "notwithstanding s. 673.3111, any purported accord and satisfaction, or
  any restrictive endorsement, designation, or instruction placed on or
  accompanying a payment."
- On a sale, (1)(a): "a unit owner is jointly and severally liable with the
  previous owner for all unpaid assessments that came due up to the time of
  transfer of title"; (1)(c): the person acquiring title pays "within 30
  days after transfer of title."

**§ 720.3085 (homeowners' associations):**

- Interest, (3): assessments not paid when due "bear interest from the due
  date until paid at the rate provided in the declaration of covenants or
  the bylaws", which "may not exceed the rate allowed by law"; with no rate,
  "simple interest accrues at the rate of 18 percent per year."
- Simple, (3): "Notwithstanding the declaration or bylaws, compound interest
  may not accrue on assessments and installments on assessments that are not
  paid when due." Nothing on interest on late fees or on interest.
- Late fee, (3)(a): "If the declaration or bylaws so provide, the
  association may also charge an administrative late fee not to exceed the
  greater of $25 or 5 percent of the amount of each installment that is paid
  past the due date." (3)(b): "A late fee is not subject to the provisions of
  chapter 687 and is not a fine."
- Apply order, (3)(b): "applied first to any interest accrued, then to any
  administrative late fee, then to any costs and reasonable attorney fees
  incurred in collection, and then to the delinquent assessment", applying
  "notwithstanding any restrictive endorsement, designation, or instruction
  placed on or accompanying a payment."
- On a sale, (2)(b): "A parcel owner is jointly and severally liable with the
  previous parcel owner for all unpaid assessments that came due up to the
  time of transfer of title." No 30-day deadline.

**Against plan §10 item 12** (D-41, a decision for Peter):

| Plan item 12 says | The text says | Spec does |
|---|---|---|
| Interest from the due date until paid, declaration's rate or 18% | Same, both chapters | As written; the setting caps at 18% ("rate allowed by law" is not a number the app can know) |
| Interest is simple | § 720.3085(3): simple, compound forbidden. § 718.116(3): silent | Simple only, for both |
| …"on unpaid assessment amounts, not on earlier interest or late fees, unless the declaration says otherwise" | Neither statute says this, in either direction | Interest on `monthly_dues` and `assessment` only, as the cautious reading; the "unless" is dropped (the app has no compound or fee-bearing option) |
| Late fee needs the declaration or bylaws; greater of $25 or 5% of each late installment | Same, both chapters; the percent is of the **installment** | `greater_of` on the charge's `amount`, not what is left owing |
| Apply interest, late fees, costs and attorney's fees, then the assessment, whatever the check says | Same, both chapters | `interest_first` |
| "Homeowners' associations … the spec checks it separately" | § 720.3085 matches on every point above | A Florida HOA preset with the same values |

The app does not read a declaration. The presets say so and every value
stays editable.

### 19.2 Late fee: the greater of (D-42)

`late_fee_kind: "greater_of"` with `late_fee_amount` (the flat part, dollars)
and `late_fee_percent`. In `lateFeesToApply`: `feeCents = max(cents(amount),
round(charge.amount cents × percent / 100))`, then the cap as today. The
percent is of the installment (`amount`), never `amount_remaining` (§19.1).
`lateFeeSentence` gains: "The greater of $25 or 5% of the installment is
added 15 days after the due date, once." Late fees now skip parents of type
`interest` and `collection_cost` (and `late_fee`, as today).

### 19.3 Interest (D-43)

`core/shared/billing/interest.ts`:

```ts
export interface RateChange { from: string; rate: number }            // percent a year
export interface InterestBase { chargeId: string; dueDate: string; amountCents: number;
  paid: Array<{ date: string; cents: number }> }                       // allocations to the charge, by date
export function interestFor(base: InterestBase, from: string, to: string, history: RateChange[]): number;   // cents, rounded once
export function interestToPost(charges, allocations, policy, asOf, opts: { onTheirWay, skips, graceDays })
  : Array<{ key: string; parent: string; member: string; unit: string | null; from: string; to: string; cents: number }>;
```

Simple, Actual/365: for each day `d` in (`from`, `to`], add
`unpaid_d × rate_d`; the line is `round(Σ / 36500)` (cents × percent, half up),
once per line. `unpaid_d` is the charge's `amount` less what was allocated to
it on or before `d` (payments and credits applied, refunds adding back).
Interest starts the day after the due date. A charge paid in full within
grace earns none (nothing posts); once past grace, interest counts from the
day after the due date.

Posting:

- **Monthly**, worker step 2b, after late fees: for each eligible charge,
  one line for the previous month from the day after the last posted
  `period_end` (or the due date), key `interest:<charge>:<YYYY-MM>`,
  `request_type: interest`, `source: interest`, `source_id` = parent,
  `period_start`/`period_end` = the range, `due_date` = the run's day, the
  parent's `member` and `unit`, Operating (`lateFeeFundFor`), title
  "Interest on <parent title>, Dec 1–31". Inserted in batches.
- **To the day**, `core/server/utils/interest-to-date.ts`: before a quote,
  an online intent or a recorded payment for a household, post each eligible
  charge's interest from the last `period_end` to today, key
  `interest:<charge>:to:<date>`, so the money asked for is exact. The month's
  line then starts after it. Replays post nothing (dedupe key).
- Never: while a bank payment clears for the charge; while an autopay notice
  holds it; while QuickBooks leads; on a skipped period (§19.8); with
  `interest_enabled` false. Turning interest on does not post for the past:
  it counts from the day it was turned on (`interest_rate_history[0].from`).

Rate 0–18 (422 above). Each change appends `{ from: today, rate }`.

### 19.4 Apply order (D-44)

`ApplyOrder` gains `interest_first`. `applyOrderCompare("interest_first")`
ranks by type, then due date, then today's tie-break:

| Rank | Types |
|---|---|
| 1 | `interest` |
| 2 | `late_fee` |
| 3 | `collection_cost` |
| 4 | `monthly_dues`, `assessment` |
| 5 | `fine`, `other` |

Refund reversal (`allocate.ts:286`) keeps newest-first by due date. The
record sheet's proposed lines, the worker's held-credit application, autopay
and the quote all already pass `order`; they pick it up. The pay sheet's
words come from `coverageLines(order, charges, cents)` (§16 item 10).

### 19.5 Collection costs (D-45)

New charge's type list gains **Collection costs** for `money:bill`
(admin, Treasurer office); fund Operating by default; title prefilled
"Collection costs" with a description field for "Attorney's letter, Dec 3".
No late fee, no interest, never in dues-only autopay. Owner label
"Collection costs".

### 19.6 The collection-rules route (D-47)

`PATCH /api/org/money/collection-rules` `{ orgId, late_fee_enabled?,
late_fee_amount?, late_fee_kind?, late_fee_percent?, late_fee_repeat?,
late_fee_cap?, payment_grace_period_days?, interest_enabled?, interest_rate?,
allocation_order?, preset?: "fl_condo" | "fl_hoa" | null }`: admin → module →
QuickBooks lock. `preset` fills its values first and the body's own values
win. Appends `interest_rate_history` when the rate or the switch changes
(switching off appends `{ from, rate: 0 }`). One audit line listing each
change ("Interest turned on at 18% a year by Pat Lee").

Presets (`collection-rules.ts` `PRESETS`), from §19.1:

| Field | `fl_condo` | `fl_hoa` |
|---|---|---|
| `late_fee_kind` | `greater_of` | `greater_of` |
| `late_fee_amount` | 25 | 25 |
| `late_fee_percent` | 5 | 5 |
| `late_fee_repeat` | `once` | `once` |
| `late_fee_cap` | null | null |
| `interest_enabled` | true | true |
| `interest_rate` | 18 | 18 |
| `allocation_order` | `interest_first` | `interest_first` |
| `late_fee_enabled` | unchanged: the sheet asks | unchanged: the sheet asks |

Grace is left as the community set it.

### 19.7 The screens (4.9b)

**Payment settings**, the existing late-fee card renamed "Late fees and
interest" (no new card; `settings-boxes` stays 4):

- "How the fee is worked out": Flat amount / Percent of what is still owed /
  **The greater of** (two fields: "$25.00" and "5% of the installment").
- **Interest on late assessments** switch; "Rate a year" (percent, simple).
  Under it: "Simple interest from the due date until paid, on dues and
  assessments only. Never on interest, late fees or collection costs."
- **Apply payments to**: Oldest first (today's default) / Oldest first,
  fees together / Fees last / **Interest, then late fees, then collection
  costs, then assessments**. One line: "Florida requires the last order for
  condominiums and homeowners' associations."
- **Use Florida's Rules…** (a link-styled button) → sheet: Condominium /
  Homeowners' association; the values it will set (table above, as
  sentences); two ticks the treasurer must answer: "Our declaration or
  bylaws allow an administrative late fee" (on → `late_fee_enabled`) and "Our
  declaration sets its own interest rate" (on → a rate field, else 18%). The
  line: "These follow Florida Statutes § 718.116(3) or § 720.3085(3). Check
  your declaration: its rate and its rules come first." **Apply**. Every
  value stays editable afterwards.

**Fees and interest that will post** (Collections desk, below the stages;
`GET /api/org/money/will-post?orgId=` answers tomorrow's drafts from the
worker's own functions with `asOf` = tomorrow): grouped rows "Jane Smith ·
Unit 4B · Late fee $25.00 on December dues" / "Interest $6.58 on December
dues, Dec 1–31"; **Skip** per row (`money:bill`; `useConfirm` "Skip this
$25.00 late fee for Jane Smith?"). Hidden when nothing will post.

### 19.8 Skip (D-46)

`POST /api/org/money/will-post/skip` `{ orgId, parentId, kind: "late_fee" |
"interest", period }`: `requireMoneyBill` → module → QuickBooks lock; stamps
`metadata.fee_skips += { kind, period, by, at }` on the parent (one update)
and a ledger line. `lateFeesToApply` and `interestToPost` read `fee_skips`
and post nothing for that (kind, period). A skipped interest month is skipped
for good: the next line starts after it.

### 19.9 Done when (plan)

Engine (4.9a): the tests in §14 pass — greater-of; interest over a partial
payment and a rate change; a $100 payment against $6.58 interest, a $25.00
late fee and $400.00 dues lands $6.58, $25.00, $68.42; the will-post list
equals what the worker posts; `check:books` accepts interest and
collection-cost lines (rules 1–3 and 18) on the test community after a
worker run with the Florida condominium preset.

Screens (4.9b): the preset applied in the browser on the test community, at
375 and 1280; a partial payment recorded on the record sheet shows its lines
in the new order before Record Payment.

---

## 20. The bookkeeper's pack (package 4.10, plan §13 A)

### 20.1 What it is

A monthly download for the outside bookkeeper: everything that **settled**
that month (reached the bank in a payout, or went in a closed deposit), one
row per allocation, fees apart, each payout or deposit returning to zero,
plus what has not settled. Works for QuickBooks Online, QuickBooks Desktop or
anything else that imports CSV (D-49). Off while QuickBooks leads (D-52).

### 20.2 Setup: class names (D-50)

The fund record gains a grouped row **Class name in your books** ("Reserve"
/ blank → the fund's name), Edit sheet, saved through `PATCH
/api/org/funds/[id]` (`accounting_class`, ≤ 100 characters). The pack's
Setup link opens the funds list with that column shown at the desk.

### 20.3 The files

`GET /api/org/money/bookkeeper-pack?orgId=&month=YYYY-MM` → `hoa-<slug>-<YYYY-MM>-bookkeeper.zip`:

**`postings.csv`**, one row each:

| Column | Meaning |
|---|---|
| `settlement` | `po_…` or `deposit:<id>` |
| `settled_on` | payout `arrival_date` / deposit `deposit_date` |
| `kind` | `income`, `fee`, `refund`, `return`, `dispute`, `adjustment`, `unidentified`, `reclass` |
| `method` | online card / online bank / check / ach / cash / money order / wire |
| `received_on` | the payment's date |
| `household` | name |
| `unit` | label (blank: several or not known) |
| `fund`, `class` | fund name; `accounting_class` or the fund name |
| `charge` | the charge title ("December dues", "Roof assessment, 2 of 4", "Interest on …") |
| `charge_type` | `monthly_dues`, `assessment`, `late_fee`, `interest`, `collection_cost`, `fine`, `other`, `credit` (held overpayment) |
| `gross`, `fee`, `net` | dollars, 2 places; `net = gross − fee` |
| `reference` | check number, `pi_…`, `re_…` |
| `payment_id` | our transaction id, so rows of one payment group |

- `income`: one per allocation of a settled payment (gross = the
  allocation, fee 0).
- `fee`: one per online payment: gross = the owner's fee
  (`convenience_fee`, 0 if absorbed), fee = Stripe's fee + the application
  fee, class Operating. So a payment's rows net to what it put in the payout.
- `refund`/`return`: by line as booked (fund per reversed allocation),
  negative; the application-fee refund as its own `fee` row, positive.
- `dispute`/`adjustment`: the payout's items, no fund (class "Disputes").
- `unidentified`: an unnamed receipt in this settlement, fund blank, class
  "Unidentified receipts".
- `reclass`: in the month a receipt is assigned (`assigned_at`), its
  `unidentified` amount out (negative, "Unidentified receipts") and its
  allocations in, by fund; no money moves, so these rows carry no
  settlement and net to zero.

**`settlements.csv`**: one row per payout or deposit: `settlement`,
`settled_on`, `bank` (••last4), `amount`, `sum_of_rows`, `difference` —
always `0.00` (rule 19); a payout rule 17 cannot clear is listed with its gap
and the pack's read-me names it.

**`not-settled.csv`**: payments with no paid payout or closed deposit by
month end: on its way (bank payments clearing, payments in a pending
payout), failed, disputed (open), and unidentified (unassigned), each with
amount, date, household, method, why.

**`read-me.txt`**: what each file is, the suggested accounts ("Post
`income` rows to the assessment income account by class; `fee` rows: the
owner's fee to fee income, the fee column to bank charges; `unidentified` to
a suspense account until a later pack reclasses it"), the community, month,
made at, by.

CSV: UTF-8 with BOM, comma, quoted where needed; a cell starting with `=`,
`+`, `-`, `@` is prefixed with `'` (formula injection), except signed number
columns, which are numbers.

Pure `core/shared/money/bookkeeper-pack.ts` `buildPack(rows, month, opts) →
{ postings, settlements, notSettled, totals }`; the route zips. One batched
read: payouts arrived in the month, deposits closed in the month, their
transactions, allocations, charges (title, type, unit), funds, members,
units, refunds, and the month's assigned receipts.

`GET …/bookkeeper-pack/summary?orgId=&month=` answers `totals` (settled in,
by fund, fees, refunds, not settled count and sum) for the screen.

### 20.4 The screen

Admins and seats: Payments › Reports gains a **Bookkeeper's Pack** card
(month picker, the totals as an `AppFactsLine` — "Settled $12,535.00 ·
Fees $148.20 · 3 not settled $1,203.00" — each opening its rows, and
**Download**). The bookkeeper: `manage/bookkeeping` (nav "Bookkeeping"),
the same card and a link to Financial reports. On a phone the totals show
and Download is "Download on a computer" (`AppDeskOnly`, no slot).

### 20.5 The `bookkeeper` grant (D-51)

`AREAS` gains `{ key: "bookkeeper", label: "Bookkeeping exports", gate:
"core/server/utils/bookkeeper-access.ts" }`, added to `GRANTED_ON_PURPOSE`;
presets gain **Bookkeeper** ("Downloads the monthly bookkeeper's pack and
posts financial reports. Cannot record, bill or see bank settings.") with
only `bookkeeper` on. `bookkeeper-access.ts` `requirePackReader`: admin, a
`money:read` seat, or the grant. `financial-reports.ts` `reportViewerFrom`:
`readsBooks` and `writes` also true for the grant. Nothing else reads it:
every other money and bank gate stays as it is, so the grant opens nothing
else (the 4.10 grant test proves each route 403s). The 4.1 apply's assertion
keeps Directus from opening a money collection to the Property Manager role.

### 20.6 Done when (plan)

On the test community, after a test card payment of $403.00 split $320.00
Operating and $80.00 Roof assessment with a $3.00 owner fee, paid out: the
November pack's postings hold two `income` rows ($320.00, $80.00) and one
`fee` row; its payout's settlement row ends at **$0.00**; a seeded
`bookkeeper` user downloads the pack, posts a financial report, and gets 403
from Record Payment, Ask to Waive and the bank feed; `check:books` green,
rule 19 included.

---

## 21. Start date and an opening balance under review (package 4.11, Peter 2026-12-12)

### 21.1 What it is

A community whose past books are being rebuilt by an accountant wants to
keep its books here from a clean day, without waiting for the past. It picks
a **start date** (January 1, 2027 for Peter's community), enters each bank
account's balance from the statement for the day before with the statement
attached, and says how much of that cash belongs to each fund **as far as the
board can say today**. What it cannot yet split or explain stays in one line,
**Opening balance under review**, so the books balance from the first day:

```
Bank statements, Dec 31, 2026                       $152,400.00
  Operating checking ••6789   $58,210.00 − $1,410.00 checks not yet cleared
  Reserve savings ••4411      $95,600.00
Opening cash, Jan 1, 2027
  Operating                                          $40,000.00
  Reserve savings                                   $100,000.00
  Opening balance under review                       $12,400.00
                                                    ───────────
                                                    $152,400.00
```

As the accountant confirms a year, the Treasurer asks the board for an
**opening adjustment** with the accountant's document attached ("2025
reserve contributions confirmed: $8,000.00 to Reserve savings"); once
approved it moves money from the line into the fund, dated the start date.
A confirmed old owner balance is brought forward the same way, onto the
owner's account, as **Balance brought forward**. Nothing dated after the
start date is ever rewritten. Owners start at zero for the past.

### 21.2 The opening (D-70, D-71, D-72, D-75)

**Data.** `hoa_organizations.books_start_date` and one `books_openings` row
(§3.1). The fund side is today's fields: opening the books writes each active
fund's `opening_balance` (its entered figure, 0 when the board has none) and
`opening_balance_date` (= the start date) in one step. The rule every reader
already follows, "rows dated before a fund's opening date are inside its
opening" (§0, `balances.ts`, `ledger.ts`), so becomes one date for the whole
community. The line is `books_openings`, never a fund (D-72).

**Bank accounts.** The statement lines are the figure; `bank_accounts`
balances are not used for it, because they are today's (the last Plaid
sync), not the day before the start. For a linked account the line is
labelled from `bank_accounts` (name, ••mask; `bankAccountId` stored) and the
sheet shows, as a hint under the field, the feed's walk-back figure for that
day when the feed reaches it (`balanceTrend`): "Your bank feed says
$58,210.00 on Dec 31." A difference is shown, not refused. An account not
linked (or a community with no bank feed) is typed by name and last four.
After the opening, `fundVsBank`'s total row (bank accounts page, at the
desk) reads bank now − (Σ fund balances + the line), so the line is not
mistaken for missing money.

**Pure** `core/shared/money/opening.ts`:

```ts
export interface StatementLine { bankAccountId: string | null; label: string; mask: string | null;
  endingCents: number; unclearedCents: number; inTransitCents: number }
export interface OpeningInput { startDate: string; statementLines: StatementLine[];
  fundLines: Array<{ fundId: string; cents: number }>; fileIds: string[] }
export function openingPlan(input: OpeningInput, rows: { funds; charges; allocations; expenses; transfers }):
  { statementTotalCents: number; underReviewCents: number;
    fundOpenings: Array<{ fundId: string; cents: number; date: string }>;   // every active fund
    inside: { payments: number; expenses: number; transfers: number };        // rows dated before: inside the opening
    refusals: Array<{ reason: "not_first_of_month" | "no_statement" | "charges_before_start" | "unknown_fund" | "closed_fund"; ids?: string[] }> };
export function underReview(opening, adjustments): number;   // cents now: as opened − Σ posted fund + Σ posted statement
export function availableToMove(opening, adjustments): number; // underReview − Σ waiting fund adjustments that draw on it
export function fundOpeningNow(fundId, opening, adjustments): number; // entered + Σ posted fund adjustments
```

Statement total = Σ (ending − uncleared + in transit). The line = total −
Σ fund lines; it may be negative (the board put more in funds than the bank
held), and the sheet says so: "The funds add up to $1,200.00 more than the
bank statements." Open charges due before the start refuse the opening
(D-75); payments, expenses and transfers dated before it are counted and
said ("2 payments and 5 expenses dated before Jan 1 are inside the opening
cash"), since they are in the statement already.

**Routes** (`core/server/api/org/money/opening/`, one batched read each):

| Route | Who | Does |
|---|---|---|
| `GET /opening?orgId=` | admin, `money:read` seats, the `bookkeeper` grant | The record: start date, state, statement lines and total, fund lines with names and each fund's opening now, the line now and available, files, adjustments (waiting and posted, with approvers), brought-forward balances, the `inside` counts and the feed hints |
| `PUT /opening` `{ orgId, startDate, statementLines, fundLines, fileIds, note }` | admin, Treasurer (`money:bill`) | Saves the draft (409 once open). Answers `openingPlan`, so the sheet's figures are the server's |
| `POST /opening/files` (multipart) | admin, Treasurer | `storeRecordUpload` kind `opening` (Records › Opening balances, mark `record-opening`, PDF or photo, 4 MB) → `{ fileId }`. Also used for an adjustment's document |
| `POST /opening/open` `{ orgId, clientKey }` | admin, Treasurer | Refusals as 409/422; then, in this order: every active fund's `opening_balance`/`opening_balance_date` (one `updateItems`), the `books_openings` row (`state: open`, totals, `opened_at/by`), and **last** `hoa_organizations.books_start_date`, which is the mark that the books are open. Each write sets a value, so a replay of `clientKey` after a partial failure finishes it. One audit line "Books opened on Jan 1, 2027 at $152,400.00; $12,400.00 under review" |
| `GET /opening/files/[id]` | as `GET /opening` | The file, only if a `books_openings` or `opening_adjustments` row of the community names it |
| `GET /opening/file.zip` | as `GET /opening` | The Opening File (D-80) |

Guards, in order: role → `requireAnyModule(payments, funds)` →
`requireNoAccountingLead` (writes; D-79). Demo communities: read only.

### 21.3 Fund openings are locked once the books are open

`PATCH /api/org/funds/[id]` refuses `opening_balance` and
`opening_balance_date` once `books_start_date` is set (409 "Change an
opening through an opening adjustment."), and while QuickBooks leads (D-79;
today it has no lead check). Other fields are unchanged. `POST
/api/org/funds` after the start date opens a fund at 0 dated the day it is
made (a later opening figure, if the accountant finds one, is a `fund`
adjustment). Assessment funds already open at 0 (`assessments/index.post.ts`).
The apply removes HOA Admin's direct write on both fields (§3.1).

### 21.4 Opening adjustments (D-73)

From the opening record: **Ask for an Adjustment** (admin, Treasurer). A
medium sheet:

- **Kind**: "Move to a fund" (default) or "Correct the bank statement".
- Move: the fund, the amount, direction ("From under review into Reserve
  savings" / "From Reserve savings back to under review"), the year
  confirmed (optional), the reason (required), the accountant's document
  (required). The sheet shows the line before and after.
- Correct: the statement line, the corrected figure, reason, document; the
  difference goes to the line.
- **Ask the Board**.

`POST /api/org/money/opening/adjustments` `{ orgId, clientKey, kind, fundId?,
amount, year?, reason, documentId }` (owner kind in §21.5). Guards:
`money:bill` → module → QuickBooks → books open (409 "Open the books
first.") → `adjustmentRefusal`: into a fund ≤ `availableToMove` (422 "Only
$12,400.00 is under review."); back to the line ≤ that fund's opening now; a
closed fund refused; no document 422; a second waiting adjustment on the
same fund 409. Writes the `opening_adjustments` row and opens a
`money_approvals` row (`kind: opening`, `opening_adjustment`, `amount`,
`reason`, `requested_by`) with `openApproval`; approvers told
(`notifyApprovers`). Replay of `clientKey` answers the first.

The approval reads in the queue as "Move $8,000.00 from the opening under
review to Reserve savings (2025, confirmed by the accountant)" with the
document one tap away (`money-approvals.ts` gains `openingSubject` and
`openingPhrase` in `ledger/entries.ts`). The rule and the deciders are the
rule's (board seats; the requester never decides).

**Posting** (`core/server/utils/opening-post.ts`, called by `decide.post.ts`
when an `opening` approval becomes approved and by the daily settle, which
finds approved ones not yet posted): read the adjustment (only
`proposed`); mark it `posted` with `posted_at`; then **recompute and set**
the fund's `opening_balance` = `fundOpeningNow` (a set, not an add, so a
retry cannot add twice; the settle re-sets it if the second write failed).
A `statement` adjustment writes only its own row (the line is derived). One
audit line. Nothing dated on or after the start is read for writing, let
alone changed. Rejected: the adjustment becomes `rejected`. **Withdraw**
(the requester or an admin, while waiting) sets `withdrawn` and closes the
approval as superseded.

A posted adjustment is never edited or deleted; a wrong one is answered by
another in the other direction. Reports already posted to the board (the
uploaded PDFs, §0) keep their figures; the computed Reports tab shows each
fund's opening now, with one line under the funds table "Openings adjusted
since Jan 1: +$8,000.00 Reserve savings (Mar 4), +$4,400.00 Operating
(Jun 2)", each opening its adjustment.

### 21.5 Old owner balances: Balance brought forward (D-76)

From the opening record, a member's money tab or the household sheet:
**Bring Forward a Balance** (admin, Treasurer). Sheet: the household and the
home (`unit`, required when the member owns one, as 4.7's charges), **Assessments
owed** and **Late fees, interest and costs owed** (either may be 0; a credit
is entered as a negative assessments amount with the switch "They paid
ahead"), the fund (Operating by default; a special assessment's fund when
the accountant says so), the year, the reason (required, shown to the
owner), the accountant's document. **Ask the Board**. Same route with `kind:
owner`, `memberId`, `unitId`, `amount`, `feesAmount`, `fundId`. It does not
touch the line: an owner's old balance is money owed, not cash.

On approval, `opening-post.ts` writes, before marking the adjustment posted:

- an assessments part > 0: one `payment_requests` row, `request_type:
  balance_forward`, `source: opening`, `source_id` = the adjustment,
  `title` "Balance brought forward", `description` = the reason, `amount`,
  `due_date` = **the day it is posted** (community calendar), `fund`,
  `member`, `unit`, `dedupe_key: opening:<id>:assessments`,
  `metadata.part = "assessments"`;
- a fees part > 0: the same with title "Balance brought forward, fees and
  interest", `metadata.part = "fees"`, `dedupe_key: opening:<id>:fees`;
- a credit (assessments < 0): one `payment_transactions` row, `method:
  credit_memo`, `status: succeeded`, `stripe_payment_intent_id:
  opening_<id>`, `member`, `unit`, `notes` = the reason, and one `credit`
  allocation (held in Operating, as `allocate.ts` holds credit), applied by
  the worker's next run in the apply order. `isCreditMemo` (moved here from
  4.4a, D-28) keeps it out of collected money, fund income and Reports
  income: the cash is already in the opening.

`posted_rows` records the ids; the dedupe keys and the unique intent id
make a retry write nothing new. Charge-posted notices (2.5) go to the owner
for the charges: "A balance brought forward of $640.00 was added to your
account: unpaid 2025 assessments, confirmed by the association's
accountant."

**Fees and interest (ties to 4.9).** The due date is the posting day, so
nothing can be counted from before it. `lateFeesToApply` skips
`balance_forward` (it is not an installment, and old fees are already in the
fees part). With interest on, 4.9a's `interestToPost` treats the
**assessments part** like an `assessment` (simple, from the day after its
due date, which is the day after posting) and never the fees part; rule 18
gains "no interest on a `balance_forward` fees part, none before its due
date". Before 4.9a lands, no interest exists, so nothing more is needed in
4.11 beyond the late-fee skip. Dues-only autopay never pays either part;
"everything" does. `chargeKindOf` ranks the assessments part with
assessments and the fees part with fees, so `interest_first` applies a
payment to the fees part before the assessments part.

**What stays in 5.2** (§16 item 17): bringing many homes forward at once from
an import when a community switches systems. 4.11 is one home at a time, for
balances an accountant confirms after the start.

### 21.6 Where the line shows, and the books check

| Where | What |
|---|---|
| Money hub (`admin/payments`) | While the line is not zero: a warning row (`AppStatusDot` warning) "Opening balance under review $4,400.00 · since Jan 1" under the facts line on a phone and beside the stat band at the desk; tap → the opening record. `summary` answers `opening: { startDate, underReviewCents, adjustedSince }` |
| Payments › Reports (`FinancialsReport.vue`) and `GET /api/org/funds/report` | The per-fund table gains a last row **Opening balance under review** (opening column = the line; no activity), and the all-funds total adds it, so the total opening equals the bank statements. The CSV's first rows are each fund's opening and the line. The "Openings adjusted since" line (§21.4) |
| Statements to the board | The computed reports above are what the board reads and exports; the uploaded board reports (Financial reports) are the board's own PDFs and change nothing here. The bookkeeper's pack carries `opening.csv` (§16 item 18) |
| Bank accounts page | `fundVsBank`'s total row subtracts the line (§21.2) |
| Owners' fund view (`/[slug]/payments`, `GET /api/org/funds` owner view) | One sentence under the fund list while the line is not zero (D-78); the line is never an owner's figure |
| Opening record | Everything: statements, fund openings now, the line, every adjustment |

**Books check (rule 20, §11).** `booksReadSpecs` gains `org.books_start_date`,
the `books_openings` row, posted and waiting `opening_adjustments`, and
`opening` approvals. The rule proves, to the cent, that **opening cash by
fund plus the line equals the bank statements** (corrected by any posted
statement adjustment), that each fund's opening is its entered figure plus
its posted adjustments (so a direct edit is caught), that every posted
adjustment was approved and has its document, and that no open charge is due
before the start except a brought-forward balance. Rule 4 holds unchanged
with the line out of the funds, because both of its readings read the same
`opening_balance` (§11 note). With no start date the rule reports "not
used" and passes.

### 21.7 How things read before the start date, and while the line is not zero

- **Reports** (Payments › Reports, funds report, CSV): a period that ends
  before the start shows only "Your books in HOA Connect start Jan 1,
  2027." (no figures); a period that spans it starts on it, its opening the
  funds' openings now plus the line. The year picker starts at the start's
  fiscal year. While the line is not zero, every report shows its row and
  the total includes it; when it reaches zero the row goes and the opening
  record says "Every opening dollar is in a fund."
- **Owner statement and My account** (2.4): `years` start at the start year;
  a period from before the start is read from it, with the line "Your account
  in HOA Connect starts Jan 1, 2027."; no year-end statement for an earlier
  year; the foot's "Opening balance Jan 1 $0.00" stays (owners start at
  zero). A brought-forward line reads "Balance brought forward · Unpaid 2025
  assessments" on the day it posted.
- **Owner balance lines** (2.7): unchanged sums (§16 item 14). A
  brought-forward balance is part of "Posted balance" from the day it posts;
  an old credit is in "Received, not yet applied". The line under review
  never appears to an owner as their money.
- **Collections desk** (4.3): a brought-forward balance ages from its due
  date (the posting day), so a 2025 debt starts current, not in "60+
  days": aging measures time since the association asked, and the
  statement names the year.
- **Bank feed**: rows dated before the start show "Before your start date",
  are left out of the unmatched count and Ready to Record, and can still be
  matched to an expense or deposit dated before the start (the checks not
  yet cleared clear in January this way).

### 21.8 Tests

See §14 (4.11 row) and rule 20.

### 21.9 Done when (plan)

On the test community, with fixtures shaped like the example in §21.1: the
opening saved and opened with two statement lines (one with checks not yet
cleared) and a statement file; **opening cash by fund plus the line equals
the statements' total**; a $8,000.00 adjustment to Reserve savings asked by
the Treasurer seat and approved by two board seats moves money from the line
to the fund (the fund's opening $108,000.00, the line $4,400.00), every row
dated on or after the start reads byte-for-byte the same before and after,
and `check:books` stays green with rule 20 included; a brought-forward
balance of $640.00 plus $75.00 in fees, posted on March 4, shows on the
owner's My account and statement, ages from March 4, and **earns no late
fee** after a worker run past grace (and, with 4.9a's interest on, earns
interest on $640.00 only from March 5); a direct edit of a fund's opening is
refused by the route and named by rule 20 when seeded; the line's row leaves
the Money hub when a second adjustment brings it to zero. Walked at 375 and
1280 as admin, the Treasurer seat, a board member and a seeded `bookkeeper`
(reads, downloads the Opening File, 403 on Ask for an Adjustment).
