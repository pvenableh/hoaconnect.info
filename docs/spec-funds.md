# Spec — Funds and allocation (Phase 1)

Plan: `docs/plan-funds-and-ar.md` §0–§3, §8, §9 Phase 1, §10. Written 2026-12-04 from branch `claude/funds-ar-b51a1f` at `6e0c2443` (descends from the plan's `ca57a47d`). Every organization on the instance is test data: no migration or backfill.

> Fund tagging, not fund accounting. A fund balance is opening balance + money in − money out ± transfers, summed from rows that already exist. Nothing here needs a debit and a credit to be right.

This spec's build order replaces the Phase 1 table in plan §9. Nothing is built until the operator answers "Questions" and the answers are recorded under "Decided".

## 1. Plan §1 re-checked

Confirmed: Nuxt 4.7, `@directus/sdk` 27, Vitest 5, Stripe 20, Node 24 (`package.json`); `payment_plans` absent; no Plaid, QuickBooks, budgets or `hoa_financial_reports`; `billing` grant `gate: null` (`core/shared/transition/grants.ts:79`); one org-wide opening balance (`core/types/directus.ts`, `HoaOrganization.opening_balance(_date)`). Wrong or out of date:

1. **The split already happens; only its record is missing.** The webhook credits every id in `metadata.charge_ids`, oldest due first (`core/server/api/stripe/webhook.post.ts:276-282`, `:846-871`), and a refund unwinds newest due first (`:439-441`, `:884-911`). What is missing is a persisted allocation: the transaction's `payment_request` names only the first charge (`:234`, `:262`), and the split survives only as `amount_paid` on each charge.
2. **Overpayment is not a credit.** The leftover goes onto the last charge (`webhook.post.ts:864`), pushing its `amount_paid` above `amount`.
3. **Other gaps in the same handler.** `chargesOldestDueFirst` reads charges by id with no organization filter (`:815-822`). The failed/canceled handler ignores `charge_ids` (`:316-339`, harmless: no money moves).
4. **A second reader of `charge_ids`.** `paymentsCovering` (`core/shared/billing/charge-detail.ts:83-130`) rebuilds "which payments cover this charge" from metadata for `core/server/api/org/money/my-charges/[id].get.ts`. `parseChargeIds` exists twice (`webhook.post.ts:792`, `charge-detail.ts:83`). Both move to allocations.
5. **Reports read charges, not payments.** Income is `amount_paid` dated by `paid_at` (`core/shared/reporting/ledger.ts:266-281`). `paid_at` is set only on full payment and cleared otherwise (`webhook.post.ts:931`), so partial payments never show as income, a charge paid over months lands on its last day, and a refund erases the income. Money out is filtered by the caller with `isCountedExpense` (`app/pages/[slug]/admin/payments/index.vue:80`), which counts `submitted` and `approved`, not only `paid` (`core/shared/expenses/expense-writes.ts:158`).
6. **More opening-balance readers** than the plan names: `app/pages/[slug]/admin/payments/index.vue:86-96`, `app/components/Settings/PaymentSettingsForm.vue:245`, `core/server/utils/director-intel.ts:81` (Board Room briefing), `core/shared/demo/seed.ts:833-837`.
7. **Charges and schedules have no write route.** `app/components/Payment/ChargeForm.vue:20-21,55,68` creates them through the Directus SDK; the HOA Admin policy has full access to `payment_requests`, `payment_schedules` and `payment_transactions` (`scripts/setup-directus-permissions.ts:292-312`). Generated charges come from `scripts/billing-worker.ts:264-276`, late fees from `:315-328`. Expenses do have routes (`core/server/api/org/expenses/`).
8. **`record.post.ts` confirmed** (admin only `:38-44`, full remaining `:88-90`, `manual_<chargeId>` `:108`, `:140`). The uniqueness of `stripe_payment_intent_id` is documented (`docs/DIRECTUS_PAYMENT_COLLECTIONS.md:28`), not in any script; step 1 checks the instance. The demo seed writes the same `manual_` ids (`core/shared/demo/receipts.ts:82`).
9. **Owner balance** is per member, from `amount_remaining` only (`core/shared/money/member-balance.ts:14-24`): no unit, fund or credit. `OPEN_CHARGE_STATUSES` is duplicated in `core/shared/money/charge-corrections.ts:15`.
10. **Ledger visibility** is set per event in `core/shared/ledger/events.ts` (`defaultVisibility`, `defaultVisibilityFor` `:436`) and widened by some writers; `visibility.ts` only maps viewers to tiers (`:80-83`). Plan §8's standing constraint should say `events.ts`.
11. **Who handles money today.** `money:read` is admin and board seats only (`core/server/utils/money-access.ts:16-26`); `money:enter` adds a manager with the `projects` grant (`core/server/utils/role-context.ts:276`). A manager can enter an expense but cannot read the books.
12. **Approvals have four kinds** (`spend | void | waive | move`, `core/types/directus.ts:2770`, `core/server/utils/money-approvals.ts:45`) and a `proposed` JSON. A transfer is a fifth kind, not a new flow.
13. **Assessment splitting exists but is private.** `splitCents` and `responsibleLink` (`core/shared/billing/engine.ts:340-365`) do ownership-% and owner selection; export them rather than copy.
14. **Workspace.** This plan runs on `claude/funds-ar-b51a1f`, not `funds-ar`. Connections step 1 has landed; `requireModule` has not (no file in `core/server/utils/`). Phase 1 needs no module check.

## 2. Records

`scripts/create-funds-collections.ts`, `pnpm create:funds`, idempotent, `--dry-run`, in the house style of `scripts/create-connections-collections.ts`. New collections have no policy entry (permission level none); every read and write is a route on the app token. Admin's existing full access covers the new `fund` field on `payment_requests` and `payment_schedules`.

**`finance_funds`**

| Field | Type | Null / default | Notes |
|---|---|---|---|
| `organization` | M2O, CASCADE | required | |
| `name` | string ≤ 80 | required | Unique per org among `active` |
| `kind` | operating · reserve · special_assessment · other | required | Exactly one `operating` per org |
| `status` | active · closed | `active` | Closed: no new charges, schedules or expenses |
| `opening_balance` | decimal(12,2) | 0 | May be negative |
| `opening_balance_date` | date | null | Rows dated before it are inside the balance |
| `owner_visible` | boolean | by kind (Q1) | |
| `purpose` | text | null | Owner-facing sentence |
| `target_amount` | decimal(12,2) | null | Reserve goal or assessment total |
| `project` | M2O `hoa_projects`, SET NULL | null | |
| `sort` | integer | null | |
| `closed_at` · `closed_by` | timestamp · user | null | |
| `user_created` · `date_created` · `user_updated` · `date_updated` | | | Author set in a second write |

**`fund` (M2O `finance_funds`, SET NULL, nullable)** on `payment_requests`, `payment_schedules`, `payment_expenses`. Null reads as the org's operating fund everywhere (`resolveFund`, below).

**`payment_allocations`** (append-only; a correction is a new row)

| Field | Type | Null / default | Notes |
|---|---|---|---|
| `organization` | M2O, CASCADE | required | |
| `transaction` | M2O `payment_transactions`, CASCADE | required | |
| `payment_request` | M2O `payment_requests`, SET NULL | null | Null for `credit` rows |
| `fund` | M2O `finance_funds`, RESTRICT | required | Resolved at write time, never null |
| `member` | M2O `hoa_members`, SET NULL | null | Denormalized, for credits and statements |
| `kind` | payment · credit · credit_applied · refund | required | Q3 |
| `amount` | decimal(12,2) | required | Negative for `refund` and for the credit side of `credit_applied` |
| `date` | date | required | The transaction's date (refund: the refund's date) |
| `refund_ref` | string ≤ 80 | null | Refund rows: the Stripe charge id and refunded-to-date amount |
| `date_created` | timestamp | | |

Unique key for replay safety: a `payment` row per (`transaction`, `payment_request`); refund rows are unique per (`refund_ref`, `payment_request`), the delta coming from `planChargeRefund`. Invariant: for each transaction, Σ allocations = transaction amount − refunded amount.

**`fund_transfers`**

| Field | Type | Null / default | Notes |
|---|---|---|---|
| `organization` | M2O, CASCADE | required | |
| `from_fund` · `to_fund` | M2O `finance_funds`, RESTRICT | required | Different, same org |
| `amount` | decimal(12,2) | required | > 0 |
| `date` | date | null | Set when done |
| `reason` | text | required | |
| `status` | proposed · approved · rejected · done · void | `proposed` | |
| `approval` | M2O `money_approvals` | null | |
| `reference` | string ≤ 80 | null | Bank reference when done |
| `proposed_by` · `done_by` | user | null | |
| `date_created` · `date_updated` | | | |

**`money_approvals`**: `kind` gains `transfer`; new field `transfer` (M2O `fund_transfers`, nullable).

**`hoa_organizations`**: `allocation_order` (string, default `due_date_then_type`, Q2). `opening_balance(_date)` dropped 2026-12-06 on the operator's word (Q10); every reader uses the Operating fund.

**Seeds.** The script creates Operating (`owner_visible` true) and Reserve for each org that lacks them and copies the org's `opening_balance(_date)` onto Operating. `ensureFunds(orgId)` in `core/server/utils/funds.ts` does the same lazily for orgs created later (one read, two creates at most). The demo seed (`core/shared/demo/seed.ts`) adds funds, fund-tagged charges, allocations and one transfer.

**Export map** (`core/shared/export/collections.ts`): `finance_funds`, `fund_transfers` and `payment_allocations` direct, `BOTH` tiers, beside the `payment_*` family (a successor manager needs them; allocations name households as transactions already do).

**Community Ledger** (`core/shared/ledger/events.ts` keys with `defaultVisibility`, builders in `entries.ts`):

| Event | Visibility | Summary |
|---|---|---|
| `fund_opened` | owners if `owner_visible`, else board | "The board opened the Roof Reserve fund: {purpose}." |
| `fund_closed` | as above | "The Pool Assessment fund was closed with $0.00 left." |
| `fund_transfer_done` | owners if both funds are owner-visible, else board (Q1) | "$5,000.00 moved from Operating to Reserve: {reason}. Approved by …" |
| `special_assessment_published` | owners | "A $40,000.00 special assessment for {purpose}, $400.00 per unit, due {date}." Never names a household |
| `payment_recorded` (exists) | board | Payload adds `allocations: [{ fund, amount }]` and `credit` |
| `money_decision` (exists) | board | Covers `transfer` decisions unchanged |

## 3. Who sees what

| Record / action | Owner | Board seat | Manager | Admin |
|---|---|---|---|---|
| Funds list: name, kind, purpose, balance, target, progress | `owner_visible` funds | all | with `money:enter`: names only (for pickers) | all |
| Fund detail rows (in, out, transfers) | Q1 | all | — | all |
| Create, edit, close a fund; opening balance | — | — | — | yes |
| Special assessment wizard: preview, publish | — | — | — | yes (Q8) |
| Fund on a charge or schedule | sees it on own charges | reads | — | sets |
| Fund on an expense | — | sets (`money:enter`) | sets (`money:enter`) | sets |
| Allocations | own, on own statement and receipt | all | — | all |
| Propose a transfer | — | `money:enter` | `money:enter` | yes |
| Approve a transfer | — | the approval rule | — | only as a seat |
| Record a transfer done | — | `money:enter`, approved only | `money:enter` | yes |
| "Operating owes Reserve" | — | yes | — | yes |

The `billing` grant stays ungated in Phase 1; Phase 3 wires it.

## 4. Routes

All under `core/server/api/org/`, `orgId` in query or body, every read through the org filter, ledger written by the route.

| Route | Gate | Does |
|---|---|---|
| `GET funds` | member | Calls `ensureFunds`. Shapes by caller: owner view (owner-visible, totals) or books view (every fund, `fundBalances`, `dueToFunds`) |
| `POST funds` · `PATCH funds/[id]` | admin | Create; rename, purpose, target, project, visibility, opening balance; `status: closed` (refused while open charges remain; writes `fund_closed`) |
| `GET funds/[id]` | member (Q1) / `money:read` | Balance breakdown and rows, paged |
| `POST funds/assessments/preview` | admin | `planAssessment` output: per-unit, per-member amounts, installments, total check. No write |
| `POST funds/assessments` | admin | Creates the fund (if new), the charges (`request_type: assessment`, `source: manual`, `fund`), `special_assessment_published`. Idempotent on a client key |
| `GET funds/transfers` · `POST funds/transfers` | `money:read` · `money:enter` | List; propose (opens a `transfer` approval through `core/server/utils/money-approvals.ts`) |
| `POST funds/transfers/[id]/done` | `money:enter` | Approved only: date, reference; writes `fund_transfer_done` |
| `POST funds/transfers/[id]/void` | `money:enter` | Proposed with no decisions: voids at once |
| `POST money/approvals/[id]/decide` (exists) | the rule | Handles `transfer`: approved → transfer `approved`; rejected → `rejected` |
| `POST money/charges` (new, Q7) | admin | One charge with `fund`; refuses a closed or foreign fund. `ChargeForm.vue` switches to it |
| `POST` · `PATCH expenses` (exist) | `money:enter` | Accept `fund`; refuse closed or foreign |
| `GET money/my-charges/[id]` (exists) | member | Payments from allocations, not metadata; fund name per charge |
| `POST payments/record` (exists) | admin | Phase 1 only adds allocations and credit (Q5); the rewrite stays P3.1 |
| `POST stripe/webhook` (exists) | Stripe | Writes allocations on success and refund (§5) |

`core/server/utils/funds.ts`: `ensureFunds(orgId)`, `resolveFund(orgId, fundId | null)` (operating when null; 400 if closed or foreign), `readFundRows(orgId, range)` (one `readItemsBatch`: funds, allocations, paid expenses, done transfers — four collections, one round trip).

## 5. Pure modules (`core/shared/funds/`)

Money in cents inside; dollars at the edges (`cents`, `fromCents` from `core/shared/money/charge-corrections.ts`).

- `allocate.ts`
  - `type ApplyOrder = "due_date_then_type" | "due_date_only" | "fees_last"`
  - `allocatePayment(input: { amountCents: number; charges: AllocCharge[]; order: ApplyOrder; operatingFundId: string }): { lines: AllocLine[]; creditCents: number }` — `AllocCharge = { id, fundId: string | null, remainingCents, dueDate, requestType, createdAt }`. Oldest due first; within a date, assessments and dues before late fees; a charge takes at most its remaining; the rest is credit.
  - `applyCredit(creditCents: number, charges: AllocCharge[], order): AllocLine[]` — for `credit_applied`.
  - `reverseAllocations(refundCents: number, lines: StoredAlloc[]): AllocLine[]` — newest due first, each line gives back at most what it holds, credit first (Q11).
  - `chargeUpdates(lines: AllocLine[], charges): Array<{ id; amount_paid; amount_remaining; status }>` — so the webhook and `record.post.ts` stop computing it themselves (uses `requestStatusAfter`).
- `balances.ts`
  - `fundBalances(input: { funds: FundRow[]; allocations: AllocRow[]; expenses: ExpenseRow[]; transfers: TransferRow[]; asOf?: string }): FundBalance[]` — `{ fundId, opening, moneyIn, moneyOut, transfersIn, transfersOut, balance, target, progress }`. Rows before a fund's `opening_balance_date` are skipped; expenses count when `paid` (Q6).
  - `dueToFunds(input: { allocations; transfers; operatingFundId }): Array<{ from; to; amountCents }>` — money received for another fund (all landing in the operating account, Q9) less done transfers between the two.
  - `unappliedCredit(allocations): Map<memberId, cents>`.
- `assessment.ts`
  - `planAssessment(input: { totalCents: number; method: "equal" | "per_unit_rate" | "ownership_pct"; units: AssessUnit[]; installments: Array<{ dueDate: string; share: number }> }): { charges: AssessChargeDraft[]; perUnit: Array<{ unitId; cents }>; totalCents }` — reuses exported `splitCents` / `responsibleLink` from `core/shared/billing/engine.ts`; shares sum to the total to the cent; installments sum to each unit's share.
- `core/shared/money/member-balance.ts` gains `creditByMember(allocations)` and `withBalances` subtracts unapplied credit (owner balance may read negative as "Credit $X").

## 6. Pages and components

No file under `app/components/ui` changes. All new components wrap shadcn.

- **Setup › Funds** (`app/pages/[slug]/admin/settings/funds.vue`, admin; nav entry in `core/shared/nav/registry.ts`, Setup section): list with balance and status; add/edit sheet (`app/components/Funds/FundSheet.vue`); close with confirm. The opening balance moves here from `PaymentSettingsForm.vue`.
- **Fund picker** (`app/components/Funds/FundPicker.vue`): on `ChargeForm.vue` (charge and schedule) and the expense form. Hidden when the org has one active fund; defaults to Operating.
- **Special assessment wizard** (`app/components/Funds/AssessmentWizard.vue`, from Setup › Funds and the Money hub): purpose and total → split method with the per-unit preview → one date or installments → optional project → review and publish.
- **Money hub**: `FinancialsReport.vue` gains a fund filter and a per-fund balance table; "Operating owes Reserve $X" with "Propose transfer"; a Transfers list beside Approvals.
- **Owner**: a "Community funds" card on `app/pages/[slug]/payments/index.vue` (owner-visible funds, balance, target progress); charges grouped by fund with subtotals; the charge page and receipt (`payments/[id].vue`) show the fund split of each payment and any credit.
- **PDF** (`core/shared/reporting/report-pdf.ts`): per-fund section after the summary.

## 7. Tests

- `tests/shared/funds-allocate.test.ts`: exact, partial, mixed funds, overpayment to credit, each apply order, same due date ordering, credit applied later, refund reversal (full, partial, credit first), rounding to the cent (thirds), no charges at all.
- `tests/shared/funds-balances.test.ts`: opening balance and its date, paid-only expenses, transfers both ways, closed funds, null fund as operating, `dueToFunds` netting, unapplied credit.
- `tests/shared/funds-assessment.test.ts`: three methods, missing ownership % falls back to equal, installments, cent remainders, total check.
- `tests/shared/member-balance.test.ts` (extend): credit subtracts.
- `tests/shared/reporting.test.ts`, `tests/shared/report-pdf.test.ts` (extend): income from allocations, partial payments now counted, fund filter.
- `tests/shared/charge-detail.test.ts`, `tests/server/my-charge-route.test.ts` (extend): payments from allocations.
- `tests/server/stripe-webhook.test.ts`, `tests/server/stripe-webhook-replay.test.ts` (extend): allocations for every charge id, fund denormalized, overpayment credit, replay writes none twice, refund rows, a charge id from another org skipped.
- `tests/server/funds-routes.test.ts`: every gate in §3, org filter, owner shaping, close refused with open charges, closed or foreign fund refused on charge and expense writes, `ensureFunds` idempotent.
- `tests/server/fund-transfers.test.ts`: propose, approval decide, done only when approved, void, ledger visibility.
- `tests/server/funds-assessments.test.ts`: preview equals publish, idempotent publish, ledger entry names no household.
- `tests/server/money-waivers.test.ts` (extend): `record.post.ts` writes allocations.
- `tests/shared/export-collections.test.ts`, `tests/shared/ledger-visibility.test.ts`: pass with the new entries.

## 8. Build order

Each step: merge `main` first, one writer, commit locally, report in ten lines. Checks per step are its own tests and lint on touched files; the full suite and typecheck run once, in step 11.

1. **Schema script, types, export map.** Sonnet. Depends on: Decided. Files: `scripts/create-funds-collections.ts`, `package.json` (`create:funds`), `core/types/directus.ts` (hand-written), `core/shared/export/collections.ts`, `core/shared/ledger/events.ts` keys. Test: `pnpm vitest run tests/shared/export-collections.test.ts tests/shared/ledger-visibility.test.ts`. Done when: `pnpm create:funds --dry-run` output is shown to the operator, including whether `stripe_payment_intent_id` is unique on the instance.
2. **Operator applies the schema.** Operator, then Haiku. Depends on: 1. Files: none, then `core/types/directus.ts`. Test: `pnpm generate:types` then `git diff --stat core/types/directus.ts`. Done when: applied on the operator's word, a second run skips everything, and the generated types match the hand-written ones.
3. **Pure modules.** Opus. Depends on: Decided (parallel with 1). Files: `core/shared/funds/{allocate,balances,assessment}.ts`, `core/shared/billing/engine.ts` (export two helpers), `core/shared/money/member-balance.ts`, the four `tests/shared` files above. Test: `pnpm vitest run tests/shared/funds-*.test.ts tests/shared/member-balance.test.ts tests/shared/billing-engine.test.ts`. Done when: §7's cases pass.
4. **Funds server and settings routes.** Sonnet. Depends on: 2, 3. Files: `core/server/utils/funds.ts`, `core/server/api/org/funds/{index.get,index.post,[id].get,[id].patch}.ts`, ledger builders in `core/shared/ledger/entries.ts`. Test: `pnpm vitest run tests/server/funds-routes.test.ts`. Done when: gates and shaping in §3 hold.
5. **Allocation writes.** Opus. Depends on: 2, 3. Files: `core/server/api/stripe/webhook.post.ts`, `core/server/api/org/payments/record.post.ts`, `core/shared/billing/charge-detail.ts`, `core/server/api/org/money/my-charges/[id].get.ts`, `core/shared/demo/receipts.ts`. Test: `pnpm vitest run tests/server/stripe-webhook*.test.ts tests/server/my-charge-route.test.ts tests/shared/charge-detail.test.ts tests/server/money-waivers.test.ts`. Done when: every succeeded payment and refund writes allocations through `allocate.ts`; replays write nothing twice; charge `amount_paid` never exceeds `amount`.
6. **Fund on writes.** Sonnet. Depends on: 4. Files: `core/server/api/org/money/charges/index.post.ts` (new, Q7), `app/components/Payment/ChargeForm.vue`, `core/server/api/org/expenses/{index.post,[id].patch}.ts`, `scripts/billing-worker.ts` (schedule's fund on generated charges; late fee per Q4), `core/shared/expenses/expense-writes.ts`. Test: `pnpm vitest run tests/server/funds-routes.test.ts tests/server/expense-writes.test.ts tests/shared/billing-engine.test.ts`. Done when: a closed or foreign fund is refused on every write path.
7. **Transfers with approvals.** Sonnet. Depends on: 4. Files: `core/server/api/org/funds/transfers/*`, `core/server/utils/money-approvals.ts`, `core/server/api/org/money/approvals/[id]/decide.post.ts`, `core/shared/money/approval-headline.ts`, ledger builders. Test: `pnpm vitest run tests/server/fund-transfers.test.ts tests/server/money-approvals.test.ts tests/shared/money-approval-rule.test.ts`. Done when: propose → decide → done works and the approval rule is unchanged.
8. **Reports per fund.** Sonnet. Depends on: 5. Files: `core/shared/reporting/ledger.ts`, `core/shared/reporting/report-pdf.ts`, `app/components/Payment/FinancialsReport.vue`, `app/pages/[slug]/admin/payments/index.vue`, `core/server/utils/director-intel.ts`. Test: `pnpm vitest run tests/shared/reporting.test.ts tests/shared/report-pdf.test.ts`. Done when: income comes from allocations, fund filter and per-fund balances render, opening balance is read from funds.
9. **Special assessments.** Sonnet. Depends on: 4, 6. Files: `core/server/api/org/funds/assessments/{preview.post,index.post}.ts`, `app/components/Funds/AssessmentWizard.vue`. Test: `pnpm vitest run tests/server/funds-assessments.test.ts`. Done when: preview equals publish and the ledger entry names no household.
10. **Pages.** Sonnet. Depends on: 4–9. Files: §6 (`app/pages/[slug]/admin/settings/funds.vue`, `app/components/Funds/*`, `PaymentSettingsForm.vue`, owner payments pages, `core/shared/nav/registry.ts`, `tests/shared/fixtures/nav-gate-baseline.json`), `core/shared/demo/seed.ts`. Test: `pnpm vitest run tests/shared/nav-registry.test.ts tests/shared/nav-hubs.test.ts` plus a browser walk. Done when: verified in the browser preview on the demo org as admin, board seat, manager and owner; light and dark; phone width.
11. **Review.** Opus. Depends on: all. Files: the phase's money paths (5, 6, 7, 9). Test: `pnpm vitest run` and `pnpm typecheck`. Done when: findings fixed or listed in plan §9; suite green; the operator is asked about the opening-balance field drop (Q10) and the merge into `main`.

## Questions

0. **Confirm the reversal in plan §0** (plan §10.1). Recommend yes. Changes: nothing here starts without it.
1. **Owner visibility for reserve and special assessment funds** (§10.4). Recommend: balances, targets and transfers visible to owners for every fund by default (`owner_visible` true); per-row detail (each expense and transfer line) board-only for reserves, owner-visible for operating and special assessments. Changes: the `owner_visible` default, `GET funds/[id]` shaping, `fund_transfer_done` visibility.
2. **Apply-order default** (§10.5). Recommend `due_date_then_type` (oldest due first, dues and assessments before late fees), stored per org in `allocation_order` with no UI in Phase 1. Changes: `allocate.ts` default; whether step 10 adds a setting.
3. **Credits: own table or allocation kind** (plan §3, P1.2). Recommend allocation kinds `credit` and `credit_applied` in `payment_allocations`, no `member_credits`. Changes: one collection fewer; balances and statements read one table.
4. **Which fund a late fee goes to** (new). Recommend Operating, whatever the parent charge's fund. Changes: `billing-worker.ts` late-fee rows; reserve balances exclude penalties.
5. **Offline payments in Phase 1** (new). Recommend `record.post.ts` writes allocations now (still admin-only, full remaining), so fund balances include cheques; the rewrite with amount, method, reference and date stays P3.1. Changes: step 5 scope; otherwise offline money is in no fund until Phase 3.
6. **Does a fund balance count only paid expenses** (new). Recommend yes: balance is cash (`paid`); "committed" (`submitted`, `approved`) shows beside it. Changes: `balances.ts`; the existing report keeps `isCountedExpense` for its own totals.
7. **Create charges through a route** (new). Recommend a `POST /api/org/money/charges` route (admin) so a closed or foreign fund is refused on the server; the browser SDK path in `ChargeForm.vue` goes. Schedules stay on the SDK in Phase 1, with the worker refusing a closed fund. Changes: step 6 adds one route and its test.
8. **Who manages funds and runs the assessment wizard** (new). Recommend admin only, like creating charges today; `money:enter` proposes and records transfers. Changes: §3 rows; a treasurer without the admin hat needs it granted.
9. **Where the money lands** (plan §3). Recommend Phase 1 assumes every payment, online or offline, lands in the operating account, and shows "Operating owes Reserve $X" from that; Phase 4 replaces the assumption with mapped bank accounts. Changes: `dueToFunds` inputs.
10. **Opening balance on the org** (plan §2 "readable for one release"). Recommend all readers switch to the Operating fund in steps 8 and 10, and the two org fields are dropped at step 11 on the operator's approval (test data, no release to wait for). Changes: a field drop in Phase 1 instead of later.
11. **Refund reversal order** (plan §3 says proportional). Recommend newest due first, credit first, as the webhook does today; proportional would disagree with each charge's `amount_paid`. Admin-picked lines come with offline refunds in Phase 3. Changes: `reverseAllocations` and its tests.

## Decided


2026-12-04 — the operator answered Questions 0 to 11: "Accept all". Every recommendation above is decided as written. This approves the design only: applying schema or permission changes, dropping the org opening-balance fields (Q10) and merging into `main` each still need the operator's approval at that step.
