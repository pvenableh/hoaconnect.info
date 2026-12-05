# Review: `claude/funds-ar-b51a1f` against `main`

Reviewed 2026-12-05. The branch tip is `73238e57`, the merge base is `a8583bfb` and current `main` is `3646783b`. The branch has 69 commits over 368 files, about +40.6k lines. Nothing on the branch was changed. All reads came from `git show` and `git diff main...refs/heads/claude/funds-ar-b51a1f`. Tests and typecheck ran in throwaway worktrees under the scratchpad, which were removed afterwards.

Scope: correctness, security and merge readiness. Whether the feature fits the product ("simple reporting, NOT QuickBooks") is left to the orchestrator. I read the money core in full: `core/shared/funds/allocate.ts`, `core/server/utils/allocations.ts`, `payments/record.post.ts`, `payments/[id]/reverse.post.ts`, the Stripe webhook diff, `funds.ts` ensureFunds, `funds/dedupe.ts` and the billing-worker credit step. I read the QuickBooks OAuth state, callback and webhook. I checked the gate on every new or changed API route. I skimmed the QuickBooks sync lease and write order. I did **not** read line by line: `core/shared/quickbooks/mirror.ts` (1.2k lines), the bank matching routes, the UI components or the demo seeds.

## Verdict

**Merge after fixes.** Splitting it is not needed for correctness.

- The merge is mechanically clean. `git merge-tree` shows no conflicts. On the merged tree, typecheck passes (exit 0) and the suite passes too (see Merge readiness).
- The live schema is already applied, and every new field is nullable. Current `main` code therefore runs against today's Directus without breaking.
- Findings 1–3 must be fixed or accepted before merge. All three come from one design choice: `payment_allocations` is now the source of truth for refunds, reversals and fund balances, but nothing creates allocation rows for payments that were booked without them. That covers every payment from before this branch, every payment `main` books today, and the 1033 legacy payments about to be imported.
- If the orchestrator's scope review cuts Plaid or QuickBooks, they come out cleanly. Phases 4–5 (bank, QuickBooks) sit mostly in their own files, and Phases 1–3 (funds, levels, receivables) do not depend on them. The lead lock (`readBatchWithLead`, `requireNoAccountingLead`) is the main thread from QuickBooks into the Phase 1–3 routes.

## Findings (most severe first)

### 1. Important: refunding a payment that has no allocation rows no longer reopens its charges

- **Where:** `core/server/utils/allocations.ts:387-390`, called from `core/server/api/stripe/webhook.post.ts:460`.
- **What changed:** The webhook's `unwindRefundAcrossCharges` and `updatePaymentRequest` were deleted. A Stripe refund now goes only through `reverseTransaction`. When the transaction has no `payment_allocations` rows, that function logs `has no allocations; refund reverses no charge` and returns. After that, the webhook writes the transaction's net and status as refunded.
- **Failure:** An owner paid $300 dues online before the merge, or on `main` since the schema apply, or the payment came in with the 1033 import. The board refunds it in Stripe. The transaction shows as refunded, but the charge stays `paid` with `amount_paid` 300. The household now has its money back and also no balance owing. Before this branch, the same refund moved the charge back to open.
- **Live check:** `payment_allocations` holds rows for only 2 organizations (the two demo communities, 51 and 69 rows). Every other org's payments have none.
- **Fix:** Keep a fallback for transactions with no rows. Either restore the old unwind (`metadata.charge_ids`, or `payment_request`, newest due first), or, better, write a one-time backfill script that makes `payment` and `credit` rows for every succeeded transaction from `payment_request` and `metadata.charge_ids`. The 1033 import needs that backfill too (see "For the 1033 migration").

### 2. Important: offline payments booked before this branch can never be reversed, and fund balances leave them out

- **Where:** `core/server/api/org/payments/[id]/reverse.post.ts:174`; `core/shared/funds/balances.ts` (`fundBalances` sums `payment_allocations`).
- **Reversal failure:** For a cheque recorded before the merge, or recorded through `main`'s `record.post.ts` (which writes no allocations), the admin gets 409 "recorded before payments were split across charges". There is no other way to undo it. Bounced cheques from imported legacy data can't be entered.
- **Balance failure:** Fund balances, `dueToFunds` and the per-fund report come only from allocations. A community that collected $40k before the merge shows Operating at its opening balance plus post-merge receipts only, while its expenses (`payment_expenses`) are all counted. The fund therefore looks overdrawn.
- **Fix:** The same backfill as finding 1. Until it exists, either hide fund balances for orgs with unallocated succeeded transactions, or count them into Operating as a computed line.

### 3. Important: a refund replay can reverse a charge twice when part of it was paid outside allocations

- **Where:** `core/server/utils/allocations.ts:457-479` (`linesNotYetOnCharges`, the `moved` test at line 478).
- **What it does:** On a resend after a partial failure, a charge counts as already moved only if `amount_paid` equals the sum of all allocation rows on it.
- **Failure:** A charge of $200 has $100 paid by a legacy payment with no rows, and $100 paid online through allocations. Stripe refunds the online $100. The first delivery writes the refund rows and moves the charge to `amount_paid` 100, then fails before the net is written, so Stripe resends. On the resend the allocation sum is 0 but `amount_paid` is 100, so the charge reads as "not moved" and is reversed again, to 0. The charge now owes $200 though only $100 was refunded.
- **Fix:** Record per refund that the charges were moved, for example a `charges_applied_at` on the refund rows or a key in transaction metadata. Don't infer it from totals. The backfill in finding 1 also closes this.

### 4. Important: concurrent payments on the same charge lose an update and over-allocate

- **Where:** `core/shared/funds/allocate.ts:326`, `core/server/utils/allocations.ts:151-189` (`applyChargeUpdates`), `core/server/api/org/payments/record.post.ts:294`.
- **The race:** Charge updates are read-modify-write deltas (`amount_paid + d`) on a row read before the allocation write, and nothing locks the charge.
- **Failure:** A Stripe webhook for a $100 charge and an offline record of a cheque for the same charge arrive within the same second, both read `amount_paid` 0, and both allocate $100 to it. Allocations on the charge now total $200 and the Operating fund is up $200. The second update clamps `amount_paid` to 100. The extra $100 is not the member's credit, so it is never applied or refunded as credit. The same holds for two board members recording at once with different client keys. The QuickBooks mirror is not affected: it settles from absolute allocation sums (`chargeSettlement`).
- **Fix:** After writing rows, settle each touched charge from the sum of its allocations, as the mirror already does, and not by a delta. Then, if a charge's allocations exceed its amount, move the excess to a `credit` line in the same transaction.

### 5. Important: two reversals of one offline payment can take back more than it holds

- **Where:** `core/server/api/org/payments/[id]/reverse.post.ts:172-176`, which passes `rows` to `reverseTransaction` (allocations.ts:368).
- **The race:** The "left to reverse" check and the reversal lines are computed from the batch read at request start. A second reversal with a different client key, from another tab or another admin, gets a different `refund_ref`, so its dedupe keys don't collide.
- **Failure:** On a $500 payment, two admins each reverse $500 (one "returned", one "entered in error"). Both pass the check and both write −$500 lines. The charges are clamped at 0, but the allocation sums and fund balances drop by $1,000, and the transaction net is written as 0 twice.
- **Fix:** Re-read the rows just before writing and refuse if the held amount changed. Or key the reversal per transaction sequence (`offline:<tx>:<n>`, with `n` the count of prior reversals) so the second write hits `RECORD_NOT_UNIQUE`.

### 6. Important: an offline payment whose allocation write fails is left booked with nothing applied, and a retry can't repair it

- **Where:** `core/server/api/org/payments/record.post.ts:260-305`.
- **Failure:** The transaction is created first, with `stripe_payment_intent_id = offline_<clientKey>`. If `allocateTransaction` then throws (a Directus 5xx or timeout on `createItems` or a charge update), the route returns 500. The recorder retries with the same key: `replayOf` finds the transaction and returns "replayed" with empty allocations, so the charges never move. The cheque counts in the transaction list and `net`, but the household still owes. Fund balances miss it as well.
- **Fix:** In `replayOf`, when the prior transaction has no `payment`/`credit` rows, finish the booking (`allocateTransaction` with the dedupe keys on) and don't just report it. Or create the transaction as `pending` and commit it after the rows, as the QuickBooks writer already does.

### 7. Important (deploy): the branch's safety depends on two env flags that are only set in one local `.env`

- **Where:** `core/shared/funds/dedupe.ts` (`fundsDedupeKeysOn`), `core/server/utils/allocations.ts` (`receivablesFieldsOn`). Plan doc §"Schema status": "`FUNDS_DEDUPE_KEYS=1` and `RECEIVABLES_FIELDS=1` set in the local `.env` (Vercel environments still to set)". Main's `.env` has neither.
- **Failure:** If the branch deploys without `FUNDS_DEDUPE_KEYS=1`, the replay guards for concurrent refund deliveries, billing-worker credit application and QuickBooks mirror rows are off, though the unique field exists live. Two overlapping billing-worker runs can apply the same credit twice. Without `RECEIVABLES_FIELDS=1`, offline payments put method, reference and day received into `notes`, though the columns exist live, and deposits are refused. That data then has to be migrated later.
- **Fix:** Now that the schema is applied, make both checks default on, or set both flags in Vercel before the merge ships. Removing the flags is simpler; the schema is live.

### 8. Pre-existing, made worse: the webhook swallows allocation errors

- **Where:** `core/server/api/stripe/webhook.post.ts`, `allocatePaymentSafely` (about line 845).
- **Failure:** As before this branch, an allocation failure is logged and the webhook answers 200. The difference now is that the transaction row is the replay guard and the allocation rows are the books. Stripe never resends, so the payment stays unapplied and out of every fund balance until someone notices the log line. Finding 6 is the same gap on the offline path.
- **Fix:** Rethrow. A duplicate transaction is already treated as a replay (the `isRecordNotUnique` catch), so the resend needs to finish allocations for an existing transaction that has none. That is the same "complete an unfinished booking" helper as finding 6.

### 9. Nit: `GET /api/org/funds` writes on read

- **Where:** `core/server/utils/funds.ts:119-150`, `ensureFunds`, reached from GET routes.
- **What happens:** The first page view in any community creates Operating and Reserve funds. The race is handled: the loser is deleted, and `operatingFundOf` agrees on the winner. But viewing a page by an owner, or loading the funds route in a community at the Records level, now creates `finance_funds` rows. Live, 7 orgs already have 2 funds each.
- **Why it matters:** This is harmless, but the 1033 importer should create the community's funds itself, with real names and opening balances, before anyone opens Money. Otherwise it has to rename or reuse the seeded "Operating" and "Reserve".

### 10. Nit: QuickBooks gaps the branch itself lists as not fixed

These are listed in `docs/plan-funds-and-ar.md` §9, step 14, "Listed, not fixed". The ones that touch money:

- (3) A fund-map change does not re-fund charges that are already mirrored.
- (5) A crash between a page's transaction commit and its charge settle leaves `amount_paid` stale until the invoice changes again.
- (13) A refresh token can be lost if the reseal write fails after Intuit has rotated it.
- (7) The cron sets no `maxDuration`.

None of these blocks a merge while no community has QuickBooks connected. Live, `quickbooks_links` is empty, and `bank_accounts` holds 2 rows, both from the demo seed. They do block turning QuickBooks on for a real community.

## Security and tenancy (no blocking findings)

- **Org gating on routes:** Every new `/api/org/**` route derives access from the caller's membership of the `orgId` it names, through `orgMembersSpec` with `fundsViewerFrom`, `receivablesViewer`, `bankViewerFrom`/`bankGate`, `quickbooksGate`, `requireReportWriter` or `requireAdminAccess`. Rows are read through an `organization` filter, and charge ids from the client are re-read through the org and member filter (`record.post.ts`, `readChargesForAllocation`). No route trusted a client-sent org for writes without a gate. The routes with no visible `require*` in the grep (`funds/index.get`, `funds/[id].get`, `funds/report.get`, `receivables/*.get`) all gate through those viewer helpers.
- **Owner vs board data:** The owner shape of `/api/org/funds` returns only `owner_visible` funds, with balance, target and progress, and no per-row detail. Financial reports filter by `mayReadReport`, and their PDFs go through `mayOpenFinancialReportFile` in the asset proxy (`assets/[id].get.ts`). A marked file that no report names is served to no one.
- **QuickBooks OAuth:** The state is HMAC-signed, expires after 10 minutes, and is bound to the org, the user and a nonce cookie, all compared in constant time. The callback requires the same session user and re-checks `canConnect` before it spends the code. Tokens are sealed through `sealedColumnsOf`. Error redirects carry only a reason slug.
- **Webhooks:** The Intuit webhook does an HMAC-SHA256 over the raw body with `timingSafeEqual`, answers 503 without a verifier, logs nothing of the body, and only sets `dirty_since`. There is no Plaid webhook: bank sync is a cron behind `cronJobHandler`, which takes CRON_SECRET or an app admin.
- **Stripe pay gates:** The payment-intent route now refuses charges at the Records level, while QuickBooks leads, and on mirrored charges. In-flight intents still book.

## Schema against the live Directus (checked read-only on 2026-12-05)

All five create scripts are applied live: `create:funds` (earlier), `create:funds-dedupe`, `create:financial-reports`, `create:receivables`, `create:bank` and `create:quickbooks`.

| Collection / field | Live |
|---|---|
| `finance_funds` (18 fields), `fund_transfers` (17), `payment_allocations` (12), `payment_deposits` (13), `bank_accounts` (17), `bank_transactions` (22), `hoa_financial_reports` (19), `quickbooks_links` (22), `quickbooks_customer_map` (15), `quickbooks_fund_map` (10), `quickbooks_sync_runs` (11) | present |
| `payment_allocations.organization, transaction, fund, kind, amount, date` | NOT NULL, meta required |
| `payment_allocations.dedupe_key` | nullable, **unique** |
| `payment_expenses.fund`, `payment_requests.fund`, `payment_schedules.fund` | **nullable**, not required |
| `payment_requests.source, qbo_realm, qbo_id`; `payment_transactions.method, reference, received_on, deposit, recorded_by, qbo_realm, qbo_id` | nullable |
| `payment_transactions.stripe_payment_intent_id` | nullable, **unique**, meta required |
| `hoa_organizations.allocation_order` | nullable, default `due_date_then_type` |
| finance level | not a field: `hoa_organizations.modules.finance_level` (JSON) |
| `bank_connections` | does not exist (bank feeds use `hoa_connections`, category `bank_feed`) |

**Does `main` break against this schema?** No. Every field `main` does not know is nullable, and the four NOT NULL fields are on new collections that `main` never writes. `main`'s writers keep working. The cost is the silent one in findings 1–2: every payment `main` books from now until the merge has no allocations.

One live detail matters for the importer: `stripe_payment_intent_id` is unique and meta-required. Imported legacy transactions need a unique value there; the branch uses `offline_<uuid>` for offline payments and `qbo_<realm>_<Entity>_<id>` for QuickBooks ones.

## Merge readiness

- **Conflicts:** `git merge-tree --write-tree main refs/heads/claude/funds-ar-b51a1f` reports none. Six files changed on both sides and merge automatically: `MemberDashboardPage.vue`, `useConnections.ts`, `connections/demo.ts`, `connections/categories.ts`, `package.json` and `tests/server/connections-demo.test.ts`. `email-list-reads.ts` and the meeting date fixes on `main` are not touched by the branch.
- **Branch alone:** 483 test files and 8270 tests pass. `nuxt typecheck` exits 0.
- **Merged tree (main + branch):** `nuxt typecheck` exits 0. Suite: 487 test files and 8302 tests pass. The suite has no test that books a payment and then refunds a transaction with no allocation rows, which is why findings 1–3 pass CI.
- **Before shipping:** Set `FUNDS_DEDUPE_KEYS` and `RECEIVABLES_FIELDS` in Vercel, or default them on (finding 7). Set the Plaid and Intuit keys in Vercel; until then those routes answer 503 by design. The two new crons (`/api/bank/sync` daily, `/api/quickbooks/sync` every 10 minutes) start on deploy, and both do nothing when no links or connections exist.

## For the 1033 migration (what this branch makes real)

- Import legacy payments **with** `payment_allocations` rows: `kind` `payment` per charge paid, one `credit` row on Operating for any overpayment, and `date` set to the day received. Without them, findings 1–3 apply to every imported payment: refunds and reversals won't touch their charges, and fund balances leave them out.
- Create the funds first (`finance_funds`: Operating with `kind=operating`, plus reserves), with the right opening balances. Each charge's `fund` and each allocation's `fund` must point at them. Do this before anyone opens Money, or `ensureFunds` seeds "Operating" and "Reserve" (finding 9).
- Give each imported transaction a unique `stripe_payment_intent_id`, for example `legacy_<source id>`. Leave `dedupe_key` null on legacy rows: it is unique, and null is allowed many times.
- If the community's finance level is set in `modules.finance_level`, below Track the funds list shows Operating only. The rows stay on record either way.
