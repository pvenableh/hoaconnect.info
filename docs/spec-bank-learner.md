# Spec — Bank rows that explain themselves (BR 0.2)

Written 2026-12-17 for `docs/plan-bank-learner.md` (Q1 to Q9 decided as recommended, plan §6). Spec only: no code.
Every payee below is made up. No owner's name and no amount appears in an example.

## Open questions

None. Every design call below has a recommendation, and three of them change the plan (§10 lists them):

1. Learner suggestions are **computed when rows are read and never stored as lines** (§5). The plan's "becomes an
   unconfirmed line" would write on every read and fight the helper's and the assistant's stored suggestions.
2. `POST past-books/rows/:id/suggest` is the past books helper's write route, not a suggestion path. Phase 1 wires
   `suggestLines` into the worksheet's read, `GET past-books/years/:year` (§6).
3. Choosing a vendor on a feed row (`party.post`) teaches the learner nothing: it says who, not what, and
   `payment_names` already remembers who. Memory learns from what a row **is** (§6).

## 1. Q3: Earnest

`~/Sites/earnest/earnest` has no payee key or memory in code at 0.2 (HEAD `9c8ed134`). It has a plan,
`docs/money-learner-plan.md` (L2 key rules, L5 counting, L17 rows that name no one, O2 thresholds). So, per Q3, the key
and memory are built here on `payeeOf`/`nameKey`, and Earnest's key rules (§2), tested on its own feed, are adopted with
HOA changes: no business/personal purpose, no industry packs, no recurring label, deposits kept out.

## 2. The payee key

`core/shared/bank/payee-key.ts`, pure. `payeeKey(row) → string` ("" when the row names no one) and `payeeLabel(row)`,
the cleaned display form. `nameKey(payeeLabel(x)) === payeeKey(x)` holds by test. `nameKey` and `payeeOf` themselves
do not change: `payment_names.key` is built on them and changing them would orphan every saved name.

### 2.1 Rules, in order

0. **Who.** `payeeOf(row.name)`, else `payeeOf(row.merchant)`. Both null → key "". (`payeeOf` already unwraps ACH
   `ORIG CO NAME:`, wires `B/O:`, Zelle and "payment to/from", and returns null when only filler is left, so the plan's
   "fall back to the cleaned description" is what `payeeOf` already does; the fallback here is the bank's merchant field.)
1. **Split** on `-` `_` `/` `:` `#` `*` and on a dot between letters (`LAWN.COM` → `lawn com`).
2. **Strip processor prefixes** that hide the merchant, as the first word only: `SQ`, `TST`, `PAYPAL`, `STRIPE`, `SP`,
   `IN`, `PY`, `CKE`, `BILL PAY`, `ACH`, `POS`, `DEBIT PURCHASE`, `CHECKCARD`, `RECURRING`. A list in code, meant to grow.
   **Keep** a prefix that names the product: `GOOGLE ADS` is not `GOOGLE WORKSPACE`, `INTUIT QUICKBOOKS` is not
   `INTUIT MAILCHIMP`. Only listed prefixes are stripped; an unknown first word stays.
3. **Drop ids**: a token with three or more digits, or whose digits are at least 30% of it; a run of digits glued to a
   word's end (`lawn0042` → `lawn`); a date glued to a word's start (`1203TO` → `to`). `1password` survives (11%
   digits); `24hr` goes (50%). Phone numbers go by the same rule.
4. **Drop the tail**, repeating while it applies: a US state code, also glued to the word before it (`SPRINGFIELDIL`);
   a city from a list in code; trailing `inc`, `llc`, `co`, `corp`, `www`, `com`; trailing one-letter tokens. **Never**
   a step that would leave the key empty: that step is skipped.
5. **`nameKey`** of what is left: case, accents, punctuation and filler aside. Cut to 120 characters.

A key is "" when nothing telling is left: dated transfer halves (`ONLINE TRANSFER TO CHK 1234 12/03`), `SERVICE FEE`,
`INTEREST PAYMENT`, `REMOTE ONLINE DEPOSIT #1`. Such a row gets no memory and no pack; the queue shows it under "The
bank's own lines" (§7), where pairing, rules and a person handle it.

**Person-to-person rails** (Zelle, Venmo, Cash App, "payment to" a person) are keyed, since a gate repairer paid by
Zelle repeats, but marked `rail: "person"` by `payeeKey` and are never pack-matched and never sent to a model (§8).

### 2.2 Worked examples (made up)

| Bank wording | Key | Why |
|---|---|---|
| `SQ *GREENLEAF LAWN 0042 SPRINGFIELD IL` | `greenleaf lawn` | prefix, store number, city, state |
| `SQ *GREENLEAF LAWN #118 SHELBYVILLEIL` | `greenleaf lawn` | same merchant, other store; glued state |
| `GREENLEAF LAWN CARE` | `greenleaf lawn care` | a different key until a person confirms both the same way |
| `ORIG CO NAME:RIVERTOWN WATER ORIG ID:9900112233 DESC DATE:120326` | `rivertown water` | ACH unwrapped by `payeeOf` |
| `RIVERTOWN WATER UTIL 8005550142` | `rivertown water util` | phone dropped; "util" is not filler |
| `GOOGLE *ADS4455667788` | `google ads` | product prefix kept, glued id dropped |
| `GOOGLE WORKSPACE examplehoa.org` | `google workspace examplehoa org` | stays apart from `google ads` |
| `PAYPAL *POOLPRO SUPPLY` | `poolpro supply` | processor prefix |
| `ZELLE TO MAPLE GATE REPAIR CONF# BACabc123xyz` | `maple gate repair` (rail: person) | Zelle unwrapped, reference dropped |
| `ONLINE TRANSFER TO CHK 1234 12/03` | "" | names no one |
| `MONTHLY SERVICE FEE` | "" | filler only |
| `SUMMIT PEST CONTROL INC` | `summit pest control` | trailing `inc` |
| `SQ *IL FORNO` | `il forno` | a state code is dropped only from the tail, never the front |

Tests (2.2) carry at least 30 rows like these, plus: two endings of one merchant give one key; `SQ *BLUE PINE` and
`SQ *BLUE PINE NURSERY` stay apart; product prefixes stay apart; an empty payee falls back to the merchant field.

### 2.3 Where it is stored

`bank_transactions.payee_key` is written when a row is written (§6.1) and refreshed when sync rewrites a row's `name`.
Reads never compute it for rows that have one; a row without one (before the backfill, 5.1) is keyed on the fly.

## 3. `payee_memory`

### 3.1 The record

One record per organization, key and direction. Server token only; no Directus policy (plan §7).

| Field | Type | Note |
|---|---|---|
| `id` | uuid | |
| `organization` | m2o organizations, CASCADE, required | |
| `payee_key` | string(120), required | §2 |
| `direction` | string: `out` · `in`, required | money out or in |
| `key` | string, required, unique | `"<organization>:<direction>:<payee_key>"`, one-column uniqueness as `payment_names.key` |
| `label` | string(200) | `payeeLabel` as last seen, for the queue |
| `answers` | json | `[{ kind, category, vendor, fund, count, first_at, last_at }]`, person evidence only |
| `total` | integer, default 0 | Σ `answers[].count`: rows a person tagged |
| `last_tagged_at` | timestamp | |
| `last_corrected_at` | timestamp, null | |
| `assistant` | json, null | `{ kind, category, at }`: the AI tier's answer, not evidence |
| `ai_checked_at` | timestamp, null | the AI tier has looked at this key; never paid for twice |
| `date_created`, `date_updated` | timestamps | |

An **answer** is `{ kind, category, vendor, fund }`. Two answers are the same when all four agree (null equals null).
`fund` is kept only for past rows whose line names one; feed rows take the account's fund (`bank_accounts.fund`), so
their answers carry `fund: null`.

**What enters memory** (anything else is skipped, silently):

- Kinds `expense`, `bank_fee`, `transfer`, `bank_interest`, `not_ours`. On the feed: a recorded expense is `expense`
  (category and vendor from the expense), a linked existing expense the same, `ignored` is `not_ours`.
- **Never**: `owner_payment`, `paid_ahead`, `owner_refund` (homes are `payment_names`' job, with dates), `other_income`,
  `unexplained`, a deposit or payment recorded to a home, a key of "", a pending row.
- **One answer per row.** A row whose confirmed lines differ in kind, category or vendor (a split) teaches nothing. A
  split across funds with one kind, category and vendor teaches that answer with `fund: null`.

### 3.2 Counting

Each row remembers what it taught: `bank_transactions.learned`, the answer's text form (`expense|landscaping|<vendor>|`)
or null. That makes every write idempotent and keeps `total` equal to rows, not clicks.

`learn(memory, row, answer, at)`, pure, in `core/shared/bank/payee-memory.ts`:

| Row's `learned` | New answer | Effect |
|---|---|---|
| null | A | A.count + 1, total + 1 |
| A | A | nothing (a replay, a second save) |
| A | B | A.count − 1 (dropped at 0), B.count + 1; total unchanged. A **correction** when A was the leading answer: `last_corrected_at = at` |
| A | none (lines cleared, row unignored, expense unlinked) | A.count − 1, total − 1, `learned = null`. Not a correction |
| null | B, and B is not the leading answer while the key has ≥ 1 answer | B.count + 1, total + 1, and a **correction** |

The **leading answer** has the highest count; ties go to the latest `last_at`.

Only a person's write counts: a confirm, a label, a bulk label, a group confirm, "Not ours", record-expense. A helper's
suggestion counts when it is confirmed, not when it is made. The assistant's answer (`assistant`) and a pack hit never
count until a person confirms a row with them; then that row counts like any other. A bulk or group confirm of N rows
adds N: a person looked at the group and said yes.

### 3.3 Strength

`strength(memory, now) → "strong" | "suggest" | "none"`:

- **strong**: the leading answer has count ≥ 3, holds ≥ 75% of `total`, and `last_corrected_at` is null or more than 90
  days before `now` (Q4). Constants in `LEARNER_THRESHOLDS`.
- **suggest**: any person answer short of strong; or no person answer and an `assistant` answer.
- **none**: no answers and no `assistant`.

Strong only pre-ticks the row or group in the queue. Nothing is applied without a click (Q4). A pack hit is never
strong (§4).

## 4. The suggestion order

`suggestLines(row, facts)` stays the one function (`row-lines.ts:264`), so feed and worksheet answer the same way.
`SuggestFacts.samePayee` becomes `memory` (the leading answer, its counts and strength), and gains `pack` and
`assistant`. `SUGGESTED_FROM` gains `pack`; a memory hit keeps `same_payee`. First hit wins; later hits are offered
below it as alternatives, as today.

| # | Source | When | `suggested_from` | Reason a person reads |
|---|---|---|---|---|
| 1 | Row home already chosen | money in, `rowUnitId` set | `same_payee` | The home already chosen for this row |
| 2 | Transfer pair | a paired row on another account | `pairing` | The same amount moved between your accounts |
| 3 | Dues amount | money in, one home's dues equal it | `dues_amount` | Equal to this home's dues |
| 4 | Memory | strength strong or suggest, direction matches | `same_payee` | Labelled Landscaping · Greenleaf Lawn 4 of 4 times · Labelled this way once before · Labelled this way 3 of 5 times, changed on 2 Dec |
| 5 | Vendor pack | money out, key non-empty, not a person rail | `pack` | Usually Utilities for communities |
| 6 | Stored AI answer | `assistant` on the memory record | `assistant` | The assistant's guess for a payee not seen before |
| 7 | Nothing | | | |

Rows 1 and 3 are money in and never reach 4 to 6 for a home: a deposit's memory direction is `in`, and `in` memory
holds only interest, transfers and "not ours". A row that already carries stored suggested lines (a helper's, the past
books review's, Split by Fund's) shows those, and the learner adds nothing on top.

Past Years also suggests the bank's own words (interest, fees: `pack`) after memory, and groups every
unlabelled row by payee, people included (`docs/spec-bank-history-import.md` F6, F14).

**Vendor pack** (`core/shared/bank/vendor-pack.ts`, 3.1): entries `{ match: { mode: "prefix" | "exact", key }, category }`,
longest match wins, categories only from `EXPENSE_CATEGORY_KEYS` (a test fails otherwise), vendor never (the
community's directory is its own). Left out: Amazon, Home Depot, Lowe's, Walmart, Costco, Target, PayPal and Venmo as
payees, Square as a payee, Apple, Microsoft, bare Google and Intuit, restaurants, gas stations. Typical HOA entries:
power, water, gas and waste utilities; pool chemical suppliers; pest control chains; HOA management software; the
state's annual-report filing fee (`taxes_licenses`); insurers (`insurance`).

## 5. Computed, not stored

Learner suggestions (sources 4 to 6, and 1 to 3 on past rows, which today nobody computes) are computed on read and
returned beside the row as `suggestion: LineDraft & { strength }`. They are never written as `bank_row_lines`. A
person's confirm writes the confirmed lines through the existing writers. Why: a stored suggestion goes stale the
moment memory changes, would need a write on every read, and would collide with the helper's open suggestion
(`openSuggestion`, `past-lines.ts`), which owns the stored-suggestion slot. Cost: one batched `payee_memory` read per
list, keyed `_in` the page's keys (`readItemsBatch`; Directus reads serialize).

## 6. Hook points, by route

### 6.1 Where the key is written

| Where | What |
|---|---|
| `core/server/bank/sync.ts`, the `createItems` of new rows (~302) | `payee_key` on each draft |
| `core/server/bank/sync.ts`, the `updateItemsBatch` (~311) | `payee_key` when `name` or `merchant` changes |
| `POST past-books/imports` (`imports/index.post.ts`) | `payee_key` on each uploaded row |
| `pnpm backfill:payee-keys` (5.1) | rows written before |

### 6.2 Where the learner learns (after the write, inside its own catch)

Every hook calls one util, `learnFromRows(orgId, rows, by)` in `core/server/utils/bank-learner.ts`: reads the rows'
memory in one batch, applies `learn` per row, writes changed memory records and rows' `learned` in one batch each. A
throw is logged (no payee, no amount) and swallowed: the save already answered (plan §2.5).

| Route | Through | Answer taught |
|---|---|---|
| `PUT past-books/rows/:id/lines` | `labelRows` | the row's confirmed lines (§3.1) |
| `POST past-books/lines/bulk` | `labelRows` | each row's lines |
| `POST past-books/rows/:id/ignore` | `labelRows` | `not_ours` |
| `POST past-books/rows/:id/confirm` | `labelRows` (confirm) | the helper's lines, now confirmed |
| `POST past-books/rows/:id/suggest` | `labelRows` (suggest) | nothing: not confirmed |
| `DELETE past-books/rows/:id/lines` | `clearRows` | removes the row's `learned` (§3.2) |
| `POST bank/transactions/:id/record-expense` | after the expense is linked | `expense`, its category and vendor |
| `PATCH bank/transactions/:id` | `match_kind: ignored` / `expense: id` / back to `none` | `not_ours` / the linked expense's answer / removes |
| `POST bank/transactions/confirm-group` (new, 4.1) | per row, as record-expense | `expense`, the confirmed category and vendor |
| `POST bank/transactions/:id/party` | | nothing (who, not what; `payment_names` remembers) |
| `record-payment`, `record-unidentified`, deposit and transfer match routes | | nothing (money in to a home, or pairing) |

`labelRows` gets the hook once (when `opts.suggest` is not set), so its four callers need no change of their own.

### 6.3 Where suggestions are read

| Route | Adds |
|---|---|
| `GET bank/transactions` (`index.get.ts`) | per waiting row (`match_kind: none`, not pending, not `beforeStart`): `payeeKey`, `payeeLabel`, `suggestion` with strength; `groups`: payee groups of the page's money-out rows (§7) |
| `GET past-books/years/:year` (`years/[year]/index.get.ts`) | per row with no lines: `payeeKey`, `suggestion` from all of §4 (row home, pairing, dues, memory, pack, assistant) |
| `POST past-books/rows/:id/suggest` | unchanged: the helper's route |

## 7. The queue

No new page: Money › Bank's feed and the Past Years worksheet.

**Row states** (what the screen shows on a row waiting for an answer):

| State | Means | Shows |
|---|---|---|
| `waiting` | no suggestion | Record actions, as today |
| `suggested` | a suggestion, not strong | the suggestion and its reason, unticked |
| `strong` | memory strength strong | the suggestion and its reason, ticked by default |
| `own_lines` | key "" | listed under "The bank's own lines", no suggestion from memory or pack |
| `done` | labelled (past) or matched (feed) | leaves the queue |

**Groups.** Money-out rows waiting with one non-empty key and one leading suggestion form a group: the label, the row
count, the reason, one Confirm. A group is ticked when its suggestion is strong. Confirm sends the rows the person saw;
the server re-reads them and writes only rows still waiting with that key (a row someone handled since is left alone
and counted in the answer). On the feed the writer is record-expense's (`bank-row-expense.ts`); a row with a possible
matching expense (the 409 `matching_expense` case) is held out of the group and named, never recorded twice. On the
worksheet the writer is `lines/bulk.post.ts`, and the confirmed lines keep the suggestion's `suggested_from` and
reason (`same_payee`, `pack` or `assistant`): memory counts the row as a person's answer either way (§3.2). A repeat
confirm writes nothing.

**Groups cover the rows on screen.** The feed list groups the rows of the pages it returns (25 a page, up to 200 when
re-read); Show More adds its page's groups, joined by key on the screen. A waiting row of the same payee on a page not
yet loaded is not in the group until it is loaded. Left as is at 7.1: the queue is worked from the top, and a confirm
re-reads its rows anyway.

**Never grouped**: money in to a home (Q2: one row at a time), `own_lines` rows, and person-rail rows (a Zelle payment
to a name could be an owner's refund; each is confirmed on its own).

**A correction** on one row of a group (the person changes its category) records that row alone, counts as a
correction (§3.2), and the group falls back from strong to suggested on the next read.

## 8. The AI tier

Setting per community, off by default (Q8): `off` · `ask` (a button, "Ask about these payees", in the queue) ·
`auto` (runs after a sync or import that brought new keys) with a monthly credit cap.

**Which keys.** Money-out keys only, non-empty, not a person rail, with no person answer, no pack hit, no `assistant`
and no `ai_checked_at`; and not equal to any `payment_names.key` held by a unit (an owner's name never leaves, even
when the row is an owner refund); and never a key also seen on money in (kept at 7.1: a payee who also paid the
community may be an owner or a payer whose name is not yet a payment name, so it stays home). At most 25 keys a call;
one call per batch, never per row.

**Payload** (the whole of what is sent):

```json
{
  "task": "Classify each payee an HOA paid. Answer one of the kinds and, for expense, one category key.",
  "kinds": ["expense", "bank_fee", "transfer", "not_ours", "unknown"],
  "categories": [{ "key": "landscaping", "label": "Landscaping" }, "… every EXPENSE_CATEGORY_KEYS entry"],
  "payees": [{ "id": "p1", "text": "greenleaf lawn" }, { "id": "p2", "text": "rivertown water util" }]
}
```

No amount, date, account, community name, place, vendor directory, owner, unit or deposit. `text` is the key, not the
raw description (which can carry card digits and references). **Answer**, validated: `[{ id, kind, category }]`;
an unknown id, kind or category is dropped. Stored as `payee_memory.assistant`; `ai_checked_at` set on every key sent,
answered or not.

**Money.** Wallet check before the call; charged after it as `reviewPastRows` charges (`chargeForCompletion`,
`ai-wallet.ts:193`) under a new `AiFeature` `bank_learner`, on the cheapest model in `core/shared/ai/credits.ts`.
`auto` stops when the month's `bank_learner` spend reaches the cap; the cap's default is 300 credits. An empty wallet
or a spent cap refuses (`ask`) or skips quietly (`auto`). The answer is a suggestion, never strong.

## 9. Records (one additive script, `scripts/add-bank-learner.ts`, dry run first)

| Record | Change |
|---|---|
| `bank_transactions.payee_key` | string(120), null, indexed |
| `bank_transactions.learned` | string(300), null: the answer this row last taught (§3.2) |
| `payee_memory` | new collection, §3.1; no policy; removed from the org export |
| `organizations.bank_learner_ai` | string `off` · `ask` · `auto`, default `off` |
| `organizations.bank_learner_ai_cap` | integer credits a month, default 300 |
| `AiFeature` | `bank_learner` (code, not schema) |

No policy names any of them (`pnpm setup:permissions:audit` checks, 7.1). The export strips `payee_key` and `learned`.
After the apply: `pnpm generate:types`, `pnpm snapshot:layout`.

## 10. Build order changes (plan §5 replaced accordingly)

- **1.1** reads the worksheet route `GET past-books/years/:year`, not `rows/:id/suggest` (open question 2), and computes
  the suggestion on read (§5).
- **2.1** adds `bank_transactions.learned` and the two organization fields.
- **2.2** also extends `suggestLines` with `memory`, `pack` and `assistant` facts (§4), the pack fact left empty until 3.1.
- **2.3** hooks `labelRows` and `clearRows` once instead of each past-books route, drops `party.post`, adds
  `PATCH bank/transactions/:id`; reads suggestions in both list routes (§6.3).
- **6.1** adds the person-rail and unit-name exclusions to its tests.
