# Plan — Bank rows that explain themselves (BR)

Written 2026-12-17. Plan only: no feature code yet. Source: the Earnest Money review brief of 2026-12-17 ("one set of
books, and a learner that tags bank rows"). Builds on `docs/spec-bank-accounts.md`, `docs/spec-past-books.md` and
`docs/plan-bank-feed-live.md`. Every organization on the instance is test data; 1033 Lenox has real members and nothing
may email them.

## 0. What this plan is for

A bank row should arrive with a suggested answer and a reason a person can read, so a treasurer confirms by payee
instead of labelling row by row. Plain code settles what it can; AI is asked once per new payee, only when the
community has turned it on, and never about deposits.

Phases 1 to 7 are the learner. Phase B (one definition per number, and a four-number line on Finances) is separate and
runs only on Peter's word.

## 1. What is built (the brief's claims, checked 2026-12-17)

| Brief said | Found |
|---|---|
| Fund comes from `bank_accounts.fund`; "Fund tagging, not fund accounting" | Right (`docs/spec-bank-accounts.md:7`). For past and uploaded rows the fund is on each line (`bank_row_lines.fund`) |
| `not_ours` is a line kind | Right. `LINE_KINDS` at `core/shared/bank/row-lines.ts:19-30`: `owner_payment`, `paid_ahead`, `expense`, `transfer`, `bank_interest`, `other_income`, `bank_fee`, `owner_refund`, `not_ours`, `unexplained` |
| `payout-match.ts` links a payout to its charges and income comes from them | **Wrong.** `core/shared/bank/payout-match.ts` matches a Stripe payout to the bank row it landed as. Payout to payments is `core/server/utils/payouts.ts` (`itemisePayout`). Income comes from `payment_allocations` (`core/shared/money/summary.ts`). The conclusion still holds: payouts need no new rule |
| `suggestLines` exists and nothing calls it | Right. `row-lines.ts:264`, `SuggestFacts` at `:247`. Only `tests/shared/bank-row-lines.test.ts` calls it. `past-books/rows/[id]/suggest.post.ts` exists and does not use it |
| `payment_names` has dates, several units per name, opt-in `remember` | Right. `core/shared/bank/payment-names.ts`; `bank/transactions/[id]/party.post.ts:28`; writer `core/server/utils/bank-party.ts` |
| Two tagging models | Right, with one correction: both sit on `bank_transactions`, and `isPastRow` (`row-lines.ts` ~230) decides. A feed row on or after the books start stores `match_kind` plus a link to a deposit, transfer, expense or payout, and `unit`/`vendor` for who it is with; the category lives on the recorded expense. An uploaded row, or one before the start, is split into `bank_row_lines` |
| Category keys at `core/shared/finance/categories.ts:15-28` | Right. Twelve: `insurance`, `landscaping`, `utilities`, `maintenance`, `management`, `professional`, `admin`, `taxes_licenses`, `bank_fees`, `reserve_projects`, `amenities`, `other` |
| `past-review.ts` charges the org wallet | Right. `reviewPastRows` at `core/server/utils/past-review.ts:167`: wallet check, then `chargeForCompletion` (`ai-wallet.ts:193`) after the answer |

**Found beyond the brief:**

1. A payee cleaner already exists: `payeeOf` (`payment-names.ts:44`) and `nameKey` (`:81`), which match the whole name.
   The learner's key extends these; it does not start a second cleaner.
2. The past-books review sends owners' names and payer names to the model (`reviewPayload`,
   `core/shared/bank/past-review.ts:93`). The brief's rule says deposit payees must not go to a model. See Q7.
3. `plan-bank-feed-live.md` §8 left out "categories and coding rules (spec-bank-accounts Decided 10 still holds)". This
   plan reverses that. See Q6.
4. New bank collections carry no Directus policy: every read and write is a server route on the app token
   (`scripts/add-payment-names.ts`). That is how the learner's fields stay unforgeable.
5. No forecast and no "upcoming bills" function exist anywhere. Outstanding and collected are each computed in several
   places (list in Phase B).

## 2. Principles (from the brief, kept)

1. The bank is the truth for cash; the ledger explains it. The unexplained pile is the work queue.
2. Cheapest explanation first: rules, then memory, then the vendor pack, then AI, then a person.
3. Every suggestion carries a reason a person can read, and one correction undoes it.
4. Nothing the learner does creates a ledger entry. A person's confirm does.
5. A learner error never fails a save: it runs after the tag is written, inside its own catch.
6. No owner's name or amount in a plan, a log, a test fixture or anything sent to a model.

## 3. Design

The spec (0.2) settles the details. This is the shape it starts from.

**One suggestion, two places it lands.** The learner always answers with a `LineDraft` (`kind`, `category`, `vendorId`,
`fundId`, `unitId`, `suggested_from`, `suggested_reason`). On a past or uploaded row it is shown beside the row, computed on read and never stored (spec §5). On
a feed row it prefills the party and the Record expense sheet. Feed rows keep the storage they have (Q1).

**Payee key.** `core/shared/bank/payee-key.ts`, pure, built on `payeeOf` and `nameKey`. It drops trailing account or
card digits, a glued city and state, store numbers and reference ids. It strips true processor prefixes (`SQ *`,
`PAYPAL *`) and keeps prefixes that name the product (`GOOGLE *ADS` is not `GOOGLE *WORKSPACE`). An empty payee falls
back to the cleaned description. The key is stored on the row (`bank_transactions.payee_key`) when the row is written.

**Counted memory.** A new server-only collection `payee_memory`: organization, key, direction, the answer (kind,
category, vendor, fund), source (`person`, `pack`, `assistant`), agreeing count, total count, last tagged, last
corrected. A person's confirm adds to it; a correction resets it to suggestion. Memory is for money out, transfers,
bank fees, interest and `not_ours`. Owner payments stay with `payment_names`, which already does that job with dates.

**Order of suggestion for a row.** Row home already chosen → transfer pair → dues amount → memory → vendor pack →
stored AI answer → nothing. The first hit wins and names itself in `suggested_from`. `SUGGESTED_FROM` gains `pack`.

**Strength.** Three agreeing person tags, at least 75% agreement, no correction in 90 days makes a suggestion
"strong". In this plan strong means ticked by default in the queue, not applied (Q4).

**Vendor pack.** `core/shared/bank/vendor-pack.ts`, pure: key patterns to one of the twelve category keys. A test
fails if a pack entry names a category that isn't a real key. Amazon, Home Depot, PayPal and the like are left out.

**Queue.** Money › Bank groups rows waiting for an answer by payee, with the reason on each group; one confirm covers
the group for money out. Deposits to a home are confirmed one row at a time (Q2). The Past Books worksheet shows the
same reason and confirms a payee group through the existing `lines/bulk.post.ts`. No new page.

**AI tier.** One call classifies a batch of new outflow payee keys (key text only, no amounts, no deposits, no homes).
The answer is stored in `payee_memory` with source `assistant`, so it is free afterwards and still only a suggestion.
Community setting: off, ask first, or automatic with a monthly credit cap. Wallet check before every call, charged the
way `reviewPastRows` charges, on the cheapest model tier in `core/shared/ai/credits.ts`.

**Records** (one additive script, one apply): `bank_transactions.payee_key`; collection `payee_memory`; the AI setting
and cap on the organization's bank settings. No policy entry for any of it.

## 4. Decisions for Peter (answer once, before Phase 1)

| # | Question | Recommendation |
|---|---|---|
| Q1 | One tagging model or two? The brief recommends moving feed rows onto lines | One memory and one suggestion shape now; feed rows keep their storage. Moving feed rows to lines rewrites deposit, expense and payout matching and is its own plan. Nothing here blocks it later |
| Q2 | Owner payments suggest-only? | Yes, and confirmed one row at a time, never as a payee group |
| Q3 | Port Earnest's payee key and memory, or build here? | Port if it is committed in `~/Sites/earnest/earnest` when 0.2 starts; otherwise build here from the brief's rules on top of `payeeOf`/`nameKey` |
| Q4 | Thresholds, and does anything apply without a person? | 3 agreeing, 75%, 90 days. In this plan nothing is applied without a click; "strong" only pre-ticks the group. Automatic apply can follow once the numbers are seen on real rows |
| Q5 | May vendor packs later grow from other communities' tags? | Not in this plan. Listed in §8 |
| Q6 | This reverses spec-bank-accounts Decided 10 (no categories or coding rules on the feed) | Agree to reverse it; 7.2 records the change in that spec |
| Q7 | The past-books review already sends owners' and payers' names to the model | Leave it: a person starts it and it can't match deposits without them. The new classifier sends outflow payee keys only. Say if you want the review cut back instead |
| Q8 | AI tier default and price | Off by default; drawn from the community's AI credits like the past-books review. No separate add-on |
| Q9 | Phase B: the overview and one definition per number | Run it after Phase 7, on your word. The overview is four numbers on the existing Finances page (cash at the bank, dues owed, bills to pay, what that leaves) with no 30/60/90 projection, in line with keeping finance views simple |

## 5. Phases and packages

Model: H = Haiku, S = Sonnet, O = Opus. "Stop" waits for Peter. No package runs on Fable. Cap is the package's token
ceiling: a worker that passes it stops and reports what is left.

**Status (2026-12-17):** All packages 0.1–7.2 done. Phase B: B.1 done (`docs/spec-one-set-of-books.md`: owners, 24-line cut list, ten disagreements, two open questions); Peter took both leanings and the QuickBooks rule (spec §Decided); B.2 income done (I1–I8: `isCountedMoney` in `summary.ts` shared by collected and income; Finances, fund rows, briefing, export and Reports' year bar read settled, this-mode money; the charge-side fallback is gone; fixture `tests/shared/one-set-of-books-income.test.ts`); B.2 collected done (C1–C2: `summariseMoney().months` from `collectedMonths`; Home's Collected and Paid-this-month tiles and the Money glance read the hub summary; `collectionMonths` is gone; fixture `tests/shared/one-set-of-books-collected.test.ts`); B.2 outstanding done (O1-O14: `openCharges`/`owedCents` in `summary.ts` are the one open filter; aging, Home, Money glance, Financials report, briefing, `memberStanding`, member panel, email merge, search, prompt count and Units read them; the hub summary carries `aging`; books check rule 3 cross-checks the readings; fixture `tests/shared/one-set-of-books-outstanding.test.ts`); B.3 done (`moneyPosition` in `core/shared/reporting/position.ts` composes `fundBalances` (cash), `summariseMoney().outstanding` (dues owed, gross), `fundCommitted` (bills to pay) and their sum; `finances.get` returns `position` for the board only, in the same batch; the line sits above Money in/out on Finances; walked on payments-test in light, dark and 375: cash $3,778.45 = the Funds balances, dues owed $800 = the Money hub and the aging report, bills to pay $0 = the expenses list; route test `tests/server/money-finances-route.test.ts`); B.4 done: **Phase B done.** Review found every cut-list line on its owner; B.4 fixed the Units page (reads `quickbooks_leads` on its charge rows, tiles and total leave the app's charges out while QuickBooks leads), folded the extra lead read into the existing read in `director-intel.ts` and the member record, read `amount_paid` with the open charges on the hub and Finances (`owedCents` fallback), and made the Money glance's cash-flow chart count paid expenses only on the hub's community months (Finances' money out). It also fixed five suite failures (two test files lacked the Stripe-mode stub B.2 needs) and five type errors from B.2 (`AllocRow.refund_ref`, the aging batch's keys). Suite, typecheck and `audit:all` green. Cash on the line is the funds' book balance, not the bank feed's. Package detail: 0.1 done (answers in §6). 0.2 done: `docs/spec-bank-learner.md`; rows 1.1, 2.1, 2.2, 2.3
and 6.1 below follow its §10. 1.1 done: rows with no lines carry a suggestion computed on read. 2.1 applied (second run skips everything). 2.2 done: `payee-key.ts`, `payee-memory.ts` (`learn`, strength, `answerFromLines`), `suggestLines` in the §4 order with `memory`, `pack`, `assistant` (pack empty until 3.1). 2.3 done: the key is stamped on sync and import writes; `learnFromRows` (`core/server/utils/bank-learner.ts`) runs after `labelRows`, `clearRows`, record-expense and `PATCH bank/transactions/:id`; both list routes read memory in their own batch. 3.1 done: `vendor-pack.ts` (`packCategory`, `packFact`); `memoryFactsFor` fills the `pack` fact (money out, not a person rail), so both list routes offer it after memory. 4.1 done: the feed list adds `groups` (key, label, category, vendor, strength, reason, count, rowIds) and `groupKey` on grouped rows; `POST bank/transactions/confirm-group` records a group through `bookRowExpense` (extracted from record-expense into `bank-row-expense.ts`), counts handled/notGroupable and names held rows (matching expense). 4.2 done: `Bank/PayeeGroups.vue` (shared) on the feed and the Past Years worksheet; groups of rows with one payee confirm in one click (feed: `confirm-group`; worksheet: `lines/bulk`, which stores no `suggested_from`, so pack-sourced groups are confirmed as the person's own answer); release 2.5. 4.2b: the group confirm writes in batches (`bookRowExpenses`: one create, one link update, org name and actor read once, ledger lines together); a 6-row confirm went from 36 to 16 requests in the route test. 4.2c walked on payments-test (2026-12-17, books start Jan 1, 2026 as a draft opening): the worksheet group confirm labelled 3 rows in one click and the group left the queue; PayeeGroups in light, dark and at 375 px (no overflow; the tick box now has a 44 px target); a feed group confirm of 3 rows took about 4.2 s in dev (remote Directus; `confirm-group` plus the reread). 4.2 done. 5.1 done (real run on every org but 1033 Lenox; a second run writes nothing) (`pnpm backfill:payee-keys`, dry run default; `core/shared/bank/payee-backfill.ts`; dry run on all orgs but 1033 Lenox: 612 rows, 554 to key, 33 keys, 163 rows teach memory, 229 waiting rows would be covered, 115 strong). The `suggested_from` field choices lack `pack` (schema untouched; for the conductor). 6.1 done: `core/shared/bank/payee-classify.ts` (candidates, payload, answer check) and `core/server/utils/payee-classify.ts` (`classifyPayees`, `classifyAfterImport`); `POST bank/transactions/classify-payees` (ask; `canMatch`, bank feed, `requireAiAccess`); `auto` runs after a sync or past-books import that brought rows and never fails it. Money-out keys only; a key also seen on money in, a person rail, a pack hit or a home's payment-name key is never sent; 25 keys a call, at most 4 calls a run, on `MODEL_TIERS.fast`; wallet then cap (month's `bank_learner` debits) before each call, charged as `bank_learner`; answers kept as `payee_memory.assistant`, `ai_checked_at` on every key sent. Tests: `tests/server/bank-learner-ai.test.ts` (faked provider). 6.2 done: `GET/PATCH bank/learner-ai` (read: board and admins; write: admins), the Payee Assistant card under Setup › Bank accounts (Off / Ask first / Automatic, the monthly credit cap, `<AiSpendMark>`), and "Ask About These Payees" with the cost mark in the feed when set to ask first (`BankFeed.vue`; the worksheet has no button). Walked on payments-test (2026-12-17): without credits the button says the credits are used up; with 20 test credits it asked about 3 payees and the answer showed as an unticked suggestion with its reason. The setting is back on off and the test wallet at 0. 7.1 done: 2.2, 2.3, 4.1 and 6.1 reviewed against §2, no breach found. Fixed: `classifyPayees` was missing from `AI_MODEL_CALLS` (the suite's one failure; the route carries `allow-ai-activity`, since the util records the activity); the worksheet group confirm now keeps `suggested_from`/reason (pack groups were stored as unsourced); gate tests for `learner-ai` GET/PATCH and `classify-payees` (in `bank-learner-ai.test.ts`); the backfill retries a busy Directus (429/502/503/504); `bank_learner_ai`/`_cap` joined `AI_TOKEN_ONLY_FIELDS`, because the permissions script grants `hoa_organizations` as `*` and a full re-run would have handed them to every role (live checked: no policy names any new field; nothing applied); two typecheck errors from 2.3 (`learnFromRows` rows in `[id].patch.ts` and record-expense) fixed. Full suite: 15 320 passed before the last test edits, the touched files pass after; one typecheck, clean; `pnpm audit:all` green. Recorded in the spec: money-in keys stay out of the AI payload (§8); feed groups cover the loaded pages only (§7). The "Unauthorized" chip at phone width is Nuxt DevTools' own badge (dev only), not the app. Walked on payments-test: admin and board seat read the feed, groups and worksheet; only the admin may change the assistant setting; the `billing` manager and the owner get 403 on every learner route.

### Phase 0 — decisions and spec

| Id | Model | Cap | What | Read first | Done when |
|---|---|---|---|---|---|
| 0.1 | — | — | Conductor puts Q1 to Q9 to Peter in one message. **Stop** | §4 | Answers in §6 |
| 0.2 | O | 250k | Write `docs/spec-bank-learner.md`: key rules with worked examples (made-up payees only), the memory record and its counting rules, the suggestion order, every hook point by route, the queue's states, the records list, the AI payload. Check Earnest for a committed key (Q3). Replace §5 where the build order differs | this plan §1 to §4; `core/shared/bank/row-lines.ts:1-70,225-300`; `core/shared/bank/payment-names.ts`; `core/server/utils/bank-party.ts`; `core/server/api/org/past-books/rows/[id]/suggest.post.ts`; `docs/spec-past-books.md` (the suggestions section only) | Spec committed |

### Phase 1 — the suggestions that already exist reach the screen

| Id | Model | Cap | What | Read first | Done when |
|---|---|---|---|---|---|
| 1.1 | S | 150k | Compute `suggestLines` on read in `GET past-books/years/:year` with row home, dues and pairing facts, for rows with no lines; never stored (spec §5). `rows/:id/suggest` is the helper's route and stays as it is. Show `suggested_reason` on the worksheet row | spec §4–§6; `row-lines.ts:240-300`; `past-books/years/[year]/index.get.ts`; `core/server/utils/past-lines.ts`; `core/shared/bank/pairing.ts`; `app/components/PastBooks/{Row,LineEditor}.vue`; `tests/shared/bank-row-lines.test.ts` | Route test: a dues-amount row and a paired transfer come back suggested with a reason; the read writes nothing; a row with a helper's open suggestion gets no learner suggestion |

### Phase 2 — payee key and memory

| Id | Model | Cap | What | Read first | Done when |
|---|---|---|---|---|---|
| 2.1 | S | 120k | `scripts/add-bank-learner.ts` (`pnpm add:bank-learner`), idempotent, dry run first, every record in spec §9 (with `bank_transactions.learned` and the two organization fields); hand-written types; export strips the new fields. **Stop for the apply**, then `pnpm generate:types` and `pnpm snapshot:layout` | `scripts/add-payment-names.ts`; spec §Records | Dry run shows only additions; a second run skips everything |
| 2.2 | O | 200k | `payee-key.ts` and `payee-memory.ts` (pure: `learn`, strength, correction, spec §2–§3), `pack` in `SUGGESTED_FROM`; `suggestLines` takes `memory`, `pack` and `assistant` facts in the spec §4 order (pack fact empty until 3.1) | spec; `payment-names.ts`; `core/shared/bank/past-review.ts:25-45` (`stripForReview`) | Table tests on made-up dirty payees: glued city, trailing digits, two endings of one merchant give one key, product prefixes stay apart, empty payee falls back; strength flips at each threshold; a replayed or changed row keeps `total` equal to rows (spec §3.2) |
| 2.3 | S | 180k | Stamp the key where rows are written (sync and statement import). `learnFromRows` after each person write, in its own catch: once in `labelRows` (not when suggesting) and `clearRows`, record-expense, and `PATCH bank/transactions/:id`; not party (spec §6.2). Memory facts in both list routes (§6.3) | spec §3, §6; `core/server/bank/sync.ts` (the row writes only); `past-books/imports/index.post.ts` (the row create only); `core/server/utils/past-lines.ts` (`labelRows`, `clearRows`); `bank/transactions/[id]/record-expense.post.ts`; `bank/transactions/[id].patch.ts`; `bank/transactions/index.get.ts`; `past-books/years/[year]/index.get.ts` | Tests: a thrown learner leaves the save intact; three confirms make the fourth row suggested as strong; a correction drops it; a deposit to a home never enters memory |

### Phase 3 — vendor pack

| Id | Model | Cap | What | Read first | Done when |
|---|---|---|---|---|---|
| 3.1 | S | 100k | `vendor-pack.ts` and its place in the suggestion order | spec §Pack; `core/shared/finance/categories.ts:1-40`; `payee-key.ts` | Tests: every entry uses a real category key; a pack hit is a suggestion, never strong, until confirmed once; the left-out merchants return nothing |

### Phase 4 — the queue

| Id | Model | Cap | What | Read first | Done when |
|---|---|---|---|---|---|
| 4.1 | S | 150k | Feed list returns each waiting row's suggestion, reason and payee group; a route confirms a payee group of money-out rows through the existing record-expense writer | spec §Queue; `bank/transactions/index.get.ts`; `core/server/utils/bank-row-expense.ts`; `tests/server/bank-routes.test.ts` (gates only) | Tests: gates as every bank route; a group confirm records one expense per row and refuses a deposit; a repeat confirm writes nothing |
| 4.2 | S | 180k | Money › Bank grouped by payee with the reason and a confirm; the worksheet's payee group confirm. Release note | `app/components/Bank/{BankFeed,ReadyToRecord,RecordExpenseSheet}.vue`; `app/components/PastBooks/Worksheet.vue`; `docs/ux-standards.md` | Walked on payments-test: confirm a group, correct one row, see the group fall back to a plain suggestion; light, dark and phone width |

### Phase 5 — rows already there

| Id | Model | Cap | What | Read first | Done when |
|---|---|---|---|---|---|
| 5.1 | S | 100k | `pnpm backfill:payee-keys`: stamp keys on existing rows and build memory from tags people already made. Dry run by default, prints counts only. **Stop** before the real run | spec; `payee-key.ts`; `payee-memory.ts` | Dry run report: rows keyed, keys found, rows a suggestion would now cover; second real run changes nothing |

### Phase 6 — the AI tier

| Id | Model | Cap | What | Read first | Done when |
|---|---|---|---|---|---|
| 6.1 | O | 200k | Classifier util and route (spec §8): new outflow keys only, no person rails, no key a unit's payment name holds, batched, stored as `assistant` memory; setting off / ask / automatic with a monthly cap; wallet check then charge | spec §AI; `core/server/utils/past-review.ts`; `core/server/api/org/past-books/review.post.ts`; `core/server/utils/ai-wallet.ts:125-210`; `core/shared/ai/credits.ts` | Tests with a faked provider: a deposit key, a Zelle key and a unit's payment-name key are never in the payload; no amount is in the payload; a known key makes no call; an empty wallet and a spent cap both refuse; the answer is never strong |
| 6.2 | S | 100k | The setting under Setup › Bank accounts; "Ask about these payees" in the queue when set to ask first | `app/components/Bank/BankSettings.vue`; the 4.2 queue component | Walked on payments-test with credits and without |

### Phase 7 — close

| Id | Model | Cap | What | Done when |
|---|---|---|---|---|
| 7.1 | O | 200k | Review of 2.2, 2.3, 4.1 and 6.1 against §2; full suite, one typecheck, `pnpm audit:all`, `pnpm setup:permissions:audit` shows no policy naming the new fields; walk as admin, board seat, `billing` manager and owner | Ten-line report; fixes committed |
| 7.2 | H | 40k | Status here; `spec-bank-accounts.md` Decided 10 updated (Q6); `spec-past-books.md` says `suggestLines` is wired | Committed |

### Phase B — one set of books (only on Peter's word)

| Id | Model | Cap | What | Read first | Done when |
|---|---|---|---|---|---|
| B.1 | O | 250k | Audit, no code: for outstanding, collected and income, name the one owning function and list every screen, report and AI context that computes its own. Write `docs/spec-one-set-of-books.md` with a cut list, one line per replacement | `core/shared/money/{summary,member-balance}.ts`; `core/shared/home/glances.ts`; `core/shared/reporting/{ledger,finances}.ts`; `core/shared/units/unit-tiles.ts`; `core/server/utils/director-intel.ts`; `core/shared/search/intents.ts` (the money intents only) | Spec committed; **Stop** for Peter to read the cut list |
| B.2 | S | 150k each | One package per number from the cut list | the spec's line for that number | A test puts the same fixture through every former caller and gets one answer |
| B.3 | S | 150k | The four-number line on Finances (Q9) | `app/pages/[slug]/finances/index.vue`; `core/server/api/org/money/finances.get.ts`; `docs/spec-finance-dashboard.md` | Walked on payments-test; the four numbers match their detail screens to the cent |
| B.4 | O | 150k | Review of B.2 and B.3; full suite and typecheck | Report; fixes committed (done) |

## 6. Decided

Answered by Peter 2026-12-17: all nine as recommended.

- Q1: One memory and one suggestion shape. Feed rows keep their storage; moving them onto lines is not in this plan.
- Q2: Owner payments are suggest-only and confirmed one row at a time, never as a payee group.
- Q3: Port Earnest's payee key and memory if committed when 0.2 starts; otherwise build here on `payeeOf`/`nameKey`.
- Q4: 3 agreeing, 75%, 90 days. Nothing is applied without a click; "strong" only pre-ticks the group.
- Q5: Packs do not learn from other communities in this plan.
- Q6: spec-bank-accounts Decided 10 is reversed; 7.2 records it.
- Q7: The past-books review stays as it is. The new classifier sends outflow payee keys only.
- Q8: The AI tier is off by default and drawn from the community's AI credits. No add-on.
- Q9: Phase B runs after Phase 7, on Peter's word. Four numbers on the existing Finances page, no 30/60/90 projection.

## 7. How to run this plan: conductor and nested sessions

The parent session is the **conductor**, on **Opus**. It writes no feature code. It starts one nested session per
package, checks what comes back, and fills the status in §5.

### Models

| Model | Used for |
|---|---|
| **Haiku** | 7.2 |
| **Sonnet** | 1.1, 2.1, 2.3, 3.1, 4.1, 4.2, 5.1, 6.2, B.2, B.3 |
| **Opus** | The conductor; 0.2, 2.2, 6.1, 7.1, B.1, B.4 |
| **Fable** | Only after Opus has failed the same package twice. The conductor tells Peter before starting it |

### Keeping the token count down

1. The conductor reads §3 to §7 of this file and nothing else up front. Workers read the spec and the code.
2. One package, one fresh session. Never fork the conductor's conversation into a worker. The brief is five lines:
   package id, spec section, read-first files, checks to run, done-when. No pasted spec text.
3. Workers read only their "Read first" column before they start, do not survey the repo, and report in ten lines or
   fewer: what changed, commands run and results, anything left undone.
4. A worker that reaches its cap stops and reports. The conductor splits what is left into a second package rather
   than raising the cap.
5. The conductor verifies with small reads: `git diff --stat`, the package's tests, the one file the done-when names.
6. One writer at a time, in the order of §5.
7. Checks sized to the change: per package its own tests, lint on touched files and the pre-commit audits. The full
   suite and typecheck run once, in 7.1 (and once in B.4).

### Rules

1. Run to the end. Start the next package as soon as the last checks out. Do not ask between packages.
2. Stop only for: the §4 answers (0.1), the schema apply (2.1), the real backfill run (5.1), the B.1 cut list, a design
   call the spec raises with no recommendation, a Fable escalation.
3. Commit to local `main`, never push. One commit per package.
4. Walks use the seeded test users on payments-test. Nothing emails 1033 Lenox, and no backfill or AI call runs on it
   without Peter's word.
5. Remote Control: new sessions can only start on a turn Peter typed. If he is leaving, say which package the chain
   will stop at.

### Standing constraints for every worker brief

- No owner's name or amount in a fixture, a log, a commit message or a model payload. Test payees are made up.
- The learner never writes a ledger record and never fails a save.
- The new fields and `payee_memory` get no Directus policy; all access is by route. Role check, then
  `requireModule(event, orgId, "bank_feed")`, on every bank route; past-books routes keep `pastBooksGate`.
- Vendor pack categories come only from `EXPENSE_CATEGORY_KEYS`.
- Never edit `app/components/ui`; wrap shadcn in a project component.
- Follow `docs/ux-standards.md`; never raise an audit baseline. Finance screens stay simple: no new page or panel.
- Directus reads serialize: cut the read count (`readItemsBatch`).
- Schema goes through repo scripts, dry run first; the `directus-hoaconnect` MCP may be down.
- A new MAJOR.MINOR needs an entry in `core/shared/app/release-notes.ts`.
- Never read `node_modules/`, `.nuxt/`, `.output/`, `dist/`, `.claude/worktrees/` or lockfiles.

## 8. Left out, on purpose

- Moving feed rows onto `bank_row_lines` (Q1).
- Applying any tag without a person's click (Q4).
- Packs that learn from other communities (Q5).
- Recurring-payment detection. It predicts the next bill, which belongs with Phase B if a projection is ever wanted.
- A 30/60/90 projection, reconciliation, budget against actual (Q9).
- Learning owner payments in `payee_memory`; `payment_names` keeps that job.

## 9. Kickoff prompt for the conductor

Open a new session in this repo, set its model to **Opus**, then paste:

```text
Run docs/plan-bank-learner.md as conductor. Read §3 to §7 only and follow the conductor rules exactly. The §4 questions are answered in §6, so start at 0.2: run it on Opus in a fresh nested session, then run Phase 1 to Phase 7 to the end in fresh nested sessions on the model each package names, one writer at a time, holding each to its cap. Skip Phase B unless I ask for it. Do not use Fable unless the escalation rule is met, and tell me first. Commit locally, never push, and stop only for what §7 rule 2 lists.
```
