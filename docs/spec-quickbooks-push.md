# Spec — QuickBooks both ways (Track Q)

Status (2026-12-22): **frozen**, not deleted. HOA Connect keeps the books itself (`docs/plan-fund-ledger.md`); everything here runs only with `QUICKBOOKS_PUSH=1`, off by default.

Plan: `docs/plan-payment-options.md` §3.3, §3.3a, §3.4, packages Q.0–Q.6. Research: `docs/research/payments-options/quickbooks.md`. Builds on `docs/spec-quickbooks.md` (the mirror, built) and amends its decisions 3, 6 and 12. Sister spec: `docs/spec-payment-options.md`. Written 2026-12-20.

> One owner per record. What HOA Connect owns, it writes to QuickBooks once. What QuickBooks owns, HOA Connect copies. Neither edits the other's.

**Setup B** = link `mode: app_leads`: HOA Connect bills. **Setup C** = `mode: quickbooks_leads`: the bookkeeper bills. **Ours** = a row HOA Connect made. **Theirs** = a record made in QuickBooks. **Hold** = something a person has to settle.

## 1. Plan claims re-checked

1. **The lock has 41 sites in two helpers**, not one: `requireNoAccountingLead` (21 calls; the survey's list leaves out `utils/payout-accounts.ts:45`) and `refuseWhileQuickbooksLeads` (20). §6 gives each a record kind.
2. **The webhook already reads both formats** (`core/server/quickbooks/webhook.ts`). Q.3's half on that is done; add no code.
3. **The mirror must run before the writer.** If a write reaches QuickBooks and the answer is lost, the next read finds the record by its marker and adopts it. So the writer is a phase of the existing sync pass, under the same lease, after the copy. No second cron.
4. **No write route needs an outbox call.** The writer compares our rows with what was written and queues the difference. A payment path that knows nothing of QuickBooks cannot be blocked by it, and a missed hook cannot lose a row.
5. **Fees are known per payment** (`payment_transactions.net_amount`, `convenience_fee`, `absorbed_fee`, `stripe_fee`), and per payout only when Stripe can itemise it (automatic payouts). §4.4 covers both.
6. **Not confirmed until Q.0** (no keys): `requestid`, `Transfer`, `invoiceLink`, `TxnSource`, a payment linked to a journal entry. Each is behind one function in the adapter, with the fallback named in §9.

## 2. Records

`scripts/add-quickbooks-push.ts`, `pnpm add:quickbooks-push`, idempotent, **dry run unless `--apply`**, style of `scripts/create-quickbooks.ts`. New collections at permission level none. Dry run saved to `docs/notes/payment-options-dry-run-q.txt`. Types hand-written in one marked block (`// >>> quickbooks-push`).

**Flag**: `quickbooksPushOn()` in `core/server/utils/quickbooks.ts`, true only with `QUICKBOOKS_PUSH=1`. **Off by default.** Off: every route, the lock and the sync behave exactly as today and no new field is named in a read. New routes answer 503 `quickbooks_push_not_ready`.

### 2.1 `quickbooks_outbox` (new): one row per thing written

| Field | Type | Null / default | Notes |
|---|---|---|---|
| `id` | uuid | | |
| `organization` · `link` | M2O CASCADE · M2O `quickbooks_links` CASCADE | required | |
| `kind` | customer · invoice · invoice_update · invoice_void · payment · money_back · credit · fee · payout · fund_transfer | required | |
| `source_collection` · `source_id` | string ≤ 40 · uuid | required | The row of ours |
| `dedupe_key` | string ≤ 160, unique | required | §3.2 |
| `request_id` | string 40 | required | First 40 hex of SHA-256 of `dedupe_key`; sent as `requestid` |
| `payload_hash` | string 64 | required | Of the planned record, to see a later change |
| `amount` · `day` · `label` | decimal(12,2) · date · string ≤ 160 | null | For the screen: "Dues, Unit 4B" |
| `status` | waiting · sending · unknown · sent · needs_person · not_needed | waiting | |
| `reason` | string ≤ 40 | null | A code from §3.5; words are made on read |
| `attempts` · `next_try` | integer · timestamp | 0 · null | |
| `lease_until` | timestamp | null | Of the row while `sending` |
| `qbo_entity` · `qbo_id` · `sync_token` | string · string · string | null | Once written |
| `sent_at` · `date_created` · `date_updated` | timestamp | | |

### 2.2 `quickbooks_holds` (new): what a person settles

`id`, `organization` CASCADE, `link` CASCADE, `hold_key` (unique, `<realm>:<Entity>:<id>`), `reason` (possible_duplicate · recorded_in_quickbooks · billed_in_quickbooks · changed_in_quickbooks · deleted_in_quickbooks), `qbo_entity`, `qbo_id`, `qbo_customer_id`, `label` ≤ 160, `amount`, `day`, `transaction` (M2O `payment_transactions`, SET NULL: the row it may duplicate or that was changed), `charge` (M2O `payment_requests`, SET NULL), `status` (open · settled), `decision` (same · separate · ignore · restore), `settled_by`, `settled_at`, `date_created`.

### 2.3 `quickbooks_account_map` (new): where things post

`id`, `organization`, `link` CASCADE, `map_key` (unique, `<link>:<role>:<fund or any>:<type or any>`), `role`, `fund` (M2O `finance_funds`, SET NULL), `request_type` (string, null), `qbo_id`, `qbo_name`, `date_created`, `date_updated`.

| Role | Per | QuickBooks list | Needed for |
|---|---|---|---|
| `item` | fund and charge type; falls back to fund, then to any | Item | invoices (B) |
| `credit_item` | community | Item | credits (B) |
| `class` · `location` | fund, optional | Class · Department | every line, if the company tracks them |
| `receivable` | community | Account (Accounts Receivable) | money sent back |
| `clearing` | community | Account (Bank or Other Current Asset) | online payments |
| `fee` | community | Account (Expense) | processing fees |
| `bank` | fund | Account (Bank) | payouts, Zelle and ACH, transfers |
| `undeposited` | community, optional | Account | checks and cash; left out = QuickBooks' own Undeposited Funds |

### 2.4 Fields on existing collections

| Collection.field | Type | Default | Notes |
|---|---|---|---|
| `payment_requests.origin`, `payment_transactions.origin` | app · quickbooks | null | Null = from before the link |
| `fund_transfers.origin`, `.qbo_realm`, `.qbo_id` | as above, string, string | null | |
| `stripe_payouts.qbo_realm`, `.qbo_id` | string | null | |
| `quickbooks_links.offline_recorder` | app · bookkeeper | app | |
| `quickbooks_links.push_from` | date | null | Nothing of ours dated before it is written. Null = writing not started |
| `quickbooks_links.push_state` | off · on · paused | off | |
| `quickbooks_links.active_key` | string, unique | null | `<environment>:<realm>`; null once frozen; `demo:<org>` for the sample |
| `quickbooks_links.status` | adds `confirming` | | Signed in, not yet confirmed; nothing is copied |
| `quickbooks_links.tracking` | JSON | null | `{ classes, locations }`, read from the company's preferences |

`payment_requests` and `payment_transactions` already have `qbo_realm`, `qbo_id`. Export map: the three collections, direct, `BOTH`. Ledger (board): `quickbooks_writing_started`, `quickbooks_owner_changed` ("QuickBooks payments are now recorded by the bookkeeper, by {actor}."), `quickbooks_hold_settled` (no household named).

**Origin** is stamped by whoever first handles the row: the mirror writes `quickbooks`, the planner writes `app` when it queues it. Reads use `originOf(row, link)` (`core/shared/quickbooks/origin.ts`): the stored value, else `quickbooks` when `source` is `quickbooks` or the intent id starts `qbo_`, else `app` when dated on or after `push_from`, else null. So nothing waits on the stamp.

## 3. Pure planning — `core/shared/quickbooks/push.ts` (Q.2)

No Directus, no fetch, no clock. Cents.

### 3.1 Shape

```ts
export type PushKind = "customer" | "invoice" | "invoice_update" | "invoice_void" | "payment" | "money_back" | "credit" | "fee" | "payout" | "fund_transfer";
export interface PushIntent { kind: PushKind; source: { collection: string; id: string }; dedupeKey: string; label: string; cents: number; day: string; record: QboWrite; hash: string }
export interface PushWait { source: { collection: string; id: string }; kind: PushKind; reason: WaitReason; subject?: string }
export interface PushState {
  link: { realm; mode; offlineRecorder; pushFrom; environment; tracking };
  charges: OurCharge[]; transactions: OurTransaction[]; allocations: OurAllocation[];
  payouts: OurPayout[]; transfers: OurTransfer[];
  customers: CustomerMatch[]; accounts: AccountMap;
  outbox: OutboxLite[]; holds: HoldLite[];
}
export function planPush(state: PushState): { intents: PushIntent[]; waits: PushWait[]; notNeeded: string[] };
```

`QboWrite` is a union of plain records in our words (`{ entity: "Invoice", customerId, day, due, docNumber, lines, classId?, locationId?, note }`); only the adapter knows Intuit's field names.

**The law of this module**: applying the intents and planning again plans nothing.

### 3.2 What is written

| Our row | Written as | When | `dedupe_key` |
|---|---|---|---|
| Charge, origin app, setup B | Invoice; `DocNumber` `HC-` + first 12 hex of the id; one line; the fund's item, class, location; never emailed by QuickBooks | active, dated ≥ `push_from` | `inv:<charge>:<customer>` |
| The same charge, amount, due date or title changed | Update of that invoice | written, hash differs | `invu:<charge>:<hash 12>` |
| The same charge canceled, withdrawn or waived in full with nothing paid | Void | written | `invv:<charge>` |
| Moved to another household | Void, then a new invoice | | as above, new customer |
| Online payment, B and C | Payment to the clearing account | succeeded | `pay:<transaction>` |
| Zelle, ACH, wire, when HOA Connect records | Payment to the bank account it landed in (`bank` of the fund whose `pay_to` or feed account it is; else Operating. Order of evidence and waits: plan §7 Q14) | succeeded | `pay:<transaction>` |
| Check, cash, money order, when HOA Connect records | Payment to `undeposited`; the bookkeeper groups the deposit | succeeded | `pay:<transaction>` |
| Refund, bank return, lost dispute, bounced check | Journal entry dated the day it happened: debit `receivable` (that customer), credit the account the payment went to | reversal booked | `back:<transaction>:<refund_ref>` |
| Credit given to a household, setup B | Credit memo with `credit_item`, not applied | credit booked | `cr:<allocation>` |
| Processing fee | Journal entry between `fee` and `clearing` (§4.4) | | `fee:<payout>` or `feep:<transaction>` |
| Stripe payout | Transfer from `clearing` to the fund's `bank` | paid | `po:<payout>` |
| Fund transfer | Transfer between the two funds' `bank` accounts | done | `ft:<transfer>` |
| Transfer inside one bank account | With classes or locations: a journal entry on that account, one line each way. Without: `not_needed` | done | `ft:<transfer>` |
| A payment with no household yet | Nothing until it is assigned | | |

Rules:
- **Payments never change after writing.** A correction is money back plus a new payment.
- Money back is a dated entry, never a void: it does not reopen a closed month, and works for a part refund.
- **Applying a payment to invoices**: one line per invoice, cents from our allocations grouped by the charge's `qbo_id` (two charges copied from one invoice are one line). On our side a charge may reopen after money back while the invoice in QuickBooks stays paid; so the lines never apply more in all than the invoice's amount, and what is left is unapplied on the customer. The customer's balance is right either way.
- A charge dated before `push_from` has no invoice of ours: the payment's cents for it are unapplied, with `PrivateNote` naming the charge.
- Test money never reaches a real company: a transaction or payout is written only when `livemode` matches the link (`production` ↔ live; `sandbox`, `demo` ↔ test). Offline rows have no `livemode` and are written.
- `note` starts `HOA Connect hc:<source id>`. That is the marker of §5.
- An owner's name goes to QuickBooks only as the customer the match already points to. Nothing else about the household is sent.

### 3.3 Order

Within a pass: customer, invoice, update, payment, credit, money_back, invoice_void, fee, payout, fund_transfer; then by day, then id. A payment whose invoice is queued waits for it (`invoice_waiting`).

### 3.4 Customers

Match in this order: a confirmed `quickbooks_customer_map` row for the charge's unit, then for its member when there is exactly one. None → wait `customer_missing`. The app creates a customer only when a person clicks **Add to QuickBooks** (one, or all missing): `customer` intent, `cust:<unit>`, display name "4B Reyes", which then becomes a confirmed match.

### 3.5 Waiting reasons and their words (`push-words.ts`)

| Code | Words | Way out |
|---|---|---|
| `customer_missing` | "Unit 4B has no match in QuickBooks." | Match it · Add to QuickBooks |
| `account_missing` | "Choose which QuickBooks account online payments go to." (per role) | Choose accounts |
| `invoice_waiting` | "Waiting for its invoice to be written first." | — |
| `possible_duplicate` | "QuickBooks may already have this payment." | Look at it |
| `payout_unknown_items` | "This payout has $12.00 we can't name." | Check in Stripe |
| `closed_period` | "QuickBooks' books are closed for March." | Write as a credit dated today · Reopen in QuickBooks |
| `refused` | "QuickBooks refused this: …" (its message, 200 characters, plain text) | Try again |
| `quickbooks_down` · `rate_limited` | "QuickBooks isn't answering. We'll try again at 2:20 PM." | Try again |
| `sign_in` | "QuickBooks needs you to connect again. Nothing is lost." | Connect again |

### 3.6 Possible duplicates and holds — `core/shared/quickbooks/holds.ts`

`classifyIncoming(object, ctx): "ours" | "copy" | HoldReason`, for each payment the copy reads:

1. Its id is one we wrote, or its note carries our marker → **ours**: skipped by the mirror. If amount, customer or day differ from what was written → hold `changed_in_quickbooks`; voided or deleted → `deleted_in_quickbooks`.
2. The same customer, the same cents, within 3 days either way of a payment of ours (written or waiting) that no other hold already claims → hold `possible_duplicate`, naming our payment. While it is open and ours is unwritten, ours waits.
3. Payments made with a QuickBooks invoice link (`TxnSource` says Intuit payment) while setup C has that method on → **copy**.
4. The bookkeeper records offline payments → **copy**.
5. Else → hold `recorded_in_quickbooks`: our side records payments, and someone entered one there.

Invoices and credit memos: in C → copy (as today). In B, ours → rule 1; theirs → hold `billed_in_quickbooks`, never billed to an owner by us.

Settling (`settleHold(hold, decision, state)`):

| Decision | Offered for | Does |
|---|---|---|
| `same` | possible_duplicate | Ours unwritten: takes that QuickBooks id, its outbox row becomes `not_needed`. Ours already written: nothing is changed; the screen says "Delete payment 1042 in QuickBooks", and the hold closes when the copy sees it gone |
| `separate` | possible_duplicate, recorded_in_quickbooks | The payment is copied like any other |
| `ignore` | recorded_in_quickbooks, billed_in_quickbooks | Never copied, never asked again |
| `restore` | changed_in_quickbooks, deleted_in_quickbooks | Ours is written again (`…:r<n>` on the key). For payments only when deleted |

Nothing is ever merged or dropped by the app.

## 4. Where the money goes

### 4.1 What an owner's balance counts (replaces decision 12's balance rule)

`core/shared/quickbooks/owner-view.ts` takes `{ mode, link }` instead of `leads`:
- **B**: the app's own books. Everything counts as without QuickBooks.
- **C**: charges copied from QuickBooks count; charges the app made before connecting are listed and not counted (unchanged). Credits count when they are the mirror's, **or** come from a payment whose `originOf` is `app` and which is dated on or after `push_from`.

`payableOnline`: B, any open charge. C, a copied charge with a `qbo_id` and an online method on.

### 4.2 The mirror beside our rows

`planUpserts` changes in three ways: `MirrorChargeRow` and `MirrorTxRow` gain `origin`; a row with origin `app` is never updated, voided or reallocated by the mirror; its allocations count when a copied charge's paid amount is worked out. If an invoice is cut below what was paid through us, the extra stays on our payment and shows as a hold `changed_in_quickbooks`.

In B with the bookkeeper recording, a copied payment's `LinkedTxn` invoice ids resolve to our charges by `qbo_id`. `chargeOf` must read `source` and `origin` from the row, not assume `quickbooks`.

### 4.3 The clearing account

Money in by a payment and out by a payout; it is zero when every payout has landed. The status screen shows "On its way from Stripe: $1,250.00", which is our own sum of payments not yet in a paid payout, for the bookkeeper to compare.

### 4.4 Fees

The payment is written at what it paid off (gross less the owner's fee), so an owner's fee never touches their balance.
- **Automatic payout, itemised**: one fee entry per payout: payments in it, less money sent back in it, less the payout's amount. Positive: debit `fee`, credit `clearing`. Negative (owners' fees came to more than Stripe's): the other way round. Zero: no entry. An item in the payout that is not a payment, refund, return, dispute or application fee → wait `payout_unknown_items`, both the fee and the payout.
- **Routed or manual payout** (Stripe cannot say what is inside): one fee entry per payment, from `net_amount`, the day the payment settled; then each payout is its transfer alone. A community uses one way or the other, by whether it has routed payouts; `payout_account` on the payout decides.

### 4.5 Which bank account

`bank` for the fund. A routed payout: the fund that uses its `payout_account`; when the funds sharing it map to different QuickBooks accounts, wait `account_missing` naming them. An automatic payout: Operating.

## 5. Writing — `core/server/quickbooks/push.ts` (Q.4)

A phase of `runSyncPass`, only with `push_state: on` and mode, status `live`, after the copy finished without error:

1. **Read** the state in one batch: our rows with `date_updated` or `date_created` since the last finished phase less one hour, plus every source with an outbox row not `sent`; the outbox rows and holds for them; the maps. The first phase reads from `push_from`. Cursor in `backfill_cursor.push`.
2. **Plan** and upsert outbox rows. A duplicate key is a no-op. Waits are stored as rows with status `needs_person` or `waiting` and their reason, so the screen has one list.
3. **Send**, one at a time, while the budget holds and at most 100 a pass: set `sending` with a 2-minute lease by a filtered update (status and `attempts` unchanged since read); send; store id, token, `sent`; then `qbo_realm`, `qbo_id`, `origin` on our row.

**When the answer is lost** (timeout, crash, lease run out): `unknown`. An unknown row is not sent again until a copy that **started after** the attempt has finished: if the copy met the marker, it adopts the id (`sent`); if not, the row is sent again with the same `request_id`. Two protections, so one failing is not a double entry.

**Retries**: 429 and 5xx: 1, 5, 20, 60 minutes, then hourly; after 24 hours the screen shows it first. 400-type refusals: `needs_person`, `refused`. A stale token (`SyncToken`): read the record once and retry once, then hold `changed_in_quickbooks`. 401: the link becomes `failing`, every row keeps its place.

A failure here never fails the copy, a payment or a route.

**Limits**: sends share the adapter's limiter; the copy keeps its reserve (`PAGE_RESERVE_MS`).

### 5.1 Adapter — `core/server/connections/quickbooks.ts` (Q.3)

```ts
export interface AccountingPush {
  write(record: QboWrite, opts: { requestId: string }): Promise<{ id: string; syncToken: string }>;
  update(record: QboWrite, ref: { id: string; syncToken: string }, opts: { requestId: string }): Promise<{ id: string; syncToken: string }>;
  voidInvoice(ref: { id: string; syncToken: string }, opts: { requestId: string }): Promise<void>;
  readOne(entity: "Invoice" | "Payment", id: string): Promise<{ id: string; syncToken: string } | null>;
  invoiceLink(id: string): Promise<string | null>;
  accounts(): Promise<Array<{ id: string; name: string; type: string; active: boolean }>>;
  departments(): Promise<Array<{ id: string; name: string }>>;
  preferences(): Promise<{ classes: boolean; locations: boolean }>;
}
```

Replaces the placeholder in `categories.ts`. `api()` gains `method` and `body`; a POST that got a 401 refreshes once and repeats with the same `requestid`. **A POST that timed out throws `OutcomeUnknown`**, never a plain failure. Refusals throw `PushRefused { code, message }`; code 6210 (closed books) → `closed_period`. `toQbo(record)` is pure, in `core/shared/quickbooks/to-qbo.ts`, and tested against fixtures. Invoices are sent with `EmailStatus: "NotSet"` and no billing email: **QuickBooks never emails an owner because of us**.

Demo adapter: an in-memory company that keeps what it is given for the process, answers the same ids for the same `requestId`, and has a bank, clearing, fee and receivable account, so the sample company can be walked in B and in C.

## 6. The lock, per record (Q.4)

`core/shared/quickbooks/owners.ts`:

```ts
export type RecordKind = "charge" | "credit" | "online_payment" | "offline_payment" | "fund";
export type Owner = "app" | "quickbooks" | "other_system";
export function ownersOf(i: { setup: PaymentSetup | null; link: { mode; status; offline_recorder } | null }): Record<RecordKind, Owner>;
```

| | charge | credit | online_payment | offline_payment | fund |
|---|---|---|---|---|---|
| No link, or frozen, or `confirming` (A, or B and C before connecting) | app | app | app | app | app |
| **B**, HOA Connect records | app | app | app | app | app |
| **B**, the bookkeeper records | app | app | app | quickbooks | app |
| **C**, HOA Connect records | quickbooks | quickbooks | app | app | app |
| **C**, the bookkeeper records | quickbooks | quickbooks | app | quickbooks | app |
| **D** | other_system | other_system | other_system | other_system | app |

`core/server/utils/quickbooks.ts` gains `readBatchWithOwners(batch, specs, orgId)` → `{ read, owners, link }`, `ownersFor(orgId)`, `requireOurs(orgId, kind)` and `refuseNotOurs(owner, kind)`. Refusals are 409 with `reason`: `quickbooks_leads` (charge, credit), `bookkeeper_records` ("Your bookkeeper records these payments in QuickBooks."), `other_system_leads` ("Bills and payments are kept in another system."). `payment_setup` is read only while `paymentOptionsOn()`. The old two helpers stay as wrappers for kind `charge` until the last site is moved, then go.

`leadFilter` also excludes `confirming`; its meaning is now "QuickBooks bills". **The `quickbooks_leads` flag on the community keeps that meaning** (setup C only), so the permission on `payment_schedules` needs no change.

Every site:

| Kind | Sites |
|---|---|
| `charge` | `money/charges/{index.post,bulk.post,[id].patch,[id]/waive.post,[id]/withdraw.post,[id]/move.post}`; `money/schedules/{index.post,preview.post,[id].patch}`; `money/{unit-rates.patch,fines/index.post,collection-rules.patch,charge-asks.patch,will-post/skip.post,reminders.post}`; `money/payment-plans/preview.get`, `utils/payment-plans`; `funds/assessments/index.post`; `utils/{launch-kit,opening,past-books,bookkeeper-pack}`; `money/autopay/index.post`; approvals `decide` and `retry` for waive, move, opening, plan |
| `credit` | `money/credits/index.post`; approvals for credit |
| by the payment | `money/refunds/index.post`, `payments/[id].patch`, `payments/[id]/reverse.post`, approvals for refund: `online_payment` when `method` is online, else `offline_payment`; a payment whose origin is `quickbooks` is refused always (409 `quickbooks_mirrored`) |
| `offline_payment` | `payments/record.post`, `payments/[id]/assign.post`, `bank/transactions/[id]/{record-payment,record-unidentified}.post`, W.5's payment import |
| `online_payment` | `utils/pay-quote` |
| `fund` | `utils/payout-accounts`, `funds/sweep/moved.post`, `funds/[id].patch` (opening balance) |
| no lock | `money/autopay/index.delete`: a person may always stop autopay |

Readers: `billing-worker.ts:1248`, `remind-now.ts:159`, `reminders.ts:636,762` follow `charge` (B bills and reminds as usual; C and D do neither; **autopay runs only where charge is `app`**). `member-balance.ts:56`, `my-charges/*`, `money-approvals.ts:1235` use §4.1. `pay-link-issue.ts:60`, `pay-links.ts:401`, `pay-cta.ts:34` follow `online_payment` and `payableOnline`: in C a pay link may be issued for a copied charge.

Online pay in C: the sheet pays copied charges; the quote re-reads nothing from Intuit. The household is told "Shown in QuickBooks within about 10 minutes."

## 7. Connecting (§3.3a guard rails)

- **One to one.** `active_key` is unique. The callback looks for a live link of another community with the same key → `?error=company_linked`. The page then asks `GET quickbooks/index`, which names the other community only when the person has access to both; otherwise "This QuickBooks company is already linked to another community."
- **Confirm first.** With the flag on, the callback stores the link as `confirming` with no copy. The page shows the company's name: "Is this **Lenox Plaza**'s QuickBooks?" **Yes, Connect It** → `POST quickbooks/confirm`: status `backfilling`, mode from the setup chosen on Ways to pay (`quickbooks_app_bills` → `app_leads`, else `quickbooks_leads`), `offline_recorder` from `payment_options`. **No** → `POST quickbooks/cancel`: token revoked, connection and link removed. A link left `confirming` for 24 hours is cancelled by the next sync cron.
- **Who.** `canConnect`: an admin, or a manager membership holding the new grant `quickbooks` ("Connect QuickBooks", in `AREAS`, off for every preset). `canDisconnect` and `canChangeCompany`: admin only. `canChoose` (who bills, who records) and `canMapAccounts`: admin. `canSettle` and `canMatchCustomers`: admin or `billing`.
- **A shared company file.** The connect screen says before Intuit's page: "This works when {community} has its own QuickBooks company. If your bookkeeper keeps several associations in one company, use Another system for now", linking to the setup choice.
- A manager who leaves takes nothing: the link belongs to the community; `connected_by` is history only.

### 7.1 Choosing who does what

`POST quickbooks/choices { bills?, records?, pushFrom? }`, admin. Writes `mode`, `offline_recorder`, `payment_setup`, `payment_options.offline_recorder` together (the last two only while `paymentOptionsOn()`), a ledger event, and the flag. From `bills` changing: rows already copied or written keep their origin and stay as they are; only new ones follow the new owner. It is refused while anything is `sending` or `unknown` (409 `writing_now`).

**Start writing**: `POST quickbooks/push { state: "on", from }`. Allowed once every account role in use is chosen. `from` defaults to today, may not be before `books_start_date`. The page shows what the first pass will write ("42 invoices, $14,700.00; 3 payments, $1,050.00") from `planPush`, and says: "Balances from before this date are your bookkeeper's to enter." `paused` stops sending and keeps queueing.

## 8. Routes and pages

Under `core/server/api/org/quickbooks/`; the existing gate; demo community read only.

| Route | Gate | Does |
|---|---|---|
| `confirm.post` · `cancel.post` | canConnect | §7 |
| `choices.post` · `push.post` | admin | §7.1 |
| `accounts.get` · `accounts.put` | admin | Lists from QuickBooks, our map, suggestions by name and type; writes the map |
| `outbox.get` | canReadStatus | Counts and up to 100 rows, needs-a-person first, words from §3.5 |
| `outbox/[id]/retry.post` | canSettle | `{ as?: "credit" }` for a closed month |
| `holds.get` · `holds/[id]/settle.post` | read · canSettle | `{ decision }` |
| `customers/create.post` | canMatchCustomers | `{ unitIds }`, at most 200 |
| `GET /api/org/money/my-charges/[id]/quickbooks-link` | the household | `invoiceLink`, for a copied charge, setup C, method on. 404 when QuickBooks gives none. Never stored |

`disconnect.post` also sets `active_key: null`, `push_state: off`; unsent rows stay for the record and are listed once in the answer ("3 were not written").

**Setup › QuickBooks** (`app/components/QuickBooks/`), in this order:
1. **Status**: company, "Up to date, 2:10 PM", and one line: "3 things need you" or "Nothing is waiting".
2. **Needs you** (`QuickBooksWaiting.vue`): holds and waits, each a plain sentence and its button. A possible duplicate shows the two payments side by side: **Same Payment**, **Two Payments**.
3. **Who does what** (`QuickBooksChoices.vue`): who sends bills; who records Zelle, checks and cash. Beside it a drawing of three lines, Bills, Online payments, Other payments, each an arrow from the maker to the copy, redrawn as the choice changes.
4. **Accounts** (`AccountMapping.vue`): one question per role in words ("Where should online payments wait until Stripe pays out?"), suggestions chosen, **Ask your bookkeeper** which copies the questions as text.
5. **Writing to QuickBooks**: start, pause, start date, first-pass preview.
6. Customers, funds, runs, as built.

Board seats see 1 to 3 without buttons. W.6's list reads `needsYou` from the same count.

On a charge or payment, staff see "In QuickBooks as HC-8f3a…" or "Waiting for QuickBooks"; owners do not.

## 9. Fallbacks until Q.0

| Unknown | Built as | If it fails in the sandbox |
|---|---|---|
| `requestid` replay | sent on every write | §5's adoption alone |
| `Transfer` | Transfer | Journal entry between the two accounts: one branch of `toQbo`, `transferAs: "transfer" \| "journal"` |
| `DepositToAccountRef` on Payment | set | Undeposited, and the payout says so |
| `invoiceLink` | asked with `include=invoiceLink` | 404: the method stays not live |
| `TxnSource` | rule 3 of §3.6 | Those payments become holds |
| Class and location on a journal line | set when tracked | Left out, stated on the accounts screen |

## 10. Tests

| File | Cases |
|---|---|
| `tests/shared/quickbooks-owners.test.ts` | the §6 table, every cell; frozen; confirming |
| `tests/shared/quickbooks-push.test.ts` | each row of §3.2; each rule under it; order; each wait; **plan, apply, plan = nothing** for every kind |
| `tests/shared/quickbooks-push-books.test.ts` | a small in-memory QuickBooks fed by the intents: after random sequences (charge, pay, part pay, refund, return, waive, credit, move, payout; seeded), each customer's balance equals the household's and clearing is zero once payouts land |
| `tests/shared/quickbooks-holds.test.ts` | 3 days held, 4 not; other customer or cents not; marker adopts; each decision; two candidates, one claim |
| `tests/shared/quickbooks-origin.test.ts` | `originOf`; owner balance in B and C, with an online payment not yet stamped |
| `tests/shared/quickbooks-to-qbo.test.ts` | each entity against a fixture; never an email address; note marker; doc number ≤ 21 |
| `tests/shared/quickbooks-mirror.test.ts` (extend) | our rows never updated; our payment counts on a copied charge; ours resolves by `qbo_id` |
| `tests/server/quickbooks-push-worker.test.ts` | lost answer then adopted; lost then sent again with the same `request_id`; two workers, one send; 429, 5xx, 400, 401, 6210; a failing send leaves the copy `ok`; budget; test money and a production link |
| `tests/server/quickbooks-adapter.test.ts` (extend) | write methods, fetch stubbed; timeout → `OutcomeUnknown` |
| `tests/server/quickbooks-lead-lock.test.ts` (rewrite) | §10.1; every site of §6 in B, C (both recorders) and D; flag off = today |
| `tests/server/quickbooks-connect-guards.test.ts` | second community refused, name only with access to both; nothing copied while `confirming`; grant connects and cannot disconnect; cancel revokes |
| `tests/server/quickbooks-choices-routes.test.ts`, `quickbooks-waiting-routes.test.ts` | gates; four fields move together; retry, settle, create customers |
| `tests/server/online-pay-quickbooks.test.ts` | C pays a copied charge, the transaction is `app`, one Payment is planned; an app charge from before is refused; B pays as usual; a QuickBooks outage does not touch the payment route |
| `tests/components/quickbooks-choices.test.ts`, `quickbooks-waiting.test.ts` | the drawing's words; side by side |

### 10.1 The plan's §3.3 table, one named test per cell (`quickbooks-lead-lock.test.ts`)

| Record | B | C |
|---|---|---|
| Charge | "B: an app charge is allowed and planned as an invoice" · "B: an invoice made in QuickBooks is held, not billed" | "C: an app charge is refused, a QuickBooks invoice is copied" |
| Online payment | "B: online payment writes one payment on the invoice" | "C: online payment on a copied invoice writes one payment" |
| Zelle, check, cash | "B: app records, a QuickBooks entry is held" · "B: bookkeeper records, the app's record screen is refused, the payment is copied on our charge" | the same two for C |
| Credits, write-offs | "B: credit writes a credit memo; waiver updates or voids the invoice" | "C: credit and waiver refused; credit memo copied" |
| Fund transfers | "B: a finished transfer is written once" | "C: a finished transfer is written once" |
| Expenses, bills, payroll, tax | "B: no expense of ours is ever planned" | "C: no expense of ours is ever planned" |

## 11. Build rows

| Package | Files | Done when |
|---|---|---|
| **Q.1** Sonnet | §2: script, `package.json`, types, export map, ledger events, flag | Dry run saved; `export-collections`, `ledger-visibility` pass. Not applied |
| **Q.2** Opus | `core/shared/quickbooks/{push,push-words,holds,origin,owners,to-qbo}.ts`; `mirror.ts`, `owner-view.ts` (§4) | The `tests/shared/quickbooks-*` files |
| **Q.3** Sonnet | §5.1: `categories.ts`, `connections/{quickbooks,demo}.ts`, fixtures `tests/fixtures/quickbooks/write-*.json` | Adapter tests |
| **Q.4** Opus | `core/server/quickbooks/{push,sync}.ts`, `utils/quickbooks.ts`, every §6 site and reader | Worker, lock and online-pay tests, plus the tests of each touched route |
| **Q.5** Sonnet | §7, §8 | Guard, choices, waiting and component tests; walk on the morning list |
| **Q.R** Opus | — | Reads §5's lost answer, §3.6, §4.4 and §6 first |

With `spec-payment-options.md`: Q.4 imports `PaymentSetup` as a type from `core/shared/payments/options.ts`. In the night run N3 works beside N2, so if that file is not on its branch, Q.2 declares the same union in `owners.ts` and the merge keeps W's.

## 12. Morning list

Apply Q.1 (Peter's yes in that session), `pnpm generate:types`, `pnpm snapshot:layout`, `QUICKBOOKS_PUSH=1`. Walk the sample company in B and in C, with both recorders; settle one possible duplicate each way; link one company to a second community. Then Q.0 and Q.6 with keys.

## 13. Taken overnight

1. Writing is planned from our rows on each sync pass; no write route calls it.
2. Writing starts from a date the admin picks; older balances are the bookkeeper's to enter.
3. Money sent back is a dated journal entry, never a void.
4. Zelle, ACH and wire post straight to the bank account; checks and cash to Undeposited Funds.
5. A customer is added to QuickBooks only when a person clicks.
6. No autopay, reminders or late fees from HOA Connect in setup C.
7. A payment entered in QuickBooks while HOA Connect records is held for a person, not copied.
8. Connecting is its own grant for managers and bookkeepers, off by default.
9. Test-mode money is never written to a real company.

For the bookkeeper to confirm with the first real community: the account defaults of §2.3 and one fee entry per payout.
