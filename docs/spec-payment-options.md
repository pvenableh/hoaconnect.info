# Spec — Payment options (Track W)

Plan: `docs/plan-payment-options.md` §3.1, §3.2, §3.3a (managers), §3.6, §3.7, packages W.0–W.6 and W.3b. Research: `docs/research/payments-options/{market,florida}.md`. Sister specs: `docs/spec-quickbooks-push.md` (Track Q), `docs/spec-guides.md` (Track G). House rules: `docs/spec-funds.md`, `docs/spec-receivables.md`, `docs/spec-bank-accounts.md`, `docs/spec-pay-link.md`. Written 2026-12-20 from `main` at `91bba2f0`.

> A community says which ways it takes money and where each fund's money is sent. One pure function turns that into what a member sees, everywhere a bill is shown.

Words used here: **pay-to account** (where an offline payment is sent: a Zelle address, a cheque payee, an address), **method** (a way to pay), **notice** (a member's "I've sent it"), **setup** (which of the four arrangements the community runs).

## 1. Plan claims re-checked

1. **Pay-to details cannot be fields on `bank_accounts`.** Those rows come from a feed (`external_id` is required and unique) and need the Track level. A community with Zelle and no feed has none. So: a small collection, `pay_to_accounts`, with an optional link to the bank account. The plan's rule holds: one row per bank account, entered once, used by every fund pointing at it.
2. **Fund to account runs the wrong way for this.** `bank_accounts.fund` is one fund per account; `finance_funds.payout_account` is the Stripe side. Neither says where a member sends a Zelle. New: `finance_funds.pay_to`, null = the community's default pay-to account.
3. **Most Florida rules are already built.** `governing_law` (`fl_718`, `fl_720`), the presets, `interest_first`, simple interest and the 18% ceiling exist (`core/shared/billing/collection-rules.ts`, `core/shared/law/governing-law.ts`). W.1 makes the order and the fee ceiling fixed instead of suggested. Do not add a second jurisdiction field: `governing_law` is it.
4. **Florida already refuses a fee on credit cards.** `SURCHARGE_RULES.FL` (`core/shared/billing/surcharge-rules.ts`) bans it, so an "owner pays" community in Florida charges owners the bank fee only. "Owner pays on card only" is therefore not offered to a Florida community until counsel answers C3.
5. **A bank line cannot be recorded twice already.** `record-payment.post.ts` books under `bank_row:<row>:<n>` and the row's match. W.4 adds suggestions and notices on top; it adds no second recorder.
6. **The bank feed has no memo field.** A memo survives only if the bank puts it in the description (`bank_transactions.name`). Matching reads the description; it never depends on the memo.
7. **`payment_instructions`** (free text) is what the pay link page, the search answer and the launch letter show for "other ways". It stays as "Anything else members should know"; the structured details win where both exist.
8. **Track T has no schema package.** T.1–T.3 need a SIRS tag, a vote reference, a loan's due date and an assessment close-out. They are in W.0's script (§2.6), or T could not start.
9. **Hint dismissals need no schema.** `directus_users.app_prefs` already holds per-person choices (see `spec-guides.md`). W.0 does not create a collection for them.
10. **What a bank's Zelle QR code encodes could not be confirmed** (one search, 2026-12-20). Zelle's FAQ says a business finds its code in its bank's app, can share or print it, that a payer scans it and enters the amount, and that not every bank offers it. A code made with a generator is not a Zelle code. So we **show the picture the community uploads, never draw one**, always beside the address as text, and call it "Scan with your bank's app". Scanning from an email image goes on the morning list.

Sources: [Zelle FAQ, how to use](https://www.zelle.com/faq/how-to-use), [QR generator vendor note](https://www.qr-code-generator.com/blog/zelle-qr-codes/).

## 2. Records

`scripts/add-payment-options.ts`, `pnpm add:payment-options`, idempotent, house style of `scripts/create-receivables.ts`. **It differs from the older scripts in one way: it is a dry run unless `--apply` is passed.** It prints one line per thing it would create and one per thing already there. No permission is created or changed: every new collection stays at permission level none, and every new field on `hoa_organizations`, `finance_funds` and `fund_transfers` is written only by server routes. The script checks that the HOA Admin policy's update permission on those three collections does not name `*`; if one does, it prints a warning naming the policy and changes nothing.

### 2.1 `pay_to_accounts` (new)

| Field | Type | Null / default | Notes |
|---|---|---|---|
| `id` | uuid | | |
| `organization` | M2O `hoa_organizations`, CASCADE | required | |
| `name` | string ≤ 80 | required | "Operating account". Staff only; members never see it |
| `bank_account` | M2O `bank_accounts`, SET NULL | null | The same account in the feed. One pay-to row per bank account (route-checked) |
| `is_default` | boolean | false | Exactly one among active rows (route-checked) |
| `zelle_address` | string ≤ 120 | null | An email address or US phone number |
| `zelle_name` | string ≤ 120 | null | The name the bank shows |
| `zelle_qr` | M2O `directus_files`, SET NULL | null | PNG or JPEG, ≤ 1 MB, in the community's private folder |
| `check_payee` | string ≤ 120 | null | |
| `check_address` | string ≤ 300 | null | Lines separated by `\n` |
| `check_dropbox` | string ≤ 200 | null | "Slot by the front desk" |
| `bill_pay_reference` | string ≤ 80 | null | The account reference to quote; payee and address are the cheque's |
| `memo` | string ≤ 80 | null | Null reads `Unit {unit}`. `{unit}` is the only token |
| `status` | active · archived | active | Archived rows keep their history; never deleted |
| `details_changed_at` · `details_changed_by` | timestamp · M2O `directus_users` SET NULL | null | Set when any detail a member sends money by changes |
| `sort`, `date_created`, `date_updated` | | | |

### 2.2 `payment_notices` (new)

| Field | Type | Null / default | Notes |
|---|---|---|---|
| `id` | uuid | | |
| `organization` | M2O, CASCADE | required | |
| `member` | M2O `hoa_members`, SET NULL | null | Whose bill |
| `unit` | M2O `hoa_units`, SET NULL | null | |
| `pay_to` | M2O `pay_to_accounts`, SET NULL | null | Where they sent it |
| `method` | zelle · check · bill_pay · wire · other | required | |
| `amount` | decimal(12,2) | required | > 0 |
| `sent_on` | date | required | Not in the future, not over 60 days back |
| `reference` | string ≤ 80 | null | Confirmation or cheque number |
| `status` | open · matched · withdrawn · dismissed | open | |
| `transaction` | M2O `payment_transactions`, SET NULL | null | Set when matched |
| `settled_by` · `settled_at` | user · timestamp | null | Who matched, withdrew or dismissed it |
| `client_key` | string ≤ 120, unique | required | `notice:<uuid>` |
| `created_by` | M2O `directus_users`, SET NULL | null | Set in a second write (`createAs`) |
| `date_created` | timestamp | | |

"Stale" is not stored: an open notice whose `sent_on` is 10 or more days ago (`NOTICE_STALE_DAYS = 10`).

### 2.3 `external_ledger` (new, setup D)

What another system says: a balance or a payment per unit, from an imported file. Read-only copies; never charges, never allocations.

| Field | Type | Null / default | Notes |
|---|---|---|---|
| `id` | uuid | | |
| `organization` | M2O, CASCADE | required | |
| `kind` | balance · payment | required | |
| `unit` | M2O `hoa_units`, SET NULL | null | |
| `unit_number` | string ≤ 40 | required | As in the file |
| `member` | M2O `hoa_members`, SET NULL | null | The member billed for the unit on `day` |
| `day` | date | required | Balance: as of. Payment: received |
| `amount` | decimal(12,2) | required | Balance: signed, + is owed. Payment: > 0 |
| `past_due` | decimal(12,2) | null | Balance rows, when the file has it |
| `method` · `reference` | string ≤ 40 · ≤ 80 | null | Payment rows |
| `import_id` | string ≤ 40 | required | One uuid per file |
| `dedupe_key` | string ≤ 255, unique (a payment key with an 80-character reference runs past 160) | required | §6.6 |
| `imported_by` · `date_created` | user · timestamp | | |

### 2.4 Fields on `hoa_organizations`

| Field | Type | Default | Notes |
|---|---|---|---|
| `payment_setup` | string: hoa_connect · quickbooks_app_bills · quickbooks_bookkeeper_bills · other_system | null | Setups A, B, C, D. Null reads as `hoa_connect` and "not chosen yet" |
| `payment_options` | JSON | null | §3.1 |
| `payment_setup_next` | JSON | null | A prepared change (§6.5): `{ to, start, by, at }` |
| `payment_setup_history` | JSON | null | `[{ from, to, start, by, at, posted, asked }]`, appended, at most 50 |

`convenience_fee_payer` gains the choice `owner_card` (choices meta only).

### 2.5 Choices on existing fields

`payment_transactions.method` gains `zelle` (after `check`). Nothing else changes: a bank bill payment arrives as a cheque or an ACH and is recorded as one.

### 2.6 Fields for funds and transfers (used by T.1–T.3)

| Collection.field | Type | Default | Notes |
|---|---|---|---|
| `finance_funds.pay_to` | M2O `pay_to_accounts`, SET NULL | null | Null = the default pay-to account. Used by W |
| `finance_funds.sirs` | boolean | false | Holds structural-integrity reserve money (718.112(2)(g)) |
| `finance_funds.shares_operating_account` | boolean | false | The board's explicit choice that a reserve shares Operating's bank account |
| `finance_funds.assessment_notice` | JSON | null | `{ sent_on, how }` |
| `finance_funds.close_out` | JSON | null | `{ kind: "return" \| "credit", cents, meeting, decided_on, by, at }` |
| `fund_transfers.vote` | JSON | null | `{ meeting: uuid \| null, held_on, result, document: file id \| null }` |
| `fund_transfers.is_loan` | boolean | false | |
| `fund_transfers.repay_by` | date | null | Required when `is_loan` |
| `fund_transfers.repays` | M2O `fund_transfers`, SET NULL | null | The loan this transfer pays back |

`finance_funds.purpose` exists and is the assessment's stated purpose.

### 2.7 Types, flag, exports, ledger

- **Types**: hand-written in `core/types/directus.ts` between `// >>> payment-options (hand-written until applied)` and `// <<< payment-options` for the new interfaces. Fields on existing interfaces go inside those interfaces, each line ending `// payment-options`.
- **Flag**: `paymentOptionsOn(env = process.env)` in `core/server/utils/payment-options.ts`, true only when `PAYMENT_OPTIONS=1`. **Off by default** (the schema is not applied yet). Off: new routes answer 503 `payment_options_not_ready`; existing routes do not name a new field in any read; pages show today's screen. Tests set it to `1`. The morning session sets it in `.env` after the apply. Never read a new field without it: Directus answers 403 for an unknown field and that would break a working route.
- **Export map** (`core/shared/export/collections.ts`): `pay_to_accounts`, `payment_notices`, `external_ledger`: direct, `BOTH`.
- **Ledger events** (`core/shared/ledger/events.ts`, builders in `entries.ts`), all `board`, none names a household:

| Event | Sentence |
|---|---|
| `payment_setup_changed` | "Payment setup changed from HOA Connect only to QuickBooks with HOA Connect billing, starting Apr 1, 2027, by {actor}." |
| `payment_methods_changed` | "Ways to pay changed by {actor}: Zelle on, checks off." |
| `pay_to_changed` | "Where members send money changed by {actor}: Operating account, Zelle address and check address." Names the fields, never the values |

## 3. Pure modules (`core/shared/payments/`)

Money in cents. No Directus, no H3, no clock (the caller passes `today`).

### 3.1 `options.ts`

```ts
export type PaymentSetup = "hoa_connect" | "quickbooks_app_bills" | "quickbooks_bookkeeper_bills" | "other_system";
export type PayMethodKey = "zelle" | "check" | "bill_pay" | "online" | "quickbooks_link" | "external";
export type OfflineRecorder = "app" | "bookkeeper";
export interface PaymentOptions {
  v: 1;
  methods: Record<PayMethodKey, boolean>;
  /** A lockbox or a management company's portal. */
  external: { label: string; url: string | null; instructions: string | null } | null;
  /** Who records Zelle, checks and cash, for a community that uses QuickBooks. */
  offline_recorder: OfflineRecorder;
  set_at: string | null;
  set_by: string | null;
}
export function paymentOptionsOf(org): PaymentOptions;
export function sanitizePaymentOptions(raw: unknown): { ok: true; value: PaymentOptions } | { ok: false; error: string };
export function setupOf(org): { setup: PaymentSetup; chosen: boolean };
export interface SetupAnswers { books: "hoa_connect" | "quickbooks" | "other"; bills: "hoa_connect" | "bookkeeper" | "other"; paysToday: PayMethodKey[] }
export function setupFromAnswers(a: SetupAnswers): PaymentSetup;
export function presetFor(setup: PaymentSetup, paysToday: PayMethodKey[]): Pick<PaymentOptions, "methods" | "offline_recorder">;
export function methodProblems(input: { options; payTo; funds; onlineReady: boolean; quickbooksPayments: boolean | null }): Partial<Record<PayMethodKey, string>>;
export function liveMethods(...same): PayMethodKey[];
```

- **Null options keep today's behaviour**: `online` true, every other method false, `offline_recorder: "app"`. A community that never opens the page sees no change.
- **Answers to setup**: books `hoa_connect` → A. Books `quickbooks` and bills `hoa_connect` → B. Books `quickbooks` and bills `bookkeeper` → C. Books `other` or bills `other` → D.
- **Presets** (then `paysToday` is switched on too, except where the table says never):

| | zelle | check | bill_pay | online | quickbooks_link | external |
|---|---|---|---|---|---|---|
| A | on | on | off | on | never | off |
| B | on | on | off | on | off | off |
| C | on | on | off | off | on | off |
| D | off | off | off | never | never | on |

  `offline_recorder` is `app` in all four (plan call 2).
- **On is not the same as shown.** A method is *live* (shown to members) when it is on and complete. `methodProblems` says in one sentence what is missing: zelle → "Add a Zelle address."; check and bill_pay → "Add who checks are made out to." and an address or a drop box; online → "Connect payouts first."; quickbooks_link → "Connect QuickBooks and turn on QuickBooks Payments there."; external → a link or instructions. Zelle and check are complete when **every** open fund's pay-to account has the detail; a fund whose account lacks it is named.
- `external.url`: `https:` only, ≤ 300; `label` ≤ 60; `instructions` ≤ 600 plain text.

### 3.2 `pay-to.ts`

`payToOfFund(fund, accounts)`: the fund's `pay_to` when active, else the default, else null. `memoFor(account, unitNumbers)`: fills `{unit}` with "4B" or "4A, 4B"; with no unit the token and the word before it go. `cleanZelleAddress(raw)`: trims; accepts an email or a US phone (stored `(305) 555-0142`); else null. `detailsChanged(before, after)`: the field names a member sends money by that differ (zelle address, zelle name, QR, payee, address, drop box, reference, memo).

### 3.3 `ways.ts` — the one builder

```ts
export interface WaysInput {
  options: PaymentOptions; setup: PaymentSetup; live: readonly PayMethodKey[];
  /** What this household owes now: open, due, not on its way. */
  charges: ReadonlyArray<{ id: string; title: string; cents: number; fundId: string | null; unit: string | null; quickbooksUrl?: string | null }>;
  funds: ReadonlyArray<{ id: string; name: string; pay_to: string | null }>;
  payTo: readonly PayToAccount[];
  units: readonly string[];
  /** The link to pay online, already signed or the app's own page; null when online is not live. */
  onlineUrl: string | null;
  feeWords: string | null;
  billUrl: string;
  instructions: string | null;
  openNotices: ReadonlyArray<{ payTo: string | null; cents: number }>;
}
export interface SendTo { method: "zelle" | "check" | "bill_pay"; address: string | null; name: string | null; lines: string[]; memo: string; reference: string | null; qr: { payToId: string } | null }
export interface PayGroup { payToId: string; label: string; cents: number; chargeIds: string[]; sends: SendTo[]; sentCents: number }
export interface WaysToPay {
  groups: PayGroup[];
  online: { cents: number; url: string; feeWords: string | null } | null;
  quickbooks: Array<{ chargeId: string; title: string; cents: number; url: string }>;
  external: { label: string; url: string | null; instructions: string | null } | null;
  other: string | null;
  billUrl: string;
  /** Order to draw the sections in: free ways first. */
  order: Array<"groups" | "online" | "quickbooks" | "external">;
  empty: boolean;
}
export function waysToPay(input: WaysInput): WaysToPay;
```

Rules:
1. Nothing owed → `empty`, no groups, no details. A pay-to account's details appear only in a group with cents above zero.
2. Charges group by their fund's pay-to account. A null fund is Operating. Groups are ordered: default account first, then by fund order. One group in all → `label` is "Send to"; several → the fund names joined ("Dues and reserves", "Roof assessment").
3. The groups' cents always sum to what is owed on charges whose account exists. A charge whose fund has no pay-to account is left out of the groups and still counted in `online`; `methodProblems` keeps zelle from being live in that case, so this is a guard, not a path.
4. Within a group: Zelle, then check, then bill pay.
5. `order`: `groups` first when any group has a send; then `online`; then `quickbooks`; then `external`. The plan's rule (a way with no fee is first) follows from this.
6. When the household owes interest, a late fee or collection costs and the community is under Florida's order, `WaysToPay` carries `orderNote`: "Payments go to interest and fees first, then the oldest dues (Florida law)." One line, no citation; the guide has the citation.
7. In setup D only `external` and `other` are filled.

Text helpers beside it, so three surfaces say the same words: `waysLines(ways): string[]` (plain text: the email's text part, the PDF), `sendWords(send): string` ("Zelle to dues@example.org (Lenox Plaza Association), memo “Unit 4B”").

### 3.4 `notices.ts`

`validateNotice(input, { today, owedCents })` (amount rules as `validateOfflinePayment`; more than is owed is allowed and says so); `isStale(notice, today)`; `noticeWords(notice)` → "$350.00 by Zelle, sent Dec 18, on its way"; `noticeMatches(notice, payment: { memberId, cents, day, method })` → same member, same cents, day from 2 before `sent_on` to 14 after.

### 3.5 `match-line.ts` (W.4)

`suggestPayers(rows, ctx): LineSuggestion[]`, for open inflows (`isOpenRow`, amount > 0, on or after the books' start, not a payout, not already in a deposit or transfer proposal).

```ts
export interface LineSuggestion {
  rowId: string; unitId: string | null; memberId: string | null; noticeId: string | null;
  reasons: Array<"notice" | "name" | "unit_in_text" | "memory" | "amount">;
  strength: "strong" | "likely" | "pick";
  /** More than one home fits: they are listed and none is chosen. */
  others: Array<{ unitId: string; memberId: string | null }>;
}
```

Evidence, strongest first:
- **name**: `suggestParties` on `payment_names` (whole name only). One home → name evidence.
- **notice**: an open notice with the same cents, dated within `noticeMatches`' window, whose `pay_to.bank_account` is the row's account or is unset. Two notices of the same amount → no notice evidence unless the name or the unit settles it.
- **unit_in_text**: `UNIT|APT|#` followed by a known unit number, as a whole token, in the description.
- **memory**: the homes that past rows with the same `payee_key` were confirmed as (`bank_transactions.unit`), all the same home, at least twice.
- **amount**: exactly one household owes exactly that many cents in charges payable to that account. Never enough alone.

Strength: `strong` = name or notice agreeing with at least one other kind, and nothing pointing at a different home. `likely` = one of name, notice, unit_in_text, memory. `pick` = evidence points at different homes, or only amount. **Nothing records itself**: strong only pre-fills the sheet. Each row and each notice is in at most one suggestion (`mutualBest`).

### 3.6 `florida.ts`

```ts
export interface LawPaymentRules { law: "fl_718" | "fl_720" | null; order: "interest_first" | null; lateFee: { flatCents: 2500; percent: 5; repeat: "once" } | null; maxInterest: 18 | null; ownerCardFeeOffered: boolean; checkedOn: "2026-12-20" }
export function paymentRulesOf(org): LawPaymentRules;           // from rulesLawOf; every other law: nulls, ownerCardFeeOffered true
export function lateFeeRefusal(rules, draft: { enabled; kind; amount; percent; repeat }): string | null;
export function orderRefusal(rules, order): string | null;
```

`lateFeeRefusal`, only when a fee is on and the law sets one: flat over $25 → "Florida allows the greater of $25 or 5% of each late installment. Choose “the greater of”."; percent over 5, or `greater_of` with more than $25 or 5% → "Florida allows at most the greater of $25 or 5% of each late installment."; `repeat: monthly` → "Florida allows one late fee for each late installment." (718.116(3); 720.3085(3)(a)). 718 and 720 share one answer today; tests run both so a later split is one edit.

### 3.7 `change-setup.ts`, `csv-export.ts`, `csv-import.ts`, `communities.ts`

See §6.5, §6.6 and §7.

## 4. Who may do what

`core/shared/payments/access.ts`, from the hats a route already reads.

| Action | Owner | Board seat | Manager with `billing` | Admin |
|---|---|---|---|---|
| See own ways to pay; send and withdraw a notice | yes, own bill | own bill | own bill | own bill |
| Read the settings page and member preview | — | read | read | yes |
| Switch methods, fee payer, external link | — | — | yes | yes |
| Create or change a pay-to account, upload a QR code | — | — | — | yes |
| Choose or change the setup; import and export | — | — | — | yes |
| Match a line, settle a notice | — | with `money:enter` | yes | yes |
| Copy the setup to another community | — | — | — | admin of **both** |

**Pay-to details are admin-only on purpose**: whoever changes a Zelle address decides where every owner's money goes. Every change writes `pay_to_changed`, and the card says "Changed Dec 20 by Dana Reyes" for 30 days.

A representative who manages an owner's billing sees that owner's bill as today, with its ways to pay.

## 5. Routes

Under `core/server/api/org/money/` unless noted. Session, `orgId` in query or body, `requireModule(event, orgId, "payments")`, the flag (§2.7), Zod bodies `.strict()`. One batched read each. Demo community: writes answer 403 `demo`.

| Route | Gate | Does |
|---|---|---|
| `GET ways-to-pay` | read | `{ setup, chosen, next, options, problems, live, payTo, funds: [{ id, name, kind, payTo }], bankAccounts: [{ id, name, mask }] (only with the feed), onlineReady, feePayer, feeExamples, rules, access }` |
| `PATCH ways-to-pay` | methods | `{ methods?, external?, feePayer? }`. Turning `online` off while a household has active autopay → 409 `autopay_active` with the count. `owner_card` where `ownerCardFeeOffered` is false → 422 `fee_not_offered`. Writes `payment_methods_changed` when a method changed |
| `POST pay-to` · `PATCH pay-to/[id]` | admin | Create or change; `status: archived` refused for the default (409 `default_account`) and moves its funds to the default. `is_default: true` clears the other in the same request. `fundIds?: string[]` sets those funds' `pay_to` |
| `POST pay-to/[id]/qr` · `DELETE pay-to/[id]/qr` | admin | Multipart image. Type checked by its first bytes, not its name; ≤ 1 MB; re-encoded with `image-optimize.ts` as PNG (drops metadata) |
| `GET pay-to/[id]/qr.png` | admin, or a member with a group on that account now | The image, `Cache-Control: private, no-store`. 404 otherwise |
| `POST setup` | admin | First choice: `{ answers }` → setup and preset written, `payment_setup_changed`. 409 `setup_chosen` when one is set: use the change wizard |
| `GET setup/change` | admin | `?to=&start=` → the plan of §6.5. Writes nothing |
| `PUT setup/next` · `DELETE setup/next` | admin | Save or drop a prepared change |
| `POST setup/change` | admin | Apply it (§6.5) |
| `GET my-ways` | the caller, or `payer` they represent | The household's `WaysToPay` and open notices. Reuses `readPayContext`'s specs, no second read of charges |
| `POST notices` | the caller | `{ amount, method, sentOn, reference?, payToId?, clientKey }`. Same key twice → the first answer |
| `POST notices/[id]/withdraw` | its member | Only `open` |
| `GET notices` | read | Open ones, stale first |
| `POST notices/[id]/dismiss` | match | `{ note? }` only `open` |
| `GET export/invoices.zip` · `GET export/payments.csv` | admin or `bookkeeper` grant | §6.6, `?from=&to=` |
| `POST import/preview` · `POST import` | admin | §6.6 |
| `POST ways-to-pay/copy` | admin of both | §7 |
| `GET /api/user/communities-money` | session | §7 |

Changed routes:
- `GET my-charges` and `GET my-charges/[id]` add `ways` and `notices` so the owner page makes no second call. `my-ways` serves the refresh after a notice.
- `GET /api/pay/[token]`: `PayLinkBill` gains `ways`. **The page behind a pay link is the household's own bill** (signed, rate-limited, not indexed), so it may show details; the QR is sent inline as a data URL, never by a public file address. No notice can be sent there; a line says "Sent it already? Sign in to tell the board."
- `pay-quote.ts`: when `online` is off, `readPayContext` refuses with 409 `online_off`. That one place closes the payment intent, pay link, pay-ahead and wallet paths; autopay is already closed by `autopay_active`.
- `payments/record.post.ts`, `bank/transactions/[id]/record-payment.post.ts`: accept `noticeId?`. After booking, the notice becomes `matched` with the transaction. A notice of another member → 400. A notice already matched does not undo the payment; the answer says `noticeMatched: false`. With no `noticeId`, exactly one open notice that `noticeMatches` is matched by the server.
- `bank/matches/index.get.ts`: adds `payers: LineSuggestion[]` for those who may match deposits (names withheld from the ones who get no names today).
- `collection-rules.patch.ts`: `orderRefusal` and `lateFeeRefusal` on the values the row would end with → 422 `law_fixes_order` · `law_caps_late_fee`.
- `settings/governing-law.patch.ts`: picking `fl_718` or `fl_720` also writes `allocation_order: interest_first`. It does not touch late fees; if the stored fee is over the ceiling, `GET ways-to-pay` and the late-fee card show the refusal sentence as a problem until it is fixed.

The settings routes above stay open while QuickBooks leads: the lock (Track Q) covers money, not settings.

## 6. Pages

House rules: no file under `app/components/ui` changes; `App*` components; `docs/ux-standards.md`; Title Case buttons as `docs/button-type-case-system.md`; light, dark, phone width. Admins are not accountants: plain words, a drawing of the result, no blank screen.

### 6.1 Setup › Ways to pay (W.2)

`app/pages/[slug]/admin/settings/ways-to-pay.vue` → `app/components/WaysToPay/Settings.vue`. Nav entry `ways-to-pay` in `core/shared/nav/registry.ts` after `payment-setup`: Setup, group `money`, icon `hand-coins`, `needs: [A, mod("payments")]`, "How members can pay, and where the money is sent." Update `tests/shared/fixtures/nav-gate-baseline.json`. Managers with `billing` and board seats reach the same component read-only (or methods-only) at `/admin/ways-to-pay` with `needs: [cap("money:read"), mod("payments")]`, as QuickBooks does.

Top to bottom:
1. **Setup line**: "HOA Connect only" with **Change**. Not chosen: a card, "Three questions set this up", **Start**.
2. **Methods** (`MethodCard.vue`, one per method): switch, one sentence, its fee ("No fee", "3% on cards, owner pays"), its problem when on and not complete, **Edit Details**. No fee first.
3. **Where the money is sent** (`PayToList.vue`, `PayToSheet.vue`): one row per account with the funds that use it. With one account no fund picker shows. **Add Another Account** explains: "Only if a fund has its own bank account." The sheet offers a feed account's name when there is a feed.
4. **Who pays the online fee**: three choices with dollars on the community's usual bill (`fee-estimate`'s figures). Florida: the card-only choice is not shown; one line says why.
5. **Anything else members should know**: `payment_instructions`.
6. **What a member sees** (`MemberPreview.vue`): the real `WaysToPayCard` fed by the page's unsaved state and a sample bill ($350.00 dues, plus one charge per other fund with its own account). On a phone it is a button opening a sheet.

`PaymentSettingsForm.vue` loses the fee payer and instructions groups (they moved here) and links to this page. While the flag is off it keeps them.

### 6.2 Setup wizard (W.2)

`app/components/WaysToPay/SetupWizard.vue`, a sheet: *Who keeps the books?* · *Who sends the bills?* · *How do members pay today?* (several). Then the result, drawn as three boxes (books, bills, money) with the arrows between them, what will be switched on, and what is left to fill in. **Use This Setup** posts `setup`. Only books "QuickBooks" asks the second question: the other two answer it. Picking QuickBooks says: "Connect QuickBooks next, under Setup › QuickBooks" and never fails because it is not connected.

Copy for QuickBooks (plan §3.3a): "Each association needs its own QuickBooks company, owned by the association. Your bookkeeper is invited to it. If your books are inside a shared company, choose Another system for now."

### 6.3 Member bill (W.3)

`app/components/Payment/WaysToPayCard.vue`: used by `/payments`, `/payments/[id]`, `Home/PaySheet.vue`, `PayLinkPage.vue` and the preview.
- One group: amount, then each way with `CopyButton.vue` on the Zelle address and on the memo ("Copied", announced politely), QR code behind **Show QR Code**. Several groups: one block each, headed "Dues $350.00", "Roof assessment $150.00".
- **I've Sent It** opens `SentItSheet.vue`: amount (the group's), method, date (today), optional confirmation number. After: the group says "$350.00 by Zelle, sent Dec 18, on its way" with **Undo**. The balance does not change; `BalanceLines` gains one line below it, "Payments on their way (you told us) $350.00", clearly apart from bank payments in flight.
- Nothing owed: the card is not shown. Setup D: the other system's name, link and instructions, and the last imported balance: "Balance from Coastal Management as of Dec 1: $350.00."

### 6.4 Desk (W.4)

In `Receivables/ReceiveTab.vue` and on Bank, `app/components/Bank/PayerSuggestions.vue`: each open deposit with the suggested home and why, in words ("Same name as Unit 4B's Zelle, and they told us they sent $350.00 on Dec 18"). **Record** confirms the home (`party.post`) and opens the record sheet pre-filled: method (`methodFromRow` gains `zelle` when the description says Zelle), household, notice, the split across charges. A split that crosses funds shows each fund's part. `pick` rows show the choices and no default.

**Notices to look at**: stale ones, on the desk under the stages: who, how much, when. Actions: **Find It** (bank rows of that amount within 30 days), **Record Payment** (pre-filled), **Dismiss**. No email is sent to the owner.

### 6.5 Changing setup (W.5)

`app/components/WaysToPay/ChangeSetup.vue`, four steps: new setup · start date · balances · what changes.

`planSetupChange(input): SetupChangePlan` (pure). Per household and unit: what our books say as of the day before the start (`ours`), what the outgoing system says when it led (`theirs`: the QuickBooks mirror's owner view, or the latest `external_ledger` balance), the figure the admin confirms (`confirmed`, starts as `theirs ?? ours`), and `difference = confirmed - ours`.

Rules:
1. **Nothing dated before the start is rewritten.** Only the difference is written, dated the start date. No difference, no row; that is how a move A to D and back leaves balances unchanged.
2. Difference above zero → one charge: `request_type: balance_forward`, `source: opening`, due on the start date, Operating fund, `dedupe_key: setup:<changeId>:<unit>`. Below zero → a credit through the existing credit approval (`money/credits`), `client_key: setup:<changeId>:<unit>`; the result lists it as waiting on the board. `changeId` is a uuid the wizard makes when it opens.
3. The start date is any day; it can be **prepared** ahead (`payment_setup_next`) and is **applied** by a person on or after that day (422 `too_early` before it). No worker applies it.
4. With a QuickBooks link not frozen: leaving QuickBooks → 409 `quickbooks_connected`, "Disconnect QuickBooks first. What was copied is kept." B to C or C to B → 409 `quickbooks_decides`, and the wizard links to Setup › QuickBooks, where that choice lives (`spec-quickbooks-push.md` §7.1). Without a live link B and C can be set freely.
5. Into D: active schedules are not paused; the billing worker skips a community whose `payment_setup` is `other_system` (no charges, late fees, interest, reminders, autopay), and the wizard says so. Active autopay must be ended first (409 `autopay_active`). Out of D: billing resumes from the first period starting on or after the start date; the periods between are not billed (`last_generated_period` is set to the period before, on each active schedule, in the same apply).
6. Refusing our charges and payments by hand in D is Q.4's lock (`moneyOwners`), so it is one rule in one place. Until that merges W.5 shows a banner on Charges and Receivables.
7. Apply writes: differences first, then the community row (`payment_setup`, preset methods that were never set by hand are kept as they are, `payment_setup_next: null`, history), then `payment_setup_changed`. A replay of `changeId` finishes what is missing and adds nothing.

What changes for members is a list in words from `presetFor` before and after: "Online payments stop. Members see your management company's link."

### 6.6 CSV out and in (W.5)

**Out, invoices** (`invoicesCsv(charges, ctx): string[]`): QuickBooks Online's invoice import: `InvoiceNo, Customer, InvoiceDate, DueDate, Item, ItemDescription, ItemAmount`. One line per charge; `InvoiceNo` is `HC-` and the first 12 hex digits of the charge id; `Customer` is the matched QuickBooks name when there is one, else "4B Reyes"; `Item` is the fund's charge type ("Dues", "Special assessment", "Late fee", "Other"); dates `MM/DD/YYYY`; canceled and withdrawn charges left out. **At most 100 invoices per file** (Intuit's limit), so the route answers a zip of numbered parts with a `README.txt` of the steps. **Payments** (`paymentsCsv`): `Date, Customer, Unit, Amount, Method, Reference, AppliedTo`; the page says QuickBooks has no payments import and this is for typing or matching.

Every cell starting with `=`, `+`, `-`, `@`, tab or return is prefixed with `'`, except amounts we format.

**In** (`parseLedgerCsv(text, { kind, units, today })`): header names matched loosely (unit, unit number, apt; balance, amount due; date, as of; amount; method; reference), `$1,234.50`, `(50.00)` and `-50.00` read; unknown units, two rows for one unit's balance, future dates and unreadable amounts are listed with their line number and block only themselves. At most 1,000 rows and 1 MB. Preview first, then import; the import re-parses the file and refuses if its hash differs from the preview's.

- **Setup D**, balances and payments: rows in `external_ledger`. Keys: `ext:<org>:balance:<unit>:<day>` (a second file for the same day updates the figure) and `ext:<org>:payment:<unit>:<day>:<cents>:<reference>:<n>`, `n` counting identical rows within the file.
- **Setups A and B**, payments only (a lockbox file): each row becomes a recorded payment through `recordOffline`, method `check` unless the file says, with `dedupeKey: import:<org>:<unit>:<day>:<cents>:<reference>:<n>`. The household is the unit's billed member on that day; no household → the row is listed, not recorded. At most 200 rows a request; the page sends the next part and shows progress. Refused in C and where the bookkeeper records (409, Q's lock).

## 7. Several communities (W.6)

`core/shared/payments/communities.ts`.

**Copy**: `copySetup(from, to): { patch; left: string[] }` takes `methods`, `convenience_fee_payer`, `offline_recorder`, and `payment_setup` only when the target has not chosen and has no link. **Never** pay-to accounts, `external`, `payment_instructions`, the QuickBooks link, bank accounts or fund mapping; the function takes a typed input without those fields, so it cannot. The answer lists what is left to fill in there. A Florida target drops `owner_card`. UI: **Use This Setup for Another Community** on Ways to pay, listing communities the person is admin of, with before and after.

**List**: `/communities` (`app/pages/communities.vue`, layout `auth`), for a person who is admin, holds `billing`, or has a money-reading seat in two or more communities; linked from the community switcher and `/organizations`. `GET /api/user/communities-money` finds those memberships from the session alone (nothing in the query), then **one** batch with `organization: { _in }`:

| Column | From |
|---|---|
| Payments to match | open inflows since the books' start, within 90 days; "—" without the feed |
| Told us they sent it | open notices; stale count in words |
| Transfers waiting | `money_approvals` kind `transfer`, state `pending` |
| QuickBooks | "Up to date, 2:10 PM", "Not updating since Dec 18", "Not used" (Q.5 adds what is waiting) |

Each row opens that community's screen. A community where the module or the person's right is missing shows "—" for that column, never a number.

## 8. Emails and documents (W.3b)

One reader, `core/server/utils/ways-to-pay.ts`: `waysFor(orgId, households, { onlineUrlOf })` reads options, pay-to accounts, funds once for a batch and returns `Map<memberId, WaysToPay>`. Every surface takes its result; none builds its own words.

| Surface | Change |
|---|---|
| `reminder-dues.mjml` (`utils/reminder-email.ts`) | `{{{waysRows}}}` after the total and before the button. The button stays the existing pay link when online is live; else it is **See All Ways to Pay** to the bill page |
| `launch-introduction.mjml` (`utils/launch-email.ts`), the printed letter (`utils/launch-letter.ts`) | The block replaces `checkWords`; with no pay-to account `checkWords` stays |
| Statements (`reporting/statement-pdf.ts` through `period-statements.ts`), bill page PDF | "Ways to pay" after the balance, drawn by `drawWaysBlock` in `core/shared/documents/ways-block.ts` with `waysLines`; keeps the QR pay block |
| `pay-link-receipt.mjml`, receipts, year-end PDF | No block: nothing is asked for. Only the method word "Zelle" |
| Posted-charge notices (`payment-notify.ts`) | In-app; link to the bill, no details |
| `email-merge.ts` | New merge field `{{ways_to_pay}}`, plain lines, resolved per recipient, blank for someone who owes nothing |

- `waysEmailRows(ways)` (`core/shared/payments/ways-email.ts`): table rows with inline styles as `reminder-email.ts` `row`, every value escaped, addresses and memo in plain selectable text, no script, no background image. Works in both layouts because it sits in the content slot.
- **QR in email**: an inline attachment (`disposition: "inline"`, `content_id: "zelle-<payToId>"`), shown at 160 px, only where the sender already takes attachments; alt text "Zelle code for {name}. The address is above." An email that cannot carry it shows the address alone.
- PDF: the uploaded code as an image at 25 mm, address beside it.
- **Nothing is sent in this package.** Tests render; no test calls a sender. `scripts/test-mjml-rendering.ts` gains the three cases.

## 9. Tests

No network; `readItemsBatch` and Directus stubbed as the existing route tests do.

| File | Cases |
|---|---|
| `tests/shared/payment-options.test.ts` | null options are today's behaviour; answers → each setup; each preset; "never" holds against `paysToday`; problems and live per method; a fund whose account lacks Zelle is named; `http:` and `javascript:` external links refused |
| `tests/shared/pay-to.test.ts` | fund → account → default → null; memo with one, two, no units; Zelle email and phone cleaned; `detailsChanged` |
| `tests/shared/ways-to-pay.test.ts` | one shared address, one per fund, none; cents sum to what is owed; nothing owed shows nothing; free ways first; D shows only the other system; Florida note only with fees owed; `waysLines` and `sendWords` |
| `tests/shared/payment-notices.test.ts` | validation, stale at 10 days not 9, matching window |
| `tests/shared/match-line.test.ts` | each evidence kind; name beats amount; two equal notices settle nothing; conflicting homes → `pick`; amount alone never suggests; a row and a notice used once |
| `tests/shared/payment-rules-florida.test.ts` | **every case for a 718 and a 720 community**, and one with no law: order fixed, each late-fee refusal and each allowed value, card-only not offered |
| `tests/shared/change-setup.test.ts` | A → D → A with equal balances writes nothing; difference above and below zero; replay; too early; nothing dated before the start |
| `tests/shared/payments-csv.test.ts` | 101 invoices make two files; formula cells; every amount form; a bad line blocks only itself; identical rows keep both, twice imported adds none |
| `tests/shared/communities-money.test.ts` | copy carries exactly the allowed keys (asserted on the key list); Florida drops `owner_card`; rows and "—" |
| `tests/shared/ways-email.test.ts` | rows escaped; the three cases; `{{ways_to_pay}}` blank when nothing owed |
| `tests/server/ways-to-pay-routes.test.ts` | every row of §4; flag off → 503; default account rules; `autopay_active`; ledger names fields, never values; QR type by bytes; QR 404 for a member who owes nothing there |
| `tests/server/payment-notices-routes.test.ts` | a notice changes no balance and writes no transaction or allocation; replay; another member's 404; withdraw; dismiss |
| `tests/server/record-with-notice.test.ts` | bank line and notice: one payment, notice matched; second record of the same line refused; two-fund split to the cent; wrong member's notice refused |
| `tests/server/setup-change-routes.test.ts` | §6.5 rules 3 to 7; `quickbooks_connected`, `quickbooks_decides`; worker skips D |
| `tests/server/payments-import-routes.test.ts` | D writes only `external_ledger`; A records through `recordOffline`; replay; hash differs → refused |
| `tests/server/communities-money-route.test.ts` | only communities the caller manages; a query parameter changes nothing; missing right → "—" |
| `tests/server/collection-rules-route.test.ts`, `governing-law-route.test.ts` (extend) | 422 for both laws; governing-law sets the order |
| `tests/components/ways-to-pay-card.test.ts`, `ways-to-pay-settings.test.ts`, `setup-wizard.test.ts` | groups, copy, sent sheet; switches and problems; the three questions |

Also run where touched: `nav-registry`, `export-collections`, `ledger-visibility`, `payments-record`, `bank-routes`, `reminder-email`, `launch-kit`.

## 10. Build rows

| Package | Files | Done when |
|---|---|---|
| **W.0** Sonnet | `scripts/add-payment-options.ts`; `package.json` (`add:payment-options`); `core/types/directus.ts`; `core/server/utils/payment-options.ts` (flag); export map; ledger events and builders | Dry run saved to `docs/notes/payment-options-dry-run-w.txt`; `export-collections` and `ledger-visibility` pass. Not applied |
| **W.1** Sonnet | `core/shared/payments/{options,pay-to,ways,notices,florida,access}.ts`; `receivables/record.ts` (`zelle`); `billing/fee-settings.ts` and `quote.ts` (`owner_card`); routes `ways-to-pay`, `pay-to`, `setup.post`; `collection-rules.patch`, `governing-law.patch` | §9's option, pay-to, ways, notice, Florida and first route tests |
| **W.2** Sonnet | §6.1, §6.2; nav; `PaymentSettingsForm.vue` | Component tests; walk on the morning list |
| **W.3** Sonnet | §6.3; `my-ways`, `notices*`; `my-charges`; `/api/pay/[token]`; `pay-quote.ts` | Notice and card tests |
| **W.3b** Sonnet | §8 | `ways-email` tests; previews rendered to `docs/notes/ways-to-pay-previews/` as HTML and PDF for the three cases, both layouts |
| **W.4** Opus | §3.5, §6.4; `matches/index.get`, both record routes | `match-line`, `record-with-notice` |
| **W.5** Sonnet | §6.5, §6.6; `scripts/billing-worker.ts` (skip D) | Change, CSV and import tests |
| **W.6** Sonnet | §7 | Communities tests |

`owner_card` in W.1: `FeePayer` gains it; the owner pays the card fee, the community the bank fee; `feePayerOf` in every reader goes through `feeSettingsOf`. The state's surcharge ban still wins.

Order inside W.0 for the script: `pay_to_accounts` → `payment_notices` → `external_ledger` → fields on `hoa_organizations` → choices → `finance_funds`, `fund_transfers` fields.

**Seeds**: none here. F.1 writes one community per setup.

## 11. Morning list (walks this track leaves)

1. Settings page and wizard as admin and as manager with `billing`; light, dark, phone.
2. Owner bill with one shared Zelle address and with one per fund; **I've Sent It** changes no balance.
3. A bank's own Zelle code: scans from the bill, from an email in Gmail and Apple Mail, and from the printed statement.
4. Record a suggested line; A to D and back on a test community; copy a setup between two test communities.

## 12. Questions and recommendations

Taken overnight (plan §7), so nothing here waits: pay-to details in their own collection; details admin-only; details shown behind a signed pay link; the uploaded QR picture shown as it is; a method is hidden until complete; a prepared change is applied by a person; only differences are posted; the lockbox file records payments in A and B; card-only fee not offered in Florida; the new fields sit behind `PAYMENT_OPTIONS=1`.

Still open: C1–C5 for counsel (the SIRS, loan and 720 surplus wording stays "ask your association's attorney"); P1 (price) does not change this track.
