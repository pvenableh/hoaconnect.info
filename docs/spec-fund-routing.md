# Spec — Each fund's money in its own account (Phase 6 of plan-payments-easy)

Package 6.0 (Opus, 2026-12-13). Written from the code at `05c55756` (Phase 5 through 5.3a). Its
build order (§11) replaces the plan's 6.1–6.5 rows once committed.

An owner pays once (one bill, one Pay: plan §3 rule 3). The money lands in the community's own
Stripe balance, split by fund in our ledger. Phase 6 gets each fund's share to the bank account
that holds that fund: by **routed payouts** (one manual payout per account per day, for exactly
what that account's funds collected), or, where a community has not set that up, by the **guided
sweep** ("Move $640 from Operating to Reserve savings", confirmed by the bank feed). And each
community says **which law it follows** (Decided 11), so this and later rules read one field.

1033 Lenox (Florida condominium, Ch. 718, $1,600 a quarter billed monthly, Operating $1,280 /
Reserve $320 a quarter) is the first community this matters for.

**Not legal advice.** §2 reports what the statute text says and marks what needs counsel. The app
never tells a board it is compliant; it says what it does with the money and cites the text.

---

## 0. What the code does today (facts this spec builds on)

| Area | What exists | Where |
|---|---|---|
| Connect account | One Express account per community, `hoa_organizations.stripe_connect_account_id`, made in the community's own Stripe mode with `card_payments`, `transfers`, `us_bank_account_ach_payments`; `connect_onboarding_status`, `connect_charges_enabled`, `connect_payouts_enabled` mirrored by `account.updated` | `core/server/api/stripe/connect/account.post.ts`, `account-link.post.ts` |
| Charges | **Direct charges** on the connected account (Decided 10). The community's account pays Stripe's fee; the platform's share comes back as `application_fee_amount`. Per payment: `amount`, `convenience_fee` (owner-paid), `absorbed_fee`, `stripe_fee`, `platform_fee`, `net_amount`, `stripe_charge_id`, `payout`, `livemode` | `PaymentTransaction`, `paymentintent.post.ts`, `webhook.post.ts` |
| Split by fund | `payment_allocations` (`kind` `payment`/`credit`/`credit_applied`/`refund`, `fund`, `amount`, `date`, `dedupe_key`); a fee is never an allocation (plan §3 rule 2) | `core/shared/funds/allocate.ts`, `core/server/utils/allocations.ts` |
| Funds | `finance_funds`: `name`, `kind` (`operating`/`reserve`/`special_assessment`/`other`), `status` (`active`/`closed`), `opening_balance(_date)`, `owner_visible`, `purpose`, `accounting_class`. Exactly one Operating (`operatingFundOf`) | `core/shared/funds/balances.ts` |
| Bank feed | `bank_accounts` (Plaid or statements): `fund` (the fund it holds; null reads Operating), `receives_payments` (at most one: where Stripe payouts land), `mask`, `name`, `owner_visible`, `status` | `BankAccount`, `docs/spec-bank-accounts.md` |
| Who holds whose money | `dueBetweenFunds({ operatingFundId, accounts, allocations, expenses, transfers, funds })` → `[{ from, to, amountCents }]`: an allocation of fund F landing in an account holding H means H owes F; a bank pair of rows becomes a `fund_transfers` row (`source: bank_pair`, `from_account`, `to_account`) through the approval rule. Shown on the funds page today as "Operating owes Reserve" | `core/shared/bank/holdings.ts`, `GET /api/org/funds` |
| Transfers | `fund_transfers`: `from_fund`, `to_fund`, `amount`, `status` (`proposed`/`approved`/`rejected`/`done`/`void`), `approval`, `source` (`manual`/`bank_pair`), `from_account`, `to_account` | `FundTransfer`, `money-approvals.ts` |
| Payouts | `stripe_payouts` (4.5a): `stripe_payout_id`, `stripe_account`, `amount`, `status`, `arrival_date`, `automatic`, `destination_last4`, `bank_account`, `gross`, `fees`, `refunds`, `other`, `items`, `items_read_at`, `failure_message`, `livemode`, `bank_transaction`. `bookPayout` upserts on every `payout.*` event; a failed payout tells the treasurer once; **automatic** payouts are itemised from Stripe; manual ones cannot be (`GET /balance_transactions?payout=` is refused for them, R2) and "are left for the ledger (spec-fund-routing)" | `core/server/utils/payouts.ts`, `core/shared/billing/payout-items.ts` |
| Payout checks | Books rule 14 (payout rows), rule 17 (payout clearing: payments in it less fees, refunds and returns equal the payout; **manual payouts are out of rule 17 until this spec**), rule 19 (bookkeeper pack) | `core/shared/money/books-check.ts`, desk spec §7 |
| Law fields | `hoa_organizations.state` (free text, 2 letters on the Settings form), `regime` (`condominium`/`hoa`/`coop`), `governing_statute` (free text, "Fla. Stat. ch. 718"), `original_statute_cited`, `incorporates_future_amendments`; set by the governing-documents import (`scripts/create-governing-docs.ts`, `seed-governing-docs-1033.ts`), **read by no route or screen** | `HoaOrganization` |
| Late-fee preset | `collection_rules_preset` `fl_condo`/`fl_hoa` (4.9a): a one-time preset of late fee, interest and apply order, both citing § 718.116(3) / § 720.3085(3) | `core/shared/billing/collection-rules.ts` |
| Jobs | The billing worker runs from GitHub Actions (`billing-worker.yml`, 10:15 UTC daily); small jobs run as Vercel crons hitting a route with `x-cron-secret` (`vercel.json`) | `.github/workflows/`, `vercel.json` |
| Phase 5 | 5.4's "Go live with payments" has a `law` step (optional, reads this spec's field once it exists, else `state` and `regime` read-only) and a `funds` step ("from Phase 6 on, a payout account" per fund) | `docs/spec-payments-onboarding.md` §5.2, §6 |

**R2 (plan §12), what is proven in test mode:** manual payouts with `destination=ba_…` pay a chosen
external account; the platform can add more USD external accounts by API (`POST
/v1/accounts/{id}/external_accounts`, new one not default unless asked); direct and destination
charges both feed the balance; per-charge `available_on` is readable from the balance transaction;
test account `000111111116` fails a payout on purpose. **Unconfirmed:** whether the Express
dashboard lets the board add a second same-currency account (plan on the platform adding it by
API); an Express account can only be finished in Stripe's hosted onboarding, so one real Express
test account is onboarded in the browser before 6.2b (Decided 3).

---

## 1. Rules for every Phase 6 package

1. **Our ledger decides every amount.** Stripe cannot itemise a manual payout (R2), so each routed
   payout is planned from `payment_allocations`, stored with its lines before it is sent, and
   checked by the books check. No amount is typed by a person.
2. **Never more than the Stripe balance has.** The day's plan is capped at the connected account's
   `available` USD balance, to the cent. What does not fit waits for tomorrow.
3. **Restricted money first.** When the balance is short, accounts holding a reserve or special
   assessment fund are paid before Operating's (§4.5). This also keeps the floor in
   § 718.111(14) (§2.1) if the Stripe balance is ever read as a commingled account.
4. **A fee is never a fund's money** (plan §3 rule 2). Every fund other than Operating receives its
   allocations at full value; Stripe's fee, the application fee, the owner's convenience fee and any
   dispute fee settle in Operating (§4.3).
5. **Payouts go only to the association's own accounts** (plan §3 rule 8): external accounts on its
   own Connect account, added by an admin. Nothing in Phase 6 pays anyone else.
6. **Idempotent.** One routed payout per account per day under a Stripe idempotency key and a unique
   `route_key`; a rerun on the same day plans what is left and sends nothing twice.
7. **Test mode first.** Routed payouts run only where `fund_routing = routed`, which only the
   platform operator sets (as `payments_test_mode`). Turning it on for a live-mode community is
   Peter's stop (plan §7 rule 2).
8. Guards on every write, in order: role → `requireAnyModule(payments, funds)` →
   `requireNoAccountingLead` (except the law picker, which is not money) → demo read only. Reads
   batched (`readItemsBatch`).
9. Plain words: "Where each fund's money goes", "Reserve savings account ••6789", "Sent to Reserve
   savings", "Move $640 to Reserve savings". Never "routing", "external account", "destination" on
   a board screen.

---

## 2. The law: what Florida Statutes 718 and 720 say about keeping reserve money apart

Read from the 2026 Florida Statutes on the Legislature's sites on 2026-12-13:
[718.111](https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0700-0799/0718/Sections/0718.111.html),
[718.112](https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0700-0799/0718/Sections/0718.112.html),
[720.303](http://www.flsenate.gov/Laws/Statutes/2026/720.303),
[720.3085](https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0700-0799/0720/Sections/0720.3085.html).
Quotes are short fragments; read the full sentences at those pages.

### 2.1 Chapter 718 (condominiums)

- **§ 718.111(14), commingling.** "All funds collected by an association shall be maintained
  separately in the association's name." "For investment purposes only, reserve funds may be
  commingled with operating funds of the association." Commingled funds "shall be accounted for
  separately", and "a commingled account shall not, at any time, be less than the amount identified
  as reserve funds." A licensed manager "shall not commingle any association funds with his or her
  funds or with the funds of any other condominium association".
- **§ 718.112(2)(f)2.a.** The budget "must include reserve accounts" (subject to the waiver and
  component rules in (2)(f)).
- **§ 718.112(2)(f)3.** "Reserve funds and any interest accruing thereon shall remain in the reserve
  account or accounts", and may be used only for authorized reserve expenditures unless another
  use is approved in advance by a majority of all the total voting interests; for budgets adopted
  after 2024 a unit-owner-controlled association "may not vote to use reserve funds, or any interest
  accruing thereon, for any other purpose" in the cases that paragraph names.
- **§ 718.111(16)(b).** Reserve funds may be invested in certificates of deposit or depository
  accounts at a bank, savings association or credit union without an owner vote.
- **§ 718.111(11)(h).** Insurance or fidelity bonding of "all persons who control or disburse funds
  of the association", covering the most that will be in the custody of the association or its
  management agent at one time.
- **Not in the text:** any rule on how fast collected money must be deposited, on a payment
  processor or other third party holding it while a payment clears, or that reserves sit at a
  separate bank.

### 2.2 Chapter 720 (homeowners' associations)

- **§ 720.303(6)(b), (d), (f), (i)1.** Reserves are optional: the budget "may include reserve
  accounts"; an association is deemed to provide for them on approval of a majority of the total
  voting interests; the members may vote for no or lower reserves; a developer in control "may, but
  is not required to, include reserves".
- **§ 720.303(6)(h).** "Reserve funds and any interest accruing thereon shall remain in the reserve
  account or accounts" and are used only for authorized reserve expenditures unless another use is
  approved in advance by a majority vote at a meeting with a quorum.
- **§ 720.303(8)(a).** Funds held by a developer are kept "separately in the association's name";
  "Reserve and operating funds of the association shall not be commingled prior to turnover", except
  that reserve funds may be jointly invested and "must be accounted for separately". **(8)(b):** a
  developer in control may not commingle association funds with his own or another association's.
- **§ 720.303(8)(d).** A deposit collected from a member (for example for construction) "must be
  maintained separately and may not be commingled with any other association funds".
- **§ 720.3085(3)(b)** orders how a payment is applied (interest, late fee, costs, assessment;
  already built in 4.9). Nothing on where it is deposited.
- **Not in the text:** a commingling ban after turnover, a deposit-timing rule, anything on a
  payment processor.

### 2.3 Does either require the two-payment switch?

**No, on the text.** Neither chapter speaks to a payment processor or to money in transit between
an owner and the association's banks. What the text does say, and what Phase 6 does about it:

| Text | What the app does | Counsel? |
|---|---|---|
| Funds "maintained separately in the association's name" (718.111(14); 720.303(8)(a) before turnover) | The Stripe account is the association's own Express account (business type company, its name), not the platform's or a manager's. Direct charges (Decided 10) mean the platform never holds dues | No |
| Reserve and operating may be commingled "for investment purposes only" (718.111(14)) | One owner payment carrying an Operating line and a Reserve line sits in one Stripe balance for the days it takes to clear and pay out. The text does not say whether a processor's settlement balance is a "commingled account". The app accounts for it separately (allocations by fund), pays restricted accounts first (§4.5), never lets planned Operating payouts eat into what Reserve is owed, and pays each fund to its own account every day | **Yes: N-1** |
| "A commingled account shall not, at any time, be less than the amount identified as reserve funds" (718.111(14)) | Rule §1.3: reserve owed is paid before Operating's; an Operating payout is never planned while a restricted account is owed more than the balance left | Covered if the balance is a commingled account |
| Reserves "shall remain in the reserve account or accounts" (718.112(2)(f)3, 720.303(6)(h)) | Routed payouts put reserve money in the reserve account directly. The sweep never proposes Reserve → Operating; a returned payment's reserve share is taken from Reserve's next collections, not moved back out of the reserve account (§4.6) | **Yes: N-2**, for the rare case a fund has no next collections |
| Reserve and operating "shall not be commingled prior to turnover" (720.303(8)(a)) | A developer-controlled HOA is the one case where the text bans commingling with no investment exception | **Yes: N-3** |
| Member deposits kept separately (720.303(8)(d)) | Out of scope: Phase 6 routes assessments, not deposits. A future "deposit" charge type would need its own account | Noted |
| Fidelity bond covers funds in the custody of the association or its manager (718.111(11)(h)) | The board screen shows the most the Stripe balance has held in the last 12 months so the board can tell its insurer | No (a fact for the board) |

So Decided 11's default holds for both chapters: **A (one bill, one Pay, routed payouts or the
guided sweep)**. The two-payment switch (B) is not any law's default. It is also not a small
switch: two payments on one Connect account still land in **one** Stripe balance, so B only
separates money if Reserve has its own second connected account. §10 leaves B out of Phase 6 and
says what it would take.

---

## 3. The law your community follows (Decided 11)

### 3.1 The field

One new field, **`hoa_organizations.governing_law`** (string choice, null):

| Value | Shown as | Region picker |
|---|---|---|
| `fl_718` | Florida · Condominium (Chapter 718) | State Florida, kind Condominium |
| `fl_720` | Florida · Homeowners' association (Chapter 720) | State Florida, kind Homeowners' association |
| `fl_719` | Florida · Cooperative (Chapter 719) | State Florida, kind Cooperative: listed, **no rules applied yet** ("We don't apply Chapter 719's rules yet") |
| `other` | <State> · <kind> | Any other state: no state rules applied, said in one line |
| null | Not set | — |

The picker writes, in one route call, the **existing** fields too, so a community is never asked
twice (onboarding §6's note): `state` (two letters), `regime` (`condominium`/`hoa`/`coop`),
`governing_statute` ("Fla. Stat. ch. 718", only when empty or written by the picker before) and
`governing_law`. The Settings form's free-text State box becomes the picker's state menu; the
governing-documents import keeps writing `regime`/`governing_statute` and, when it writes
Florida + condominium or hoa, also sets `governing_law` if it is empty. Code reads **only**
`governing_law` for rules; `state`/`regime` stay for display and the documents feature.

Pure `core/shared/law/governing-law.ts`: `GOVERNING_LAWS`, `lawOf(org)` (the field, else derived
read-only from `state`+`regime` for display, never for rules), `lawLabel`, `lawTurnsOn(law)` (the
table in §3.2, with citations), `pickerToFields({ state, kind })`.

### 3.2 What each choice turns on

| | `fl_718` | `fl_720` | `fl_719`, `other`, null |
|---|---|---|---|
| Fund routing default | A (routed payouts where set up, else sweep) | A | A |
| Two-payment switch | Not offered (§2.3, §10) | Not offered | Not offered |
| Restricted-first payout order (§4.5) | On (always on; cited to 718.111(14)) | On | On |
| Reserve → Operating transfer | The transfer sheet says "Using reserve money for anything else needs a majority of all voting interests first (§ 718.112(2)(f)3). Attach the vote." and the approval asks for a document | Same, with "a majority vote at a meeting with a quorum (§ 720.303(6)(h))" | No text |
| Reserve fund expected | 5.4's `funds` step's detail says "Chapter 718 budgets must include reserve accounts (§ 718.112(2)(f)2.a)" when no reserve fund exists. Never blocks (waivers exist) | No hint (reserves optional) | — |
| Late-fee preset | The late fees card offers "Use Florida condominium rules" (the existing `fl_condo` preset) **once**, as a suggestion; never applied by itself (Decided 11: the preset stays one-time) | Offers `fl_hoa` | Nothing |
| Developer still in control | — | A yes/no on the picker ("Has the developer turned over control?"), stored in `governing_law_detail.turned_over`; "No" shows N-3's line on the funds page | — |

Who sets it: **an admin**, in Settings › Organization, section "The law your community follows".
Each change writes an `org_audit_log` line. 1033 Lenox: `fl_718` (Decided 11), set by 6.1a's apply
(data, after the schema). payments-test: `fl_718` (it already uses `fl_condo`).

5.4's `law` step reads `governing_law` once the field exists (`liveFieldsOf`), done when it is set,
still optional.

### 3.3 Screen

```
┌ The law your community follows ─────────────────────────────────────────────┐
│ State        [ Florida            ▾ ]                                         │
│ Kind         ( ) Condominium — Chapter 718                                     │
│              ( ) Homeowners' association — Chapter 720                         │
│              ( ) Cooperative — Chapter 719 (no rules applied yet)              │
│ This decides which Florida rules HOA Connect follows for reserve money and     │
│ late fees. It is not legal advice: check your declaration.      [Save]        │
└──────────────────────────────────────────────────────────────────────────────┘
```

Route: `PATCH /api/org/settings/governing-law` `{ orgId, state, kind, turnedOver? }` (admin).
`GET` is part of the existing org read.

---

## 4. Routed payouts: the daily rule, in cents

### 4.1 Accounts and the map

**Payout accounts** (`payout_accounts`, §9) are the bank accounts on the community's own Connect
account: Stripe external account `ba_…`, last 4, bank name, an optional link to the feed's
`bank_accounts` row (so a payout matches its bank row), `is_default` (Stripe's
`default_for_currency`), `status` (`active`/`failing`/`removed`).

**The map:** each fund names one payout account (`finance_funds.payout_account`). Several funds may
share one (Reserve savings and Roof assessment both in the savings account). A fund with no
account goes to the **default** account (Stripe's default, normally Operating's) and is **reported**
on the funds page and in each day's plan ("Roof assessment has no account: sent with Operating").
A closed fund keeps its account until what it is owed is zero.

### 4.2 What counts

For a community with `fund_routing = routed`, from `fund_routing_from` (the moment manual payouts
were switched on; money before it left in Stripe's automatic payouts):

- **In:** each `payment_allocations` row of `kind: payment` (and the credit side of an overpayment,
  which is Operating's until applied: `kind: credit` with no charge sits in Operating) whose payment
  is an online payment on this Connect account, `status: succeeded`, created at or after
  `fund_routing_from`, and whose Stripe balance transaction is **available**
  (`payment_transactions.available_on ≤ today`).
- **Out:** `kind: refund` rows of those payments (on their refund date), and returns (a bank
  dispute that unbooked the payment, 1.9) as negative rows for each fund the payment had.
- **Already paid:** each routed `stripe_payouts` row for the account that is not `failed` or
  `canceled`, by its stored `route_lines`.
- `credit_applied` moves money between a member's credit and a charge inside our ledger; it is
  money already in the balance and is not counted again (the credit's original payment counted).
  When held credit (Operating) is applied to a Reserve charge, that is a **move from Operating to
  Reserve**: counted as +Reserve, −Operating on the day it is applied.

### 4.3 The amount per fund, then per account

```
owed(f) = Σ available payment allocations to f
        − Σ refunds and returns of f
        ± credit moves into / out of f
        − Σ route_lines already sent for f
```

**Operating also carries the money that is not dues:**

```
owed(Operating) += Σ (convenience_fee − stripe_fee − platform_fee)   over counted payments
                 − Σ dispute fees, Stripe adjustments, refunds of fees
```

(negative when the community absorbs the fee). `owed(account) = Σ owed(f)` over the funds mapped
to it (unmapped funds on the default account).

### 4.4 Cap and the day's plan

`available` = the connected account's `balance.available` in USD (one read). Pending money is not
available and waits.

1. Order accounts: those holding any `reserve` or `special_assessment` fund first (largest owed
   first), then `other`, then the account holding Operating.
2. Walk the order: `pay(a) = min(owed(a), left)`; `left −= pay(a)`. Lines inside an account fill
   its funds in the same order, oldest money first.
3. Skip an account whose `pay(a)` is under **$1.00** (Stripe's minimum; it waits).
4. An `owed(a)` below zero (a refund or return after the money left) is not a payout: it is carried
   and nets against that account's next collections (§4.6).
5. **Σ pay = what leaves the balance, ≤ available**, to the cent. What is left in the balance beyond
   Σ owed is "Not ours to route" (test top-ups, money before `fund_routing_from`) and is shown, not
   paid.

Pure `core/shared/funds/routing.ts`:

```ts
planRoutes(input: {
  operatingFundId: string
  funds: Array<{ id; kind; status; payoutAccountId: string | null }>
  accounts: Array<{ id; isDefault: boolean; status }>
  payments: Array<{ id; availableOn: string | null; convenienceFee; stripeFee; platformFee }>
  allocations: AllocRow[]          // of those payments, plus refunds, returns, credit moves
  otherDebits: Array<{ kind: 'dispute_fee' | 'adjustment'; cents; date }>
  sent: Array<{ accountId; lines: Array<{ fundId; cents }>; status }>
  availableCents: number
  today: string
}): {
  routes: Array<{ accountId; cents; lines: Array<{ fundId; cents }> }>
  carried: Array<{ accountId; cents }>      // negative or under $1
  unmapped: string[]                        // fund ids sent with the default account
  notOurs: number                           // balance beyond Σ owed
  problems: string[]
}
```

Invariant tested: `Σ routes.cents ≤ availableCents`; `Σ routes + Σ max(carried,0) = Σ max(owed,0)`
when the balance covers it; restricted accounts are never short while an Operating route is planned.

### 4.5 Example (1033 Lenox, one month)

Twelve homes pay $533.33 by bank (Operating $426.66, Reserve $106.67 each), fee paid by the owner
$3.00 each; Stripe takes 0.8% of $536.33 = $4.29 a payment, the platform $0.98 (figures for the
example only). Available on the 8th: 12 × ($536.33 − $4.29 − $0.98) = $6,372.72.

| | Owed | Paid |
|---|---|---|
| Reserve savings ••6789 | 12 × $106.67 = $1,280.04 | $1,280.04 first |
| Operating ••4321 | 12 × $426.66 = $5,119.92, plus 12 × ($3.00 − $4.29 − $0.98) = −$27.24 → $5,092.68 | $5,092.68 |
| Total | $6,372.72 | $6,372.72 = available |

### 4.6 Holdback, returns and refunds

- **Card and bank both wait for Stripe's `available`**: a card payment is available about two
  business days after it succeeds; a bank payment succeeds only once settled (about four business
  days), then is available. No extra holdback by default (**N-4**).
- **A refund or return after its money left** makes the fund's owed negative. It nets against the
  fund's next collections (Reserve's next month's $106.67s), so reserve money is not sent back out
  of the reserve account. Stripe itself takes the return from the balance, or from the **default**
  account when the balance is empty, so Operating's account may carry it for a few days: the funds
  page shows "Reserve savings owes Operating $106.67 until its next collections".
- **When the fund has no next collections** (a closed special assessment), the carried negative
  becomes a sweep item "Move $X from Roof assessment to Operating: a returned payment" for the
  board, through the approval rule, with N-2's counsel line.

### 4.7 The daily job

`core/server/api/money/route-payouts/run.post.ts` (cron secret), a Vercel cron at 14:00 UTC
(after the billing worker), and `scripts/route-payouts.ts` (`--org`, `--dry-run`, refuses a live key
unless the community is live-mode and `fund_routing = routed`). Per community with routing on:

1. One batched read: funds, payout accounts, counted payments and their allocations since
   `fund_routing_from`, routed payouts, the last run.
2. Refresh `available_on` for counted payments that have none (Stripe `balance_transactions` list
   on the connected account since the oldest gap, `source` → `stripe_charge_id`; one list call, paged).
3. Read `balance` (one call). `planRoutes`.
4. Write the `route_runs` row (plan, problems) **before** sending.
5. Per route: `stripe.payouts.create({ amount, currency: 'usd', destination: ba, method: 'standard',
   metadata: { org, route_key, run } }, { stripeAccount, idempotencyKey: route_key })` with
   `route_key = route:<org>:<run_date>:<account>`; store the `stripe_payouts` row at once with
   `automatic: false`, `payout_account`, `route_key`, `route_lines`.
6. `payout.*` webhooks update the same row through `bookPayout` (matched by `stripe_payout_id`;
   `route_lines` untouched).

Runs once a day; a second run the same day plans only what is left (the first day's payouts are in
`sent`). A dry run writes nothing and prints the plan.

### 4.8 A failed payout

`payout.failed` (4.5a already stores it and tells the treasurer once): the money returns to the
balance; the row is `failed`, so its lines no longer count as sent and the amount is owed again
tomorrow. The payout account becomes `failing` with Stripe's `failure_message`. **While an account
is `failing`, nothing is routed to it**: its money stays in the Stripe balance (still restricted-
first for the others) and the funds page says "Reserve savings account ••6789: the bank refused the
last payout (account closed). Fix the account, or send this fund's money with Operating's for now."
The two buttons: **Fix the Account** (§5's add flow, then `active`) and **Send With Operating**
(maps the fund to the default account; the sweep (§6) then shows what Operating holds for it).
Never a silent fall back to the default account.

---

## 5. Where each fund's money goes (the map screen)

Money › Funds, a section under the fund list, admin and Treasurer to read, **admin** to change.

**1280:**

```
┌ Where each fund's money goes ──────────────────────────────── Payouts: each day ┐
│ Operating             → Operating checking ••4321 (Truist)         default       │
│ Reserve savings       → Reserve savings ••6789 (Truist)                          │
│ Roof assessment       → Reserve savings ••6789 (Truist)        [Change]          │
│                                                                                   │
│ Last sent  Dec 8 · Reserve savings $1,280.04 · Operating $5,092.68   [See Payouts] │
│ Waiting    $812.00 clears by Dec 11                                                │
│ Most held in Stripe in the last 12 months: $9,410.00 (tell your insurer)           │
│                                                       [Add a Bank Account]         │
└───────────────────────────────────────────────────────────────────────────────────┘
```

**375:** one row per fund (44 px) with the account under its name; Add a Bank Account at the foot.

**Add a Bank Account** (admin): a sheet with Stripe.js's bank-account element (routing and account
number go to Stripe, never to our server) → a `btok_…` → `POST /api/org/money/payout-accounts`
→ `stripe.accounts.createExternalAccount(acct, { external_account: btok, default_for_currency:
false })` → a `payout_accounts` row; optionally pick the feed's matching `bank_accounts` row (same
last 4 suggested). Stripe may ask the board to confirm the account by email; the row shows
"Waiting for Stripe" until `account.external_account.updated` says verified. The typed numbers stay
in the form, frozen, while the account is added, and are cleared once it is added or the sheet
closes (2026-12-15, `docs/spec-saving-state.md`: they used to clear the moment Stripe answered, so
the form emptied mid-save and a refusal lost them). Remove: only when no
fund maps to it and nothing is owed to it; never the default.

**Turning routing on** is the operator's switch (`POST /api/ops/communities/[id]/fund-routing`
`{ mode: 'routed' | 'sweep' }`): it checks every active fund maps to an `active` account, sets the
Connect account's payout schedule to manual (`settings.payouts.schedule.interval = 'manual'`),
stamps `fund_routing_from`, and writes an audit line. Back to `sweep`: schedule back to daily
automatic, after a last run pays what is owed. Live mode: refused unless `FUND_ROUTING_LIVE=1` is
set by Peter.

Routes (`core/server/api/org/money/payout-accounts/`): `GET` (accounts, map, last run, waiting,
most held), `POST` (add), `DELETE [id]`, `PATCH map` `{ orgId, fundId, payoutAccountId }`; each
change audited.

---

## 6. The guided sweep (communities without routed payouts)

`fund_routing = sweep` (the default). Stripe pays everything automatically to the default account
(the `receives_payments` feed account, normally Operating's). What exists: `dueBetweenFunds`
already answers "Operating owes Reserve $X" from mapped feed accounts, and a pair of bank rows
already becomes a `bank_pair` transfer through approvals (spec-bank-accounts §4).

What 6.3 adds, on the funds page and the Money hub:

```
┌ Move money to Reserve savings ─────────────────────────────────────────────────┐
│ Move $640.00 from Operating checking ••4321 to Reserve savings ••6789            │
│ Reserve's share of 6 payments since Nov 30                       [See Payments]  │
│                                     [I Moved It]                                  │
└───────────────────────────────────────────────────────────────────────────────────┘
```

- **The number** is `dueBetweenFunds`' pair for Operating → that fund, counting only **paid-out**
  money (payments whose `payout` is `paid`), so it never asks to move money still in Stripe.
- **See Payments** lists the allocations behind it (plan §3 rule 5).
- **I Moved It** (admin, Treasurer seat, `money:enter`): a `fund_transfers` row, `source: manual`,
  `from_account`/`to_account`, the amount, `proposed`, through the approval rule; the card reads
  "Moved Dec 9, waiting for the bank".
- **The bank feed confirms:** when the pair of rows arrives, the existing match finds the open
  manual transfer with the same amount and accounts within 5 days and links it (no second
  transfer); approved + matched = `done`, dated by the bank. The owed figure returns to zero.
- The sweep **never proposes Reserve → Operating** except §4.6's returned-payment case.
- With no feed account mapped to the fund, the card says "Add Reserve savings' bank account to see
  when the money arrives" and I Moved It still works (done on approval, unconfirmed).

---

## 7. Owners: where each fund's money is kept (6.4)

On the owners' fund view (`owner_visible` funds), one line per fund card:

- Routed: "Kept in its own savings account · last arrived Dec 8".
- Sweep: "Kept in the operating account until the board moves it · last moved Dec 9".
- Unmapped or failing: "Kept with the operating account".

No bank name, no digits (**N-5**). Dates come from the last `paid` routed payout carrying the fund,
or the last `done` transfer into its account.

---

## 8. Books check

**Rule 25, payouts per account (plan §8: "payouts per account (6)"):**

- For each payout account, Σ `route_lines` of its non-failed routed payouts + its carried amount =
  Σ owed by §4.3 for the funds mapped to it on each payout's day, to the cent (recomputed by
  `planRoutes` with `availableCents = ∞`, as of each run).
- Every routed payout's `route_lines` sum to its `amount`; every `route_key` appears once.
- On every run, Σ planned ≤ the stored `available`, and no Operating route was planned while a
  restricted account was short.
- Rule 17 (payout clearing) now covers manual payouts from `route_lines` instead of Stripe's
  listing.

---

## 9. Schema: `scripts/add-fund-routing-fields.ts` (package 6.1a, stop for Peter to apply)

Idempotent, dry run by default, `pnpm add:fund-routing-fields`. New collections carry
`organization`, have no Directus policy (server token only), join `core/shared/export/collections.ts`
and `SERVER_ONLY_COLLECTIONS`. Hand-written types; after the apply `pnpm snapshot:layout` and
`pnpm generate:types` must match; reads name new fields only once they exist (`liveFieldsOf`).

| Collection / field | Type | Notes |
|---|---|---|
| `hoa_organizations.governing_law` | string choice `fl_718`/`fl_719`/`fl_720`/`other`, null | §3; route-only write |
| `hoa_organizations.governing_law_detail` | json, null | `{ turned_over?: boolean, set_at, set_by }` |
| `hoa_organizations.fund_routing` | string choice `sweep`/`routed`, default `sweep` | Operator only (as `payments_test_mode`) |
| `hoa_organizations.fund_routing_from` | timestamp, null | Stamped by the operator switch |
| `payout_accounts` (new) | — | `id` uuid, `organization` m2o, `stripe_external_account_id` string unique per org, `last4`, `bank_name`, `is_default` bool, `status` (`pending`/`active`/`failing`/`removed`), `failure_message`, `bank_account` m2o `bank_accounts` null, `livemode` bool, `created_by`, `date_created`, `removed_at` |
| `finance_funds.payout_account` | m2o `payout_accounts`, null, SET NULL | §4.1 |
| `stripe_payouts.payout_account` | m2o `payout_accounts`, null | Routed payouts |
| `stripe_payouts.route_key` | string, unique, null | `route:<org>:<day>:<account>` |
| `stripe_payouts.route_lines` | json, null | `[{ fund, cents }]` |
| `payment_transactions.available_on` | date, null | From the balance transaction |
| `route_runs` (new) | — | `id`, `organization`, `run_date`, `run_key` unique (`<org>:<day>:<n>`), `available_cents`, `plan` json (routes, carried, unmapped, notOurs), `problems` json, `status` (`planned`/`sent`/`partial`/`held`/`dry`), `date_created` |

Closed to HOA Admin's direct write: `governing_law`, `governing_law_detail`, `fund_routing`,
`fund_routing_from`, `finance_funds.payout_account` (routes only). After the apply, the script's
`--apply` also sets 1033 Lenox and payments-test to `fl_718` (data, Decided 11), listed in the dry
run. **One apply for Phase 6.**

Stripe webhook (operator step for Peter): subscribe the Connect endpoints (test, later live) to
`account.external_account.created`, `.updated`, `.deleted`; `balance.available` is not needed (the
job reads the balance).

---

## 10. Left out on purpose

- **The two-payment switch (B).** No Florida text read here requires it (§2.3). Built honestly it
  needs a **second Express account per community** for Reserve (its own onboarding, its own
  customers and saved methods, two charges per Pay, two fees), not a toggle. If counsel answers N-1
  "yes", it becomes its own phase with its own spec.
- **Chapter 719 (cooperatives) and other states' rules.** Listed in the picker; no rules applied.
- **Instant payouts** (a fee, not needed for funds).
- **Interest earned in Stripe** (none in the US).
- **Mailing a payout report to the board**: the Payouts tab (4.5b) and the bookkeeper pack (4.10)
  already list routed payouts once `route_lines` exist; 6.2b makes both read them.

---

## 11. Build order (replaces the plan's 6.1–6.5 rows)

Same conductor rules (plan §7). One writer at a time. Operator step **before 6.2b**: Peter
onboards one real Express test account in the browser (Decided 3, R2), with two test bank accounts.

| Id | Model | Depends | Files in scope | Tests | Done when |
|---|---|---|---|---|---|
| **6.1a** | Sonnet | 6.0 | `scripts/add-fund-routing-fields.ts`, `scripts/lib/fund-routing-fields.ts`, `tests/scripts/add-fund-routing-fields.test.ts`, `core/types/directus.ts`, `core/shared/export/collections.ts`, server-only list, `admin-shut-fields.ts`, `package.json` | Fake client: dry run only GETs; rerun finds nothing; a field of another type aborts; no policy on the two collections; the 1033 and payments-test data writes listed | Dry run shown. **Stop for Peter to apply**; then `snapshot:layout`, `generate:types` matches |
| 6.1 | Opus | 6.1a | `core/shared/funds/routing.ts`, `core/shared/law/governing-law.ts`, `tests/shared/fund-routing.test.ts`, `tests/shared/governing-law.test.ts` | §4.5's example to the cent; refund after payout nets next day; return with no next collections becomes a sweep item; closed fund; unmapped fund goes to default and is reported; short balance pays restricted first; under $1 carried; absorbed fee makes Operating's owed smaller; held credit applied to Reserve moves −Op/+Res; failed payout counted again; `notOurs`; rerun same day plans the rest | Σ planned payouts = available balance to the cent when owed ≥ available, and = Σ owed when not |
| 6.1b | Sonnet | 6.1 | `PATCH /api/org/settings/governing-law`, `app/components/Settings/GoverningLaw.vue` in Settings › Organization (State box replaced), `create-governing-docs.ts`/import setting `governing_law` when empty, 5.4's `law` step, the late-fees card's one-time preset suggestion, the transfer sheet's reserve line | Route: admin only, writes the four fields, audit line, refuses an unknown state; picker → fields both ways; suggestion shown once per law and never applies itself | 1033 reads "Florida · Condominium (Chapter 718)"; a Reserve → Operating transfer shows § 718.112(2)(f)3; walked at 375 and 1280 |
| 6.2a | Opus | 6.1 | `core/server/api/org/money/payout-accounts/*`, `app/components/Funds/PayoutMap*.vue`, Stripe.js bank element wrapper, `account.external_account.*` webhook cases, `POST /api/ops/communities/[id]/fund-routing` | Add: token only reaches Stripe (no account number in our request body or logs); map write and audit; remove refused when mapped or owed; operator switch refuses an unmapped active fund and sets manual schedule (Stripe mocked) | On payments-test, an admin adds a second test bank account and maps Reserve to it; the operator switch turns routing on in test mode |
| 6.2b | Opus | 6.2a | `core/server/api/money/route-payouts/run.post.ts`, `scripts/route-payouts.ts`, `vercel.json` cron, `core/server/utils/route-payouts.ts`, `payouts.ts` (`route_lines` kept on update, failure → account `failing`), Payouts tab and bookkeeper pack reading `route_lines`, books rule 25 and rule 17 for manual payouts | Replay: two runs one day send once (idempotency key); webhook `payout.paid`/`failed` per routed row; `failing` account gets nothing; dry run writes nothing; refuses a live key | **In test mode, a payment with an Operating line and a Reserve line produces two payouts of the right amounts** (one to each account), books rule 25 green; Stripe's failing test account makes the next day's plan owe it again and the funds page says so |
| 6.3 | Sonnet | 6.1 | `core/shared/funds/sweep.ts` (paid-out money only, reasons), `app/components/Funds/SweepCard.vue`, `POST /api/org/funds/sweep/moved`, bank match finding an open manual transfer | The owed figure counts only paid-out payments; I Moved It makes one proposed transfer; a bank pair links to it instead of making a second; never proposes Reserve → Operating except the returned-payment case | The owed figure returns to zero when the pair is matched (walked on payments-test with the sample bank) |
| 6.4 | Sonnet | 6.2b or 6.3 | Owners' fund view line, `GET` owner funds route field | Routed, sweep, unmapped wording; no digits in the answer | Shown on the demo and payments-test at 375 |
| 6.5 | Opus | all | Review | Full suite, typecheck, lint, audits, `check:books` (rule 25) on payments-test, demo, demo-classic; walks as admin, Treasurer, owner at 375 and 1280; the end-to-end case (§13) | Clean |

6.3 and 6.2a touch different files and may be built back to back in either order; one writer at a
time in the checkout.

---

## 12. Decisions

Adopted unless Peter objects (D-170 to D-179):

| # | Decision | Recommendation / status |
|---|---|---|
| D-170 | The law is one new field, `governing_law`, written with `state`/`regime`/`governing_statute` by one picker | Adopted (onboarding §6 asked for no double asking) |
| D-171 | Neither 718 nor 720 makes B any law's default; A for every law | Adopted, on §2.3's reading, subject to N-1 |
| D-172 | Fees, absorbed fees and dispute fees settle in Operating; every other fund gets its allocations at full value | Adopted (plan §3 rule 2) |
| D-173 | Restricted funds are paid first when the balance is short, for every law | Adopted (718.111(14)'s floor; harmless elsewhere) |
| D-174 | Accounts are added by the platform by API from a Stripe.js token; not via the Express dashboard | Adopted (R2: dashboard path unconfirmed) |
| D-175 | A failing account holds its money in Stripe; never silent fall back to the default | Adopted |
| D-176 | A returned payment's reserve share nets against the fund's next collections | Adopted (keeps reserves in the reserve account) |
| D-177 | Routing on/off is the operator's switch; live mode also needs `FUND_ROUTING_LIVE=1` | Adopted (plan §7 rules 2, 10) |
| D-178 | The late-fee preset is suggested once by the law, never applied by it | Adopted (Decided 11) |
| D-179 | The guided sweep counts only money already paid out | Adopted (never ask to move money still in Stripe) |

| # | Needs Peter | Recommendation |
|---|---|---|
| **N-1** | **Ask counsel: is the association's own Stripe balance, holding one owner payment's Operating and Reserve lines for the days it takes to clear and pay out, a commingling § 718.111(14) allows only "for investment purposes"?** The text does not address processors | **Build A (as decided) and ask counsel before 1033 goes live with routing.** The app accounts for the lines separately, pays reserve first and daily, and keeps the 718.111(14) floor. If counsel says no, B needs a second Stripe account for Reserve (§10), its own phase **Decided (Peter, 2026-12-14): as recommended.** |
| **N-2** | **A returned payment whose reserve share already left**, in a fund with no next collections (a closed special assessment): may the board move it back out of the reserve account, given § 718.112(2)(f)3 / § 720.303(6)(h)? | **Show it as a board-approved correction with the counsel line, never automatic.** It is rare (bank returns after settlement are disputes) and the money was never truly the reserve's **Decided (Peter, 2026-12-14): as recommended.** |
| **N-3** | **Developer-controlled Florida HOAs** (§ 720.303(8)(a): no commingling of reserve and operating "prior to turnover", no investment exception) | **Do not offer payments to a 720 community that answers "not turned over" until counsel says A is fine**; show the line and the citation. No such community is on the platform **Decided (Peter, 2026-12-14): as recommended.** |
| **N-4** | **Extra holdback for bank payments** beyond Stripe's `available` (a bank dispute can come up to 60 days later) | **None.** Netting against the next collections handles the rare return; a hold delays every reserve payout by weeks **Decided (Peter, 2026-12-14): as recommended.** |
| **N-5** | **What owners see** about where their money is kept | **Plain sentence and the date it last arrived; no bank name or digits** **Decided (Peter, 2026-12-14): as recommended.** |
| **N-6** | **Payout timing**: one routed payout per account per day, or weekly | **Daily** (smaller Stripe balance, which also helps the fidelity bond in § 718.111(11)(h)); a weekly option later if a board asks **Decided (Peter, 2026-12-14): as recommended.** |

---

## 13. The end-to-end case (the review walks it on payments-test)

1. Settings › Organization: Florida, Condominium. It reads "Chapter 718"; the late-fees card offers
   the Florida condominium preset once.
2. Money › Funds: Add a Bank Account (Stripe test account `000123456789`), map Reserve savings to it.
   Operating stays on the default. The operator switches routing on (test mode).
3. An owner pays $533.33 by test bank (Operating $426.66, Reserve $106.67) and another $630 by test
   card (Operating $320, Reserve $80, Roof assessment $230, Roof mapped to Reserve's account).
4. Run the job before availability: nothing sent, "Waiting $1,163.33 clears by …". Use
   `pm_card_bypassPending` / test settlement so both are available; run: two payouts, Reserve's
   account $416.67, Operating's the rest less fees. Run again: nothing.
5. Refund the Roof line ($230): next run, Reserve's account owed −$230 carried; the funds page says
   so; the next Reserve collection nets it.
6. Map a fund to Stripe's failing account `000111111116`: the payout fails, the account reads
   failing, the next day's plan owes it again and routes nothing to it.
7. Switch a second test community to sweep: its funds page shows "Move $X to Reserve savings"; I
   Moved It; the sample bank pair matches; the figure is $0.00.
8. Owner fund view at 375: "Kept in its own savings account · last arrived …".
9. Books check green, rule 25 counting the routed payouts.
