# Spec — Receivables workspace (Phase 3)

Plan: `docs/plan-funds-and-ar.md` §1, §3, §4, §7, §8, §9 (Phase 1 notes, Phase 3 table). House style and settled rules: `docs/spec-funds.md` (allocations, credits, Mark paid, refunds) and `docs/spec-finance-levels.md` (levels). Written 2026-12-04 from branch `claude/funds-ar-b51a1f` at `1970748c` (Phase 1 and Phase 2 steps built on the branch; another session is reviewing Phase 2 code in this worktree). Every organization on the instance is test data: no migration or backfill.

> Fund tagging, not fund accounting. A deposit is a group of payments with a bank total beside it, not a reconciliation. Nothing here needs a debit and a credit to be right.

This spec's build order replaces the Phase 3 table in plan §9.

## 1. Plan claims re-checked

Confirmed: `record.post.ts` takes no amount, method, reference or date (`core/server/api/org/payments/record.post.ts:31-32`), is admin only (`:40-46`), records the whole remaining amount (`:96-101`) and writes `stripe_payment_intent_id: manual_<chargeId>` (`:124`, and as the ledger reference `:169`); `billing` has `gate: null` (`core/shared/transition/grants.ts:79`); owner balances go through `core/shared/money/member-balance.ts` (`withBalances`, `:41-53`). Wrong, missing or out of date:

1. **Allocation already happens on Mark paid.** Phase 1 (Q5) made `record.post.ts` book through `allocateTransaction` (`:136-147`), refuse a canceled charge (`:90-93`), read the org's apply order (`:80`) and check `requireModule("payments")` (`:47`). What Phase 3 adds is the amount, method, reference, date, explicit lines and more than one charge per payment.
2. **`manual_<chargeId>` is now the replay guard, not only a blocker.** Its uniqueness is what stops a double click booking twice (`:110-131`, `isRecordNotUnique`). The replacement keeps that property with a client key: `offline_<clientKey>`. Whether the column is unique on the instance is the Phase 1 dry-run's FINDING (`scripts/create-funds-collections.ts:430`); plan §9 still lists it as an operator change.
3. **`allocateTransaction` only auto-splits** (`core/server/utils/allocations.ts:192-230`, calling `allocatePayment`, `core/shared/funds/allocate.ts:123-133`). "Explicit allocations" need a new pure function; the writer, dedupe keys (`core/shared/funds/dedupe.ts:48-49`) and `applyChargeUpdates` (`allocations.ts:149-184`) are reused as they are.
4. **Turning on `billing` widens more than a route.** A gated key joins `MANAGER_GRANT_KEYS` (`grants.ts:96`), so it lands in the Full service preset automatically (`:172`) and every manager stored as Full service would read "custom" from then on; it also joins `NON_HELPER_GRANT_KEYS` (`core/shared/roles/area-grants.ts:189`), which `tests/shared/area-grants.test.ts:56` pins to two keys. The gate file must name the key (`area-grants.test.ts:44-49` pattern). `core/server/utils/billing-account.ts` and the nav entry `billing` (`core/shared/nav/registry.ts:192`) are the platform subscription, not this grant.
5. **No one but admins and board seats reads charges.** `GET money/charges` is `money:read` only (`core/server/api/org/money/charges.get.ts:85`; `money-access.ts:16-26`). A manager with `billing` needs reads of their own, and the Money hub stays `cap("money:read")` (`registry.ts:100`).
6. **Receivables sit in Track** (`core/shared/finance/levels.ts:36-40`), but recording a cheque is Collect today (Mark paid). Moving the record route behind Track would take Mark paid away from Collect communities (Q2).
7. **Aging is per member and fund-blind.** `delinquencyAging` (`core/shared/reporting/ledger.ts:480-530`) buckets by member only; callers are `FinancialsReport.vue:124` and `core/server/utils/director-intel.ts:162` (Phase 1 carry-over "delinquency aging not by fund").
8. **No statement PDF exists.** `report-pdf.ts` builds only the financial report (`buildFinancialReportDoc`, `:75`), rendered in the browser through `core/app/composables/useReportPdf.ts` (jsPDF, lazy). The owner page groups charges by fund (`app/pages/[slug]/payments/index.vue:82-94`) per member, not per unit. Manual charges carry no unit (`core/server/api/org/money/charges/index.post.ts` takes none); generated and assessment charges do.
9. **Credits and reminders already reach the owner.** Credit shows on `payments/index.vue:182-184` (from `my-charges/index.get.ts:66`), reminders at `:259-260`. Phase 3 adds only the statement and how a payment was made.
10. **The receipt keys on the prefix.** `paymentMethodLabel`/`paymentReference` treat `manual_` as offline (`core/shared/billing/charge-detail.ts:62-75`); the new reference and a `method` field must both be read there.
11. **Offline refunds were deferred here.** spec-funds Q11: "Admin-picked lines come with offline refunds in Phase 3". A bounced cheque is the common case.

## 2. Records

`scripts/create-receivables.ts`, `pnpm create:receivables`, idempotent, `--dry-run`, house style of `scripts/create-funds-collections.ts`. The new collection has no policy entry (permission level none); every read and write is a route on the app token.

**`payment_transactions`** (exists) gains:

| Field | Type | Null / default | Notes |
|---|---|---|---|
| `method` | online · check · ach · cash · money_order · wire · other | null | Null reads `online` (Stripe rows, old rows); the webhook leaves it null |
| `reference` | string ≤ 80 | null | Cheque or confirmation number, as written by the recorder |
| `received_on` | date | null | Offline: required by the route, ≤ today. Allocations are dated by it |
| `deposit` | M2O `payment_deposits`, SET NULL | null | |
| `recorded_by` | user | null | Who entered it (the app token is `user_created`) |
| `client_key` | — | — | Not a field: `stripe_payment_intent_id = offline_<clientKey>` (UUID from the sheet) is the generated reference and the replay key |

**`payment_deposits`**

| Field | Type | Null / default | Notes |
|---|---|---|---|
| `organization` | M2O, CASCADE | required | |
| `status` | open · closed · void | `open` | Closed takes no payments; void only while empty |
| `deposit_date` | date | null | Day it went to the bank; set on close |
| `bank_total` | decimal(12,2) | null | What the slip or bank says; compared, never forced |
| `reference` | string ≤ 80 | null | Slip number |
| `notes` | text | null | |
| `opened_by` · `closed_by` · `closed_at` | user · user · timestamp | null | |
| `date_created` · `date_updated` | | | |

The deposit's total and count are always summed from its transactions (`depositTotals`), never stored. Phase 4 adds the bank account it went to.

**No change** to `payment_allocations`: offline payments write `payment`/`credit` rows, offline reversals `refund` rows with `refund_ref = offline:<transaction>:<clientKey>`. No org setting.

**Seeds.** None in the script. The demo seed (`core/shared/demo/seed.ts`, `core/shared/demo/receipts.ts`) writes offline payments with method, reference and `received_on`, one closed deposit that matches and one open. Written in the pages step, not run.

**Export map** (`core/shared/export/collections.ts:384-398`): `payment_deposits` direct, `BOTH`, beside `payment_transactions`.

**Community Ledger** (`core/shared/ledger/events.ts` keys with `defaultVisibility`, builders in `entries.ts`):

| Event | Visibility | Summary |
|---|---|---|
| `payment_recorded` (exists) | board | Payload adds `method`, `reference`, `receivedOn`, `deposit`; `source: "manual"` stays. "Cheque 1042 for $350.00 from the Smith household, received Dec 2." |
| `payment_refunded` (exists) | board | Offline reversal: `source: "manual"`, `reason` (`returned` · `refund` · `entered_in_error`), lines by fund |
| `deposit_closed` (new) | board | "Deposit of 12 payments, $4,310.00, closed Dec 4 (slip 88); the bank total is $20.00 less." Never names a household |

## 3. Who sees what

`core/server/utils/billing-access.ts` decides it (gate for the `billing` grant): `receivablesAccessFrom(event, members, seats)` → `{ canRead, canRecord, canReverse }` from rows a route already read (same shape as `moneyAccessFrom`, `money-access.ts:80-89`).

| Record / action | Owner (member) | Board seat | Manager with `billing` | Admin |
|---|---|---|---|---|
| Open charges, payments, allocations, credits of every household | own | yes (`money:read`) | yes | yes |
| Record an offline payment (amount, method, reference, date, lines) | — | `money:enter` (Q3) | yes | yes |
| Open, close, void a deposit; move a payment between open deposits | — | `money:enter` | yes | yes |
| Reverse an offline payment (returned cheque, refund, error) | — | — | — (Q4) | yes |
| Aging by fund (and by unit) | — | yes | yes | yes |
| Statement PDF for any unit or household | own units / own charges | yes | yes | yes |
| Expenses, funds detail, transfers, approvals | unchanged | unchanged | **not** through `billing` | unchanged |

`billing` is off for every manager until an admin turns it on: `normalizeGrants` reads a missing key as false (`grants.ts:181`), and it joins `GRANTED_ON_PURPOSE` (`:142`) so no preset carries it (Q5). It is not a helper area (`HELPER_AREA_KEYS` unchanged): money stays with admins, seats and managers, as `project-access.ts:57-59` already says. Online refunds stay in Stripe and the webhook.

## 4. Routes

All under `core/server/api/org/`, `orgId` in query or body, every read through the org filter, the role decided before the module check. Writes need `requireModule(event, orgId, "payments")`; the workspace reads need `"receivables"` (Q2 moves it to Collect).

| Route | Gate | Does |
|---|---|---|
| `POST payments/record` (rewritten) | `canRecord` | Body `{ orgId, memberId, amount, method, reference?, receivedOn, lines?: [{ chargeId, amount }], depositId?, clientKey, notes? }`. Charges must be this org's and this member's, not canceled. No `lines`: `allocatePayment` in the org's order. With `lines`: `allocateExplicit`. Leftover is credit. Creates the transaction (`offline_<clientKey>`, `recorded_by`, `received_on`), writes allocations, moves charges, closes waivers of charges now paid, writes `payment_recorded`, notifies the member. A replayed key returns the first result. Refuses a closed deposit |
| `POST payments/[id]/reverse` | `canReverse` | Offline only (`method` not online). Body `{ amount, reason, lines?, clientKey }`. `reverseAllocations` (credit first, newest due first) or admin-picked lines; `refund` rows; charges move back; transaction `refunded` when nothing is left; `payment_refunded` |
| `PATCH payments/[id]` | `canRecord` | Offline only: `reference`, `notes`, `deposit` (between open deposits). Amount, date and lines never change: reverse and record again |
| `GET receivables/open` | `canRead` | `?memberId=` or `?unitId=`: open charges (fund name, unit, `remainingCents`), held credit, the org's apply order, members on the unit. One batch read |
| `GET receivables/payments` | `canRead` | Offline and online payments, paged, filter by deposit, method, date; allocations per payment |
| `GET receivables/aging` | `canRead` | `?fundId=&by=member|unit&asOf=`: `agingByFund` output, CSV through `toCsv` |
| `GET receivables/statement` | `canRead`, or owner for own | `?unitId=` or `?memberId=`, `from`, `to`: `buildStatement` input rows; owners get only charges where they are the member and credit of their own allocations |
| `GET` · `POST receivables/deposits` | `canRead` · `canRecord` | List with `depositTotals`; open one |
| `PATCH receivables/deposits/[id]` | `canRecord` | `close` (`deposit_date`, `bank_total`, `reference`; writes `deposit_closed`), `void` (empty only) |
| `GET money/my-charges/[id]` (exists) | member | Payment method and reference from the new fields |

The webhook is untouched. `GET money/charges` is not widened: the workspace reads its own routes.

## 5. Pure modules

Money in cents inside; dollars at the edges (`cents`, `fromCents`, `core/shared/money/charge-corrections.ts`).

- `core/shared/funds/allocate.ts`
  - `allocateExplicit(input: { amountCents: number; picks: Array<{ chargeId: string; cents: number }>; charges: AllocCharge[]; operatingFundId: string }): { lines: AllocLine[]; creditCents: number; errors: string[] }` — a pick over its charge's remaining, a charge not in `charges`, a duplicate or picks over the amount is an error; the rest of the amount is a `credit` line.
- `core/shared/receivables/record.ts`
  - `type OfflineMethod = "check" | "ach" | "cash" | "money_order" | "wire" | "other"`; `METHOD_LABELS`.
  - `validateOfflinePayment(input: { amount; method; receivedOn; reference; today: string }): { ok: true; amountCents } | { ok: false; error }` — positive, two decimals, date ≤ today, reference ≤ 80, method known.
  - `offlineIntentId(clientKey: string): string` — `offline_<uuid>`; rejects anything not a UUID.
  - `isOfflinePayment(p: { method?; stripe_payment_intent_id? }): boolean` — `method` set and not online, or prefix `manual_`/`offline_` (old rows); `charge-detail.ts` uses it.
- `core/shared/receivables/deposits.ts`
  - `depositTotals(deposit, payments: Array<{ amount; status }>): { count; totalCents; bankCents: number | null; differenceCents: number | null }` — refunded payments count at their net.
  - `canAddToDeposit(deposit): boolean`; `depositClosedSummary(...)` for the ledger builder.
- `core/shared/receivables/statement.ts`
  - `buildStatement(input: { charges: StatementCharge[]; allocations: AllocRow[]; from: string; to: string; operatingFundId: string }): { opening: Cents; lines: Array<{ date; kind: "charge" | "payment" | "credit" | "credit_applied" | "refund"; label; fundId; amountCents; balanceCents }>; byFund: Array<{ fundId; chargedCents; paidCents; owedCents }>; closing: Cents; creditCents: number }` — opening is what was owed before `from`; running balance; credit shown as its own line, never netted silently.
- `core/shared/reporting/ledger.ts`
  - `agingByFund(requests: Array<OutstandingRequestLike & { fund?; unit? }>, asOf, resolveKey: (r) => { id; name }, operatingFundId: string): Array<{ fundId: string; report: DelinquencyReport }>` — `delinquencyAging` per fund; null fund is Operating; `resolveKey` gives member or unit rows. `delinquencyAging` keeps its signature.
- `core/shared/reporting/statement-pdf.ts`: `buildStatementDoc(input: { orgName; subject: string; statement; fundNames: Map; currency; fdate }): ReportDoc` — one table per fund when more than one, summary of owed and credit; rendered by `useReportPdf`.
- `core/shared/ledger/entries.ts`: `buildDepositClosedEntry`; `buildPaymentRecordedEntry` and the refunded builder take `method`, `reference`, `receivedOn`, `reason`.
- `core/shared/finance/levels.ts`: `receivables` moves to `collect` (Q2).

## 6. Pages and components

No file under `app/components/ui` changes. All new components wrap shadcn.

- **Record payment sheet** (`app/components/Receivables/RecordPaymentSheet.vue`): household or unit picker, open charges with the proposed split (`allocatePayment` run in the browser on `GET receivables/open`), each line editable, amount, method, reference, date received (today), deposit (the open one, or none), notes; shows the credit left over. Mark paid on `ChargePanel.vue:82` opens it prefilled with that charge's remaining (`useChargesResource.markPaid` calls the new body).
- **Receivables** (`app/components/pages/ReceivablesPage.vue`, mounted at `app/pages/[slug]/admin/receivables/index.vue` and `app/pages/[slug]/manage/receivables/index.vue`): tabs **Receive** (the sheet inline, the open deposit's payments and running total, "Close deposit" with bank total and the difference), **Payments** (list, filter, reverse for admins), **Deposits**, **Aging** (fund filter, by household or unit, CSV), **Statements** (pick unit or household and period, download PDF).
- **Nav** (`core/shared/nav/registry.ts`, `tests/shared/fixtures/nav-gate-baseline.json`): `receivables-admin` (`/admin/receivables`, `[cap("money:read"), mod("receivables")]`, section `payments`) and `receivables` (`/manage/receivables`, `[area("billing"), mod("receivables")]`).
- **Money hub**: `FinancialsReport.vue` aging follows the fund filter (`agingByFund`); the PDF's aging table does the same.
- **Owner**: "Download statement" on `app/pages/[slug]/payments/index.vue` (own charges, by unit when they hold more than one); the receipt on `payments/[id].vue` shows "Cheque 1042, received Dec 2" from `paymentMethodLabel`.
- **Manager settings**: the grant switch for "Invoices and payments" appears through `MANAGER_GRANT_KEYS` with no extra code; its help text says what it opens.

## 7. Tests

- `tests/shared/funds-allocate.test.ts` (extend): `allocateExplicit` exact, partial, picks under the amount to credit, each error, mixed funds, thirds.
- `tests/shared/receivables-record.test.ts`: validation, intent id, `isOfflinePayment` for old and new rows.
- `tests/shared/receivables-deposits.test.ts`: totals, refunded nets, bank difference, closed refuses.
- `tests/shared/receivables-statement.test.ts`: opening before `from`, running balance, credit and `credit_applied` lines, refund lines, by-fund subtotals, null fund as Operating, unit with two billed members.
- `tests/shared/reporting.test.ts`, `tests/shared/report-pdf.test.ts` (extend): `agingByFund`, by unit, fund filter; `buildStatementDoc` tables.
- `tests/server/billing-access.test.ts` (new): `receivablesAccessFrom` for admin, each seat, manager with and without `billing`, owner, inactive member.
- `tests/shared/area-grants.test.ts`, `tests/shared/areas.test.ts`, `tests/shared/nav-registry.test.ts`, `nav-hubs.test.ts`: `billing` gated by `billing-access.ts`, in no preset, not a helper area; nav baseline.
- `tests/shared/finance-levels.test.ts` (extend): `receivables` at Collect and Track, not Records.
- `tests/server/payments-record.test.ts` (new; `money-waivers.test.ts` keeps its waiver case on the new body): two partial payments on one charge both record; multi-charge lines; credit; foreign or other member's charge refused; canceled refused; replayed `clientKey` books once; manager without `billing` 403, with it 200; board seat 200; owner 403; Records level 404; closed deposit refused; ledger payload.
- `tests/server/payments-reverse.test.ts`: admin only, online refused, lines and default order, charge reopens, transaction refunded, replay safe, ledger.
- `tests/server/receivables-routes.test.ts`: every §3 row for open, payments, aging, statement (owner sees own only), deposits open/close/void, `deposit_closed` names no household.
- `tests/shared/charge-detail.test.ts`, `tests/server/my-charge-route.test.ts` (extend): method and reference on the receipt.
- `tests/composables/useChargesResource.test.ts` (extend): Mark paid sends the new body.
- `tests/shared/export-collections.test.ts`, `ledger-visibility.test.ts`: pass with the new entries.

## 8. Build order

Each step: merge `main` first, one writer, commit locally, report in ten lines. Per step: its own tests and lint on touched files; the full suite and typecheck once, in step 11. Steps 4–5 touch Phase 1/2 files (`record.post.ts`, `levels.ts`, `grants.ts`): wait until the session reviewing Phase 2 has committed.

1. **Schema script, types, export map, ledger keys.** Sonnet. Depends on: Decided. Files: `scripts/create-receivables.ts`, `package.json` (`create:receivables`), `core/types/directus.ts` (hand-written: `PaymentDeposit`, the five transaction fields), `core/shared/export/collections.ts`, `core/shared/ledger/events.ts`. Test: `pnpm vitest run tests/shared/export-collections.test.ts tests/shared/ledger-visibility.test.ts`. Done when: `pnpm create:receivables --dry-run` output is shown to the operator.
2. **Operator applies the schema.** Operator, then Haiku. Depends on: 1. Files: none, then `core/types/directus.ts`. Test: `pnpm generate:types` then `git diff --stat core/types/directus.ts`. Done when: applied on the operator's word, a second run skips everything, generated types match the hand-written ones.
3. **Pure modules.** Opus. Depends on: Decided (parallel with 1). Files: `core/shared/funds/allocate.ts`, `core/shared/receivables/{record,deposits,statement}.ts`, `core/shared/reporting/{ledger,statement-pdf}.ts`, `core/shared/ledger/entries.ts` builders, the §7 `tests/shared` files. Test: `pnpm vitest run tests/shared/funds-allocate.test.ts tests/shared/receivables-*.test.ts tests/shared/reporting.test.ts tests/shared/report-pdf.test.ts`. Done when: §7's pure cases pass.
4. **The `billing` gate and the level move.** Sonnet. Depends on: 3. Files: `core/server/utils/billing-access.ts`, `core/shared/transition/grants.ts` (gate, `GRANTED_ON_PURPOSE`), `core/shared/finance/levels.ts`, `tests/shared/{area-grants,areas,finance-levels}.test.ts`, `tests/server/billing-access.test.ts`. Test: `pnpm vitest run tests/shared/area-grants.test.ts tests/shared/areas.test.ts tests/shared/finance-levels.test.ts tests/server/billing-access.test.ts`. Done when: a manager reads `billing` false until granted, no preset carries it, and `featureOn(…,"receivables")` is true at Collect.
5. **Record route rewrite.** Opus. Depends on: 2, 3, 4. Files: `core/server/api/org/payments/record.post.ts`, `core/server/utils/allocations.ts` (`allocateTransaction` takes `lines`), `core/shared/billing/charge-detail.ts`, `core/app/composables/useChargesResource.ts`, `tests/server/payments-record.test.ts`, `tests/server/money-waivers.test.ts`, `tests/composables/useChargesResource.test.ts`. Test: `pnpm vitest run tests/server/payments-record.test.ts tests/server/money-waivers.test.ts tests/composables/useChargesResource.test.ts tests/shared/charge-detail.test.ts`. Done when: two partial payments on one charge both record; a manager without the grant gets 403; a replayed key books once.
6. **Reverse and edit routes.** Opus. Depends on: 5. Files: `core/server/api/org/payments/[id]/reverse.post.ts`, `core/server/api/org/payments/[id].patch.ts`, `core/server/utils/allocations.ts` (`reverseTransaction` takes picked lines). Test: `pnpm vitest run tests/server/payments-reverse.test.ts`. Done when: a returned cheque reopens its charges by the same lines and the transaction's allocations still sum to its net.
7. **Deposits routes.** Sonnet. Depends on: 5. Files: `core/server/api/org/receivables/deposits/{index.get,index.post,[id].patch}.ts`. Test: `pnpm vitest run tests/server/receivables-routes.test.ts`. Done when: open → record into it → close with a bank total writes `deposit_closed`; a closed deposit refuses payments.
8. **Receivables reads.** Sonnet. Depends on: 3, 4. Files: `core/server/api/org/receivables/{open,payments,aging,statement}.get.ts`, `core/server/utils/receivables.ts` (batch specs). Test: `pnpm vitest run tests/server/receivables-routes.test.ts`. Done when: §3's read rows hold and each route is one batch read.
9. **Reports.** Sonnet. Depends on: 3. Files: `app/components/Payment/FinancialsReport.vue`, `core/shared/reporting/report-pdf.ts`, `core/server/utils/director-intel.ts`. Test: `pnpm vitest run tests/shared/reporting.test.ts tests/shared/report-pdf.test.ts`. Done when: aging follows the fund filter on screen, CSV and PDF.
10. **Pages, nav, demo seed.** Sonnet. Depends on: 5–9. Files: §6 (`app/components/Receivables/*`, `app/components/pages/ReceivablesPage.vue`, the two page files, `ChargePanel.vue`, owner `payments/index.vue` and `[id].vue`), `core/shared/nav/registry.ts`, `tests/shared/fixtures/nav-gate-baseline.json`, `core/shared/demo/{seed,receipts}.ts`. Test: `pnpm vitest run tests/shared/nav-registry.test.ts tests/shared/nav-hubs.test.ts tests/shared/demo-ledger.test.ts` plus a browser walk. Done when: on a test org at Collect and Track, as admin, board seat, manager with and without `billing`, and owner; light and dark; phone width: record two cheques into a deposit, close it, reverse one, download a unit statement, owner downloads their own. The seed is not run.
11. **Review and docs.** Opus (docs edits Haiku). Depends on: all. Files: the money paths (5, 6, 7), the gate (4), plan §4, §7 and §9. Test: `pnpm vitest run` and `pnpm typecheck`. Done when: findings fixed or listed in plan §9 (including the Phase 1 carry-over: the Overview feed's `amount_paid`); suite green; the operator is asked about the schema apply (if not yet) and the merge into `main`.

## Questions

1. **Is a deposit a record of its own.** Recommend yes, `payment_deposits` with a bank total beside the summed payments, status `open | closed | void`, no matching state. Changes: one collection; a plain "batch" filter on transactions would lose the bank total and the closed-deposit guard.
2. **Which level has the workspace.** Recommend Collect: every community that bills dues takes cheques, and with funds off every figure sits in Operating. Track keeps funds, bank feed and QuickBooks. Changes: `levels.ts` `ADDED_AT`, the Features screen's level cards, finance-levels tests, plan §7's table. Track's contents shrink; what that means for any price stays open (plan §10.3).
3. **Who records offline payments.** Recommend admin, a manager with `billing`, and any board seat (`money:enter`), with `recorded_by` and the ledger naming them. Changes: `canRecord`; the alternative (admin and treasurer only) needs a new capability.
4. **Who reverses an offline payment.** Recommend admin only: a recorder who can also reverse can make a payment disappear; the ledger records every reversal. Changes: `canReverse`; a board-approval kind would be a sixth approval kind, later if asked.
5. **Is `billing` in a preset.** Recommend no: it joins `GRANTED_ON_PURPOSE`, so Full service managers stay "Full service" and an admin grants money on purpose. Changes: `grants.ts:142`, the preset test.
6. **Is `billing` a helper area.** Recommend no, as with expenses (`project-access.ts:57-59`). Changes: `HELPER_AREA_KEYS` unchanged; `NON_HELPER_GRANT_KEYS` gains `billing`.
7. **One member per payment.** Recommend yes: a payment names one household member; a unit with two billed members picks which. Changes: `record.post.ts` validation; the statement by unit still shows both.
8. **Explicit lines or proposed split only.** Recommend both: the sheet proposes the apply-order split and the recorder may change lines; the server re-validates (`allocateExplicit`). Changes: plan §4 as written; the alternative drops `allocateExplicit`.
9. **Statement scope.** Recommend per unit when the charges carry a unit and per household otherwise, any period, PDF built in the browser like the financial report; grouped by fund only when more than one fund appears. Changes: `buildStatement`; no server PDF.
10. **Editing a recorded payment.** Recommend reference, notes and deposit only; amount, date and lines change by reversing and recording again. Changes: `PATCH payments/[id]` scope; keeps allocations append-only.
11. **Returned-cheque fee.** Recommend none automatic in Phase 3; the admin adds an `other` charge if the community charges one. Changes: no fee setting or worker step.

**Open, not decided — pricing.** Whether the receivables workspace is part of a paid tier or add-on is the operator's call (plan §10.3). This phase sets no price, band or add-on.

## Decided

Taken by the conductor on the recommendation, 2026-12-04, operator away; the operator may override.

1. A deposit is `payment_deposits` with a bank total beside the summed payments; `open | closed | void`; no matching state.
2. `receivables` moves to Collect; Track keeps funds, bank feed and QuickBooks.
3. Admin, a manager with `billing`, and any board seat with `money:enter` record offline payments.
4. Only an admin reverses an offline payment.
5. `billing` joins `GRANTED_ON_PURPOSE`; no preset carries it.
6. `billing` is not a helper area.
7. One member per payment.
8. The sheet proposes the apply-order split; the recorder may edit lines; the server re-validates.
9. Statements per unit (per household when charges carry no unit), any period, browser PDF, grouped by fund when more than one.
10. A recorded payment's reference, notes and deposit can change; anything else is reverse and record again.
11. No automatic returned-cheque fee.

Not decided: pricing, above. Applying schema (step 2) and merging into `main` still need the operator's approval at that step.
