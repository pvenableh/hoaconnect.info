# Spec — The owner's money screen (Phase 2 of plan-payments-easy)

> Package 2.0. Written 2026-12-12 from the code on `main` at `b0cf5a1c` (wave 11
> of the UX site update committed; W12.1 `14047d24` landed while this was
> written and touches no file named here). Line numbers are as read that day.
> Builds on [spec-payments-exact.md](spec-payments-exact.md) (Phase 1, built),
> the plan's §3 rules, §10 decisions and §12 R1/R2, and the UX rollout's
> primitives ([plan-ux-rollout.md](plan-ux-rollout.md), [ux-standards.md](ux-standards.md)).
> Workers: read §0, §1 and the section your package names; §13 is the build
> order and replaces the plan's Phase 2 table (plan §7 rule 3).
>
> **Building is held until wave 12 of the UX rollout is committed** (§12 lists
> what this spec takes from it). Stripe stays in test mode throughout.
>
> **Amended by package 2.0b (2026-12-12)** for the plan's §13 review of the
> QuickBooks Bridge plan: §2.8 (what a payment covers follows the community's
> apply order, including 4.9's new order), §5.7 (interest and collection-cost
> lines on the owner's screens), §5A (package 2.7, the three balance lines),
> decisions D-60 to D-66, and 2.7 in §13. Names taken from the plan's 4.9 row
> and assumed where it gives none (§14). spec-payments-desk's own amendment
> (4.0b) numbers its decisions D-36 to D-52; this spec's 2.0b decisions are D-60 to D-66 (renumbered by the conductor from D-50 to D-56 to avoid the clash).

---

## 0. What the code does today (facts this spec builds on)

| Area | Fact | Where |
|---|---|---|
| Owner page | `/[slug]/payments`: `AppPageHeader` with the balance as `facts` ("$650.00 due now · $400.00 upcoming · $40.00 credit"), one primary `Pay` that opens the pay sheet on the **first payable charge only**, statement behind ⋯. Below: one `ios-card` per open charge (grouped by fund when more than one), each with its own `Pay Now`; payment history (months on a phone, table at the desk); community funds | `app/pages/[slug]/payments/index.vue` |
| Pay sheet | `HomePaySheet` takes **one** `chargeId`, reads `my-charges`, finds the charge, and mounts `PaymentMethods` with `chargeIds=[id]`. Says why it can't pay (QuickBooks, on its way, credit covers, demo) | `app/components/Home/PaySheet.vue` |
| Opened from | the payments page header and charge cards, the charge page, and the home (`Home/Page.vue:426`, a need card's Pay) | `payments/index.vue`, `payments/[id].vue`, `Home/Page.vue` |
| Methods | `PaymentMethods`: shows the quote's lines, fee line and total; two underline tabs **Bank Account / Credit Card**; one intent per sheet, updated on tab change; D-A card re-price before confirm; done state in place. No saved methods, no amount entry, no wallets. Tab colour is a hex literal | `app/components/Payment/Methods.vue` |
| Stripe Element | `PaymentStripeCard`: Payment Element with a **hard-coded light appearance** (`colorBackground: #ffffff`, `#502989`); dark mode is wrong. Test-mode fills. `requires_action` after confirm (microdeposits) throws "Additional verification required" and the owner sees only a red box | `app/components/Payment/StripeCard.vue:211-259,330-333` |
| Quote | `quote()` prices ticked charges, held credit first, `amountCents` partial (filled in apply order: every `ApplyOrder` is due date first, so "oldest first" holds), fee by method/funding/state/payer, total, application fee | `core/shared/billing/quote.ts` |
| Quote route | `POST /api/org/money/quote` `{ organizationId, chargeIds, method, amountCents?, memberId?, paymentMethodId?, paymentIntentId? }` → `{ quote, cardFunding, intentAmountCents?, paymentInstructions }` | `core/server/api/org/money/quote.post.ts`, `core/server/utils/pay-quote.ts` |
| Intent | Dues: **destination charge** from the platform (`transfer_data.destination`, no `on_behalf_of`), `application_fee_amount` = the quote's. Idempotency key `pay:<org>:<member>:<sha1(ids|total|method|extra)>:<10-min bucket>` — an identical partial payment within 10 minutes returns the earlier (paid) intent (1.9 listed). No connected account → falls back to a platform charge | `core/server/api/stripe/paymentintent.post.ts:110-150,355-377`; `pay-quote.ts:161-174` |
| Saved methods | Saved only by `POST /api/stripe/connect/setup-intent`, **on the connected account** (one customer per member there), for autopay. No list, delete or "pay with this" route. No screen calls it | `core/server/api/stripe/connect/setup-intent.post.ts`; `payment_methods` in `core/types/directus.ts:3176` |
| Autopay | Pure `planAutopay` (due date, scope, calendar-month ceiling, 10-day and 3-day notices, one retry); worker charges a **direct charge** on the connected account with the saved method. Sign-up stores `autopay_authorized_at` and `autopay_authorization_text` and emails the copy. No screen | `core/shared/billing/autopay.ts`, `scripts/lib/autopay-pass.ts`, `autopay-authorization.ts` |
| Authorization text | Says "If **a charge** would be more than $X" — but the ceiling is a **calendar-month total** since 1.9 | `core/shared/billing/autopay-authorization.ts:24-27` |
| Pending | `chargesOnTheirWay(txs)`; `my-charges` answers `on_its_way` per charge | `core/shared/billing/pending-payments.ts` |
| my-charges | The caller's charges (not draft) with `fundName`, `credit_covers`, `payable`, `counted`, `on_its_way`; `credit`; `quickbooks_leads`; `demo`. Representatives also get managed owners' charges with `for_owner: { name, unit }`. **No unit on the caller's own charges** | `core/server/api/org/money/my-charges/index.get.ts` |
| Statement | `buildStatement` (pure, cents): lines charge/payment/credit/credit_applied/refund/fee, running balance, by fund, closing. Route `GET /api/org/receivables/statement` (owner: own household only). PDF drawn **in the browser** (`buildStatementDoc` → `useReportPdf`) | `core/shared/receivables/statement.ts`, `core/server/api/org/receivables/statement.get.ts`, `core/shared/reporting/statement-pdf.ts` |
| Waivers | A waiver lowers the charge's `amount` (`applyCut`); the approved `money_approvals` row (`kind: 'waive'`, `charge`, `amount`, `decided_at`) is the only record of what was given up. The statement shows the lowered charge, no waiver line | `core/shared/money/charge-corrections.ts:164`; `MoneyApproval` in `directus.ts` |
| Server PDF | One precedent: `renderRegisterPdf` draws with jsPDF (lazy import) on the server | `core/server/utils/register-pdf.ts` |
| Receipt | Stripe's hosted receipt link on card payments only; a receipt as grouped rows on `/payments/[id]` (the charge) | `payments/index.vue` history, `payments/[id].vue` |
| Notices | `notifyUsers` writes the bell row, web push (mirrors the bell switch) and a branded email twin; per-**category** switches (`payment`, `payment_bell`) in `directus_users.notification_preferences` (JSON). Sent today: payment received (`notifyPaymentReceived`), returned/failed, disputed (board), autopay notices (worker, its own SendGrid path), reminders (worker: 7 days, due day, past grace). **No "a charge was posted" notice** | `core/server/utils/notify.ts`, `payment-notify.ts`, `core/shared/notifications/preferences.ts`, `scripts/billing-worker.ts` |
| Owner prefs UI | `Profile/EmailPreferences.vue` and `Notification/Panel.vue` via `useNotificationPreferences` | `app/components/Profile/`, `core/app/composables/` |
| Apply order | `ApplyOrder` = `due_date_then_type` (default) / `due_date_only` / `fees_last`, read from `hoa_organizations.allocation_order` by `asApplyOrder`. `applyOrderCompare` knows one fee type (`late_fee`). The list of orders is copied three times (`allocations.ts:73`, `billing-worker.ts:354`, `backfill-payment-allocations.ts`) | `core/shared/funds/allocate.ts`, `core/server/utils/allocations.ts` |
| Preview vs booking | `quote()` fills the ticked charges with **its own loop** over `applyOrderCompare`, on amounts **net of held credit** (`creditCoverage`). The webhook books with `allocateTransaction` → `allocatePayment` over `metadata.charge_ids` on the charges' **full** remaining. With held credit and a partial payment the two split differently (A $100 with $40 credit cover, B $100, pay $100: the quote says A $60 + B $40; the webhook books A $100; the worker's credit then lands on B). End balances agree; the receipt does not match the preview | `quote.ts:176-186`, `webhook.post.ts:404-416`, `allocations.ts:322-334` |
| Charge types | `request_type`: `monthly_dues`, `assessment`, `late_fee`, `other` (+ `fine` from 4.1). No `interest` or `collection_cost` yet (4.0b adds them) | `core/types/directus.ts:3444` |
| QuickBooks "as of" | `quickbooks_links.cdc_since` is moved to the moment Intuit was asked **only when a change read succeeds**; `last_run_at` is stamped after every run, failed ones too. `quickbooks_sync_runs` keeps each run's `outcome`. Owners' balance rules while QuickBooks leads: `owner-view.ts` (`countsInBalance`, `creditRowsFor`) | `core/server/quickbooks/sync.ts:1010,1037,1104`, `core/shared/quickbooks/owner-view.ts` |
| Ask the HOA | `POST /api/ai/ask`: documents and the community ledger only, no tools, cite or refuse. **It has no balance source**: an owner asking "what do I owe?" gets the community ledger's events or a refusal, never their account | `core/server/api/ai/ask.post.ts`, `core/shared/ai/ask.ts`, `app/components/ai/AskTheHoa.vue` |
| Phone primitives | `AppBottomSheet` (detents, recede), `AppGroupedList`/`AppGroupedRow`/`AppGroupedField`, `AppFactsLine`, `AppPageHeader` (`primary`, `more`, `facts`; slots read once — give every slot always, `v-if` inside), `AppStatusDot`, `AppSwitch`, `AppEmptyState`, `AppPhoneFold`, `PaymentHistoryMonths`, `usePhoneLayout` (after mount), undo toast pattern (6 s late commit), `useConfirm()` | `app/components/App/`, `core/app/composables/` |

### Phase 1 items listed for Phase 2 (plan §5, "1.9 findings")

| Listed | Taken by |
|---|---|
| An identical partial payment within 10 minutes returns the earlier intent | 2.1 (§2.6: a sheet nonce in the key) |
| Re-pricing trusts the client's `paymentMethodId` for card funding | 2.2a (§3.3: saved methods priced server-side; new cards checked in the webhook) |
| Manual bank entry (microdeposits) leaves the sheet on "Pay" with a console error | 2.2b (§3.6) |
| The Reg E "amount changed" check compares subtotals, not fee-inclusive totals | 2.3 (§4.6) |
| An autopay notice that can't be emailed is never stamped; nobody is told | 2.5 (§6.5) |
| "Income vs expenses (all time)", the Charges tab's Paid bar, `returned_payment_fee` setting | **Not Phase 2** (admin screens: Phase 4) |

---

## 1. Rules for every Phase 2 package

1. Plan §3 rules hold, in particular: the server prices every payment (the
   quote is the only source of an amount); a fee is never dues; one bill; the
   owner never picks a fund or an account; every number opens its rows; plain
   words; phone first, one primary action, 44 px targets, nothing hover-only.
2. Owner words: "Reserve savings", "Roof assessment", "On its way", "Covered
   by your credit", "Interest", "Collection costs", "Posted balance",
   "Received, not yet applied", "Left to pay", "Processing fee" (receipt and statement), "Bank fee" /
   "Card fee" (the sheet). Never "allocation", "AR", "ledger entry",
   "transaction", "intent", "convenience fee".
3. Buttons are `AppButton` in Title Case ("Pay $653.00", "Turn On Autopay",
   "Set Up Autopay", "Not Now", "View Receipt", "Download Statement"); row
   labels and help are sentence case (docs/button-type-case-system.md).
4. Theme tokens only (`t-text-*`, `t-bg-subtle`, `text-destructive`,
   `text-warning`, `bg-success/15`). The colours that are today literals in
   `Methods.vue` (`#502989`) and `StripeCard.vue` (appearance, red error box)
   leave with this phase; `color-literals` falls, never rises.
5. Money is integer cents in every new module and route; dollars only at the
   edges (`Intl.NumberFormat`). Directus decimals arrive as strings: `num()`.
6. Every new route: `requireMembership` → `requireModule(payments)` → (money
   writes) `requireNoAccountingLead`; demo refused for anything that would
   reach Stripe; one batched read (`readItemsBatch`), never a read per row.
7. Nothing an owner sees comes from another household. A representative
   reaches only what `managed.ts` allows (never the owner's saved methods).
8. While QuickBooks leads, nothing is payable online and no autopay or saved
   method is offered; the page says "Pay as your QuickBooks invoice says".
9. Test mode: `PaymentTestModeBand` stays at the top of the page and in every
   sheet; receipts, statements and notices carry `TEST_MODE_NOTICE`.

---

## 2. One bill, one Pay (package 2.1)

### 2.1 What a bill is

A **bill** is the open charges of one household for **one unit** due on **one
day** (plan §3 rule 3). Each charge is a **line**, titled by its fund for
dues ("Operating", "Reserve savings") and by its title otherwise ("Roof
assessment", "Late fee"). A charge still belongs to exactly one fund.

Pure module `core/shared/billing/bills.ts` (Vitest):

```ts
export type BillState = "overdue" | "due" | "upcoming" | "on_its_way" | "covered" | "not_online";

export interface BillCharge {            // one row of my-charges, normalised to cents
  id: string; title: string; requestType: string | null;
  fundId: string | null; fundName: string;
  unitId: string | null; unitLabel: string | null;   // after the home-unit rule (§2.2)
  dueDate: string | null;                 // calendar day
  remainingCents: number; creditCoversCents: number;
  status: string; payable: boolean; onItsWay: boolean;
  forOwner?: { memberId: string; name: string; unit: string | null } | null;
}
export interface BillLine { chargeId: string; label: string; owesCents: number; creditCents: number }
export interface Bill {
  key: string;                            // `${payerKey}|${unitId ?? "-"}|${dueDate ?? "-"}`
  payerKey: string;                       // "self" or the managed owner's member id (§2.5)
  unitId: string | null; unitLabel: string | null;
  dueDate: string | null;
  title: string;                          // "December dues", "Roof assessment", "December dues and roof assessment"
  state: BillState;
  lines: BillLine[];                      // apply order (applyOrderCompare)
  owesCents: number;                      // Σ lines.owesCents (after credit)
  chargeIds: string[];                    // payable lines only
}
export interface BillGroup { unitId: string | null; unitLabel: string | null; bills: Bill[] }
export interface BillBook {
  groups: BillGroup[];                    // one per unit; a single group when the household has one unit
  byUnit: boolean;                        // groups.length > 1 → show unit headings
  dueNowCents: number; upcomingCents: number; creditCents: number;
  defaultTicked: string[];                // bill keys: every bill with state overdue|due
}
export function billsOf(charges: BillCharge[], opts: { today: string; payerKey: string; order: ApplyOrder; creditCents: number }): BillBook;
export function billTitle(lines: BillCharge[], dueDate: string | null): string;
export function tickedChargeIds(book: BillBook, ticked: Iterable<string>): string[];
```

Rules:

1. Group by unit, then by due day. A charge with no due date is its own bill,
   last in its unit.
2. `state`: `on_its_way` if any line has a bank payment clearing (the whole
   bill is not payable and not ticked); `not_online` if no line is payable
   (QuickBooks); `covered` if credit covers every line; else `overdue` if any
   line's status is `overdue` or the due day is before today, `due` on the
   due day, `upcoming` after it.
3. Order within a unit: overdue, due, upcoming (each oldest first), then on
   its way, covered, not online. Units: the home unit first, then by label.
4. `defaultTicked` = every `overdue` and `due` bill. Upcoming bills are shown,
   unticked, and may be ticked (paying early is allowed: D-3).
5. `billTitle`: monthly dues → "<Month> dues" from the due day; one other
   charge → its title; several kinds → "<Month> dues and <title>" or
   "<n> charges" past two.
6. Line labels: dues lines by fund name; other lines by their title; a late
   fee "Late fee on <Month> dues".
7. Never sums money as strings; every figure is whole cents.

### 2.2 Data (my-charges, extended)

`GET /api/org/money/my-charges` gains, in the **same batch**:

- Charge fields `unit.id`, `unit.unit_number` (own charges; the managed path
  already reads `unit`).
- The caller's unit links (`hoa_member_units`: `unit_id.id`,
  `unit_id.unit_number`, `is_primary_unit`, `end_date`, current only) as
  `units: [{ id, label, home }]`. A charge with no unit is placed on the home
  unit (the same rule as `chargeHome` in `managed.ts`; no home → "Your
  account", `unitId: null`).
- Per charge: `unit: { id, label } | null` (after that rule).
- `autopay: { on: boolean }` (one `payment_methods` read for the member: any
  row `is_autopay` and `status = active`) — the page's autopay card reads its
  detail from §4; this only keeps the offer (§4.5) honest without a second request.

Response shape after 2.1 (additions marked +):

```ts
{
  charges: Array<PaymentRequest & {
    fundName: string; credit_covers: number; payable: boolean; counted: boolean;
    on_its_way: boolean; for_owner?: ChargeForOwner;
    unit: { id: string; label: string } | null;          // +
  }>;
  credit: number;
  quickbooks_leads: boolean;
  demo: boolean;
  units: Array<{ id: string; label: string; home: boolean }>;   // +
  autopay: { on: boolean };                                      // +
}
```

`unit.label` is "Unit 4B" (from `unit_number`; a number alone gets "Unit ").

### 2.3 The page (`/[slug]/payments`), phone first

Header (`AppPageHeader`, title "Payments", description unchanged):

- `facts`: as today ("$650.00 due now · $400.00 upcoming · $40.00 credit"),
  from `BillBook` (not `dueSplit`), tone bad when any bill is overdue.
- `primary`: **"Pay $610.00"** (the default-ticked bills less held credit, before the fee) opens
  the pay sheet with the default ticks. No payable bill → no primary.
- `more`: Download Statement (as today), **My Account** (→ §5), **Autopay**
  (scrolls to the card on a phone, focuses it at the desk).

Body, in this order:

1. `PaymentTestModeBand`.
2. **What's due**: one `AppGroupedList` per unit (heading "Unit 4B" only when
   `byUnit`), one `AppGroupedRow` per bill: status dot (`AppStatusDot`:
   overdue = bad, due = warn, upcoming = muted, on its way = info, covered =
   ok), title, meta "Due Dec 1 · 12 days late" / "Due Jan 1" / "On its way",
   amount right. The lines show under the title as a second meta line
   ("Operating $320.00 · Reserve savings $80.00") when the bill has more than
   one line. Tapping a bill opens the pay sheet **with only that bill
   ticked**. A bill's own detail page stays `/payments/[id]` (the first
   charge's record), reached from the sheet's line ⋯ and from history.
   - Representatives: managed owners' bills follow as their own group, headed
     "For Jane Smith · Unit 4B" (§2.5).
3. **Autopay card** (§4) — only when the member is eligible (§4.1).
4. **My account** row: "My account", meta "Balance $650.00 · Statements and
   receipts", chevron → `/[slug]/payments/account` (§5).
5. **Payment history**: unchanged in 2.1 (months on a phone, table at the
   desk); each row gains "View Receipt" in 2.4.
6. **Community funds**: unchanged.

The per-charge `ios-card` with `Pay Now` goes; the bill rows replace it (one
primary action: plan §3 rule 7). The partial-progress bar goes (its
`bg-blue-600` literal with it); a partly paid line says "$120.00 of $400.00
left" in its meta.

**Desk (≥ 1024 px):** two columns, `lg:grid-cols-[minmax(0,1fr)_22rem]`.
Left: What's due, Payment history (table). Right, sticky under the header:
Autopay card, Saved methods (§3.5, read-only list with Manage), My account
row, Community funds. Between 768 and 1024 one column, desk tables.

### 2.4 The pay sheet

`HomePaySheet` keeps its name and file (the home and the charge page open
it). Props change:

```ts
defineProps<{
  open: boolean;
  /** Tick only the bill holding this charge; null = the default ticks. */
  focusChargeId?: string | null;
  /** Representatives: whose bills (§2.5); "self" by default. */
  payerKey?: string;
}>();
emit: close, paid
```

Callers: `payments/index.vue` (header and bill rows), `payments/[id].vue`
(the charge's Pay → `focusChargeId`), `Home/Page.vue:426` (a need card's Pay
→ `focusChargeId`). The old `chargeId` prop is removed in the same commit.

`AppBottomSheet`, large detent, title "Pay", description "3 bills · $650.00
due" (or "Covered by your credit"). Content, top to bottom:

1. `PaymentTestModeBand`.
2. **Bills** — `AppGroupedList` with a tick per bill (`AppSwitch` is wrong
   here; a 44 px checkbox row, `role="checkbox"`, the whole row toggles). Row:
   title, "Due Dec 1", amount; lines indented beneath in `t-text-secondary`
   with their amounts. Unit headings when `byUnit`. Upcoming bills after a
   "Coming up" subheading, unticked. Bills that cannot be paid (on its way,
   covered, not online) are not listed here; one line under the list says why
   when any exist ("Your Dec 1 bank payment is on its way.").
3. **Pay a different amount** — a row; tapping reveals `AppInput`
   (`inputmode="decimal"`, prefix "$", 44 px) and, under it, the sentence
   from the quote's lines in the community's apply order (§2.8): "This pays
   December dues in full and $50.00 of the roof assessment." Clearing it returns to the ticked total. Over the
   ticked total: "That is more than these bills come to." Under $0.50: "The
   least you can pay online is $0.50."
4. **Pay with** — 2.1 keeps today's two choices as **rows** (bank first),
   each with its fee in the meta: "Bank account · $3.00 fee · Lowest fee" and
   "Card · 3% fee ($19.50)". When the community absorbs: "No fee" on both.
   The fee per method comes from one quote call (§2.6 `options`). 2.2
   replaces this block with saved methods and wallets (§3).
5. **Summary** — grouped fields: "Bills $650.00", "Covered by your credit
   −$40.00" (only when credit is used), "Bank fee $3.00" (or "Card fee",
   "Card fee covered by your community"), **"Total $653.00"**. Then "Other
   ways to pay" (a row that expands the community's `payment_instructions`:
   "To pay with no fee: mail a cheque to …"), shown only when a fee applies
   and instructions exist.
6. The Stripe Element for the chosen method (as today, one intent per sheet).
7. Primary, pinned to the sheet's foot above the safe area: **"Pay
   $653.00"** — the quote's `totalCents`. Disabled while quoting, with
   nothing ticked, or while the Element is not ready.

After paying: the done state (as today: "Payment received" / "Payment on its
way" with the amount and the plain wait sentence), then its lines ("December
dues · Operating $320.00 …", "Bank fee $3.00"), **View Receipt** (2.4; until
then the link is absent) and **Done**; in 2.3 the autopay offer joins it
(§4.5).

States: loading (three skeleton rows, the button disabled "Pay"), error
loading ("Your bills could not be loaded. Close and try again." + Close),
nothing due ("You're all caught up" `AppEmptyState`, Done), demo (today's
sentence, now with the total), QuickBooks leads (today's sentence), quote
refused (`nothing_due`, `below_minimum`, `over_balance`: the server's message
under the amount field), quote changed (409: "The amount changed to $X." in a
`role="status"` line; the button follows the new total).

### 2.5 Multi-unit owners and representatives

- An owner of two units sees two unit groups on the page and in the sheet and
  pays both in **one** payment; every line on the receipt names its unit
  when `byUnit` ("Unit 4B · December dues · Operating").
- A representative (`for_owner` charges) pays **one owner at a time**, because
  a payment books to one member (quote and webhook are per member). The sheet
  shows a "Paying for" row at the top when the caller has bills of more than
  one payer: "You" / "Jane Smith · Unit 4B"; choosing one re-reads the ticks
  for that payer (`payerKey`). The page's header Pay is the caller's own
  bills; managed owners' bills open the sheet with their `payerKey`. (D-4)

### 2.6 Server changes in 2.1

- `POST /api/org/money/quote`: accepts `options?: Array<{ method: PayMethod;
  savedMethodId?: string }>` (max 6) instead of `method` and answers
  `{ quotes: Array<{ method, savedMethodId?, quote }>, cardFunding?,
  paymentInstructions }`; one batched read for all options. The single
  `method` form stays for `PaymentMethods`' re-price path. `savedMethodId` is
  accepted from 2.2a on.
- `pay-quote.ts` `payIdempotencyKey`: `extra` gains a **sheet nonce**
  (`crypto.randomUUID()` made when the sheet opens, sent as `sheetId` to
  `paymentintent` and `quote`). Two sheets, or one sheet reopened after a
  payment, never share a key; a retry from the same sheet does. Closes the
  1.9 listing.
- `paymentintent.post.ts`: `chargeIds` up to 100 across units (already);
  rejects ids of two payers (`foreign_charge`: the quote reads one member).
- Intent `description`: "HOA dues: <bill titles>" (≤ 200 chars, Stripe's
  statement descriptor stays the community's).
- `quote()` makes its lines with `planPayment` (§2.8.2) instead of its own
  loop; the answer is unchanged in shape (each `QuoteLine` gains `kind`).

### 2.7 Tests (2.1)

- `tests/shared/billing-bills.test.ts` (new): one unit one bill; dues split
  over two funds as one bill with two lines; an assessment on another day as
  a second bill; a late fee joins the bill of the charge it is on; two units
  → two groups, home first; a no-unit charge goes to the home unit; on its
  way, covered, not online states and their order; default ticks (overdue and
  due, not upcoming); a partly paid line; credit covering one bill; titles;
  a representative's owner as its own `payerKey`.
- `tests/server/my-charges*.test.ts`: `unit`, `units`, `autopay.on`, the
  read count unchanged (one batch).
- `tests/server/money-quote-route.test.ts`: `options` with two methods in one
  read; `sheetId` in the key; two payers refused.
- `tests/components/resident-payments.test.ts` (extend): bills grouped by
  unit; header "Pay $610.00" (credit netted) opens the sheet with default ticks; a bill row
  opens it with only that bill.
- `tests/components/pay-sheet.test.ts` (new): ticks drive "Pay $X" from the
  quote; "Pay a different amount" shows the quote's sentence and refuses over
  and under; on-its-way bills not offered; 409 quote changed; representative
  "Paying for".
- **Done when** (plan): an owner with dues (Operating + Reserve savings) and
  an assessment pays all three in one test payment on the test community and
  the receipt (Stripe metadata `charge_ids`, the transaction's allocations
  and the notice) shows three lines; `check:books` green.

### 2.8 What a payment covers follows the apply order (2.0b)

The sentence under "Pay a different amount", the sheet's description of a
payment and the done state's lines all say what the payment will pay **in the
order the server will book it**. The order is the community's
(`allocation_order`), never "oldest first" written into the screen. Today's
three orders all go by due date first, so the words read oldest first; 4.9's
new order (interest, then late fees, then collection costs, then
assessments: plan Decided 12) reads fees first, and the sheet follows it
without a screen change.

#### 2.8.1 One list of orders and one rank per charge type (2.1)

In `core/shared/funds/allocate.ts`:

```ts
export const APPLY_ORDERS: readonly ApplyOrder[] = ["due_date_then_type", "due_date_only", "fees_last"];
export function asApplyOrder(v: unknown): ApplyOrder;          // moved here from server/utils/allocations.ts
export type ChargeKind = "interest" | "late_fee" | "collection_cost" | "charge";
export function chargeKindOf(requestType: string | null | undefined): ChargeKind;
//   "late_fee" → late_fee; "interest" → interest; "collection_cost" → collection_cost; anything else → charge
export interface OrderRules {
  /** Lines of these kinds are always part of a payment and cannot be unticked (D-61). */
  pinned: readonly ChargeKind[];
}
export const ORDER_RULES: Record<ApplyOrder, OrderRules>;      // all three today: { pinned: [] }
```

`allocations.ts`, `billing-worker.ts` and `backfill-payment-allocations.ts`
import `APPLY_ORDERS` and `asApplyOrder` instead of their copies, so 4.9 adds
its order in **one** place (D-66). `applyOrderCompare` keeps its behaviour;
its fee test reads `chargeKindOf` (today only `late_fee` is a fee, so nothing
moves). `chargeKindOf` already knows `interest` and `collection_cost`; before
4.0b's apply they never occur.

#### 2.8.2 One planner for the preview and the booking (D-60)

```ts
/** What a payment of `amountCents` pays, in the community's order, after held credit. */
export function planPayment(input: {
  charges: AllocCharge[];        // all of the member's open charges (credit spreads over them)
  chargeIds: string[];           // the ticked ones, plus any pinned (D-61)
  amountCents: number;           // the subtotal: ≤ what the ticked charges owe after credit
  heldCreditCents: number;
  order: ApplyOrder;
  operatingFundId: string;
}): { lines: AllocLine[]; creditCoverCents: Map<string, number>; creditCents: number };
```

It nets each charge by `creditCoverage(heldCreditCents, charges, order)`,
keeps the ticked ones, and calls **`allocatePayment`** on them: the function
the webhook, `record.post.ts`, the worker's credit pass and the mirror already
use. No caller fills charges with a loop of its own.

- **2.1:** `quote()` calls `planPayment`; `QuoteLine` = `{ chargeId, fundId,
  title, cents, kind: ChargeKind, owesCents }` (`owesCents` = what that line's
  charge owes after credit, so the screen can say "in full" or "$50.00 of").
  The sheet never computes a split.
- **2.2a (Opus, money path):** the webhook books an online payment with
  `planPayment` too. `allocateTransaction` gains an `online: { heldCreditCents,
  allCharges }` input; the webhook reads, in its existing batch, the member's
  open charges and held credit (`heldCreditByTransaction` over the member's
  rows, as `my-charges` does) and passes them. The payment's lines are then
  the quote's lines, and the worker's later credit pass lands where the quote
  said it would. Offline payments (`record.post.ts`) keep `allocatePayment`
  on full remaining: the recorder sees and edits the split before saving.
- If the account changed between the quote and the booking (the worker
  applied credit, staff posted a charge, a waiver), `planPayment` on the new
  facts is the truth; the done state then reads the booked lines from the
  transaction's allocations (the receipt's source) rather than the quote's.

#### 2.8.3 The sentence

Pure `core/shared/billing/covers.ts` (Vitest):

```ts
export function coversSentence(lines: QuoteLine[], opts: {
  bills: Bill[];                         // to name a line by its bill ("December dues")
  order: ApplyOrder;
  untouched?: string[];                  // ticked bill keys the amount does not reach
}): { sentence: string; orderNote: string | null };
```

Rules:

1. Lines are read **in the order given** (the quote's, which is the apply
   order). The sentence never re-sorts them.
2. A line whose `cents` equals its `owesCents` is "in full"; the last line may
   be partial ("$50.00 of the roof assessment"). Lines of one bill that are
   all in full are named once by the bill ("December dues"); a bill split
   over funds is never named by fund here.
3. Up to three names, then "and 2 more bills".
4. Fee-like lines (`late_fee`, `interest`, `collection_cost`) are named by
   kind and amount: "the $25.00 late fee", "$12.40 of interest", "$150.00 of
   collection costs".
5. Ticked bills or lines the amount does not reach: a second sentence
   "January dues stay unpaid." / "The $25.00 late fee stays unpaid."
6. `orderNote` is set when `ORDER_RULES[order].pinned` is not empty: "Your
   community applies every payment to interest and fees first, then to
   dues." It shows under the sentence in `t-text-secondary`.

Examples:

| Order | Ticked | Amount | Sentence |
|---|---|---|---|
| any of today's three | December dues $400 (Dec 1), Roof assessment $250 (Dec 13) | $450 | "This pays December dues in full and $50.00 of the roof assessment." |
| `fees_last` | December dues $400 with a $25 late fee, January dues $400 | $500 | "This pays December dues in full and $100.00 of January dues. The $25.00 late fee stays unpaid." |
| 4.9's order | December dues $400, $25 late fee, $12.40 interest | $100 | "This pays $12.40 of interest, the $25.00 late fee and $62.60 of December dues." + the order note |

The same function words the done state's heading line ("You paid December
dues in full and $50.00 of the roof assessment.") from the **booked** lines,
and 4.9's record sheet may call it for the desk (4.0b decides).

#### 2.8.4 What Phase 2 builds now and what 4.9 adds

| | Phase 2 (2.1, 2.2a) | 4.9 |
|---|---|---|
| Orders | The three that exist; one exported list | Adds its order to `APPLY_ORDERS` and `ORDER_RULES` with `pinned: ["interest", "late_fee", "collection_cost"]`; its rank in `applyOrderCompare` (interest 0, late fee 1, collection cost 2, everything else 3; then due date) |
| Pinned lines | Built and tested with a test-only order; no real order pins | Turned on by its order (D-61) |
| Sentence | `coversSentence` with all four kinds and the order note | No change: its tests add the 4.9 example above |
| Interest | `chargeKindOf` knows it; display rules in §5.7 | Posts it, brings it up to the day in the quote (§5.7.2) |
| Booking | `planPayment` in quote (2.1) and webhook (2.2a) | Nothing new: its order flows through the same call |

#### 2.8.5 Pinned lines in the sheet (D-61)

When `ORDER_RULES[order].pinned` is not empty, the bills in the sheet change
shape: open lines of a pinned kind leave the bill of the charge they are on
and form one group at the top, **"Interest and fees"**, ticked, with no tick
box (a lock glyph is not used: the row's meta says "Always paid first"). The
bills below hold only their other lines. The page's header Pay and the
default ticks include the group. `quote` and `paymentintent` refuse a
`chargeIds` that leaves out an open pinned line (`pinned_missing`, 422:
"Interest and fees are paid first. Close and try again.") so the rule holds
whatever the browser sends. Statute background: plan Decided 12; the owner
cannot steer a payment past interest and fees by unticking.

#### 2.8.6 Tests (2.1 and 2.2a)

- `tests/shared/funds-allocate.test.ts`: `planPayment` equals `allocatePayment`
  over credit-netted ticked charges; `chargeKindOf`; `APPLY_ORDERS` is the one
  list (a grep test that no other file declares the array).
- `tests/shared/billing-quote.test.ts`: lines from `planPayment` for each
  order; the held-credit case from §0 (A $60 + B $40); `kind` and `owesCents`.
- **Preview equals booking** (`tests/server/stripe-webhook-replay.test.ts`,
  2.2a): for a seeded member with held credit, a partial payment, and each
  order, the allocation rows the webhook writes equal the quote's lines
  charge for charge.
- `tests/shared/billing-covers.test.ts` (new): the three examples above;
  bills named once; "and 2 more"; untouched bills; the order note only with a
  pinning order.
- `tests/components/pay-sheet.test.ts`: with a test pinning order the group
  shows first, cannot be unticked, and the quote is called with its ids;
  `pinned_missing` from the server is shown.

### 2.9 Pay ahead (package 2.8)

> Added by package 2.8 (2026-12-12, Peter's request). Decisions D-90 to D-97.
> Money path: built on Opus. No schema change.

An owner pays their recurring dues for the next 3, 6 or 12 months in one
payment, with one fee. The months are **real dues charges**, the ones the
billing worker would post on their own days, made early and paid at once. No
loose credit is held, so each fund's money and the statement stay exact.

#### 2.9.1 Which charges (D-90)

Pure `core/shared/billing/pay-ahead.ts` (Vitest):

```ts
export const PAY_AHEAD_MONTHS = [3, 6, 12] as const;
export function aheadWindow(today: string, months: number): { start: string; end: string };
export function planPayAhead(input: {
  orgId: string; memberId: string; today: string; months: number;
  schedules: AheadSchedule[];          // payment_schedules rows (fund, member, audience, cadence…)
  funds: FundLike[];                   // for scheduleFundFor
  links: BillableLink[];               // every billable link on the community (as the worker reads them)
  charges: ScheduleChargeRow[];        // non-canceled schedule charges with period_start in the window
  onTheirWayKeys?: ReadonlySet<string>;// months already in a pay-ahead payment that is clearing
}): AheadCharge[];
```

1. **The window** starts on the first day of the month after today
   (community calendar) and runs `months` calendar months. "3 months" on
   December 12 is January, February and March. The current month is never
   in it: what is posted now is already in the bills above.
2. **The charges** are the engine's own: for each active schedule, the
   worker's `scheduleLinks` (audience and legacy member, moved from the
   worker to `engine.ts` so both call one function) and
   `chargesDueForPeriod(schedule, links, window.end, { existingKeys })` with
   `generate_days_ahead` set to 0, keeping the drafts whose period starts in
   the window and whose member is the payer. Amount, proration, the
   responsible owner (`responsibleLink`) and an ownership split are therefore
   exactly the worker's.
3. **By fund:** one charge per schedule per period, in the schedule's fund
   (`scheduleFundFor`; none reads as Operating; a closed fund's schedule is
   left out, as the worker skips it). Two schedules (Operating dues, Reserve
   dues) make two charges a month.
4. **Under the worker's keys:** `existingKeys` is the worker's own
   `existingScheduleKeys` (moved to `engine.ts`) over the window's charges,
   so a month already posted (by the worker or an earlier pay-ahead) is not
   made again; an already-posted, still open month in the window is paid as
   an ordinary ticked charge instead (the sheet ticks it). Each made charge
   carries `dedupe_key = "dues:" + key`; the worker now writes the same key on
   the charges it makes and reads `RECORD_NOT_UNIQUE` as "already made", so a
   webhook and a worker run racing on one month make one charge.
5. `last_generated_period` is **not** moved: the worker still walks every
   period for the other units; it finds the paid-ahead months by key and
   skips them.

#### 2.9.2 Posting (D-91)

The months travel **in the payment's metadata**, as 2.2a's chunked
`charge_ids` do, not in a server-side record (that would be a new
collection):

| Key | Value |
|---|---|
| `ahead_months` | `"3"`, `"6"` or `"12"` |
| `ahead_cents` | the sum of the months' amounts (what the payment pays ahead) |
| `ahead_s` | the schedule ids, comma-separated |
| `ahead_u` | the unit ids, comma-separated |
| `ahead_p`, `ahead_p2`… | `;`-separated entries `<s index>.<u index>.<period start>.<period end>.<cents>`, each value under 500 characters |

`payAheadMetadata` writes them and `payAheadFromMetadata` reads them back;
the transaction row keeps them as Stripe sent them (`bookedMetadata` passes
every key but `charge_ids*`).

- **Nothing is written when the intent is made.** The charges are made in
  the webhook, on `payment_intent.succeeded`, **before** the payment is
  booked: `postPayAhead` (new, `core/server/utils/pay-ahead.ts`) reads the
  schedules and the window's charges, finds each month by its key, makes the
  missing ones (status `active`, `source: "schedule"`, `source_id`, `unit`,
  `period_start`/`period_end`, `due_date` = period start, `amount` = the
  entry's cents, the schedule's fund, `metadata.paid_ahead` = the intent id),
  and returns the payer's charge ids. The booking then runs as today with
  `chargeIds` = the ticked ids **plus** those (planPayment, D-60): the new
  charges are paid in full and the receipt lists them. The months are posted
  before the transaction row is written, and their ids join its
  `metadata.charge_ids` (`withChargeIds`), so the payment history and a
  charge's page find the payment that paid each month (found in the live walk:
  without them each month listed as a second, offline-paid row).
- An **abandoned** sheet (no confirm), a **declined card** and a **bank
  payment that fails while clearing** never reach `succeeded`: nothing is
  posted, nothing is removed.
- A resend after a delivery that made the charges and failed to book finds
  them by key and finishes (`completeBooking` with the same ids).
- A month the worker posted while the bank payment cleared is found by its
  key and paid; a month posted meanwhile for **another member** (the unit
  was sold) is not paid: that part of the payment becomes the payer's credit,
  as any overpayment does.
- The amount is the one quoted (the entry's cents), not the schedule's
  amount on the day it books (D-94).

#### 2.9.3 The quote and the sheet (D-92)

- `POST /api/org/money/quote` and `POST /api/stripe/paymentintent` take
  `aheadMonths` (3, 6 or 12); `chargeIds` may then be empty. The quote reads
  the four extra rows (schedules, funds, links, the window's schedule
  charges) **in the same batch** as `readPayContext`, only when the body asks
  for pay ahead (`aheadMonths` or `aheadOffer: true`).
- The months enter the quote as **virtual charges** (`id: "ahead:<n>"`,
  `requestType: "monthly_dues"`, due on the period start), so `quote()` and
  `planPayment` price them like any charge: held credit, apply order and
  **one fee on the whole payment** (bank $3.00 flat; card 3% of the
  subtotal). The intent's `charge_ids` carry only the real ids.
- The answer adds `payAhead: { offered: number[], months: number | null,
  cents: number, lines: { title, fundId, periodStart, periodEnd, cents }[] }`:
  `offered` lists the choices that would make at least one month.
- Pay ahead pays in full: with `aheadMonths`, `amountCents` is refused (400
  `ahead_in_full`). Only for the payer's own dues: a representative's
  `aheadMonths` is 403 (D-4: one payer per payment, and the owner's
  schedules are the owner's).
- **The sheet:** under the bills, a grouped list **"Pay ahead"** with one
  row of choices (44 px each): **Off · 3 months · 6 months · 12 months**,
  shown only when `offered` is not empty. A choice adds one line
  "Dues paid ahead · January–March" with its amount under the bills; "Pay a
  different amount" is hidden while one is chosen. The summary keeps one
  fee line and one total ("Bills" becomes "Bills and dues ahead"). The done
  state lists the months as one line.

#### 2.9.4 Limits (D-93)

Pay ahead is offered and accepted only when all hold; otherwise `offered` is
empty and `aheadMonths` is refused (`nothing_ahead`, 422):

- The schedule is `active`, its fund open; never a month past its
  `end_date` (`periodsFor` stops there) or before its start.
- QuickBooks does not lead (`readPayContext` already refuses, 409).
- The community collects online (`requireModule(payments)`: not at the
  Records level; a connected account: 409 `not_collecting`). Not the demo.
- Recurring dues only: schedule charges (`monthly_dues`). Never an
  assessment, a fee or a manual charge.
- No month already posted for the unit (any member), and none in a
  pay-ahead payment still clearing.

#### 2.9.5 What these charges never get (D-95)

- **No late fee and no interest:** they post paid. The worker's late-fee
  pass and 4.9's interest only touch open charges past their day.
- **No "new bill" notice:** they carry `metadata.paid_ahead`; 2.5's
  `posted-notices.ts` skips any charge with it (2.5 builds the notice; this
  is its rule).
- **Autopay skips them:** they are paid, and `planAutopay` takes only open
  charges. While the payment clears, a month the worker posts in the window
  reads as **on its way** (below), so autopay and late fees leave it.

#### 2.9.6 While a bank payment clears (D-91)

The pending transaction carries the `ahead_*` keys. `chargesOnTheirWay(txs,
charges)` (pending-payments.ts) now also counts a charge whose
`schedule:unit:period:member` matches a month of a pending pay-ahead, so the
worker's autopay and late fees, `my-charges` and the quote treat it as on its
way. A second pay-ahead quote leaves those months out. The balance lines'
"On its way" does **not** count the `ahead_cents` part
(`ownerBalanceFromRows`): those months are not posted yet, so counting the
money would show a credit that will not exist once they post.

#### 2.9.7 When the board changes the dues later (D-94)

Months already paid stay paid at the amount paid: their charges exist, the
worker finds their keys and makes no new charge for them. Billing the
difference is the board's call: a charge posted by staff (Charges › New),
nothing automatic. A dues cut is the same: a credit or refund by the board.
The schedule screen will say so in 4.x; here the spec records the rule.

#### 2.9.8 Refunds and returns (D-96)

A pay-ahead payment refunded (in-app by line, or from Stripe's dashboard) or
returned by the bank after it succeeded is taken back like any payment
(`takeBack` → `reverseTransaction`): the allocation rows are reversed and the
months' charges **stay, unpaid**, due on their own days. They are the
owner's real dues, the ones the worker would have posted, so the books stay
whole; they are then ordinary charges (reminders, late fees, autopay on
their day). A refund of one month is a refund by line. The returned-payment
fee follows its own rule (§10 item 6).

#### 2.9.9 The checks (D-97)

- **Books check:** no new rule. The charges are ordinary schedule charges
  with allocations, so rules 1–10 cover them (each fund's money equals its
  allocations; a paid charge's allocations equal its amount).
- **Balance lines:** a booked pay-ahead adds the months to "Posted" and the
  same amount to what was paid, so "Left to pay" does not move and no
  credit appears; `notYetDueCents` does not include them (paid). While it
  clears, §2.9.6.

#### 2.9.10 Tests (2.8)

- `tests/shared/billing-pay-ahead.test.ts`: the window; twelve months of two
  schedules make 24 charges by fund at the worker's amounts and keys; end
  date stops; a posted month and a clearing month are left out; a paused
  schedule and a closed fund make none; metadata round trip over several
  chunks; the worker's `chargesDueForPeriod` over the made charges makes
  none of them again.
- `tests/shared/billing-quote.test.ts` (or the pay-ahead file): one fee on a
  12-month bank quote.
- `tests/server/stripe-webhook-pay-ahead.test.ts` (new, replay): a 12-month
  bank payment processing → nothing posted, the months on their way;
  succeeded → 24 charges paid in full by fund, one $3.00 fee, delivered
  twice; failed while clearing → nothing; returned after success → the
  charges stay unpaid, nothing allocated; `planAutopay` and `lateFeesToApply`
  skip the paid months; the books check over the rows is green.

---

## 3. Saved methods, wallets, the fee choice (packages 2.2a and 2.2b)

### 3.1 One kind of charge for owners: direct charges on the connected account (D-1)

Today the sheet makes **destination** charges from the platform while saved
methods and autopay live on the **connected** account (a payment method can
only be reused by the account it was saved to). So "Use this next time" on a
destination charge could never feed autopay, and a method saved for autopay
could never pay on the sheet. 2.2a moves the owner's dues payments to
**direct charges on the connected account**, as autopay already is:

- `paymentintent.post.ts` dues path: create (or update) the intent with
  `{ stripeAccount: org.stripe_connect_account_id }`, no `transfer_data`,
  `application_fee_amount = directChargeApplicationFeeCents(quote)` (the same
  association net and platform share as today: spec-payments-exact §1.4).
  The metadata is unchanged. The quote's `applicationFeeCents` stays the
  destination-charge figure; the route uses the direct one.
- No active connected account (`stripe_connect_account_id` empty or
  `connect_charges_enabled` false) → **409 `not_collecting`**, "Your
  community is not set up to take payments online yet." No platform-charge
  fallback for dues (D-2).
- The answer adds `connectAccountId`; `PaymentStripeCard` loads Stripe.js
  with `loadStripe(key, { stripeAccount })`.
- Webhook: direct-charge events arrive on the Connect endpoint with
  `event.account`; booking, fees (`stripe_fee` from the connected account's
  balance transaction, already done for autopay at `webhook.post.ts:872-880`),
  pending, failure, return and dispute handling must accept either source.
  Replay tests for each with `account` set. Also `charge.refunded` with
  `account` (a dashboard refund of an owner payment arrives there under D-1;
  added from spec-payments-desk §16 item 1).
- `stripe_fee` stores Stripe's cost alone: sum the balance transaction's
  `fee_details` of type `stripe_fee` (and `tax`), not its whole `fee`, which on
  a direct charge includes the application fee. A one-off script restates the
  existing test rows (spec-payments-desk D-40; 2.2a owns it, else 4.8 first).
- Books check rule 8 already caps `platform_fee` by `max(convenience_fee,
  absorbed_fee, stripe_fee)`; no change. Phase 6 routing reads the connected
  balance, which both kinds feed (R2 item 2).
- The member's **connected customer**: one per member per connected account.
  Extract `ensureConnectedCustomer(stripe, org, member)` from
  `setup-intent.post.ts` into `core/server/utils/connected-customer.ts`: the
  `payment_methods` row that remembers it, else a Stripe customer search on
  the connected account by `metadata['member_id']` and
  `metadata['organization_id']`, else create. `setup-intent` uses it too.

### 3.2 Saving a method ("Use this next time")

- The sheet's new-method form carries an `AppSwitch` **"Use this next time"**,
  **on** by default (plan). On → the intent is created with `customer` and
  `setup_future_usage: 'off_session'` (so autopay can use it later; for bank
  the Payment Element collects the mandate). Off → no customer, nothing saved.
- The webhook, on `payment_intent.succeeded` **or** `processing` with
  `setup_future_usage` and a `payment_method`, upserts `payment_methods`
  (keyed by `stripe_payment_method_id`; `organization`, `member`,
  `stripe_customer_id`, `type`, `last4`, `brand` = card brand or bank name,
  `status: active`, `is_autopay: false`, `sort` = next). Idempotent on the
  Stripe payment method id. One write: no author is shown on a method.
- At most **5** active methods per member; a sixth save disables the oldest
  unused (not the autopay one).
- A representative saves to **their own** customer; managed owners' saved
  methods are never listed to them.

### 3.3 Paying with a saved method

- Quote: `options[].savedMethodId` = our `payment_methods.id`. The route reads
  the row (member, org, `status = active`), retrieves the Stripe payment
  method on the connected account, and prices with its real `type` and
  `card.funding` — no trust in the browser (closes the 1.9 listing for saved
  methods).
- Intent: `paymentintent` with `savedMethodId` creates the intent with
  `customer`, `payment_method`, `confirm: true`, `return_url`, and for bank
  the saved mandate (`mandate` from the method's last use, else
  `mandate_data` with the customer-acceptance the Payment Element recorded —
  2.2a reads Stripe's docs and picks; a saved `us_bank_account` method
  confirmed on-session needs either). Answer: `{ status, clientSecret }`.
  `succeeded` / `processing` → done; `requires_action` (3DS) → the sheet calls
  `stripe.handleNextAction({ clientSecret })`, then shows the result.
- **New card, unknown funding until confirm** (D-A stays): the webhook, on
  `charge.succeeded`, reads `payment_method_details.card.funding`; when it is
  `debit` or `prepaid` and the transaction carries a `convenience_fee`, it
  writes `metadata.fee_on_debit = "1"` on the transaction and tells the
  treasurer ("A card fee was charged on a debit card: refund $19.50 to …").
  Nothing is refunded without a person (plan §3 rule 8). Books check gains
  **rule 9**: no succeeded transaction with `fee_on_debit` left unrefunded
  for more than 7 days.

### 3.4 Wallets: Apple Pay and Google Pay (R2 item 5)

- On direct charges the domain must be registered **on each connected
  account** (`POST /v1/payment_method_domains` with `Stripe-Account`). Every
  host the pay sheet is served on: the app host and each community's own
  subdomain or custom domain.
- 2.2a adds `core/server/utils/wallet-domains.ts` `registerWalletDomains(stripe,
  accountId, hosts)` (idempotent: list, create the missing ones), called when
  `account.updated` first reports `charges_enabled` and when a community adds
  a domain; and `scripts/register-wallet-domains.ts` (dry run by default,
  `--apply`, **test mode only**: refuses a live key) for the existing test
  accounts.
- The sheet shows the **Express Checkout Element** (Apple Pay / Google Pay
  buttons) above the methods, only when Stripe says a wallet is available
  (`ready` event's `availablePaymentMethods`). A wallet is a card: priced as
  card (3%), re-priced by its funding before confirm (D-A; the Express
  Checkout Element supports `paymentMethodCreation: 'manual'`). The wallet's
  sheet shows the fee as its own line item ("Card fee").
- Test mode: Google Pay is walked in Chrome with a test card; Apple Pay is
  checked by the domain's `apple_pay.status = active` only (it needs a real
  device and card). (D-6)

### 3.5 The "Pay with" block (2.2b replaces §2.4 item 4)

`AppGroupedList` "Pay with", radio rows, **bank first**, then cards, then the
wallets' Express Checkout Element (when available), then "Add a bank account"
and "Add a card" (each opens the Payment Element in place for that method,
with "Use this next time"):

- Saved bank: "Chase ••6789", meta "Bank · $3.00 fee · Lowest fee".
- Saved card: "Visa ••4242", meta "Card · $19.50 fee" (the quote for that
  card: a debit card says "No fee on this card").
- The community absorbs: every row's meta says "No fee".
- The last method used is pre-selected (the most recent `payment_methods`
  row by `date_updated`, set on each use); none saved → "Add a bank account"
  pre-selected.
- ACH is the cheapest **online** choice, not a free one: §10 item 2 puts $3.00
  on a bank payment. "Lowest fee" marks it; the free way is "Other ways to
  pay" (the community's cheque instructions). (D-5)

With a saved method selected there is no Element on screen: the sheet is the
bills, the method row and **Pay $653.00** — the plan §9 target of two taps
(the page's Pay, then the sheet's Pay).

**Manage saved methods**: on the page's right column at the desk and as
"Saved payment methods" in the page's ⋯ on a phone, a sheet listing the
methods with ⋯ per row: "Remove" (confirm: "Remove Visa ••4242? Autopay
does not use it." / "Autopay uses this account. Turn autopay off or choose
another method first." — refused while it is the autopay method). Removing
detaches the method on Stripe and sets `status: disabled`. Routes:
`GET /api/org/money/my-methods` → `{ methods: Array<{ id, type, last4, brand,
isAutopay, lastUsedAt }> }`; `DELETE /api/org/money/my-methods/[id]`.

### 3.6 Microdeposits (closes the 1.9 listing)

A bank entered by hand (no instant verification) comes back from confirm as
`requires_action` with `next_action.type = 'verify_with_microdeposits'`. The
sheet shows, instead of an error: "Check your bank in 1–2 business days for
a small deposit from Stripe. We'll email you a link to finish." with **Open
Verification Page** (`next_action.verify_with_microdeposits.hosted_verification_url`,
new tab) and **Done**. The bills stay unpaid until it is verified and paid;
the webhook's `processing` then marks them on their way. The email: 2.5's
`payment_verify_bank` notice (essential).

### 3.7 The Stripe Element in light and dark

`StripeCard.vue` builds `appearance` from the theme at mount: `theme: 'stripe'`
or `'night'` (from `html.dark`), `variables` from computed
`--theme-text-primary`, `--theme-bg-primary`, `--theme-border-primary`,
`--primary`, `--destructive`, the radius 8 px, the app font. It re-mounts the
Element when the theme flips while open. The red error box becomes the
one-line warning pattern (`text-destructive`, its fix as a link). No literal
colour stays in either file.

### 3.8 Tests (2.2a, 2.2b)

- `tests/server/paymentintent*.test.ts`: dues intent is direct
  (`stripeAccount` set, no `transfer_data`, application fee =
  `directChargeApplicationFeeCents`); no connected account → 409
  `not_collecting`; saved method of another member → 404; saved method
  confirmed server-side; save on → `customer` + `setup_future_usage`.
- `tests/server/connected-customer.test.ts` (new): row, then search, then
  create; never a second customer for one member.
- `tests/server/stripe-webhook-replay.test.ts`: each event with `account`
  (succeeded, processing, failed, ACH return as dispute, dispute closed);
  method saved once on succeeded replayed twice; `fee_on_debit` written and
  treasurer told.
- `tests/shared/books-check.test.ts`: rule 9, a seeded bad row.
- `tests/server/wallet-domains.test.ts` (new): registers missing hosts only;
  the script refuses a live key.
- `tests/server/my-methods.test.ts` (new): own only; the autopay method can't
  be removed; detach called.
- `tests/components/pay-sheet.test.ts`: bank first; fee per row from
  `options`; saved method → no Element, Pay is the second tap; "Use this next
  time" on by default; microdeposit state; dark appearance passes `night`.
- **Done when** (plan): on the test community, a second payment with the
  method saved by the first takes two taps (page Pay, sheet Pay), by bank and
  by card; Google Pay pays in Chrome test mode; `check:books` green.

---

## 4. Autopay on the owner's screen (package 2.3)

### 4.1 Who sees it

Owners (and tenants who are billed) with at least one charge in the last 12
months or an active `payment_schedules` row naming them; never in the demo,
while QuickBooks leads, or to a representative for a managed owner (the owner
signs the authorization). (D-8)

### 4.2 Route

`GET /api/org/money/autopay?orgId=` (own member only) →

```ts
{
  eligible: boolean;
  on: boolean;
  method: { id: string; type: "card" | "us_bank_account"; label: string } | null;  // "Chase ••6789"
  scope: "dues" | "all";
  ceilingCents: number | null;
  authorizedAt: string | null;
  authorizationText: string | null;
  next: { runOn: string; subtotalCents: number; feeCents: number; totalCents: number; chargeIds: string[] } | null;
  held: "over_ceiling" | "waiting_notice" | null;    // why the next run is not as shown
  lastRun: { date: string; status: "succeeded" | "processing" | "failed"; totalCents: number } | null;
}
```

`next` comes from a pure `nextAutopayRun(methods, charges, history, today,
quoteFor)` added to `core/shared/billing/autopay.ts`: the earliest due day ≥
today among open in-scope charges, its charges, priced through `quote()` with
the method's type and funding; with no such charge, the next occurrence of
the member's active schedules in scope (amount from the schedule; "about"
in the copy). `lastRun` from the worker's history (Stripe PaymentIntent search
by `metadata.autopay=true` and the member, as the worker reads it).

`POST /api/org/money/autopay` `{ orgId, methodId, scope, ceilingCents? }`:
turns autopay on with a saved method (no new SetupIntent): checks the method
is the member's, active, on this account; writes `is_autopay` (and clears it
on the member's other methods), `autopay_scope`, `autopay_ceiling`,
`autopay_authorized_at`, `autopay_authorization_text` (from
`autopayAuthorizationText`), the authorization record (§4.7), and emails the
copy (the existing `emailAuthorizationCopy`, moved to
`core/server/utils/autopay-authorization.ts`). A new method is added first
through the sheet's Element (the setup-intent route, unchanged) and then
turned on with this route.

`DELETE /api/org/money/autopay?orgId=`: `is_autopay = false` on the member's
methods, the authorization record ended (§4.7), the owner emailed "Autopay
is off" (essential: they should know a debit will not happen). Money writes:
role check (own member), `requireModule`, `requireNoAccountingLead`.

### 4.3 The card (page)

Off: grouped list "Autopay", row "Off", meta "Pay your dues on their due date
without thinking about it.", **Set Up Autopay** (T2 outline).

On: grouped fields —
- "Pays with" — "Chase ••6789"
- "Pays" — "Monthly dues and their late fees" / "Everything you owe"
- "Monthly limit" — "$500.00" / "No limit"
- "Next payment" — "Jan 1 · $403.00" (subtotal + fee; "about $403.00" when
  from a schedule); held: "Waiting: we'll email you the new amount 10 days
  before it's charged" / "Over your $500.00 monthly limit: not charged"
- "Last payment" — "Dec 1 · $403.00 · Received" (or "On its way", "Failed —
  we'll try again Dec 4")
- a row **Change** (opens the sheet on the current settings) and a row
  **Turn Off Autopay** (`text-destructive`). Turn off is one tap: the card
  shows "Autopay is off" at once with a 6 s **Undo** toast; the DELETE is sent
  when the toast ends (late commit, the app's undo pattern). (D-9)

### 4.4 The sheet (`PaymentAutopaySheet`, new, `app/components/Payment/AutopaySheet.vue`)

`AppBottomSheet`, large detent, title "Autopay". Three groups and the
agreement:

1. **Pay with** — the member's saved methods (bank first) and "Add a bank
   account" / "Add a card" (the Payment Element in a SetupIntent, as
   setup-intent's step 1/2). Fee meta per row as in §3.5.
2. **What it pays** — radio rows "Monthly dues and their late fees" (default)
   and "Everything, including assessments".
3. **Monthly limit** — `AppSwitch` "Set a monthly limit", then `AppInput`
   ("$", `inputmode="decimal"`); help "If autopay in a month would pass this,
   nothing is charged and we tell you."
4. **What you agree to** — the exact `autopayAuthorizationText` for the
   choices, live, in `t-text-secondary`, and "We'll email you a copy."
5. Primary **Turn On Autopay** (the authentication of the writing, Reg E
   1005.10(b)). Success → toast "Autopay is on. We emailed you a copy." and
   the card shows the on state.

### 4.5 The one-time offer after a payment

In the pay sheet's done state, below the receipt lines, when the member is
eligible, autopay is off, the payer is "self" and the offer was not dismissed:
a grouped block "Pay automatically next time?", meta "We'll charge Chase
••6789 on each due date. You can turn it off any time.", **Turn On Autopay**
(opens the autopay sheet nested, method pre-selected to the one just used and
saved) and **Not Now**. Shown once: dismissal and success are remembered in
`localStorage` key `autopay-offer:<orgId>:<memberId>` (D-10). Plan §9 target:
two taps (Turn On Autopay, then the sheet's Turn On Autopay).

### 4.6 Fixes on the autopay path (2.3)

- `autopayAuthorizationText`: the ceiling sentence becomes "If autopay in a
  calendar month would be more than $X, {org} will not charge it and will tell
  me." (the ceiling is a monthly total since 1.9). Text version stored with
  the record.
- `planAutopay`'s "amount changed" (10-day notice) compares the **fee-inclusive
  total** of the run with the previous run's total, not subtotals (1.9 listed).
  The worker passes the priced total; `AutopayAttempt.amountCents` is the
  total already. Tests for a fee change alone triggering a notice.
- Every run, sign-up and turn-off shows in **My account** (§5) as an
  information line ("Autopay turned on · Chase ••6789 · Monthly dues"),
  from the authorization records and the runs (transactions with
  `metadata.autopay = "true"`).

### 4.7 The authorization record (schema, D-7)

Reg E 1005.13 asks the association to keep evidence of compliance for two
years; turning autopay off and on again today overwrites the only copy
(`payment_methods.autopay_authorization_text`). 2.3 writes the script
`scripts/add-autopay-authorizations.ts` (idempotent, dry run default,
`--apply`), **stop for Peter to apply**:

New collection `autopay_authorizations` (no Directus policy; server token
only; joins `core/shared/export/collections.ts`):

| Field | Type | Meaning |
|---|---|---|
| `id` | uuid | |
| `organization` | M2O `hoa_organizations`, required | |
| `member` | M2O `hoa_members`, required | the owner who agreed |
| `payment_method` | M2O `payment_methods` | the method at sign-up |
| `method_label` | string | "Chase bank account ending 6789" (survives a removed method) |
| `scope` | string `dues` / `all` | |
| `ceiling` | decimal(10,2), null | monthly |
| `text` | text | the exact words agreed |
| `text_version` | string | "2" from 2.3 |
| `authorized_at` | timestamp | |
| `ended_at` | timestamp, null | |
| `ended_by` | string `owner` / `method_removed` / `staff` / `member_left`, null | |
| `livemode` | boolean | as `payment_transactions` |

`payment_methods.is_autopay` and its fields stay the live state the worker
reads (no worker change). Reads that name the collection are gated
(`AUTOPAY_AUTHORIZATIONS=1` until the apply, then the gate goes, as
`PAYMENT_FEE_FIELDS` did). Hand-written types; `pnpm generate:types` matches
after the apply. If Peter declines the collection, 2.3 builds without it and
My account shows only the current authorization.

### 4.8 Tests (2.3)

- `tests/shared/billing-autopay.test.ts`: `nextAutopayRun` (charge due later
  this month, none due → schedule, scope dues skips an assessment, over the
  monthly ceiling → held, a notice wait → held); the total-not-subtotal
  notice.
- `tests/shared/autopay-authorization.test.ts`: monthly ceiling wording.
- `tests/server/autopay-route.test.ts` (new): eligible rules; on with a saved
  method writes the method fields, one record, the email; another member's
  method 404; off ends the record and emails; demo and QuickBooks refused;
  read count one batch.
- `tests/components/autopay-card.test.ts` (new): off/on states, Turn Off then
  Undo sends no DELETE, Turn Off then 6 s sends one; the offer shows once.
- **Done when** (plan): on the test community, sign up from the offer after a
  payment, run the worker in test mode on the due day (`--apply`, test key)
  and see the run on the card and in My account, turn off; the authorization
  email and the 3-day reminder arrive in the test inbox.

---

## 5. My account (package 2.4)

### 5.1 Route

`GET /api/org/money/my-account?orgId=&year=&unitId=&fundId=&payer=` (own
household; a representative may pass `payer=<managed owner member id>` and
gets only the managed unit's lines, as `managed.ts` allows) →

```ts
{
  year: number;                                // default: this year
  years: number[];                             // years with any line, newest first
  units: Array<{ id: string; label: string }>; // filter choices (≥ 2 → shown)
  funds: Array<{ id: string; name: string }>;  // filter choices (≥ 2 → shown)
  openingCents: number;                        // owed on Jan 1 (or the filter's)
  lines: Array<{
    date: string;
    kind: "charge" | "payment" | "credit" | "credit_applied" | "refund" | "fee" | "waived" | "autopay";
    label: string;                             // "December dues · Reserve savings", "Payment · Chase ••6789", "Late fee waived"
    unitLabel: string | null;
    fundName: string;
    amountCents: number;                       // + owed, − paid; 0 for fee and autopay lines
    feeCents?: number;                         // fee lines
    balanceCents: number;                      // running, after this line
    chargeId: string | null;
    transactionId: string | null;              // payment lines → receipt
    status?: "on_its_way" | "returned";        // pending and returned payments
  }>;
  closingCents: number;
  creditCents: number;
  byFund: Array<{ fundId: string; name: string; owedCents: number }>;
}
```

Built by `buildStatement` (one builder: the ledger, the statement PDF and the
books check's rule 3 cannot drift — plan §8 "three numbers agree"), with two
additions to `core/shared/receivables/statement.ts`:

- `waivers?: Array<{ chargeId, amount, date }>` (approved `money_approvals`
  of kind `waive` for the household's charges): the charge line shows its
  original amount (current + waived) and a `waived` line subtracts it on the
  approval's day. The closing is unchanged. The statement PDF gets the same
  lines (`KIND_LABEL.waived = "Waived"`).
- `pending?: Array<{ transactionId, date, amount, chargeIds }>`: a bank
  payment on its way is a line with `status: "on_its_way"` and
  `amountCents: 0` (it does not move the balance until it succeeds: D-D).

Autopay lines (`autopay`, 0 cents) come from the authorization records (§4.7)
and are added by the route, not the builder. Filters apply after the build
(fund and unit filter lines and `byFund`; the opening and running balance are
recomputed over the filtered lines so a fund's ledger closes on that fund's
`owedCents`). One batched read: the statement's specs plus waivers, pending
transactions and authorization records.

Module: `payments` (not `receivables`, so an owner always has it while their
community takes payments).

### 5.2 The page `/[slug]/payments/account`

`AppPageHeader` title "My account", `facts` "Balance $650.00 · $40.00 credit",
`more`: "Statement for a Period…", "Year-End Statement <year>" (when a past
year exists). Back to Payments.

- Filters: one **Filter** button (a sheet: Year, Unit when ≥ 2, Fund when
  ≥ 2); applied filters as chips (ux-standards "Shapes").
- Lines: `AppGroupedList` grouped by month (`groupByMonth`), newest first; a
  row: label, meta "Dec 1 · Unit 4B" (unit only when ≥ 2), amount right
  ("+$400.00" owed in `t-text-primary`, "−$403.00" paid in `text-success`,
  fee "$3.00 fee" in `t-text-muted`), the running balance under the amount
  in `t-text-muted`. A charge row → `/payments/[chargeId]`; a payment row →
  the receipt (§5.3); on its way: `AppStatusDot` info "On its way".
- Foot: "Opening balance Jan 1 $0.00" and "Balance $650.00" as grouped fields.
- Desk: the same list as `AppDataTable` (Date, What, Unit, Fund, Amount,
  Balance), sortable by date only (a running balance has one order).
- Empty: `AppEmptyState` "Nothing in <year>", "Charges and payments for this
  year will show here."; loading: six skeleton rows; error: "Your account
  could not be loaded." with Try Again.

### 5.3 Receipt PDF (server-made)

`GET /api/org/money/receipts/[transactionId].pdf?orgId=` → `application/pdf`
(`Content-Disposition: inline; filename="receipt-<community>-<yyyy-mm-dd>.pdf"`).
Own transactions (member or `paid_by`), or a managed owner's for their
representative; succeeded or pending (a pending receipt says "On its way —
not yet received"); failed → 404.

Pure `core/shared/reporting/receipt-pdf.ts` `buildReceiptDoc(input)` → a doc
model; `core/server/utils/money-pdf.ts` `renderMoneyPdf(doc)` draws it with
jsPDF (lazy import, the look of `register-pdf.ts`, letter portrait). Content:
the community's name and address; "Receipt"; receipt number (`R-` + the first
8 of the transaction id, upper case); date paid; paid by (and "for Jane
Smith" when a representative paid); method ("Visa ending 4242", "Chase bank
account ending 6789", "Cheque 1042"); a table of lines (unit when ≥ 2, what,
fund, amount); "Processing fee $3.00" as its own line; total; "Covered by
your credit $40.00" when credit was applied the same day; the
`TEST_MODE_NOTICE` band in test mode. Linked from: the pay sheet's done state
(View Receipt), history rows, My account payment rows, `/payments/[id]`'s
payments, the "Payment received" notice (2.5).

### 5.4 Statements

- **Statement for a period**: a sheet with From / To (`DateInput`), Unit and
  Fund (when ≥ 2), **Download Statement**: the existing browser-drawn PDF
  (`useStatementPdf`), now through `my-account`'s lines so waivers and
  pending appear. (D-11: stays browser-drawn this phase.)
- **Year-end statement**: server-made, same renderer as the receipt:
  `GET /api/org/money/statements/year-end.pdf?orgId=&year=` — the year's
  lines, a table per fund, and a summary "Paid in <year>" per fund and in
  total (owners who rent out ask for it at tax time), fees paid as their own
  total, opening and closing. Offered for any past year with lines; from
  January 1 a row on My account "Your <year> year-end statement is ready".

### 5.5 Books check

`core/shared/money/books-check.ts` rule 3 already compares the statement's
closing with aging per household. 2.4 adds **rule 10**: per household,
`my-account`'s closing (all units, all funds, this year to today) equals the
statement's closing for the same household and period (both from
`buildStatement`, but the route adds waivers and pending: this proves they
leave the closing alone).

### 5.6 Tests (2.4)

- `tests/shared/receivables-statement.test.ts`: waiver lines (partial, full,
  waived after a partial payment) leave the closing unchanged; a pending line
  moves nothing; a returned payment.
- `tests/server/my-account-route.test.ts` (new): own only; representative
  only the managed unit; filters recompute opening and running balance; one
  batch.
- `tests/shared/receipt-pdf.test.ts` (new): the doc model for card, bank,
  cheque, representative, credit applied, test mode.
- `tests/server/receipt-route.test.ts` (new): another member's transaction
  403; failed 404; returns a PDF buffer (`%PDF-`).
- `tests/shared/books-check.test.ts`: rule 10 with a seeded mismatch.
- `tests/components/my-account.test.ts` (new): months, filters as chips,
  empty and error states.
- **Done when** (plan): for the test owner (two units), My account's closing
  for this year equals the statement PDF's closing and `check:books` rules 3
  and 10, the receipt PDF of the 2.1 payment shows three lines and the fee,
  and the year-end statement for the prior year downloads.

### 5.7 Interest and collection-cost lines on the owner's screens (2.0b, D-65)

From 4.9 a community may charge interest (plan Decided 12): the worker posts
it as its own charges, `request_type: interest`, and staff enter collection
costs and attorney's fees as `request_type: collection_cost` (names from the
plan's 4.9 row). Phase 2 builds the display rules now, keyed on
`chargeKindOf` (§2.8.1), so the owner's screens need no change when 4.9
lands. Owner words join §1 rule 2: **"Interest"**, **"Collection costs"**.

#### 5.7.1 How each screen shows them

| Screen | `interest` | `collection_cost` |
|---|---|---|
| Bills (§2.1), orders that do not pin | A line in the bill of the charge it is on (the charge it accrues on is named in its metadata, 4.9's field; with none, the bill of its due day): label "Interest on December dues" | A line in the bill of its due day: label = its title ("Attorney's fees, letter of Nov 3"), else "Collection costs" |
| Bills, a pinning order (§2.8.5) | In the "Interest and fees" group, first | Same group, after late fees |
| Pay sheet line meta | "18% a year · through Dec 12" (rate and the day it runs to; rate from 4.0b's org fields, §14) | none |
| My account (§5.1) | `kind: "charge"`, `chargeKind: "interest"`, label "Interest · December dues", fund as posted (Operating unless 4.9 says otherwise) | `kind: "charge"`, `chargeKind: "collection_cost"`, label its title |
| Statement PDF, receipt, year-end | Same labels; the year-end summary adds "Interest paid" and "Collection costs paid" totals beside "Fees paid" when non-zero (owners ask for them at tax time) | |
| Notices (§6) | Interest posted by the worker joins that run's `payment_posted` notice for the bill it sits in; a run that posts **only** interest sends no notice (monthly noise; it shows on the next bill, the page and My account) | A collection cost is posted by staff: it sends its own `payment_posted` notice like any manual charge |
| Three balance lines (§5A) | Posted interest is in "Posted balance"; interest accrued since the last post is **not** (§5.7.2) | In "Posted balance" |

`my-account`'s line type gains `chargeKind?: ChargeKind` (charge lines only);
the filter sheet gets no new filter.

#### 5.7.2 Interest brought up to the day in the quote

4.9 brings interest up to the day in every quote, so a payoff figure is exact.
The owner's side needs only this from it (4.9 decides how):

- The quote may carry interest **not yet posted** as a `QuoteLine` with
  `kind: "interest"`, `throughDay` (the day it runs to) and, for an accrual
  that is not yet a charge, `chargeId: null` and `accrued: true`. The sheet
  shows it as "Interest through today" in the pinned group or the bill, and
  the total includes it.
- Booking needs a charge to allocate to: assumed 4.9 **posts the accrual as
  an `interest` charge when the intent is made** (inside `paymentintent`,
  before `planPayment`), so the webhook books it like any line. If 4.9 picks
  another way, §2.8.2's "preview equals booking" test is the contract it must
  pass.
- The three balance lines show posted interest only; when the community
  charges interest and something accrues, one muted note under them says
  "Interest since Dec 1: $3.21. It is added when you pay or at month end."
  (from the same quote function with no ticks: `accruedInterestCents`).

#### 5.7.3 Tests

- `tests/shared/billing-bills.test.ts`: an `interest` line joins the bill of
  its charge; a `collection_cost` its due day's bill; with a test pinning
  order both move to the group.
- `tests/shared/receivables-statement.test.ts`: interest and cost lines are
  charges like any other (closing unchanged); `chargeKind` set.
- `tests/shared/posted-notices.test.ts` (2.5): a run posting only interest
  sends nothing; interest with dues joins the dues notice.
- `tests/components/pay-sheet.test.ts`: an `accrued` quote line reads
  "Interest through today" and is in the total.

---

## 5A. Three balance lines (package 2.7, D-62 to D-64)

Plan §13 F. The owner's balance is three lines, not one number: **what is
posted**, **payments on their way**, and **money received but not yet
applied**, then what is left to pay. While QuickBooks leads, the first line
says "as of" the last good sync. The payments page, My account, the
statement and Ask the HOA all read **one** source, so the three numbers are
the same wherever the owner looks.

### 5A.1 The pure model

`core/shared/money/owner-balance.ts` (Vitest):

```ts
export interface OwnerBalance {
  postedCents: number;          // every posted open charge still owes, due or not (before credit)
  onItsWayCents: number;        // bank payments still clearing (dues part only; never the fee)
  unappliedCents: number;       // received, not yet put toward a charge (held credit)
  leftCents: number;            // max(0, posted − onItsWay − unapplied)
  creditAfterCents: number;     // max(0, onItsWay + unapplied − posted): credit once all clears
  notYetDueCents: number;       // the part of posted due after today (said, not subtracted)
  accruedInterestCents: number; // §5.7.2; 0 before 4.9 or when the community charges none
  asOf:
    | { source: "app"; day: string }                                   // today, community calendar
    | { source: "quickbooks"; at: string; day: string; stale: boolean } // cdc_since
    | { source: "quickbooks_loading" };                                // link live, no good sync yet
}

export function ownerBalance(input: {
  statement: Statement;           // buildStatement over all time to the last charge's day, this household
  notYetDueCents: number;
  pending: Array<{ amountCents: number; feeCents: number }>;   // pending transactions
  quickbooks: { leads: boolean; cdcSince: string | null; status: string | null } | null;
  today: string;                  // community calendar day
  now: string;                    // ISO, for staleness
  accruedInterestCents?: number;
}): OwnerBalance;
```

Rules:

1. **Posted** = `statement.closing + statement.creditCents`, with the
   statement built to the last charge's day, so a charge already posted but
   due later is in it, and a payment made early on it is not read as credit
   (the statement's closing is net of held credit; adding it back gives what
   the charges still owe). So the posted line and the statement cannot drift
   (D-62). `notYetDueCents` says how much of it falls due after today.
2. **On its way** = Σ over `pending` of `amountCents − feeCents` (the
   transaction's `amount` less its `convenience_fee`): the part that will
   pay charges. A pending payment moves nothing until it succeeds (D-D).
3. **Received, not yet applied** = `statement.creditCents` (while
   QuickBooks leads, the mirror's unapplied payments only, by `creditRowsFor`,
   as today).
4. **Left to pay** = `max(0, posted − onItsWay − unapplied)`; when the
   payments outrun the charges, `creditAfterCents` says by how much.
5. While QuickBooks leads: on its way is always 0 (nothing is paid online);
   the charges counted are `countsInBalance`'s; `asOf` is `quickbooks` with
   `at = cdc_since`, `day` its community-calendar day, `stale` when it is more
   than 48 hours before `now`; a live link with no `cdc_since` yet (backfill)
   is `quickbooks_loading` and the posted line reads "Loading from
   QuickBooks" with no figure (D-63). `last_run_at` is never used: it is
   stamped after failed runs too.
6. Whole cents throughout; every input already passed `cents()`.

### 5A.2 One server reader and one route

`core/server/utils/owner-balance.ts`:

```ts
export async function readOwnerBalance(input: {
  orgId: string; memberId: string; today: string; now: string;
  /** For a representative's managed owner: only the managed unit (managed.ts). */
  unitIds?: string[] | null;
}): Promise<OwnerBalance>;
```

One batched read (`readBatchWithLead`, which already answers "QuickBooks
leads"): the household's charges and allocation rows (the statement route's
specs), pending `payment_transactions` of the member (`status = pending`,
`amount`, `convenience_fee`), and, only when it leads, the link's
`cdc_since` and `status` (`quickbooks_links`, server token: owners have no
policy on it). Then `buildStatement` (from the first charge's day to today)
and `ownerBalance`. No second read per row. `ownerBalanceFromRows(rows,
…)` is the same path for a caller that already read the rows.

Route `GET /api/org/money/my-balance?orgId=&payer=` → `{ balance:
OwnerBalance }`. Guards: `requireMembership` → `requireModule(payments)`;
`payer` as in `my-account` (a representative's managed owner, only what
`managed.ts` allows). Not gated by `requireNoAccountingLead` (it is a read,
and the QuickBooks case is the point). Demo: answers from the demo data.

Callers, and nothing else computes a balance for an owner:

| Caller | How |
|---|---|
| Payments page (§2.3) | `my-charges` answers `balance` from `readOwnerBalance` in its own batch (the reader takes the already-read rows: `ownerBalanceFromRows`, the same pure path), so the page makes no extra request |
| My account (§5) | `my-account` answers `balance` (for today, unfiltered) beside its lines |
| Statement | `GET /api/org/receivables/statement` (owner path) and the period/year-end PDFs add `balance` when the period ends on or after today; a past period shows only "Balance on <day>" as now (on its way and unapplied have no meaning for a past day) |
| Ask the HOA | `readOwnerBalance` for the asker's own household (§5A.5) |

### 5A.3 The component

`app/components/Payment/BalanceLines.vue` (new), props `{ balance:
OwnerBalance; compact?: boolean }`. An `AppGroupedList` of grouped fields:

```
Posted balance                    $650.00
On its way                       −$403.00
Received, not yet applied         −$40.00
─────────────────────────────────────────
Left to pay                       $207.00
Includes $400.00 not yet due (Jan 1)           ← muted, only when > 0
Interest since Dec 1: $3.21. It is added …     ← muted, only when > 0 (§5.7.2)
```

- Every line shows, even at $0.00, so the three numbers are the same three
  everywhere (plan done-when). Amounts `tabular-nums`; minus lines in
  `t-text-secondary`, "Left to pay" in `t-text-primary` semibold.
- When payments outrun charges: "Left to pay $0.00" and a muted line "$153.00
  credit once your bank payment clears."
- QuickBooks leads: the first label is **"Posted as of Dec 11"** (time added
  when it is today: "Posted as of 3:40 PM today"); stale adds a warning line
  `text-warning` "QuickBooks hasn't updated since Dec 9. Your board's
  bookkeeper keeps it current."; loading: "Loading from QuickBooks" and the
  other lines show "—".
- Each figure opens its rows (plan §3 "every number opens its rows"): posted
  → My account; on its way → the pending payments in history; received, not
  yet applied → My account filtered to credit lines.
- Help on "Received, not yet applied" (info row, not hover): "Money we have
  from you that hasn't been put toward a bill yet. It is applied to your next
  bill." While QuickBooks leads: "Payments QuickBooks hasn't applied to a bill
  yet."

Where it shows: the **payments page**, replacing §2.3 body item 4's meta
line: a "Your balance" group (the component, `compact`) with the "My account"
row under it; the header `facts` stay the bills' (due now · upcoming ·
credit), because they drive Pay. **My account**: at the top, above the
filters, for today (filters do not change it; the foot's filtered balance
stays), and its header `facts` become "Left to pay $207.00 · $403.00 on its
way" from the same object. At the desk, in the right column above Autopay.

### 5A.4 The statement

`statement-pdf.ts` (browser) and `money-pdf.ts` (server) draw the same three
lines and "Left to pay" in the statement's foot when `balance` is present,
with "as of" wording identical to the component (one `balanceLineLabels(b)`
in `owner-balance.ts` gives both the labels and the amounts, so screen and
PDF cannot word them differently).

### 5A.5 Ask the HOA answers from the same source (D-64)

- Pure `isOwnBalanceQuestion(question)` in `core/shared/ai/ask.ts`: true when
  the question names the asker ("my", "I", "me", "we", "our") **and** a money
  term ("balance", "owe", "due", "pay", "paid", "payment", "account",
  "credit", "dues"). "When is my payment due?", "How much do I owe?", "Did my
  payment go through?" → true; "What is the late fee?", "How are dues set?"
  → false.
- `ask.post.ts`: after the membership check and `requireFeature(ai_ask)`,
  **before** the wallet check: if the question is a balance question, the
  asker is a member with a household, and the payments module is on, the
  route answers **without the model**: `readOwnerBalance` for the asker's
  own household (never a managed owner's), and returns
  `{ answer, grounded: true, citations: [{ kind: "account", label: "My
  account", href: "/<slug>/payments/account" }], balance, credits: 0 }`.
  Nothing is charged, and it answers at zero credits (it costs nothing and is
  the owner's own record).
- `answer` is made by `balanceAnswer(balance, organizationName)` in
  `owner-balance.ts` from `balanceLineLabels`: "You have $207.00 left to
  pay: $650.00 posted, $403.00 on its way, and $40.00 received but not yet
  applied." While QuickBooks leads: "As of Dec 11 (QuickBooks' last update),
  …". Loading: "Your account is still loading from QuickBooks. Check My
  account later." A question that also asks something else gets the balance
  and "Ask your other question on its own."
- `AskTheHoa.vue` renders `balance` with `PaymentBalanceLines` under the
  sentence, and the citation as a link. No model prose ever states the
  figures, so the answer cannot disagree with the page.
- Not a member with a household (staff, a tenant with no charges), or the
  payments module off: falls through to today's answer path unchanged.

### 5A.6 States and wording

| State | Page and My account | Ask the HOA |
|---|---|---|
| Loading | Four skeleton rows | (the answer's own spinner) |
| Error | "Your balance could not be loaded." + Try Again | "Your balance could not be loaded right now. Open My account." |
| Nothing ever charged | The group is hidden (tenants as today) | "You have no charges with <community>." |
| All paid | Four lines, "Left to pay $0.00" | "You're all caught up: nothing left to pay." |
| Payment on its way | As drawn | Names the on-its-way amount |
| Credit after clearing | "$153.00 credit once your bank payment clears." | Same sentence |
| QuickBooks leads | "Posted as of Dec 11"; on its way $0.00 | "As of Dec 11 (QuickBooks' last update) …" |
| QuickBooks stale (> 48 h) | Warning line | Adds "QuickBooks hasn't updated since Dec 9." |
| QuickBooks loading | "Loading from QuickBooks", others "—" | Loading sentence |
| Test mode | `TEST_MODE_NOTICE` band as on the page | Answer ends "(test mode)" |

### 5A.7 Tests (2.7)

- `tests/shared/owner-balance.test.ts` (new): posted = closing + credit;
  on its way excludes the fee; left and credit-after; not yet due apart;
  QuickBooks leads (counts and credit per `owner-view`), `as of` from
  `cdc_since`, stale at 48 h, loading; `balanceLineLabels` and
  `balanceAnswer` wording for each state.
- `tests/server/my-balance-route.test.ts` (new): own only; representative
  only the managed unit; one batch; the QuickBooks link read only when it
  leads.
- `tests/server/my-charges*.test.ts`, `my-account-route.test.ts`: `balance`
  equals the `my-balance` route's for the same seed (one source).
- `tests/server/receivables-statement-route.test.ts`: `balance` present for
  a period ending today, absent for a past one.
- `tests/shared/ai-ask.test.ts`: `isOwnBalanceQuestion` true/false lists above.
- `tests/server/ai-ask-route.test.ts`: a balance question returns `balance`
  and the sentence, calls no model, charges nothing, answers at zero
  credits; a non-member falls through; payments off falls through.
- `tests/components/balance-lines.test.ts` (new): every line at $0.00; the
  QuickBooks labels; stale warning; credit-after line; each figure links.
- **Done when** (plan): for the two-unit test owner with one bank payment on
  its way and held credit, the payments page, My account, the statement PDF
  for this year and an Ask the HOA answer to "How much do I owe?" give the
  same three numbers; and on a community where QuickBooks leads (a
  sandbox-linked test community if one exists, else the route and component
  tests with a seeded link), all four say "as of" the same day.

---

## 6. Owner notices (package 2.5)

### 6.1 The notices

All go through `notifyUsers` (bell row, push, branded email twin in the
community's branding) or, from the worker, its own SendGrid path with the
same template. Every email's button opens the page named.

| Kind (preference key) | When | Subject / bell | Email body (plain) | Button | Owner can turn off |
|---|---|---|---|---|---|
| `payment_posted` | A charge is posted: the worker's schedule run, an assessment published, a manual or bulk charge, a late fee | "New bill: December dues, $400.00 due Dec 1" | One per **bill** (member, unit, due day) per run: the lines ("Operating $320.00, Reserve savings $80.00"), due date, "Autopay will pay this on Dec 1." when it will | **Pay $400.00** → `/payments` (Phase 3 adds the pay link) | Yes |
| `payment_received` | Payment succeeded (today's `notifyPaymentReceived`) | "Payment received: $653.00" | The split per line and fund, the fee line, "View your receipt" | **View Receipt** → the receipt PDF | Yes |
| `payment_on_its_way` | `payment_intent.processing` (bank) | "Your $653.00 bank payment is on its way" | "It usually takes 3–5 business days. Your balance updates when it clears." | **See Payments** | Yes |
| `payment_failed` | Card decline after the sheet closed, a bank payment failed or returned (today's returned notice) | "Your $653.00 payment did not go through" | Why in plain words (Stripe's decline reason mapped: "Your bank returned it: insufficient funds"), what is still owed, a returned-payment fee if posted | **Pay Again** | **No** |
| `autopay_ten_day` | Reg E notice of a changed or first amount (worker) | "Autopay will charge $403.00 on Jan 1" | Amount, date, method, what changed ("Your dues went up $20.00") | **See Autopay** | **No** (Reg E 1005.10(d)) |
| `autopay_three_day` | 3 days before every run (worker) | "Autopay charges $403.00 in 3 days" | Amount, date, method | **See Autopay** | **No** (promised in the authorization) |
| `autopay_failed` | First failure (retry in 3 days) and the stop (today's `failed_retry`, `failed_stop`) | "Autopay could not charge $403.00" | When it retries, or that it stopped | **Pay Now** | **No** |
| `autopay_over_ceiling` | Run held by the monthly limit | "Autopay did not charge $650.00: over your $500.00 limit" | | **Pay Now** | **No** |
| `autopay_changed` | Turned on (the authorization copy) or off | "Autopay is on" / "Autopay is off" | The authorization text, or "Nothing more will be charged automatically." | **See Autopay** | **No** |
| `payment_verify_bank` | Microdeposits sent (§3.6) | "Finish adding your bank account" | | **Verify Account** (hosted link) | **No** |
| `statement_year_end` | January 2, a household with lines last year | "Your 2026 year-end statement" | | **Download Statement** | Yes |

Push carries the subject and one line; it never carries an amount on the
lock screen for `payment_failed` (privacy): "A payment did not go through."

### 6.2 Preferences (no schema)

`notification_preferences` is a JSON column, so the switches are new keys:
`payment_posted`, `payment_received`, `payment_on_its_way`,
`statement_year_end` (missing = on, as every key). Semantics (D-12): a
per-notice switch turns off that notice's **email and push**; the bell row is
still written (the bell is the record; the bell's own `payment_bell` switch
still mutes the bell and push together, as today). The non-optional kinds are
sent as `essential: true` (`essentialEmailAllowed`): they go even when the
member muted payment emails or all email, because the law or the owner's
signed authorization requires them, or money is at stake.

- `core/shared/notifications/preferences.ts`: `PAYMENT_NOTICES` (key, label,
  optional) and `paymentNoticeAllowed(prefs, kind, channel)`; pure, tested.
- `notifyUsers` gains an optional `notice?: PaymentNoticeKind`; when set,
  email and push also need `paymentNoticeAllowed`.
- UI: `Profile/EmailPreferences.vue` (account › Notifications), under
  "Payments & dues", grouped rows with an `AppSwitch` each for the optional
  four, and one muted line "Failed payments and autopay notices are always
  sent." **Check W12 first** (§12).

### 6.3 Charge-posted notices: where they are sent

A pure `chargePostedNotices(charges, members, today)` in
`core/shared/billing/posted-notices.ts` groups new charges into one notice
per bill (§2.1's key) and words them. Callers, each after its writes:

- `scripts/billing-worker.ts`: after the schedule pass and the late-fee pass,
  one notice per bill posted in that run (the charges it created in the run,
  not a re-read). Stamped on the charges as `metadata.posted_notice_at` so a
  re-run sends nothing (the worker's existing stamp style).
- Assessment publish (`core/server/utils/fund-assessments.ts`), manual charge
  (`core/server/api/org/money/charges/index.post.ts`), and Phase 4's bulk
  charge when it lands: the same function, the same stamp.
- Draft and QuickBooks-mirrored charges never notify. A charge whose bill
  already notified today joins nothing: the next day's bill is a new notice.

### 6.4 Wording

Every notice follows docs/button-type-case-system.md: Title Case buttons,
sentence-case bodies, amounts with cents, dates as "Dec 1" (this year) or
"Dec 1, 2027". Test mode: subject suffix " (test mode)" and
`TEST_MODE_NOTICE` first in the body (as `notifyPaymentReceived` does).

### 6.5 A notice that cannot be emailed (closes the 1.9 listing)

An autopay notice the worker cannot email (no address, bounced, no SendGrid
key) is not stamped, so the run waits. From 2.5: when a run has waited 3 days
past its due day for that reason, the worker tells the treasurer (bell + email,
fallback admins) once: "Autopay for Unit 4B is waiting: we could not email
the owner the notice the law requires." Stamped as `metadata.notice_blocked_told`.

### 6.6 Tests (2.5)

- `tests/shared/notification-preferences.test.ts`: `paymentNoticeAllowed` per
  kind and channel; essential kinds ignore every switch.
- `tests/shared/posted-notices.test.ts` (new): one notice per bill; two funds
  one notice; two units two notices; drafts and mirrored skipped; wording.
- `tests/server/notify*.test.ts`: `notice` switch silences email and push but
  not the bell.
- Worker tests (`tests/scripts/billing-worker*.test.ts`): posted notices once
  per run and not on re-run; the blocked-notice staff alert after 3 days.
- `tests/server/stripe-webhook-replay.test.ts`: on-its-way and failed notices
  once per event.
- **Done when** (plan): each notice in §6.1 arrives in the test inbox from the
  test community (worker `--apply` in test mode for the worker's; real test
  payments for the rest), push arrives in a subscribed browser for
  `payment_posted` and `payment_received`, the optional four switch off in
  the account and the next one does not arrive by email or push.

---

## 7. What representatives and tenants see

| | Owner | Representative (billing on for a unit) | Tenant |
|---|---|---|---|
| What's due | Own bills by unit | Own bills, then "For Jane Smith · Unit 4B" bills | Own bills, if any (most have none: "You're all caught up", funds lead, as today) |
| Pay | Any own bills, one payment | One payer per payment ("Paying for") | Own bills |
| Saved methods | Own | Own only; never the owner's | Own |
| Autopay | Yes (§4.1) | Not for the owner; for own charges only | Only when billed (§4.1) |
| My account | Own household, unit and fund filters | Own; the managed unit's ledger under "Paying for" | Own, if any charge ever; else the row is hidden |
| Receipts | Own payments | Payments they made, and the managed owner's for that unit | Own |
| Notices | All of §6.1 | `payment_received` for payments they made for the owner (today's behaviour); the owner gets theirs | As an owner, for their own charges |

---

## 8. Mockups (375 px, light; dark is the same layout on the dark tokens)

Figures (today is Dec 13): December dues $400.00 (Operating $320.00,
Reserve savings $80.00) due Dec 1, 12 days late; Roof assessment $250.00 due
today; January dues upcoming; $40.00 credit held (a cheque that overpaid).
Bank fee $3.00; card 3%.

### 8.1 The payments page

```
┌───────────────────────────────────────┐
│ ‹ Home                           ⋯    │  ⋯ : My Account · Autopay ·
│                                       │      Saved Payment Methods ·
│ Payments                              │      Download Statement
│ $610.00 due now · $400.00 upcoming ·  │
│ $40.00 credit                         │
│ ┌───────────────────────────────────┐ │
│ │          Pay $610.00              │ │  primary (default ticks, credit
│ └───────────────────────────────────┘ │  netted, before fee)
│ ▌TEST MODE — no real money moves      │
│                                       │
│ WHAT'S DUE                            │
│ ┌───────────────────────────────────┐ │
│ │● December dues            $400.00 │ │  ● bad (late)
│ │  Due Dec 1 · 12 days late       › │ │
│ │  Operating $320 · Reserve $80     │ │
│ ├───────────────────────────────────┤ │
│ │● Roof assessment          $250.00 │ │  ● warn (due today)
│ │  Due today · Covered $40 by credit│ │
│ ├───────────────────────────────────┤ │
│ │○ January dues             $400.00 │ │  ○ muted (upcoming)
│ │  Due Jan 1                        │ │
│ └───────────────────────────────────┘ │
│                                       │
│ AUTOPAY                               │
│ ┌───────────────────────────────────┐ │
│ │ Off                               │ │
│ │ Pay your dues on their due date   │ │
│ │ without thinking about it.        │ │
│ │ [ Set Up Autopay ]                │ │
│ └───────────────────────────────────┘ │
│ ┌───────────────────────────────────┐ │
│ │ My account                      › │ │
│ │ Balance $610.00 · Statements and  │ │
│ │ receipts                          │ │
│ └───────────────────────────────────┘ │
│                                       │
│ PAYMENT HISTORY                       │
│ November                              │
│ ┌───────────────────────────────────┐ │
│ │ November dues            $403.00  │ │
│ │ Nov 1 · Chase ••6789   Receipt  › │ │
│ └───────────────────────────────────┘ │
│                                       │
│ COMMUNITY FUNDS                       │
│ …                                     │
├───────────────────────────────────────┤
│  Home   Requests  Payments  More      │  tab bar
└───────────────────────────────────────┘
```

Multi-unit owner: "WHAT'S DUE" then a subheading per unit ("UNIT 4B",
"UNIT 12") each with its own grouped list. Representative: after the own
lists, "FOR JANE SMITH · UNIT 4B".

### 8.2 The pay sheet — first payment, nothing saved

```
┌───────────────────────────────────────┐
│               ───                     │  grabber; page recedes behind
│ Pay                               ✕   │
│ 2 bills · $610.00 due                 │
│                                       │
│ ┌───────────────────────────────────┐ │
│ │☑ December dues            $400.00 │ │  whole row toggles, 44 px
│ │  Due Dec 1                        │ │
│ │    Operating              $320.00 │ │
│ │    Reserve savings         $80.00 │ │
│ ├───────────────────────────────────┤ │
│ │☑ Roof assessment          $250.00 │ │
│ │  Due today                        │ │
│ └───────────────────────────────────┘ │
│ COMING UP                             │
│ ┌───────────────────────────────────┐ │
│ │☐ January dues             $400.00 │ │
│ │  Due Jan 1                        │ │
│ └───────────────────────────────────┘ │
│ ┌───────────────────────────────────┐ │
│ │ Pay a different amount          › │ │
│ └───────────────────────────────────┘ │
│                                       │
│ PAY WITH                              │
│ ┌───────────────────────────────────┐ │
│ │ [  Apple Pay  ]  [ G Pay ]        │ │  only when available
│ ├───────────────────────────────────┤ │
│ │◉ Bank account                     │ │
│ │  $3.00 fee · Lowest fee           │ │
│ ├───────────────────────────────────┤ │
│ │○ Card                             │ │
│ │  3% fee ($18.30)                  │ │
│ └───────────────────────────────────┘ │
│ ┌───────────────────────────────────┐ │
│ │ [ Stripe bank element:            │ │
│ │   Search for your bank … ]        │ │
│ │ Use this next time         [●──]  │ │  on by default
│ └───────────────────────────────────┘ │
│                                       │
│ Bills                         $650.00 │
│ Covered by your credit        −$40.00 │
│ Bank fee                        $3.00 │
│ Total                         $613.00 │
│ Other ways to pay                   › │  expands: "To pay with no fee:
│                                       │   mail a cheque to …"
│ ┌───────────────────────────────────┐ │
│ │          Pay $613.00              │ │  pinned to the foot
│ └───────────────────────────────────┘ │
└───────────────────────────────────────┘
```

"Pay a different amount" open:

```
│ ┌───────────────────────────────────┐ │
│ │ Pay a different amount            │ │
│ │ ┌───────────────────────────────┐ │ │
│ │ │ $ 450.00                      │ │ │  AppInput, decimal keypad
│ │ └───────────────────────────────┘ │ │
│ │ This pays December dues in full   │ │  from the quote's lines,
│ │ and $50.00 of the roof assessment.│ │  in the apply order (§2.8)
│ └───────────────────────────────────┘ │
```

### 8.3 The pay sheet — second payment, saved bank (two taps)

```
┌───────────────────────────────────────┐
│               ───                     │
│ Pay                               ✕   │
│ 1 bill · $400.00 due                  │
│ ┌───────────────────────────────────┐ │
│ │☑ January dues             $400.00 │ │
│ │  Due Jan 1                        │ │
│ │    Operating              $320.00 │ │
│ │    Reserve savings         $80.00 │ │
│ └───────────────────────────────────┘ │
│ Pay a different amount              › │
│ PAY WITH                              │
│ ┌───────────────────────────────────┐ │
│ │◉ Chase ••6789                     │ │  last used, pre-selected
│ │  Bank · $3.00 fee · Lowest fee    │ │
│ ├───────────────────────────────────┤ │
│ │○ Visa ••4242                      │ │
│ │  Card · $12.00 fee                │ │
│ ├───────────────────────────────────┤ │
│ │  Add a bank account             › │ │
│ │  Add a card                     › │ │
│ └───────────────────────────────────┘ │
│ Bills                         $400.00 │
│ Bank fee                        $3.00 │
│ Total                         $403.00 │
│ ┌───────────────────────────────────┐ │
│ │          Pay $403.00              │ │
│ └───────────────────────────────────┘ │
└───────────────────────────────────────┘
```

### 8.4 Done, with the one-time autopay offer

```
┌───────────────────────────────────────┐
│               ───                     │
│                 ✓                     │
│        Payment on its way             │
│ $403.00 is being processed by your    │
│ bank. It can take a few days; your    │
│ balance updates when it clears.       │
│ ┌───────────────────────────────────┐ │
│ │ January dues · Operating  $320.00 │ │
│ │ January dues · Reserve     $80.00 │ │
│ │ Bank fee                    $3.00 │ │
│ │ View Receipt                    › │ │
│ └───────────────────────────────────┘ │
│ ┌───────────────────────────────────┐ │
│ │ Pay automatically next time?      │ │
│ │ We'll charge Chase ••6789 on each │ │
│ │ due date. You can turn it off any │ │
│ │ time.                             │ │
│ │ [ Turn On Autopay ]  [ Not Now ]  │ │
│ └───────────────────────────────────┘ │
│ ┌───────────────────────────────────┐ │
│ │              Done                 │ │
│ └───────────────────────────────────┘ │
└───────────────────────────────────────┘
```

### 8.5 Autopay on (page card) and the autopay sheet

```
│ AUTOPAY                               │
│ ┌───────────────────────────────────┐ │
│ │ Pays with          Chase ••6789   │ │
│ │ Pays          Monthly dues and    │ │
│ │               their late fees     │ │
│ │ Monthly limit         $500.00     │ │
│ │ Next payment  Jan 1 · $403.00     │ │
│ │ Last payment  Dec 1 · $403.00 ·   │ │
│ │               Received            │ │
│ ├───────────────────────────────────┤ │
│ │ Change                          › │ │
│ │ Turn Off Autopay                  │ │  text-destructive; one tap,
│ └───────────────────────────────────┘ │  6 s Undo toast

┌───────────────────────────────────────┐
│ Autopay                           ✕   │
│ PAY WITH                              │
│  ◉ Chase ••6789   Bank · $3.00 fee    │
│  ○ Visa ••4242    Card · 3% fee       │
│    Add a bank account               › │
│ WHAT IT PAYS                          │
│  ◉ Monthly dues and their late fees   │
│  ○ Everything, including assessments  │
│ MONTHLY LIMIT                         │
│  Set a monthly limit          [●──]   │
│  $ 500.00                             │
│ WHAT YOU AGREE TO                     │
│  I authorize Maple Court HOA to       │
│  charge my Chase bank account ending  │
│  6789 for my monthly dues and the     │
│  late fees on them on each charge's   │
│  due date. … I can turn autopay off   │
│  at any time.                         │
│  We'll email you a copy.              │
│ ┌───────────────────────────────────┐ │
│ │        Turn On Autopay            │ │
│ └───────────────────────────────────┘ │
└───────────────────────────────────────┘
```

### 8.6 My account

```
┌───────────────────────────────────────┐
│ ‹ Payments                       ⋯    │  ⋯ : Statement for a Period… ·
│ My account                            │      Year-End Statement 2025
│ Balance $610.00 · includes $40.00     │
│ credit                                │
│ [ Filter ]  2026 ✕                    │  chip = applied filter
│ DECEMBER                              │
│ ┌───────────────────────────────────┐ │
│ │ Roof assessment         +$250.00  │ │
│ │ Dec 13 · Roof assessment  $610.00 │ │  balance after, muted
│ ├───────────────────────────────────┤ │
│ │ Late fee waived          −$25.00  │ │
│ │ Dec 10 · Operating        $360.00 │ │
│ ├───────────────────────────────────┤ │
│ │ Late fee on December dues +$25.00 │ │
│ │ Dec 6 · Operating         $385.00 │ │
│ ├───────────────────────────────────┤ │
│ │ December dues           +$400.00  │ │
│ │ Dec 1 · Operating, Reserve $360.00│ │
│ └───────────────────────────────────┘ │
│ NOVEMBER                              │
│ ┌───────────────────────────────────┐ │
│ │ Cheque 1042 · credit     −$40.00  │ │
│ │ Nov 20                    −$40.00 │ │
│ ├───────────────────────────────────┤ │
│ │ Autopay turned on · Chase ••6789  │ │  information line, no amount
│ │ Nov 1                             │ │
│ ├───────────────────────────────────┤ │
│ │ Payment · Chase ••6789  −$400.00  │ │  → receipt PDF
│ │ Nov 1 · $3.00 fee           $0.00 │ │
│ ├───────────────────────────────────┤ │
│ │ November dues           +$400.00  │ │
│ │ Nov 1 · Operating, Reserve $400.00│ │
│ └───────────────────────────────────┘ │
│ Opening balance Jan 1          $0.00  │
│ Balance                      $610.00  │
└───────────────────────────────────────┘
```

### 8.7 The desk (1280 px)

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Rail │ Payments                                     [ Pay $610.00 ]  ⋯        │
│      │ $610.00 due now · $400.00 upcoming · $40.00 credit                    │
│      │ ┌─────────────────────────────────────────┐ ┌──────────────────────┐ │
│      │ │ WHAT'S DUE                              │ │ AUTOPAY              │ │
│      │ │ ● December dues   Dec 1 · 12 days late  │ │ Off                  │ │
│      │ │   Operating $320 · Reserve $80  $400.00 │ │ [ Set Up Autopay ]   │ │
│      │ │ ● Roof assessment  Due today    $250.00 │ ├──────────────────────┤ │
│      │ │ ○ January dues     Due Jan 1    $400.00 │ │ SAVED METHODS        │ │
│      │ ├─────────────────────────────────────────┤ │ Chase ••6789         │ │
│      │ │ PAYMENT HISTORY   (sortable table)      │ │ Visa ••4242   Manage │ │
│      │ │ Description      Date     Amount  Rcpt  │ ├──────────────────────┤ │
│      │ │ November dues    Nov 1    $403.00   ↗   │ │ My account         › │ │
│      │ └─────────────────────────────────────────┘ ├──────────────────────┤ │
│      │                                             │ COMMUNITY FUNDS …    │ │
│      │                                             └──────────────────────┘ │
└──────────────────────────────────────────────────────────────────────────────┘
```

The pay sheet at the desk is `AppBottomSheet`'s centred dialog, 32 rem wide,
same content; Enter on a bill row toggles its tick; Escape closes and returns
focus to the opener.

---

## 9. Light and dark, 375 and 1280

- Every surface uses tokens; the Stripe Element follows the theme (§3.7);
  `AppStatusDot` tones carry the bill state (never colour alone: the meta
  says "12 days late").
- Amounts `tabular-nums`; paid amounts `text-success`, which passes
  `contrast-pairs` in both themes (check the token, do not add one).
- At 375: one column, the sheet's Pay pinned above the safe area, no
  horizontal scroll at 320; the Element's iframe fits (`min-height` only).
- At 1280: §8.7; history and My account as tables; keyboard: Tab order bills
  → amount → methods → Pay.
- Reduced motion and `html.lite`: the sheet's recede and the Element's slide
  are off; nothing else animates.
- 2.6 walks every screen in this spec at 375 and 1280 in light and dark.

---

## 10. Decisions (adopted on these recommendations unless Peter objects)

Numbered D-1 onward; spec-payments-exact's D-A to D-G stand.

| Id | Question | Recommendation |
|---|---|---|
| D-1 | Saved methods live on the connected account; the sheet charges from the platform. Which way do owner payments go? | **Decided (Peter, 2026-12-12): yes.** **Direct charges on the connected account** for every owner payment (as autopay is), one Stripe customer per member there. Same fee split via `directChargeApplicationFeeCents`; wallets registered per connected account (R2 says yes). The alternative, saving on the platform and cloning to the connected account for autopay, needs cloning that is not proven for bank accounts. The server part is **2.2a on Opus** (money path, plan §7 Models) |
| D-2 | A community with no active connected account | Refuse online pay (409 "not set up to take payments online yet"); no platform-charge fallback, which would put dues in the platform's balance |
| D-3 | Ticks per bill or per line; upcoming bills | Per bill (a bill is the unit of "what I owe on Dec 1"); partial payment is "Pay a different amount". Upcoming bills listed unticked and tickable |
| D-4 | A representative paying for an owner and for themselves | One payer per payment, a "Paying for" row in the sheet. A payment books to one member; mixing would need a split payment |
| D-5 | "ACH as the no-fee choice" (plan) vs §10 item 2 ($3.00 bank fee) | Bank is labelled "Lowest fee"; "No fee" appears only when the community absorbs. The free way is "Other ways to pay" (the community's cheque instructions) |
| D-6 | Wallets | Express Checkout Element above the methods when available, priced as card and re-priced by funding (D-A). Walk Google Pay in Chrome test mode; Apple Pay by domain status only |
| D-7 | Where the autopay authorization history lives | New collection `autopay_authorizations` (§4.7), one schema script in 2.3, **stop for Peter to apply**. Reg E 1005.13 retention; today a re-authorization overwrites the only copy. If declined, 2.3 builds on `payment_methods` alone |
| D-8 | Who may turn on autopay | The member for their own charges (owners, and tenants who are billed); never a representative for an owner |
| D-9 | Turning autopay off | One tap with a 6 s Undo (late commit), then an email "Autopay is off". No confirm dialog: turning it back on needs a fresh authorization anyway |
| D-10 | "Offered once" after a payment | Remembered in `localStorage` per community and member; not offered while autopay is on, to representatives, or when not eligible. No schema |
| D-11 | Which PDFs are server-made | The receipt and the year-end statement (emailable, linked from notices); the period statement stays browser-drawn this phase, fed by the same lines |
| D-12 | Notice switches | A per-notice switch silences that notice's email and push; the bell row is always written. Failure, autopay (10-day, 3-day, failed, over limit, on/off), and verify-bank are essential and cannot be turned off |
| D-13 | Charge-posted notice granularity | One per bill (member, unit, due day) per posting run, late fees included; drafts and QuickBooks copies never |
| D-14 | My account as a page or a tab | Its own page `/[slug]/payments/account` (a URL worth returning to, longer than a screen: ux-standards "Sheet or page") |
| D-15 | Ledger and waivers | `buildStatement` takes approved waivers: the charge at its original amount and a "Waived" line, so ledger, statement and books check show the same lines and close the same |
| D-16 | A card fee charged on a debit card (new card, funding learned at confirm) | Webhook flags it and tells the treasurer; books check rule 9; no automatic refund (plan §3 rule 8) |
| D-17 | Saved-method cap | 5 active per member; the sixth save retires the oldest not used by autopay |

Added by 2.0b (2026-12-12). **Money path** and **Schema** mark what the plan's
§7 rules treat as such.

| Id | Question | Recommendation | Flag |
|---|---|---|---|
| D-60 | The quote fills charges with its own loop on credit-netted amounts; the webhook books with `allocatePayment` on full amounts, so with held credit the receipt can differ from the preview (§0) | One planner, `planPayment` (credit netted, then `allocatePayment`), for the quote (2.1) **and** the webhook's online booking (2.2a). Offline recording keeps its editable split | **Money path** (webhook split changes when a member holds credit): built in 2.2a on Opus. No schema |
| D-61 | Under 4.9's order, may an owner untick a bill to send a payment past interest and fees? | No. An order may **pin** kinds (`ORDER_RULES`); pinned open lines are always in the payment, shown first as "Interest and fees", and the server refuses ids that leave one out (`pinned_missing`). Built dormant in 2.1 (no order pins); 4.9's order turns it on. Plan Decided 12 | **Money path** (which charges a payment reaches; quote and intent refuse). No schema |
| D-62 | What the three balance lines mean | Posted = every open posted charge's remaining (statement closing + held credit; due-later charges included and said); on its way = pending payments less their fee; received, not yet applied = held credit; left to pay = posted − both, floored at 0. One reader (`readOwnerBalance`) for page, My account, statement and Ask the HOA | No money moves; no schema |
| D-63 | Which date "as of" uses while QuickBooks leads | `quickbooks_links.cdc_since` (moved only by a successful change read), never `last_run_at` (stamped after failures). Older than 48 h → a warning line; a live link with no `cdc_since` → "Loading from QuickBooks" | No schema (the field exists) |
| D-64 | How Ask the HOA answers "what do I owe?" | Detected by `isOwnBalanceQuestion`; answered **without the model** from `readOwnerBalance` for the asker's own household: a fixed sentence plus the same lines component; no credits charged, answers at zero credits; staff, non-billed members and communities without payments fall through to today's path | No schema; changes Ask the HOA's no-model path |
| D-65 | Interest and collection costs on owner screens | Lines in their charge's bill (or the pinned group), labelled "Interest on December dues" / their title; quote-time accrual shown as "Interest through today"; a worker run that posts only interest sends no notice; year-end totals for interest and costs paid. Assumed: 4.9 posts the accrual as a charge when the intent is made (§5.7.2) | Display only in Phase 2; 4.9 owns the money path |
| D-66 | The list of apply orders is copied in three files | One exported `APPLY_ORDERS` and `asApplyOrder` in `allocate.ts` (2.1), so 4.9 adds its order once | Refactor; no behaviour change |

Added by 2.8 (2026-12-12, Pay ahead, §2.9). All **money path**, built on
Opus; none needs a schema apply.

| Id | Question | Recommendation |
|---|---|---|
| D-90 | Where the paid-ahead months come from | The worker's own engine (`chargesDueForPeriod`, `scheduleLinks`, `existingScheduleKeys`, moved to `engine.ts`) over the member's schedules, one charge per schedule per period in the schedule's fund, under the worker's key, `dedupe_key = "dues:<key>"` on both sides. `last_generated_period` is not moved |
| D-91 | When they post, and where the months wait | Only on `payment_intent.succeeded`, made just before the booking; the months travel in the intent's metadata (`ahead_*`, chunked like `charge_ids`). No server-side record (it would be a new collection). An abandoned, declined or failed-while-clearing payment leaves nothing. While a bank payment clears, a worker-posted month in its window is on its way |
| D-92 | The sheet | "Pay ahead" row: Off · 3 · 6 · 12 months, offered only when it would make a month; virtual charges in the one quote, so the fee is charged and shown once; pays in full (no different amount); the payer's own dues only |
| D-93 | Limits | Active schedules, open funds, not past `end_date`; not while QuickBooks leads; not at the Records level, without a connected account or in the demo; recurring dues only; no month already posted or clearing |
| D-94 | The board changes the dues after a member paid ahead | Paid months stay paid at the amount paid; the difference is the board's charge to post (or credit to give). Nothing automatic |
| D-95 | Late fees, interest, notices, autopay | None: the charges post paid; `metadata.paid_ahead` tells 2.5's posted notice to skip them; autopay only takes open charges |
| D-96 | A refund or a bank return after success | Taken back like any payment; the months' charges stay, unpaid, due on their own days (they are real dues). No charge is deleted or canceled |
| D-97 | Checks | No new books rule (ordinary schedule charges with allocations); the balance lines leave the clearing pay-ahead part out of "On its way" |

No 2.0b decision needs a schema apply. Phase 2's single schema stop stays
2.3's `scripts/add-autopay-authorizations.ts`, unchanged. The fields 4.9 needs
(`interest` and `collection_cost` charge types, the new `allocation_order`
value, the interest switch and rate) are Phase 4's, in 4.0b's
`scripts/add-desk-fields.ts`; Phase 2 only reads them once they exist.

---

## 11. Data and API summary

| Route | Package | Change |
|---|---|---|
| `GET /api/org/money/my-charges` | 2.1 | + `unit` per charge, `units`, `autopay.on` (same batch) |
| `POST /api/org/money/quote` | 2.1, 2.2a | + `options[]` (method, `savedMethodId`), `sheetId`; answers `quotes[]` |
| `POST /api/stripe/paymentintent` | 2.1, 2.2a | + `sheetId` in the key; direct charge; `savedMethodId` confirms server-side; `save` → customer + `setup_future_usage`; 409 `not_collecting` |
| `GET/DELETE /api/org/money/my-methods[/id]` | 2.2a | new |
| `POST /api/stripe/connect/setup-intent` | 2.2a | uses `ensureConnectedCustomer` |
| `GET/POST/DELETE /api/org/money/autopay` | 2.3 | new |
| `GET /api/org/money/my-account` | 2.4 | new |
| `GET /api/org/money/receipts/[id].pdf` | 2.4 | new |
| `GET /api/org/money/statements/year-end.pdf` | 2.4 | new |
| `GET /api/org/money/my-balance` | 2.7 | new (§5A.2) |
| `my-charges`, `my-account`, `receivables/statement` | 2.7 | + `balance` from `readOwnerBalance` |
| `POST /api/ai/ask` | 2.7 | own-balance questions answered from `readOwnerBalance`, no model (D-64) |
| `POST /api/org/money/quote`, `paymentintent` | 2.1 | lines from `planPayment`, `QuoteLine.kind`/`owesCents`; 422 `pinned_missing` (dormant until 4.9) |
| `webhook.post.ts` | 2.2a, 2.5 | connected-account events for on-session payments; save method; `fee_on_debit`; online payments booked with `planPayment` (D-60); on-its-way and failed notices |
| `scripts/billing-worker.ts` | 2.3, 2.5 | total-based notice compare; posted notices; blocked-notice staff alert |

New pure modules: `core/shared/billing/bills.ts` and `covers.ts` (2.1),
`core/shared/money/owner-balance.ts` (2.7); additions to `funds/allocate.ts`
(`APPLY_ORDERS`, `asApplyOrder`, `chargeKindOf`, `ORDER_RULES`,
`planPayment`: 2.1) and `ai/ask.ts` (`isOwnBalanceQuestion`: 2.7);
`core/shared/billing/posted-notices.ts` (2.5),
`core/shared/reporting/receipt-pdf.ts` (2.4); additions to `autopay.ts`
(`nextAutopayRun`), `autopay-authorization.ts`, `receivables/statement.ts`
(`waivers`, `pending`), `money/books-check.ts` (rules 9, 10),
`notifications/preferences.ts`.

New server utils: `connected-customer.ts`, `wallet-domains.ts` (2.2a),
`autopay-authorization.ts` (2.3), `money-pdf.ts` (2.4), `owner-balance.ts`
(2.7). New component: `Payment/BalanceLines.vue` (2.7).

Schema: **one script**, 2.3's `scripts/add-autopay-authorizations.ts`
(D-7). Everything else uses existing fields or JSON keys.

---

## 12. Wave 12 of the UX rollout: what this spec depends on

Wave 12 is running on `main` (W12.1 `14047d24` landed 2026-12-12; W12.2,
W12.3 and W12.5 to come; W12.4 is not built). Phase 2 starts only after the
W12.5 run log is committed.

| Wave 12 step | What Phase 2 takes from it, or must not collide with |
|---|---|
| W12.1 settings as grouped rows (landed) | Touched none of this spec's files. 2.5's notice switches go in `Profile/EmailPreferences.vue` (account › Notifications, reshaped in W4.6): 2.5 re-reads it after wave 12 and follows the grouped-row settings shape W12.1 set (a switch row saves as it flips) |
| W12.2 `AppDeskOnly` | **No owner money screen is on the 2.8 exception list**: every screen here is fully usable on a phone, so none uses `AppDeskOnly`. If W12.2 adds Reports' "Set up on a computer" to anything under `payments/`, 2.1 removes it there |
| W12.3 `page-h1` sweep | The new `/[slug]/payments/account` page must be on `AppPageHeader` from its first commit (the gate is a ratchet). `payments/index.vue` and `payments/[id].vue` are already on it; if W12.3 touches either, 2.1 and 2.4 start from W12.3's version |
| W12.5 final check | Baselines after wave 12 are 2.x's starting counts (`color-literals`, `pill-budget`, `settings-boxes`, `page-h1`); 2.6 reuses its `check:phone --role` run for owner and tenant (and adds a representative) |
| Not in wave 12 | `Home/PaySheet.vue`, `Home/Page.vue`, `Payment/*`, `payments/*`: no wave 12 step names them, so Phase 2 owns them. `Home/Page.vue` changes only its `HomePaySheet` props (§2.4) |

Before each package: merge `main`, re-read every file in scope, and stop
(tell the conductor) if a wave 12 commit rewrote one since this spec.

---

## 13. Build order

One writer at a time. Each package: its own tests, lint on touched files,
`pnpm audit:all` (pre-commit); full suite and typecheck in 2.6. Browser walks
as the seeded test users on the test community with real test payments
(plan §7 rule 10).

| # | Id | Model | Spec | Files in scope | Tests | Done when |
|---|---|---|---|---|---|---|
| 1 | 2.1 | Sonnet | §2 (with §2.8) | `core/shared/billing/bills.ts`, `covers.ts` (new); `funds/allocate.ts` (`APPLY_ORDERS`, `chargeKindOf`, `ORDER_RULES`, `planPayment`), `allocations.ts`, `billing-worker.ts` and `backfill-payment-allocations.ts` (import the one list); `quote.ts`; `my-charges/index.get.ts`; `quote.post.ts`, `pay-quote.ts`, `paymentintent.post.ts` (`options`, `sheetId`, one payer); `Home/PaySheet.vue`; `Payment/Methods.vue` (bills, amount, method rows; tabs go); `payments/index.vue`, `payments/[id].vue`, `Home/Page.vue` (props) | §2.7 | One test payment pays dues (two funds) and an assessment; the transaction's allocations and the receipt notice show three lines; `check:books` green; walked at 375 and 1280 |
| 2 | 2.2a | **Opus** | §3.1–3.4, 3.6 (server); §2.8.2 booking | `allocations.ts` (`allocateTransaction` `online` input, D-60), `paymentintent.post.ts` (direct charge, saved method, save), `quote.post.ts` (`savedMethodId`), `connected-customer.ts`, `wallet-domains.ts` (new), `scripts/register-wallet-domains.ts` (new), `setup-intent.post.ts`, `webhook.post.ts`, `my-methods` routes (new), `books-check.ts` (rule 9) | §3.8 server rows | Replay suite green with `account`; a card and a bank test payment book as direct charges; `check:books` green on the test community; wallet domains registered on its test account (script dry run shown, then applied: test mode only) |
| 3 | 2.2b | Sonnet | §3.5–3.7 (screen) | `Payment/Methods.vue`, `Payment/StripeCard.vue` (Express Checkout, `stripeAccount`, appearance, `handleNextAction`, microdeposits), `Payment/SavedMethodsSheet.vue` (new), `payments/index.vue` (right column, ⋯) | §3.8 component rows | Second payment in two taps by saved bank and saved card; Google Pay in Chrome test mode; light and dark Element |
| 4 | 2.3 | Sonnet | §4 | `autopay.ts`, `autopay-authorization.ts`, `scripts/add-autopay-authorizations.ts` (new, **dry run only**), types, `export/collections.ts`, autopay routes (new), `core/server/utils/autopay-authorization.ts` (new), `Payment/AutopayCard.vue`, `Payment/AutopaySheet.vue` (new), `Methods.vue` (offer), `scripts/lib/autopay-pass.ts` (total compare) | §4.8 | **Stop for Peter to apply the script.** Then: sign up from the offer, a worker run in test mode, turn off; emails in the test inbox |
| 5 | 2.4 | Sonnet | §5 | `my-account` route, `receipts/[id].pdf`, `statements/year-end.pdf` (new), `receipt-pdf.ts`, `money-pdf.ts` (new), `statement.ts` (`waivers`, `pending`), `statement-pdf.ts` (`waived`), `books-check.ts` (rule 10), `payments/account.vue` (new), `useStatementPdf`, history rows (View Receipt) | §5.6 | My account closing = statement PDF = books rules 3 and 10 for the two-unit test owner; receipt and year-end PDFs open |
| 6 | 2.7 | Sonnet | §5A, §5.7.1 display | `core/shared/money/owner-balance.ts`, `core/server/utils/owner-balance.ts`, `my-balance.get.ts` (new); `my-charges/index.get.ts`, `my-account` route, `receivables/statement.get.ts` (`balance`); `statement-pdf.ts`, `money-pdf.ts` (foot); `Payment/BalanceLines.vue` (new); `payments/index.vue`, `payments/account.vue`; `core/shared/ai/ask.ts`, `core/server/api/ai/ask.post.ts`, `app/components/ai/AskTheHoa.vue` | §5A.7, §5.7.3 | The page, My account, the statement PDF and an Ask the HOA answer give the same three numbers for the two-unit test owner (one bank payment on its way, held credit); while QuickBooks leads (sandbox link, or seeded in tests) all four say "as of" the same day |
| 6b | 2.8 | **Opus** | §2.9 | `core/shared/billing/pay-ahead.ts` (new), `engine.ts` (`scheduleLinks`, `existingScheduleKeys`), `pending-payments.ts`, `core/server/utils/pay-ahead.ts` (new), `pay-quote.ts`, `quote.post.ts`, `paymentintent.post.ts`, `webhook.post.ts` (post before booking), `scripts/billing-worker.ts` (shared key functions, `dedupe_key`, on its way), `my-charges/index.get.ts`, `money/owner-balance.ts`, `money/my-account.ts`, `Payment/Methods.vue` | §2.9.10 | A 12-month bank payment posts twelve months by fund at one $3 fee; the next worker run makes none of them again; an abandoned payment posts nothing; books check green |
| 7 | 2.5 | Sonnet | §6 | `preferences.ts`, `notify.ts`, `payment-notify.ts`, `posted-notices.ts` (new), `billing-worker.ts`, `fund-assessments.ts`, `charges/index.post.ts`, `webhook.post.ts` (on its way, failed), `Profile/EmailPreferences.vue` | §6.6 | Each §6.1 notice arrives in the test inbox; push for posted and received; the optional four switch off |
| 8 | 2.6 | Opus | all | Review of every Phase 2 path; the security review skill over the diff of 2.2a, 2.3 and 2.4 routes | `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm audit:all`, `check:books` on demo, demo-classic, payments-test; `check:phone --role` owner, tenant at 375/768/1024/1440, light and dark | Browser walk as owner, two-unit owner, representative and tenant at 375 and 1280, light and dark; plan §9 tap counts recorded (pay everything with a saved bank: 2; turn on autopay after paying: 2); findings fixed or listed in the plan |

Order notes: 2.4 depends only on 2.0 and may run before 2.2 if the conductor
prefers (it touches `statement.ts` and `books-check.ts`, which 2.2a's rule 9
also touches: never at the same time). 2.5 after 2.3 (its autopay notices
name the card). 2.3's apply stop does not block 2.4 or 2.5. **2.7 needs 2.4**
(My account, the statement's lines, `money-pdf.ts`) and comes before 2.5
(one writer at a time; 2.5's `posted-notices.ts` interest rule, §5.7.3, is
2.5's, and 2.7 touches no notice file). 2.6 reviews 2.7 too and adds an Ask
the HOA balance question to its walk. 2.2a's `planPayment` booking (D-60)
must land before 2.6's "preview equals booking" check.

## 14. Names assumed from 4.9 (2.0b)

4.0b is amending spec-payments-desk at the same time; until it is committed
this spec uses the plan's 4.9 row and assumes where the row names nothing.
The 2.x worker re-reads spec-payments-desk first and renames to match.

| Thing | Name used here | Source |
|---|---|---|
| Interest charge type | `request_type: interest` | Plan 4.9 (b), §13 item 1 |
| Collection cost charge type | `request_type: collection_cost` | Plan 4.9 (c), §13 item 1 |
| The apply-order field | `hoa_organizations.allocation_order` | Existing field; plan §13 item 1 |
| 4.9's order value | `interest_first` (confirmed by desk spec D-44) | The row names the order, not the value |
| Interest switch and rate | `interest_enabled` boolean and `interest_rate` decimal, percent a year (confirmed by desk spec §19, with `interest_rate_history`) | Plan §13 item 1 "the interest rate and switch" |
| The charge an interest line accrues on | `source: interest` with `source_id` = the parent charge (settled by desk spec 4.0b §19; replaces the assumed `source_id` (with `source: interest`)) | Desk spec §19 |
| Accrual posted when the intent is made | assumed (§5.7.2) | Plan 4.9 (b) "brought up to the day in every quote" |

Answered by desk spec 4.0b (conductor, 2026-12-12): (1) yes, dues-only autopay includes interest whose parent is `monthly_dues` (desk §19), so the authorization text gains the word in 4.9; (2) under `interest_first`, fines and other charges come after assessments, oldest first (desk D-44). Handed to 4.9 / 4.0b from this amendment: (1) whether dues-only autopay
("Monthly dues and their late fees") also pays interest on those dues; if so,
`autopayAuthorizationText` gains the word and its `text_version` moves;
(2) the rank of `fine` under 4.9's order (the statute names interest, late
fees, costs and assessments only); (3) `ORDER_RULES[interest_first].pinned`
and `applyOrderCompare`'s ranks (§2.8.4).
