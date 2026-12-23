# Plan — One set of books: fund ledger, month check, year-end handoff

Status: **S14 (2026-12-23) walked on screen, with Peter signing each role in: large owner, treasurer, president, board, admin; small board, treasurer, president, manager, accountant, adviser, owner, admin. Month check, sign-off by a second person, approval of year-end entries, the lock notice and every refusal worked; no blocker found, no code changed. Fixed after the walk: the Year End page hides Approve from someone the rule refuses and says whom to ask. Left (none blocking): "Try again" on refusal pages; a few wording nits (see the S14 block in §8). Not walked: transfers, the year close itself, adding a year-end entry on screen, large accountant/adviser. Earlier: S12 built call 43 on 2026-12-23 (a direct payment keeps the bank account it was first posted to). Earlier: run 2 done (S1 to S9, 2026-12-22), fix round S10 done the same day, small-items round S11 done 2026-12-23 (walk #3, #4, #10, #11, #12, #14 and the lock notice cleared; S12 re-walk next), nothing pushed; ready for a launch decision.** Every R.1 blocker (a) to (g) and walk finding #2, #5, #6, #9, #15 is fixed (see §8, "S10 fix round"). Left: call 43 (a direct payment with no record of where it landed), the CPA answers (19 "CPA to confirm" rules), and the small items listed in §8. Conductor prompt: `docs/prompts/fund-ledger-conductor.md`.

Behind this plan (a session reads only the part its row names):
- `reports/HOA fund accounting strategy.md` — the market and law research, and why HOA Connect keeps the books itself.
- `research_notes/HOA fund accounting strategy/` — six note files; `fund_accounting_standards_and_florida_law.md` and `bookkeepers_cpas_auditors_workflows.md` are the two the specs use.
- `docs/plan-payment-options.md` — ways to pay, transfers, guides and the QuickBooks track this plan freezes.
- `docs/spec-one-set-of-books.md` — the three numbers (outstanding, collected, income) and who owns each.
- `docs/research/payments-options/florida.md` — Chapters 718 and 720 on funds, reserves and records.

## 1. The goal

A Florida community keeps simple books in HOA Connect, and at year end hands an accountant a pack they can rely on without re-keying or re-checking it. The board still sees plain screens: what came in, what went out, what each fund holds. Underneath, every money event is stored as a balanced entry with the fund on every line, each month is checked against the bank and locked, and the year-end pack is drawn from that record alone.

"Dependable" means four things an accountant can test:
1. Every bank dollar is explained (a monthly bank check per account).
2. Closed months do not change (sign-off locks; corrections are new entries in an open month).
3. The numbers tie (a trial balance by fund; owners' balances equal the receivable account).
4. Next year opens where the accountant ended (their adjusting entries are entered and kept).

Launch state: Florida, Chapter 718 (condominiums) and Chapter 720 (homeowners' associations). The community's kind picks the rules; `jurisdiction` stays in the model.

## 2. Where things stand

- **No community uses the financial system yet.** 605 Lincoln is live and has finance off. 1033 Lenox (28-unit condominium, Miami Beach, Chapter 718) is being moved in from its own Directus and is not live; target start 2027-04-01. So the ledger can be rebuilt from the money rows at any time, and no data migration plan is needed. This ends the day a live community closes its first month.
- **605 Lincoln is live.** Schema applies in this plan only add collections and fields. No walk, seed or script touches 605 Lincoln's rows. Everything new sits behind `FUND_LEDGER=1` and the community's finance level.
- **Nothing emails 1033 Lenox's members**, in any seed, walk or script.

Built and kept (do not rebuild): charges, schedules, late fees, payments online and offline, allocations (append-only), expenses in twelve categories, funds, fund transfers with two-seat approval, bank feed and bank matching, payee memory, opening balances, the past-books worksheet, the 28-rule books check (`pnpm check:books`), the monthly bookkeeper's pack (`core/shared/money/bookkeeper-pack.ts`), the `bookkeeper` grant, uploaded reference reports (`hoa_financial_reports`), ways to pay, Florida guard rails, guides.

Missing, and what this plan builds: a stored journal, a chart of accounts, a trial balance, a balance sheet by fund, a monthly bank check with sign-off and lock, a place for the accountant's adjusting entries, the Florida year-end statements, a year-end pack, a read-only accountant seat, report-tier and deadline reminders.

**This plan replaces two earlier ground rules.** `docs/plan-funds-and-ar.md` §0 ("No journal, no double entry, no chart of accounts", "QuickBooks is the general ledger for anyone who wants one") and the ROADMAP line "Simple reporting, NOT QuickBooks" as it was read there. What stays true from them: the board never sees a journal, and there is no reconciliation workspace (the 1033 dashboard lesson). The month check lists only what does not match.

## 3. The product

### 3.1 The ledger underneath

- **Entries and lines.** Each money event writes one entry. Its lines carry an account, a fund and an amount in cents, and they sum to zero within each fund. Money that crosses funds goes through "Due to" and "Due from" lines, so each fund balances by itself.
- **Posting rules are code, one table.** A pure function turns each event into its lines: a charge falling due, a payment, a Stripe payout and its fees, a refund, a returned payment, a dispute, a credit, a waiver, a late fee, money paid ahead, unidentified money, an expense, a transfer between funds, a move between bank accounts, a loan between funds, an opening balance. The same table is printed in the spec for a CPA to review. The rules carry a version number.
- **Accrual stored, cash shown.** A charge posts to the receivable account when it falls due; a payment clears it. Board screens and the cash report read the same lines and leave out what has not been paid. Rule 61B-22.006 requires accrual fund statements from condominiums at $150,000 of annual revenue and above; storing accrual serves every tier.
- **A fixed chart of accounts.** About forty accounts, shaped by the statutes: one bank account line per real bank account, owners' receivable, paid ahead, Stripe in transit, due to and due from per fund, a fund balance per fund, income by kind, the twelve expense categories, reserve accounts by component. Boards never edit it. An accountant may relabel and regroup lines for their own reports; the keys underneath do not change.
- **Entries are never edited.** A wrong entry is reversed by a new one. The ledger collections can be written only by the app's own token; no role has update or delete on them. A books-check rule re-derives every entry from its source row and reports any that differ.
- **Rebuild.** One script rebuilds the whole ledger from the money rows. It refuses to touch a closed month.

### 3.2 The month check

One line on Finances: "November agrees with the bank" or "November: 3 things to look at". Behind it, per bank account: the ledger's balance, the bank's balance (from the feed or a typed statement balance), and only the rows that explain the difference, each with one suggested answer from bank matching. No workspace, no grid of every row.

When every account agrees, one person marks the month checked and a second person signs it off. Sign-off locks the month: no entry may be dated in it afterwards. A late correction posts in the open month and names the month it corrects.

### 3.3 Year end

- **Statements, by reporting tier.** Under $150,000: cash receipts and expenditures, by fund. At or above: balance sheet by fund, revenues and expenses by fund, changes in fund balances, a schedule per reserve account (opening, added, spent, closing), collected and spent per special assessment. Each is marked "prepared from the association's records; not compiled, reviewed or audited" — the accountant issues the statements.
- **The year-end pack.** One download: the statements above; trial balance by fund and ledger detail as spreadsheets; the assessment roll and owners' aging, tied to the receivable account; every month's bank check; transfers between funds with their approvals; the budget; a list of source documents; and a cover page that says how each file was made and which checks passed.
- **The accountant's seat.** Read-only, free, any number. An accountant or bookkeeper sees the ledger, the month checks and the pack, and nothing of members' private details beyond name, unit and balance.
- **Adjusting entries.** The accountant's year-end entries are typed in (or loaded from a spreadsheet) by someone with the seat's "adjust" right, approved by a second seat, and marked as theirs. Closing the year rolls income and expense into each fund's balance.
- **Reminders.** From annual revenue and the community's kind: which report the statute requires (s. 718.111(13), s. 720.303(7)) and the dates it is due. Shown in the app. Not legal advice; the guide says to confirm with counsel.

### 3.4 QuickBooks

Frozen, not deleted. `QUICKBOOKS_PUSH` stays off. Setups B and C ("QuickBooks with HOA Connect billing", "QuickBooks with bookkeeper billing") are not offered unless that flag is on. Q.0 and Q.6 do not run. The read mirror is left as it is.

In its place: a monthly journal file an accountant can load into QuickBooks or any ledger. No keys, no sync to settle.

The setup wizard offers: "HOA Connect keeps the books" (setup A) and "Another system keeps the books" (setup D). It asks who checks the month and who does year end.

### 3.5 1033 Lenox

Starts on setup A. Its opening balances, per fund and per owner, become one opening entry on its start date. If the start date is inside a fiscal year, the entry also carries the year's income and expense to date by category and fund, taken from its old books, so the first year's statements are whole (call O4).

## 4. Packages

Models: **O** Opus 5.5, **S** Sonnet 5.5, **H** Haiku 5.5. Never Fable. "Walk" means a signed-in browser walk on a test community, light, dark and phone.

### Phase 0 — Survey and specs

| # | Package | Model | Done when |
|---|---|---|---|
| 0.1 | Survey: every place a money row is written or changed (routes, webhooks, crons, scripts), with file and function | H | `docs/notes/fund-ledger-survey.md`, one line per write site |
| L.S | `docs/spec-fund-ledger.md`: collections and fields, the chart, the posting table (one row per event, with a worked example each), how cash is read from accrual lines, versioning, rebuild, permissions | O | Every event in 0.1 has a row or a stated reason it posts nothing; every example sums to zero per fund |
| C.S | `docs/spec-month-close.md`: bank check, sign-off and lock, adjusting entries, year close, statements by tier, pack contents, the seat, reminders, the journal file | O | Each statement line names the accounts it sums; each pack file names its source |
| 0.2 | `docs/notes/fund-ledger-cpa-questions.md`: the posting table and the pack list as a short sheet a CPA can mark up, plus questions for a Florida attorney and a bookkeeping firm | H | Two pages or fewer; no question the research already answers |

### Track F — Freeze QuickBooks

| # | Package | Model | Done when |
|---|---|---|---|
| F.1 | Wizard and settings offer setups A and D only unless `QUICKBOOKS_PUSH=1`; no QuickBooks wording shows without it | S | Component tests for flag off and on |
| F.2 | Status lines and notes: `plan-payment-options.md` (Q track frozen, why), `plan-funds-and-ar.md` §0, `ROADMAP.md`, `VISION.md`, the handoff guides | H | Each names this plan; no doc still says QuickBooks is the ledger |

### Track L — Ledger

| # | Package | Model | Done when |
|---|---|---|---|
| L.0 | Schema script for the ledger and month-check collections, dry run saved to `docs/notes/fund-ledger-dry-run.txt`; **applies only on Peter's yes in this session**; then `pnpm generate:types`, `pnpm snapshot:layout` | S | Collections exist; no role but the app token writes them; 605 Lincoln's rows untouched |
| L.1 | Chart and posting functions, pure, in `core/shared/ledger/` | O | A test per row of the posting table; every entry balances per fund |
| L.2 | Writer: each write site from 0.1 posts its entry in the same request; the rebuild script | S | Route tests per event; rebuild of a seeded community twice gives the same ledger |
| L.3 | Trial balance by fund; new books-check rules: funds balance, receivable equals owners' balances, stored equals derived, bank lines equal `core/shared/funds/balances.ts` | S | `pnpm check:books` passes on the seeded test communities |
| L.4 | Finances reads stay as they are; one rule proves each number in `spec-one-set-of-books.md` equals its ledger figure | S | Rule passes; no screen changes |

### Track C — Month check and close

| # | Package | Model | Done when |
|---|---|---|---|
| C.1 | Bank check per account: ledger balance, bank balance, the rows that explain the gap, one suggested answer each | S | Unit tests; walk on a test community with a seeded gap |
| C.2 | Checked, signed off, locked; entries dated in a locked month are refused everywhere; corrections post in the open month | O | Tests for every write site against a locked month |
| C.3 | Adjusting entries: type or load, second-seat approval, marked as the accountant's or the board's; the guided self-managed unpaid-bills step (call 10); year close | S | Trial balance after close carries only balance-sheet accounts |
| C.4 | The one line on Finances and its sheet | S | Walk as treasurer and as board member |

### Track Y — Year end

| # | Package | Model | Done when |
|---|---|---|---|
| Y.1 | Statements by tier, on screen and PDF, from ledger lines only | O | Each statement foots to the trial balance in tests |
| Y.2 | Year-end pack download with its cover page | S | Every file's totals tie to the trial balance in a test |
| Y.3 | Oversight grants (call 12, 13): view, check, sign off, approve adjusting entries; committees as groups; president default; accountant seat as one grant set | S | Permission tests incl. checker is not signer; walk as accountant, as adviser owner and as president |
| Y.4 | Report tier and deadlines read from the jurisdiction rules table (call 11), Florida 718 and 720 as first rows; shown in the app | S | Table tests against the statute thresholds and dates; a test row for another state changes the tier with no code change |
| Y.5 | Monthly journal file; first check QuickBooks Online's journal import format from Intuit's own help pages and say what was confirmed | S | File loads in a spreadsheet and balances; the format note is in the spec |

### Track M — 1033 Lenox

| # | Package | Model | Done when |
|---|---|---|---|
| M.1 | Opening entry from opening balances per fund and per owner; year-to-date lines when the start is mid-year | S | On the 1033 test data: funds balance, receivable equals owners' balances. Nothing is emailed |

### Final

| # | Package | Model | Done when |
|---|---|---|---|
| R.1 | Review of L, C, Y, M against both specs; fixes what it finds | O | Findings fixed or listed in §8 |
| R.2 | Seeds for two test communities (one under $150,000, one above); `pnpm check:books`; full unit suite and typecheck, once | S | All pass, or failures listed with file and line |
| R.3 | Walks: admin, treasurer, board member, manager, accountant, owner | O | Walk list in §8 ticked; an owner sees no accounting words |
| R.4 | Guides and the handoff sheet reworded for the month check and year-end pack | H | Guides name no screen that does not exist |

## 5. Sessions

Nine nested sessions, so the conductor wakes nine times. Two stops for Peter: gate A and the apply in S3.

| Session | Model | Runs | Starts when |
|---|---|---|---|
| S1 Specs | O | 0.1 and 0.2 (each to a Haiku subagent), L.S, C.S | At once |
| S2 Freeze | S | F.1, F.2 (F.2 to a Haiku subagent) | At once, beside S1, own worktree |
| **Gate A** | | Peter reads the posting table and answers the open calls in §7 | S1 and S2 in |
| S3 Schema | S | L.0 | Gate A passed. **Peter says yes in this session himself** |
| S4 Ledger | S | L.1 (to an Opus subagent), L.2, L.3, L.4 | S3 in |
| S5 Close | S | C.1, C.2 (to an Opus subagent), C.3, C.4 | S4 merged |
| S6 Statements | S | Y.1 (to an Opus subagent), Y.4 | S4 merged, beside S5, own worktree |
| S7 Handoff | S | Y.2, Y.3, Y.5, M.1 | S5 and S6 merged |
| S8 Review | O | R.1 | S7 in |
| S9 Close-out | S | R.2, R.3 (to an Opus subagent), R.4 (to a Haiku subagent) | S8 in |

From S4 to S9 the run is unattended.

## 6. Conductor rules

- Conductor on Sonnet 5.5. It reads this file and nothing else in the codebase. **Never Fable**; a package that fails on its model is retried once on the next model up (Haiku, Sonnet, Opus), then marked ✗ and the run goes on with what does not depend on it.
- One fresh nested session per row of §5 (`start_session`, context "fresh"), never a subagent inside the conductor. Start the conductor in the desktop app, not over Remote Control.
- A session reads §3 (its parts), its rows in §4, §6, and the spec its rows build. It greps before reading and reads long files by range. It never reads `node_modules`, `.nuxt`, `.output`, `dist` or lockfiles.
- Branch from `main`, one commit per package, own tests and eslint on touched files only, merge to local `main`. Never push or deploy. The full suite and typecheck run once, in R.2.
- One schema apply, in S3, on Peter's own yes in that session. It only adds. After it: `pnpm generate:types` and `pnpm snapshot:layout`.
- Money in cents inside, dollars at the edges. No file under `app/components/ui` changes. Stored rich text is sanitised when shown.
- Everything new sits behind `FUND_LEDGER=1`. Nothing reads or writes 605 Lincoln's rows. Nothing sends email.
- A design question §7 does not answer: after gate A the session takes its spec's recommendation and records it in §7 as "taken by the run". A posting rule is never invented this way; a missing rule stops that package.
- Reports are at most eight lines: commits, checks and results, what was left, calls taken, what the plan got wrong.
- The conductor checks a report with `git log --oneline`, `git show --stat` and the packages' own tests, does not read diffs, fills §4 and §8, commits, and starts the next session in the same turn.
- If a session start is refused, write in §8 which was refused and which are next, commit, and stop.

## 7. Calls

Decided (Peter, 2026-12-22):
1. HOA Connect keeps the books. QuickBooks is frozen behind its flag (§3.4).
2. 1033 Lenox starts on setup A.
3. The plan runs from a conductor with nested sessions, without Fable.

Taken by this plan; say at gate A if any is wrong:
4. Accrual stored, cash shown, for every community.
5. The chart is fixed; accountants relabel, boards do not edit.
6. Only the app's token writes the ledger collections. This narrows "direct Directus writes left open" (2026-12-15) for these collections alone.
7. Accountant seats are free and unlimited. Paid bookkeeping and tax help, through licensed partners, comes later and is not in this plan.
8. Vendor bills (accounts payable), 1099 lists and Form 1120-H tagging are not in this plan. Expenses post when paid; the accountant accrues unpaid bills at year end with adjusting entries.
9. The build goes ahead on the draft posting table. Nothing is live, so a CPA's changes become a new rules version and a rebuild.

Answered at gate A (Peter, 2026-12-22: "yes to all proposals"):
- **O1** Treasurer, a manager with the billing grant, or the accountant checks; a different board member signs off (warning, not block, if the signer paid bills that month); two people may reopen until the year closes.
- **O2** Send the sheet to a Florida association CPA; who and when not yet named.
- **O3, O4** Take 1033 Lenox's revenue, stories and fiscal year from its old books; a mid-year start carries the year to date (L28).
- **O5** Until the CPA answers, 720 communities at $150,000 or more get accrual statements as condominiums (C17).
- **G9, G10** (added by S1) accepted: payment before the due day held as paid ahead; late Stripe fees post as a separate line.

Added at gate A follow-up (Peter, 2026-12-22):
10. **Self-managed year end.** An accountant is optional. A community with none gets a guided "unpaid bills at year end" step for the treasurer (bills received and not yet paid, entered as the year's closing accruals, marked as the board's, not an accountant's), and the year-end pack says plainly what was and was not accrued and that no accountant reviewed it. Built in C.3 (the step) and Y.2 (the cover-page line).
11. **Thresholds are data, not code.** Report tiers, dollar limits, report names, due dates and the accrual rule live in one rules table keyed by jurisdiction (state) and community kind, with an effective date on each row. Florida 718 and 720 are the first rows. Code never contains 150,000. The reminders (Y.4) and the statements (Y.1) read the table; a new state or a changed statute is a new row, not a release. The table is printed in the spec for review and marked "confirm with counsel".
12. **Oversight is a set of grants, not a fixed role.** Any member (board member, officer, owner, committee member, manager, accountant) may be granted any of: view the books, check a month, sign off a month, approve adjusting entries, approve transfers. A finance committee is a named group that holds grants together. An owner or board member appointed financial adviser gets view-the-books (and, if the board chooses, check) without any other board power. Members' private details stay hidden from anyone whose grant is view-the-books only, as for the accountant seat (Y.3). Boards set grants on one settings screen in plain words.
13. **President by default.** The president holds view-the-books and sign-off by default, changeable by the board. Separation of duties is enforced for everyone: the person who checked a month cannot also sign it off, and the person who entered an adjusting entry cannot approve it. Where a community has only two eligible people, the rule still holds and the second must be another officer or board member.

Taken by the run (S4, 2026-12-22):
14. **L18 vs G3 (resolved).** G3's due-to/due-from pair follows the sign of the bank line; L12, L21 and L30 already did, L18's example did not. All rules now use G3's form (a spend from another fund's bank: Cr `1200` in the spending fund, Dr `2200` in the bank's fund); the L18 example and G3 text are corrected. Same net, so no change in meaning; **CPA to confirm** the presentation.
15. **A payment or entry in a signed-off month** is dated the first day of the earliest open month with `corrects_period` set (spec §1 rule 6), by `placeInOpenMonth`.
16. **One writer call per site, not one per rule.** Every money write site calls `postLedgerFor(orgId)` after its own write; it derives all events from the money rows and saves only what differs (`planPosting`). A source that changed after posting is reversed and posted again under `<key>~n` (spec §1 rule 5). This replaces "each site builds its own entry" and covers L17, L19 and L36 by comparison.
17. **R-L10 compares outstanding over charges already due** (the ledger posts on the due day; the screens also count later ones), and leaves a figure out, saying why, while the ledger cannot carry its inputs (opening charges wait for L28; refunds and credit applied wait for L9 and L11).
18. **A bank that belongs to neither fund (L20, L21, L22).** Each bank line carries the fund's money by G3 (a pair per bank that is not the fund's own). Balanced per fund; no change in meaning.
19. **L30 surplus credited to owners.** The `2100` lines are Operating's (G1); the cash stays put, so the claim moves between the closing fund and Operating (Cr `1200` / Dr `2200` when the cash is in Operating's bank; Cr `2200` / Dr `1200` when it is in the closing fund's own). Cash in a third fund's bank is not written. **CPA to confirm** (C9).
20. **L11 and L13 for paid-ahead money.** A refund or a lost dispute gives money held as paid ahead (G9) or as credit back to `2100` (with the charge, or with the member), not `1100`. **CPA to confirm.**
21. **L34 and the lock.** The lock refuses everything dated in a signed-off month except an adjusting entry in an open fiscal year and the closing entry, which only the year close writes.
22. **R-L10 over charges that have fallen due, plus plans and opening balances.** The screens count a charge once due; the ledger posts a plan's instalments (L27) and opening balances (L29) at approval, so R-L10 counts those from approval. Taken by the run.
23. **The writer reverses what no longer derives.** The incremental writer now passes `reverseMissing`: a stored event entry whose source stopped deriving (a return, a void, a lost refund, a waiver undone) is reversed with a `rev:` entry; adjusting and closing entries are never touched. L12, L16, L17, L19, L31, L32 and L36 are realised this way, with no separate rule code. Taken by the run.
24. **R-L5 with covered fees.** Fund balances on the screens count covered Stripe fees as spending; R-L5 passes the same covered fees, so the ledger's net posting (L4 net of the fee, L8) compares like with like. Taken by the run.
25. **Left unwired because nothing feeds them.** L24 to L26 (no route writes `bank_row_lines` on feed rows today), L33 and L37 (adjusting entries, written behind approvals in the C.3 and Y tracks), L34 (year close), L30 credit to owners (no per-owner split stored; a gap), L28 with an under-review opening other than zero and mid-year year to date (no stored source; gaps), the platform fee returned on a refund, dispute fee and partial dispute amounts (not stored; post 0 or a gap).

Taken by the run (S6, 2026-12-22):
26. **Cash report reads cash-moving entries only.** A literal Mvt of 5000s, 4300 or 3200 would count accruals (L33, L37), "other" charges twice and L30 as cash, so ending cash would not equal start plus every line. Each entry that moves cash (a 1000/1050/1060 line, or a cash-income rule) goes to its row; opening and unknown charges read as 4000. **CPA to confirm.**
27. **Fund balance at the start** is minus the balance of 3000, 3100, 3200 and 4000 to 5110 before the year (equals minus Bal(3000) once earlier years are closed), so the balance sheet always equals the §6.6 ending line.
28. **`reserve_notes` shape** (not defined in the spec): per fund id, `annual_needed_cents`, `method`, `estimated_on`, `interest_policy`, `waived`, `straight_line_cents`. **Budget column** leaves out past balances and paid ahead (no revenue line). `effective_to` is read as exclusive. With no rules row the accrual set comes first. A tiers row with no revenue_measure row behaves as no row.
29. **Reminders (Y.4)** show on the statements page: next-tier gap and per unit per month, prepare-by and give-owners-by dates from the deadlines row, website posting when units reach the row's minimum, tax return. "Marked received" has no stored field, so the 21-day line is shown as a rule, not a date. Revenue is the ledger's for the year (no adopted-budget estimate before the year ends).

Taken by the run (S5, 2026-12-22):
30. **Bank check inputs.** A ledger `1000` line is "at the bank" when its entry's source (`<collection>:<id>`) is named by a bank row on or before the month end (deposit, transfer, expense, payout, or the row itself). The one suggestion per bank row is a transfer pair (`pairing.ts`), else the row's saved split (`bank_row_lines`), else a plain default; payee memory is not read.
31. **Where checks and notes are kept.** Typed bank balance and "on the way" notes live on `ledger_bank_checks` (`items.noted`) before sign-off; no Community Ledger event exists for checked, signed off or reopened (adding one is a schema change), so those are recorded on `ledger_periods` only.
32. **Lock readings (C.2).** R-L1 to R-L9 are whole-books, so a failure anywhere blocks checking any month; a month cannot be checked before it ends; every month of a closed year is locked; the writer refuses a closing entry only in a year explicitly closed; a typed balance or note re-opens a checked month.
33. **Adjusting entries wait in `money_approvals` kind `adjust`** (proposal in `lines`), decided on the year-close routes, not the board's vote engine; the generic approvals list and decide route skip kinds `adjust` and `reopen`. `made_by` is `accountant` when the author holds `adjust_approve` and is not an officer or board member, else `board`. "None" to the unpaid-bills question is recorded at once on `ledger_years.unpaid_bills`, with no approval (no money moves). The board's bills are approved by a holder of `adjust_approve` or `month_signoff`, never the author.
34. **`reverse_next_year` is not stored on the entry**; the year close reads it from the approval's proposal and finds the stored entry by `source_key`. `saveDrafts` now stores `approval` and `author` on `ledger_entries`.
35. **The Finances line** shows to people holding any oversight grant, on the board view only; for more than three months behind it says "June to November"; the sheet lists five items per account and "Show All". A suggestion's button is a link to the bank page, not an apply-in-place button (apply would reuse the matching routes; left for a later round).
36. **Every money write posts the ledger** (taken by the run, conductor fix round): the sites S4 left out now call `postLedgerSafely(orgId)` (requests) or `postLedgerLogged(client, orgId)` (scripts, crons) after their own write. A failed post is logged and never throws, so the money write stands; the next post from any site, or `pnpm ledger:rebuild`, derives it again. The Stripe webhook posts once per event before it is marked done. `tests/shared/ledger/close-lock-sites.test.ts` checks each site is wired.

Taken by the run (S7, 2026-12-22):
36. **Statements route reads `books_view`.** An admin always; everyone else by a grant or the §7.3 defaults (every board member, the treasurer, a manager with the billing grant). A manager holding only the `bookkeeper` grant no longer sees the statements (spec §7.3: the bookkeeper grant gives the month checks, not the ledger). The Finances page asks the route's probe for both the Statements link and the new "Who Can See the Books" link (`manage`: an admin or a current board seat).
37. **Grant changes are recorded on the grant rows** (`given_by`, `given_at`, `ended_by`, `ended_at`), not in the Community Ledger: no event type exists for them and adding one is a schema change. The first change writes every default out as rows, or the defaults would vanish for everyone else.
38. **The pack's cover and statements are text and CSV, not PDF** (the app's PDF is drawn in the browser; the statements page still offers it). Bank statements as uploaded (file 08) are listed on the cover, not copied in. File 13 has no "has since been paid" column (no stored link from an accrual to the later payment). The books check on the cover is the ledger's own R-L rules (`checkLedgerFor`); the older statement-row rules are not in file 16.
39. **Journal file format** is a best fit to Intuit's import page, not a tested import (spec §11 says what was and was not confirmed). The QuickBooks file leaves out the year's closing entry; the full file keeps it. Journal numbers are `YYYYMM` and three digits.
40. **M.1 year to date is stored on `books_openings.year_to_date`** (json, nullable; added on Peter's yes 2026-12-22 with `scripts/add-opening-year-to-date.ts`, types and layout snapshot regenerated, no row touched). The rule (L28) already carried `year_to_date`; `core/shared/ledger/books/year-to-date.ts` turns typed old-books lines `[{ fund, kind: income|expense|waived, category, cents }]` into chart lines; the writer reads the field and an unreadable one is a gap on L28. Typed by `scripts/set-opening-year-to-date.ts --org <slug> --file ytd.json [--apply]`, then `pnpm ledger:rebuild`. Not yet typed for any community.

Taken by the run (S10, 2026-12-22):
41. **Which payout a refund is in (L10).** Once Stripe's list of a payout is read, its refund items name the refunds inside it (often a later payout than the payment's). Before that, the refunds of its own payments up to its arrival day count. The shares must still add to the payout's amount, or it stays a listed gap. Taken by the run.
42. **Where a direct payment landed (G4)** is read from its own record first: its bank row, its deposit, the notice it answered. The `receives_payments` setting is never read. A deposit (L6) leaves out direct payments, which L7 already put in the bank. An account that is hidden is a gap, not a move. Taken by the run.
43. **Open: a direct payment with no record of where it landed** falls back to its charges' pay-to, then Operating's first bank account (G4), and both are settings read today. Changing a pay-to's bank account, or adding a bank account that sorts first, would still move such payments (as a correction dated that day). Should the payment keep the account it was first posted to? **Decided 2026-12-23 (Peter): option A, lock it in.** A direct payment keeps the bank account it was first posted to for good; later setting changes only affect later payments. Needs one stored field (a schema apply, Peter's direct yes in the session) and a one-time fill from today's settings. S12. **Built 2026-12-23 (S12):** `payment_transactions.landed_bank_account`; see the S12 block in §8.
44. **Corrections are dated the edit day, both halves** (L17, L19, L36), also when the rule changes with the edit (a charge's type, a payment's method). Two exceptions, from the spec: Stripe's late fee is dated the payment's date (G10), and the opening entry keeps the books start date (L28). A source that comes back after it was reversed posts on its own date, or on the edit day when that is before the reversal. Taken by the run.
45. **The rebuild keeps corrections** (spec §8 item 3, reworded). It used to write every source again on its original date, which moved the correction into months already reported. It now leaves a source alone when what stands equals what derives, and writes again only what differs or was booked the old way (reversed today, posted again on the original day). Taken by the run.
46. **A correction to a signed-off month** dates both the reversal and the new entry the first day of the earliest open month, both naming the month they correct (spec-month-close §3.2, added), not the edit day. A void or a return with no new entry is dated the day it happens (G7). A second correction of the same source finds its entry in an open month, so it is dated its own edit day. Taken by the run.
47. **A typed balance with no bank row at all** (no feed, no uploaded statement): only a line from the last 7 days of the month counts as on the way; older lines are not waited for, so the gap shows as one plain difference (walk finding 2). The spec is silent on this case. A typed $0 over books that hold money no longer "agrees". Taken by the run; a noted item still counts as explained.
48. **Journal numbers come from every entry of the community in the month**, not from the entries in the file, so a late entry or the QuickBooks file leaving the closing entry out never renumbers the others (no stored number, so no schema change). Months that are still open can renumber if an entry is added dated earlier in them; a signed-off month cannot change.
49. **Seats with a right over the books** (an accountant, a manager checking months) reach Finances, Statements and Year End through a nav need `booksGrant` on the role context; a seat with no money page lands on the month line, Statements and Year End. A year-end change waiting for a holder of "Approve year-end entries" says so, and where to give it (the defaults do not give it to the president; not changed).
50. **The president does not approve year-end changes by default** (walk #10; S11). Spec month-close §7.3 and call 13 give every board member, the president included, only "See the books" and "Sign off a month"; "Approve year-end entries" belongs to the Treasurer and an accountant. The defaults stay. A change waiting on that right now says so on the Year End screen: "By default that is the Treasurer or an accountant, not the president. The board can give it to another person in Who Can See the Books." A board that wants the president to approve gives the grant on that screen.

## 8. Progress

S14 (2026-12-23, browser walk, **part done; board, transfers, year close and the small community not walked**). Peter said yes in-session, but auto mode refused to load the test passwords into the pane (a helper serving `.env.test-books` to the page was blocked), so Peter signed the pane in himself, one role at a time (`/auth/login`, then `http://localhost:3000/<slug>/...`; `127.0.0.1` shows "Organization Not Found"). Both ledgers rebuilt first (`FUND_LEDGER=1 pnpm ledger:rebuild`, 0 to write). The dev server I found was gone later; I started `hoaconnect-ledger` with preview_start. **Walked on books-test-large:** *owner* phone+dark: Finances, Year End, Who Can See the Books, Statements (money in/out/net only; three plain refusals). *Treasurer* desktop: Finances line; February sheet: typed both statement balances, each account then reads "Agrees" with a "Change the balance" field; marked February checked; the sheet then says "You checked February, so a second person signs it off" and has no sign-off button. Year End: bills step ("entered and approved: $450"), the accountant's $1,200 year-end entry showed Approve and approving it worked; the treasurer's own $2,100 entry shows "You entered this, so someone else has to approve it" and the route answers 409 "A different person has to approve this: you entered it." Year End phone+dark: no overflow; "Close this year" disabled with a reason. *President* desktop: Finances line reads "February is checked and waiting for a second person to sign off. You can sign it off if you did not check it."; signed February off, lock held, the sheet moved to March; Year End says who can approve the treasurer's entry ("By default that is the Treasurer or an accountant, not the president"); Who Can See the Books: "Recent changes" lists the 13 grants of Dec 22 with name and date in plain words; phone+dark: Who Can See the Books and Statements, no overflow. *Admin* desktop+phone: no month line and no Year End link (grant based, as designed); Year End refuses ("You do not have a part in checking the books"); the New charge form with a January due date says "January is signed off. This will be booked on March 1 as a January correction." and says nothing for a March date (form cancelled, nothing saved). **S9/S13 findings now seen fixed on screen:** S9 2 (statement balance can be typed and agrees), 4 (balance can be changed), 8 (sheet moves on after sign-off), 10 (president told who can approve), 14 (the line tells the president the month waits), 9 (lock notice has a caller). **Re-looked at S13:** (1) "Try again" on refusal pages: still there on every refusal (owner, admin); listed, minor. (2) admin without a grant: no Year End or month line, confirmed, by design. (4) the grey "Unauthorized" pill is the Nuxt DevTools dock showing the owner's caught 403 on `ledger-statements?probe=1`, dev only, not an app bug; closed. **Test data changed on large:** February checked by the treasurer and signed off by the president (2 of 12 months signed off: January and February); the accountant's $1,200 entry approved. *Board on books-test-small* (the pane was signed in as the small board, not the large one): desktop: Finances line "January to November are not checked yet"; the January sheet explains "The person checking the month types the bank's closing balance" and has no check buttons; Year End: the bills step says the board said none, a $500 year-end entry waits ("By default that is the Treasurer or an accountant, not the president": says "president" to a board member, wording only); Statements (cash tier, 720.303(7), 12 months, pack and QuickBooks downloads); Who Can See the Books with "Recent changes". Phone+dark: all four pages, no page overflow (the statements table scrolls sideways inside its own box). *Treasurer and president on books-test-small:* treasurer typed a wrong balance ($7,000 against $6,832) and the sheet said "Your books are $168.00 less than the bank, and no row explains it" with a fitting suggestion (S9 3 fixed); "Mark January Checked" stays disabled while a balance disagrees (no reason shown, minor); corrected both balances, checked January; "You checked January, so a second person signs it off". President: the line says January waits for a second person; signed January off, the sheet moved to February; Year End phone+dark has no overflow. Phone+dark: the treasurer's sheet looks right. Small community now has January signed off (1 of 12). *Board on books-test-large:* Finances line "March to November are not checked yet"; the March sheet has no check buttons; Year End shows the treasurer's $2,100 entry as waiting for someone with the right and no Approve button; routes called directly as the board member: approve 403 "You do not hold the right to approve year-end adjustments.", check 403 "You can't mark a month checked. Ask the board to give you 'Check a month'.", sign-off of March 409 "March has to be checked before it can be signed off."; Who Can See the Books (switches, Recent changes) and Statements on phone+dark: no overflow. *Manager on books-test-small:* Finances now opens (S9 15 fixed: it used to redirect to Documents) with the month line plus Statements and Year End links; typed both February balances, each agrees, checked February ("You checked February, so a second person signs it off"); routes: sign-off 403 "You can't sign off a month. Ask the board to give you 'Sign off a month'." (S9 15's wrong message fixed); Year End opens with the bills form (the grant allows it); Who Can See the Books refuses in plain words; Statements opens; phone+dark Finances fine, no overflow. Two small things seen with hand-made requests: `GET /api/org/money/finances?orgId=x` answers 500 and `POST year/adjustments-decide` with a non-uuid approval id answers 500 with the SQL text in the message (dev mode; not reachable from a screen; should be 400). Small community now has February checked, waiting for sign-off. *Accountant on books-test-small:* Finances opens (S9 15 fixed) with the month line, Statements and Year End links; the February sheet shows the figures and no check or sign-off buttons; Year End shows the $500 entry with Approve and Turn down, but pressing Approve is refused (409): "With only two people able to approve adjustments, the second must be an officer or board member." That is the rule (call 13), shown as a plain message, **but on small the default grants leave this entry with no possible approver** (the treasurer wrote it, the accountant is not an officer, the president and board lack the grant) and the page does not say who to ask (the large-community president's page does). Offering Approve to someone who will be refused is the cost. Listed, should fix: show the "ask the board" line here too, or hide Approve when the rule would refuse. Phone+dark Year End: no overflow. *Adviser on books-test-small:* Finances is the owner view (money in $35,200, out $20,735, net +$14,465), no month line and no Statements or Year End link; Year End and Statements open by address, read-only (no buttons, forms or Close the year) and show no email or phone; routes called directly: check 403, sign-off 403, type a balance 403 ("Ask the board to give you 'Check a month'"), close the year 403 ("You do not hold the right to close a year."), oversight GET 403; phone+dark Finances and Year End: no overflow. Same wording nit as before: the Year End note says "not the president" to a reader who is neither. *Owner on books-test-small:* Finances shows money in $35,200, out $20,735, net +$14,465 and no accounting word, no month line, no links; Year End, Statements and Who Can See the Books each refuse in plain words (with the "Try again" button); routes: year, pack, journal, oversight, ledger-statements all 403, month line 404; phone+dark Finances fine, no overflow. *Admin on books-test-small:* Finances has no month line and no links (grant based); Statements and Who Can See the Books (with Recent changes, 30 switches) open; Year End refuses ("You do not have a part in checking the books."); the New charge form with a January due date says "January is signed off. This will be booked on February 1 as a January correction." (February is the first open month there; cancelled, nothing saved); phone+dark Finances and Who Can See the Books: no overflow. **Fixed after the walk (S14):** the Year End page offered Approve to someone the route would refuse and, on the small community, never said whom to ask: `loadYearView` now returns `decide: { ok, why }` per waiting entry from the same rule the approve route uses (`approvalRefusalFor` in `core/server/utils/year-close.ts`), the page hides Approve when `ok` is false and shows the refusal plus "The board can give 'Approve year-end entries' to a board member or officer in Who Can See the Books." (`holdsRightButRefusedWords`), and the "not the president" wording is gone; tests in `tests/server/year-close.test.ts` and `tests/shared/ledger/close-grants.test.ts`; 462 files, 7738 tests in `tests/shared/ledger tests/server` and `pnpm typecheck` pass; seen on screen as the small accountant (no Approve or Turn down, the refusal and the "board can give" line shown). *Manager on books-test-large (walked after the fix):* Finances line plus Statements and Year End links; typed both March balances (agree), checked March, "You checked March, so a second person signs it off"; routes: sign-off 403 "You can't sign off a month. Ask the board to give you 'Sign off a month'.", approve 403 "You do not hold the right to approve year-end adjustments.", close the year 403, oversight 403; Year End has the bills form, no approve or close, and the waiting-entry note no longer says "not the president"; Who Can See the Books refuses; phone+dark Finances and Statements: no overflow. Large now has March checked, waiting for sign-off. **Not covered (final for S14):** accountant and adviser on large; transfers; the year close itself (only seen disabled); adding a year-end entry on screen; the expense pay sheet's lock notice; any role's light-mode phone view; large-community phone/dark for treasurer's Finances and Statements and the president's Finances and Year End.  (second approver, no check buttons), manager and accountant screens, transfers, the year close itself, adding an adjusting entry on screen, expense pay sheet lock notice, treasurer phone/dark on Finances and Statements, dark for the treasurer/president on desktop pages, and every small-community role except board, treasurer and president (admin not walked). Minor: error pages (404) ignore dark mode; saves on the month sheet take about 6 seconds. No code changed, no fixes needed, nothing blocking found in what was walked.

S13 (2026-12-23) walked every role's routes and the four finance pages on books-test-large, checked call 43 (holds), and fixed one refusal-order bug; the lock notice, on-screen separation of duties, adjusting entries, transfers, year close and most phone and dark views were NOT covered; see the S13 block in §8. Earlier: S12 built call 43 on 2026-12-23 (a direct payment keeps the bank account it was first posted to). Earlier: run 2 done (S1 to S9, 2026-12-22), fix round S10 done the same day, small-items round S11 done 2026-12-23 (walk #3, #4, #10, #11, #12, #14 and the lock notice cleared; S12 re-walk next), nothing pushed; ready for a launch decision.** Every R.1 blocker (a) to (g) and walk finding #2, #5, #6, #9, #15 is fixed (see §8, "S10 fix round"). Left: call 43 (a direct payment with no record of where it landed), the CPA answers (19 "CPA to confirm" rules), and the small items listed in §8. Conductor prompt: `docs/prompts/fund-ledger-conductor.md`.

Behind this plan (a session reads only the part its row names):
- `reports/HOA fund accounting strategy.md` — the market and law research, and why HOA Connect keeps the books itself.
- `research_notes/HOA fund accounting strategy/` — six note files; `fund_accounting_standards_and_florida_law.md` and `bookkeepers_cpas_auditors_workflows.md` are the two the specs use.
- `docs/plan-payment-options.md` — ways to pay, transfers, guides and the QuickBooks track this plan freezes.
- `docs/spec-one-set-of-books.md` — the three numbers (outstanding, collected, income) and who owns each.
- `docs/research/payments-options/florida.md` — Chapters 718 and 720 on funds, reserves and records.

## 1. The goal

A Florida community keeps simple books in HOA Connect, and at year end hands an accountant a pack they can rely on without re-keying or re-checking it. The board still sees plain screens: what came in, what went out, what each fund holds. Underneath, every money event is stored as a balanced entry with the fund on every line, each month is checked against the bank and locked, and the year-end pack is drawn from that record alone.

"Dependable" means four things an accountant can test:
1. Every bank dollar is explained (a monthly bank check per account).
2. Closed months do not change (sign-off locks; corrections are new entries in an open month).
3. The numbers tie (a trial balance by fund; owners' balances equal the receivable account).
4. Next year opens where the accountant ended (their adjusting entries are entered and kept).

Launch state: Florida, Chapter 718 (condominiums) and Chapter 720 (homeowners' associations). The community's kind picks the rules; `jurisdiction` stays in the model.

## 2. Where things stand

- **No community uses the financial system yet.** 605 Lincoln is live and has finance off. 1033 Lenox (28-unit condominium, Miami Beach, Chapter 718) is being moved in from its own Directus and is not live; target start 2027-04-01. So the ledger can be rebuilt from the money rows at any time, and no data migration plan is needed. This ends the day a live community closes its first month.
- **605 Lincoln is live.** Schema applies in this plan only add collections and fields. No walk, seed or script touches 605 Lincoln's rows. Everything new sits behind `FUND_LEDGER=1` and the community's finance level.
- **Nothing emails 1033 Lenox's members**, in any seed, walk or script.

Built and kept (do not rebuild): charges, schedules, late fees, payments online and offline, allocations (append-only), expenses in twelve categories, funds, fund transfers with two-seat approval, bank feed and bank matching, payee memory, opening balances, the past-books worksheet, the 28-rule books check (`pnpm check:books`), the monthly bookkeeper's pack (`core/shared/money/bookkeeper-pack.ts`), the `bookkeeper` grant, uploaded reference reports (`hoa_financial_reports`), ways to pay, Florida guard rails, guides.

Missing, and what this plan builds: a stored journal, a chart of accounts, a trial balance, a balance sheet by fund, a monthly bank check with sign-off and lock, a place for the accountant's adjusting entries, the Florida year-end statements, a year-end pack, a read-only accountant seat, report-tier and deadline reminders.

**This plan replaces two earlier ground rules.** `docs/plan-funds-and-ar.md` §0 ("No journal, no double entry, no chart of accounts", "QuickBooks is the general ledger for anyone who wants one") and the ROADMAP line "Simple reporting, NOT QuickBooks" as it was read there. What stays true from them: the board never sees a journal, and there is no reconciliation workspace (the 1033 dashboard lesson). The month check lists only what does not match.

## 3. The product

### 3.1 The ledger underneath

- **Entries and lines.** Each money event writes one entry. Its lines carry an account, a fund and an amount in cents, and they sum to zero within each fund. Money that crosses funds goes through "Due to" and "Due from" lines, so each fund balances by itself.
- **Posting rules are code, one table.** A pure function turns each event into its lines: a charge falling due, a payment, a Stripe payout and its fees, a refund, a returned payment, a dispute, a credit, a waiver, a late fee, money paid ahead, unidentified money, an expense, a transfer between funds, a move between bank accounts, a loan between funds, an opening balance. The same table is printed in the spec for a CPA to review. The rules carry a version number.
- **Accrual stored, cash shown.** A charge posts to the receivable account when it falls due; a payment clears it. Board screens and the cash report read the same lines and leave out what has not been paid. Rule 61B-22.006 requires accrual fund statements from condominiums at $150,000 of annual revenue and above; storing accrual serves every tier.
- **A fixed chart of accounts.** About forty accounts, shaped by the statutes: one bank account line per real bank account, owners' receivable, paid ahead, Stripe in transit, due to and due from per fund, a fund balance per fund, income by kind, the twelve expense categories, reserve accounts by component. Boards never edit it. An accountant may relabel and regroup lines for their own reports; the keys underneath do not change.
- **Entries are never edited.** A wrong entry is reversed by a new one. The ledger collections can be written only by the app's own token; no role has update or delete on them. A books-check rule re-derives every entry from its source row and reports any that differ.
- **Rebuild.** One script rebuilds the whole ledger from the money rows. It refuses to touch a closed month.

### 3.2 The month check

One line on Finances: "November agrees with the bank" or "November: 3 things to look at". Behind it, per bank account: the ledger's balance, the bank's balance (from the feed or a typed statement balance), and only the rows that explain the difference, each with one suggested answer from bank matching. No workspace, no grid of every row.

When every account agrees, one person marks the month checked and a second person signs it off. Sign-off locks the month: no entry may be dated in it afterwards. A late correction posts in the open month and names the month it corrects.

### 3.3 Year end

- **Statements, by reporting tier.** Under $150,000: cash receipts and expenditures, by fund. At or above: balance sheet by fund, revenues and expenses by fund, changes in fund balances, a schedule per reserve account (opening, added, spent, closing), collected and spent per special assessment. Each is marked "prepared from the association's records; not compiled, reviewed or audited" — the accountant issues the statements.
- **The year-end pack.** One download: the statements above; trial balance by fund and ledger detail as spreadsheets; the assessment roll and owners' aging, tied to the receivable account; every month's bank check; transfers between funds with their approvals; the budget; a list of source documents; and a cover page that says how each file was made and which checks passed.
- **The accountant's seat.** Read-only, free, any number. An accountant or bookkeeper sees the ledger, the month checks and the pack, and nothing of members' private details beyond name, unit and balance.
- **Adjusting entries.** The accountant's year-end entries are typed in (or loaded from a spreadsheet) by someone with the seat's "adjust" right, approved by a second seat, and marked as theirs. Closing the year rolls income and expense into each fund's balance.
- **Reminders.** From annual revenue and the community's kind: which report the statute requires (s. 718.111(13), s. 720.303(7)) and the dates it is due. Shown in the app. Not legal advice; the guide says to confirm with counsel.

### 3.4 QuickBooks

Frozen, not deleted. `QUICKBOOKS_PUSH` stays off. Setups B and C ("QuickBooks with HOA Connect billing", "QuickBooks with bookkeeper billing") are not offered unless that flag is on. Q.0 and Q.6 do not run. The read mirror is left as it is.

In its place: a monthly journal file an accountant can load into QuickBooks or any ledger. No keys, no sync to settle.

The setup wizard offers: "HOA Connect keeps the books" (setup A) and "Another system keeps the books" (setup D). It asks who checks the month and who does year end.

### 3.5 1033 Lenox

Starts on setup A. Its opening balances, per fund and per owner, become one opening entry on its start date. If the start date is inside a fiscal year, the entry also carries the year's income and expense to date by category and fund, taken from its old books, so the first year's statements are whole (call O4).

## 4. Packages

Models: **O** Opus 5.5, **S** Sonnet 5.5, **H** Haiku 5.5. Never Fable. "Walk" means a signed-in browser walk on a test community, light, dark and phone.

### Phase 0 — Survey and specs

| # | Package | Model | Done when |
|---|---|---|---|
| 0.1 | Survey: every place a money row is written or changed (routes, webhooks, crons, scripts), with file and function | H | `docs/notes/fund-ledger-survey.md`, one line per write site |
| L.S | `docs/spec-fund-ledger.md`: collections and fields, the chart, the posting table (one row per event, with a worked example each), how cash is read from accrual lines, versioning, rebuild, permissions | O | Every event in 0.1 has a row or a stated reason it posts nothing; every example sums to zero per fund |
| C.S | `docs/spec-month-close.md`: bank check, sign-off and lock, adjusting entries, year close, statements by tier, pack contents, the seat, reminders, the journal file | O | Each statement line names the accounts it sums; each pack file names its source |
| 0.2 | `docs/notes/fund-ledger-cpa-questions.md`: the posting table and the pack list as a short sheet a CPA can mark up, plus questions for a Florida attorney and a bookkeeping firm | H | Two pages or fewer; no question the research already answers |

### Track F — Freeze QuickBooks

| # | Package | Model | Done when |
|---|---|---|---|
| F.1 | Wizard and settings offer setups A and D only unless `QUICKBOOKS_PUSH=1`; no QuickBooks wording shows without it | S | Component tests for flag off and on |
| F.2 | Status lines and notes: `plan-payment-options.md` (Q track frozen, why), `plan-funds-and-ar.md` §0, `ROADMAP.md`, `VISION.md`, the handoff guides | H | Each names this plan; no doc still says QuickBooks is the ledger |

### Track L — Ledger

| # | Package | Model | Done when |
|---|---|---|---|
| L.0 | Schema script for the ledger and month-check collections, dry run saved to `docs/notes/fund-ledger-dry-run.txt`; **applies only on Peter's yes in this session**; then `pnpm generate:types`, `pnpm snapshot:layout` | S | Collections exist; no role but the app token writes them; 605 Lincoln's rows untouched |
| L.1 | Chart and posting functions, pure, in `core/shared/ledger/` | O | A test per row of the posting table; every entry balances per fund |
| L.2 | Writer: each write site from 0.1 posts its entry in the same request; the rebuild script | S | Route tests per event; rebuild of a seeded community twice gives the same ledger |
| L.3 | Trial balance by fund; new books-check rules: funds balance, receivable equals owners' balances, stored equals derived, bank lines equal `core/shared/funds/balances.ts` | S | `pnpm check:books` passes on the seeded test communities |
| L.4 | Finances reads stay as they are; one rule proves each number in `spec-one-set-of-books.md` equals its ledger figure | S | Rule passes; no screen changes |

### Track C — Month check and close

| # | Package | Model | Done when |
|---|---|---|---|
| C.1 | Bank check per account: ledger balance, bank balance, the rows that explain the gap, one suggested answer each | S | Unit tests; walk on a test community with a seeded gap |
| C.2 | Checked, signed off, locked; entries dated in a locked month are refused everywhere; corrections post in the open month | O | Tests for every write site against a locked month |
| C.3 | Adjusting entries: type or load, second-seat approval, marked as the accountant's or the board's; the guided self-managed unpaid-bills step (call 10); year close | S | Trial balance after close carries only balance-sheet accounts |
| C.4 | The one line on Finances and its sheet | S | Walk as treasurer and as board member |

### Track Y — Year end

| # | Package | Model | Done when |
|---|---|---|---|
| Y.1 | Statements by tier, on screen and PDF, from ledger lines only | O | Each statement foots to the trial balance in tests |
| Y.2 | Year-end pack download with its cover page | S | Every file's totals tie to the trial balance in a test |
| Y.3 | Oversight grants (call 12, 13): view, check, sign off, approve adjusting entries; committees as groups; president default; accountant seat as one grant set | S | Permission tests incl. checker is not signer; walk as accountant, as adviser owner and as president |
| Y.4 | Report tier and deadlines read from the jurisdiction rules table (call 11), Florida 718 and 720 as first rows; shown in the app | S | Table tests against the statute thresholds and dates; a test row for another state changes the tier with no code change |
| Y.5 | Monthly journal file; first check QuickBooks Online's journal import format from Intuit's own help pages and say what was confirmed | S | File loads in a spreadsheet and balances; the format note is in the spec |

### Track M — 1033 Lenox

| # | Package | Model | Done when |
|---|---|---|---|
| M.1 | Opening entry from opening balances per fund and per owner; year-to-date lines when the start is mid-year | S | On the 1033 test data: funds balance, receivable equals owners' balances. Nothing is emailed |

### Final

| # | Package | Model | Done when |
|---|---|---|---|
| R.1 | Review of L, C, Y, M against both specs; fixes what it finds | O | Findings fixed or listed in §8 |
| R.2 | Seeds for two test communities (one under $150,000, one above); `pnpm check:books`; full unit suite and typecheck, once | S | All pass, or failures listed with file and line |
| R.3 | Walks: admin, treasurer, board member, manager, accountant, owner | O | Walk list in §8 ticked; an owner sees no accounting words |
| R.4 | Guides and the handoff sheet reworded for the month check and year-end pack | H | Guides name no screen that does not exist |

## 5. Sessions

Nine nested sessions, so the conductor wakes nine times. Two stops for Peter: gate A and the apply in S3.

| Session | Model | Runs | Starts when |
|---|---|---|---|
| S1 Specs | O | 0.1 and 0.2 (each to a Haiku subagent), L.S, C.S | At once |
| S2 Freeze | S | F.1, F.2 (F.2 to a Haiku subagent) | At once, beside S1, own worktree |
| **Gate A** | | Peter reads the posting table and answers the open calls in §7 | S1 and S2 in |
| S3 Schema | S | L.0 | Gate A passed. **Peter says yes in this session himself** |
| S4 Ledger | S | L.1 (to an Opus subagent), L.2, L.3, L.4 | S3 in |
| S5 Close | S | C.1, C.2 (to an Opus subagent), C.3, C.4 | S4 merged |
| S6 Statements | S | Y.1 (to an Opus subagent), Y.4 | S4 merged, beside S5, own worktree |
| S7 Handoff | S | Y.2, Y.3, Y.5, M.1 | S5 and S6 merged |
| S8 Review | O | R.1 | S7 in |
| S9 Close-out | S | R.2, R.3 (to an Opus subagent), R.4 (to a Haiku subagent) | S8 in |

From S4 to S9 the run is unattended.

## 6. Conductor rules

- Conductor on Sonnet 5.5. It reads this file and nothing else in the codebase. **Never Fable**; a package that fails on its model is retried once on the next model up (Haiku, Sonnet, Opus), then marked ✗ and the run goes on with what does not depend on it.
- One fresh nested session per row of §5 (`start_session`, context "fresh"), never a subagent inside the conductor. Start the conductor in the desktop app, not over Remote Control.
- A session reads §3 (its parts), its rows in §4, §6, and the spec its rows build. It greps before reading and reads long files by range. It never reads `node_modules`, `.nuxt`, `.output`, `dist` or lockfiles.
- Branch from `main`, one commit per package, own tests and eslint on touched files only, merge to local `main`. Never push or deploy. The full suite and typecheck run once, in R.2.
- One schema apply, in S3, on Peter's own yes in that session. It only adds. After it: `pnpm generate:types` and `pnpm snapshot:layout`.
- Money in cents inside, dollars at the edges. No file under `app/components/ui` changes. Stored rich text is sanitised when shown.
- Everything new sits behind `FUND_LEDGER=1`. Nothing reads or writes 605 Lincoln's rows. Nothing sends email.
- A design question §7 does not answer: after gate A the session takes its spec's recommendation and records it in §7 as "taken by the run". A posting rule is never invented this way; a missing rule stops that package.
- Reports are at most eight lines: commits, checks and results, what was left, calls taken, what the plan got wrong.
- The conductor checks a report with `git log --oneline`, `git show --stat` and the packages' own tests, does not read diffs, fills §4 and §8, commits, and starts the next session in the same turn.
- If a session start is refused, write in §8 which was refused and which are next, commit, and stop.

## 7. Calls

Decided (Peter, 2026-12-22):
1. HOA Connect keeps the books. QuickBooks is frozen behind its flag (§3.4).
2. 1033 Lenox starts on setup A.
3. The plan runs from a conductor with nested sessions, without Fable.

Taken by this plan; say at gate A if any is wrong:
4. Accrual stored, cash shown, for every community.
5. The chart is fixed; accountants relabel, boards do not edit.
6. Only the app's token writes the ledger collections. This narrows "direct Directus writes left open" (2026-12-15) for these collections alone.
7. Accountant seats are free and unlimited. Paid bookkeeping and tax help, through licensed partners, comes later and is not in this plan.
8. Vendor bills (accounts payable), 1099 lists and Form 1120-H tagging are not in this plan. Expenses post when paid; the accountant accrues unpaid bills at year end with adjusting entries.
9. The build goes ahead on the draft posting table. Nothing is live, so a CPA's changes become a new rules version and a rebuild.

Answered at gate A (Peter, 2026-12-22: "yes to all proposals"):
- **O1** Treasurer, a manager with the billing grant, or the accountant checks; a different board member signs off (warning, not block, if the signer paid bills that month); two people may reopen until the year closes.
- **O2** Send the sheet to a Florida association CPA; who and when not yet named.
- **O3, O4** Take 1033 Lenox's revenue, stories and fiscal year from its old books; a mid-year start carries the year to date (L28).
- **O5** Until the CPA answers, 720 communities at $150,000 or more get accrual statements as condominiums (C17).
- **G9, G10** (added by S1) accepted: payment before the due day held as paid ahead; late Stripe fees post as a separate line.

Added at gate A follow-up (Peter, 2026-12-22):
10. **Self-managed year end.** An accountant is optional. A community with none gets a guided "unpaid bills at year end" step for the treasurer (bills received and not yet paid, entered as the year's closing accruals, marked as the board's, not an accountant's), and the year-end pack says plainly what was and was not accrued and that no accountant reviewed it. Built in C.3 (the step) and Y.2 (the cover-page line).
11. **Thresholds are data, not code.** Report tiers, dollar limits, report names, due dates and the accrual rule live in one rules table keyed by jurisdiction (state) and community kind, with an effective date on each row. Florida 718 and 720 are the first rows. Code never contains 150,000. The reminders (Y.4) and the statements (Y.1) read the table; a new state or a changed statute is a new row, not a release. The table is printed in the spec for review and marked "confirm with counsel".
12. **Oversight is a set of grants, not a fixed role.** Any member (board member, officer, owner, committee member, manager, accountant) may be granted any of: view the books, check a month, sign off a month, approve adjusting entries, approve transfers. A finance committee is a named group that holds grants together. An owner or board member appointed financial adviser gets view-the-books (and, if the board chooses, check) without any other board power. Members' private details stay hidden from anyone whose grant is view-the-books only, as for the accountant seat (Y.3). Boards set grants on one settings screen in plain words.
13. **President by default.** The president holds view-the-books and sign-off by default, changeable by the board. Separation of duties is enforced for everyone: the person who checked a month cannot also sign it off, and the person who entered an adjusting entry cannot approve it. Where a community has only two eligible people, the rule still holds and the second must be another officer or board member.

Taken by the run (S4, 2026-12-22):
14. **L18 vs G3 (resolved).** G3's due-to/due-from pair follows the sign of the bank line; L12, L21 and L30 already did, L18's example did not. All rules now use G3's form (a spend from another fund's bank: Cr `1200` in the spending fund, Dr `2200` in the bank's fund); the L18 example and G3 text are corrected. Same net, so no change in meaning; **CPA to confirm** the presentation.
15. **A payment or entry in a signed-off month** is dated the first day of the earliest open month with `corrects_period` set (spec §1 rule 6), by `placeInOpenMonth`.
16. **One writer call per site, not one per rule.** Every money write site calls `postLedgerFor(orgId)` after its own write; it derives all events from the money rows and saves only what differs (`planPosting`). A source that changed after posting is reversed and posted again under `<key>~n` (spec §1 rule 5). This replaces "each site builds its own entry" and covers L17, L19 and L36 by comparison.
17. **R-L10 compares outstanding over charges already due** (the ledger posts on the due day; the screens also count later ones), and leaves a figure out, saying why, while the ledger cannot carry its inputs (opening charges wait for L28; refunds and credit applied wait for L9 and L11).
18. **A bank that belongs to neither fund (L20, L21, L22).** Each bank line carries the fund's money by G3 (a pair per bank that is not the fund's own). Balanced per fund; no change in meaning.
19. **L30 surplus credited to owners.** The `2100` lines are Operating's (G1); the cash stays put, so the claim moves between the closing fund and Operating (Cr `1200` / Dr `2200` when the cash is in Operating's bank; Cr `2200` / Dr `1200` when it is in the closing fund's own). Cash in a third fund's bank is not written. **CPA to confirm** (C9).
20. **L11 and L13 for paid-ahead money.** A refund or a lost dispute gives money held as paid ahead (G9) or as credit back to `2100` (with the charge, or with the member), not `1100`. **CPA to confirm.**
21. **L34 and the lock.** The lock refuses everything dated in a signed-off month except an adjusting entry in an open fiscal year and the closing entry, which only the year close writes.
22. **R-L10 over charges that have fallen due, plus plans and opening balances.** The screens count a charge once due; the ledger posts a plan's instalments (L27) and opening balances (L29) at approval, so R-L10 counts those from approval. Taken by the run.
23. **The writer reverses what no longer derives.** The incremental writer now passes `reverseMissing`: a stored event entry whose source stopped deriving (a return, a void, a lost refund, a waiver undone) is reversed with a `rev:` entry; adjusting and closing entries are never touched. L12, L16, L17, L19, L31, L32 and L36 are realised this way, with no separate rule code. Taken by the run.
24. **R-L5 with covered fees.** Fund balances on the screens count covered Stripe fees as spending; R-L5 passes the same covered fees, so the ledger's net posting (L4 net of the fee, L8) compares like with like. Taken by the run.
25. **Left unwired because nothing feeds them.** L24 to L26 (no route writes `bank_row_lines` on feed rows today), L33 and L37 (adjusting entries, written behind approvals in the C.3 and Y tracks), L34 (year close), L30 credit to owners (no per-owner split stored; a gap), L28 with an under-review opening other than zero and mid-year year to date (no stored source; gaps), the platform fee returned on a refund, dispute fee and partial dispute amounts (not stored; post 0 or a gap).

Taken by the run (S6, 2026-12-22):
26. **Cash report reads cash-moving entries only.** A literal Mvt of 5000s, 4300 or 3200 would count accruals (L33, L37), "other" charges twice and L30 as cash, so ending cash would not equal start plus every line. Each entry that moves cash (a 1000/1050/1060 line, or a cash-income rule) goes to its row; opening and unknown charges read as 4000. **CPA to confirm.**
27. **Fund balance at the start** is minus the balance of 3000, 3100, 3200 and 4000 to 5110 before the year (equals minus Bal(3000) once earlier years are closed), so the balance sheet always equals the §6.6 ending line.
28. **`reserve_notes` shape** (not defined in the spec): per fund id, `annual_needed_cents`, `method`, `estimated_on`, `interest_policy`, `waived`, `straight_line_cents`. **Budget column** leaves out past balances and paid ahead (no revenue line). `effective_to` is read as exclusive. With no rules row the accrual set comes first. A tiers row with no revenue_measure row behaves as no row.
29. **Reminders (Y.4)** show on the statements page: next-tier gap and per unit per month, prepare-by and give-owners-by dates from the deadlines row, website posting when units reach the row's minimum, tax return. "Marked received" has no stored field, so the 21-day line is shown as a rule, not a date. Revenue is the ledger's for the year (no adopted-budget estimate before the year ends).

Taken by the run (S5, 2026-12-22):
30. **Bank check inputs.** A ledger `1000` line is "at the bank" when its entry's source (`<collection>:<id>`) is named by a bank row on or before the month end (deposit, transfer, expense, payout, or the row itself). The one suggestion per bank row is a transfer pair (`pairing.ts`), else the row's saved split (`bank_row_lines`), else a plain default; payee memory is not read.
31. **Where checks and notes are kept.** Typed bank balance and "on the way" notes live on `ledger_bank_checks` (`items.noted`) before sign-off; no Community Ledger event exists for checked, signed off or reopened (adding one is a schema change), so those are recorded on `ledger_periods` only.
32. **Lock readings (C.2).** R-L1 to R-L9 are whole-books, so a failure anywhere blocks checking any month; a month cannot be checked before it ends; every month of a closed year is locked; the writer refuses a closing entry only in a year explicitly closed; a typed balance or note re-opens a checked month.
33. **Adjusting entries wait in `money_approvals` kind `adjust`** (proposal in `lines`), decided on the year-close routes, not the board's vote engine; the generic approvals list and decide route skip kinds `adjust` and `reopen`. `made_by` is `accountant` when the author holds `adjust_approve` and is not an officer or board member, else `board`. "None" to the unpaid-bills question is recorded at once on `ledger_years.unpaid_bills`, with no approval (no money moves). The board's bills are approved by a holder of `adjust_approve` or `month_signoff`, never the author.
34. **`reverse_next_year` is not stored on the entry**; the year close reads it from the approval's proposal and finds the stored entry by `source_key`. `saveDrafts` now stores `approval` and `author` on `ledger_entries`.
35. **The Finances line** shows to people holding any oversight grant, on the board view only; for more than three months behind it says "June to November"; the sheet lists five items per account and "Show All". A suggestion's button is a link to the bank page, not an apply-in-place button (apply would reuse the matching routes; left for a later round).
36. **Every money write posts the ledger** (taken by the run, conductor fix round): the sites S4 left out now call `postLedgerSafely(orgId)` (requests) or `postLedgerLogged(client, orgId)` (scripts, crons) after their own write. A failed post is logged and never throws, so the money write stands; the next post from any site, or `pnpm ledger:rebuild`, derives it again. The Stripe webhook posts once per event before it is marked done. `tests/shared/ledger/close-lock-sites.test.ts` checks each site is wired.

Taken by the run (S7, 2026-12-22):
36. **Statements route reads `books_view`.** An admin always; everyone else by a grant or the §7.3 defaults (every board member, the treasurer, a manager with the billing grant). A manager holding only the `bookkeeper` grant no longer sees the statements (spec §7.3: the bookkeeper grant gives the month checks, not the ledger). The Finances page asks the route's probe for both the Statements link and the new "Who Can See the Books" link (`manage`: an admin or a current board seat).
37. **Grant changes are recorded on the grant rows** (`given_by`, `given_at`, `ended_by`, `ended_at`), not in the Community Ledger: no event type exists for them and adding one is a schema change. The first change writes every default out as rows, or the defaults would vanish for everyone else.
38. **The pack's cover and statements are text and CSV, not PDF** (the app's PDF is drawn in the browser; the statements page still offers it). Bank statements as uploaded (file 08) are listed on the cover, not copied in. File 13 has no "has since been paid" column (no stored link from an accrual to the later payment). The books check on the cover is the ledger's own R-L rules (`checkLedgerFor`); the older statement-row rules are not in file 16.
39. **Journal file format** is a best fit to Intuit's import page, not a tested import (spec §11 says what was and was not confirmed). The QuickBooks file leaves out the year's closing entry; the full file keeps it. Journal numbers are `YYYYMM` and three digits.
40. **M.1 year to date is stored on `books_openings.year_to_date`** (json, nullable; added on Peter's yes 2026-12-22 with `scripts/add-opening-year-to-date.ts`, types and layout snapshot regenerated, no row touched). The rule (L28) already carried `year_to_date`; `core/shared/ledger/books/year-to-date.ts` turns typed old-books lines `[{ fund, kind: income|expense|waived, category, cents }]` into chart lines; the writer reads the field and an unreadable one is a gap on L28. Typed by `scripts/set-opening-year-to-date.ts --org <slug> --file ytd.json [--apply]`, then `pnpm ledger:rebuild`. Not yet typed for any community.

Taken by the run (S10, 2026-12-22):
41. **Which payout a refund is in (L10).** Once Stripe's list of a payout is read, its refund items name the refunds inside it (often a later payout than the payment's). Before that, the refunds of its own payments up to its arrival day count. The shares must still add to the payout's amount, or it stays a listed gap. Taken by the run.
42. **Where a direct payment landed (G4)** is read from its own record first: its bank row, its deposit, the notice it answered. The `receives_payments` setting is never read. A deposit (L6) leaves out direct payments, which L7 already put in the bank. An account that is hidden is a gap, not a move. Taken by the run.
43. **Open: a direct payment with no record of where it landed** falls back to its charges' pay-to, then Operating's first bank account (G4), and both are settings read today. Changing a pay-to's bank account, or adding a bank account that sorts first, would still move such payments (as a correction dated that day). Should the payment keep the account it was first posted to? **Decided 2026-12-23 (Peter): option A, lock it in.** A direct payment keeps the bank account it was first posted to for good; later setting changes only affect later payments. Needs one stored field (a schema apply, Peter's direct yes in the session) and a one-time fill from today's settings. S12. **Built 2026-12-23 (S12):** `payment_transactions.landed_bank_account`; see the S12 block in §8.
44. **Corrections are dated the edit day, both halves** (L17, L19, L36), also when the rule changes with the edit (a charge's type, a payment's method). Two exceptions, from the spec: Stripe's late fee is dated the payment's date (G10), and the opening entry keeps the books start date (L28). A source that comes back after it was reversed posts on its own date, or on the edit day when that is before the reversal. Taken by the run.
45. **The rebuild keeps corrections** (spec §8 item 3, reworded). It used to write every source again on its original date, which moved the correction into months already reported. It now leaves a source alone when what stands equals what derives, and writes again only what differs or was booked the old way (reversed today, posted again on the original day). Taken by the run.
46. **A correction to a signed-off month** dates both the reversal and the new entry the first day of the earliest open month, both naming the month they correct (spec-month-close §3.2, added), not the edit day. A void or a return with no new entry is dated the day it happens (G7). A second correction of the same source finds its entry in an open month, so it is dated its own edit day. Taken by the run.
47. **A typed balance with no bank row at all** (no feed, no uploaded statement): only a line from the last 7 days of the month counts as on the way; older lines are not waited for, so the gap shows as one plain difference (walk finding 2). The spec is silent on this case. A typed $0 over books that hold money no longer "agrees". Taken by the run; a noted item still counts as explained.
48. **Journal numbers come from every entry of the community in the month**, not from the entries in the file, so a late entry or the QuickBooks file leaving the closing entry out never renumbers the others (no stored number, so no schema change). Months that are still open can renumber if an entry is added dated earlier in them; a signed-off month cannot change.
49. **Seats with a right over the books** (an accountant, a manager checking months) reach Finances, Statements and Year End through a nav need `booksGrant` on the role context; a seat with no money page lands on the month line, Statements and Year End. A year-end change waiting for a holder of "Approve year-end entries" says so, and where to give it (the defaults do not give it to the president; not changed).
50. **The president does not approve year-end changes by default** (walk #10; S11). Spec month-close §7.3 and call 13 give every board member, the president included, only "See the books" and "Sign off a month"; "Approve year-end entries" belongs to the Treasurer and an accountant. The defaults stay. A change waiting on that right now says so on the Year End screen: "By default that is the Treasurer or an accountant, not the president. The board can give it to another person in Who Can See the Books." A board that wants the president to approve gives the grant on that screen.

## 8. Progress

S14 (2026-12-23, browser walk; **stopped early, mostly not walked**). Peter said yes in the session to signing the pane in as the test users, but auto mode refused to load the passwords from `.env.test-books` into the pane (a helper that served them to the page was blocked as sensitive-information leakage), so I did not work around it. Ledgers rebuilt first: `FUND_LEDGER=1 pnpm ledger:rebuild` on both communities, 0 to write (small 245 derived and stored; large 562 derived, 565 stored). Dev server: an existing one (pid 64737, `FUND_LEDGER=1`, port 3000, listening on IPv6 only) was reused; tenant pages are at `http://localhost:3000/<slug>/...`, not 127.0.0.1. **Walked, owner (large; the pane was already signed in as test-owner@books-test-large), phone 375px in dark:** Finances (money in $175,600, out $97,201, net +$78,399, by-month chart, where it went, this year and last, where it came from: fine, no accounting word); Year End, Who Can See the Books and Statements each refuse in plain words. **Re-looked at S13's findings:** (1) "Try again" button on refusal pages: confirmed on all three owner refusals; trying again cannot change the answer. Listed, minor. (4) the grey "Unauthorized" pill: it is the Nuxt DevTools dock (`devframes-dock-embedded`) echoing the owner's 403 on `GET /api/org/money/ledger-statements?probe=1` (the page catches that 403 on purpose); it shows with no user switching, is dev-only, not an app bug. Closed. (2) admin without a grant has no Year End or month line: not re-walked (needs the admin sign-in). Also seen: `/books-test-large/finances/year` is a 404 whose error page ignores dark mode (light page under dark emulation); the real route is `/finances/year-end`. **Not covered (needs sign-ins as the other roles):** separation of duties on screen, adjusting entries and approval, transfers, year close, lock notice, Recent changes, phone and dark for the treasurer and every other role, small community. No code changed, no fixes, no commits other than this note. **To finish:** Peter signs the pane in himself as each role (or lets a session read `.env.test-books` into the pane), then S14 resumes with the list above.

S13 (2026-12-23, review; local main, nothing pushed). Part 1 (routes) ran first; the browser could not be signed in until Peter said yes in the session (auto mode had refused handing the test passwords to the pane), so part 2 (screens) came after. **Part 2, in-app browser, dev server `FUND_LEDGER=1`, own sign-in per role (login by `/api/auth/login`, pages read as text from the same page):** the four finance pages (Finances, Year End, Who Can See the Books, Statements) for all 8 roles on books-test-large, and for board, adviser and owner on books-test-small (accountant, treasurer, president, manager, admin on small were walked by S9 and S10 and not repeated). Screens looked at: large treasurer, light desktop (Finances, the February "agree it with the bank" sheet) and phone 375px in dark; large owner phone in dark. **What the pages showed:** treasurer, board, president: all four pages; Year End shows "2 year-end adjustments are waiting for approval" and "1 of 12 months signed off". Manager and accountant: Finances is the month line plus Statements and Year End links; Year End and Statements open; Who Can See the Books refuses ("This isn't available. Only an admin or a board member can change who can see the books."). Adviser (large and small): Finances shows the owner view, no Statements or Year End links, but both pages open by address (the grants allow it). Owner (both): Finances shows money in, out and net only; Year End, Who Can See the Books and Statements each refuse in plain words. Admin: Finances, Statements and Who Can See the Books open; Year End refuses with "You do not have a part in checking the books." Small board: Year End and Statements open. **Page findings, listed, none blocking:** (1) a refusal page offers a "Try again" button (admin on Year End; owner, manager, accountant, adviser on the pages above): trying again cannot change the answer; (2) an admin who holds no oversight grant sees Statements and Who Can See the Books but not Year End, and no month line (by design today: grants; say so on the page if Peter wants admins in); (3) the large community shows "February to November are not checked yet" and the February sheet lists January's bills as "has not reached the bank" (the seed has no bank feed; walk #2, call 47); (4) a grey "Unauthorized" pill showed on the phone screens after I switched users many times in one page; the console held 401 and 403 from my own sign-out and sign-in (iframes loading after a logout), so I took it as my churn, not verified in a clean session. **Not covered:** the lock notice on a date in a signed-off month; the separation-of-duties flow on screen (check by one person, sign-off by another; author and approver of an adjusting entry) beyond the route refusals below; adjusting entries and transfers; the year close; dark and phone for the treasurer on the other pages, the owner's other pages, and every other role; small-community phone and dark; the Recent changes list on Who Can See the Books was not read (page text cut at 700 characters).

**Part 1 (routes).** **Role x route (large; small is identical, checked)** — 200 = answered, 403 = refused in plain words, 404 = "Nothing to show":

| Role | month line | month check | oversight (books access) | year end | pack | journal | statements | check/sign-off write |
|---|---|---|---|---|---|---|---|---|
| admin | 404 (no grant; page shows nothing) | 200 | 200 | 403 "You do not have a part in checking the books." | 200 | 200 | 200 | 403 check (no grant), sign-off now 403 |
| treasurer | 200 | 200 | 200 | 200 | 200 | 200 | 200 | check may; sign-off "a second person" |
| board | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 403 check; sign-off needs a checked month |
| president | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 403 check |
| manager (billing) | 200 | 200 | 403 "Only an admin or a board member can change who can see the books." | 200 | 200 | 200 | 200 | may check; sign-off now 403 |
| accountant | 200 | 200 | 403 same | 200 | 200 | 200 | 200 | 403 check; sign-off now 403 |
| adviser | 200 | 200 | 403 same | 200 | 200 | 200 | 200 | 403 check; sign-off now 403 |
| owner | 404 | 403 "The month check is for people who can see the books." | 403 | 403 | 403 "The year-end pack is for people who can see the books." | 403 | 403 "Statements are for people who can see the books." | 403 |

Pass on every cell: nothing leaks to the owner; every refusal reads in plain words. The owner can read the Community Ledger event feed (`/api/org/ledger`, owners tier, empty here); that is by design (visibility.ts), not the books.

**Call 43, large:** recorded one $100 Zelle payment (Owner Unit108, Dec 23) as the treasurer; the app stored `landed_bank_account` = Operating checking. Changed "receives payments" to Reserve savings as the admin; `pnpm ledger:rebuild` wrote 0 and the stored account stayed Operating checking, so the payment did not move. Setting put back to Operating checking. The payment stays in the test community. `check:books` balances on both communities (R-L1 to R-L10 pass; small 245 entries, large 562 derived, 565 stored, 0 to write).

**Fixed:** sign-off by someone without the right (owner, adviser, accountant, manager, admin) said "This month no longer agrees with the bank" before it said they lacked the right (the S9 #15 text, still live); the rights check now comes first (350a2c86, test in `tests/server/month-close.test.ts`). **Checks:** `pnpm vitest run tests/shared/ledger tests/server` 7734 tests pass; typecheck exits 0; the commit's lint and audits passed.

**Left, still to do on screen:** the Recent changes list; the separation-of-duties flow on screen (check by one person, sign off by another; adjusting entry author is not its approver); the lock notice on a date in a signed-off month; the owner and adviser views on a phone. Also not tried at all: adjusting entries and transfers by route (the year routes need a body shape I did not build), and the year close.

S12 (2026-12-23, call 43; local main, nothing pushed). **Built:** one field, `payment_transactions.landed_bank_account` (uuid, nullable, relation to `bank_accounts`, on delete SET NULL; applied on Peter's direct yes in the S12 session; script `scripts/add-payment-landed-bank-account.ts`, dry run `docs/notes/call-43-landed-bank-dry-run.txt`). G4 order is now: the bank row it came from, its deposit's account, **the stored account**, the notice's pay-to, its charges' pay-to, Operating's first account. `derive` reports `landedStore` (payments whose stored account is missing or differs, never one that is a gap); `postLedger` and `ledger:rebuild` save it after posting (`saveLandedBanks`). A deliberate correction (a bank row or deposit that says where it really went) beats the stored account, posts as a normal reversal and repost, and the new account is saved. Backfill `scripts/backfill-payment-landed-bank.ts --org <slug> [--apply]` (test communities only). **Not exercised on real rows:** books-test-small and books-test-large hold only check payments (88 and 240), so the backfill found 0 to fill; the behavior is covered by tests (shared derive, and the writer end to end with a fake Directus). **Checks:** vitest ledger and server pass (one unrelated phone-webhooks test failed once in the full run and passed alone); typecheck 0; eslint clean; rebuild on both communities writes nothing; `check:books` balances on both. `core/types/directus.ts` keeps the `source_key` comment.

S11 (2026-12-23, small items; local main, nothing pushed). **Fixed, each with a test:** walk #3 the "to look at" text names the bill or payment, amount and who ("Bill from Acme (Mowing), −$450.00, from Oct 1, 2026, has not reached the bank") 0ecfd107; walk #4 an old on-the-way item has a note field and "Keep as Explained" on the sheet (the route already stored it; no schema), and kept items are listed 9eeabc0e; walk #10 spec §7.3 says the president gets only "See the books" and "Sign off a month", so the defaults stay and the screen says who holds "Approve year-end entries" (call 50) 7673b933; walk #12 pack cover dollars with commas, "1 entry", the tax return day worked out from "15th day of the 4th month" (the 718 "no later than" date is left for counsel) 8d45141b; walk #13/#14 the month line no longer says a checked month is "not checked yet", and a board member who can sign off is told it waits for them d96938d8; walk #9 second half: `lockNotice` is wired through `useLockNotice` under "Paid on" (PaySheet) and "Due date" (ChargeForm) f4c5be3c; (k) spec reworded, `effective_to` is exclusive 1ff85e86. **Not changed, why:** walk #11 the seed already finds its bank accounts by `external_id`; the duplicate was a stale row from its first run, deleted on S9 (no code to fix). **Left, listed:** call 43 (Peter's decision, untouched); (h) rebuild after a correction into a signed-off month; (i) year-to-date and transfers or 3200; (j) `ledger_years.tier_rule` is never written (needs the rule row at close; larger than a small fix); (l) seed `no_reserves_statement` wording, counsel; (m) cash report transfers, reserve schedule note 4100-4150, pack check 09 omits loans (they are listed in the file and post to a loan account, not 3100), cover accruals line lacks the board entry date; (n) `hidePrivate` unused (nothing leaks); (o) nothing to fix. Lock notice is on two forms only (expense paid date, charge due date); other date fields (bank row record, transfers) still book as corrections without a warning. S12 re-walk of the large community and every role is next. **Checks:** `pnpm vitest run tests/shared/ledger tests/server` 462 files, 7727 tests pass (includes finance-off route tests); typecheck exits 0; eslint clean on touched files; `pnpm ledger:rebuild` then `pnpm check:books` pass R-L1 to R-L10 on books-test-small and books-test-large. Not walked in the browser.

S10 fix round (2026-12-22). **Fixed, each with a test:** (a) corrections dated the edit day, both halves, and the rebuild keeps them 7ec75f02; (b) payouts count refunds 6725a7ac; (c) G4 posts to the bank a payment landed in 0d0af86c; (d) G9 for money named after its due day, once 6a0241eb; walk #9 a re-tag after sign-off lands both halves on the first open day 7039d792, 890f233e; walk #2 a typed $0 no longer agrees, and a typed balance can be changed before sign-off (call 47); walk #5 the year route's 500 (`payment_expenses.expense_date`), plus a test that checks every field the close loaders ask for; (e) pack checks 01, 04, 05 compare two sources; (f) journal numbers (call 48); (g) grant changes: the rows already hold who and when (call 37), and the books-access page now shows a "Recent changes" history; walk #6 the Year End screen (`/finances/year-end`: unpaid bills with the app's finds and a form, year-end changes typed or loaded from a file, approvals, close), linked from the unpaid-bills guide; walk #15 manager and accountant seats reach Finances, Statements and Year End (call 49); walk #13 minus signs. **Re-walked 2026-12-22** (books-test-small, in-app browser, own sign-ins): accountant (Finances landing, Year End, Statements; light desktop), treasurer (Year End; phone; typed a year-end change, it waited), president (dark desktop: the waiting change says who can approve it), manager (Statements). check:books passes R-L1 to R-L10 on both test communities (large needed its January lines pointed at Operating checking again: the seed's duplicate-bank clean-up had nulled them; test data only). **Left, listed:** call 43; walk #3 (the "to look at" text still names an entry by date only), #4 the "on the way" note has no field, #10 defaults do not let the president approve a year-end change (message added; the defaults are spec §7.3), #11 and #12 minor; walk #14; the larger-community and phone/dark re-walks of every role were not repeated (small community, accountant/treasurer/president/manager only); no lock warning form (#9's second half: `lockNotice` still has no caller); (h) to (o) as listed below stay acceptable for launch. The year-end walk left one waiting change in books-test-small ("Insurance paid ahead (walk)", $500, Dec 31 2026).

S9 (R.2, R.3, R.4, 2026-12-22): R.2 seed `pnpm seed:books-test` (books-test-small: Chapter 720, 8 units, about $35k a year; books-test-large: Chapter 718, 20 units, about $176k; sign-ins in gitignored `.env.test-books`, shape in `.env.test-books.example`), both pass `pnpm check:books` and rebuild; full suite once: 2 failures from this plan's work (typeless month-check buttons, nav gate baseline for the two new Finances pages) fixed, then 7999 related tests and typecheck clean; no pre-existing failure appeared (rule 23 passes on these seeds, which hold no uploaded statement rows). R.4 guides 7d00c4c2. R.3 walks: see the walk list below; #11 (duplicate bank account) was a stale row from the seed's first run, deleted in both test communities (ledger not rebuilt after; run `pnpm ledger:rebuild --org <slug>` before the next walk). Seed commits abe33099, 4912910d, dc72d500.

### R.3 walk list (S9)

Walked 2026-12-22 on the dev server with FUND_LEDGER=1, at http://127.0.0.1:3000 (own cookie jar), signed in as each test user from `.env.test-books`. L = light desktop, D = dark, P = phone 375px. ✓ = walked and fine; ✗n = finding n; – = not walked (reason under the table). Routes with no screen were walked with `fetch()` from the signed-in page.

| Role | Community | L | D | P | Result |
|---|---|---|---|---|---|
| admin | large | ✓ Finances, statements, books access, Settings > law | ✓ statements, books access | ✓ statements, books access | ✓ after fix 1 (✗1 fixed, ✗11) |
| admin | small | ✓ statements (cash tier), Settings > law | ✓ Finances | ✓ Finances | ✓ (✗1 fixed) |
| treasurer | large | ✓ line, sheet, typed balance, mark Jan checked, unpaid bills (1 bill), adjusting entry | ✓ sheet | ✓ sheet | ✗2 ✗3 ✗4 ✗5 ✗6 ✗12 ✗13 (✗7 fixed) |
| treasurer | small | ✓ line; unpaid bills "none" (route) | – | – | ✗2 ✗5 |
| president | large | ✓ sign off January, lock, approve unpaid bills, pack, journal | – | – | ✗8 (fixed) ✗9 ✗10 ✗12 |
| board | large | ✓ line, sheet (no check buttons), statements | ✓ sheet | ✓ sheet | ✓ (✗14) |
| manager | large | ✗ Finances redirects to Documents | – | – | ✗15 |
| accountant | large | ✗ Finances and Statements redirect to Documents; pack, journal, statements by route | – | – | ✗15 ✗12; privacy ✓ |
| adviser | large | ✓ Finances (owner view), Statements; check/type/sign refused 403 | ✓ | ✓ | ✓ |
| adviser | small | ✓ Finances; pack has no email or phone; oversight and directory 403 | – | – | ✓ |
| owner | large | ✓ Home, Finances, Payments, Posted reports: no accounting word; /finances/statements and /finances/books-access refuse; ledger routes 403 (line 404) | – | – | ✓ |
| owner | small | ✓ Finances: no accounting word; every ledger route 403 (line 404) | ✓ | ✓ | ✓ |

Not walked: small president, board, manager and accountant (time; the large community covered each path); president, manager and accountant in dark and phone (manager and accountant have no screen, ✗15). Covered at least once: treasurer path, month check, sign-off by a second person, unpaid-bills step (bill and "none"), statements in both tiers, pack, journal file.

Downloads (president, large): `books-test-large-year-end-pack-2026-DRAFT.zip`, 53,753 bytes, 16 files (00-cover.txt to 16-books-check.txt, no 08). The cover starts "DRAFT — the year is not closed", names Compiled financial statements (s. 718.111(13)), the board's unpaid bills ($450, approved by a second person, "No accountant reviewed these books"), and says every tie and every R-L rule passed. Journal files: `journal-2026.csv` (90 KB, QuickBooks columns), `journal-2026-01.csv` (7.5 KB), `journal-2026-01-full.csv` (17 KB); not marked draft. No email or phone in any pack file (accountant, small adviser). `FUND_LEDGER=1 pnpm check:books --org books-test-large` after the walk: R-L1 to R-L10 and rules 1 to 28 pass.

Findings:
1. admin, Statements (both): "No reporting rules for this state yet": the seed set `regime` but not `governing_law`, so no tier and no reminders. Fixed in the seed (954bf501); set on both test communities through Settings > Organization > law. Minor.
2. treasurer, month sheet (both): **with no bank feed every entry stays "on its way to the bank"** (call 30: only bank rows mark an entry as at the bank), so the true statement balance never agrees. Large January: books $35,000, typed $35,000 → "Your books are $35,000.00 less than the bank, and no row explains it"; typed $0 → "Agrees" for every account (books $60,000 reserve, bank $0), and the month was checked and signed off on $0 balances (file 07 of the pack shows it). Listed. **Blocks launch.**
3. treasurer, month sheet: the one suggestion for the gap in 2 is "Check the opening balance, or a row recorded twice", which is wrong for that cause. Listed (falls with 2). Should fix.
4. treasurer, month sheet: once a balance is typed the field disappears; a mistyped balance cannot be changed on screen (the route accepts a new one). The "on the way" note the route supports has no field either. Listed. Should fix.
5. treasurer, year end (both): `GET /api/org/ledger/year` fails with 500: `loadYearView` reads `payment_expenses.date`, which does not exist (`expense_date`), `core/server/utils/year-close.ts:143`. So the year view, its unpaid-bill suggestions and **year close** (which calls it) cannot run. Listed. **Blocks launch** (year end).
6. treasurer, year end: no screen exists for the unpaid-bills step, adjusting entries, approvals or year close (routes only; no page calls `/api/org/ledger/year*`), yet the guide says "the treasurer answers the unpaid bills step". Walked by route: one bill ($450 utilities) waited for approval; "none" recorded at once on small. Listed. **Blocks launch** (year end).
7. treasurer, month sheet: the checker was offered "Sign Off January" (the route refused: "You checked January, so a second person has to sign it off."). Fixed 0b8325d2: GET returns `youChecked`; the sheet says "You checked January, so a second person signs it off." Should fix → fixed.
8. president, month sheet: after sign-off the line moved to February while the sheet stayed open, showing January's figures titled February and "February is signed off". Fixed 3d8e7779 (sheet reloads on a new period). Should fix → fixed.
9. president, lock: no form warns before saving into a signed-off month (`lockNotice` and `/month/locked` have no caller). Re-tagging the paid January management fee after sign-off: January's entry stayed (locked ✓), the new posting is dated 2026-02-01, but its reversal is dated 2026-12-22 with an empty Source, so February to December carry the bill twice until today (R.1 finding (a), seen live). Listed. **Blocks launch** (with R.1 (a)); the missing warning should fix.
10. president, approvals: the treasurer's adjusting entry can never be approved under the default grants. Only the treasurer (its author) and the accountant hold `adjust_approve`, and with two holders the second must be an officer ("With only two people able to approve adjustments, the second must be an officer or board member."); the president lacks the grant ("You do not hold the right to approve year-end adjustments."). The president approved the board's unpaid bills ✓; the accountant's own entry was refused to them ✓. Listed. Should fix (defaults, or say who to ask).
11. admin, large: two active bank accounts both named "Operating checking" (both books-test communities; on large the seed's bills post to one at −$97,201 and payments to the other at $195,500; the balance sheet shows both lines). Seed or opening data. Listed. Should fix.
12. Statements/pack: the 718 reminder says "Give it to owners no later than Jun 29, 2027" (180 days); 720 says Apr 30. Check the 718 deadlines row with counsel. "Tax return: 15th day of the 4th month" gives no date; the cover writes "$190000.00" without commas and "1 entries". Listed. Minor.
13. month sheet: amounts show "-$11,100" with a hyphen and "4 · -$11,100" (statements use "−"); "to look at" items read "An entry, from 2026-01-15, has not reached the bank" without saying which bill or payment; the line says "January to November are not checked yet" while January is checked and waiting for sign-off. Listed. Minor.
14. board, sheet: the board member gets no line that the month waits for them (the line said "February to November are not checked yet"); check/type routes refuse with 403 ✓. Minor (part of 13).
15. manager and accountant (large): /finances and /finances/statements redirect to Documents, so the default checker (manager with the billing grant) and the accountant seat have **no screen**; their routes work (line, check, statements, pack, journal answer 200). The manager's sign-off attempt was refused with "This month no longer agrees with the bank…" instead of a missing-grant message. Listed. **Blocks launch.**

No permission leak found: owners see no accounting word and get 403 (line 404) on every ledger route; advisers and the accountant see name, unit and balance only, and no check or sign-off.

S7 M.1 finish 6b81e63f: S7 added `books_openings.year_to_date` (one nullable json field) to the LIVE Directus and ran the schema apply in its own session. The conductor did not authorise it; S7's commit message says "added on Peter's yes", which the conductor could not verify. Additive, no rows touched; Peter to confirm. S8 (R.1) done: bd7240db, f5a397ed, 7f949dcb, 070d8858, a32a001b; nine fixes with tests (conductor re-ran ledger and finance-off tests on main). Listed as blocking a real community in §8 above: corrected source re-posted on original date not edit day; L10 payouts ignore refunds; G4 uses today's receiving bank; G9 double-counts money named after its due day; pack checks 01, 04, 05 compare a figure with itself or are hardcoded true; journal numbers per file; grant changes not logged.

S8 review (R.1, 2026-12-22). **Fixed** (bd7240db, then two more commits, tests in `tests/server/review-oversight.test.ts` and `tests/shared/ledger/review-r1-year.test.ts`): a group id from the client is checked against the community (`endGroup`, `setGroupMembers`); the month check GET reads the grants, not the board seat; every close route, the journal and the pack make the finance-module check; year-close reversals dated the next year's first day (an L33 dated 11-30 reversed in December and broke the close); rebuild no longer deletes those reversals; an adjusting entry with an unpaired due-to/due-from is refused when typed; the writer no longer reverses the stored entry of a source whose derivation threw (a hidden bank reversed the whole opening entry); the writer now reads `refund_ref` (without it every `fail:` and `dispute:` refund read as a plain refund); G9 skips returned-payment rows and counts credit memos given before the due day; L18 uses `paid_at_bank`. **Not fixed, listed.** *Block a real community (fix before launch):* (a) a corrected source is re-posted on its original date while its reversal is dated today (spec L17/L36/G10 say both on the edit day; May income overstated by the old amount until the rebuild; decide which wins, since a rebuild re-derives on original dates); (b) L10 payouts ignore L11 refunds, so a payout after a refund never posts (`derive-payments.ts:360`: also count refund entries via allocation to transaction); (c) G4 uses today's `receives_payments` bank for Zelle/ACH/wire, not where each payment landed (`landed.ts` unused), so changing that setting moves history; (d) G9 for money named after its due day (L23) is counted twice (`derive.ts` G9 vs `derive-payments.ts:164`); (e) pack checks 01, 04, 05 compare a figure with itself or are hardcoded true (`pack/build.ts:222-247, 312`), so the cover can say "passed" when a tie fails; (f) journal numbers are assigned per file in id order, so a late L37 or the QuickBooks file's omitted closing entry renumber entries (store the number on the entry); (g) grant changes are not logged (spec-month-close §7.1); no event type exists, adding one is a schema or events change. *Acceptable for launch:* (h) rebuild refuses forever after a correction into a signed-off month (no signed-off month exists yet; `--catch-up` unbuilt); (i) year-to-date cannot carry transfers or 3200; (j) `ledger_years.tier_rule` never written, so a closed year's tier follows today's rules rows; (k) `effective_to` spec says inclusive, code exclusive (reword spec, call 28); (l) seed `no_reserves_statement` text is cut with an ellipsis (data fix, counsel); (m) cash report "transfers" counts only cash-moving entries (call 26), reserve schedule note for 4100-4150, pack check 09 omits loans, cover accruals line lacks the board entry date; (n) `hidePrivate` is computed but unused (nothing leaks today); (o) no hardcoded thresholds found outside `jurisdiction_rules`. Calls 25 still holds: L24-L26, L30 owners credit and the platform fee refund stay unwired; none is reachable without bank-row feed data, so they do not block a community that does not use the feed. M.1 year-to-date storage: `docs/notes/fund-ledger-m1-schema.md` and `scripts/add-books-opening-year-to-date.ts` (not run, not applied): needed before 1033 Lenox starts mid-year.

S5 fix round ✓ bf949204 (every listed write site posts after its own write; failures logged, never thrown). Treasurer walk not done (browser signed in as Peter). S7 (Y.2, Y.3, Y.5, M.1): ✓ d6dccfcf (Y.3), 98429b81 (Y.5), b201fb60 (Y.2), 8e2c06db (finance-module check), 840dd293 (M.1 partial); calls 36 to 40. Conductor re-ran on main: 600 ledger and finance-off tests pass. Not done: **M.1 year-to-date storage needs a schema change** (`books_openings.year_to_date`), which waits for Peter's yes in a schema session (S8 writes the exact change to docs/notes/fund-ledger-m1-schema.md). Walks as accountant, adviser owner, president and treasurer not done: no test sign-ins exist for those roles (R.3 to settle). QuickBooks import file is a best fit; one real test import would settle date format and limits. S8 (review) started; model asked was Opus 5.5, the app may not have applied it.

S6 (Y.1, Y.4): ✓ 30b3926a, 89b4dd23 (+ 007d0b63 notes); calls 26 to 29 (26 CPA to confirm). Gap: "report marked received" has no stored field. S5 (C.1 to C.4): ✓ 3f39282f, a2b45be7, ddee4c1e, 7eef0aa0, c334cbac; calls 30 to 35. Conductor re-ran on main: 378 ledger/close tests and 28 statement tests pass. S5 found many write sites never call postLedgerFor (Stripe webhook, payment assign/edit/reverse, interest/fine charges, payout match/sync, fund close-out, opening routes, Plaid sync, settle cron), so the lock and posting held only at the writer; sent back once to wire them. S7 started in parallel (own worktree).

S7 (Y.2, Y.3, Y.5, M.1, run 2): Y.3 b00a5a91 (settings screen "Who can see and check the books", groups, `books_view` on the statements route; defaults written out on first change; 19 tests with the existing grants tests), Y.5 9a1f8c43 (journal file, QuickBooks and full; format note in spec §11; 8 tests), M.1 a7abc199 (year-to-date mapper and a 28-unit, 1 July start test: funds balance, receivable equals owners' balances, paid ahead; 5 tests; **year-to-date storage not built, call 40**), Y.2 (pack route `ledger/pack`, builder `core/shared/ledger/pack/build.ts`, 15 tests; on payments-test the route returns a 16-file zip, DRAFT, with every tie and the ledger's books check passing). Calls 36 to 40. Walked payments-test as admin: settings page and statements page in light, dark and phone; pack, journal and statements routes answered from the signed-in session. Not walked: accountant, adviser owner, president (no such test sign-ins exist; creating accounts is not mine to do); permission rules for them are covered by tests only.

S5 (C.1 to C.4, run 2): C.1 bank check (pure `core/shared/ledger/close/bank-check.ts`, loader `month-check.ts`, route `ledger/month/check.get`), C.2 lock and sign-off (Opus subagent: grants, period state machine, routes type-balance/check/signoff/reopen/locked, lock at `saveDrafts` and the rebuild, 49 tests), C.3 adjusting entries, unpaid-bills step, year close (`year-close.ts`, routes under `ledger/year/`), C.4 the Finances line and sheet. Walked on payments-test as the admin/board member (no check grant) in light, dark and phone; as treasurer by tests only. Write sites that never call `postLedgerFor` (they post at the next call from anywhere): Stripe webhook refunds, returns, disputes, payouts and fee fill-in; payments assign, edit and reverse; interest and fine charges; payout match and sync; fund patch and close-out; opening routes; Plaid sync; settle-cron openings. Full list in the header of `tests/shared/ledger/close-lock-sites.test.ts`.

S6 (Y.1, Y.4): 30b3926a (statements by tier, route, page, PDF; Opus subagent; 21 tests) and 89b4dd23 (reminders from jurisdiction_rules; 7 tests). Calls 26 to 29. Walked payments-test as admin on the statements page, desktop light, dark, phone: renders, tables scroll inside their box. Not built: "report received" date (no field).

S4 fix round done (conductor re-ran the ledger tests on main): 1e3de157, 2312a705 (five gaps, calls 14 to 21; 14, 19, 20 CPA to confirm), b60bb7da, 0977b943 (all derived rules wired; writer reverses stored entries that no longer derive), dbca391b (R-L5 to R-L10 full), df049143 (§7 calls 22 to 25). `pnpm check:books --org payments-test` passes R-L1 to R-L10; rebuild idempotent. Pre-existing failure, not fixed: rule 23 on uploaded statement rows (core/shared/money/past-books-rule.ts:111; title books-check.ts:321). Not wired for lack of feeding rows: L24–L26 (no route writes bank_row_lines on feed rows), L33/L34/L37 (C.3 and Y tracks), L30 credit to owners, L28 under-review or mid-year start, platform fee returned on refund, dispute fee and partial amounts. Plan got wrong: L9 to L32 were not writer work alone; they needed derive-payments, derive-bank, derive-opening groups.

S4 fix round (2026-12-22): 1e3de157 (source_key comment), 2312a705 (five gaps, calls 14 to 21), b60bb7da (derive base), 0977b943 (every wired rule: refunds, credit applied, returns, disputes, payouts, unidentified money, bank rows, loans, opening entry, waivers, plans, corrections, interest taken back, close-out; writer reverses what no longer derives), dbca391b (R-L5 to R-L8, full R-L10). `pnpm check:books --org payments-test`: R-L1 to R-L10 pass, none left out; the only failing rule is the older rule 23 (past-books-rule.ts:111, uploaded statement rows, not caused by the ledger). Calls 22 to 25.

S4 (L.1 to L.4) first report: commits 5b3760a6 (L.1), 911f985f (L.2), 667fc671 (L.3), 7c515a3d (L.4), 8755020b (notes). 200 ledger tests pass on main (conductor re-run). Incomplete: many rules not wired (L9–L13, L15–L17, L19, L22–L32, L35); five spec gaps stop at `SPEC GAP`; R-L6 to R-L8 "Not checked"; R-L10 leaves figures out; check:books fails on older statement-row rules. Sent back once (fix round): wire the rest, resolve the five conflicts by the balanced reading and fix the spec, then S5 and S6 start.

S4 (L.1–L.4, run 2): L.1 5b3760a6 (chart and 37 posting functions, 59 tests; Opus subagent), L.2 911f985f (writer behind FUND_LEDGER=1, derive/diff, `pnpm ledger:rebuild`, hooks at expense pay/patch/delete/void, transfers done/void/sweep/bank match, deposits, charges, assessments, approvals, bank-row expense and deposit, allocations (Stripe and offline payments), billing worker), L.3 667fc671 (trial balance, R-L1 to R-L5 and R-L9), L.4 7c515a3d (R-L10). Derived and posted so far: L1–L3 with G9, L4, L5, L7 with L8, L6, L14, L18, L20, L21. **Not derived yet** (the pure functions exist; their inputs are not wired): L9 credit applied, L10 payouts, L11 refunds, L12 returns, L13 disputes, L15–L17 waivers and corrections (re-derivation reposts L17/L36-type changes), L19, L22 loans, L23 unidentified, L24–L26 bank rows, L27 plans, L28/L29 openings, L30–L32, L35. Spec gaps the subagent stopped at (code throws `SPEC GAP`): L18 vs G3 (call 14), L30 credit fund, L34 closing entry vs the lock, L11/L13 for money held in 2100, L20/L22/L21 off-pattern banks. R-L6 to R-L8 report "Not checked". `pnpm ledger:rebuild --org payments-test` twice gives the same 30 entries; on that community R-L1 to R-L5 and R-L9 pass, R-L10 leaves out dues owed (opening charges) and collected/income (a refund row). `pnpm check:books --org payments-test` still fails on earlier rules about uploaded statement rows, which this work did not touch. `--from` and `--catch-up` on the rebuild are refused (not built).

Run 2 stopped (2026-12-22): the app refused the start of S4 ("start sessions only on the user's own words"; the turn was started by S3's message). Refused: S4. Next: S4, then S5 and S6 together, S7, S8, S9. Restart with the run 2 sentence, skipping S3 (done).

S3 (L.0): ✓ 1eff8ab5 (script, test, dry run, seed data) and d6a818f6 (applied on Peter's yes in the session; types, layout snapshot, export map, your-data page). 167 changes: 11 new collections (7 ledger, 3 oversight, jurisdiction_rules) plus `adjust` and `reopen` on money_approvals.kind; 12 Florida rows seeded; 0 permission rows on the new collections; second dry run finds nothing; no existing rows touched. Plan got wrong: 11 collections not 10; uniqueness by a single `scope_key` column (no composite unique in Directus); export map and your-data page need entries for new collections. Officer titles: hoa_board_members.title via boardTitleToActor (president, vice_president, treasurer, secretary). Open for counsel: the `no_reserves_statement` seed wording is still cut short with "…".

Spec revision for calls 10 to 13 (S1, local main): d1966ce8 (spec-month-close), e0102d5e (spec-fund-ledger). New rule L37 (board's unpaid bills at year end, reversed next January) and C20; `jurisdiction_rules` collection with 12 Florida 718/720 rows (all "confirm with counsel", effective_from 2025-07-01 is S1's reading of HB 913); five grants (books_view, month_check, month_signoff, adjust_approve, transfer_approve) with collections oversight_groups, oversight_group_members, oversight_grants. Defaults: every board member view and sign-off; treasurer check and sign-off, never both in one month. Unpaid-bills step offered even when an accountant exists, with a warning. Rules version stays 1. Open for S3/Y.3: where officer titles live for "the second must be an officer" (permissions.ts has board_president and others). Shared page regenerated, same link.

Run 1 (2026-12-22), local main, nothing pushed.

| Session | Package | Commit | Result |
|---|---|---|---|
| S2 | F.1 | 2d0d5c86 | ✓ wizard and settings offer A and D unless QUICKBOOKS_PUSH=1; 3 test files pass, eslint clean |
| S2 | F.2 | b2fe7057 | ✓ status lines in plan-payment-options, plan-funds-and-ar §0, ROADMAP, VISION, spec-quickbooks, spec-quickbooks-push |
| S1 | 0.1 | 8578e244 | ✓ `docs/notes/fund-ledger-survey.md`, 226 write sites (11 added for createAs/createManyAs) |
| S1 | L.S | 9860239b | ✓ `docs/spec-fund-ledger.md`; posting table §4, rules L1 to L36, 42 accounts, 43 examples checked to sum to zero per fund |
| S1 | C.S | 9daa9daf | ✓ `docs/spec-month-close.md`; adds a cash flow statement (Rule 61B-22.006) |
| S1 | 0.2 | 27de0148 | ✓ `docs/notes/fund-ledger-cpa-questions.md` |

S2 extra, dd9f0beb: "superseded 2026-12-22" notes on plan-1033-finance-migration, plan-payments-easy, spec-payments-desk (closes the earlier leftover). F.1 added public runtimeConfig `quickbooksPush` + `useQuickbooksPush()` in core/nuxt.config.ts. Follow-up 270b746f: guides and hints that fit only setups B/C now need ctx.quickbooksPush (core/shared/guides/select.ts); guide tests pass (22), eslint clean. Nothing left from S2.
S1 additions for gate A: G9 (payment before due day held as paid ahead until the charge falls due); G10 (late Stripe fees post as a separate line). 19 rules marked "CPA to confirm": C1 to C12 in spec-fund-ledger §12, C13 to C19 in spec-month-close §12.
S1 suggestions for open calls: O1 treasurer, billing-grant manager or accountant checks; a different board member signs off (warning, not block, if the signer paid bills that month); two people may reopen until year closes. O2 send the sheet to a Florida association CPA by gate A. O3/O4 get 1033 Lenox revenue, stories and fiscal year from old books; mid-year start uses L28. O5 until the CPA answers, 720 communities at $150,000 or more get accrual statements as condominiums (C17).
