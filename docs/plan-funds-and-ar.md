# Plan — Funds, receivables, bank accounts and QuickBooks

> Drafted 2026-12-03, re-based 2026-12-04 on `main` at `ca57a47d` (after the
> package upgrade and the Decisions, Ideas, Spaces and Pages blocks). Companion to [plan-payhoa-parity.md](plan-payhoa-parity.md)
> (billing engine, bank feed, reference reports) and [ROADMAP.md](ROADMAP.md).
> Status: **proposed — nothing here is built** except the transition handover
> checklist (`3e1fb31d`).
>
> This plan is written to be run by a **conductor session** that hands each work
> package to a nested session on the cheapest model that can do it. It follows
> the conductor conventions of
> [plan-community-building-blocks.md](plan-community-building-blocks.md), which
> may still be running in another session. See §8 before starting any work.
>
> **Coverage note (2026-12-14).** [plan-payments-easy.md](plan-payments-easy.md)
> (Phases 0–7 closed, Phase 8 closing) built the payment side on top of the
> funds and receivables engine this plan describes: the owner's pay sheet, card
> and bank payments, autopay, pay links and QR codes, the treasurer's collections
> desk, the dues wizard, imports and launch letters, payment plans, and **routed
> payouts** (package 6.2b: a daily job at 14:00 UTC that sends each fund's money
> to its own payout account, with a guided sweep for money that is still in the
> wrong bank, 6.3). Where this plan's funds, receivables or routing items overlap
> that work, read plan-payments-easy's status rows for what shipped. Still open
> from this plan's side, as far as plan-payments-easy goes: QuickBooks and the bank
> feed are not rebuilt there, and this plan's own status line above is unchanged.

---

## 0. The decision this plan changes

ROADMAP's locked decisions say *"Simple reporting, NOT QuickBooks — 1033's
fund-segregation/reconciliation engine is the cautionary tale"*, and Phase 2
lists fund segregation under "Explicitly NOT".

> **Superseded in part (2026-12-22).** `docs/plan-fund-ledger.md` replaces the
> rows "No journal, no double entry, no chart of accounts" and "QuickBooks is
> the general ledger for anyone who wants one" in the table below. HOA Connect
> now keeps the books itself, with a journal, and QuickBooks is frozen behind
> `QUICKBOOKS_PUSH`. Still true: the board never sees a journal, and there is no
> reconciliation workspace.

This plan reverses the fund half of that and keeps the rest:

| Stays | Changes |
|---|---|
| ~~No journal, no double entry, no chart of accounts~~ (superseded: `docs/plan-fund-ledger.md`) | Every money row carries a **fund** |
| No reconciliation state machine | Transfers between funds are first-class records |
| ~~QuickBooks is the general ledger for anyone who wants one~~ (superseded: `docs/plan-fund-ledger.md`) | The app can **sync receivables** with QuickBooks Online |
| The app records money; it does not move it | (unchanged) |

The rule that keeps this from becoming the 1033 engine: **fund tagging, not fund
accounting.** A fund balance is always

    opening balance + money in − money out ± transfers

computed from rows that already exist. If a feature needs a debit and a credit
to be correct, it is out of scope.

Package **P0.1** amends ROADMAP and plan-payhoa-parity to match.

---

## 1. Where the code is today

Checked 2026-12-04 on `main` at `ca57a47d`. The conductor re-checks this
section in package S1 before anything is built; treat line references as hints.

- Stack after the upgrade: Nuxt 4.7, `@directus/sdk` 27, Vitest 5, Stripe 20,
  Node 24. Types live in `core/types/directus.ts`.

- Money in: `payment_requests` (charges) and `payment_transactions`. Money out:
  `payment_expenses`. Schedules, late fees and saved methods shipped with the
  billing engine (`scripts/create-billing-engine.ts`, `core/shared/billing/engine.ts`).
- Reports: `core/shared/reporting/ledger.ts` (pure), rendered by
  `app/components/Payment/FinancialsReport.vue`. One org-wide opening balance.
- **Gap — allocation.** A multi-charge checkout sends `charge_ids` in Stripe
  metadata, but the transaction row links only the first charge
  (`core/server/api/stripe/webhook.post.ts`, around the `parseChargeIds` call).
  There is no record of how one payment was split.
- **Gap — offline payments.** `core/server/api/org/payments/record.post.ts` is
  admin-only, always pays the full remaining amount, takes no method, reference
  or date, and writes `stripe_payment_intent_id: manual_<chargeId>`, a unique
  value that blocks a second partial payment on the same charge.
- Not built: bank feed (Plaid; since built on this branch in Phase 4, see §9), `hoa_financial_reports`, budgets, any
  QuickBooks code, and `payment_plans` (it is not in
  `scripts/create-billing-engine.ts`), so assessment installments are plain
  dated charges in Phase 1.
- A `billing` manager grant ("Invoices and payments") already exists in
  `core/shared/transition/grants.ts` with `gate: null`, meaning nothing enforces
  it yet. The receivables workspace wires that key; it does not add a new one.
- Owner balances are computed in `core/shared/money/member-balance.ts`; credits
  and allocations must flow through it, not beside it.
- Connections (`docs/spec-connections.md`) is adding per-org encrypted secret
  storage and a connector pattern. Plaid and QuickBooks reuse it; they do not
  invent their own.
- Module enforcement is client-only today. The building-blocks plan builds a
  server-side module check in the first block that needs it; finance levels
  (§7) reuse that check, or build it if it has not landed.
- Every org on the Directus instance is test data. No migration scripts are
  needed; schema scripts may reshape rows freely.

---

## 2. Funds

**Schema** (`scripts/create-funds-collections.ts`, idempotent, `pnpm create:funds`)

- `finance_funds`: `organization`, `name`, `kind`
  (`operating | reserve | special_assessment | other`), `status`
  (`active | closed`), `opening_balance`, `opening_balance_date`,
  `owner_visible`, `purpose`, `target_amount`, `project` (nullable, to
  `hoa_projects`), `sort`.
- `fund` (M2O, nullable) on `payment_requests`, `payment_schedules`,
  `payment_expenses`. Null means the org's operating fund.
- `fund_transfers`: `organization`, `from_fund`, `to_fund`, `amount`, `date`,
  `reason`, `status` (`proposed | approved | done`), approval through the
  existing money-approvals flow (`docs/spec-money-approvals.md`).
- Seed Operating and Reserve for every org. Move
  `hoa_organizations.opening_balance(+_date)` onto the Operating fund; the org
  fields stay readable for one release, then go.

**Rules**

- One fund per row. A row that belongs to two funds is two rows.
- The owner never chooses a fund. The charge carries it.
- A closed fund accepts no new charges or expenses; its history stays.
- Borrowing from reserves is a transfer with a reason and an approval. The app
  does not judge whether it is allowed.

**Special assessments.** A wizard creates the fund, splits the total across
units (equal, per unit rate, or ownership %), sets one due date or
installments, and optionally links a project. Owners see the fund fill and
spend. Publishing writes a Community Ledger entry.

**Invoices and statements.** Lines group by fund, each group with its own
subtotal. The receipt shows the same split.

---

## 3. Payments and allocation

**Mixed payments are allowed.** Owners will send one check for dues plus an
assessment whatever the app says, so the split is automatic and visible.

- `payment_allocations`: `organization`, `transaction`, `payment_request`,
  `fund` (denormalized from the charge at write time), `amount`. The sum of a
  transaction's allocations plus any credit equals the transaction amount.
- `member_credits` (or a `credit` allocation kind — decide in P1.2): money
  received beyond open charges, applied to the next charge.
- **Apply order** (`core/shared/funds/allocate.ts`, pure, tested): oldest due
  date first; within a date, assessments and dues before late fees and
  interest. Configurable per org, because some states mandate the order.
- **Refunds** reverse allocations proportionally unless the admin picks lines.

**Where the cash lands.** Stripe Connect pays out to one bank account. When a
payout contains money for another fund, the app shows "Operating owes Reserve
$X" and proposes a `fund_transfers` row for the treasurer to carry out at the
bank. Research package **R3** checks whether per-fund payout routing is
possible; nothing depends on the answer.

---

## 4. Receivables workspace

For a treasurer or a property manager taking payments outside the app. Built
in Phase 3; the full design is [spec-receivables.md](spec-receivables.md).

- **Receivables** page (`/admin/receivables` in the Money hub,
  `/manage/receivables` for a manager): tabs Receive, Payments, Deposits,
  Aging, Statements. The **Record payment** sheet picks a household or a unit,
  lists its open charges with the apply-order split proposed (each line
  editable), and takes amount, method (check, ACH, cash, money order, wire,
  other), reference, day received, deposit and notes; what is left over is
  the household's credit. Mark paid on a charge opens the same sheet.
- `POST payments/record` takes amount, method, reference, date and explicit
  lines (re-checked by `allocateExplicit`), one member per payment, and
  writes `stripe_payment_intent_id = offline_<clientKey>` (a UUID from the
  sheet): a replayed key books once. `POST payments/[id]/reverse` takes an
  offline payment back (returned check, refund, entered in error) by the
  default order or admin-picked lines; Stripe payments are refunded in Stripe
  only. `PATCH payments/[id]` changes reference, notes and deposit only.
- **Deposits** (`payment_deposits`, open · closed · void): payments recorded
  into the open one; closing takes the bank total and slip, shows the
  difference (never forced) and writes `deposit_closed` (board only, no
  household named).
- Who: an admin, any board seat (`money:enter`) and a manager with the
  `billing` grant record and run deposits (`core/server/utils/billing-access.ts`);
  only an admin reverses. `billing` is off until an admin grants it, in no
  preset, not a helper area. The workspace is at **Collect** (moved from
  Track).
- Aging by fund (by household or unit, CSV); per-unit (or per-household)
  statement PDF by fund, built in the browser; owners download their own.
  Reminders and credits were already on the owner's ledger.
- Before the schema is applied (`RECEIVABLES_FIELDS` unset) Mark paid and
  every read work without the new fields: method, reference and day received
  go into the payment's notes, deposits answer "not set up yet".
- Later, with the bank feed: a deposit row suggests matching open charges.

---

## 5. Bank accounts

Extends Phase 2 of plan-payhoa-parity, with two changes to its schema:

- Accounts are **rows** (`bank_accounts`), not JSON on the connection, so each
  can carry `fund` (default fund), `owner_visible` and `receives_payments`.
  There is no balance-history table: past balances are walked back from the
  current balance through the feed (`balanceTrend`).
- A matched pair of rows between two connected accounts becomes a proposed
  `fund_transfers` row (`source: bank_pair`) through the approval rule;
  approved, it is done on the bank's date. That is the only transfer
  detection. Rejected or undone, its rows go back to the feed.

One Plaid connection covers every account under one bank login; a second bank
is a second connection. Communities that keep reserves in the operating account
still work: the fund balance will not equal the bank balance, and the report
says so. Statement PDFs through Plaid have limited coverage, so manual upload
stays as the fallback (research package **R1** confirms the details).

What the spec ([spec-bank-accounts.md](spec-bank-accounts.md)) settled: bank
connections are gated by the Track level and the `bank_feed` toggle, with no
add-on key; owners see the balances of `owner_visible` accounts only (on for
Operating-mapped accounts), and the feed stays board-only; the sync is a daily
Vercel cron plus "Sync now", not the billing worker, with no Plaid webhook yet;
`plaid` connections are never paused, and every path that drops a token calls
`/item/remove` first; categories, coding rules and payout matching are out of
Phase 4.

---

## 6. QuickBooks Online

Online only. Desktop has no cloud API and is out of scope.

**One source of truth per org, chosen at connection time, never both ways on
the same object.**

| Mode | Suits | Behaviour |
|---|---|---|
| QuickBooks leads | A manager who invoices and receives payments in QuickBooks | The app mirrors invoices, payments and credits read-only into its own rows. **Built in Phase 5** (§9, `docs/spec-quickbooks.md`) |
| HOA Connect leads | Self-managed boards | The app pushes charges and payments out. Designed in the types (`app_leads`, `AccountingPush`), built in a later phase |
| None | Small communities | Receive-payments screen only |

While QuickBooks leads, every app money write for the community answers 409
`quickbooks_leads`, the billing worker generates nothing for it, and a mirrored
charge has no Pay button (spec Decided 3, 6). Credit memos mirror as
`credit_memo` transactions.

- **Unit ↔ customer.** QuickBooks has no units, so each unit maps to a
  customer. A one-time matching screen suggests by name and address; a person
  confirms.
- **Fund ↔ class or item.** Classes need a higher QuickBooks tier; items work
  on any. One charge per (invoice, fund); a class on the line beats its item;
  unmapped lines go to Operating and are counted. **R2** confirms tiers, API
  metering and the review process; pricing is still open (spec Q11).
- **The mirror is a copy.** Every synced row is stored in the org's own
  collections with `source: "quickbooks"`, the company id and the QuickBooks
  id. Disconnecting freezes rows and never deletes them.
- **Full backfill on connect**, not from the connection date forward.
- **Change of company file.** Old rows stay, labelled with the previous
  company; matching is re-run; a cutover date prevents double import.
- **Transition.** An executed `final_sync` step (not a handover item: spec
  §1.1) runs one bounded pass when a live link exists; a failure is reported
  as skipped, never fatal.
- **Disconnect** revokes at Intuit, deletes the connection's secret and
  freezes the link; the copied rows stay, read-only.
- The connection belongs to `hoa_organizations`, never to a manager or billing
  account, and the transition planner lists it as staying with the community.

Only receivables are mirrored. The general ledger, vendor bills and
reconciliations stay in QuickBooks; year-end reports come in as reference
reports (§7).

---

## 7. Finance levels (simple mode)

The level is stored in `modules.finance_level` (`records | collect | track`) and
written only by `PATCH org/finance-level`. Full design, routes and build order:
[spec-finance-levels.md](spec-finance-levels.md).

| Level | Includes |
|---|---|
| **Records** | Reference reports: the bookkeeper's statements, budgets and reserve studies as uploaded PDFs, published to owners or the board. Required-postings checklist. No dues or payments |
| **Collect** | Records + dues, charges, autopay, owner ledger, expenses and spending approvals, and the receivables workspace (offline payments, deposits, aging, statements; moved here in Phase 3) |
| **Track** | Collect + funds, transfers, assessments, per-fund report, the bank feed (Phase 4) and QuickBooks (Phase 5) |

- Records' budget is an uploaded budget file; the `budgets` tables are
  payhoa-parity Phase 2. Bank balances wait for Phase 4 (Plaid).
- Required postings is a generic checklist, shown to report writers and never
  enforced (spec Q5).
- Unset reads as Collect. A level is a ceiling: a feature's own module toggle
  can still turn it off inside its level.
- With funds off, everything sits in the implicit Operating fund, so the same
  code serves every level.
- Pricing stays open (§10). The level is built as a capability that a plan or
  add-on can set later; Phase 2 sets no price.

---

## 8. How to run this plan: conductor and nested sessions

The parent session is the **conductor**. It writes no feature code. It reads
this file, starts one nested session per work package, checks what comes back,
and updates the status column in §9.

### Models

Fable is not used unless the escalation rule below is met.

| Model | Used for |
|---|---|
| **Haiku** | Read-only surveys, web/doc lookups (R packages), type regeneration, mechanical renames, doc edits |
| **Sonnet** | Default for every implementation package |
| **Opus** | The conductor itself; design of money-path logic (allocation, webhook, sync direction); the review package that closes each phase |
| **Fable** | Only after Opus has failed the same package twice. The conductor says so in the status column and to the user before starting it |

### Conductor rules

These match plan-community-building-blocks.md. Where they differ it is to cut
tokens or to keep two conductors from colliding.

1. **Spec first, per phase.** The conductor has a worker write
   `docs/spec-<phase>.md` from the codebase as it is: records, who sees what,
   routes, pages, tests and a numbered build order. The package tables in §9
   are the starting outline; the spec's build order replaces them once
   committed.
2. **Questions go to the operator before any build starts.** Record the answers
   in a "Decided" section of the spec and commit it. §10 lists the known ones.
3. **One package, one session, fresh context.** Never fork the conductor's
   conversation into a worker. The brief is: the package id, the spec section
   to read, the files in scope, and the done-when line. Do not paste spec or
   plan text into briefs.
4. **Workers report in ten lines or fewer**: what changed, the test command and
   its result, anything left undone. No diffs in the report.
5. **The conductor verifies, it does not re-read.** For each finished package:
   `git diff --stat`, the package's test command, and only the files the
   done-when line names. A report is a claim, not proof.
6. **Schema and permissions need the operator each time.** Collection scripts,
   `scripts/setup-directus-permissions.ts` and field drops are prepared with
   `--dry-run` and applied only on the operator's approval for that action. New
   collections start at permission level none; access is through
   `/api/org/...` routes on the app token. Types are hand-written with the
   script, then `pnpm generate:types` must match them after it is applied.
7. **Checks sized to the change.** Per package: its own tests and lint on the
   touched files. `pnpm vitest run` and `pnpm typecheck` once, in the phase's
   review package.
8. **Stop and ask the operator** for: schema application, anything needing an
   account or key (Plaid, Intuit), pricing, an unanswered question in §10, or a
   Fable escalation.
9. After each phase, update §9 and stop. One phase per conductor run.

### Working beside the building-blocks plan

That plan commits straight to `main` from the main checkout and may have
uncommitted work there at any moment.

- **Never work in the main checkout while it is dirty with someone else's
  files.** Run `git status` first. If the building-blocks plan is still running,
  this plan lives in one worktree on branch `funds-ar`; every worker uses that
  worktree, one writer at a time, or its own worktree cut from `funds-ar`.
- **Merge `main` into `funds-ar` before every package**, so conflicts surface
  one package at a time.
- **Merge `funds-ar` into `main` only at the end of a phase**, after the review
  package, and only when the operator says so. Never push.
- **Files both plans edit.** Expect conflicts and keep edits to them small and
  additive: `core/shared/export/collections.ts`,
  `scripts/setup-directus-permissions.ts`, `core/shared/nav/registry.ts`,
  `tests/shared/fixtures/nav-gate-baseline.json`,
  `core/shared/transition/grants.ts`, `core/shared/ledger/events.ts` and
  `entries.ts`, `core/types/directus.ts`, `package.json` scripts.
- **One Directus instance.** Both plans apply schema to it. Funds scripts only
  add; they never drop or rename anything another block created.
- Phase 0 is documents and research only, so it can run at once. Phases 4 and 5
  wait for Connections to be applied.

### Standing constraints for every worker brief

- Pure logic in `core/shared/<area>/` with Vitest; routes under
  `core/server/api/org/<area>/`; idempotent `scripts/create-<area>.ts`.
- New collections carry `organization`, join `core/shared/export/collections.ts`
  in the same package, and write a Community Ledger entry for anything a board
  would later point at. Visibility is decided in `core/shared/ledger/visibility.ts`.
- Never edit `app/components/ui`; wrap shadcn in a project component.
- Creates through the app token are authored as the token's user; set the real
  author in a second write.
- Directus reads serialize: cut the read count, do not just parallelize.
- Files are record files served through the asset proxy.
- Every org is test data. No migration or backfill is needed.
- Never read `node_modules/`, `.nuxt/`, `.output/`, `dist/`, `.claude/worktrees/`
  or lockfiles.

---

## 9. Work packages

Status: ☐ not started · ◐ in progress · ☑ merged · ✗ blocked (say why).

### Phase 0 — Decisions and research (all parallel)

| Id | Model | Package | Done when | Status |
|---|---|---|---|---|
| P0.1 | Haiku | Amend ROADMAP's "Finances scope" row and Phase 2 "Explicitly NOT" line, and plan-payhoa-parity §4, to point here | Both docs link to this plan and no longer exclude fund tagging | ☑ |
| R1 | Haiku | Plaid: accounts per connection, statement coverage, pricing per connection, production review steps. Official docs only | A short findings section appended to this file, with links | ☑ |
| R2 | Haiku | QuickBooks Online: class-tracking tiers, API metering and cost, app review, webhook entities, token lifetime | Same | ☑ |
| R3 | Haiku | Stripe Connect Express: multiple external accounts and payouts to a chosen one | Same, with a yes/no | ☑ |
| S1 | Opus | `docs/spec-funds.md` for Phase 1: re-check §1 against the code, then records, visibility, routes, pages, tests, numbered build order, and the questions from §10 that Phase 1 needs | Spec committed with a "Questions" section; the operator's answers recorded under "Decided" before P1.1 starts | ☑ answers recorded 2026-12-04 |

### Phase 1 — Funds and allocation

Outline only. The build order in `docs/spec-funds.md` (S1) replaces this table.

Progress against the spec's build order (2026-12-04): step 1 ☑ committed, dry-run only, step 2 ☑ applied 2026-12-04 on the operator's approval, second run skipped everything, generated types match except `payment_allocations.amount` and `fund_transfers.amount`, whose columns are NOT NULL but were created with `meta.required` false (script fixed; live meta flag set on the operator's approval, so the types now match); step 3 ☑ committed. Step 4 ☑ committed (32 route tests). Carried to step 8: the Q6 "committed" figure beside each fund balance. Steps 5 and 6 ☑ committed. Also for step 11: merge `allocationOperatingFund` (core/server/utils/allocations.ts) with `ensureFunds` (funds.ts); allocations always use the default apply order and do not read `allocation_order` yet; refunds on pre-allocation transactions reopen no charge. Steps 7 and 8 ☑ committed. Also for step 11: the all-funds report uses only Operating's opening balance, so it disagrees with the sum of fund balances when a reserve has its own; delinquency aging is not filtered by fund; the payments Overview feed still reads `amount_paid` from charges. For step 10: transfer approvals need a `transfer` subject in `core/server/utils/approval-views.ts` and its consumers. Steps 9 and 10 ☑ committed. Step 10's browser walk covered the admin side only; the owner's grouped statement and credit line, the assessment wizard sheet and fund edit/close were not exercised, and a bare "Unauthorized" toast appeared at phone width. The demo seed (which writes to Directus) was not run. Open for step 11: `dueToFunds` ignores expenses tagged to a non-operating fund but paid from the operating account (Q9), so it overstates what Operating owes in that case.

Step 11 review (2026-12-04), fixed: one way to get or make Operating (`ensureFunds`/`operatingFundId` in `core/server/utils/funds.ts`; `allocationOperatingFund` gone), which re-reads after seeding and deletes its own losing duplicate, with `operatingFundOf` (and the worker's `lateFeeFundFor`) picking the same winner on any row order; no code reads `hoa_organizations.opening_balance(_date)` any more (ensureFunds seeds 0, the export worker dropped them), so Q10's drop is safe once the operator approves it; allocations read the org's `allocation_order`; the all-funds report opens on the sum of every fund's opening balance, each entry cut by its own fund's date (`entriesSinceFundOpenings`, also in the Board Room briefing); `dueToFunds` subtracts paid expenses of other funds (Q9: Phase 1 has one account, so Operating paid them); Mark paid refuses a canceled charge (it booked the whole amount as credit) and records what is owed from amount − paid in cents; a refund never reopens a canceled charge; the owner page no longer promises credit "will be applied" (nothing applied it then; see the follow-up below). The phone-width "Unauthorized" is the Nuxt DevTools dock (dev only), not the app. Phase 1 follow-up (2026-12-04), fixed: a refund's allocation reversal now runs before the transaction's net is written and its failure makes the webhook answer with an error, so Stripe's resend still sees the delta and finishes it; a resend reuses the rows already written under that `refund_ref` and moves only the charges whose `amount_paid` does not yet equal the sum of their allocations (never reversed twice); held credit is applied in one place, the billing worker (step 1b, after generate and before late fees, so a charge credit covers is never late): `planCreditApplications` puts each member's credit on their open charges in the org's apply order, oldest credit first, as `credit_applied` rows under the transaction the credit came from (one read per org: the allocation rows with no charge); until a run applies it, `GET /api/org/money/my-charges` gives each open charge `credit_covers` (`creditCoverage`) and the pay sheet asks only for what is left ("covered by your credit" when nothing is), and the charge page's Pay button names no amount while credit is held; `dueToFunds` cuts allocations, paid expenses and transfers dated before the other fund's opening date; one fund's report counts its done transfers in and out (`transferEntriesForFund`; all funds: none, they net to zero); `scripts/create-funds-collections.ts` reads the org opening-balance fields only when they still exist. Listed, not fixed: two deliveries of one event at the same instant can still double-book a payment, a refund or an assessment publish — closing it needs unique keys on the instance (operator schema change): `payment_transactions.stripe_payment_intent_id` unique; a unique index on `payment_allocations (refund_ref, payment_request)` where `kind = 'refund'` (spec §2); and a unique index on `payment_requests (organization, source, source_id, member, unit)` where `source = 'manual'` for assessment publish (the loser then fails with RECORD_NOT_UNIQUE, the webhook errors once and the resend is a replay); a later refund that lands while an earlier one's reversal is still failing takes back only its own part in allocations (capped by Stripe's refunded-to-date less the rows already written for that charge), but the charges the earlier rows name stay unmoved, since the earlier event's resend then sees no delta; plus the earlier items: delinquency aging not by fund, the Overview feed's `amount_paid`, pre-allocation refunds reopen no charge.

Concurrent double-delivery (2026-12-04): built behind `FUNDS_DEDUPE_KEYS` (default off). `scripts/create-funds-dedupe-keys.ts` (`pnpm create:funds-dedupe`) adds nullable unique `dedupe_key` strings to `payment_allocations` and `payment_requests`; dry-run clean (0 and 148 rows, all null, no collisions). **Waiting on the operator:** apply the script, run `pnpm generate:types`, then set `FUNDS_DEDUPE_KEYS=1` for the app and the billing worker.

| Id | Model | Depends on | Package | Done when | Status |
|---|---|---|---|---|---|
| P1.1 | Sonnet | S1 | `scripts/create-funds-collections.ts` (`pnpm create:funds`): collections and fields in §2 and §3 at permission level none, seeds, export map entries, hand-written types | `--dry-run` output shown to the operator and applied on approval; idempotent on a second run; `pnpm generate:types` matches the hand-written types | ◐ built on the branch; merge into main held for the operator |
| P1.2 | Opus | S1 (parallel with P1.1) | `core/shared/funds/`: `allocate.ts`, `balances.ts`, `assessment.ts`, pure, with tests | Tests cover partial, mixed, overpayment, apply order, refund reversal, rounding to the cent | ◐ built on the branch; merge into main held for the operator |
| P1.3 | Sonnet | P1.1, P1.2 | Write paths: webhook writes allocations for every charge id; fund on charge, schedule and expense routes; `fund_transfers` routes with approvals | `tests/server/stripe-webhook*.test.ts` extended and passing; replayed webhook writes no duplicate allocations | ◐ built on the branch; merge into main held for the operator |
| P1.4 | Sonnet | P1.1, P1.2 (parallel with P1.3) | Per-fund reports in `core/shared/reporting/ledger.ts`, `FinancialsReport.vue` and the PDF | Fund filter and per-fund balances; existing report tests still pass | ◐ built on the branch; merge into main held for the operator |
| P1.5 | Sonnet | P1.3 | UI: Settings → Funds, fund picker on charge, schedule and expense forms, special assessment wizard, owner statement grouped by fund | Verified in the browser preview on a test org, light and dark, phone width | ◐ built on the branch; merge into main held for the operator |
| P1.6 | Opus | all | Review of the phase's money paths, then full suite and typecheck | Findings fixed or listed here; suite green | ◐ built on the branch; merge into main held for the operator |

### Phase 2 — Finance levels and reference reports

Starts with its own spec package (`docs/spec-finance-levels.md`, Opus), as does
every later phase.

| Id | Model | Depends on | Package | Done when | Status |
|---|---|---|---|---|---|
| P2.1 | Sonnet | Phase 1 | Finance level setting, capability checks, navigation per level | Each level shows only its surfaces; tests on the capability function | ◐ built on the branch; schema apply and merge held for the operator |
| P2.2 | Sonnet | — (parallel) | `hoa_financial_reports`: schema, upload, publish, owner list by fiscal year, ledger entry | Upload-to-owner-view works on a test org | ◐ built on the branch; schema apply and merge held for the operator |
| P2.3 | Sonnet | P2.2 | Index reports for Ask the HOA | A question about an uploaded report cites it | ◐ built on the branch; schema apply and merge held for the operator |
| P2.4 | Opus | all | Review, full suite, typecheck | Suite green | ◐ done on the branch; merge held for the operator |

The build order in `docs/spec-finance-levels.md` replaces this table. Steps 1, 3–7 and 9 are done on the branch; step 2 (apply `pnpm create:financial-reports`) waits on the operator, and the merge into `main` waits on the operator after it.

Step 9 review (2026-12-04), fixed: an owner's Ask the HOA no longer goes blank before the schema is applied — the owners-only chunk read filters on `ai_doc_chunks.audience`, which Directus refuses while the field is missing; on that refusal `retrieveRagContext` reads again leaving out every `hoa_financial_reports` chunk (governance and documents answer as before), remembers the refusal for five minutes so later owner questions make one read, then tries the narrowed read again (no restart after the apply; a stale memory can only hide reports from owners, never show a board one). Ingest refuses to index a `board` report until `ai_doc_chunks.audience` exists, since Directus drops a payload key it has no field for and the chunk would read as owners'. The shareable data export keeps only `audience = owners` report rows (the full export keeps every row, as the spec says). Payment setup now hides at Records: a nav entry whose path carries a query (a tab of another page) still hides by its module but gates no route (`moduleGatedPrefixes`), so the Organization page stays open. Three Phase 1 test files (`charge-corrections`, `fund-transfers`, `money-waivers`) did not stub `requireModule`/`fundsOnFor` after step 4 and failed; the staff assistant's test expected no tiers argument; one typecheck error in `GET org/financial-reports`. Suite 447 files / 7480 tests green, typecheck clean, `pnpm audit:all` green.

Listed, not fixed: (1) the demo purge does not remove visitor-uploaded reports (or their files); (2) changing a published report's audience from owners to board leaves the owner-visible `financial_report_published` entry (title and period) on the ledger; (3) a board seat without `money:read` and a manager without the Documents grant cannot open a board report but Ask the HOA gives them board chunks (spec §3 says all chunks for board seats and managers; narrowing needs report-reader rights in `ask`/`chat`); (4) a shareable export still carries owner-audience drafts and withdrawn rows (title, notes), and with "include files" every PDF in Records › Financial reports, board ones included — files travel by folder, not by row, as receipts already do; (5) the level is written only by `PATCH org/finance-level` by convention: an admin's Directus SDK write to `hoa_organizations.modules` (as ModulesForm makes) can still set `finance_level` past the Records refusal; (6) expense writes (`org/expenses`) and billing-schedule writes (Directus SDK) do not check the level (Decided 11 gates only the four money routes); (7) the billing worker now also skips an org whose Payments toggle is off (`orgsToBill`), not only Records; (8) until the schema is applied, `/financials`, the Money hub's Reports pill and the manager's Reports entry show for every org and their route errors (the collection and `fiscal_year_start_month` do not exist yet) — apply step 2 before the merge.

### Phase 3 — Receivables workspace

| Id | Model | Depends on | Package | Done when | Status |
|---|---|---|---|---|---|
| P3.1 | Sonnet | Phase 1 | Replace `record.post.ts`: amount, method, reference, date, allocations; a real gate for the existing `billing` grant | Two partial payments on one charge both record; manager without the grant gets 403 | ◐ built on the branch; schema apply and merge held for the operator |
| P3.2 | Sonnet | P3.1 | Receive-payments screen with batch deposits | Verified in the browser preview | ◐ built on the branch; schema apply and merge held for the operator |
| P3.3 | Sonnet | P3.1 (parallel with P3.2) | Aging by fund, per-unit statement PDF by fund, credits on the owner ledger | Report tests pass | ◐ built on the branch; schema apply and merge held for the operator |
| P3.4 | Opus | all | Review, full suite, typecheck | Suite green | ◐ built on the branch; schema apply and merge held for the operator |

The build order in `docs/spec-receivables.md` replaces this table. Steps 1 and 3–10 are built on the branch; step 2 (apply `pnpm create:receivables`) waits on the operator, then `RECEIVABLES_FIELDS=1` for the app; the merge into `main` waits on the operator after that.

Step 11 review (2026-12-04). **Built:** the schema script (dry-run only), the pure modules (`allocateExplicit`, record, deposits, statement, `agingByFund`, statement PDF), the `billing` gate (`billing-access.ts`, in `GRANTED_ON_PURPOSE`, not a helper area) and `receivables` at Collect, the record route rewrite (amount, method, reference, day received, lines, `offline_<clientKey>` replay key, deposit), reverse (admin only, offline only) and edit routes, deposits (open, close with bank total and `deposit_closed`, void), the open, payments, aging and statement reads, aging by fund on screen, CSV and PDF, the Receivables page for the Money hub and for a manager, the owner's statement download and receipt wording, nav and the demo seed (not run).

**Fixed in review:** (1) statement and aging disagreed for the same household and day (demo: $3,810 against $1,410). Not the statement's arithmetic: the demo instance has no `payment_allocations` rows at all, so every charge paid the old way (its `amount_paid` set, no allocation row) read as still owed. `buildStatement` now takes each charge's `amount_paid` and shows what it says was paid beyond its allocation rows as a "Paid toward …" line on the day it was paid, so the two agree; what still differs by design (aging counts charges not due yet and leaves held credit out; the statement stops at its end date and takes credit off) is said on the Statements tab. (2) Before the schema the reads would have failed on the live instance: Directus refuses a REST read naming an unknown field (403 FORBIDDEN, checked against the instance), and `readItemsBatch` falls back to REST whenever its schema map is not loaded yet or GraphQL refuses the query, so "a missing field is dropped by the batch" held only some of the time. `receivables/payments` (fields and the method, deposit and date filters), `receivables/statement` (the payment's method and reference) and `money/my-charges/[id]` now name the new fields only with `RECEIVABLES_FIELDS=1`; before that the method filter goes by the `manual_`/`offline_` reference and the date filter by the day the row was made; a test pins that no read names them. (3) The owner's receipt now reads method, reference and day received (behind the same flag). (4) A manager with `billing` could not pick a household without a directory read: `GET receivables/people` (names and ids only, receivables read) replaces the client's `hoa_members`/`hoa_units` reads and the "only who owes" fallback. (5) The `billing` grant had no switch on the manager settings screen, so no admin could turn it on (or off): added ("Record payments and deposits"); the Full service description says it is not included. (6) The data export failed outright while `payment_deposits` (or `hoa_financial_reports`) is missing on the instance: the worker now leaves out a collection the schema does not have yet. (7) A deposit can no longer be closed with a date in the future. (8) Typecheck: the receivables reads' batch typing, the record sheet's and route's validation narrowing, Mark paid's prefill, and an empty-state variant. (9) Three tests still pinned the old `billing` (notify-only, not on purpose).

**Listed, not fixed:** (1) the Payment Overview feed and "Collected" still read `amount_paid` from charges (Phase 1 carry-over): partial payments and credit do not show in the feed; reading `receivables/payments` there would fix it. (2) Mark paid in the charge panel opens the record sheet, which reads `receivables/open`: with the `receivables` module toggled off inside Collect the sheet cannot load (the index's own Mark paid still works). (3) Two reversals of one payment racing with the same key can both write until `FUNDS_DEDUPE_KEYS=1` (Phase 1's listed item); two closes of one deposit racing can write `deposit_closed` twice. The sheets disable their buttons while saving; the record route's replay key is safe (`stripe_payment_intent_id` is unique on the instance). (4) An owner asking for a unit that is not theirs gets an empty statement titled with that unit's number (no charges or names). (5) The demo seed has not been run: the demo community's offline payments carry no allocation rows until it is (the statement now copes either way).

Suite 456 files / 7636 tests green, typecheck clean, `pnpm audit:all` green.

**Waiting on the operator:** apply `pnpm create:receivables` (step 2), run `pnpm generate:types`, then set `RECEIVABLES_FIELDS=1` for the app; then the merge into `main`.

### Phase 4 — Bank accounts (needs Plaid keys from the user)

**Provider (2026-12-17):** Stripe Financial Connections is the first provider (spec `docs/spec-bank-feed-stripe.md`); Plaid is the backup. Closed by `docs/plan-bank-feed-live.md`: the four review items below marked closed (2.2 and 3.1), and pricing (HOA Connect pays 30¢ per bank as part of Track).

The build order in `docs/spec-bank-accounts.md` §8 replaces the old outline. Steps 1 and 3–8 are built on the branch against the no-network demo adapter and hand-written Plaid fixtures; step 2 (apply `pnpm create:bank`), step 9 (Sandbox check) and step 11 (Production) wait on the operator, and so does the merge into `main`.

Step 10 review (2026-12-05). **Built:** (1) `create:bank` (dry-run only): `bank_accounts`, `bank_transactions`, the new `hoa_connections` fields, `payment_deposits.bank_account`, `fund_transfers.source`/`from_account`/`to_account`; hand-written types, `bank_feed` and `plaid` choices, the Partial add-on map, the export map (`sync_cursor` stripped), four ledger keys. (3) The pure modules in `core/shared/bank/` (Plaid mapping with the sign flip in cents, pairing, deposit and expense matching, holdings with `dueToFunds` delegating and the no-mapped-account invariant tested over every funds case, balance trend, fund vs bank, access). (4) The Plaid adapter on plain `fetch` (error codes matched against a fixed list, no body kept), the platform calls (link token, exchange; 503 without keys) and the demo bank adapter. (5) `syncConnection` and the daily cron (`GET /api/bank/sync`): one stored-row read per page, the cursor saved only after every page is written, one restart on mutation during pagination, removed rows marked and their deposit or expense match dropped; a no-op before the schema. (6) Link token, connect (duplicate Item refused and removed at Plaid, replayed `clientKey`, first sync inline), disconnect, sync now, accounts and transactions routes; `dropPlaidItem` before any Plaid secret is dropped (bank disconnect, generic delete, pause, the sweep; ITEM_NOT_FOUND counts as removed); `plaid` refused on the generic create and its pause and credential replacement. (7) Deposit and transfer matching; a confirmed pair between funds becomes a `bank_pair` transfer through the approval rule and is done on the bank's date when approved; "Operating owes Reserve" follows the mapped accounts. (8) Setup › Bank accounts, Money › Bank, the OAuth return page, "Seen at the bank" on closed deposits, the owner's account balances, nav and pills, the demo seed (not run), a calm not-available state before the schema.

Checked and holding: every path that drops a Plaid secret removes the Item first and treats ITEM_NOT_FOUND as success; money is cents inside and dollars at the edges; a crash mid-sync re-reads from the saved cursor and the stored-row lookup (pending ids included) writes no duplicate; §3's gates (role first, then `requireModule`); nothing reads a new field or collection unless the bank collections answered or `RECEIVABLES_FIELDS` gates it (Directus 403 becomes 409 `bank_not_available`, or Phase 1's answer in `GET org/funds`); no secret, cursor or Plaid text in an answer or a log.

**Fixed in review:** (1) A rejected bank-pair transfer left its rows matched, and nothing could undo a pair: `releaseBankPair` (`core/server/utils/money-approvals.ts:738`) puts both rows back on rejection (`:802`, the row ids come from the read `bankPairOf` already makes) and on a void through `POST funds/transfers/[id]/void` (`void.post.ts:32`); new `DELETE /api/org/bank/matches/transfer` undoes a pair (a same-fund pair unpairs; an undecided transfer is voided with its approval; 409 `transfer_decided` once anyone has voted, `transfer_done` once it is on the books), with "Undo the pair" and "Unlink the expense" in the feed's row menu (`BankFeed.vue:215`). (2) The Connect button read "Connect a Bank" on the demo because the client has no `is_demo`: `GET bank/accounts` now answers `sampleBank` (demo community, or no Plaid keys; `accounts/index.get.ts:74`) and Setup reads it (`BankSettings.vue:41`). (3) The demo seed now removes a bank-pair transfer a visitor proposed, with its approval and votes (`core/shared/demo/bank.ts:333`). (4) The Track blurb names the bank feed, and moving below Track warns that a connected bank stays connected until an admin disconnects it (Decided 5's warning was missing; `core/shared/finance/levels.ts:81`, `:176`). (5) The sample bank serves the same ids to every community and `external_id` is unique across the instance, so a second community connecting it (any test org once the demo is seeded; every org uses it until Plaid keys exist) would fail its first sync on the unique constraint: the sync stores a demo connection's ids under the community (`core/server/bank/sync.ts:184`, `core/shared/bank/demo-ids.ts`) and the seed plans them the same way (`core/shared/demo/bank.ts:151`, `:167`). (6) Accounts the sync created had `owner_visible` false (the schema default) though Decided 2 says on for Operating-mapped accounts: a new account (no fund, so Operating) is created visible (`sync.ts:250`), and mapping an account to a fund other than Operating without saying turns it off (`accounts/[id].patch.ts:54`). (7) `GET bank/accounts` made four reads after the gate; it now makes one batch (`accounts/index.get.ts:44`).

**Listed, not fixed** (items 1 to 4 closed 2026-12-17 by `docs/plan-bank-feed-live.md`, packages 2.2 and 3.1; the rest stay open): (1) Two syncs of one connection at once (the cron and "Sync now") have no lock: the second can hit the unique `external_id` and fail that run. Nothing is lost or duplicated; the next run catches up. (2) A connection whose sealed secret no longer opens cannot be disconnected or deleted (`dropPlaidItem` answers 502 every time) while Plaid keeps billing its Item; it needs removing in the Plaid Dashboard or an admin "forget" path. (3) Below Track the bank pages and routes are hidden and the generic Connections list leaves `bank_feed` out, so an admin must move back to Track to disconnect; the level warning now says to disconnect first. (4) If the author write after the connection row is made fails, the new Item is removed at Plaid but the row stays with a dead token. (5) Two matches of one deposit racing can both write (no lock; Phase 3's same shape). (6) The shareable data export carries `bank_transactions` (spec §2: both tiers) though the feed is board-only (Decided 2: an outbound refund can name an owner); settle this before an export is shared with owners. (7) "Sync now" is rate-limited by `last_synced_at`, which only a successful sync writes: a failing bank can be retried at will, one Plaid call each. (8) `GET bank/transactions` reads twice after the gate (accounts, then rows); `GET bank/matches` reads every open row and up to 5,000 deposit payments per call. (9) A first pull larger than 20 pages of 500 rows finishes over the following daily runs. (10) The demo seed's removal of a visitor's bank-pair transfer leaves any ledger entries that transfer wrote (the ledger is append-only). (11) An approved (done) bank-pair transfer is not undone from the feed by design: move the money back with a manual transfer.

Suite 480 files / 8197 tests green. `pnpm typecheck` reports one error, in `core/server/quickbooks/sync.ts` (QuickBooks step 7, being built in parallel; not this phase's). No Directus schema or permission change was applied and no call reached Plaid.

**Waiting on the operator:** apply `pnpm create:receivables`, then `pnpm create:bank` (both dry-run only so far), then `pnpm generate:types` and set `RECEIVABLES_FIELDS=1`; `CONNECTIONS_SECRET_KEY` in every environment; a Plaid account with Sandbox keys (`PLAID_CLIENT_ID`, `PLAID_SECRET`, `PLAID_ENV=sandbox`, `PLAID_REDIRECT_URI`) in the local `.env` and Vercel Preview and Development, and the Dashboard settings in spec §9 (multi-select accounts, Transactions, US, the exact redirect URIs) for the step 9 Sandbox check; Production access, the compliance registration and OAuth institution approval, then the Production secret and `PLAID_ENV=production` in Vercel Production, for step 11; then the merge into `main`.

### Phase 5 — QuickBooks Online (needs an Intuit developer app from the user)

The build order in `docs/spec-quickbooks.md` §8 replaces the old outline (push mode left Phase 5: Decided 1). Steps 1 and 3–12 are built on the branch against the no-network demo adapter and hand-written Intuit fixtures; step 2 (apply `pnpm create:quickbooks`), step 13 (sandbox check) and step 15 (production) wait on the operator, and so does the merge into `main`.

Step 14 review (2026-12-05). **Built:** (1) `create:quickbooks` (dry-run only): `quickbooks_links`, `quickbooks_customer_map`, `quickbooks_fund_map`, `quickbooks_sync_runs`, the `accounting`/`quickbooks` choices, `qbo_realm`/`qbo_id` on charges and transactions (Decided 11: `source_id` stays a uuid), `credit_memo`; hand-written types, the export map, four ledger keys. (3) The pure modules in `core/shared/quickbooks/` (OAuth expiry and rotation, the signed state, the realm limiter, customer matching, the backfill cursor and CDC-or-reconcile, access). (4) The mirror plan (`mirror.ts`): one charge per (invoice, fund), class over item, unmapped lines to Operating and counted; payments spread over an invoice's fund charges in the apply order, unapplied to credit; credit memos; voids, deletes and holds; booking units with `refund_ref = <unit>:v<seq>`, a changed payment reversed and booked again; idempotent. (5) The `accounting` category, `saveCredentials` (reseal before use), the partial add-on map, the 25 s sync budget, the demo QuickBooks company and fixtures. (6) The adapter on plain `fetch` (refresh before expiry and once on a 401, `invalid_grant` → `provider_auth`, 429 → `RateLimited`, 10 s per fetch), connect, callback (state, nonce cookie, company change with a cutover date), disconnect with revoke, the status route; 503 without keys, 409 before the schema. (7) The sync worker: one lease per link, crash-safe backfill cursor, CDC or a reconcile past 29 days, `needs_backfill` customers, "pending → allocations → commit" writes with the net check, a run row and lease release on every pass; the 10-minute cron, Sync now and the run log; a no-op before the schema. (8) The webhook (Intuit signature in constant time, known realms marked dirty in one batch, 503 without a verifier). (9) The lead lock (`accountingLead`, `readBatchWithLead`, 409 `quickbooks_leads`) on charges, corrections, record, reverse, payment edit and assessment publish; the billing worker skips generation and late fees; Pay hidden and the payment intent refused on a mirrored charge. (10) Customer matching and fund mapping routes. (11) The `final_sync` transition step (schema version 2), skipped and never fatal. (12) Setup › QuickBooks, the manager's `/manage/quickbooks`, nav, "From QuickBooks" badges, a calm not-available state before the schema.

Checked and holding: money is cents inside and dollars at the edges; the worker checks every touched transaction's allocations against its net before writing them; a replay of every page writes nothing; a crash after the pending create or after the allocation rows is finished on the next pass, not booked twice (the units are read back from the rows); a void cancels the invoice's charges and a changed or deleted payment is reversed under its own `refund_ref` and booked again; the OAuth state is HMAC-checked in constant time, bound to the user, the nonce cookie and ten minutes; no token, secret or Intuit text reaches an answer, a log line or `last_error`; failing links are left out of the cron; nothing reads a QuickBooks collection or field unless the route is guarded (`guardQuickbooks` → 409, the lock and the cron read 403 as "no link"), and the money pages' `source` reads (`payment_requests.source` exists on the instance; `quickbooks` is a new choice, not a new field), `CHARGE_FIELDS` in `core/server/utils/receivables.ts` and the my-charges `source` name existing fields only.

**Fixed in review:** (1) The webhook filtered `quickbooks_links` on `qbo_realm`, a field that collection does not have (it is `realm_id`): on the live instance Directus would answer 403, the route reads that as "schema missing", and no notice would ever mark a link dirty (`core/server/api/quickbooks/webhook.post.ts:34`; the test's fake now filters on `realm_id`). (2) A sync pass makes many calls with the connection row it read once, and a reseal never reached that row: after the first refresh every later call opened the old secret and refreshed again with a refresh token Intuit had replaced, which can answer `invalid_grant` and set the link failing. `withConnection` now puts the resealed secret on the caller's row once it is written (`core/server/connections/call.ts:222`; test in `connection-secrets.test.ts`). (3) The billing worker applied held credit while QuickBooks leads: an unapplied QuickBooks payment would have been put on mirrored charges as `credit_applied` rows, then booked again when QuickBooks applied it. Credit is applied only when QuickBooks does not lead (`scripts/billing-worker.ts:863`). (4) `money/approvals/[id]/decide` settled a waiver or move against a charge while QuickBooks leads: it now answers 409 `quickbooks_leads` for those kinds before anything is written, the approval staying open (`decide.post.ts:47`). (5) A QuickBooks copy could be corrected, waived, moved or withdrawn once its link was frozen (the lock is off then; Decided 10 keeps the rows read-only): `refuseMirroredCharge` (`core/server/utils/quickbooks.ts:94`) answers 409 `quickbooks_mirrored` in those four routes and in decide. (6) Disconnect and a company change froze the link without dropping its lease, so a pass still running could finish its backfill and write `status: live` back onto a frozen link (re-locking the community with no connection): the freeze now clears `lease_owner`/`lease_until` (`disconnect.post.ts:49`, `callback.get.ts:191`). (7) CDC answers at most 1,000 objects per entity and does not page: a full list now starts a reconcile in place of the next CDC, which sets `cdc_since` to the ask when done (`core/server/quickbooks/sync.ts:1025`). (8) The four QuickBooks ledger builders moved from `core/server/quickbooks/oauth.ts` to `core/shared/ledger/entries.ts` (`buildQuickbooks*Entry`; oauth.ts re-exports the three the routes use), and the company-changed sentence names the day as "Dec 4, 2026". (9) The level picker hid Receivables as unbuilt, though Phase 3 built it at Collect: every feature is listed now (`app/components/Finance/LevelPicker.vue:39`). Tests: decide and the four frozen-copy refusals in `quickbooks-lead-lock.test.ts`, the reseal on the caller's row, the CDC overflow and the lease cleared on disconnect.

**Fixed after the review (2026-12-05):** (a) Board seats have a read-only door: the Money hub's QuickBooks pill (`quickbooks-admin`, `/admin/quickbooks`, `money:read` and the `quickbooks` module; `core/shared/nav/registry.ts`, `app/pages/[slug]/admin/quickbooks.vue`), the same component as Setup and `/manage`, its controls from the status answer's `access`; the Customers tab shows only to who may match. (b) Decided 12 (spec): while QuickBooks leads no community charge is paid online (`paymentintent.post.ts` answers 409 `quickbooks_leads`, and now passes its own 4xx refusals through instead of "Payment intent creation failed"); the billing worker returns before autopay and reminders, and the reminder engine's dues rule reads the link beside the charges and sends nothing; `my-charges` and `my-charges/[id]` read the link inside their batch and answer `payable`, `counted` and `quickbooks_leads`, the credit only from mirrored rows (`refund_ref` `qbo:…`) and `credit_covers` 0 (`core/shared/quickbooks/owner-view.ts`); Payments, the charge page and the pay sheet follow them. (c) `GET money/schedules` answers `quickbooks_leads` from the same batch; the Recurring tab hides pause/resume/cancel and says why, and the charge form makes nothing and hides Recurring. The real lock, applied 2026-12-06 on the operator's word: an O2M alias `quickbooks_links` on `hoa_organizations`, then on the HOA admin policy's `payment_schedules` update and delete permissions an item filter. **Corrected 2026-12-06 after a real-admin test:** the first filter (`organization.quickbooks_links._none` with mode and status) was a no-op, because Directus ignores a compound subfilter inside an O2M `_none` (and answers 400 for a single-field one reached through `organization`). The lock is now a boolean `hoa_organizations.quickbooks_leads`, kept by `syncQuickbooksLeadFlag` (`core/server/utils/quickbooks.ts`) when a link is created or frozen, and the filter is `{ organization: { quickbooks_leads: { _eq: false } } }` beside the admin-of clause (`pnpm add:quickbooks-lead-flag`). Checked with a real HOA admin session: 200 with no link, 403 on update and delete while the link leads, 200 once frozen. An admin could still flip the flag through Directus (the policy updates `hoa_organizations` with `*`). A create permission's validation sees only the payload, not related rows, so create stays open until schedule writes move behind a route that calls `requireNoAccountingLead`; meanwhile a schedule made while QuickBooks leads bills nobody (the worker skips the org) until the link is frozen. (d) Every mirror write carries its key under `FUNDS_DEDUPE_KEYS=1` (charges and allocations `dedupe_key`, transactions the always-unique `stripe_payment_intent_id`, all from `mirrorKey`); the worker now reads RECORD_NOT_UNIQUE as "already written": the pass ends `partial` ("Another sync of this company wrote these rows first."), the link is not marked failing, and the next pass writes nothing (`core/server/quickbooks/sync.ts`, the racing-writers test in `quickbooks-sync.test.ts`). Home's owed, Up next and the Pay badge now read `my-charges` and follow the same flags (9ca2386e); the legacy `/payments` page is untouched (the server refuses its Pay).

**Listed, not fixed:** (3) A fund-map change does not re-fund charges already mirrored: `planUpserts` skips an invoice whose `LastUpdatedTime` has not moved, even on a reconcile. It needs the map's version in the charge's metadata and a forced re-plan. (4) Reconcile skips gone-detection on a link with a cutover date, so on such a link an object deleted in QuickBooks while CDC was more than 29 days behind stays. Turning it on as is would mark an invoice re-dated before the cutover as deleted, which is never undone. (5) A crash between a page's transaction commit and its charge settle leaves `amount_paid` stale on those charges until each invoice is loaded again (its next change or a reconcile). (6) A confirmed customer's history is read with one page per entity (1,000 invoices, credit memos and payments). (7) The cron's budget is checked before each Intuit call, not before a page's writes; a large page can run a pass past 55 s (Vercel's default limit then ends it; the cursor makes the next run safe). No `maxDuration` is set for the route. (8) No ledger entry for matching or fund mapping (spec §2 names four events). (11) An explicit Operating mapping is stored as no fund, so the run still counts that class as unmapped. (12) The callback does not start the first backfill pass; the cron takes it within ten minutes. (13) If a refresh succeeds at Intuit and the reseal write then fails, the new refresh token is lost; whether the old one still works depends on Intuit (unconfirmed, R2), else an admin connects again.

Suite 483 files / 8257 tests green, `pnpm typecheck` clean, `pnpm audit:all` green (28 audits). No Directus schema or permission change was applied and no call reached Intuit.

**Waiting on the operator:** apply `pnpm create:receivables` and `pnpm create:funds-dedupe` (then `RECEIVABLES_FIELDS=1` and `FUNDS_DEDUPE_KEYS=1`), then `pnpm create:quickbooks`, then `pnpm generate:types` — the receivables and dedupe schema before step 7 goes live; `CONNECTIONS_SECRET_KEY` in every environment; an Intuit developer account and app, the five `QUICKBOOKS_*` variables (`QUICKBOOKS_CLIENT_ID`, `QUICKBOOKS_CLIENT_SECRET`, `QUICKBOOKS_ENVIRONMENT`, `QUICKBOOKS_REDIRECT_URI`, `QUICKBOOKS_WEBHOOK_VERIFIER_TOKEN`) in the local `.env` and Vercel Development/Preview, the exact redirect URIs and the webhook endpoint with its entities, for the step 13 sandbox check; the production app settings (host domain, launch, Disconnect, EULA and privacy URLs), questionnaire and security assessment, then the production keys in Vercel Production, for step 15; then the merge into `main`.

### Schema status (2026-12-05)

Applied on the operator's word, in order: `pnpm create:funds-dedupe`, `create:financial-reports`, `create:receivables`, `create:bank`, `create:quickbooks`; types regenerated (the four NOT NULL fields the generator reads as optional are now marked required in the scripts for fresh instances; the live meta.required flags are an open ask). `FUNDS_DEDUPE_KEYS=1` and `RECEIVABLES_FIELDS=1` set in the local `.env` (Vercel environments still to set). Demo seed run: both demo communities at Track with funds, a transfer, allocations, deposits, the sample bank and three reports. Browser walk as admin, board seat and owner on the demo: no errors; a `billing` manager was not walked (the demo manager has no grant). Suite 483 files / 8270 tests, typecheck clean, audits green. The "waiting on the operator" lines above that name these five scripts or the two flags are done.

**Update after the review (2026-12-05, `docs/review-funds-ar-b51a1f.md` on main).** `FUNDS_DEDUPE_KEYS` and `RECEIVABLES_FIELDS` now default ON in code (`fundsDedupeKeysOn`, `receivablesFieldsOn`); nothing needs setting in Vercel. `=0` turns either off, for an instance where the matching create script has not run. Charges now settle from the absolute sum of their allocations and stamp `payment_requests.metadata.allocated_cents` (core/shared/funds/settle.ts); a transaction with no `payment`/`credit` rows is completed on refund, reversal, a record-route retry or a webhook resend (`completeBooking`). Before deploying, run `pnpm backfill:allocations --dry`, then `pnpm backfill:allocations` (scripts/backfill-payment-allocations.ts): it writes rows for payments booked before allocations, idempotently. Dry run against the live instance on 2026-12-05: 121 succeeded/refunded transactions, 120 already have rows, 1 to backfill (Transition Test HOA [TEST FIXTURE]: 1 payment row, $450.25 on charges, no credit, no refund). Not yet run for real: the operator's call. The 1033 import should write its own allocation rows; if it does not, run the backfill after it.

---

## 10. Open decisions (the user's call)

1. **Confirm the reversal in §0.** P0.1 assumes yes.
2. **Which QuickBooks mode ships first.** Recommend "QuickBooks leads": it is
   the one a property manager needs and it is read-only, so it is the safer
   first build. **Taken by the conductor on the recommendation, 2026-12-04:
   "QuickBooks leads", read-only, ships first (spec-quickbooks Decided 1); the
   operator may override.**
3. **Is Records a cheaper tier, and is Track a paid add-on?**
4. **Default owner visibility for reserve and special assessment funds.**
   Recommend balances visible, per-row detail board-only for reserves.
5. **Apply-order default.** Recommend assessments and dues before fees.

---

## 11. Kickoff prompt for the conductor

Open a new session in this repo, set its model to Opus, then paste:

```text
Run docs/plan-funds-and-ar.md as conductor. Read §8 and §9 first and follow the conductor rules exactly. Check git status: if another session has work in the main checkout, set up the funds-ar worktree as §8 says. Run Phase 0 now: P0.1 and R1 to R3 on Haiku, S1 on Opus, each in its own fresh nested session. Bring me the spec's questions and stop. After I answer, build Phase 1 step by step in fresh sessions on the model each step names. Do not use Fable unless the escalation rule is met, and tell me first. Commit locally, never push, and ask me before applying any schema or merging funds-ar into main.
```

---

## 12. Research findings (Phase 0)

From official vendor docs only; items marked "unconfirmed" were not found stated on an official page.

### R1 — Plaid (checked 2026-12-04)

- **Accounts per Item:** An Item is one login at one institution, so one Item can carry several accounts there (operating + reserve checking). Plaid's Items doc describes an Item as a login and says re-linking the same account creates a new Item_id; it does not state multi-account behavior outright. Source: https://plaid.com/docs/api/items/ (multi-account wording: unconfirmed as an explicit statement).
- **User account selection:** Yes. The Link Account Select pane lets users choose which accounts to share, set to single select, multi select, or "Require all" (all preselected). Plaid recommends multi select for banking. Configured in the Link customization in the Dashboard. Source: https://plaid.com/docs/link/customization/
- **Transactions history:** `days_requested` sets initial pull; default 90 days, maximum 730 days (about 24 months). Kept history grows while the connection stays active. Source: https://plaid.com/docs/transactions/
- **Statements product:** Exists (`/statements/list`, `/statements/refresh`, STATEMENTS_REFRESH_COMPLETE webhook). Covers bank depository accounts (checking/savings); money market listed on the underwriting page. US only. Not all institutions are supported, and Plaid says a fallback is needed. Sources: https://plaid.com/docs/statements/ , https://plaid.com/docs/api/products/statements/ . Statement lookback depth: unconfirmed.
- **Pricing model:** Transactions is a monthly subscription per Item, billed per calendar month (UTC), not pro-rated, charged even with no API calls while the access_token is valid. `/transactions/refresh` is billed per request. Balance is per successful request. Auth is one-time per Item. Source: https://plaid.com/docs/account/billing/
- **Public list prices:** Not published. The pricing page shows no per-Item or per-call rates; volume pricing goes through sales. Plaid says rates are shown when applying for Production. Source: https://plaid.com/pricing/ . Statements per-Item price: unconfirmed.
- **Limited Production:** Up to 200 API calls per product with live data at no cost. Source: https://plaid.com/pricing/
- **Production steps (US/CA):** (1) Get Production access; requires a paid plan or trial, and Plaid enables the account. (2) Complete compliance-center registration: app display info, company info, Master Services Agreement, and a security questionnaire before bank APIs. (3) Wait for OAuth institution approval. Source: https://plaid.com/docs/link/oauth/
- **OAuth timing:** Most institutions are available within hours of registration. Fidelity and Schwab can take longer (Schwab up to 5 business days after Production approval). Chase requires the questionnaire. Overall review timeline: unconfirmed. Source: https://plaid.com/docs/link/oauth/

### R2 — QuickBooks Online (checked 2026-12-04)

- **Class/Location tracking tiers:** Plus includes it, capped at 40 combined tracked classes and locations; Advanced includes it uncapped; Simple Start and Essentials do not include it. Pricing page is labeled 2025. Source: https://quickbooks.intuit.com/subscription/ (fetched)
- **Class vs location:** Class can be set per line; location applies to the whole transaction. Classes nest up to 5 levels. Source: search snippets from quickbooks.intuit.com learn/support pages (unconfirmed on official page).
- **App Partner Program tiers and prices:** Builder has no program fee and a 500,000 CorePlus calls/month allowance. Silver/Gold/Platinum fees of $300/$1,700/$4,500 and 1M/10M/75M allowances appear in search snippets from https://help.developer.intuit.com/s/article/platform-service-fees. Could not fetch the page. Unconfirmed on an official page.
- **Core vs CorePlus metering:** Snippets say Core (mostly data-in) is free and CorePlus (mostly data-out, such as reads and reports) is metered. Sandbox is reportedly not metered. Source: https://help.developer.intuit.com/s/article/API-classification-for-the-Intuit-App-Partner-Program. Unconfirmed (fetch failed).
- **Overage behavior:** Builder CorePlus calls beyond the allowance are throttled with HTTP 429, retry after 60s. Source: https://developer.intuit.com/app/developer/qbo/docs/learn/limits-and-throttles (fetched, via the static mirror).
- **REST rate limits:** 500 requests/min per realm ID; 10 requests/sec per realm ID and app. Source: same limits page (fetched).
- **Production keys:** A self-assessment questionnaire is required before production credentials are issued, and apps undergo an annual security assessment. Source: https://static.developer.intuit.com/output_html/qbo/docs/go-live/publish-app/platform-requirements.html (fetched).
- **App Store listing:** Snippets describe technical, security, and marketing review stages plus EULA and privacy URLs. Unconfirmed on an official page. Source: https://developer.intuit.com/app/developer/qbo/docs/go-live/list-on-the-app-store (not fetched).
- **Webhook entities:** Account, Bill, BillPayment, Budget, Class, CreditMemo, Currency, Customer, Department, Deposit, Employee, Estimate, Invoice, Item, JournalCode, JournalEntry, Payment, PaymentMethod, Preferences, Purchase, PurchaseOrder, RefundReceipt, SalesReceipt, TaxAgency, Term, TimeActivity, Transfer, Vendor, VendorCredit. Customer, Invoice, Payment, and Class all support webhooks, with Create/Update/Delete and Merge or Void events as applicable. Source: https://static.developer.intuit.com/output_html/qbo/docs/develop/webhooks/configure-webhooks.html (fetched).
- **CDC:** Snippets say CDC covers most Accounting entities, has a 30-day window, and returns at most 1,000 objects per response. Source: https://developer.intuit.com/app/developer/qbo/docs/learn/explore-the-quickbooks-online-api/change-data-capture (not fetched). Unconfirmed. Intuit's best practices recommend webhooks as the primary feed with CDC as a catch-up. Source: https://developer.intuit.com/app/developer/qbo/docs/develop/webhooks/best-practices (not fetched).
- **Access token:** Valid for 60 minutes (3,600 s). Source: https://static.developer.intuit.com/output_html/qbo/docs/develop/authentication-and-authorization/oauth-2.0.html (fetched).
- **Refresh token:** Rolling 100-day expiry, extended on each use. Hard cap of 5 years, visible via x_refresh_token_hard_expires_in when requested. Source: same OAuth page (fetched).
- **Refresh token rotation:** Each refresh returns a new refresh token, and the old one stops working. Store the latest. The "updated every 24 hours" detail is unconfirmed. Forum reports of invalid_grant after reuse exist; no official fix found.

### R3 — Stripe Connect Express payouts (checked 2026-12-04)

**Yes, with conditions.** An HOA's Express account can hold several external bank accounts in USD and pay out to a chosen one by passing `destination`, provided the accounts are added by the account holder in the Express Dashboard (platform cannot add them via API for Express) and the payout is created as a manual payout on the connected account.

- Multiple accounts: a connected account can have multiple external accounts; limit 10 per currency; platform can disable "collect multiple external accounts per currency" in settings. https://docs.stripe.com/connect/payouts-bank-accounts
- Who adds them: Express has a Stripe-hosted dashboard, so the platform cannot create, update, or delete external accounts via API; the account holder manages them in the Express Dashboard. Platform may only prefill/collect during onboarding. https://docs.stripe.com/connect/payouts-bank-accounts ; https://docs.stripe.com/connect/manage-connected-account-payouts
- Adding a second account via API (if ever needed, non-Express only): use the create bank account endpoint, not `external_account` (which overwrites). https://docs.stripe.com/connect/payouts-bank-accounts
- Choosing the account: `destination` on `POST /v1/payouts` with `Stripe-Account` header; if omitted, the `default_for_currency` account is used. https://docs.stripe.com/api/payouts/create ; https://docs.stripe.com/connect/manual-payouts
- Manual vs automatic: the documented on-demand pattern is `payments.payouts.schedule.interval=manual` (funds held in balance; holding period US 2 years). Platform controls schedule for Express. https://docs.stripe.com/connect/manual-payouts
- Unconfirmed: whether `destination` is accepted while the schedule is still automatic (unconfirmed, not stated on the payouts create page).
- Unconfirmed: exact controller properties (`controller.dashboard.type`, `controller.requirement_collection`) and whether they change any of the above; the Express doc is marked legacy (v1), and v2 Accounts is recommended for new platforms. https://docs.stripe.com/connect/express-accounts
- Note: updating a default external account requires deleting-order rules: cannot delete the default for a currency unless another is made default first. https://docs.stripe.com/connect/payouts-bank-accounts
- Failed payout disables that external account until the holder fixes it. https://docs.stripe.com/connect/manage-connected-account-payouts
