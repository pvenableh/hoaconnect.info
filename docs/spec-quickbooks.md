# Spec — QuickBooks Online (Phase 5)

Plan: `docs/plan-funds-and-ar.md` §1, §6, §8, §9 Phase 5, §10.2, §12 R2. House style and settled rules: `docs/spec-funds.md`, `docs/spec-receivables.md`, `docs/spec-connections.md`. Written 2026-12-04 from branch `claude/funds-ar-b51a1f` at `7e43bcee`. Every organization on the instance is test data: no migration or backfill.

> Superseded 2026-12-22 by `docs/plan-fund-ledger.md`: HOA Connect keeps the books itself, and QuickBooks is frozen (its push and write work sits behind `QUICKBOOKS_PUSH`, off). This mirror stays read-only. Original text: QuickBooks is the general ledger. HOA Connect keeps a read-only copy of a community's receivables (customers, invoices, payments, credits) so balances, statements, aging and fund reports work. One source of truth per community; never both ways on the same object.

This spec's build order replaces the Phase 5 outline in plan §9. The operator has no Intuit developer app yet: everything up to step 12 is built and tested against hand-written fixtures and a no-network demo adapter; steps 13 and 15 wait on the operator's keys ("What the operator supplies").

## 1. Plan claims re-checked

Confirmed: no QuickBooks code beyond the `quickbooks` finance feature at Track (`core/shared/finance/levels.ts:25,39,56`), the level picker hiding it as unbuilt (`app/components/Finance/LevelPicker.vue:36-37`) and the handover text "for example QuickBooks" (`core/shared/transition/plan.ts:495`). Connections is built and applied on the instance (`d49ba062`, types regenerated after the apply; spec-connections "Built"). Wrong, missing or out of date:

1. **The final sync cannot be a handover item.** Handover items are "Deliberately NOT a `TransitionStep`" and never executed (`core/shared/transition/plan.ts:175-190`). The final sync is a new `StepKind` (`:136-144`) run by the executor (`core/server/utils/transition-execute.ts:73`), and `TRANSITION_SCHEMA_VERSION` (`plan.ts:43`) goes to 2. A failed step stops every later step (`transition-execute.ts:71-216`), so this one must never throw (Q7).
2. **Connections are pass-through; QuickBooks stores.** spec-connections "Pass-through, not stored" and the view log fit door photos, not a mirror. QuickBooks reuses the sealed secret, the registry and `withConnection`, and logs sync runs instead of views.
3. **Credentials are typed by an admin today.** `AdapterEntry.credentialFields` (`core/server/connections/index.ts:37-42`) feed `POST connections` (`core/server/api/org/connections/index.post.ts:68-70`). QuickBooks credentials come only from the OAuth callback; the create route must refuse `quickbooks`.
4. **Nothing writes a sealed secret back.** `withConnection` writes status fields only (`core/server/connections/call.ts:134`, `:157-220`). Intuit rotates the refresh token on every refresh (R2), so the adapter needs a write path that reseals before the new access token is used.
5. **The 10-second timeout covers the whole run** (`call.ts:44`, `:179-186`). A backfill page fits; a sync pass does not. The worker passes its own budget and the adapter aborts each fetch at 10 s.
6. **Adding a category forces an add-on.** `CONNECTION_ADDON_BY_CATEGORY` is an exhaustive `Record<ConnectionCategory, AddonKey>` (`core/shared/billing/addons.ts:140-143`). Pricing is open (Q11), so the map becomes partial and `accounting` has no add-on until priced. Categories and providers: `core/shared/connections/records.ts:17,26,30`; schema choices are dropdown meta (`scripts/create-connections-collections.ts:180-188`).
7. **The nightly sweep deletes paused connection rows** after 90 days (`core/server/connections/sweep.ts:6-9`). Mirror rows and the link must not hang off `hoa_connections` by CASCADE.
8. **A charge needs a member.** `payment_requests.member` is required (`core/types/directus.ts:3069`); a QuickBooks customer maps to a unit and the member billed for it. `source` has no `quickbooks` value (`:3090`).
9. **Mirror writes lean on two unapplied schema changes.** Payment `method`/`received_on` sit behind `RECEIVABLES_FIELDS` (`core/server/utils/allocations.ts:500-506`, spec-receivables step 2 waiting); `dedupe_key` (`directus.ts:3094`) behind `FUNDS_DEDUPE_KEYS` (plan §9). Both are prerequisites of step 7 going live, not of building it.
10. **Classes are per line, location per transaction; Plus caps classes at 40, Simple Start and Essentials have none** (R2). Fund mapping takes classes and items; a class on the line wins.
11. **No read-only scope.** `com.intuit.quickbooks.accounting` grants write; "read-only" is enforced by the v1 adapter having no write method.
12. **Prerequisite, explicit:** Connections applied on the instance (done) and `CONNECTIONS_SECRET_KEY` set in every environment (spec-connections operator to-do 3, open).

## 2. Records

`scripts/create-quickbooks.ts`, `pnpm create:quickbooks`, idempotent, `--dry-run`, house style of `scripts/create-receivables.ts`. New collections have no policy entry (permission level none); every read and write is a route or the worker on the app token.

**`hoa_connections`** (exists): `category` gains `accounting`, `provider` gains `quickbooks` (choices meta). `demo` serves `accounting` too. Sealed JSON: `{ accessToken, refreshToken, accessExpiresAt, refreshExpiresAt, realmId }`; `secret_hint` null; `settings` unused.

**`quickbooks_links`** — the connection's QuickBooks side and its cursor; outlives the connection row.

| Field | Type | Null / default | Notes |
|---|---|---|---|
| `organization` | M2O, CASCADE | required | |
| `connection` | M2O `hoa_connections`, SET NULL | null | Null once disconnected or swept |
| `realm_id` · `company_name` | string ≤ 32 · ≤ 120 | required | Company id; name from CompanyInfo |
| `environment` | sandbox · production · demo | required | |
| `mode` | quickbooks_leads · app_leads | `quickbooks_leads` | `app_leads` refused until built (Q1) |
| `status` | backfilling · live · failing · frozen | `backfilling` | Frozen: disconnected or replaced; rows kept |
| `cutover_date` | date | null | Company change: nothing dated before it is imported |
| `backfill_cursor` | JSON | null | `{ entity, startPosition }`; null when done |
| `cdc_since` | timestamp | null | Next change-data-capture start |
| `dirty_since` | timestamp | null | Set by the webhook, cleared by a pass |
| `lease_until` · `lease_owner` | timestamp · string ≤ 40 | null | One writer per realm (tokens and rate limits) |
| `connected_by` · `connected_at` · `disconnected_by` · `disconnected_at` | user · timestamp | | Author set in a second write |
| `last_run_at` · `last_error` | timestamp · string ≤ 300 | null | Our sentence, never Intuit's body |

One link not `frozen` per organization (route-checked).

**`quickbooks_customer_map`**: `organization` (CASCADE), `link` (M2O, CASCADE), `qbo_customer_id` (≤ 40), `display_name` (≤ 120), `address` (≤ 200, snapshot for matching), `unit` (M2O `hoa_units`, SET NULL), `member` (M2O `hoa_members`, SET NULL, the member billed), `status` (unmatched · suggested · confirmed · ignored), `score` (integer), `confirmed_by` · `confirmed_at`, `needs_backfill` (boolean). Unique per (`link`, `qbo_customer_id`), route-checked. Every QuickBooks customer gets a row on backfill, so matching never calls Intuit.

**`quickbooks_fund_map`**: `organization`, `link`, `qbo_kind` (class · item), `qbo_id`, `qbo_name`, `fund` (M2O `finance_funds`, RESTRICT, null = Operating), `request_type` (items only: monthly_dues · assessment · late_fee · other, null = other).

**`quickbooks_sync_runs`** (append-only log): `organization`, `link` (SET NULL), `trigger` (connect · cron · webhook · manual · transition), `started_at`, `finished_at`, `outcome` (ok · partial · rate_limited · failed), `calls` (integer), `counts` (JSON: created, updated, voided, held, unmapped), `error` (≤ 300). Kept one year; the connections sweep gains the task.

**Mirror fields on existing collections**: `payment_requests.source` gains `quickbooks`, `source_id` holds the QuickBooks invoice id, new `qbo_realm` (≤ 32); `payment_transactions` gains `qbo_realm`, and its required `stripe_payment_intent_id` is `qbo_<realm>_<Entity>_<id>` (the replay key, as `offline_<clientKey>` is for checks). `method` gains `credit_memo` (Q5). No change to `payment_allocations`; mirrored payments write `payment`/`credit` rows through `allocateExplicit`, a deleted or re-applied payment writes `refund` rows with `refund_ref = qbo:<realm>:<id>:v<SyncToken>`.

**Seeds.** None in the script. The demo adapter's sample company (§5) is the only seed; it is not put on the public demo community (Q8).

**Export map** (`core/shared/export/collections.ts`): `quickbooks_links`, `quickbooks_customer_map`, `quickbooks_fund_map` direct, `BOTH` (a successor manager needs the matching); `quickbooks_sync_runs` `full` only. `hoa_connections` keeps `secret` stripped in every tier.

**Community Ledger** (`core/shared/ledger/events.ts`, builders in `entries.ts`). No entry per mirrored row.

| Event | Visibility | Summary |
|---|---|---|
| `quickbooks_connected` | board | "Harbor Books (QuickBooks) connected by {actor}. QuickBooks now leads invoices and payments." |
| `quickbooks_backfill_done` | board | "Copied 1,240 invoices and 1,198 payments from QuickBooks; 3 customers wait on matching." |
| `quickbooks_disconnected` | board | "QuickBooks disconnected by {actor}. 2,438 copied rows are kept, read-only." |
| `quickbooks_company_changed` | board | "QuickBooks company changed from Harbor Books to Harbor HOA; nothing before Dec 4 is imported from the new one." |

## 3. Who sees what

`core/shared/quickbooks/access.ts` (pure), from the role context and `money-access`.

| Record / action | Owner | Board seat | Manager with `billing` | Admin |
|---|---|---|---|---|
| Connect, disconnect, change company | — | — | — | yes |
| Fund mapping (class/item → fund) | — | — | — | yes |
| Customer matching: suggest, confirm, ignore | — | — | yes (Q2) | yes |
| Status, sync runs, unmatched count | — | read (`money:read`) | read | read |
| Sync now | — | — | yes | yes |
| Mirrored charges, payments, credits | own, as any charge, marked "From QuickBooks" | as `money:read` today | as receivables | yes |
| Record, edit, waive, reverse, late fee on a QuickBooks-led community | — | refused | refused | refused (Q6) |

Members see nothing of the connection itself; its routes answer them 404, as Connections do.

## 4. Routes

Under `core/server/api/`, session required unless noted, `orgId` in query or body, `requireModule(event, orgId, "quickbooks")` on every org route.

| Route | Gate | Does |
|---|---|---|
| `GET org/quickbooks` | read | Link, mode, status, company, last run, counts, unmatched and unmapped totals. Never the secret |
| `POST org/quickbooks/connect` | admin | `{ provider: "quickbooks" \| "demo" }`. QuickBooks: signed `state` (org, user, nonce, 10 min) and nonce cookie, answers `{ url }` of Intuit's authorize page; 503 `not_configured` without client id; 403 `demo_sample_only` on the demo community. Demo: creates connection and link at once |
| `GET quickbooks/callback` | session + state | Verifies state and cookie, exchanges the code, reads CompanyInfo, seals tokens, creates `hoa_connections` + `quickbooks_links` (freezing a previous link: company change), `quickbooks_connected`, starts the backfill pass; redirects to Setup › QuickBooks with `?connected=1` or `?error=<reason>` |
| `POST org/quickbooks/disconnect` | admin | Revokes at Intuit (failure logged, not fatal), deletes the connection row, link `frozen`, `quickbooks_disconnected` |
| `GET org/quickbooks/customers` · `POST org/quickbooks/customers/match` | admin, `billing` | Matching list with suggestions; batch confirm/ignore `{ customerId, unitId, memberId }`; confirm sets `needs_backfill` |
| `GET` · `PUT org/quickbooks/funds` | read · admin | Classes and items with their fund and request type |
| `POST org/quickbooks/sync` | admin, `billing` | One bounded pass (25 s) under the lease; 409 `sync_running` when held |
| `GET org/quickbooks/runs` | read | Sync log, paged |
| `POST quickbooks/webhook` | Intuit signature | Raw body, `intuit-signature` verified; sets `dirty_since` on each known realm's link; answers 200 fast; unknown realm ignored; bad signature 401 |
| `GET quickbooks/sync` | cron (`cronJobHandler`) | Every 10 min (`vercel.json`): dirty links first, then links due (1 h), then backfills; each pass bounded, all within the function budget |
| `GET quickbooks/disconnected` | none | Intuit's Disconnect URL: a plain page saying the connection ends in HOA Connect at the next sync |

Every app write path refuses while a community's link is not frozen and `mode = quickbooks_leads`: `POST money/charges`, charge corrections, `POST payments/record`, `payments/[id]/reverse`, assessment publish, schedules; the billing worker skips generation and late fees for it; the Pay button hides on mirrored charges (Q3). As built, the check is `accountingLead(orgId)` in `core/server/utils/quickbooks.ts`, reached through `requireNoAccountingLead` and `refuseWhileQuickbooksLeads` (41 sites); 409 `quickbooks_leads`. This is the behaviour with `QUICKBOOKS_PUSH` unset. With it set, the lock is per kind of record (decision 6, amended).

## 5. Modules

Money in cents inside, dollars at the edges.

**Pure (`core/shared/quickbooks/`)**
- `oauth.ts`: `authorizeUrl(input: { clientId; redirectUri; state; env }): string` (scope `com.intuit.quickbooks.accounting`); `tokensFrom(resp, now: Date): QboTokens` (`accessExpiresAt` from `expires_in` 3600, `refreshExpiresAt` from `x_refresh_token_expires_in`); `needsRefresh(t: QboTokens, now: Date, skewMs = 300_000): boolean`; `rotate(prev: QboTokens, resp, now): QboTokens` — always takes the new refresh token, throws when it is missing.
- `state.ts`: `signState(p: { orgId; userId; nonce; exp }, key: Buffer): string`; `verifyState(state, cookieNonce, key, now): { orgId; userId } | null` (HMAC, constant-time, expiry).
- `rate-limit.ts`: `createRealmLimiter(opts = { perMinute: 500, perSecond: 10 }, now: () => number): { take(): { ok: true } | { ok: false; waitMs: number } }` — sliding windows; `retryAfterMs(status: number, headers): number | null` (429 → 60 000 unless a header says otherwise).
- `match.ts`: `suggestMatches(customers: QboCustomer[], units: MatchUnit[]): Array<{ customerId; unitId: string | null; memberId: string | null; score: number; reason: "unit_number" | "address" | "name" | "none" }>` — normalized unit number in name or address first, then owner name; ties stay unmatched; never confirms.
- `mirror.ts`:
  - `mirrorKey(realm, entity: "Invoice" | "Payment" | "CreditMemo", id, fundId?: string): string`.
  - `invoiceToCharges(inv: QboInvoice, ctx: MirrorCtx): { charges: ChargeDraft[] } | { held: "customer_unmatched" | "before_cutover" }` — groups lines by fund (class, else item, else Operating); one charge per (invoice, fund), `source: quickbooks`, `source_id`, `qbo_realm`, member and unit from the map, amount in cents, due date, title from DocNumber.
  - `paymentToTransaction(p: QboPayment, ctx): { tx: TxDraft; picks: Array<{ chargeKey; cents }>; unappliedCents: number } | { held }` — `LinkedTxn` invoice amounts spread over that invoice's fund charges in the org's apply order; unapplied → credit. `creditMemoToTransaction` the same with `method: credit_memo`.
  - `planUpserts(existing: MirrorRow[], incoming: Draft[], deletedIds: string[]): { creates; updates; voids; reallocations }` — keyed by `mirrorKey`; skips a row whose `LastUpdatedTime` is not newer; a voided or deleted invoice cancels its charges (`withdrawn_reason: "Voided in QuickBooks"`); a changed or deleted payment reverses all its lines and, if still present, books them again under the next version.
- `cursor.ts`: `BACKFILL_ORDER = ["CompanyInfo", "Class", "Item", "Customer", "Invoice", "CreditMemo", "Payment"]`; `nextBackfillQuery(cursor, cutover): { entity; query; startPosition } | null` (MAXRESULTS 1000); `advance(cursor, got: number)`; `changePlan(cdcSince, now): { kind: "cdc"; since } | { kind: "reconcile" }` — reconcile (re-list every id, cancel what is gone) when `cdcSince` is older than 29 days (CDC keeps 30, R2 unconfirmed).

**Server**
- `core/shared/connections/categories.ts`: `AccountingAdapter { category: "accounting"; test(); companyInfo(); query(entity, { where?, startPosition, maxResults }): Promise<{ items; total }>; changedSince(entities, since): Promise<Record<entity, Array<item | { id; deleted: true }>>>; push?: AccountingPush }` — `AccountingPush` (createInvoice, receivePayment) designed now, built with `app_leads` (Q1).
- `core/server/connections/index.ts`: `AdapterEntry.oauth?: true` (no credential fields; create route refuses it); `AdapterContext.saveCredentials(next): Promise<void>`, implemented in `call.ts` by resealing and writing `secret` and `key_version` before returning.
- `core/server/connections/quickbooks.ts`: base by environment (`sandbox-quickbooks.api.intuit.com` / `quickbooks.api.intuit.com`), `minorversion` pinned, `limiter.take()` before every call, refresh when `needsRefresh` and once on a 401, then `saveCredentials`; 429 throws `RateLimited(waitMs)`; `invalid_grant` → `provider_auth` (link `failing`).
- `core/server/connections/demo.ts`: `demoAccountingAdapter()` from `tests/fixtures/quickbooks/` shapes copied into `core/shared/demo/quickbooks-sample.ts`; no network; `changedSince` returns nothing.
- `core/server/quickbooks/oauth.ts`: `exchangeCode`, `refreshTokens`, `revokeToken` (Intuit's token and revoke endpoints, 10 s each).
- `core/server/quickbooks/webhook.ts`: `verifyIntuitSignature(raw: Buffer, header: string | null, verifier: string): boolean` (base64 HMAC-SHA256, `timingSafeEqual`); `realmsOf(body): string[]`.
- `core/server/quickbooks/sync.ts`: `takeLease(linkId, owner, ms)` (conditional update, re-read to confirm); `runSyncPass(link, { budgetMs, trigger }): Promise<SyncRunResult>` — backfill page by page saving the cursor after each, else CDC or reconcile, then `needs_backfill` customers; writes in one batch per page; stops on budget or `RateLimited` (`partial` / `rate_limited`), always writes the run row and releases the lease.

## 6. Pages

No file under `app/components/ui` changes.

- **Setup › QuickBooks** (`app/pages/[slug]/admin/settings/quickbooks.vue`, admin; read-only status for `billing` and board seats on `/manage/quickbooks`): Connect (Intuit's button), the sample company on test orgs, status, last sync, Sync now, Disconnect behind a confirm, a Runs tab. Mode shows "QuickBooks leads" only.
- **Matching** (`app/components/QuickBooks/CustomerMatching.vue`): customers with the suggested unit and member, confirm or change, ignore; bulk-confirm high scores; unmatched count badge.
- **Fund mapping** (`app/components/QuickBooks/FundMapping.vue`): classes and items with a fund picker (`FundPicker.vue`) and, for items, a charge type.
- **Mirrored rows** in charges, receivables, the owner pages: a "From QuickBooks" badge and no write actions.
- **Nav** (`core/shared/nav/registry.ts`, `tests/shared/fixtures/nav-gate-baseline.json`): `quickbooks` in Setup (`mod("quickbooks")`); `LevelPicker.vue` drops `quickbooks` from the unbuilt list.

## 7. Tests (fixtures, no network)

Fixtures in `tests/fixtures/quickbooks/` (`company-info`, `customers`, `classes`, `items`, `invoices`, `payments`, `credit-memos`, `cdc`, `webhook`, `token`, `token-refresh`), hand-written from Intuit's documented samples, invented people. `fetch` is stubbed in every server test.

- `tests/shared/quickbooks-oauth.test.ts`, `quickbooks-state.test.ts`: URL, expiry maths, rotation always replaces the refresh token, missing one refused; state tamper, expiry, nonce mismatch.
- `tests/shared/quickbooks-rate-limit.test.ts`: 10 in a second, 500 in a minute, wait times, 429 → 60 s.
- `tests/shared/quickbooks-match.test.ts`: unit number in name, address, owner name, ties unmatched, no units.
- `tests/shared/quickbooks-mirror.test.ts`: multi-fund invoice split, class beats item, unmapped → Operating, held on unmatched and before cutover; payment over several invoices, unapplied credit, credit memo; `planUpserts` idempotent on a second identical run, older update skipped, void cancels, edited payment reversed and rebooked, cents to the cent.
- `tests/shared/quickbooks-cursor.test.ts`: order, paging, resume, CDC vs reconcile at 29 days.
- `tests/server/quickbooks-adapter.test.ts`: refresh before expiry, refresh on 401 then one retry, `saveCredentials` before use, `invalid_grant` → failing, 429 → `RateLimited`, 10 s abort.
- `tests/server/connection-secrets.test.ts` (extend): `saveCredentials` reseals with the current key.
- `tests/server/quickbooks-routes.test.ts`: every §3 row; connect refuses without config and on the demo community; callback state checks; disconnect freezes; `POST connections` refuses `quickbooks`; members 404.
- `tests/server/quickbooks-webhook.test.ts`: valid, invalid and missing signature, unknown realm, dirty flag only.
- `tests/server/quickbooks-sync.test.ts` (demo adapter and fixtures): backfill resumes from the cursor; second pass writes nothing; lease refuses a second runner; budget stop is `partial`.
- `tests/server/quickbooks-lead-lock.test.ts`: each app write path 409 while QuickBooks leads, open again once frozen; billing worker skips.
- `tests/shared/transition-plan.test.ts` (extend): `final_sync` after `promote_admin` and before `revoke_grants`, only with a live link; executor reports a failed sync as skipped.
- `tests/shared/export-collections.test.ts`, `ledger-visibility.test.ts`, `nav-registry.test.ts`, `finance-levels.test.ts`: pass with the new entries.

## 8. Build order

Each step: merge `main` first, one writer, commit locally, report in ten lines. Per step: its own tests and lint on touched files; the full suite and typecheck once, in step 14.

1. **Schema script, types, export map, ledger keys.** Sonnet. Depends on: Decided. Files: `scripts/create-quickbooks.ts`, `package.json` (`create:quickbooks`), `core/types/directus.ts` (hand-written), `core/shared/export/collections.ts`, `core/shared/ledger/events.ts`. Test: `pnpm vitest run tests/shared/export-collections.test.ts tests/shared/ledger-visibility.test.ts`. Done when: `pnpm create:quickbooks --dry-run` output is shown to the operator.
2. **Operator applies the schema.** Operator, then Haiku. Depends on: 1. Files: none, then `core/types/directus.ts`. Test: `pnpm generate:types` then `git diff --stat core/types/directus.ts`. Done when: applied on the operator's word, a second run skips everything, types match.
3. **Pure plumbing.** Sonnet. Depends on: Decided (parallel with 1). Files: `core/shared/quickbooks/{oauth,state,rate-limit,match,cursor,access}.ts`, their tests. Test: `pnpm vitest run tests/shared/quickbooks-{oauth,state,rate-limit,match,cursor}.test.ts`. Done when: §7's cases pass.
4. **Mirror and sync-direction design.** Opus. Depends on: Decided (parallel with 1). Files: `core/shared/quickbooks/mirror.ts`, `core/shared/funds/dedupe.ts` (qbo keys), `tests/shared/quickbooks-mirror.test.ts`. Test: `pnpm vitest run tests/shared/quickbooks-mirror.test.ts tests/shared/funds-allocate.test.ts`. Done when: a second identical run plans nothing and every transaction's allocations sum to its net.
5. **Connections extension and demo adapter.** Sonnet. Depends on: 3. Files: `core/shared/connections/{records,categories}.ts`, `core/shared/billing/addons.ts` (partial map), `core/server/connections/{index,call,demo}.ts`, `core/server/api/org/connections/index.post.ts`, `core/shared/demo/quickbooks-sample.ts`, fixtures. Test: `pnpm vitest run tests/server/connection-secrets.test.ts tests/server/connections-routes.test.ts tests/server/security-routes.test.ts`. Done when: rotated credentials reseal; Swiftlane and Verkada tests unchanged.
6. **QuickBooks adapter and OAuth.** Sonnet. Depends on: 5. Files: `core/server/connections/quickbooks.ts`, `core/server/quickbooks/oauth.ts`, `core/server/api/org/quickbooks/{connect.post,disconnect.post,index.get}.ts`, `core/server/api/quickbooks/{callback,disconnected}.get.ts`, `core/nuxt.config.ts` (runtime config). Test: `pnpm vitest run tests/server/quickbooks-adapter.test.ts tests/server/quickbooks-routes.test.ts`. Done when: the fixture flow connects, refreshes and disconnects with no network.
7. **Sync worker.** Opus. Depends on: 2, 4, 6. Files: `core/server/quickbooks/sync.ts`, `core/server/api/quickbooks/sync.ts`, `core/server/api/org/quickbooks/{sync.post,runs.get}.ts`, `core/server/utils/allocations.ts` (mirror callers), `core/server/connections/sweep.ts` (runs retention), `vercel.json`. Test: `pnpm vitest run tests/server/quickbooks-sync.test.ts`. Done when: backfill resumes, a replay writes nothing, the lease holds.
8. **Webhook receiver.** Sonnet. Depends on: 7. Files: `core/server/quickbooks/webhook.ts`, `core/server/api/quickbooks/webhook.post.ts`. Test: `pnpm vitest run tests/server/quickbooks-webhook.test.ts`. Done when: only a valid signature marks a link dirty.
9. **Lead lock.** Sonnet. Depends on: 2. Files: `core/server/utils/quickbooks.ts`, the write routes in §4, `scripts/billing-worker.ts`, owner Pay button. Test: `pnpm vitest run tests/server/quickbooks-lead-lock.test.ts tests/server/payments-record.test.ts tests/server/funds-routes.test.ts`. Done when: every app write path refuses while QuickBooks leads.
10. **Matching and fund mapping routes.** Sonnet. Depends on: 3, 7. Files: `core/server/api/org/quickbooks/{customers.get,customers/match.post,funds.get,funds.put}.ts`. Test: `pnpm vitest run tests/server/quickbooks-routes.test.ts`. Done when: confirming a customer mirrors its held invoices on the next pass.
11. **Final-sync transition step.** Sonnet. Depends on: 7. Files: `core/shared/transition/plan.ts`, `core/server/utils/{transition-snapshot,transition-execute}.ts`, transition wizard copy. Test: `pnpm vitest run tests/shared/transition-plan.test.ts tests/server/transition-execute.test.ts`. Done when: the step appears only with a live link and a failed sync is skipped, not fatal.
12. **Pages and nav.** Sonnet. Depends on: 6–11. Files: §6. Test: `pnpm vitest run tests/shared/nav-registry.test.ts tests/shared/nav-hubs.test.ts tests/shared/finance-levels.test.ts` plus a browser walk with the sample company. Done when: connect, match, map funds, sync, read mirrored charges and disconnect on a test org at Track as admin, `billing` manager, board seat and owner; light and dark; phone width.
13. **Sandbox live check.** Sonnet. Depends on: 12 and the operator's development keys. Files: fixtures, `quickbooks.ts` readers. Test: the routes in §4 against the sandbox company. Done when: fixtures replaced with real (anonymized) shapes, webhook received through a public URL. **Cannot finish without the operator.**
14. **Review and docs.** Opus (docs Haiku). Depends on: 1–12. Files: the sync and lock paths, plan §6 and §9. Test: `pnpm vitest run` and `pnpm typecheck`. Done when: findings fixed or listed in plan §9; suite green.
15. **Production go-live.** Operator, then Haiku. Depends on: 13, 14 and production keys. Done when: production keys in Vercel Production, one real company connected read-only. **Cannot finish without the operator.**

## What the operator supplies

1. **An Intuit developer account and one app** (QuickBooks Online Accounting scope). It gives development keys and a sandbox company at once, no review.
2. **Environment variables**, per environment: `QUICKBOOKS_CLIENT_ID`, `QUICKBOOKS_CLIENT_SECRET`, `QUICKBOOKS_ENVIRONMENT` (`sandbox` | `production`), `QUICKBOOKS_REDIRECT_URI`, `QUICKBOOKS_WEBHOOK_VERIFIER_TOKEN`; plus `CONNECTIONS_SECRET_KEY` (already required). Development keys go to local `.env` and Vercel Development/Preview; production keys only to Production.
3. **Redirect URIs** registered on the app, exactly: `http://localhost:3000/api/quickbooks/callback` (development keys only), one stable staging host (Vercel preview URLs change per deploy, Intuit matches exactly), `https://app.hoaconnect.info/api/quickbooks/callback`.
4. **Webhooks** on the app, for development and production separately: endpoint `https://app.hoaconnect.info/api/quickbooks/webhook` (staging host for sandbox), entities Customer, Invoice, Payment, CreditMemo, Class, Item; each gives its own verifier token.
5. **App settings for production**: host domain, launch URL, Disconnect URL (`/api/quickbooks/disconnected`), EULA and privacy policy URLs; then the production questionnaire and security assessment (annual, R2) before production keys issue.
6. **Approvals**: `pnpm create:quickbooks` (step 2); and before step 7 goes live, the receivables schema (`RECEIVABLES_FIELDS`) and the funds dedupe keys (`FUNDS_DEDUPE_KEYS`).

Steps 1–12 and 14 need none of this. Step 13 needs items 1–4; step 15 needs 5.

## Questions

1. **Which mode ships first** (plan §10.2). Recommend QuickBooks leads, read-only; `app_leads` and `AccountingPush` designed in the types, built in a later phase. Changes: plan §9's "push mode" leaves Phase 5.
2. **Who matches customers.** Recommend admin and a manager with `billing`; fund mapping admin only. Changes: §3, `access.ts`.
3. **Online payment of a mirrored charge.** Recommend off: owners see balances and statements and pay as QuickBooks invoices them. Changes: Pay button and `my-charges` pay sheet; otherwise money would enter on both sides.
4. **Invoices spanning funds.** Recommend one charge per (invoice, fund), class over item, unmapped to Operating and counted as unmapped in the run. Changes: `invoiceToCharges`.
5. **Credit memos.** Recommend a mirrored transaction with `method: credit_memo`, allocated like a payment, excluded from cash income and deposits. Changes: one method value; reports' cash filter.
6. **App writes while QuickBooks leads.** Recommend refused for the whole community (one source of truth per org); rows made before connecting stay as they are. Changes: the lead lock (step 9).
7. **A failed final sync in a transition.** Recommend reported as skipped with the reason; the manager's offboarding never waits on Intuit. Changes: executor treats `final_sync` as non-fatal.
8. **Demo.** Recommend the sample company on any test org through Setup, not seeded on the public demo community (whose charges are app-led). Changes: no demo seed step.
9. **Sync cadence.** Recommend webhook marks dirty, cron every 10 minutes, hourly CDC catch-up, reconcile past 29 days. Changes: `vercel.json`, metering (well inside Builder's 500k CorePlus calls/month, R2 unconfirmed).
10. **Disconnect.** Recommend revoke, freeze the rows read-only, keep link and maps; "take over billing in HOA Connect" is a later spec. Changes: disconnect route only.
11. **Is QuickBooks a paid add-on** beyond the Track level. Open: pricing.
12. **Intuit App Store listing and Partner Program tier** (Builder is free). Open: the operator's Intuit account.

## Decided

Taken by the conductor on the recommendation, 2026-12-04, operator away; the operator may override.

Decisions 3, 6 and 12 are amended by `docs/spec-quickbooks-push.md` (writing to QuickBooks, built behind `QUICKBOOKS_PUSH=1`, off by default). Each amendment sits under its decision below. With the flag unset, the text as first written is what runs.

1. QuickBooks leads ships first, read-only; push is designed in the types and built later.
2. Admin and a manager with `billing` match customers; fund mapping is admin only.
3. No online payment of a mirrored charge.
   **Amended 2026-12-20** (`docs/spec-quickbooks-push.md`): a mirrored charge can be paid online in HOA Connect; the payment is ours and is written to QuickBooks against its invoice (§4.1, §6). In force once `QUICKBOOKS_PUSH=1`; until then the line above holds.
4. One charge per (invoice, fund); class over item; unmapped lines go to Operating and are reported.
5. Credit memos mirror as `credit_memo` transactions, excluded from cash totals.
6. While QuickBooks leads, every app money write for that community is refused.
   **Amended 2026-12-20** (`docs/spec-quickbooks-push.md`): ownership is per kind of record, not for the whole community. Bills and credits follow who bills; Zelle, checks and cash follow who records them; online payments and fund transfers are always HOA Connect's (§6 has the table and every route).
7. A failed final sync is skipped, never fatal to a transition.
8. The sample company is available on test orgs; nothing is seeded on the public demo community.
9. Webhook-triggered passes, a 10-minute cron, hourly CDC, reconcile past 29 days.
10. Disconnect revokes and freezes; nothing is deleted.
11. source_id stays a uuid; QuickBooks ids live in qbo_id beside qbo_realm (conductor, 2026-12-05).
12. While QuickBooks leads, rows made before connecting stay as they are, but no new money or notice moves through them: no charge is paid online (the payment intent answers 409 `quickbooks_leads` for any community charge, mirrored or app-made; the Pay button and pay sheet say why); the billing worker sends no dues reminders or late-fee notices and runs no autopay, and the reminder engine's dues rule sends nothing; the owner's balance counts only the mirrored charges (an app-made open charge is listed as "Before QuickBooks, not counted"), and the credit is only the mirror's unapplied QuickBooks payments, promised to no charge (`core/shared/quickbooks/owner-view.ts`). Schedules are not offered for editing while QuickBooks leads, and the worker generates nothing from them. Taken by the conductor on the reviewer's recommendation, 2026-12-05; operator may override.
   **Amended 2026-12-20** (`docs/spec-quickbooks-push.md`): in setup B (HOA Connect bills) the app's own books count in full, and reminders, late fees, autopay and schedules run as without QuickBooks. In setup C (the bookkeeper bills) copied charges count and can be paid online, credits from our own payments since writing began count too, and charges made before connecting stay listed and not counted; the worker still sends no reminders or late fees and runs no autopay (§4.1, §6).

Not decided: Q11 (pricing) and Q12 (Intuit account choices). Applying schema (step 2), steps 13 and 15, and merging into `main` need the operator.
