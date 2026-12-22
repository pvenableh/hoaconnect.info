# Plan — Payment options, QuickBooks both ways, and guides

Status: **morning steps done 2026-12-21; a few walks open. Track Q (Q.0, Q.6) is FROZEN** — HOA Connect now keeps the books itself, so QuickBooks is no longer the ledger. Superseded by `docs/plan-fund-ledger.md`; unfrozen only with `QUICKBOOKS_PUSH=1`. Night run: §5a. Conductor prompt: `docs/prompts/payment-options-conductor.md`.

Research behind this plan (read only the part a package names):
- `docs/research/payments-options/market.md` — how HOA platforms, management firms and lockbox banks take payments. Its Georgia notes do not apply: the launch state is Florida.
- `docs/research/payments-options/florida.md` — Florida Chapters 718 and 720 on funds, reserves, payment application, fees and records.
- `docs/research/payments-options/quickbooks.md` — what QuickBooks Online can and cannot do. Most Intuit developer pages could not be fetched; API details there are second-hand until package Q.0 checks them in the sandbox.
- `docs/spec-quickbooks.md` — the read-only QuickBooks mirror already built.
- `docs/plan-payments-easy.md` — the payment work already shipped (closed 2026-12-14).

## 1. The goal

A community picks how it takes money, in a few plain questions, and HOA Connect sets itself up to match. Members see every way they may pay. Each member's balance stays current whichever way they paid. When a bookkeeper keeps the books in QuickBooks, receivables arrive there without retyping, and dues, special assessments and reserves stay apart. Each admin, board member and manager gets a short guide for their own setup.

Launch state: Florida. Defaults and guides follow Chapter 718 (condominiums) and Chapter 720 (homeowners' associations); the community's kind picks which. `jurisdiction` stays in the model so other states can follow.

First community: 1033 Lenox (Lenox Plaza Association, Miami Beach, 28 units, a condominium under Chapter 718), target start 2027-04-01 (second quarter). It is the model for onboarding every later community, so nothing here may be specific to it.

## 2. What exists and what is missing

Built (do not rebuild):
- Charges, schedules, late fees, autopay, pay links, payment plans, statements, collections desk, online card and ACH through Stripe with the fee payer set per community.
- Offline payments recorded by staff: check, ACH, cash, money order, wire.
- Funds, fund-to-bank payout routing, fund transfers (`fund_move`, `bank_move`), sweeps, two-seat money approvals.
- Bank feed (Plaid, Stripe Financial Connections), bank matching, payee memory that already recognises Zelle sender names.
- QuickBooks read-only mirror, "QuickBooks leads": customers, invoices, payments and credits copied in; customer matching; class and item to fund mapping. Not live: no Intuit keys yet.
- Setup checklist and the "Go live with payments" checklist.

Missing:
1. Zelle is not a payment method. Members are never told the Zelle address, the cheque payee or what to write in the memo.
2. No single place where a community switches payment methods on and off.
3. While QuickBooks is linked, the app refuses every money write. A community cannot use QuickBooks and take online payments in HOA Connect together.
4. Nothing is written to QuickBooks. `app_leads` and `AccountingPush` are typed, not built.
5. A member cannot pay a QuickBooks invoice from HOA Connect; the pay link is not fetched.
6. When one payment covers two funds and lands in one bank account, nothing tells the board which account owes which.
7. No how-to guides or hints.
8. No guided way to move from one setup to another.

## 3. The product

### 3.1 Ways to pay

One settings page, "Ways to pay". Each method is a card with a switch, the few details it needs, and a preview of what the member will see.

| Method | Details the community gives | How the balance updates |
|---|---|---|
| Zelle | Zelle address, name on the account, what to write in the memo (default: unit number) | Matched from the bank feed, or recorded by staff or the bookkeeper |
| Check | Payee, mailing address or drop box | Recorded by staff or the bookkeeper |
| Bank bill pay | Payee, address, account reference to quote | As check |
| Online, card or bank (HOA Connect) | Stripe payouts connected; who pays the fee | At once |
| QuickBooks invoice link | QuickBooks linked, QuickBooks Payments on in their file | When QuickBooks reports the payment |
| Lockbox or management company portal | Link and instructions | Staff record, or a CSV file is imported |

The member's bill gains a "Ways to pay" section listing only what is on, with a copy button on the Zelle address and memo. For an offline method the member may tap **I've sent it** (amount, method, date). That makes a notice, not a payment: the balance shows "payment on its way", and the notice helps match the bank line when it arrives. Notices that match nothing after 10 days surface on the desk.

**Details belong to the bank account, not the community.** Zelle address, check payee and bill-pay reference are entered per bank account, and each fund already maps to a bank account. A community with one Zelle address enters it once and every fund uses it. A community whose reserve or special-assessment account has its own Zelle address enters that on that account. The member's bill then groups what is owed by where it must be sent: "Dues $350.00, Zelle to dues@…" and "Roof assessment $150.00, Zelle to reserve@…", each with its own copy button and memo. "I've sent it" notices and bank matching are per account, so a payment sent to the right account never needs a transfer. When all funds share one address the bill shows one line.

**The same block goes in every bill a member receives.** One pure function builds "ways to pay" for a given member and charge set (methods that are on, amounts grouped by where each is sent, addresses, memo, links); the bill page, the emails and the documents all render from it, so switching a method on or off changes all of them at once with no template editing.
- Where: the dues reminder email (`core/server/emails/reminder-dues.mjml`), the launch letter, statements, branded bill and receipt documents, and any new-charge notice. The survey lists the rest.
- What an email can carry: the Zelle address and memo as plain selectable text (an email cannot run a copy button); the community's Zelle QR code, when it has uploaded the one its bank issues for that account; the existing online pay link as the button; the QuickBooks invoice link when on; check payee and address.
- Zelle has no web link that opens a payment to a given address across banks. The email shows the address, memo and QR code, and a "See all ways to pay" button to the bill page, where copy buttons work. Q.0-style check in W.S: confirm what a bank's Zelle QR code encodes and that it scans from an email image.
- An account's details are shown only to members who owe something payable there, and never in a public page.
- Invoices that QuickBooks itself emails (setup C) are outside our reach. The bookkeeper's handoff sheet gives the exact wording to paste into the QuickBooks invoice message, and recommends turning QuickBooks' own emails off in favour of HOA Connect's where the firm agrees.

Fees are shown as a choice, in dollars on a typical bill: the community pays, the owner pays, or the owner pays on card only. A method with no fee (Zelle, check) is always shown first when one is on.

### 3.2 Four setups

The setup wizard asks three questions: Who keeps the books? Who sends the bills? How do members pay today? The answers pick a setup, and each setup switches on the right methods, the right checklist and the right guides. A community may change any switch afterwards.

| Setup | Books | Bills | Typical methods |
|---|---|---|---|
| **A. HOA Connect only** | HOA Connect | HOA Connect | Online, Zelle, check |
| **B. QuickBooks with HOA Connect billing** | QuickBooks | HOA Connect creates each charge and writes it to QuickBooks as an invoice | Online, Zelle, check; QuickBooks link optional |
| **C. QuickBooks with bookkeeper billing** | QuickBooks | Bookkeeper invoices in QuickBooks; HOA Connect copies them | Zelle, check, QuickBooks link; online optional |
| **D. Another system leads** (management company, lockbox, QuickBooks Desktop) | Theirs | Theirs | Their portal; balances arrive by CSV import |

B is new. C exists read-only and gains online payment and the pay link. D is import and export only.

### 3.3 QuickBooks: who owns what

The rule from `spec-quickbooks.md` stays: one owner per record, never two-way edits of the same record. What changes is that ownership is set per kind of record, not for the whole community. This replaces decisions 3, 6 and 12 of that spec.

| Record | Setup B | Setup C |
|---|---|---|
| Charge / invoice | HOA Connect creates, writes to QuickBooks. Edits and voids happen in HOA Connect only | QuickBooks creates, HOA Connect copies. App charge writes stay refused |
| Online payment (Stripe) | HOA Connect creates, writes to QuickBooks against the invoice | Same |
| Zelle, check, cash | One setting, **Who records offline payments**: HOA Connect (written to QuickBooks) or the bookkeeper (copied from QuickBooks). The other side's entry screen is closed | Same |
| Credits, write-offs | As charges | As charges |
| Fund transfers | HOA Connect records and writes to QuickBooks | Same |
| Expenses, bills, payroll, tax | QuickBooks only. Never touched | Same |

Rules the spec package Q.S must hold to:
- Every row carries its origin (`app` or `quickbooks`) and, once written, the QuickBooks id. The mirror skips any row it wrote itself.
- Writes go through an outbox with a retry and one idempotency key per row, so a replay writes nothing twice.
- QuickBooks cannot be stopped from accepting a payment our side also holds. A copied payment that matches a written one on customer, amount and date within three days is held as a **possible duplicate** for a person to settle; it is never merged or dropped by the app.
- Online payments land in a clearing account in QuickBooks. Each Stripe payout is written as a transfer from clearing to the fund's bank account, so the bookkeeper matches one bank line to one transfer. Fees the community absorbs post as an expense on the payout. The exact postings are the bookkeeper's call; Q.S proposes a default and makes the accounts a mapping.
- A failed write never blocks a member's payment. It queues, and Setup › QuickBooks says in plain words what is waiting and why.
- Recommended default for offline payments: **HOA Connect records.** It knows which unit a Zelle sender belongs to; the bookkeeper then matches the bank line to a payment already in QuickBooks.

### 3.3a Whose QuickBooks, and managers of several communities

**One QuickBooks company per association, owned by the association.** That is the recommendation the wizard and guides give, and the only arrangement the link supports:
- The association is the primary admin of its own QuickBooks company. The bookkeeping firm or management company is invited as its accountant and works in it from their own QuickBooks Online Accountant login. They do not need, and should not use, their own company file for the association's books.
- A firm may pay the subscription for its clients; ownership of the file stays with the association (how Intuit bills this is the firm's to confirm).
- Reasons the guide states plainly: the books are the association's records and must survive a change of manager or bookkeeper; each association's money must stay apart from every other's; QuickBooks cannot give a clean balance sheet per association inside a shared file. Florida's rules on this are in `docs/research/payments-options/florida.md`.
- A firm that keeps several associations inside **one** QuickBooks company (split by class or location) cannot link it. Those communities use setup D (CSV in and out) until their books are split out. The connect screen says so instead of failing.

Guard rails:
- One QuickBooks company links to one community, and one community to one company. Connecting a company already linked elsewhere is refused with the other community's name (shown only to a person with access to both).
- After Intuit's sign-in, the connect screen shows the company's name and asks "Is this {community}'s QuickBooks?" before anything is copied. A firm user who sees many client companies at Intuit's picker is the case this protects.
- The person who connects may be the association's admin, or a manager or bookkeeper the association has granted it. Disconnecting stays with the association's admin.

**A manager who runs several communities** keeps each community's setup, bank accounts, Zelle details and QuickBooks link separate; nothing is shared across communities. What the manager gains:
- **Use this setup for another community**: copies the choices (setup, methods on or off, fee payer, who records) to another community they manage. It never copies bank accounts, Zelle addresses or the QuickBooks link.
- **All communities, one list**: per community, payments waiting to be matched, transfers waiting on approval, and whether QuickBooks is up to date, each row opening that community.
- When a manager leaves, the association keeps its QuickBooks link and its records; the existing handover flow runs its final sync.

### 3.4 Funds and transfers

Funds stay as built. Each fund maps to a bank account and, when QuickBooks is linked, to a QuickBooks class or location and a deposit account.

New screen, **Transfers**, for the treasurer, manager and board:
- **Money in the wrong account.** When a payment is split across funds but landed in one bank account, the app works out what each account holds for another fund and shows one line each: "Operating holds $150.00 that belongs to Special assessment." One button proposes the transfer.
- **Loans between funds.** Reserve lending to Operating is recorded with its reason, the owners' vote that allowed it (§3.7), and a repayment date; the balance owed stays visible until repaid. Whether a Florida condominium may do this at all is counsel question C1; until answered the guide says to ask counsel first.
- Both use the existing two-seat approval. After approval the manager moves the money at the bank and marks it done, or the bank feed marks it. HOA Connect never moves bank money itself. The finished transfer is written to QuickBooks.

Keep it small: a list, a proposal sheet, an approval. No reconciliation workspace (the 1033 dashboard lesson).

### 3.5 Guides and hints

A small guide system, data not pages: `core/shared/guides/` holds each guide's id, who it is for, which setups it applies to, and its steps in plain words with a link to the screen each step uses.
- **How this works**: a panel on every money screen, showing the guides for that screen, that role and that community's setup only.
- **Hints**: one line beside a control the first time a person meets it, dismissed for good per person.
- **Payment setup checklist**: the existing "Go live with payments" list, now built from the chosen setup.
- **Handoff sheet**: a one-page branded document for the bookkeeper listing exactly what their QuickBooks file needs (items, classes or locations, clearing account, who records what), and one for the board listing its decisions.

Guides are written for people who are not accountants. No shadcn file changes; hints wrap the popover in a project component.

### 3.6 Changing setup

A community moves between setups with a wizard: pick the new setup, pick the date it starts, confirm opening balances per unit as of the day before, and review what changes for members. Nothing dated before the start date is rewritten. Leaving QuickBooks freezes the copied rows as today. For setup D and for QuickBooks Desktop there is a CSV export in QuickBooks' invoice import layout and a CSV import for balances and payments.

### 3.7 Florida rules built in

From `docs/research/payments-options/florida.md`. The statute text there was read through a summarising tool: treat subsection letters as leads, and items marked unverified as open until counsel answers §7. These are defaults and guard rails chosen by the community's kind (718 or 720), never legal advice shown as fact; each guide line that rests on one names the statute and the date it was checked, as the governing-documents feature does.

| Rule | Where | What the product does |
|---|---|---|
| Funds are held separately in the association's name; reserves may share an account with operating for investment only, and are always accounted for separately | 718.111(14) | One bank account per fund is the default. A shared account is allowed as an explicit choice with a floor: the app warns when the account falls below what reserves hold |
| A manager may not mix an association's money with their own or another association's | 718.111(14); Rule 61E14-2.001 (wording unverified; no 720 equivalent found) | Nothing is pooled or shared across communities (§3.3a) |
| A payment is applied to interest, then late fee, then costs and attorney fees, then the assessment, whatever the owner writes on it | 718.116(3); 720.3085(3)(b) | The Florida order is fixed for Florida communities. A payment sent to a fund's own Zelle address is still applied in this order; when that puts money in the wrong account, the Transfers screen shows it |
| Interest defaults to 18% a year, simple, when the documents set no rate; late fee is at most the greater of $25 or 5% of the installment | 718.116(3); 720.3085(3) | The late fee field refuses more. Interest is simple |
| A special assessment states its purpose in a written notice and is used only for that purpose; what is left is common surplus | 718.116(10) (720: notice rule only, 720.303(2)(c)) | Purpose is a required field; a close-out step returns or credits the surplus |
| Reserve money stays in reserves unless a majority votes otherwise in advance; SIRS reserves cannot be used for anything else | 718.112(2)(f); 720.303(6)(h) | A transfer or loan out of a reserve fund needs the vote's meeting and date before it can be proposed. A fund tagged SIRS refuses other-use transfers |
| Each unit has an account showing due dates, amounts, payments and balance; records are kept at least 7 years | 718.111(12)(a)11; 720.303(4)(a)10 | Already met by the unit ledger; the changing-setup wizard must not break it across the start date |
| Estoppel certificates are due in 10 business days with capped fees | 718.116(8); 720.30851 | Out of scope here; listed so the balance source is ready for it |
| A manager returns the association's records within 20 business days of termination (a rule reads 10) | 468.4334 (unverified wording) | The association owns its QuickBooks company (§3.3a) and the existing records export |
| Card surcharges | 501.0117 (enforceability unsettled) | Owner-paid card fee is off by default, shown before paying, and never entered in the assessment ledger |

## 4. 1033 Lenox

Proposed path, if the board agrees: setup **B**, Zelle and check kept, online payment added with the owner paying the fee, HOA Connect recording Zelle and checks from the bank feed, separate bank accounts per fund.

| When | What | Who |
|---|---|---|
| January 2027 | Board picks the setup and methods; bookkeeping firm chosen and asked the §7 questions; counsel asked the Florida questions in §7 | Board, Peter |
| January | Intuit developer app created (free), development keys supplied | Peter |
| January to February | Tracks W, G, Q, T built against test communities | Conductor |
| March | Bookkeeper's QuickBooks file connected to a test copy; one month run side by side; production keys after Intuit's security questionnaire | Peter, bookkeeper |
| 2027-04-01 | Start date. Opening balances as of 2027-03-31 confirmed per unit | Board, bookkeeper |

No package may email 1033 Lenox's members. Launch letters are sent by Peter, by hand, when the board says so.

## 5. Packages

Legend: ☐ not started · ◐ in progress · ☑ done · ✗ dropped. One fresh nested session per package, on the model named. Tracks W, G, Q and T each run one package at a time; W and Q may run side by side after their schema is applied.

### Phase 0 — Survey and specs

| Id | Model | Depends | Package | Done when | Status |
|---|---|---|---|---|---|
| 0.1 | Haiku | — | Survey, read-only: every call site of `requireNoAccountingLead`; the offline method list and where it is shown; what `fund-sweep` and `fund_transfers` already compute; the payments-launch checklist shape; whether the QuickBooks webhook reads the CloudEvents format; which bank feed fields carry sender name and memo; every email template and document that shows a balance or a pay link; what a manager of several communities has today (community switcher, any cross-community list, how `manager_permissions` are granted). Write findings to §9 | §9 survey filled, 40 lines at most | ☑ |
| W.S | Opus | 0.1 | `docs/spec-payment-options.md`: §3.1, §3.2, §3.3a (manager parts), §3.6, §3.7 as records, routes, pages, tests, build rows; the schema script's contents | Spec committed; open questions answered from §7 or listed | ☑ |
| Q.S | Opus | 0.1 | `docs/spec-quickbooks-push.md`: §3.3 and the QuickBooks half of §3.4 as records, pure modules, outbox, lock changes, tests; amends `spec-quickbooks.md` decisions 3, 6, 12 | Spec committed; every row of the §3.3 table has a test named | ☑ |
| G.S | Sonnet | W.S | `docs/spec-guides.md`: §3.5 as a registry shape, components, the list of guides per setup and role | Spec committed with the guide list | ☑ |

### Track W — Ways to pay (needs no QuickBooks)

| Id | Model | Depends | Package | Done when | Status |
|---|---|---|---|---|---|
| W.0 | Sonnet | W.S | Schema script for W and G (`scripts/add-payment-options.ts`, dry run by default): payment options per community, pay-to details per bank account (Zelle address, payee, reference), `zelle` method, payment notices, setup choice, guide dismissals. **Planned stop: Peter approves the apply in this session.** Then `pnpm generate:types`, `pnpm snapshot:layout` | Applied on Peter's word; second run skips everything | ☑ |
| W.1 | Sonnet | W.0 | Pure options module, setup presets, routes; Florida defaults by community kind (§3.7): fixed payment order, late fee cap, simple interest, owner-paid card fee off | Spec tests pass, including a 718 and a 720 community | ☑ |
| W.2 | Sonnet | W.1 | "Ways to pay" settings page with member preview; setup wizard (three questions) | Walk as admin and manager, light and dark, phone width | ☑ |
| W.3 | Sonnet | W.1 | Member bill: Ways to pay section grouped by where each amount is sent, copy buttons, "I've sent it" notices | Walk as owner with one shared Zelle address and with one per fund; a notice shows "on its way" and changes no balance | ☑ |
| W.3b | Sonnet | W.3 | Ways to pay in emails and documents: one shared builder, the block added to the dues reminder, launch letter, statement and bill documents; Zelle QR upload per account. No email is sent in tests or walks | Rendered previews for a community with one Zelle address, one per fund, and none; light and classic layouts | ☑ |
| W.4 | Opus | W.3 | Desk: match bank-feed lines to units using payee memory, memo and notices; confirm to record; stale notices | Tests: one line never records twice; a split payment allocates across funds to the cent | ☑ |
| W.5 | Sonnet | W.2 | Changing setup wizard; CSV export in QuickBooks invoice layout; CSV import of balances and payments for setup D | A test community moves A to D and back with balances unchanged | ☑ |
| W.6 | Sonnet | W.2 | Managers of several communities (§3.3a): "Use this setup for another community" and the all-communities list | Tests: bank accounts, Zelle details and the QuickBooks link are never copied; a manager sees only communities they manage | ☑ |
| W.R | Opus | W.1–W.6, W.3b | Review of track W | Findings fixed or listed in §9 | ☑ |

### Track G — Guides

| Id | Model | Depends | Package | Done when | Status |
|---|---|---|---|---|---|
| G.1 | Sonnet | G.S, W.0 | Guide registry, How this works panel, hint component, dismissals | Tests on which guide shows for which role and setup | ☑ |
| G.2 | Sonnet | G.1, W.2 | Write the guides and hints for setups A and D and every role; checklist built from the setup | Each guide walked on its real screen | ☑ |
| G.3 | Sonnet | G.1, Q.5 | Guides for setups B and C; bookkeeper and board handoff sheets | Sheets render for a test community in each setup | ☑ |

### Track Q — QuickBooks both ways

> **Frozen (2026-12-22).** HOA Connect keeps the books itself; the design is in `docs/plan-fund-ledger.md`. The QuickBooks push and write work is frozen, not deleted: it stays behind env flag `QUICKBOOKS_PUSH` (off). Setups B and C (QuickBooks with HOA Connect billing, or with bookkeeper billing) are not offered unless that flag is on. An accountant instead gets a monthly journal file that loads into QuickBooks or any ledger. The read-only mirror stays. Q.0 (sandbox run) and Q.6 (live run) do not run while frozen.

| Id | Model | Depends | Package | Done when | Status |
|---|---|---|---|---|---|
| Q.0 | Sonnet | Peter's development keys | Sandbox check of what the research could not confirm: invoice pay link by API, idempotent writes, payment into a named deposit account, transfer, class and location on lines, CloudEvents webhook. Replace fixtures with real shapes. **Cannot start without the keys; nothing else waits on it except Q.6** | Each item marked works or does not in §9 | ☐ |
| Q.1 | Sonnet | Q.S | Schema script (`scripts/add-quickbooks-push.ts`): origin and QuickBooks id on money rows, outbox, account and location mapping, link settings (who bills, who records). **Planned stop: Peter approves the apply in this session** | Applied; second run skips everything | ☑ |
| Q.2 | Opus | Q.S | Pure planning in `core/shared/quickbooks/push.ts`: charge to invoice, payment to payment, payout to transfer, skip-own-rows, possible-duplicate rule | Spec tests; a replay plans nothing | ☑ |
| Q.3 | Sonnet | Q.2 | Adapter write methods (`AccountingPush`), idempotency key, webhook accepting both formats | Adapter tests with fetch stubbed | ☑ |
| Q.4 | Opus | Q.1, Q.3 | Outbox worker with lease and retry; the lock becomes per record kind per §3.3 | Lock tests rewritten: each cell of the §3.3 table | ☑ |
| Q.5 | Sonnet | Q.4 | Setup › QuickBooks: who bills, who records, account mapping, what is waiting in plain words; pay link on copied invoices; online pay on setup C; the §3.3a guard rails (one company per community, confirm the company name, who may connect) | Walk with the sample company in B and in C; linking one company to a second community is refused | ◐ |
| Q.R | Opus | Q.1–Q.5 | Review of track Q, money paths first | Findings fixed or listed in §9 | ☑ |
| Q.6 | Sonnet | Q.0, Q.R | Live sandbox run end to end; then production keys | A sandbox company round-trips a charge, an online payment, a Zelle payment and a transfer. **Needs Peter** | ☐ |

### Track T — Transfers

| Id | Model | Depends | Package | Done when | Status |
|---|---|---|---|---|---|
| T.1 | Opus | W.R | Pure "held for another fund" calculation and loan balance, in `core/shared/funds/` | Tests: sums to zero across accounts; a finished transfer clears the line | ☑ |
| T.2 | Sonnet | T.1 | Transfers screen, proposal sheet, approval, mark done or bank-feed match; write to QuickBooks when Q.4 is in | Walk as treasurer, manager, second board seat | ☑ |
| T.3 | Sonnet | T.2 | Florida fund rules (§3.7): vote reference required on transfers out of reserves, SIRS tag refuses other uses, shared-account floor warning, special assessment purpose and close-out | Tests for each rule, for a 718 and a 720 community | ☑ |

### Final

| Id | Model | Depends | Package | Done when | Status |
|---|---|---|---|---|---|
| F.1 | Sonnet | all tracks | Seeds: one test community per setup | `pnpm` seed runs twice with no change | ☑ |
| F.2 | Opus | F.1 | Full suite, typecheck, `pnpm check:books`; walk every setup as admin, treasurer, manager, bookkeeper and owner; light, dark, phone | Green; findings fixed or listed | ◐ (walked and seeded; open items under "Morning run" in §9) |
| F.3 | Haiku | F.2 | Update `spec-quickbooks.md`, `stripe-setup.md` and this plan's status | Docs match what was built | ☑ |

## 5a. The unattended night run

Peter starts the conductor and leaves. Nothing in the night run may wait on a person, so three kinds of work move to the morning: schema applies (a session may only apply on Peter's own yes, given in that session), anything that needs Intuit keys, and browser walks of screens that read the new fields. Everything else is built and unit-tested overnight against hand-written types and fixtures, as the QuickBooks mirror was.

Changes to §5 for the night run:
- **W.0 and Q.1** write their script, run it dry, save the dry-run output to `docs/notes/payment-options-dry-run-{w,q}.txt`, and hand-write the new fields into `core/types/directus.ts` in one marked block each. They do not apply and do not ask.
- Every "Walk…" in a Done-when column becomes: component and route tests pass, and the walk is added to the morning list in §9.
- **Q.0, Q.6** are skipped. **F.1** writes the seed script and does not run it. **F.2** runs the full unit suite and typecheck only.
- A design question §7 does not answer: the session takes its spec's recommendation, writes it under §7 as "taken overnight", and goes on.
- A package that fails on its model is retried once on the next model up. If that fails it is marked ✗ in §5 with one line in §9, and the run continues with everything that does not depend on it.

Seven sessions, so the conductor is woken seven times, not thirty:

| Session | Model | Runs | Starts when |
|---|---|---|---|
| N1 Specs | Opus | 0.1 (handed to a Haiku subagent), W.S, Q.S, G.S | At once |
| N2 Ways to pay | Sonnet | W.0, W.1, W.2, W.3, W.3b, W.4, W.5, W.6 | N1 in |
| N3 QuickBooks | Sonnet | Q.1, Q.2, Q.3, Q.4, Q.5 | N1 in, beside N2, own worktree |
| N4 Guides | Sonnet | G.1, G.2, G.3 | N2 and N3 merged |
| N5 Transfers | Sonnet | T.1, T.2, T.3 | N2 and N3 merged, beside N4, own worktree |
| N6 Review | Opus | W.R, Q.R, and the same review of G and T; fixes what it finds | N4 and N5 merged |
| N7 Close | Sonnet | F.1 (script only), F.2 (suite and typecheck), F.3 (handed to a Haiku subagent), the morning list | N6 in |

Inside a Sonnet session, a package whose row says Opus (W.4, Q.2, Q.4, T.1) is handed whole to one fresh Opus subagent with its row and spec section as the brief; the session then runs that package's tests itself. One commit per package.

**Morning, with Peter** (a second, short conductor turn):
1. Read the two dry-run files; say yes to each apply in a session started for it; `pnpm generate:types`, `pnpm snapshot:layout`; confirm the generated types match the hand-written blocks.
2. Run the seeds; walk every setup as admin, treasurer, manager, bookkeeper and owner, light, dark and phone; `pnpm check:books`.
3. When Intuit keys exist: Q.0, then Q.6.

## 6. Conductor rules

- Conductor on Sonnet 5.5. Packages on the model in their row. **Never Fable**; a package that fails twice on its model goes up one step (Haiku, Sonnet, Opus) and no further, then stops for Peter.
- One fresh nested session per package (`start_session`, context "fresh"), never a subagent inside the conductor.
- Each session reads this plan's §3 part and its own row, plus the spec named. It greps before reading and reads long files by range.
- Branch from `main`, one commit, own tests and eslint on touched files only, merge to local `main`. Never push or deploy. The full suite and typecheck run once, in F.2.
- Schema and permission applies happen only for W.0 and Q.1, only when Peter says yes in that session itself, and never during the night run (§5a). After each apply: `pnpm generate:types` and `pnpm snapshot:layout`.
- Money in cents inside, dollars at the edges. Stored rich text is sanitised when shown. No file under `app/components/ui` changes.
- Nothing sends email. Nothing emails 1033 Lenox's members, in any seed, walk or script.
- Reports are six lines: commit, checks and result, what was left, what the plan got wrong.
- The conductor checks a report with `git show --stat` and the package's own tests, fills the row here, commits, and starts the next package. In the night run it stops for nothing (§5a). Attended, it stops for Peter only for the two applies, the keys Q.0 and Q.6 need, and a design call §7 does not answer.
- If a session start is refused, say which packages are next and stop. Do not work around it.

## 7. Calls

Taken here on recommendation; Peter may override before the spec packages start.

1. Ownership is per record kind (§3.3), replacing the whole-community lock.
2. Offline payments default to "HOA Connect records".
3. "I've sent it" makes a notice, never a payment.
4. Online payments reach QuickBooks through a clearing account, one transfer per payout.
5. HOA Connect never moves bank money for a transfer; it records, gets approval and tracks.
6. QuickBooks Desktop and other systems are CSV only.
7. Fund mapping accepts class, location or item. Separate bank accounts per fund is the recommended model, because QuickBooks has no balance sheet by class.
8. The QuickBooks invoice link is offered only when the community has QuickBooks Payments on; HOA Connect does not process those payments.

Taken overnight (2026-12-20, N1, on each spec's recommendation; Peter may override):

From `docs/spec-payment-options.md`:
- **W1.** Pay-to details live in a new collection, `pay_to_accounts`, linked to a bank account when there is one: bank account rows only exist with the bank feed, and a community can take Zelle without it.
- **W2.** Only an admin may change a Zelle address, payee or address. A manager with the billing grant may switch methods. Each change is recorded for the board.
- **W3.** Details may show behind a signed pay link: that page is the household's own bill.
- **W4.** What a Zelle QR code encodes could not be confirmed. The app shows the picture the bank issued, never draws one, and always beside the address as text.
- **W5.** A setup change can be prepared ahead, but a person applies it on or after the start date. Only the difference in each balance is written.
- **W6.** Florida communities are not offered "owner pays on card only" while C3 is open; the app already refuses a credit card fee in Florida. So "owner pays" in Florida means the bank fee only.
- **W7.** New fields sit behind `PAYMENT_OPTIONS=1` until the apply, so nothing breaks before the morning. Set it in `.env` after the apply.
- **W8.** W.0's script also carries the fields Track T needs (SIRS tag, vote reference, loan date, close-out): Track T had no schema package.
- **W9.** Hint dismissals go in the person's existing preferences, not a new collection.

Taken overnight while building Track W (N2, 2026-12-20; Peter may override):
- **W10.** The Ways to pay note saves through `PATCH ways-to-pay`, and the page has three doors: Setup, `/admin/ways-to-pay` and `/manage/ways-to-pay`.
- **W11.** Zelle is now an offline payment method, and the bank's Zelle QR picture is kept in the records/launch folder.
- **W12.** The QuickBooks invoice link is never live until Track Q says whether QuickBooks Payments is on.
- **W13.** Reminder and launch emails show the Zelle address without the QR picture: those senders take no attachments. A statement downloaded in the browser does the same.
- **W14.** The launch letter falls back to the old check wording when there is no posted charge to build ways from; no made-up amount is used.
- **W15.** Dismissing a notice takes no note: the schema has no field for one.
- **W16.** A pay link shows "not collecting" when online payments are off.
- **W17.** A community on another system gets no charges, late fees, interest, reminders or autopay from the worker, and Charges and Receivables say so.
- **W18.** Imported payments are recorded as check, unless the file says Zelle or cash.
- **W19.** Copying a setup keeps the target's own setup when it has one, and turns on only what that setup offers.

From `docs/spec-quickbooks-push.md`:
- **Q1.** Writing to QuickBooks is planned from our rows on each sync pass, so no payment route knows about it and none can be blocked by it.
- **Q2.** Writing starts from a date the admin picks. Balances from before it are the bookkeeper's to enter.
- **Q3.** Refunds, returned payments and bounced checks are written as a dated journal entry, never by voiding the payment, so a closed month stays closed.
- **Q4.** Zelle, ACH and wire post to the bank account they landed in; checks and cash to Undeposited Funds, where the bookkeeper groups the deposit.
- **Q5.** A household missing in QuickBooks is added only when a person clicks.
- **Q6.** In setup C, HOA Connect sends no reminders or late fees and runs no autopay; owners can pay a copied invoice online.
- **Q7.** A payment entered in QuickBooks while HOA Connect is the one recording waits for a person; it is not copied by itself.
- **Q8.** Connecting QuickBooks is its own grant for a manager or bookkeeper, off by default. Only an admin can disconnect or change company.
- **Q9.** New behaviour sits behind `QUICKBOOKS_PUSH=1` until the apply.

From `docs/spec-guides.md`:
- **G1.** A hint is one line on the page, not a bubble; at most two show at once, and "Got it" turns one off for good.
- **G2.** Every Florida guide says "ask your association's attorney" until counsel answers C1 to C5.
- **G3.** The bookkeeper and board sheets are downloads only and carry no owner's name, balance or Zelle address.
- **G4.** The setup checklist changes with the setup; a community billed by another system has no "first payment" step.

Taken overnight, Track Q (2026-12-20), each the spec's recommendation or the smallest reading of it:
- **Q10.** A voided invoice's key is `invv:` plus its key; a re-made invoice key takes a suffix (the spec's void key collided with the invoice's). A waiver after a refund is a credit memo, `crw:`. A bank move is never written. The automatic payout fee entry waits for its accounts.
- **Q11.** There is no push cursor: each pass reads everything from `push_from`. Intuit's card and bank pay stays off. A refused write keeps only QuickBooks' code.
- **Q12.** Not built yet: "Write as a credit dated today", account questions per charge type (they are per fund), "In QuickBooks as HC-…" on a charge, the needs-you count on All Communities, and the member's QuickBooks pay button (the route exists; ways to pay passes no link until Q.0).
- **Q13.** A manager holding only the Connect QuickBooks grant also sees QuickBooks in the menu, or they could not reach the sign-in. The grant switch shows with the flag off and does nothing then.
- **Q14** (2026-12-21, replaces Q11's "all land in Operating"). A Zelle, ACH or wire is written to the QuickBooks bank account of where it landed (`core/shared/quickbooks/landed.ts`): first the bank account of its deposit or bank line, else the pay-to on the "I've sent it" notice it answered, else the pay-to of the funds it paid (two different pay-tos in one payment: Operating). That account's QuickBooks account is the `bank` mapping of its own fund, else of the funds whose pay-to it is; Operating when Operating is one of them. Evidence that names no fund (a feed account no fund or pay-to is linked to, an archived pay-to no fund uses) gives way to the next, but a pay-to linked to another bank account than the one the money reached is never taken; when nothing names a fund, Operating. A pay-to with no linked bank account goes to the mapping of the funds that use it. No mapping, or funds that share the account and disagree: the payment waits as `account_missing` naming them; it is never sent to Operating instead. A payment already written is not moved if the bank line later shows another account, and its money back (refund, return) comes out of the account it was written to: a bank line matched after the payment was sent is left out for it. A money-back entry waiting on a fund's bank mapping names that fund.
- **Plan corrections.** The lock was 41 call sites behind two helpers; W.5's import is now under it as an offline payment.

Taken overnight, Track T (N5, 2026-12-20; Peter may override):
- **T1.** Transfers is its own Money page (`/admin/transfers`; `/manage/transfers` for a manager with the billing grant). That manager may read the transfer list, propose, record done and void; the funds spec had kept the list to admins and the board. No payer is named on the page. **Changed by Peter 2026-12-21:** the manager's grant is `billing` (Invoices and payments), not Projects; a Projects-only manager is refused on the page and its routes (`canMoveFunds`, `requireFundMove` in `core/server/utils/billing-access.ts`). The sweep card's `sweep/moved` route follows the same rule; expenses keep the Projects rule.
- **T2.** A line counts only money that has reached the bank, as the guided sweep does. Proposing it is a bank move: no fund balance changes. The sweep card on Setup › Funds stays.
- **T3.** A loan is a fund move with a repayment date; a repayment is a fund move the other way, never more than is left.
- **T4.** Florida rules apply to the community's chosen law only, and only with `PAYMENT_OPTIONS=1`. The vote is a date and a line saying which meeting and the result; no meeting picker or document yet.
- **T5.** A SIRS fund (718) moves money only to another SIRS fund. A special assessment moved to another use is warned about, not refused.
- **T6.** A reserve kept in the operating account by the board's choice draws no "move it" line or sweep card; the Transfers page warns when the account holds less than it.
- **T7.** A close-out records return or credit and the amount. It credits and returns nothing itself. Under 718 a funded assessment cannot be closed without one; 720 may record one.
- **T8.** Publishing an assessment in Florida asks when and how the notice went out; 720 also asks the meeting date, at least 14 days later.

From `docs/spec-guides.md`, taken overnight by N4:
- **G5.** The panel and hints get the community's setup, law and recorder from `GET org/guides/context`, not from the client's organization read, which a member's permissions would refuse whole. The spec said nothing is fetched.
- **G6.** No guides or hints while `PAYMENT_OPTIONS` is off. QuickBooks writing guides and hints also need `QUICKBOOKS_PUSH=1`.
- **G7.** On a phone How This Works is an icon button in the header, not a More menu row.
- **G8.** An unmarked "Setup A" guide shows in A only; `expenses-a` also in D; `funds-and-accounts` also on bank setup.
- **G9.** The invoice-link method is left out of the checklist's "ways complete" step (not built, Q12).
- **G10.** The bookkeeper sheet does not ask the bookkeeper to turn off QuickBooks' own emails: in setup C HOA Connect sends no reminders (Q6).
- **Plan corrections.** There is no charges list page, so no `charges` screen. There is no expense approval limit. The bookkeeper pack is monthly. Stale notices are on Payments, and money approvals are on `/approvals`. The Florida page addresses are built from the statute site's pattern and every Florida guide is `confirmed: false` (C5).

Taken overnight, review (N6, 2026-12-21; Peter may override):
- **R1.** With `PAYMENT_OPTIONS` off, Florida's payment order and late-fee cap and the desk's payer suggestions are off too (spec §2.7: pages show today's screen).
- **R2.** A change to a pay-to account sends its whole fund list; a fund left out goes back to the default account.
- **R3.** A bank move with the same funds and amount as one still proposed or approved is refused, with the flag on or off.
- **R4.** An approved transfer that Florida's reserve rules or a loan's cap refuse can be withdrawn by anyone who may record it done; its approval keeps its decision. Any other approved transfer still cannot.

Open, for Peter:
- **P1.** Is QuickBooks a paid add-on, and at what price (open since `spec-quickbooks.md` Q11)? It is the clearest paid feature for managed and bookkeeper-led communities.
- **P2.** Intuit developer account and the security questionnaire: when.

Open, for the bookkeeping firm:
- **B1.** Do they want to invoice in QuickBooks themselves (setup C) or receive invoices from HOA Connect (setup B)?
- **B2.** Classes, locations or separate accounts for funds; which QuickBooks plan (classes and locations need Plus or Advanced; price unverified).
- **B3.** Clearing account and fee postings for online payments.
- **B4.** Which of their users will authorise the connection (Intuit requires a company admin or the firm owner; unverified for plain accountant users).

Open, for counsel:
- **C1.** May a condominium lend reserve money to operating at all, and on what vote? SIRS reserves look closed to any other use for budgets adopted on or after 2024-12-31 (718.112(2)(f)).
- **C2.** How the last step of the payment order splits between a regular and a special assessment when both are overdue (718.116(3), 720.3085(3)(b) do not say).
- **C3.** Passing a card fee to owners: 501.0117 bans card surcharges, a federal appeals court held it unconstitutional in 2015; does it reach assessments, and what must be disclosed.
- **C4.** A manager's duties when collecting for several associations (718.111(14); Rule 61E14-2.001), and whether Chapter 720 has an equivalent.
- **C5.** Confirm every subsection cited in §3.7 against current statute text before any of it appears in a guide.

## 8. What Peter supplies

1. An Intuit developer account, one app, development keys, redirect URIs and webhook verifier (`spec-quickbooks.md`, "What the operator supplies"). Needed by Q.0.
2. A yes to each schema apply, in the W.0 and Q.1 sessions.
3. Intuit's production questionnaire and production keys. Needed by Q.6.
4. Answers to P1 and P2; the bookkeeper's answers to B1–B4.

## 9. Progress

Survey (0.1), 2026-12-20, by a Haiku subagent; the two lines marked (N1) were added when its answers were checked:

1. **The lock.** `requireNoAccountingLead` (`core/server/utils/quickbooks.ts:85`) answers 409 `quickbooks_leads`. 21 calls, under `core/server/`:
   - `api/org/funds/`: `sweep/moved.post.ts:57`, `[id].patch.ts:60`
   - `api/org/money/`: `credits/index.post.ts:33`, `refunds/index.post.ts:42`, `reminders.post.ts:34`, `collection-rules.patch.ts:103`, `charge-asks.patch.ts:30`, `will-post/skip.post.ts:38`, `payment-plans/preview.get.ts:29`, `approvals/[id]/decide.post.ts:55,85,98,108`, `approvals/[id]/retry.post.ts:28`
   - `api/org/money/charges/`: `index.post.ts:55`, `[id].patch.ts:60`, `[id]/waive.post.ts:45`, `[id]/withdraw.post.ts:39`, `[id]/move.post.ts:39`
   - `utils/payment-plans.ts:106`
   - (N1) **20 more refuse through `refuseWhileQuickbooksLeads()`** after `readBatchWithLead`: utils `pay-quote.ts:180`, `launch-kit.ts:157`, `opening.ts:111`, `past-books.ts:124`, `bookkeeper-pack.ts:97`; `payments/record.post.ts:50`, `payments/[id].patch.ts:81`, `payments/[id]/reverse.post.ts:165`, `payments/[id]/assign.post.ts:31`; bank `transactions/[id]/record-payment.post.ts:49`, `record-unidentified.post.ts:42`; money `unit-rates.patch.ts:51`, `fines/index.post.ts:60`, `schedules/index.post.ts:49`, `schedules/preview.post.ts:69`, `schedules/[id].patch.ts:58`, `autopay/index.post.ts:38`, `autopay/index.delete.ts:35`, `charges/bulk.post.ts:60`; `funds/assessments/index.post.ts:56`.
   - (N1) **Readers that change behaviour instead of refusing**: `scripts/billing-worker.ts:1248`, `scripts/lib/pay-cta.ts:34`, `core/shared/billing/pay-link-issue.ts:60`, `core/shared/reminders/remind-now.ts:159`, `utils/reminders.ts:636,762`, `utils/member-balance.ts:56`, `utils/money-approvals.ts:1235`, `utils/pay-links.ts:401`, `money/my-charges/*`, and the `quickbooks_leads` flag on the community.
2. **Offline methods.** `core/shared/receivables/record.ts:13-16`: check, ach, cash, money_order, wire, other. Checked by `validateOfflinePayment` (`:69`), used at `utils/record-offline.ts:221`. Shown in `app/components/Receivables/RecordPaymentSheet.vue:33,73`. Stored in `payment_transactions.method` (choices also hold online, credit_memo).
3. **Sweep and transfers.** `core/server/utils/fund-sweep.ts` (`readSweepState:30`, `sweepItemOut:120`), routes `funds/sweep/index.get.ts` and `moved.post.ts`, card `app/components/Funds/SweepCard.vue`; pure `core/shared/funds/{sweep,routing,bank-move}.ts`. `funds/transfers/index.post.ts` stores a `proposed` transfer and opens a money approval; `done.post.ts` and `void.post.ts` finish it. The proposer cannot decide (`money/approvals/[id]/decide.post.ts`). (N1) `core/shared/bank/holdings.ts:52` `dueBetweenFunds` **already computes what one fund's account holds for another**.
4. **Go live with payments.** Not a collection: marks in `hoa_organizations.payments_launch`. Logic `core/shared/home/payments-launch.ts` (marks `:31`, `checklistLaunch:421`), server `utils/payments-launch.ts`, routes `setup/payments-launch/{index.get,mark.post}.ts`, shown by `Home/PaymentsLaunch.vue` inside `Home/SetupChecklist.vue`.
5. **Webhook.** Reads both formats already (`core/server/quickbooks/webhook.ts:28-41`).
6. **Bank feed.** Plaid `name` (200) and `merchant` (120) (`core/shared/bank/plaid-map.ts:45-118`); Stripe Financial Connections puts its description in `name`, merchant null (`stripe-fc-map.ts:71`). No memo field: a memo survives only inside `name`. Sender: `payment-names.ts:44` `payeeOf`; readers `payee-classify.ts`, `payee-backfill.ts`, `vendor-pack.ts:89`.
7. **Balances and pay links go out in**: `emails/reminder-dues.mjml:23-28`, `emails/launch-introduction.mjml:24`, `emails/pay-link-receipt.mjml:32`; builders `utils/launch-email.ts:51`, `utils/pay-link-bill.ts:73`, `utils/pay-link-receipt.ts`, `utils/statement-pay-link.ts:8,18`, `utils/period-statements.ts`, `utils/email-merge.ts`; PDFs `money/statements/{send.post,year-end.pdf.get}.ts`, `receivables/statement.get.ts`; UI `Receivables/StatementsTab.vue`. Not checked: whether the `-classic` email layouts add a balance.
8. **Several communities.** Switching only (`app/components/Org/ViewSwitcher.vue`, `app/components/App/Nav.vue`); no list across communities. Grants sit on `hoa_members.manager_permissions`, read in `utils/manager-access.ts:33` and `core/shared/roles/role-context.ts:217`, given by `api/org/managers/grants.post.ts` (admin only) from `pages/SettingsPropertyManagementPage.vue`; invitations copy them (`utils/accept-invitation.ts:248`).

| Id | Commit | Checks | Notes |
|---|---|---|---|
| 0.1 | `91bba2f0` | commit hook audits green | Survey in this section |
| W.S | `b9cd5a8d` | docs only | `spec-payment-options.md`; calls W1–W9; new behaviour behind `PAYMENT_OPTIONS=1` |
| Q.S | `b158c601` | docs only | `spec-quickbooks-push.md`; calls Q1–Q9; behind `QUICKBOOKS_PUSH=1`; lock has 41 sites |
| G.S | `6822754c` | docs only | `spec-guides.md`; calls G1–G4. Track T fields go in the W.0 script |
| W.0 | `643bba0b` | 202 tests, audits | Script run dry only; nothing applied, so §5 stays unticked until Peter approves the apply |
| W.1 | `93b7e38b` | 203 tests | |
| W.2 | `7f83a82f` | 569 tests | |
| W.3 | `762674ae` | 1133 tests, audits | |
| W.3b | `e5db8248` | 1524 tests; previews in `docs/notes/ways-to-pay-previews/` | W13, W14 |
| W.4 | `a3f60b2a` | 1180 tests (Opus subagent, re-run) | A billing manager sees suggestions but cannot confirm a home (`party.post` needs match rights) |
| W.5 | `b5d60093` | 1784 tests with W.6 | |
| W.6 | `62d08997` | 1784 tests with W.5 | |

Track Q (N3). Nothing was applied, nothing was sent to Directus or QuickBooks, and `QUICKBOOKS_PUSH` is unset.

| Id | Commit | Checks | Notes |
|---|---|---|---|
| Q.1 | `975c6737` | 158 tests; dry run in `docs/notes/payment-options-dry-run-q.txt` | Script not applied |
| Q.2 | `baa9f876` | 334 tests (Opus subagent, re-run) | |
| Q.3 | `24a403e3` | adapter and demo tests | |
| Q.4 | `7b984877` | 2577 related tests (Opus subagent, re-run) | |
| Q.5 | `d4e2eee0` | server, shared and component tests; eslint | No typecheck (F.2). 23 tests already fail from Track W files: 22 in `finance-off-routes`, 1 in `sheet-form-buttons`; unbuilt items in §7 Q12 |

Track G (N4). Nothing was applied, sent or written to Directus.

| Id | Commit | Checks | Notes |
|---|---|---|---|
| G.1 | `87ded1d1` | 80 tests, audits | |
| G.2 | `43152e50` | 867 tests, audits | |
| G.3 | `73b5127f` | 2616 tests, audits; sheet previews in `docs/notes/handoff-previews/` | Transfers panel and hint placed after T.2. No typecheck (F.2) |
| T.1 | `122f0e97` | Opus subagent, re-run | |
| T.2 | `9111e0a3` | 61 files, 1726 tests with T.1 and T.3 | A manager with Projects can now read the transfer list (§7) |
| T.3 | `422c990a` | as T.2 | Off until W.0 is applied and `PAYMENT_OPTIONS=1` |
| W.R, Q.R, G, T review | `c4a574e2` `e349c634` `83daebe6` `4133f42d`, then `128889d0` `70c5d740` | full suite on main: 1111 files, 16540 tests | Two passes, the second on Opus; R1–R4 in §7 |

Reviews (N6), 2026-12-21: W.R, Q.R and the same review of G and T, one `fix(...)` commit per track. 528 tests in the touched files and eslint pass; no typecheck (F.2), no browser walk.

Second pass (N6, Opus), same day, over the money paths and the first pass's own fixes. Fixed in Q: Zelle was posted to Undeposited Funds, not the bank (Q4); an invoice update that was superseded or planned before its invoice was never sent and could stop the queue; a lost update or void was held as a change made in QuickBooks; a lost invoice sent again could keep the old amount; a charge moved away and back before sending got no invoice; Retry could send a row twice; a credit taken back before it was written was still written. Fixed in T: a transfer recorded done twice at once wrote two Ledger lines; R4. W and G: nothing further to fix.

Final track (2026-12-21). Nothing was run against a database or a server.

| Id | Commit | Checks | Notes |
|---|---|---|---|
| F.1 | `c0fd6263` `ed1355b5` | 9 seed tests pass against a fake Directus | `pnpm seed:payment-setups` is a dry run unless `--apply`; **the script was not run**. The second commit turns on the finance level the walks need |
| F.2 | `8d1d975e` | full unit suite: 1112 files passed, 1 skipped, 16548 tests; typecheck passes | Eight Ways to pay components had called `failureReason` without importing it. No browser walk, no `pnpm check:books` |
| F.3 | the commit of this row | docs checked against code | `spec-quickbooks.md`, `stripe-setup.md` and this plan |

Left open by the reviews:
- W: with the flag off, a bank row saying "Zelle" records as `zelle`, not `ach` (W11).
- W: with the flag off, the Ways to pay menu entries and `ways_to_pay` merge field show (both empty); statement downloads call `my-ways` and ignore the 503.
- W: moving a fund between pay-to accounts writes no `pay_to_changed` line (W2).
- W: setup-change credits open approvals without notifying approvers.
- W: the setup D import is one request (no batches); a large file could time out.
- W: two staff matching one notice at once: the second link wins; no money moves.
- Q: a lost answer for a journal entry, transfer or customer cannot be adopted; only `requestid` guards it. Settle at Q.0.
- Q: Retry resends a refused row with its old request id; check at Q.0.
- Q: links made after the Q.1 apply but before `QUICKBOOKS_PUSH=1` get no `active_key`; re-run `add:quickbooks-push --apply` after the flag is on.
- Q: a QuickBooks note containing `hc:...` is taken as ours.
- G: `/communities` with none selected shows no guides; every board seat counts as treasurer (`money:approve` does not exist).
- Q: a credit (or an interest memo) taken back after it was written is not reversed in QuickBooks; it needs an account.
- Q: a payout that fails after it was paid leaves its transfer in QuickBooks.
- Q: a second change or deletion in QuickBooks of a record whose hold was settled raises no new hold.
- W: two changes of setup applied at the same moment by two admins could each write the differences; one change replayed cannot.
- T: two simultaneous close-outs, or two repayments of one loan recorded at once, can both pass their check; balances do not double.
- T: no route test for the bank-pair or approval path to the done check.

### Morning run, 2026-12-21

| Step | Commit | Result |
|---|---|---|
| W.0 apply | `bef8663e` | Applied to admin.hoaconnect.info; second dry run skips everything; typecheck passes |
| Q.1 apply | `030b8a76` | Applied; `PAYMENT_OPTIONS=1` and `QUICKBOOKS_PUSH=1` in the local `.env`; second `--apply` had nothing to fill |
| Q11 | `3cc4eba5` `e7587b7b` | Zelle and ACH post to the bank account they landed in (§7 Q14) |
| Seeds | — | `/payments-setup-a` to `-d`; third run created nothing |
| `pnpm check:books` | — | 10 of 12 balance, A to D included; `/payments-test` (check 23, uploaded statement rows) and `transition-test` (checks 1 and 2) fail on data the seed did not write |
| Walk | `e7b82ee0` `7e533089` `5d2e3a0e` `2131e5c6` `a4fbe398` `f64a7d18` `abb0294e` `e8721e15` | A to D as five roles and `/payments-test` as four; fix tests, eslint and typecheck pass. Full suite not re-run |
| Q.0, Q.6 | — | Not run: no Intuit keys in `.env` |

Still open:
- Walk: record a suggested bank line (no test community has one); an owner bill with two Zelle addresses (B has no Reserve charge; its settings preview shows both).
- Walk: `/payments-test` was opened only light on a computer and dark on a phone.
- Peter: the Zelle QR code from Gmail, Apple Mail and the printed statement.
- Peter: Vercel's `PAYMENT_OPTIONS` and `QUICKBOOKS_PUSH`.
- Q.5's walk with a connected company waits for Q.0.
- One payment covering two pay-to accounts posts to Operating; a refund can miss the original account if a fund's pay-to or mapping changes later (needs a new outbox field and an apply).
- D keeps a $125.50 test balance from the CSV walk.
- Directus returned 502 under parallel browser sweeps; run one walk sweep at a time.

### Morning list

One list for every track; it replaces the per-track walk lists. Only test communities: no step may email 1033 Lenox.

**Apply** (each on a yes given in the session that runs it)
1. Read `docs/notes/payment-options-dry-run-w.txt` and `-q.txt`. Both still matched the scripts on 2026-12-21 (the text does not show field lengths; `external_ledger.dedupe_key` is 255).
2. `pnpm add:payment-options --apply`, then `pnpm add:quickbooks-push --apply`.
3. `pnpm generate:types`, `pnpm snapshot:layout`. In the diff of `core/types/directus.ts`, check the generated fields against the hand-written blocks (`>>> payment-options`, `>>> quickbooks-push`), then `pnpm typecheck`.
4. Set `PAYMENT_OPTIONS=1` and `QUICKBOOKS_PUSH=1` in `.env`, restart the server, and run `pnpm add:quickbooks-push --apply` once more (links made before the flag was on get no `active_key`).

**Seed**
5. `pnpm seed:payment-setups` (dry run), then `--apply`, then once more: it must create nothing. It makes `/payments-setup-a` to `-d`; sign-ins go to `.env.test-setups`.
6. These have no Stripe account and already have a setup chosen: use `/payments-test` (`scripts/seed-test-community.ts`) for online payments and for the three-question wizard.

**Walk**, light, dark and phone width

7. Ways to pay: the wizard and the settings, as admin and as a manager with `billing`.
8. Owner bill with one shared Zelle address (A) and one per fund (B). **I've Sent It** shows "on its way" and changes no balance.
9. A bank's own Zelle QR code: scan it from the bill, from an email in Gmail and Apple Mail, and from the printed statement.
10. Desk: record a suggested bank line. Change a community to another system and back, balances unchanged. Bring in a CSV. Copy a setup between two communities. Open All Communities.
11. Sample QuickBooks company in B and in C, with each recorder: confirm the company, choose who does what, map accounts, see what the first pass writes, start, pause.
12. Settle one possible duplicate each way; retry a refused write; add an unmatched home to QuickBooks.
13. Link the sample company to one community (a sample link is kept per community, so the one-company refusal waits for Q.0). Connect as a manager holding only Connect QuickBooks.
14. Transfers: as treasurer, propose from a line under Money in the Wrong Account; as the president, approve on Approvals; record it moved, or match the two bank rows. As a manager with Projects, `/manage/transfers`.
15. Lend between funds, repay part and then all. On a 718 and a 720 community (A and B): the vote on a reserve transfer, the two reserve switches on Setup › Funds, a special assessment with its notice, and its close-out.
16. Every guide on its screen in A and D, then B and C, as admin, treasurer, manager, bookkeeper and owner. Read each once aloud.
17. Print both handoff sheets from Ways to pay and from QuickBooks.
18. Check each Florida guide and link against current statute text before setting `confirmed`.

**Then**
19. `pnpm check:books`.
20. When Intuit keys exist: Q.0 (also settle the two lost-answer items left open above), then Q.6.
