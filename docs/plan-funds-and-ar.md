# Plan — Funds, receivables, bank accounts and QuickBooks

> Drafted 2026-12-03. Companion to [plan-payhoa-parity.md](plan-payhoa-parity.md)
> (billing engine, bank feed, reference reports) and [ROADMAP.md](ROADMAP.md).
> Status: **proposed — nothing here is built** except the transition handover
> checklist (`3e1fb31d`).
>
> This plan is written to be run by a **conductor session** that hands each work
> package to a nested session on the cheapest model that can do it. See §8 before
> starting any work.

---

## 0. The decision this plan changes

ROADMAP's locked decisions say *"Simple reporting, NOT QuickBooks — 1033's
fund-segregation/reconciliation engine is the cautionary tale"*, and Phase 2
lists fund segregation under "Explicitly NOT".

This plan reverses the fund half of that and keeps the rest:

| Stays | Changes |
|---|---|
| No journal, no double entry, no chart of accounts | Every money row carries a **fund** |
| No reconciliation state machine | Transfers between funds are first-class records |
| QuickBooks is the general ledger for anyone who wants one | The app can **sync receivables** with QuickBooks Online |
| The app records money; it does not move it | (unchanged) |

The rule that keeps this from becoming the 1033 engine: **fund tagging, not fund
accounting.** A fund balance is always

    opening balance + money in − money out ± transfers

computed from rows that already exist. If a feature needs a debit and a credit
to be correct, it is out of scope.

Package **P0.1** amends ROADMAP and plan-payhoa-parity to match.

---

## 1. Where the code is today

Checked 2026-12-03 on `main` at `8a84f4b1`.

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
- Not built: bank feed (Plaid), `hoa_financial_reports`, budgets, any
  QuickBooks code. `payment_plans` was optional in the billing-engine phase;
  check whether it shipped before the assessment wizard relies on it.
- Every org on the Directus instance is test data. No migration scripts are
  needed; schema scripts may reshape rows freely.

---

## 2. Funds

**Schema** (`scripts/create-funds.ts`, idempotent, `pnpm create:funds`)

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

**Mixed payments are allowed.** Owners will send one cheque for dues plus an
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

For a treasurer or a property manager taking payments outside the app.

- **Receive payments** screen: pick a unit or owner, see open charges, enter
  amount, method, reference (cheque number), date received; allocation is
  proposed and editable; several payments batch into one deposit whose total
  should match the bank.
- `record.post.ts` is replaced by a route that takes amount, method, reference,
  date and explicit allocations, and uses a generated reference instead of
  `manual_<chargeId>`.
- Managers get this through a new `payments` area grant, **off** by default for
  existing managers (the grant tests already assert that new grants default
  off).
- Aging by fund; per-unit statement PDF by fund; reminders and credits visible
  to the owner on their own ledger.
- Later, with the bank feed: a deposit row suggests matching open charges.

---

## 5. Bank accounts

Extends Phase 2 of plan-payhoa-parity, with two changes to its schema:

- Accounts are **rows** (`bank_accounts`), not JSON on the connection, so each
  can carry `fund` (default fund), `owner_visible` and a balance history.
- A matched pair of rows between two connected accounts becomes a proposed
  `fund_transfers` row. That is the only transfer detection.

One Plaid connection covers every account under one bank login; a second bank
is a second connection. Communities that keep reserves in the operating account
still work: the fund balance will not equal the bank balance, and the report
says so. Statement PDFs through Plaid have limited coverage, so manual upload
stays as the fallback (research package **R1** confirms the details).

---

## 6. QuickBooks Online

Online only. Desktop has no cloud API and is out of scope.

**One source of truth per org, chosen at connection time, never both ways on
the same object.**

| Mode | Suits | Behaviour |
|---|---|---|
| QuickBooks leads | A manager who invoices and receives payments in QuickBooks | The app mirrors invoices, payments and credits read-only into its own rows |
| HOA Connect leads | Self-managed boards | The app pushes charges and payments out |
| None | Small communities | Receive-payments screen only |

- **Unit ↔ customer.** QuickBooks has no units, so each unit maps to a
  customer. A one-time matching screen suggests by name and address; a person
  confirms.
- **Fund ↔ class or item.** Classes need a higher QuickBooks tier; items work
  on any. **R2** confirms tiers, API metering and the review process before
  this phase is priced.
- **The mirror is a copy.** Every synced row is stored in the org's own
  collections with `source: "quickbooks"`, the company id and the QuickBooks
  id. Disconnecting freezes rows and never deletes them.
- **Full backfill on connect**, not from the connection date forward.
- **Change of company file.** Old rows stay, labelled with the previous
  company; matching is re-run; a cutover date prevents double import.
- **Transition.** The handover checklist (shipped) gains an executed
  "final sync" step once a connection exists.
- The connection belongs to `hoa_organizations`, never to a manager or billing
  account, and the transition planner lists it as staying with the community.

Only receivables are mirrored. The general ledger, vendor bills and
reconciliations stay in QuickBooks; year-end reports come in as reference
reports (§7).

---

## 7. Finance levels (simple mode)

A per-org setting on the existing modules field.

| Level | Includes |
|---|---|
| **Records** | Bank statements, financial reports, budget, required postings, optional read-only bank balances |
| **Collect** | Records + dues, autopay, owner ledger |
| **Track** | Collect + funds, bank feed, receivables workspace, QuickBooks |

- Records is Phase 3 of plan-payhoa-parity (`hoa_financial_reports`), moved up.
- With funds off, everything sits in the implicit Operating fund, so the same
  code serves every level. No level has its own code path beyond navigation and
  capability checks.
- Pricing: Plaid and QuickBooks carry per-connection costs, so Track is the
  natural paid tier. Decide in **P2.1**.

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

1. **One package, one session, fresh context.** Never fork the conductor's
   conversation into a worker. The brief is: the package id, "read
   `docs/plan-funds-and-ar.md` §N", the files in scope, and the done-when line.
   Do not paste plan text into briefs.
2. **Workers in their own worktree**, one writer per set of files. Packages
   marked parallel in §9 touch disjoint files and may run at the same time;
   everything else is sequential.
3. **Workers report in ten lines or fewer**: what changed, the test command and
   its result, anything left undone. No diffs in the report.
4. **The conductor verifies, it does not re-read.** For each finished package:
   `git diff --stat` on the branch, run the package's test command, and read
   only the files the done-when line names. A report is a claim, not proof.
5. **Merging.** The user's kickoff prompt authorizes merging each verified
   branch into local `main`. Never push. If a package fails verification, send
   the failure back to the same session; do not start a new one.
6. **Checks sized to the change.** Per package: its own tests and lint on the
   touched files. Full suite and typecheck once, in the phase's review package.
7. **Schema packages run alone.** Anything that runs a `scripts/create-*.ts`
   against Directus finishes, including `pnpm generate:types` and
   `pnpm setup:permissions`, before any dependent package starts.
8. **Stop and ask the user** for: anything needing an account or key (Plaid,
   Intuit), pricing, the open decisions in §10, or a Fable escalation.
9. After each phase, update §9 and stop. One phase per conductor run.

### Standing constraints for every worker brief

- Pure logic in `core/shared/<area>/` with Vitest; routes under
  `core/server/api/org/<area>/`; idempotent `scripts/create-<area>.ts`.
- New collections carry `organization`, join `core/shared/export/collections.ts`
  in the same package, and write a Community Ledger entry for anything a board
  would later point at. Visibility is decided in `core/shared/ledger/visibility.ts`.
- Never edit `app/components/ui`; wrap shadcn in a project component.
- Creates through the app token are authored as the token's user; set the real
  author in a second write.
- Cut Directus read counts instead of parallelizing them.
- Never read `node_modules/`, `.nuxt/`, `.output/`, `dist/`, `.claude/worktrees/`
  or lockfiles.

---

## 9. Work packages

Status: ☐ not started · ◐ in progress · ☑ merged · ✗ blocked (say why).

### Phase 0 — Decisions and research (all parallel)

| Id | Model | Package | Done when | Status |
|---|---|---|---|---|
| P0.1 | Haiku | Amend ROADMAP's "Finances scope" row and Phase 2 "Explicitly NOT" line, and plan-payhoa-parity §4, to point here | Both docs link to this plan and no longer exclude fund tagging | ☐ |
| R1 | Haiku | Plaid: accounts per connection, statement coverage, pricing per connection, production review steps. Official docs only | A short findings section appended to this file, with links | ☐ |
| R2 | Haiku | QuickBooks Online: class-tracking tiers, API metering and cost, app review, webhook entities, token lifetime | Same | ☐ |
| R3 | Haiku | Stripe Connect Express: multiple external accounts and payouts to a chosen one | Same, with a yes/no | ☐ |

### Phase 1 — Funds and allocation

| Id | Model | Depends on | Package | Done when | Status |
|---|---|---|---|---|---|
| P1.1 | Sonnet | — | `scripts/create-funds.ts`: collections and fields in §2 and §3, seeds, export map, permissions, types | Script is idempotent on a second run; types regenerated | ☐ |
| P1.2 | Opus | — (parallel with P1.1) | `core/shared/funds/`: `allocate.ts`, `balances.ts`, `assessment.ts`, pure, with tests | Tests cover partial, mixed, overpayment, apply order, refund reversal, rounding to the cent | ☐ |
| P1.3 | Sonnet | P1.1, P1.2 | Write paths: webhook writes allocations for every charge id; fund on charge, schedule and expense routes; `fund_transfers` routes with approvals | `tests/server/stripe-webhook*.test.ts` extended and passing; replayed webhook writes no duplicate allocations | ☐ |
| P1.4 | Sonnet | P1.1, P1.2 (parallel with P1.3) | Per-fund reports in `core/shared/reporting/ledger.ts`, `FinancialsReport.vue` and the PDF | Fund filter and per-fund balances; existing report tests still pass | ☐ |
| P1.5 | Sonnet | P1.3 | UI: Settings → Funds, fund picker on charge, schedule and expense forms, special assessment wizard, owner statement grouped by fund | Verified in the browser preview on a test org, light and dark, phone width | ☐ |
| P1.6 | Opus | all | Review of the phase's money paths, then full suite and typecheck | Findings fixed or listed here; suite green | ☐ |

### Phase 2 — Finance levels and reference reports

| Id | Model | Depends on | Package | Done when | Status |
|---|---|---|---|---|---|
| P2.1 | Sonnet | Phase 1 | Finance level setting, capability checks, navigation per level | Each level shows only its surfaces; tests on the capability function | ☐ |
| P2.2 | Sonnet | — (parallel) | `hoa_financial_reports`: schema, upload, publish, owner list by fiscal year, ledger entry | Upload-to-owner-view works on a test org | ☐ |
| P2.3 | Sonnet | P2.2 | Index reports for Ask the HOA | A question about an uploaded report cites it | ☐ |
| P2.4 | Opus | all | Review, full suite, typecheck | Suite green | ☐ |

### Phase 3 — Receivables workspace

| Id | Model | Depends on | Package | Done when | Status |
|---|---|---|---|---|---|
| P3.1 | Sonnet | Phase 1 | Replace `record.post.ts`: amount, method, reference, date, allocations; `payments` area grant | Two partial payments on one charge both record; manager without the grant gets 403 | ☐ |
| P3.2 | Sonnet | P3.1 | Receive-payments screen with batch deposits | Verified in the browser preview | ☐ |
| P3.3 | Sonnet | P3.1 (parallel with P3.2) | Aging by fund, per-unit statement PDF by fund, credits on the owner ledger | Report tests pass | ☐ |
| P3.4 | Opus | all | Review, full suite, typecheck | Suite green | ☐ |

### Phase 4 — Bank accounts (needs Plaid keys from the user)

Packages are cut after R1 lands and the user has a Plaid account. Outline:
schema and sync worker; account-to-fund mapping and feed UI; transfer pairing
and deposit matching; review.

### Phase 5 — QuickBooks Online (needs an Intuit developer app from the user)

Packages are cut after R2 lands and decision 2 in §10 is made. Outline:
connection and token storage; unit-to-customer matching; mirror with backfill;
push mode; final-sync transition step; review.

---

## 10. Open decisions (the user's call)

1. **Confirm the reversal in §0.** P0.1 assumes yes.
2. **Which QuickBooks mode ships first.** Recommend "QuickBooks leads": it is
   the one a property manager needs and it is read-only, so it is the safer
   first build.
3. **Is Records a cheaper tier, and is Track a paid add-on?**
4. **Default owner visibility for reserve and special assessment funds.**
   Recommend balances visible, per-row detail board-only for reserves.
5. **Apply-order default.** Recommend assessments and dues before fees.

---

## 11. Kickoff prompt for the conductor

Start the conductor session on Opus, then paste:

> You are the conductor for `docs/plan-funds-and-ar.md`. Read §8 and §9 and
> follow the conductor rules exactly. Run Phase 0, then Phase 1, starting one
> nested session per package on the model the table names. Do not use Fable
> unless the escalation rule is met, and tell me first. After you verify a
> package, merge its branch into local main; never push. Update the status
> column as you go and stop at the end of Phase 1.
