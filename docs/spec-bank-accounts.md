# Spec — Bank accounts (Phase 4)

Plan: `docs/plan-funds-and-ar.md` §1, §5, §8, §9 Phase 4, §12 R1. Builds on `docs/spec-connections.md` (sealed secrets, adapters, demo adapter), `docs/spec-funds.md` (Q9) and `docs/spec-receivables.md` (deposits); the bank-feed parts of `docs/plan-payhoa-parity.md` §2 and §4. Written 2026-12-04 from branch `claude/funds-ar-b51a1f` at `7e43bcee`. Every organization on the instance is test data: no migration or backfill.

**Status (2026-12-17):** Stripe Financial Connections is the first provider (spec `docs/spec-bank-feed-stripe.md`). Plaid is the backup and is not run (plan-bank-feed-live Phase P). Pricing is closed: HOA Connect pays the 30¢ per bank as part of Track, no add-on (plan-bank-feed-live Q2).

> Fund tagging, not fund accounting. The bank feed is what the bank says. HOA Connect maps accounts to funds, proposes matches, and lets a person confirm them. Nothing is reconciled, and no match is forced.

This spec's build order replaces the Phase 4 outline in plan §9. **The operator has no Plaid account yet.** Everything up to step 8 is built and tested against the no-network demo adapter and fixtures written by hand from Plaid's documented samples. The Sandbox check (step 9) and Production (step 11) wait for the operator's keys (§9).

## 1. Plan claims re-checked

**Confirmed:**
- No Plaid code exists. `bank_feed` is a Track feature (`core/shared/finance/levels.ts:36-40`), and the level picker still marks it unbuilt (`app/components/Finance/LevelPicker.vue:37`).
- Tokens can go through Connections' sealed storage: AES-256-GCM, with the organization in the AAD (`core/server/utils/connection-secrets.ts:110-112`), `sealCredentials` and `openCredentials` (`:176-180`), and `withConnection` as the only place the secret is opened (`core/server/connections/call.ts:157-220`).

**Wrong, missing or out of date:**

1. **Connections is applied.** Plan §1 and §8 wait for it, but it is done. Its collections script landed in `ca57a47d`, and `d49ba062` regenerated the types "after the collections apply". `HoaConnection` is in the generated types (`core/types/directus.ts:703`), and every Connections step is marked Built in spec-connections. The `create:bank` dry-run in step 1 still refuses to continue if `hoa_connections` is missing.
2. **Connections never stores provider data** ("Pass-through, not stored"; `core/server/connections/list-cache.ts:2`). A bank feed has to store transactions. Phase 4 reuses the secrets, the registry and `withConnection`. It does not reuse the pass-through rule or the view log: feed rows are records, like `payment_transactions`.
3. **Credentials are typed in by an admin** (`credentialFields`, `core/server/connections/index.ts:22-42`, through `POST org/connections`). A Plaid access token comes only from exchanging a Link `public_token`. So Plaid gets its own link-token and exchange routes, its `credentialFields` is empty, and the generic create route refuses `plaid`.
4. **One connection per org, provider and category** (`core/server/api/org/connections/index.post.ts:64`). Plan §5 wants one Plaid connection per bank login, so a second bank means a second row. `plaid` is exempt from that check. Duplicate Items are refused instead (Q11).
5. **Every category has an add-on** (`CONNECTION_ADDON_BY_CATEGORY`, `core/shared/billing/addons.ts:139-142`; `requireAddon` at `index.post.ts:59`). A new `bank_feed` category forces an add-on key, and pricing is still open. Q1 gates bank connections by finance level instead.
6. **Pausing does not stop Plaid's bill.** R1: Transactions is billed per Item per month for as long as the access token is valid. A paused row (`core/server/connections/pause.ts:2-5`), a deleted row (`[id].delete.ts:21`) and the 90-day sweep (`core/server/connections/sweep.ts:40`) all drop the token without telling Plaid. Each of those paths must call `/item/remove` for `plaid` first (Q5).
7. **The sync cannot run in the billing worker** (payhoa §4 says "daily sync in the billing worker"). The worker is a GitHub Actions script outside Nitro (`docs/billing-cron.md`). `withConnection` needs `useRuntimeConfig` (`connection-secrets.ts:102-107`, `core/nuxt.config.ts:236-237`) and `getTypedDirectus`. The sync is a Vercel cron route instead, through `cronJobHandler`, like `core/server/api/connections/sweep.ts`.
8. **"A balance history" (plan §5) needs no table.** Plaid returns the current balance. Past balances are the current balance less later transactions (`balanceTrend`, §5; Q7).
9. **Q9 lives in one function.** `dueToFunds` assumes every payment lands in, and every expense leaves from, the operating account (`core/shared/funds/balances.ts:172-236`). Its only caller is `core/server/api/org/funds/index.get.ts:53-54`. Phase 4 generalizes it. With no account mapped, the answer must stay identical.
10. **Deposits have no bank account yet** (spec-receivables §2, "Phase 4 adds the bank account it went to"). Phase 3 fields are still behind `RECEIVABLES_FIELDS` (`core/server/utils/allocations.ts:500-506`), and no doc records that `create:receivables` was applied. Step 0 makes that apply a prerequisite.
11. **Stripe payouts are logged, not stored** (`core/server/api/stripe/webhook.post.ts:166-170`, `:715-727`). The account online money lands in cannot come from payout rows. It is one flag on `bank_accounts` (Q8). Matching payouts to feed rows is deferred.

## 2. Records

`scripts/create-bank-feed.ts`, `pnpm create:bank`. Idempotent, with `--dry-run`, in the house style of `scripts/create-receivables.ts`. It only adds: it never drops or renames another block's fields. New collections get no policy entry, so every read and write is a route on the app token.

**`hoa_connections`** (exists; the script adds to it):
- `category` gains `bank_feed`, and `provider` gains `plaid` (dropdown choices, plus `CONNECTION_CATEGORIES`/`PROVIDERS`, `core/shared/connections/records.ts:17-34`; `demo` serves `bank_feed` too).
- New fields: `external_id` (string ≤ 80, null: Plaid `item_id`, for the webhook later), `institution` (string ≤ 120, null: Plaid `institution_id`, for duplicate checks), `sync_cursor` (text, null) and `last_synced_at` (timestamp, null).
- The sealed secret is `{ accessToken, itemId }`. `sync_cursor` joins the fields the export strips.

**`bank_accounts`**

| Field | Type | Null / default | Notes |
|---|---|---|---|
| `organization` | M2O, CASCADE | required | |
| `connection` | M2O `hoa_connections`, SET NULL | null | Null after a disconnect; history stays |
| `external_id` | string ≤ 80, unique | required | Plaid `account_id` (demo: `demo-acct-1`) |
| `name` · `mask` · `subtype` | string ≤ 120 · ≤ 4 · ≤ 40 | | "Operating checking", "1234", "checking" |
| `fund` | M2O `finance_funds`, SET NULL | null | The fund this account holds. Null reads as Operating (as Phase 1 does) |
| `owner_visible` | boolean | by fund kind (Q2) | |
| `receives_payments` | boolean | false | At most one per org: where Stripe payouts and unassigned deposits land (Q8) |
| `status` | active · hidden · disconnected | `active` | Hidden: left out of the feed and the holdings, e.g. a card account |
| `balance_current` · `balance_available` · `balance_at` | decimal(12,2) · decimal(12,2) · timestamp | null | From the last sync |
| `sort` · `date_created` · `date_updated` | | | |

**`bank_transactions`** (Plaid's sign is flipped: positive is money in)

| Field | Type | Null / default | Notes |
|---|---|---|---|
| `organization` | M2O, CASCADE | required | |
| `account` | M2O `bank_accounts`, CASCADE | required | |
| `external_id` | string ≤ 80, unique | required | Plaid `transaction_id`: the replay key |
| `pending_external_id` | string ≤ 80 | null | The pending row a posted one replaces |
| `date` · `amount` | date · decimal(12,2) | required | |
| `name` · `merchant` · `category_hint` | string ≤ 200 · ≤ 120 · ≤ 80 | | Plaid's name, merchant, `personal_finance_category.primary` |
| `pending` · `removed_at` | boolean · timestamp | false · null | Plaid `removed`: marked, never deleted; any match it had is dropped |
| `match_kind` | none · deposit · transfer · expense · ignored | `none` | |
| `deposit` · `transfer` · `expense` · `pair` | M2O `payment_deposits` · `fund_transfers` · `payment_expenses` · `bank_transactions`, SET NULL | null | One link per row; `pair` is the other side of a transfer |
| `matched_by` · `matched_at` · `note` | user · timestamp · text ≤ 500 | null | |
| `date_created` · `date_updated` | | | |

**Fields added to existing collections:**
- `payment_deposits`: `bank_account` (M2O `bank_accounts`, SET NULL).
- `fund_transfers`: `source` (manual · bank_pair, default `manual`), plus `from_account` and `to_account` (M2O `bank_accounts`, SET NULL).

**Seeds.** None in the script. The demo seed (`core/shared/demo/bank.ts`, run by `pnpm seed:demo` and `/api/demo/reset`; written, not run) does the following:
- adds a `demo` connection in category `bank_feed`, with `{}` sealed;
- adds Operating checking (`receives_payments`) and Reserve savings, mapped to Operating and Reserve;
- runs one demo sync, which leaves one proposed transfer pair and one deposit candidate for the Phase 3 demo closed deposit.

**Export map** (`core/shared/export/collections.ts`): `bank_accounts` and `bank_transactions` are direct, in both tiers, beside `payment_*`. The `hoa_connections` entry stays `full` only, with `sync_cursor` stripped as well.

**Community Ledger** (keys and `defaultVisibility` in `core/shared/ledger/events.ts`, builders in `entries.ts`):

| Event | Visibility | Summary |
|---|---|---|
| `bank_connected` | board | "First Platypus Bank connected: Operating checking ••1234, Reserve savings ••5678." |
| `bank_disconnected` | board | "First Platypus Bank disconnected; its history stays." |
| `bank_account_mapped` | board | "Reserve savings ••5678 now holds the Reserve fund." |
| `deposit_matched` | board | "Deposit closed Dec 4 ($4,310.00) found on Operating checking Dec 6." Never names a household |
| `fund_transfer_done` (exists) | as spec-funds Q1 | A bank-pair transfer adds "seen at the bank on Dec 6" |

## 3. Who sees what

`core/shared/bank/access.ts` (pure) gives `bankAccessFrom({ isAdmin, caps, billing, member })` → `{ canConnect, canMap, canReadFeed, canMatch, canMatchDeposits, ownerAccounts }`. Its inputs are rows the route already read: `canReadMoney` (`core/server/utils/money-access.ts:16-26`) and `receivablesAccessFrom` (spec-receivables §3).

| Record / action | Owner | Board seat | Manager with `billing` | Admin |
|---|---|---|---|---|
| Connect, re-link, disconnect a bank; sync now | — | — | — | yes |
| Map account to fund; `owner_visible`, `receives_payments`, hide | — | — | — | yes |
| Accounts with balances, fund vs bank | `owner_visible` balances only (Q2) | all (`money:read`) | — | all |
| Feed rows, matches, notes | — | read; act with `money:enter` | — | yes |
| Match a deposit to a feed row | — | `money:enter` | yes (deposit candidates only) | yes |
| Confirm a transfer pair (proposes a transfer) | — | `money:enter` | — | yes |
| Approve that transfer | — | the approval rule, unchanged | — | only as a seat |
| Link an expense; ignore a row | — | `money:enter` | — | yes |

Every bank route needs `requireModule(event, orgId, "bank_feed")`, which holds at Track only (Q1). The demo community connects only the demo provider (403 `demo_sample_only`, as `index.post.ts:51`).

## 4. Routes

All routes are under `core/server/api/org/bank/`, with `orgId` in the query or body. Every read goes through the org filter, and the route writes its own ledger entries.

| Route | Gate | Does |
|---|---|---|
| `POST bank/link-token` | `canConnect` | Body `{ orgId, connectionId? }`. Returns a Plaid `link_token`: products `transactions`, `days_requested` per Q6, `redirect_uri` from config, `client_user_id: org:<orgId>`; update mode with `connectionId`. On the demo, or with no keys: `{ demo: true }` |
| `POST bank/connections` | `canConnect` | Body `{ orgId, publicToken, clientKey }`. Exchanges the token, seals `{ accessToken, itemId }`, refuses a duplicate Item (Q11), creates the row (author in a second write), runs the first sync inline, writes `bank_connected`. A replayed key returns the first answer. Demo: `{ demo: true }` creates a `demo` row |
| `DELETE bank/connections/[id]` | `canConnect` | `/item/remove` first (a failure answers 502 and keeps the row), then deletes the row; accounts become `disconnected`; writes `bank_disconnected` |
| `POST bank/connections/[id]/sync` | `canConnect` | `syncConnection`, at most once every 10 minutes (429) |
| `GET bank/accounts` | member | Shaped by caller: owner gets the balances of `owner_visible` accounts; books view gets every account, `fundVsBank` and `dueBetweenFunds` |
| `PATCH bank/accounts/[id]` | `canMap` | `fund` (this org's, not closed), `owner_visible`, `receives_payments` (clears the others), `status: hidden \| active`, `name`; writes `bank_account_mapped` when `fund` changes |
| `GET bank/transactions` | `canReadFeed` | Paged; filters by account, `match_kind`, date range and pending |
| `PATCH bank/transactions/[id]` | `canMatch` | `note`; `match_kind: ignored \| none`; `expense` (paid, same org, amount equal) |
| `GET bank/matches` | `canReadFeed` / `canMatchDeposits` | Proposals computed on read, never stored: `proposeTransferPairs`, `proposeDepositMatches`, expense candidates. A `billing` manager gets deposits only |
| `POST bank/matches/deposit` · `DELETE` | `canMatchDeposits` | Links the row and a closed deposit; sets `payment_deposits.bank_account` when null; writes `deposit_matched`. Unmatch clears both |
| `POST bank/matches/transfer` | `canMatch` | Body `{ outId, inId, reason }`. Different funds: a `fund_transfers` row (`source: bank_pair`, accounts, amount, `proposed`) and its approval through `core/server/utils/money-approvals.ts`; both rows get `transfer` and `pair`. Same fund: rows paired, no transfer |
| `POST money/approvals/[id]/decide` (exists) | the rule | A `bank_pair` transfer that is approved becomes `done`, dated by the later bank row, with no "record done" step |
| `GET /api/bank/sync` (cron) | `CRON_SECRET` | `cronJobHandler("bank-sync")`, `?dry=1`; `vercel.json` `15 11 * * *`. Syncs every active `bank_feed` connection of orgs where `featureOn(modules, "bank_feed")` and the last sync is over 6 hours old. One org failing does not stop the others |
| `GET org/funds` (exists) | as before | "Operating owes Reserve" comes from `dueBetweenFunds` |

**Changes to the Connections routes:**
- `GET org/connections` and Setup › Connections leave out `bank_feed`.
- `POST org/connections` answers 400 `provider_unavailable` for `plaid`.
- `pause.ts`, `[id].delete.ts` and `sweep.ts` call `removeItem` for `plaid` before dropping a secret.

## 5. Server code and pure modules

**Adapter** (`core/shared/connections/categories.ts`): `BankFeedAdapter extends AdapterBase` with `category: "bank_feed"` and:
- `listAccounts(): Promise<BankAccountInfo[]>`
- `syncTransactions(cursor: string | null): Promise<{ added; modified; removed: string[]; accounts: BankAccountInfo[]; nextCursor: string; hasMore: boolean }>`
- `removeItem(): Promise<void>`
- `test()`, which calls `/item/get`

`ConnectionAdapter` gains it. `CONNECTION_ADDON_BY_CATEGORY` becomes `Partial`, with no entry for `bank_feed` (Q1).

**Server files in `core/server/connections/`:**
- `plaid.ts`: the adapter. Uses `fetch` with the abort signal, and the base URL from `PLAID_ENV` (`sandbox.plaid.com` or `production.plaid.com`). `client_id` and `secret` come from runtime config. It maps errors as follows:
  - HTTP 400 with `ITEM_LOGIN_REQUIRED`, `INVALID_ACCESS_TOKEN` or `ITEM_NOT_FOUND`: `provider_auth`, which sets the row `failing`.
  - `RATE_LIMIT_EXCEEDED`, or a 5xx: `provider_down`.
  - Plaid's error body is never passed on.
- `plaid-platform.ts`: `createLinkToken({ orgId, connection? })` and `exchangePublicToken(publicToken): { accessToken, itemId, institutionId }`. These are platform calls, so no sealed row is needed. Missing keys answer 503 `plaid_not_configured`.
- `demo.ts` gains `demoBankAdapter(now)`: two accounts and about 60 days of fixed transactions, including the transfer pair, the deposit and a pending-to-posted pair. Paged with fake cursors, and no network.

**The sync** (`core/server/bank/sync.ts`, Opus): `syncConnection(row, { now })` runs as follows.
1. It calls `withConnection(row, a => …, { timeoutMs: 25_000 })`.
2. It reads pages from the stored cursor until `hasMore` is false, at most 20 pages.
3. For each page, one batch read looks up the existing `external_id`s (`_in`). The page goes through `applySyncPage`, then `createItems` and `updateItems`.
4. It writes account balances and `last_synced_at`.
5. It saves `sync_cursor` only after every page is written. A crash re-reads, and the unique `external_id` makes that harmless.
6. On `TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION`, it restarts once from the saved cursor.
7. A row Plaid removes gets `removed_at` and loses its match. A transfer it confirmed is not touched, and the feed flags it "no longer at the bank".

`syncAll({ dry, now })` is the cron body.

**Pure modules in `core/shared/bank/`.** Money is in cents inside and dollars at the edges.
- `plaid-map.ts`
  - `toAccountDraft(a)` and `toTransactionDraft(t, accountIds)`: flip the sign, trim names to the columns.
  - `applySyncPage(existing: Map<string, string>, page): { creates; updates; removedIds }`. A posted row whose `pending_transaction_id` is known replaces that pending row, keeping its match.
- `pairing.ts`
  - `proposeTransferPairs(rows: PairRow[], opts?: { windowDays?: number }): Array<{ outId; inId; amountCents; days }>`.
  - Matches an outflow and an inflow of equal size in two different accounts of the org, both posted, unmatched and not removed, at most 4 days apart (by default).
  - Several candidates: the nearest date wins. A tie gives no proposal.
  - Each row appears in at most one proposal.
- `deposit-match.ts`
  - `proposeDepositMatches(rows, deposits: Array<{ id; status; depositDate; bankCents: number | null; totalCents; bankAccount: string | null }>, opts?: { windowDays?: number }): Array<{ transactionId; depositId; on: "bank_total" | "payments_total"; days }>`.
  - Considers closed deposits only, with an inflow on the deposit's account (or any account when it has none), dated 0 to 5 days after `depositDate`.
  - The amount must equal `bankCents` (preferred) or `totalCents`. A tie gives no proposal.
- `expense-match.ts`
  - `expenseCandidates(row, expenses, windowDays = 10)`: paid expenses whose amount equals the outflow, nearest date first.
- `holdings.ts`
  - `dueBetweenFunds(input: { operatingFundId; accounts: Array<{ id; fund: string | null; status }>; allocations: Array<AllocRow & { account: string | null }>; expenses: Array<ExpenseRow & { account: string | null }>; transfers: Array<TransferRow & { from_account?; to_account? }>; funds? }): Array<{ from; to; amountCents }>`.
  - Each row moves money of its fund in the fund of the account that holds it. An account with a null fund, or no account, reads as Operating.
  - `from` holds money that belongs to `to`. Opening-date cuts are as `dueToFunds` makes them.
  - **Invariant:** with no mapped account, the answer equals `dueToFunds` for the same rows. `dueToFunds` stays and calls it.
  - `landingAccountOf(tx, ctx)` (server util, `core/server/utils/bank.ts`): the deposit's `bank_account`, then the matched feed row's account, then the `receives_payments` account, then null. An expense's account is its linked feed row's account, else null.
- `balances.ts`
  - `balanceTrend(account: { currentCents; at }, rows, days): Array<{ date; cents }>`: walks back from the current balance.
  - `fundVsBank(fundBalances, accounts): Array<{ fundId; fundCents; bankCents; differenceCents }>`: plan §5's "the report says so".

## 6. Pages and components

No file under `app/components/ui` changes. All new components wrap shadcn.

- **Setup › Bank accounts** (`app/pages/[slug]/admin/settings/bank.vue`, admin; `core/shared/nav/registry.ts` Setup section, `mod("bank_feed")`).
  - A card per connection. "Connect a bank" loads Plaid Link from `cdn.plaid.com` on click (Plaid requires its CDN); the demo shows "Connect the sample bank".
  - Per account: a `FundPicker`, owner visible, receives payments, and hide.
  - "Re-link" when the connection is `failing`. Disconnect sits behind a confirm: "History stays. The bank stops sending new rows."
- **OAuth return**: `app/pages/bank/oauth.vue` has no slug, because Plaid needs an exact registered URI. It reopens Link with `receivedRedirectUri`; the org and link token are kept in `sessionStorage` before Link opens.
- **Money hub › Bank** (`app/components/Bank/BankFeed.vue`, `BankMatches.vue`):
  - accounts with balance and trend;
  - "Reserve fund $52,000 · Reserve savings $50,000 · $2,000 is still in Operating";
  - the feed with filters;
  - a Matches panel: transfer pairs (Confirm), deposit candidates (Match), expense candidates (Link).
- **Receivables › Deposits**: each closed deposit shows "Seen at the bank ••1234 on Dec 6", or its candidate with Match.
- **Owner**: the "Community funds" card adds the balances of owner-visible accounts (Q2).
- `LevelPicker.vue:37`: drop `bank_feed` from the unbuilt list; `tests/shared/fixtures/nav-gate-baseline.json` gains the entry.

## 7. Tests (no network: `fetch` is stubbed and an unstubbed call fails the test)

Fixtures go in `tests/fixtures/plaid/`. They are written by hand from Plaid's documented response samples: `link_token`, `public_token/exchange`, `accounts`, three `transactions/sync` pages (added, modified, removed, pending to posted), `ITEM_LOGIN_REQUIRED`, `RATE_LIMIT_EXCEEDED` and `MUTATION_DURING_PAGINATION`. They contain no real data and are replaced with Sandbox shapes in step 9.

- `tests/shared/bank-plaid-map.test.ts`: sign flip, trims, pending to posted keeps the match, removed, a replayed page writes nothing.
- `tests/shared/bank-pairing.test.ts`: equal and opposite rows, same account refused, window edge, ties, pending excluded, one row in one pair only.
- `tests/shared/bank-deposit-match.test.ts`: bank total over payment total, no bank total, wrong account, window, open deposit excluded, ties.
- `tests/shared/bank-holdings.test.ts`: **no mapped accounts equals `dueToFunds`** (table-driven over the funds test cases); a reserve account holding reserve money owes nothing; a check deposited to reserve for operating; an expense paid from reserve; a bank-pair transfer; hidden accounts; opening dates.
- `tests/shared/bank-balances.test.ts`, `tests/shared/bank-access.test.ts`.
- `tests/server/plaid-adapter.test.ts`: every fixture, error mapping (no body leaks), timeout, sandbox vs production base URL, 503 without keys.
- `tests/server/bank-sync.test.ts` (demo adapter and Plaid fixtures):
  - a crash before saving the cursor, then a rerun, gives no duplicates;
  - mutation restart; removed rows; `failing` on auth;
  - the cron skips orgs below Track and recent syncs.
- `tests/server/bank-routes.test.ts`:
  - every §3 row; demo refuses `plaid`; duplicate Item refused; replayed `clientKey`;
  - disconnect calls `removeItem` before the delete, and a failed remove keeps the row;
  - `requireModule` 404 below Track.
- `tests/server/bank-matches.test.ts`: deposit match and unmatch; a transfer pair creates a `bank_pair` transfer and approval; decide marks it done; same-fund pair makes no transfer.
- Extended: `tests/server/connections-routes.test.ts` (bank rows hidden, `plaid` refused on the generic create, pause and sweep call `removeItem`), `tests/server/funds-routes.test.ts` (`dueBetweenFunds`), `tests/shared/export-collections.test.ts`, `tests/shared/ledger-visibility.test.ts`, `tests/shared/nav-registry.test.ts`.

## 8. Build order

Each step: merge `main` first, one writer, commit locally, report in ten lines. Checks per step are its own tests and lint on the touched files; the full suite and typecheck run once, in step 10. Wait until the Phase 3 review session has committed before touching `record.post.ts`, `allocations.ts` or the receivables files.

0. **Prerequisites.** Haiku. Depends on: Decided. Files: none. Test: `git log --oneline | grep d49ba062`. Done when: the operator confirms `create:receivables` is applied (a second run skips everything) or applies it now, `CONNECTIONS_SECRET_KEY` is set in every environment, and the Phase 3 review is committed.
1. **Schema script, types, constants, export, ledger keys.** Sonnet. Depends on: 0. Files: `scripts/create-bank-feed.ts`, `package.json` (`create:bank`), `core/types/directus.ts` (hand-written), `core/shared/connections/records.ts`, `core/shared/billing/addons.ts` (Partial map), `core/shared/export/collections.ts`, `core/shared/ledger/events.ts`. Test: `pnpm vitest run tests/shared/export-collections.test.ts tests/shared/ledger-visibility.test.ts tests/server/connections-routes.test.ts`. Done when: the `pnpm create:bank --dry-run` output is shown to the operator.
2. **Operator applies the schema.** Operator, then Haiku. Depends on: 1. Files: none, then `core/types/directus.ts`. Test: `pnpm generate:types`, then `git diff --stat core/types/directus.ts`. Done when: applied on the operator's word, a second run skips everything, and the generated types match the hand-written ones.
3. **Pure modules.** Opus. Depends on: Decided (parallel with 1). Files: `core/shared/bank/{plaid-map,pairing,deposit-match,expense-match,holdings,balances,access}.ts`, `core/shared/funds/balances.ts` (`dueToFunds` delegates), the §7 `tests/shared/bank-*` files. Test: `pnpm vitest run tests/shared/bank-*.test.ts tests/shared/funds-balances.test.ts`. Done when: §7's pure cases pass and the holdings invariant holds over every existing `dueToFunds` case.
4. **Adapters.** Sonnet. Depends on: 1, 3. Files: `core/shared/connections/categories.ts`, `core/server/connections/{index,plaid,plaid-platform,demo}.ts`, `core/nuxt.config.ts` (runtime keys, §9), `tests/fixtures/plaid/*`, `tests/server/plaid-adapter.test.ts`. Test: `pnpm vitest run tests/server/plaid-adapter.test.ts`. Done when: every fixture maps, no test touches the network, and missing keys answer 503.
5. **Sync worker.** Opus. Depends on: 2, 4. Files: `core/server/bank/sync.ts`, `core/server/api/bank/sync.ts`, `vercel.json`, `tests/server/bank-sync.test.ts`. Test: `pnpm vitest run tests/server/bank-sync.test.ts`. Done when: a rerun after a crash writes no duplicate and the cursor moves only after every page is written.
6. **Connection and account routes; Connections changes.** Sonnet. Depends on: 5. Files: `core/server/api/org/bank/{link-token.post,connections/*,accounts/*,transactions/*}.ts`, `core/server/utils/bank.ts`, `core/server/connections/{pause,sweep}.ts`, `core/server/api/org/connections/{index.get,index.post,[id].delete}.ts`. Test: `pnpm vitest run tests/server/bank-routes.test.ts tests/server/connections-routes.test.ts`. Done when: §3's rows hold and every path that drops a Plaid secret calls `removeItem` first.
7. **Matching and holdings.** Opus. Depends on: 3, 6. Files: `core/server/api/org/bank/matches/*`, `core/server/api/org/money/approvals/[id]/decide.post.ts`, `core/server/utils/money-approvals.ts`, `core/server/api/org/funds/index.get.ts`, ledger builders in `core/shared/ledger/entries.ts`. Test: `pnpm vitest run tests/server/bank-matches.test.ts tests/server/funds-routes.test.ts tests/server/fund-transfers.test.ts tests/server/money-approvals.test.ts`. Done when: a confirmed pair goes from proposed to approved to done, and "Operating owes Reserve" follows the mapped accounts.
8. **Pages, nav, demo seed.** Sonnet. Depends on: 6, 7. Files: §6 files, `core/shared/nav/registry.ts`, `tests/shared/fixtures/nav-gate-baseline.json`, `LevelPicker.vue`, `core/shared/demo/bank.ts`. Test: `pnpm vitest run tests/shared/nav-registry.test.ts tests/shared/nav-hubs.test.ts` plus a browser walk on the demo adapter. Done when: on a Track test org, as admin, board seat, `billing` manager and owner, in light and dark and at phone width, connecting the sample bank, mapping Reserve, confirming the pair, matching the deposit and the owner balance all work. The seed is not run.
9. **Sandbox check.** Sonnet. Depends on: 8 and the operator's Sandbox keys (§9); **blocked until then**. Files: `tests/fixtures/plaid/*`, `core/server/connections/plaid.ts` (field fixes only). Test: `pnpm vitest run tests/server/plaid-adapter.test.ts tests/server/bank-sync.test.ts`. Done when: with `PLAID_ENV=sandbox` on a local org, Link connects First Platypus Bank (`user_good` / `pass_good`) and the OAuth test bank; sync and re-sync run; `/sandbox/item/reset_login` forces `ITEM_LOGIN_REQUIRED` and re-link clears it; disconnect works; the fixtures are replaced with the real shapes, personal data removed.
10. **Review and docs.** Opus (doc edits on Haiku). Depends on: all but 11. Files: the money paths (5, 7), plan §1, §5 and §9, payhoa-parity §4 (the sync is not in the worker). Test: `pnpm vitest run` and `pnpm typecheck`. Done when: findings are fixed or listed in plan §9, the suite is green, and the operator is asked about the merge into `main`.
11. **Production.** Operator, then Sonnet. Depends on: 10 and Plaid Production approval (§9); **blocked until then**. Files: none, unless the live shapes differ. Test: a read-only connect and sync of one real bank on a real community. Done when: the live keys are set in Vercel Production, and one Item syncs and disconnects cleanly.

## 9. What the operator must supply

1. **A Plaid account.** Free Dashboard signup. It gives the Sandbox keys `PLAID_CLIENT_ID` and `PLAID_SECRET` (the Sandbox secret), with `PLAID_ENV=sandbox`. Put them in the local `.env` and in Vercel Preview and Development. Without them, steps 1 to 8 still finish on the demo adapter, and step 9 cannot start.
2. **Dashboard settings:**
   - Link customization: Account Select set to multi select (R1).
   - Products: Transactions. Country: US.
   - Allowed redirect URIs: `https://<production host>/bank/oauth` and one stable preview alias. Plaid takes exact URIs, with no wildcards. Set each environment's URI in `PLAID_REDIRECT_URI`.
   - If Q3 later adds webhooks: `PLAID_WEBHOOK_URL`.
   - If a CSP is added, it must allow `cdn.plaid.com`.
3. **Production** (R1): get Production access (a paid plan or a trial). Then complete the compliance-center registration: app display info, company info, the Master Services Agreement and the security questionnaire. Then wait for OAuth institution approval: most banks within hours, Chase needs the questionnaire, Schwab can take up to 5 business days. After that, set the Production `PLAID_SECRET` and `PLAID_ENV=production` in Vercel Production. Step 11 waits for this.
4. **`CONNECTIONS_SECRET_KEY`** in every environment (already a Connections to-do).
5. **Approvals:** the `create:bank` apply (step 2), the `create:receivables` apply if it has not happened (step 0), and the merge into `main`.

## Questions

1. **What turns bank connections on.** Recommend the finance level only: Track's `bank_feed` plus its module toggle, checked by `requireModule`. No add-on key now (`CONNECTION_ADDON_BY_CATEGORY` becomes Partial). Changes: one gate instead of two; pricing stays open.
2. **What owners see.** Recommend: owners see the balances (and trend) of `owner_visible` accounts. `owner_visible` defaults to true for accounts mapped to Operating and false otherwise. The feed stays board-only in Phase 4, because an outbound refund names an owner, so payhoa §2's redaction comes later. Changes: `GET bank/accounts` shaping and the default.
3. **How often to sync.** Recommend a daily cron plus "Sync now". No Plaid webhook in Phase 4: Sandbox webhooks need a public URL and JWT verification. `external_id` is stored so a webhook can be added later. Changes: one cron and no webhook route.
4. **What a detected transfer becomes.** Recommend a `proposed` `fund_transfers` row through the existing approval rule. When it is approved, it is marked done with the bank's date: the money moved, and the board ratifies the fund move. Changes: `decide.post.ts` handles `bank_pair`. Since 2026-12-15 whoever confirms also says what the money was, a fund move or a bank move (plan-payments-easy §15, K-1).
5. **What stops Plaid's bill.** Recommend no pause for `plaid`. Disconnect calls `/item/remove` and keeps the history. Pause, delete and the sweep remove the Item first. An org that drops below Track stops syncing, and the level-change warning says the bank stays connected until an admin disconnects. Changes: `pause.ts`, `sweep.ts`, `[id].delete.ts`, and the `levelChange` warnings.
6. **How much history to pull first.** Recommend `days_requested: 730`. The subscription costs the same (R1), and rows before a fund's opening date are already cut. Changes: one Link parameter.
7. **Balance history.** Recommend deriving it from the current balance and the feed (`balanceTrend`), with no table. Changes: one collection fewer.
8. **Where online money lands.** Recommend one `receives_payments` account per org. Matching Stripe payouts waits until payouts are stored. Changes: `landingAccountOf`; the alternative needs a `stripe_payouts` collection.
9. **Expense matching.** Recommend manual linking with suggestions (equal amount within 10 days), and no auto-link. Changes: `expenseCandidates`, and a link field.
10. **Categories and coding rules** (payhoa `finance_categories`, `coding_rules`). Recommend leaving them out of Phase 4. The feed shows Plaid's `category_hint`. Changes: two collections and a rules engine not built.
11. **Duplicate Items.** Recommend refusing a new Item whose `institution` and account masks match a connected one: Plaid bills each Item. Re-link goes through update mode instead. Changes: one check in `POST bank/connections`.
12. **The Plaid client.** Recommend plain `fetch` as Swiftlane and Verkada do, with no `plaid` npm dependency. Changes: `plaid.ts` owns its types.

**Open, not decided:**
- ~~**Pricing:**~~ closed 2026-12-17: HOA Connect pays the 30¢ per bank as part of Track (plan-bank-feed-live Q2).
- **The operator's own accounts:** opening the Plaid account, the Production application, the compliance registration and OAuth registration (§9).

## Decided

Taken by the conductor on the recommendation, 2026-12-04, operator away; the operator may override.

1. Bank connections are gated by the Track finance level and the `bank_feed` toggle. They have no add-on key.
2. Owners see the balances and trend of `owner_visible` accounts (default: Operating-mapped accounts only). The feed is board-only in Phase 4.
3. Sync runs on a daily cron plus "Sync now". There is no Plaid webhook in Phase 4.
4. A confirmed bank pair becomes a proposed `fund_transfers` row through the existing approval rule, and is marked done with the bank's date when approved.
5. `plaid` connections cannot be paused. Disconnect, delete and the sweep call `/item/remove` first. History stays.
6. The first pull is 730 days.
7. Balance history is derived, with no table.
8. One `receives_payments` account per org. Payout matching is deferred.
9. Expenses are linked by hand from suggestions.
10. Categories and coding rules are out of Phase 4. Reversed by the bank learner (Q6, decided 2026-12-17); see `docs/spec-bank-learner.md`.
11. A duplicate Item is refused. Re-link uses update mode.
12. The Plaid client is plain `fetch`.

Not decided: pricing, and everything in §9 that needs the operator's own accounts. Applying schema (steps 0 and 2), the Sandbox and Production checks, and merging into `main` each still need the operator at that step.

## 12. Names on payments (2026-12-11)

A bank description names who paid in the bank's words: "Zelle payment from SUNRISE FLATS LLC 23274973682" for a unit two people own, "Patricia" for a Pat. A unit or vendor therefore has a list of names.

**Records** (`pnpm add:payment-names`, additive, no Directus permissions):
- `payment_names`: `organization`, one of `unit` or `vendor`, `name`, `key` (what is compared), `holds_title` (units; a record that grants nothing), `start_date`, `end_date`, `added_by`, `ended_by`, `ended_at`.
- `bank_transactions` gains `unit`, `vendor`, `party_by`, `party_at`: what a person confirmed.

**Rules**
1. A name only suggests. The confirmed unit or vendor is on the bank row, so no change to a name moves a past payment.
2. Names are ended, never deleted. "Name changed" ends the old one and starts the new one the same day; "Fix a typo" corrects in place.
3. A match is the whole name, in use on the row's day, both ends included (`core/shared/bank/payment-names.ts`). Never a shared word. `payeeOf` drops what changes each time: Zelle references, ACH and wire wrapping, dates, masked account numbers. A row that names nobody (a remote deposit, a transfer between own accounts) has no payee, suggests nothing and can't be remembered.
4. One name on several units or vendors: all are offered.
5. Confirming says whose payment it is and nothing more. No charge is paid, no balance changes, and the row's deposit, transfer or expense match is separate.

**Who**: read with `money:read`, change with `money:enter` (admins and board seats). The names need no module, so title can be recorded before a bank is connected; matching a row needs the bank feed (Track).

**Routes**: `GET`/`POST /api/org/payment-names`, `PATCH /api/org/payment-names/:id` (`change`, `correct`, `end`, `reopen`, `details`), `POST /api/org/bank/transactions/:id/party`. `GET bank/transactions` adds `party`, `payee` and `suggestions`, and filters by `unit` or `vendor`. Before the records are applied the feed reads as it did and the names answer 409 `names_not_available`.

**Pages**: the admin unit page (that unit's names) and Money hub › Bank (every name, and each row's suggestion).
