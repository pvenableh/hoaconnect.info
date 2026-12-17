# Plan — A live bank feed (BL)

Written 2026-12-17. Plan only: no feature code yet. Builds on `docs/spec-bank-accounts.md` (Phase 4 of
`docs/plan-funds-and-ar.md`, built through step 8 and step 10) and on Earnest's `~/Sites/earnest/earnest/docs/bank-feed-plan.md`
(Stripe Financial Connections first, Plaid as the backup). Every organization on the instance is test data.

## 0. What this plan is for

A community at Track can connect a bank and see its rows arrive every day. Today that only works with the sample
bank: the Plaid code is finished but has never reached Plaid. This plan puts Stripe Financial Connections in front as
the first provider, on the Stripe account HOA Connect already has, and keeps Plaid behind the same adapter as the
backup.

## 1. What is built (reviewed 2026-12-17)

**Finished and on `main`, provider-neutral.** None of this changes:

| Piece | Where |
|---|---|
| Records: `bank_accounts`, `bank_transactions`, the feed fields on `hoa_connections` (applied 2026-12-04) | `scripts/create-bank-feed.ts` |
| Sync: cursor saved only after every page is written, replay writes no duplicate, removed rows marked and unmatched | `core/server/bank/sync.ts`, cron `GET /api/bank/sync` (`15 11 * * *`) |
| Sealed secrets, `withConnection`, the adapter registry | `core/server/connections/{call,index}.ts` |
| Routes: connect, disconnect, sync now, accounts, transactions, matches (deposit, transfer, payout, expense), names on payments | `core/server/api/org/bank/**` |
| Pure rules: pairing, deposit, payout and expense matching, holdings, fund vs bank, balance trend, access | `core/shared/bank/*.ts` |
| Screens: Setup › Bank accounts, Money › Bank, "Seen at the bank" on deposits, owner balances | `app/components/Bank/*` |
| The sample bank (no network), used by every org today | `core/server/connections/demo.ts` |
| Statement upload (CSV, OFX, PDF) for older history | `core/shared/bank/statement-*.ts`, Past Books |

**Finished but Plaid-only, never run against Plaid:**

- `core/server/connections/plaid.ts`, `plaid-platform.ts`, `core/shared/bank/plaid-map.ts`, hand-written fixtures in
  `tests/fixtures/plaid/`.
- The browser half: `loadPlaidLink` in `app/components/Bank/bank.ts`, `BankSettings.vue`, `app/pages/bank/oauth.vue`.
- No `PLAID_*` key is set anywhere. Spec step 9 (Sandbox check) and step 11 (Production) never started.

**Plaid's shapes leak into the neutral layer.** `BankSyncPage` and `BankAccountInfo`
(`core/shared/connections/categories.ts:160-180`) are Plaid's types, and `toTransactionDraft` flips Plaid's sign. A
second provider either emits pages in that shape or the types get neutral names. §3 picks the first: less to change.

**Not built:** Stripe Financial Connections. The only use in the repo is the `us_bank_account` pay method.

**Open items from the Phase 4 review that matter once a real bank is connected** (`plan-funds-and-ar.md` §9, "Listed,
not fixed"):

1. No lock: the cron and "Sync now" can sync one connection at once, and the second run fails.
2. A connection whose sealed secret no longer opens can't be disconnected, while the provider keeps billing.
3. "Sync now" is limited by `last_synced_at`, which only a successful sync writes. A failing bank can be retried at will.
4. If the author write fails after the connection row is made, the row stays with a dead token.

## 2. Stripe first, Plaid as backup

Earnest's plan §3 has the full comparison, read from the providers' pages on 2026-12-17. What decides it here:

| | Stripe Financial Connections | Plaid |
|---|---|---|
| Account | HOA Connect's platform Stripe account; keys, Stripe.js and the webhook are already in the app | New vendor, keys, contract, security questionnaire |
| Price | Published: 30¢ per institution per account holder per month for transactions; 10¢ per balance call | Not published; per Item per month |
| First history | Up to 180 days | Up to 730 days |
| Refresh | Daily once subscribed, plus a webhook | Cursor sync; webhook not built |
| Before live | Financial Connections registration in the Dashboard | Production access, compliance center, OAuth approval per bank |
| Code here | To build (this plan) | Built, untested against Plaid |

Stripe goes first because nothing new has to be opened and the cost is known. Plaid stays for a community whose bank
Stripe can't read: its code needs keys and a Sandbox check, not a build.

## 3. Design

Everything not named here stays as `docs/spec-bank-accounts.md` has it.

**Provider.** A new `stripe_fc` provider in category `bank_feed`, registered like `plaid`: not addable through the
generic Connections create, one row per bank sign-in.

**Account holder.** One Stripe Customer per organization on the platform account, made on first connect, its id kept
on the connection. It works whether or not the community has finished Stripe Connect, and it is what Earnest does, so
Earnest's spike results carry over. The spike (0.2) also tries the community's Express account as the holder and
records which the spec uses.

**Adapter.** `core/server/connections/stripe-fc.ts` implements `BankFeedAdapter` and emits pages in the shape the sync
already reads:

- a new transaction is `added`; a pending one that posts keeps its id at Stripe, so it is `modified`; a `void` one is
  `removed`;
- amounts are turned to the sign `toTransactionDraft` expects, in a pure `core/shared/bank/stripe-fc-map.ts`;
- the cursor is opaque to the sync: a small JSON of each account's last handled transaction refresh;
- `removeItem` disconnects each account at Stripe, which is what stops the bill.

Platform calls (ensure the Customer, create the Session with `transactions`, read the Session's accounts, subscribe)
go in `stripe-fc-platform.ts` on the existing `core/server/utils/stripe.ts` client. Test key off production, as
everywhere else.

**Sync.** `core/server/bank/sync.ts` gains what the review listed: a `syncing_since` lock with a stale timeout, and a
`last_attempt_at` floor that a failed sync also respects. Both apply to every provider.

**Webhook.** `core/server/api/stripe/webhook.post.ts` routes the five `financial_connections.account.*` events. They
come from the platform account, so the organization is found through the connection row, never from event metadata.
`refreshed_transactions` runs a sync; `deactivated` and `upcoming_deactivation` mark the connection for re-linking with
a date; `disconnected` marks it disconnected. The daily cron stays as the catch-up.

**Routes.** `POST bank/link-token` answers which provider to open and its client secret. `POST bank/connections` takes
a Stripe session id as well as a Plaid public token. Disconnect, delete, pause and the sweep call the adapter's
`removeItem` for either provider. A new admin "Forget this connection" path removes a row whose secret no longer opens.

**Screens.** "Connect a bank" opens Stripe's own window through the Stripe.js loader the pay form uses. A connection
card shows "Updated 2 hours ago", or "Reconnect by Jan 12" when the bank's consent is ending. The sample bank stays for
the demo community. No new page; nothing under `app/components/ui` changes.

**Records** (additive, `pnpm add:bank-stripe`): the `stripe_fc` provider choice; `hoa_connections.syncing_since`,
`last_attempt_at`, `deactivates_on`. No new collection.

## 4. Decisions for Peter (answer once, before Phase 1)

| # | Question | Recommendation |
|---|---|---|
| Q1 | Which provider do communities get? | Stripe Financial Connections. Plaid only through Phase P |
| Q2 | Who pays the 30¢ per bank per month? | HOA Connect, as part of Track. No add-on. It is a reason to move up to Track, and it closes the pricing question spec-bank-accounts left open |
| Q3 | History | Take what Stripe gives (up to 180 days). Older months come from statement upload in Past Books, already built |
| Q4 | Balances cost 10¢ a call at Stripe | Refresh weekly and on "Sync now", and show the date beside the balance. Not daily |
| Q5 | Webhook as well as the cron? | Yes for Stripe: the endpoint exists. Plaid stays cron-only |
| Q6 | The review's open items (§1) | Fix all four in this plan (2.2 and 3.1) |
| Q7 | Earnest's spike | Use its results if `~/Sites/earnest/earnest/docs/bank-feed-spec.md` is committed when 0.2 starts; otherwise 0.2 runs the spike here |
| Q8 | When does Plaid get switched on? | Not in this plan. Phase P runs on your word, when a real community's bank fails in Stripe's window |

Peter's actions, not decisions (0.3): complete Financial Connections registration in the Stripe Dashboard, and add the
five `financial_connections.account.*` events to the platform webhook endpoints, test and live.

## 5. Phases and packages

Model: H = Haiku, S = Sonnet, O = Opus. "Stop" waits for Peter. No package runs on Fable.

**Status (2026-12-17):** done: 0.1 `fa09e532`, 0.2 `b784d213`, 1.1 `cb7e35ea`, 2.1 `22a69162`, 2.2 `fd4f8561`, 3.1 `de32cd1c`, 3.2 `4b0e8562`, 4.1 `7ae00b47`, 5.1 `0959537a`, 5.1b `ec2dee20` (Peter: one stopped account shows Reconnect naming it), 5.2 `f0f4f7f2`. 0.3 done by Peter. 5.3 waits for Peter: it runs on 1033 Lenox (real members; nothing may email them) once he has the bank sign-in; 1033 must move from `records` to Track first. Deployed as `2.4.29c5bd8`. Phase P not run.

### Phase 0 — decisions and spec

| Id | Model | What | Read first | Done when |
|---|---|---|---|---|
| 0.1 | — | Conductor puts Q1 to Q8 to Peter in one message. **Stop** | §4 | Answers in §6 |
| 0.2 | O | Spec. Read Earnest's spec if it exists (Q7); else spike in Stripe **test mode** from a script in the scratchpad, not the app: Customer, Session with `transactions`, a test institution, subscribe, list, refresh. Confirm: Customer vs Express account as holder, pending → posted keeps the id, amount sign, the event payloads, whether the window needs a return page. Save sample answers as fixtures in `tests/fixtures/stripe-fc/`. Write `docs/spec-bank-feed-stripe.md`: only what differs from spec-bank-accounts, plus a build order | this plan §3; Earnest's plan §3 and §4; `core/shared/connections/categories.ts:156-180`; `core/shared/bank/plaid-map.ts`; `core/server/utils/stripe.ts` | Spec and fixtures committed; its build order replaces §5 where they differ |
| 0.3 | — | Peter: registration and webhook events. **Stop**, but Phases 1 to 4 run in test mode without it | — | Registration approved |

### Phase 1 — records

| Id | Model | What | Read first | Done when |
|---|---|---|---|---|
| 1.1 | S | `scripts/add-bank-stripe.ts` (`pnpm add:bank-stripe`), idempotent, dry run first; hand-written types; `stripe_fc` in `core/shared/connections/records.ts`; the export strips the new fields. **Stop for the apply**, then `pnpm generate:types` and `pnpm snapshot:layout` | `scripts/create-bank-feed.ts`; spec §Records | Dry run shows only additions; a second run skips everything; types match |

### Phase 2 — core

| Id | Model | What | Read first | Done when |
|---|---|---|---|---|
| 2.1 | O | `stripe-fc-map.ts` (pure), `stripe-fc.ts` (adapter), `stripe-fc-platform.ts`, the registry entry | spec; `core/server/connections/{plaid,plaid-platform,index}.ts`; `tests/server/plaid-adapter.test.ts` | Tests on the 0.2 fixtures: sign, pending → posted keeps its match, void, a replayed page writes nothing, error mapping leaks no provider text, no test touches the network |
| 2.2 | O | Sync lock and attempt floor in `sync.ts`; the weekly balance rule (Q4) | `core/server/bank/sync.ts`; `tests/server/bank-sync.test.ts` | Tests: a held lock skips, a stale lock is taken, a failed sync holds the floor; every existing sync test passes untouched |

### Phase 3 — routes

| Id | Model | What | Read first | Done when |
|---|---|---|---|---|
| 3.1 | S | `link-token.post.ts` and `connections/index.post.ts` take Stripe; one `dropBankItem` for both providers in disconnect, delete, pause and sweep; "Forget this connection"; the dead-token row (§1 item 4) | `core/server/api/org/bank/{link-token.post,connections/*}.ts`; `core/server/connections/{pause,sweep}.ts`; `tests/server/bank-routes.test.ts` | Tests: every gate in spec-bank-accounts §3 holds for `stripe_fc`; a duplicate bank is refused; forget works on a secret that won't open |
| 3.2 | S | Webhook: the five events (§3) | `core/server/api/stripe/webhook.post.ts` (the event switch and the account guard only); `core/server/utils/stripe-event-ledger.ts` | Tests: a replayed event, an unknown account, deactivation sets the date, the guard lets a platform event through |

### Phase 4 — screens

| Id | Model | What | Read first | Done when |
|---|---|---|---|---|
| 4.1 | S | `BankSettings.vue` and `bank.ts`: Stripe's window, updated and reconnect states, re-link, forget. Release note | `app/components/Bank/{BankSettings.vue,bank.ts}`; the pay form's Stripe.js loader; `docs/ux-standards.md` | Walked on payments-test in test mode with a Stripe test bank: connect, map Reserve, sync now, disconnect; light, dark and phone width |

### Phase 5 — close

| Id | Model | What | Done when |
|---|---|---|---|
| 5.1 | O | Review of 2.1, 2.2 and 3.x; full suite, one typecheck, `pnpm audit:all`; walk as admin, board seat, `billing` manager and owner: pair a transfer, match a deposit and a payout, owner balance | Ten-line report; fixes committed |
| 5.2 | H | Status here; `spec-bank-accounts.md` and `plan-funds-and-ar.md` §9 say Stripe is the first provider and which listed items are closed; `docs/go-live-checklist.md` gains the 0.3 and 5.3 lines | Committed |
| 5.3 | — | After 0.3: Peter connects one real bank in live mode on a test community. **Stop** (live data, 30¢ a month) | One sync, one re-sync, a clean disconnect |

### Phase P — Plaid backup (only on Peter's word, with his Plaid keys)

| Id | Model | What | Done when |
|---|---|---|---|
| P.1 | S | spec-bank-accounts step 9 as written: Sandbox connect, sync, forced re-login, disconnect; fixtures replaced with real shapes | That step's done-when |
| P.2 | S | "My bank isn't listed" under Connect opens Plaid when the server has keys | Walked in Sandbox |
| P.3 | O | Review of P.1 and P.2 | Report; fixes committed |

## 6. Decided

Answered by Peter 2026-12-17: all eight as recommended.

- Q1: Stripe Financial Connections is the provider. Plaid only through Phase P.
- Q2: HOA Connect pays the 30¢ per bank per month as part of Track. No add-on.
- Q3: History is what Stripe gives (up to 180 days). Older months come from statement upload in Past Books.
- Q4: Balances refresh weekly and on "Sync now", with the date shown beside the balance. Not daily.
- Q5: Stripe uses the webhook as well as the cron. Plaid stays cron-only.
- Q6: All four review items (§1) are fixed in this plan (2.2 and 3.1).
- Q7: Earnest's spec is committed (`ddd70894`), so 0.2 builds on its results.
- Q8: Plaid is not switched on in this plan. Phase P runs only on Peter's word.

0.3 (registration and webhook events) is Peter's and does not hold up Phases 1 to 4.

## 7. How to run this plan: conductor and nested sessions

The parent session is the **conductor**, on **Opus**. It writes no feature code. It starts one nested session per
package, checks what comes back, and fills the status here.

### Models

| Model | Used for |
|---|---|
| **Haiku** | 5.2 |
| **Sonnet** | 1.1, 3.1, 3.2, 4.1, P.1, P.2 |
| **Opus** | The conductor; 0.2, 2.1, 2.2, 5.1, P.3 |
| **Fable** | Only after Opus has failed the same package twice. The conductor tells Peter before starting it |

### Keeping the token count down

1. The conductor reads §3 to §7 of this file and nothing else up front. Workers read the specs and the code.
2. One package, one fresh session. Never fork the conductor's conversation into a worker. The brief is five lines:
   package id, spec section, read-first files, checks to run, done-when. No pasted spec text.
3. Workers read only their "Read first" column before they start, and report in ten lines or fewer: what changed,
   commands run and results, anything left undone.
4. The conductor verifies with small reads: `git diff --stat`, the package's tests, the one file the done-when names.
5. One writer at a time, in the order of §5.
6. Checks sized to the change: per package its own tests, lint on touched files and the pre-commit audits. The full
   suite and typecheck run once, in 5.1.

### Rules

1. Run to the end. Start the next package as soon as the last checks out. Do not ask between packages.
2. Stop only for: the §4 answers (0.1), the schema apply (1.1), the live connect (5.3), a design call the spec raises
   with no recommendation, a Fable escalation. 0.3 does not hold up the build.
3. Commit to local `main`, never push. One commit per package.
4. Stripe is test mode until 5.3. Walks use the seeded test users on payments-test. Nothing emails 1033 Lenox.
5. Remote Control: new sessions can only start on a turn Peter typed. If he is leaving, say which package the chain
   will stop at.

### Standing constraints for every worker brief

- Never edit `app/components/ui`; wrap shadcn in a project component.
- Follow `docs/ux-standards.md`; never raise an audit baseline. Finance screens stay simple: no new panels.
- Directus reads serialize: cut the read count (`readItemsBatch`).
- Role check, then `requireModule(event, orgId, "bank_feed")`, on every bank route.
- No secret, cursor or provider text in an answer or a log.
- Schema goes through repo scripts, dry run first; the `directus-hoaconnect` MCP may be down.
- A new MAJOR.MINOR needs an entry in `core/shared/app/release-notes.ts`.
- Never read `node_modules/`, `.nuxt/`, `.output/`, `dist/`, `.claude/worktrees/` or lockfiles.

## 8. Left out, on purpose

- Renaming the Plaid-shaped page types to neutral names.
- Daily balances, ownership checks, investment accounts.
- Categories and coding rules (spec-bank-accounts Decided 10 still holds).
- Charging communities for the feed (Q2).
- A Plaid webhook.

## 9. Kickoff prompt for the conductor

Open a new session in this repo, set its model to **Opus**, then paste:

```text
Run docs/plan-bank-feed-live.md as conductor. Read §3 to §7 only and follow the conductor rules exactly. Put the §4 questions to me in one message. When I have answered, record the answers in §6, run 0.2 on Opus in a fresh nested session, then run Phase 1 to Phase 5 to the end in fresh nested sessions on the model each package names, one writer at a time. Skip Phase P unless I ask for it. Do not use Fable unless the escalation rule is met, and tell me first. Commit locally, never push, keep Stripe in test mode, and stop only for what §7 rule 2 lists.
```
