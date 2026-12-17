# Spec — A live bank feed through Stripe Financial Connections (BL 0.2)

Written 2026-12-17 for `docs/plan-bank-feed-live.md`. Only what differs from `docs/spec-bank-accounts.md` is here;
everything else stays as that spec has it. Where §9's build order differs from the plan's §5, §9 wins.

## 1. Where the facts come from

- **Earnest's spike** (`~/Sites/earnest/earnest/docs/bank-feed-spec.md`, commits `411cff98` and `ddd70894`): a full
  test-mode run on the same Stripe platform account HOA Connect uses (Hue's), API `2024-11-20.acacia`, the version
  `core/server/utils/stripe.ts` pins. Its findings are taken as they stand: §2 cites them as "E§n".
- **This package's spike** (scratchpad scripts, test key only, the script refused anything but `sk_test_`): Session
  creation with a Customer holder, with a connected account as holder, with `return_url`, with `prefetch`. One throwaway
  test Customer, deleted at the end. No live key was read or used.
- **Fixtures** (`tests/fixtures/stripe-fc/`): Earnest's captured test-mode payloads, ids scrubbed (the platform part of
  every id replaced by `TestPlatfm`, the holder by `cus_TestHolder0001`), plus two from this spike (§8). Stripe's test
  bank only: no personal data, no keys, the client secret redacted.

## 2. The five 0.2 points

| Point | Answer | Evidence |
|---|---|---|
| Holder: Customer or the community's Express account | **Customer.** A Customer holder works end to end (E§2). A connected account as holder is accepted only with `filters[require_payment_method_support]=none`, and only once the community has a Connect account at all. Test mode has **no Express account** on the platform today, so a Custom and a Standard account stood in; both were accepted with the filter. The Customer is chosen: it works before Connect is finished, it is not tied to the Connect account's fate (rejected, deleted, mode switched), and Earnest's results carry over unchanged | `session.customer.json`, `session.account-holder.json` |
| Pending → posted keeps the id | **Yes by design, not observed.** One `fctxn_` object whose `status` moves `pending` → `posted` or `void`; no `pending_transaction_id`. Test data has no pending rows (E§2). Checked live at 5.3 | E§2; `transactions.synthetic-pending.json` (hand-written) |
| Amount sign | **Positive is money in**, integer cents. HOA Connect stores dollars with money in positive, so the Stripe map makes **no flip** (Plaid's does). A card's sign is unseen in test; checked live at 5.3 | E§2; `transactions.list.json` |
| Event payloads | `data.object` is the full Account; **no `event.account`** (platform events); no `previous_attributes`; events render on the account default `2024-10-28.acacia`, which has every field used here | E§2; `events/*.json` |
| Return page | **None needed.** The web modal (`stripe.collectFinancialConnectionsAccounts`) runs OAuth banks inside its own window. `return_url` is accepted on the Session but is for webview and native integrations, which HOA Connect does not have. Not exercised with an OAuth test bank (none reachable, E§1); 4.1's walk confirms it | spike; `session.customer.json` has no `return_url` |

Also from E§2, used below: `transaction_refresh[after]` is strictly after (an unchanged refresh lists nothing); a
disconnected account's list fails `invalid_request_error` with **no `code`**; `upcoming_deactivation` leaves the
account `active` with `status_details.active.expected_deactivation_date`; history in test is 90 days, docs say up to 180.

**The platform account is shared** with Earnest and with HOA Connect's own pay-by-bank (`us_bank_account` makes `fca_`
accounts too). This spike's Session ids carry the same platform part as Earnest's. So HOA Connect's webhook will receive
`financial_connections.account.*` events for accounts it never linked: they are ignored (§6).

## 3. Records (replaces plan §3 "Records" where they differ)

No new collection, as the plan says. `pnpm add:bank-stripe` adds:

- `hoa_connections.provider` choice `stripe_fc`.
- `hoa_connections.syncing_since` (timestamp, null), `last_attempt_at` (timestamp, null), `deactivates_on` (date, null).

How a `stripe_fc` row uses the existing fields:

| Field | Plaid today | `stripe_fc` |
|---|---|---|
| sealed secret | `{ accessToken, itemId }` | `{ mode, customer, accounts: ["fca_…"] }`. Nothing in it is a bank secret, but sealing keeps one path through `withConnection` and the export strips it as today |
| `external_id` | Plaid `item_id` | the Session id `fcsess_…` (the duplicate check and support read it) |
| `institution` | Plaid `institution_id` | `institution_name` of the session's accounts |
| `sync_cursor` | Plaid's cursor | the adapter's JSON (§5.3), opaque to the sync |
| `bank_accounts.external_id` | Plaid `account_id` | `fca_…` |
| `bank_transactions.external_id` | Plaid `transaction_id` | `fctxn_…`, bare (the prefix already sets it apart from Plaid's ids and from `ofx:`/`upload:`/`manual:`) |
| `bank_transactions.pending_external_id` | the pending row a posted one replaces | always null |

**Mode.** A connection is made in the community's own Stripe mode, `stripeModeFor(orgId)`, and `mode` is sealed with
it; every later call for that row uses `getStripeForMode(mode)`. So payments-test runs on test keys in production, and a
connection never changes mode. A webhook event whose `livemode` differs from the row's mode is ignored.

**Holder.** One Customer per org per mode on the platform account, created on first connect with
`appMetadata({ organization_id, purpose: "bank_feed" })` (never `findOrCreateAppCustomer`: that one finds the billing
customer by email). Reused from any `stripe_fc` row of the org in that mode, disconnected rows included; else created
with idempotency key `bank-holder:<orgId>:<mode>`. If every row of the org is deleted, the next connect makes a new
Customer; the old one has no live accounts, so nothing bills twice.

## 4. Pure map: `core/shared/bank/stripe-fc-map.ts`

Turns Stripe's shapes into the Plaid-shaped values `plaid-map.ts` already reads, so `applySyncPage`,
`toTransactionDraft` and the sync stay as they are.

- `fcToPlaidTransaction(tx): PlaidTransaction` — `transaction_id: tx.id`, `account_id: tx.account`,
  `amount: fromCents(-tx.amount)` (Plaid's money-out-positive, so `toTransactionDraft`'s flip gives back Stripe's sign),
  `date` = the UTC date of `transacted_at` (E§5.2: a US bank's local midnight is the same UTC day), `name` =
  `description`, `merchant_name` and `personal_finance_category` null, `pending: status === "pending"`,
  `pending_transaction_id` null. Throws on a missing id or a non-integer amount.
- `fcToPlaidAccount(a): PlaidAccount` — `account_id: a.id`, `name: display_name`, `mask: last4`,
  `subtype: subcategory` (`checking`, `savings`, `credit_card`, …), `balances.current` and `.available` from
  `balance.current.usd` and `balance.cash.available.usd` in dollars, null when `balance` is null. A credit balance
  (`balance.type: credit`) is stored as `-credit.used` (owed is negative); unseen in test, checked at 5.3.
- `fcPage(rows): { modified, removed }` — every non-`void` row goes in **`modified`** (`applySyncPage` updates a known
  id in place and creates an unknown one); every `void` row's id goes in **`removed`** (unknown ids are skipped there
  already, so a void hold never seen is never created). Nothing goes in `added`. A pending row that posts is therefore
  the same row updated: `pending: false` and any changed amount, date or name, and any match it had stays.
- `parseCursor(s)` / `cursorText(c)` — §5.3. A cursor that won't parse reads as empty (a full re-read writes nothing
  new: the ids are unique).
- `accountState(a)` — `active` | `needs_relink` | `disconnected`, and `deactivatesOn` (YYYY-MM-DD) from
  `status_details.active.expected_deactivation_date`.

## 5. Adapter: `core/server/connections/stripe-fc.ts` and `stripe-fc-platform.ts`

### 5.1 Platform calls (`stripe-fc-platform.ts`, no sealed row needed)

- `ensureHolder(orgId, mode)` — §3 "Holder".
- `createSession({ customer, mode })` — `account_holder[type]=customer`, `permissions: [transactions, balances]`,
  `filters.countries: [US]`, no `return_url`, no `prefetch` (subscribe does the first refresh). Returns the client
  secret only to the route; it is never stored or logged.
- `sessionAccounts({ sessionId, customer, mode })` — reads the Session **from Stripe** and refuses it when its
  `account_holder.customer` is not the org's holder (never trusts ids from the client).
- `subscribe(fca)` — `features[]=transactions` on each account the community keeps.
- `disconnect(fca)` — idempotent: an already disconnected account is fine.

### 5.2 The adapter (`BankFeedAdapter`)

Built in the registry like `plaid`, from the sealed `{ mode, customer, accounts }`, on `getStripeForMode(mode)` with the
`withConnection` signal passed to each call.

- `listAccounts()` — `GET accounts/{fca}` for each sealed account (no balance refresh: reading the account is free).
- `syncTransactions(cursor)` — one page per call. Picks the next account in the cursor's run (or starts one), lists
  100 rows with `transaction_refresh[after]` = that account's saved ref (none on its first sync) and `starting_after`
  for paging, and returns `fcPage(rows)` plus `accounts` (the account just read) and the next cursor. `hasMore` is true
  until every account is done. An account that is not `active`, or whose `transaction_refresh` is null or not
  `succeeded`, contributes no rows and keeps its ref.
- `removeItem()` — `disconnect` each sealed account. This is what stops the 30¢.
- `refresh(feature: "transactions" | "balance")` — new, optional on `BankFeedAdapter` (Plaid leaves it out). Asks for an
  on-demand refresh on each active account whose `next_refresh_available_at` has passed; answers which it asked.
- `test()` — `GET accounts/{first}`.

Errors map to the existing `ProviderFailure` reasons, never with Stripe's text:

| Stripe | Reason |
|---|---|
| account `status` `inactive` or `disconnected` (read first; the list error has no `code`) | `provider_auth` (the row needs re-linking) |
| `resource_missing` on an account | `provider_auth` |
| 401 / 403 (our key) | `provider_down`, logged as configuration, never as the bank's fault |
| 429, 5xx, network, an answer not shaped as expected | `provider_down` |
| abort | `provider_timeout` (as `call.ts` does) |

Missing keys for the row's mode answer 503 `stripe_fc_not_configured`, as Plaid's do.

### 5.3 The cursor

```json
{ "v": 1, "refs": { "fca_A": "fctxnref_x" }, "from": { "fca_B": "2026-11-02" }, "run": { "a": "fca_A", "t": "fctxnref_y", "s": "fctxn_last" } }
```

- `refs`: per account, the last `transaction_refresh.id` fully read.
- `run`: the account being read, the refresh it is reading up to (`t`, taken from the account when its run starts) and
  the last row id for `starting_after`. When an account's last page is read, `refs[a] = t` and `run` moves on.
- `from`: per account, the first date written (re-link cutover, §7). Rows dated before it are dropped in the adapter.
- The sync stores the final cursor only after every page is written (as today), so a crash re-reads from the old refs
  and writes nothing twice. Rows changed by a refresh that finished mid-read are listed again next time and write
  nothing. `SYNC_MAX_PAGES` (20 × 100 rows) still caps one run; `more` carries on next run.

## 6. Sync and webhook

**Sync** (`core/server/bank/sync.ts`, 2.2), for every provider: `syncing_since` lock (skip when under 10 minutes old,
take it when older), released in `finally`; `last_attempt_at` set at the start, and the "Sync now" floor (10 minutes,
429) reads it, so a failed sync holds the floor too. **Balances (Q4):** when the provider has `refresh` and the newest
`balance_at` of the connection's accounts is over 7 days old, the sync asks `refresh("balance")` (10¢ an account); the
`refreshed_balance` event or the next sync stores it. "Sync now" asks `refresh("transactions")` and `refresh("balance")`,
then syncs what is there; the webhook brings the rest.

**First connect.** Subscribing starts a refresh that takes seconds in test and an unknown time live, so the connect route
runs the first sync inline (it usually writes only accounts and balances) and answers; `refreshed_transactions` writes
the rows. The card says "Getting your transactions…" until `last_synced_at` has rows behind it.

**Webhook (3.2)** in `core/server/api/stripe/webhook.post.ts`: `financial_connections.account.*` is routed **before**
`resolveEventCommunity` and the account guard, right after the event ledger claim, to
`handleBankFeedEvent(event)` in `core/server/bank/stripe-events.ts`:

1. Find the `bank_accounts` row by `external_id = data.object.id` and its connection. **None → settle `ignored`, 200**
   (Earnest's links, pay-by-bank, another community's mode).
2. `event.livemode` must match the connection's sealed mode; else ignored.
3. The org comes from that row, never from event metadata. The ledger entry is settled with that org.
4. Status events don't trust event order: they re-read the account through the adapter and apply its state.

| Event | Action |
|---|---|
| `refreshed_transactions` | `succeeded` → `syncConnection` (25 s; the cron catches up on a timeout). `failed` → nothing written; the cron's next sync meets the same state and records it as any sync failure does |
| `refreshed_balance` | store the account's balance and `balance_at` |
| `upcoming_deactivation`, `expected_deactivation_date_updated` | `deactivates_on` = the earliest date over the connection's accounts. The row stays `active` (E§7: it still syncs). The card shows "Reconnect by Jan 12" |
| `deactivated` | the account goes into `settings.stopped` and gives no rows; the other accounts keep syncing and the row stays `active`. The card says "Savings ••1234 stopped updating." with Reconnect. When no account is left `active`, the row goes `failing` with reason `provider_auth`, as a Plaid `ITEM_LOGIN_REQUIRED` does |
| `reactivated` | the account leaves `settings.stopped`, `deactivates_on` is recomputed, a `failing` row goes back to `active`, then a sync |
| `disconnected` | the account's `bank_accounts` row goes `disconnected`, leaves the sealed list and goes into `settings.stopped`; the others keep syncing. When none is left `active`, the connection goes `failing` (a connection has no `disconnected` status); history is kept |
| `created` | not enabled on the endpoint |

So 0.3's list is **seven** events, not five: add `expected_deactivation_date_updated` and `reactivated` (both in
Stripe's docs, neither raised in test).

A successful Reconnect clears `settings.stopped`. A `paused` connection ignores every status event (5.1, 5.1b).

## 7. Routes (3.1)

- `POST bank/link-token` answers `{ provider: "stripe_fc", clientSecret, testMode }` for Stripe (after `ensureHolder` and
  `createSession`), `{ provider: "plaid", linkToken }` for Plaid, `{ demo: true }` on the demo. Which one: Stripe unless
  Phase P has switched Plaid on. With `connectionId` (Reconnect): a new Session for the same holder.
- `POST bank/connections` takes `{ orgId, sessionId, clientKey }` as well as Plaid's body. Reads the Session's accounts
  from Stripe (§5.1); refuses a duplicate with the existing `isDuplicateItem` on (institution, masks); seals
  `{ mode, customer, accounts }`; `subscribe` each account; first sync inline; `bank_connected`. Account choice stays
  Stripe's own picker: an account the admin doesn't want is hidden afterwards (`status: hidden`), as today.
- **Reconnect** (`connectionId` set): the new Session's accounts replace the sealed list; a new `fca_` whose
  (mask, subtype) equals an account already on the row takes over that `bank_accounts` row (`external_id` updated), and
  the cursor gets `from[fca] =` the day after that account's newest posted row, so the new link's history (new `fctxn_`
  ids for old rows) is not written twice. The old `fca_` ids are disconnected. Stripe's relink API (public preview,
  same `fca_`) is left out.
- Disconnect, delete, pause, the sweep: one `dropBankItem(row)` that calls the adapter's `removeItem` for either provider
  (Plaid's `/item/remove`, Stripe's disconnects). **Forget this connection** (admin): deletes a row whose secret won't
  open, after an attempt; it says the bank may keep billing until the bank's access ends, and for Stripe it also
  disconnects the accounts by `external_id` when the platform key can reach them (they are the platform's).

## 8. Fixtures (`tests/fixtures/stripe-fc/`)

| File | What |
|---|---|
| `account.active.json` | "Success" after a refresh: subscribed, balance, `transaction_refresh` (E) |
| `account.upcoming-deactivation.json` | active with `expected_deactivation_date` (E) |
| `account.inactive.json` | inactive, empty `status_details` (E) |
| `account.disconnected.json` | after `disconnect` (E) |
| `transactions.list.json` | six posted rows, `has_more` true for paging (E) |
| `transactions.list.after-unchanged-refresh.json` | `after=` an unchanged refresh: empty (E) |
| `transactions.list.disconnected-error.json` | the list error on a disconnected account, no `code` (E) |
| `transactions.synthetic-pending.json` | **hand-written**: pending → posted with a changed amount, and a voided hold (E) |
| `events/*.json` | created, refreshed_transactions, refreshed_balance, upcoming_deactivation, deactivated, disconnected (E) |
| `session.customer.json` | this spike: a Session with a Customer holder, client secret redacted, no `return_url` |
| `session.account-holder.json` | this spike: the refusal without `require_payment_method_support`, and acceptance with it |

## 9. Build order (replaces plan §5 where they differ)

| Id | Change from the plan |
|---|---|
| 1.1 | Fields per §3 only (`stripe_fc`, `syncing_since`, `last_attempt_at`, `deactivates_on`). No `bank_accounts` or `bank_transactions` field: the cursor and cutover live in `sync_cursor` (§5.3) |
| 2.1 | Per §4 and §5. `refresh` added to `BankFeedAdapter` as optional. Tests on the fixtures: no flip (`+10000` → `100.00`), pending → posted updates in place and keeps a match, void removes, void unseen writes nothing, a replayed page writes nothing, paging across two accounts with the cursor, a crash after page 1 leaves the cursor and the rerun writes no duplicate, `from` drops older rows, an inactive account gives `provider_auth`, no Stripe text in any error, no network |
| 2.2 | As the plan, plus the weekly balance refresh rule (§6) on the optional `refresh` |
| 3.1 | Per §7: the Session's accounts read from Stripe; the holder check; Reconnect re-points by (mask, subtype) and sets `from`; mode sealed from `stripeModeFor` |
| 3.2 | Per §6: routed before the community resolver and the account guard; unknown `fca_` and a mode mismatch ignored with 200; status events re-read the account; `upcoming_deactivation` keeps the row `active`. Tests also: a Stripe event for an Earnest account is ignored |
| 0.3 | Peter enables **seven** events (§6) on the platform endpoint `app.hoaconnect.info/api/stripe/webhook`, test and live. Earnest's endpoints on the same account are Earnest's to set |
| 4.1 | Stripe's window offers "Save with Link"; the walk chooses "Finish without saving". "Getting your transactions…" until the first rows arrive. No return page |
| 5.3 | Adds the three live checks test mode can't make: a pending row keeps its `fctxn_` id when it posts, a card's sign and balance, and a row's date against the statement. If a card's sign comes back reversed, `fcToPlaidTransaction` takes a per-subcategory flip and its test changes; nothing else does |
