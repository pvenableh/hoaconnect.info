# Plan — Bring in bank history: the Chase files for 1033 Lenox, done the way a user would

Status: **all three runs done, 2026-12-29.** Open: nothing from this plan's findings. Conductor prompt: `docs/prompts/bank-history-import-conductor.md`.

Behind this plan (a session reads only the part its row names):
- `docs/spec-past-books.md` — Past Years: upload, the balance proof, what a row is, one source per year, sharing.
- `docs/spec-bank-learner.md` — how a bank row gets a suggested unit, vendor and category.
- `docs/plan-1033-finance-migration.md` — what already came over from the old 1033 system (reports and listings, no rows).
- The files, outside the repo: `/Users/peterhoffman/Projects/1033/Financials/Chase/` (three `.csv`, three `.qbo`).

## 1. The goal

Two results from one piece of work:

1. **1033 Lenox has its bank history in HOA Connect**: every line of the three Chase accounts for 2025 and 2026, each one saying what it was — which unit paid, which vendor was paid, which category and fund, or a transfer between the community's own accounts.
2. **Any treasurer can do the same without help.** The import goes through the product's own screens (Admin → Past Years → upload), not a one-off script. Wherever a treasurer would get stuck, the product is fixed, and the fix ships for every community.

A script that writes rows straight into Directus is out of scope. If the screens cannot do something, that is a finding, and the answer is a product change.

Done means: a person with the three files and no instructions beyond the on-screen words gets all three accounts in, proven against the bank's balances, with at least 90% of rows labelled by accepting suggestions in bulk, in under an hour.

## 2. Where things stand

**The files** (checked 2026-12-29):

| Account | Rows | From | To | Mostly |
|---|---|---|---|---|
| Checking …5129 | 920 | 2024-12-30 | 2026-12-29 | Zelle from owners, check deposits, utilities and vendors, transfers out to the other two |
| Money market …5872 | 246 | 2024-12-31 | 2026-12-08 | transfers in from 5129, check deposits, loan and contractor payments, wires |
| Money market …7011 | 57 | 2024-12-31 | 2026-11-30 | transfers in from 5129, interest |

- Columns: `Details, Posting Date, Description, Amount, Type, Balance, Check or Slip #`. Newest first. Amount is signed.
- Every running balance chains with no gap in all three files.
- 5129's two newest rows (2026-12-29) are pending and have a blank balance.
- Each file has a few rows from the last two days of 2024.
- About 300 rows are transfers between the three accounts; they pair up exactly (109 from 5129 to 5872, 23 from 5129 to 7011, 15 back from 5872, and two single ones).
- A fourth account, …8053, appears twice (transfers into 5872, $3,413 in all). There is no file for it.
- About 140 distinct payees. Roughly 30 are companies paid again and again (waste, power, gas, insurance, elevator, cleaning, laundry, engineering). Roughly 40 are people paying by Zelle.
- **106 check deposits ($236,000) carry no name.** "REMOTE ONLINE DEPOSIT" is all the bank says. Who paid cannot come from these files.
- Chase gives 24 months, which is why the files start where they do.

**The product** (from a read of the code, not yet tried with these files):

- Past Years already takes a CSV or OFX bank file, asks which column is which, proves the rows add up to the closing balance, skips rows already there, and keeps the rows out of the live books. Nothing it does sends email, creates a payment, or posts to the ledger.
- Each row is then given lines (`bank_row_lines`): owner payment with a unit, expense with a vendor and category, transfer, interest, fee, and so on. Suggestions come from member names, payee memory and the vendor pack.
- A year takes one source. If 2025 or 2026 already has typed monthly totals for 1033, the upload is refused until they are removed.
- A file with any row on or after the community's books start date is refused whole. 1033's target start is 2027-04-01, so these files pass, and January to March 2027 will need one more download in April.
- Known gaps before the first try: no Chase preset; a blank balance on the newest rows stops the balance check early; check number and the bank's type column have nowhere to go; `.qbo` is OFX inside but may not be accepted by name.

**1033 Lenox in HOA Connect:** not live, finance not in use, three funds (Operating, Reserve, 40-Year Special Assessment), only 2 vendors (16 old payees were never brought over), and the old system's 2025 and January to May 2026 transactions exist as board-only listings with categories. Those listings are the best source for who paid by check.

**Rules that hold throughout:**
- Nothing emails 1033 Lenox's members. No session uses the record-payment screens, the money import, or "share this year with owners" for 1033.
- Nothing reads or writes 605 Lincoln's rows.
- The Chase files, and any table that names owners, stay in `/Users/peterhoffman/Projects/1033/Financials/Chase/work/`. They are never copied into the repo. Tests use made-up fixtures in the Chase layout.
- The AI payee classifier stays off for the trial and for 1033 (it spends credits and sends payee names out).

## 3. The product

What a treasurer should meet, start to finish. Parts marked *expected* are guesses until the trial (S2) confirms them; gate A cuts what the trial shows is not needed and adds what it finds.

1. **Pick the file.** Drop a bank download. CSV, OFX, QFX and QBO are all taken. *Expected.*
2. **The bank is recognised.** A Chase file needs no column questions: the header row names the layout. Other known layouts can follow the same way. An unknown layout still gets the column picker. *Expected.*
3. **Pending rows.** Rows the bank has not finished (blank balance at the top) are left out, and the screen says so in a sentence: "2 rows are still pending at the bank and were left out. They will come in with your next download." The closing balance is read from the newest finished row; nothing is typed. *Expected.*
4. **Which account, which fund.** The file name's last four digits are offered as the account. The treasurer picks the fund once per account.
5. **The proof.** "920 rows. They add up to the bank's closing balance." Or the one place they do not.
6. **Stray days.** A file that reaches a few days into an earlier year offers "Start from 1 January 2025" instead of opening a nearly empty 2024. *Expected.*
7. **Transfers find each other.** Once two of the community's accounts are in, a transfer out of one and into the other on the same day for the same amount is paired without asking. A transfer to an account that is not in is listed: "2 transfers came from an account ending 8053. Add that account, or mark it as not ours." *Expected.*
8. **Label by payee, not by row.** The worksheet groups rows by who they are with: "Waste Management, 44 rows, $11,928". One answer labels all of them and is remembered. A company that is not yet a vendor is added from the same line. *Expected: grouping and add-a-vendor-here.*
9. **Owners by name.** A Zelle from a name that matches an owner or resident of one unit is suggested for that unit. A name that matches nobody (a relative, a company that owns the unit) is asked once and remembered for that unit.
10. **Deposits with no name.** A check deposit can be split across several units. Unlabelled deposits stay in a short "still to explain" list; they never block the rest.
11. **Coming back.** A later download that overlaps says "310 of these rows are already here" and adds only the new ones.
12. **Nothing lost.** The check or slip number and the bank's own type are kept on the row's note, and the original file stays attached to the upload. No new fields.
13. **A guide page**: "Bring in your bank history" — where the download is in Chase, that banks give about two years, and that older years can come from PDF statements.

Left out on purpose: reconciliation views, budget comparison, any new chart. Past Years' existing summary is the only report. Turning history into opening balances or owner credits is the existing "into the books" step and is not part of this plan.

## 4. Packages

O = Opus, S = Sonnet, H = Haiku. Never Fable.

| # | Package | Model | Done when |
|---|---|---|---|
| A.1 | Live facts for 1033, read only: books start date, Past Years rows and their source for 2024 to 2026, bank accounts, funds, vendors, units with owners and residents by date. Written to `work/facts-1033.md` | H | The file exists; nothing was written to Directus |
| A.2 | Answer sheet: one row per payee in the three files (count, total, direction) with the proposed kind, unit or vendor, category, fund, and why. Uses A.1 and the old system's listings. Transfers listed as pairs. Check deposits matched to the old listings where date and amount agree. Written to `work/answer-sheet.csv` | S | Every payee has a row; unmatched ones say "ask Peter" |
| B.1 | The trial. On a test community, signed in as its test admin on the local dev server, upload the three real `.csv` files through Past Years exactly as a treasurer would, then the `.qbo` of one account on top, then label as far as the screens allow. Time it. Write every stop, confusing word, missing control and wrong suggestion into §8 as findings F1, F2, … with a screenshot path and a severity (blocks / slows / polish). Remove the uploads at the end | S | §8 has the findings and the timings; the test community has no Chase rows left |
| B.2 | Score the product's suggestions against the answer sheet: how many payees got the right unit, vendor and category untouched | S | One table in §8 |
| C.1 | Spec the fixes gate A keeps: `docs/spec-bank-history-import.md`, by finding number, with the words on screen | O | Each kept finding has a section a builder can follow |
| D.1 | Recognise the bank: Chase layout preset from the header row; `.qbo` and `.qfx` accepted; made-up Chase fixture and tests | S | A Chase file previews with no column questions |
| D.2 | Pending rows left out and said so; closing balance from the newest finished row; stray days of an earlier year offered as "start from 1 January"; Past Years says which level turns it on (F21) | S | The 5129 fixture proves with no typing |
| D.3 | Check or slip number and bank type kept on the row's note; the account's fund used when none is chosen (F4, F12); clearing a label and removing a statement or an account (F5, F17) | S | Seen on a row after upload; a group confirms with nothing labelled before; a cleared statement can be removed |
| E.1 | Transfers between the community's own accounts paired on upload and labelled with one press (C10); transfers to an unknown account listed with the two choices | S | The three fixtures leave no unpaired transfer except the unknown account's |
| E.2 | Worksheet grouped by payee; one answer labels the group and is remembered; add a vendor from the line | S | 44 rows labelled in one action on the fixture |
| E.3 | Owner names: Zelle sender matched to a unit's people by date; unknown sender asked once and remembered for the unit | S | Fixture senders land on the right units |
| E.4 | Split one deposit across units; "still to explain" list | S | A deposit split three ways adds up and saves |
| F.1 | Review D and E against the spec; then repeat the trial (B.1) on the test community and fill the same timings and score | O | §8 shows before and after; blockers are zero |
| G.1 ✓ | The real import into 1033 Lenox, through the screens, with Peter signed in. Order: 5129, 5872, 7011. Label by payee from the answer sheet Peter approved. Stops for Peter's yes before the first upload | S | Three accounts in; each closing balance equals the file's; counts in §8 |
| G.2 ✓ | Check: rows per account and year, totals by kind, the "still to explain" list, one unit's history read on screen. Guide page "Bring in your bank history". Full suite and typecheck, once | S | §8 filled; suite and typecheck clean |

Run 1 (2026-12-29): A.1, A.2, B.1 and B.2 ✓. See §8. Gate A passed. Run 2: C.1 ✓; the spec's §0 says which package builds each finding. D.1 ✓ (d1530854), D.2 ✓ (5b283b8b), D.3 ✓ (dfa288cb). E.1 ✓ (97c4d28e), E.2 ✓ (b6d170c5, ad2a7f36). E.3 ✓ (d8f9d959), E.4 ✓ (2828edca). F.1 ✓: no blockers; new findings F22 to F29, of which F23 should be fixed before G.1. F.1 ✓ (f2ca012f), F22 to F28 fixed (b761aad5), F29 open. Year parts YP.1 to YP.7 ✓ (de226204). Run 3: G.1 ✓ and G.2 ✓ (§8 S8); F30 to F33 fixed.

## 5. Sessions

One fresh nested session per row. A session reads this plan's §1 to §3, its rows in §4, §6 and §7, and the spec section its rows name.

| Session | Packages | Model | Starts when | Peter needed |
|---|---|---|---|---|
| S1 | A.1 (to a Haiku subagent), A.2 | Sonnet | run 1 begins | no |
| S2 | B.1, B.2 | Sonnet | run 1 begins, alongside S1 (B.2 waits for A.2) | no |
| — | **Gate A**: Peter reads the findings and the answer sheet, answers §7 | | | yes |
| S3 | C.1 | Opus | run 2 begins | no |
| S4 | D.1, D.2, D.3 | Sonnet | S3 is in | no |
| S5 | E.1, E.2 | Sonnet | S4 is merged | no |
| S6 | E.3, E.4 | Sonnet | S5 is merged (C20) | no |
| S7 | F.1 | Opus | S6 is merged | no |
| — | **Gate B**: Peter signs in to 1033 Lenox in the browser pane | | | yes |
| S8 | G.1, G.2 | Sonnet | run 3 begins | yes, in that session |

No schema change is planned. If a session finds it needs a field, it stops that package and reports; it does not apply anything.

## 6. Conductor rules

- Conductor on Sonnet. It reads this file and nothing else in the codebase. **Never Fable**; a package that fails on its model is retried once on the next model up (Haiku, Sonnet, Opus), then marked ✗ and the run goes on with what does not depend on it.
- One fresh nested session per row of §5 (`start_session`, context "fresh"), never a subagent inside the conductor. Start the conductor in the desktop app, not over Remote Control.
- A session greps before reading, reads long files by range, and never reads `node_modules`, `.nuxt`, `.output`, `dist` or lockfiles. It never edits `app/components/ui`.
- Branch from `main`, one commit per package, own tests and eslint on touched files only, merge to local `main`. Never push or deploy. The full suite and typecheck run once, in G.2.
- The Chase files and anything naming owners stay in the `work/` folder beside them. Nothing from there is committed, pasted into this plan, or put in a report. Findings name vendors, never owners.
- Sessions before S8 touch only the test community. They sign in with the test admin from the project's seed files, on the local dev server only.
- S8 touches 1033 Lenox only through the app's screens, after Peter has signed in and said yes in that session. No script writes to 1033. No record-payment screen, no money import, no sharing a year, no email.
- Nothing reads or writes 605 Lincoln's rows.
- A design question §7 does not answer: the session takes the spec's recommendation and records it in §7 as "taken by the run".
- Reports are at most eight lines: commits, checks and results, what was left, calls taken, what the plan got wrong.
- The conductor checks a report with `git log --oneline`, `git show --stat` and the packages' own tests, does not read diffs, fills §4 and §8, commits, and starts the next session in the same turn.
- If a session start is refused, write in §8 which was refused and which are next, commit, and stop.

## 7. Calls

For Peter at gate A. Each has the answer the run takes if he says nothing different.

**Gate A passed 2026-12-29: Peter accepts C1 to C9**, with what run 1 added:
- C1: 5129 Operating, 5872 40-Year Special Assessment, 7011 Reserve.
- C4: the old listings name no payer, so try the scanned monthly management reports (payments by unit); the rest stay in "still to explain".
- C5: books start 2027-04-01. Met on 2026-12-29 by a saved draft; `books_start_date` stays empty until the books open (§8).
- C7: nothing to remove.
- C9: fix every finding that blocks or slows; polish only where it is a one-line change.

| # | Question | Proposed |
|---|---|---|
| C1 | Which fund is each account? | 5129 Operating. 5872 and 7011: **Peter to say** (one is Reserve, one the 40-Year Special Assessment; the loan and contractor payments leave 5872) |
| C2 | The account ending 8053 | Peter to say what it is. Until then its two transfers are marked "from an account not in HOA Connect" |
| C3 | The last days of 2024 in each file | Left out; history starts 2025-01-01 with the bank's balance on that morning |
| C4 | Who paid the 106 check deposits | Use the old system's listings for January 2025 to May 2026 where date and amount agree; the rest stay in "still to explain" for Peter to fill from deposit slips |
| C5 | Is the books start still 2027-04-01? | Yes; one more download in April brings January to March 2027 |
| C6 | Do owners see these years? | No. Board only until Peter shares a year himself |
| C7 | Typed totals already in 2025 or 2026 for 1033, if A.1 finds any | Peter removes them in the app before G.1; the run does not |
| C8 | Which test community hosts the trial | `payments-test` |
| C9 | Which findings to fix | All that block or slow; polish only where it is a one-line change |

**Taken by the run** (S3, 2026-12-29; `docs/spec-bank-history-import.md`). Peter can change any of them:

| # | Question | Taken |
|---|---|---|
| C10 | Are paired transfers labelled on upload, or on one press? | One press, "Confirm All", for every pair. §3 item 7 said "without asking"; but nothing in Past Years counts until a person confirms it, and the Secretary may upload but not label |
| C11 | What is a transfer with an account that is not in HOA Connect? | Still a transfer, with the note "From an account ending …, not in HOA Connect". Not "Not ours", as §3 item 7 had it: that would say the money is not the community's |
| C12 | A loan-payment kind (F18) | Left out: it needs a new stored choice, which is a schema change. Until then an expense, category Other, with the lender as vendor |
| C13 | A vendor's refund or a returned payment (F18) | An expense on money in, on uploaded rows only; it lowers what was spent. No new kind |
| C14 | Stray days of an earlier year | Left out by default when 7 days or fewer, with a tick box to keep them |
| C15 | Which fund a label takes when none is chosen | The account's fund; Operating when the account has none. A remembered fund is used only on Operating accounts |
| C16 | Clearing a label | On an uploaded row it clears the home too. Removing a labelled statement offers to remove its labels with it |
| C17 | What happens to a removed statement's file | Deleted with its draft report, unless the report was ever published. An empty account can be removed |
| C18 | Can a year close with deposits that have no name? | No, as today: each needs an answer first |
| C19 | Which finance level Past Years needs (F21) | Unchanged: Collect with Payments on, or Track. Records does not get it; the page now says so and links to Features |
| C20 | Can S5 and S6 run side by side? | No: S6 starts when S5 is merged. E.3 and E.4 add to the payee panel that E.2 builds |

**Taken by the run** (S5, 2026-12-29):

| # | Question | Taken |
|---|---|---|
| C21 | May two transfers with different transaction numbers pair on amount and date? | No: the number identifies the transfer |

**Taken by the run** (S6, 2026-12-29):

| # | Question | Taken |
|---|---|---|
| C22 | Are transfers, interest and fees in "Still to explain"? | No: the bank names them, and each has its own panel or group. A row marked "not explained yet" is |
| C23 | A sender on several homes, and several homes' dues equal the amount | The dues rule looks only at the sender's homes, and offers one only when it is the only match |
| C24 | "Jane and Bob Sample" from the bank | A first name alone takes the last name that follows, so Jane Sample matches |

**Taken by the run** (F22 to F29, 2026-12-29):

| # | Question | Taken |
|---|---|---|
| C25 | Which archived home links still name a past owner (F22)? | Those with an end date. One archived with no end date was taken back, and is skipped |
| C26 | What fund does Label All start with (F23)? | Each row's own account fund; a fund is preselected only when every row's suggestion names the same one, as Confirm sends it. The form says which happens |
| C27 | Where does the payee panel sit (F25)? | Above the list's view tabs, with the transfers panel, so the tabs, filters, buttons and rows are together. The buttons stick to the top while rows are ticked |

## 8. Progress

### S1: A.1 facts and A.2 answer sheet (2026-12-29)

`work/facts-1033.md` and `work/answer-sheet.csv` are written; nothing was written to Directus. The sheet has 94 rows covering all 1,223 bank lines (8 lines from 2024 left out); 20 rows say "ask Peter", touching 183 lines. All 515 lines of a categorized 2026 ledger found beside the files (`../2026/`, built from the statements on 2026-12-17) matched, with no real category or fund differences. 2025 has no such ledger.

Where §2 was wrong or incomplete:
- 1033's books start date is **empty** (not 2027-04-01), and there are 3 vendors, not 2.
- There are no Past Years records for 2024 to 2026, so C7 has nothing to remove.
- C4: the old listings name no payer for check deposits. The scanned monthly management reports list payments by unit and may; not yet matched.
- C1: statement file names and the ledger say 5872 is the 40-Year Special Assessment and 7011 is Reserve.
- The ledger's notes name three Banco Popular accounts and a loan, which this plan does not cover.

### S2: B.1 trial and B.2 score (2026-12-29)

**What was run.** `payments-test`, signed in as its test admin, local dev server, Past Years screens only; AI payee classifier confirmed off; "Review with the Assistant" never pressed. That community's books start 2026-01-01, so every 2026 line is refused. The trial therefore used **2025 copies** of the three files (in `work/trial/`): 494 + 148 + 35 = 677 lines, of which 669 are dated 2025 and 8 are end of 2024. Descriptions in the 5129 and 5872 copies were also cut to 200 characters to get past F1. The 2026 lines and the real pending rows were never uploaded.

**Timings.**

| Step | Time |
|---|---|
| Open Past Years → three accounts in, plus the `.qbo` on top (includes finding the cause of F1) | 6 min 30 s |
| Labelling what the screens offered (stopped at 25 of 669: not a full labelling) | about 3 min 30 s |
| Total trial | about 10 min |

The "under an hour, 90% in bulk" bar is not met: one confirm labels one payee group, and only 3 groups were ever offered (FPL, Waste Management, then Breezeline).

**What already works.** The `.qbo` reads and matches all 35 rows already there ("0 new rows to import. 35 rows are already here"). The balance proof is right. The column mapping is remembered for an account. One labelled vendor payment (Breezeline) then offered the other 11 as a group. A payment can already be split across homes ("Add Line"). A half-finished upload says "Not finished, remove it and upload again".

**Findings.** Screenshots are in `/Users/peterhoffman/Projects/1033/Financials/Chase/work/shots/` (they name owners; keep them there).

| # | Severity | Finding | Screenshot |
|---|---|---|---|
| F1 | blocks | Import fails with only "That didn't work." when any description is over 200 characters: the app trims to 255 (`NAME_MAX`), the `bank_transactions.name` column holds 200. 111 of 494 checking rows, 19 of 148. The server log blames the `account` field, which is misleading. Confirmed: the same files cut to 200 import | F-import-didnt-work |
| F2 | blocks | With no books start date the upload is refused (state `no_start`). S1 found 1033's is empty. **Read from the code, not tried.** G.1 needs the date set first | none |
| F3 | blocks | Blank balance on the newest rows: the screen says "The file has no balances. Type the statement's opening and closing balance". Tried on a 2025 copy with two balances blanked | F-pending-no-balances |
| F4 | blocks | "Confirm" on a suggested payee group fails: "20 rows could not be labelled. Choose a fund." The group has no fund control, and the account's own fund is not used. Works only after one row of that payee was labelled with a fund | F-confirm-choose-a-fund |
| F5 | blocks | "Clear Label" keeps the home on the row, so a statement with one cleared owner payment cannot be removed: "Some of this statement's rows are labelled. Clear their labels first." Way out found: split it across two homes, save, clear again | F-clear-keeps-home |
| F6 | blocks | No bulk labelling besides the offered payee groups. Ticking rows or "Select all shown" offers only the AI assistant | F-ticked-no-bulk |
| F7 | blocks | Owners are never suggested and a sender is not remembered: after labelling one Zelle to a home, the same sender's other rows stayed blank (249 owner-payment rows). Test community has none of 1033's people, so name matching itself is untested | F-owner-not-remembered |
| F8 | slows | A statement with a 2025 line uploads into a **closed** year without a word; the rows are then read only until an admin reopens the year with a reason | F-closed-year |
| F9 | slows | No Chase layout: Date, Description, Amount and Balance chosen by hand, once for each account | F-columns |
| F10 | slows | Transfers: 146 suggested rows, each accepted one at a time (Label, Save Lines). Saving one side does not label the other, and the other side loses its suggestion | F-transfer-one-side |
| F11 | slows | 11 of 157 transfer rows are not suggested, including same-day same-amount pairs whose bank transaction number tells them apart. Nothing is said about the account ending 8053 | none |
| F12 | slows | Label form starts at "No fund" although the account was given one | F-label-form-no-fund |
| F13 | slows | A vendor cannot be added from the label form | F-label-form-no-fund |
| F14 | slows | Bank interest (24 rows) and bank fees (13) are not suggested. Vendor pack suggestions reached only FPL and Waste Management | none |
| F15 | slows | `.qbo` is not in the file picker's accepted list (`.csv,.ofx,.qfx,.txt,.pdf`), so it shows greyed out though it reads fine | F-qbo-preview |
| F16 | slows | One line after the books start refuses the whole file and lists every such row (426), with no "upload only the earlier ones" | F-refused-after-books-start |
| F17 | slows | An account added under "Add an Account" cannot be removed, and removing a statement leaves its file stored with a withdrawn report (no screen deletes it) | none |
| F18 | slows | No loan-payment kind, and no kind for a returned payment or a vendor refund (from the kind lists; S1 raised the same) | none |
| F19 | polish | The last days of 2024 open a 2024 year of 8 rows | none |
| F20 | polish | The year picker goes back to the newest year on every reload | none |
| F21 | slows | A community on the Records finance level has no Past Years: the page says "Past Years isn't available" (404 `module_off`) and nothing says which setting turns it on. 1033 Lenox was on Records. Added 2026-12-29, after the trial | none |

**B.2 score** (suggestions as first offered, before any labelling, against `work/row-proposals.csv`, 2025 rows):

| Kind on the answer sheet | Rows | Suggested | Right kind and category | Right with unit and vendor too |
|---|---|---|---|---|
| Owner payment | 249 | 0 | 0 | 0 |
| Expense | 212 | 32 | 32 | 0 |
| Transfer | 157 | 146 | 146 | 146 |
| Bank interest | 24 | 0 | 0 | 0 |
| Bank fee | 13 | 0 | 0 | 0 |
| Other income | 13 | 0 | 0 | 0 |
| Unexplained | 1 | 0 | 0 | 0 |
| **Total** | **669** | **178 (27%)** | **178** | **146 (22%)** |

By payee (payee and direction, transfers aside): **0 of 73** fully right; **2 of 73** (FPL, Waste Management) got the right category on every row, with no vendor. No suggestion was wrong. **The unit and vendor score is zero partly by construction:** `payments-test` has none of 1033's units, people or vendors, so this is a floor, not what 1033 will see. F.1 should repeat on the same community to compare, or first give it made-up units and vendors in the same shape.

**Left behind in `payments-test`.** All trial rows, statements and labels are removed and the 2026 data is untouched. Still there: three empty accounts named "Trial Chase …" (••5129, ••5872, ••7011); three withdrawn reports **with their statement files, which name 1033 owners** (F17); payee memory from the few trial labels; and 2025 was reopened and closed again, so it now reads closed 2026-12-29.

### S3: C.1 spec (2026-12-29)

`docs/spec-bank-history-import.md` is written. All 21 findings have a package (F21 was added later the same day, to D.2). No code changed and nothing was run in the app; causes come from reading the code.

What the code says about run 1's findings:
- **F4 and F12 are one fault.** An account added with Operating is stored with no fund, and Past Years reads that as "no fund".
- **F6 is partly wrong.** Ticking rows does bring up "Label 3 Rows"; the trial's picture shows a payee group's box ticked, not a row's. The gap is that payees without a built-in guess are never offered. E.2 checks the button in the browser first.
- **F7:** the sender's name is saved on the home, but Past Years never reads it back.
- **F11:** pairs drop out when two transfers share a day and an amount. In the real files the bank's transaction number settles all 149 pairs.
- Bill payments ("Online Payment … To X") are treated as payments to a person, so their vendors are never grouped.

Where the plan was off: deposits with no name are 113, not 106 (7 are not check deposits), about 9% of all rows, so 90% labelled is close to the most these files allow. S5 and S6 share four files; the spec's §0 says which part each one edits.

**Second review, on Opus (2026-12-29).** The causes of F1, F4 and F5 hold in the code. Changed in the spec: S6 now follows S5 (C20); relabelling leaves the old home behind just as clearing does (F5); pending rows are taken out before the closing balance is read (F3); the fund used when an account has none is the one the year's totals already use (F4); the bank's type words for a `.qbo`; and what clearing a label does not forget (F7).

### 1033 Lenox: level and start date (2026-12-29)

Reported by the run 2 conductor; S3 did not look at 1033.

- Peter had 1033 switched from Records to **Track**.
- A **draft** start date of 2027-04-01 is saved on the Open the books screen, with one placeholder account line ("Operating checking", 5129, zero balances). `books_start_date` stays empty and the books are not open. Past Years reads the draft date, so G.1's need for a date is met.
- **Keep that line until the books open.** The draft's date is stored on its account lines, so a draft with no lines has no date (spec, F2). Its zero balances must be replaced with the real ones before anyone opens the books.

### S7: F.1 review and second trial (2026-12-29)

**Review.** D and E were read against the spec: **no blockers**. 1,102 tests in 64 files pass (past books, bank and opening). No full suite and no typecheck; those are G.2's.

**What was run.** The same as S2: `payments-test`, its test admin, local dev server, Past Years screens only, AI classifier off, the 2025 copies in `work/trial/`. This time the descriptions went in at full length, and the copy with blank balances was previewed too. 669 rows went in.

**Timings.**

| Step | Before (S2) | After (S7) |
|---|---|---|
| Three accounts in, plus the `.qbo` on top | 6 min 30 s | **1 min 50 s** (S2's three accounts were already there; adding them is not in this time) |
| Labelling what the screens offered | about 3 min 30 s, 25 rows | **1 min 6 s, 261 rows (39%)**, in 9 presses |
| One payee with no suggestion (Label All) | not possible | about 15 to 25 s each, 62 left |
| Whole job | not reachable | **about 25 min, an estimate**: 582 of 669 rows (87%) by payee or panel. The other 87 have no name from the bank and wait in Still to explain |

The labelling times were made by an agent that knew the answers; a person who has to decide will be slower. "Under an hour" looks met. "90% in bulk" stops at 87%, because 13% of the rows carry no name.

**Score** (as first offered, 2025 rows, against the same answer sheet; before → after):

| Kind on the answer sheet | Rows | Suggested | Right kind and category | Right with unit and vendor too |
|---|---|---|---|---|
| Owner payment | 249 | 0 → 0 (11 more, see below) | 0 → 0 | 0 → 0 |
| Expense | 212 | 32 → 56 | 32 → 56 | 0 → 0 |
| Transfer | 157 | 146 → 156 | 146 → 156 | 146 → 156 |
| Bank interest | 24 | 0 → 24 | 0 → 24 | 0 → 24 |
| Bank fee | 13 | 0 → 13 | 0 → 13 | 0 → 13 |
| Other income | 13 | 0 → 0 | 0 → 0 | 0 → 0 |
| Unexplained | 1 | 0 → 0 | 0 → 0 | 0 → 0 |
| **Total** | **669** | **178 (27%) → 249 (37%)** | **178 → 249** | **146 (22%) → 193 (29%)** |

By payee (of 73, transfers aside): fully right **0 → 2** (interest, fees); right category on every row **2 → 6**. No suggestion was wrong. The 157th transfer, the one with ••8053, is offered in its own panel.

- **S2's leftovers.** 11 more rows, one sender, were suggested on a test home only because S2's trial had saved that name. With them the total reads 260 (39%). They are left out of the table.
- **What 1033 should see.** The matching code was run offline on 1033's own people, writing nothing. **126 of the 249 owner payments get the right home, none a wrong one, 123 get nothing.** With those, 375 of 669 (56%) are suggested before anyone types. For 2026 it is 109 of 180, none wrong.

**The first trial's findings.** Seen fixed on screen: F1, F3, F4, F5, F7, F8, F9, F10, F11, F12, F13, F14, F16, F17, F19, F20. F15: the `.qbo` reads and stores nothing twice; the system file picker was not opened. F6: ticking two rows does show "Label 2 Rows" (but see F25). Not tried: F2 and F21, which need the community's own settings changed. F18 was not looked at again.

**Also walked and right.** A deposit split three ways (766.66, 766.66, 766.68) saves and adds up; Split Evenly, on a phone too; the tab row on a phone; Still to explain, its text and its empty state; Enter in the vendor search saves nothing; "Cole Coowner owned Unit 202 then", with nothing offered for a payment dated before that; "is on Unit 201 and Unit 202. Choose the home."; Clear Label; Remove Both; Remove Account, on an account of this session's own.

**Not walked.** The year as a past books helper; a home sold mid-year (only the start of an ownership was tried); Label All for a sender whose rows straddle a sale; Select All pressed through to a save.

**New findings.** None blocks. F23 should be fixed before G.1, because it writes a wrong fund without a word.

| # | Severity | Finding |
|---|---|---|
| F22 | slows | A past owner whose residency was ended by a change request is never suggested for their old payments: that route archives the link, and E.3 skips archived links as the spec says. **Read from the code, not tried.** 1033 has 11 such links; counting them changes nothing in 1033's score **Fixed** (674a656d) |
| F23 | slows | **Label All puts every row in one fund.** The form starts at the fund of one row's account. A payee paid from two accounts gets that fund on all rows: three rows, two from the Reserve account and one from Operating, all saved as Reserve. Confirm does keep each account's fund. On 1033's sheet two vendors are paid from two accounts (30 rows) **Fixed** (335ba99e) |
| F24 | slows | After one row is labelled to a home, the sender's other rows show no suggestion until the page is reloaded. The server already has it **Fixed** (6a416286) |
| F25 | slows | The rows sit below the whole payee panel. With every payee showing, See the Rows filters a list about 3,700 px further down and the page does not move; "Label 2 Rows" appears about 3,100 px above the rows just ticked **Fixed** (393d5415) |
| F26 | slows | Payees with an answer ready to confirm are sorted by row count with the rest, so small ones hide behind Show All with no hint **Fixed** (7d34a52e) |
| F27 | slows | Label All fills the vendor box with the payee's name, which looks chosen. Saved like that, the rows get no vendor and nothing says so **Fixed** (cea3fa65) |
| F28 | polish | After "Add … as a Vendor" the search opens again with "Keep …" instead of showing the vendor chosen. A long name runs out of the Add button **Fixed** (dbc7308d) |
| F29 | polish | The upload sheet says "Add that account first" for an unknown account, with no button to do it there **Not fixed:** a button there takes more than a one-line change (C9) |

**Left behind in `payments-test`.** This session's four uploads (one of them made up), their files and labels, and its own account are gone. 2025 is closed again with its 11 rows; 2026 was not touched. Still there from S7: one vendor, "F1 Trial Insurance" (no screen deletes a vendor), and payee memory and saved sender names from the trial's labels.

**S2's leftovers were not touched.** By the code, **Remove Account** on each of the three "Trial Chase" accounts would delete the account with its withdrawn report and statement file. Not pressed; it waits for Peter's yes. No screen clears payee memory.

### S8: G.1 the real import, G.2 checks (2026-12-29)

1033 Lenox, through its own screens, with Peter signed in and saying yes before the first upload. Nothing was shared, closed or posted to the books, the books were not opened, the assistant stayed off and no email was sent. 605 Lincoln was not touched. Board-only draft reports and the three statement files (which name owners) are stored with the community.

**Uploaded.** Three accounts added (5129 Operating, 5872 40-Year Special Assessment, 7011 Reserve). 1,213 rows. Left out: 4, 3 and 1 rows before 2025, and 2 pending rows on 5129. Each file's proof adds up:

| Account | Rows | From → to | Opening → closing |
|---|---|---|---|
| 5129 | 914 | 1 Jan 2025 → 22 Dec 2026 | $46,086.55 → $33,749.92 |
| 5872 | 243 | 1 Jan 2025 → 8 Dec 2026 | $38,844.08 → $65,419.38 |
| 7011 | 56 | 1 Jan 2025 → 30 Nov 2026 | $12,537.02 → $51,867.11 |

**Labelled**, rows per account and year (labelled of all):

| Account | 2025 | 2026 |
|---|---|---|
| 5129 | 422 of 490 | 376 of 424 |
| 5872 | 100 of 145 | 85 of 98 |
| 7011 | 26 of 34 | 22 of 22 |
| All | 548 of 669 | 483 of 544 |

**Totals by kind**, rows and money:

| Kind | 2025 | 2026 |
|---|---|---|
| Owner payments | 150, $240,992.63 | 120, $114,564.79 |
| Expenses | 191, $224,623.47 | 171, $188,313.17 |
| Other income | 13, $26,607.52 | 15, $9,885.69 |
| Interest | 24, $7.28 | 22, $10.30 |
| Bank fees | 13, $105.00 | 13, $52.50 |
| Transfers out / in | 78, $241,766.40 / 79, $242,957.40 | 71, $38,749.83 / 71, $38,749.83 |
| Not labelled, in | 99, $349,338.58 | 58, $83,307.33 |
| Not labelled, out | 22, $352,067.22 | 3, $7,175.00 |

28 vendors added. Every row the answer sheet answers is stored as it says (checked by year, account, kind, home, category and vendor). The one extra transfer in 2025 is the 8053 row (C2, C11). A home's history was read on screen: its 2026 payments match the file.

**Still to explain.** The tab shows 78 rows for 2025 and 35 for 2026. All unlabelled rows (182) are what the sheet leaves for Peter: check and counter deposits with no name, owner-named payees it marks "ask Peter", the invoice-payout deposits, the three large loan payments, the contractor payments on 5872 and others, one unit's reimbursements, and a withdrawal. None was guessed.

**Found on the real data.**

| # | Severity | Finding |
|---|---|---|
| F30 | blocks | **"Confirm All" paired vendor bill payments with unrelated deposits.** Two $700 bill payments to the management company were offered as transfers with two $700 check deposits on another account, and saved with the rest. Both pairs cleared by hand. A bill payment to a vendor should not pair without the bank's transfer wording. **Fixed** in Past Years: a row that names who was paid or who paid is offered as a transfer only if the bank calls it one. The Bank page's match proposals and the month check now follow the same rule, and also take the feed's own transfer category |
| F31 | slows | Confirming a suggested owner payment saves no category and no fund, so the Summary calls them "Owner payments", not dues. Left so; the sheet's Dues and Operating are on the few rows labelled by hand **Fixed:** a suggested owner payment is dues, or an assessment on a special assessment account, with that account's fund. Rows confirmed before this keep no category |
| F32 | slows | A suggestion with a category and no vendor shows **Confirm**, and saves no vendor **Fixed:** a guessed expense with no vendor offers Label All, not Confirm; a remembered answer still confirms |
| F33 | polish | The payee panel moves up when the counts above it change height, so a second press can land on the next payee's Confirm **Fixed** by scrolling with the panel; not tried in a browser |

**Rows redone as dues (2026-12-30).** The 259 owner payments confirmed before the F31 fix (147 in 2025, 112 in 2026) were labelled again through Past Years with Peter signed in: Dues, and the fund of the account the money came into (Operating, or the 40-Year Special Assessment for the five on 5872). Compared with a reading taken before: every owner payment in both years now has a category and a fund, no unit, amount, kind, vendor or note changed, and no other row changed. Neither year is closed or shared.

Later the same day Peter had the five payments on 5872 changed from Dues to Assessment (same home, same fund), matching what the F31 fix now suggests. So the answer sheet, which says Dues for them, is out of date on those five.

**F29 fixed (2026-12-30).** The upload sheet offers Add This Account under the message; the new account is chosen and the picked file is read for it. The add form is `PastBooks/AddAccountForm.vue`, shared with Past statements.

**Tried on screen (2026-12-30), in `payments-test` with a made-up statement.**
- F29: worked from the file to the preview.
- F33: the panel held its place, including with a 60px block above it removed during the press (added by hand to force the case). Still true: an answered payee leaves the list, so the next payee's Confirm slides to the same spot, and a second press there would answer that one.
- Bank page pairing: with the filter switched off locally the page offered a long list of pairs between rows that name someone; with it on, "Nothing to match". A pair the bank calls a transfer was not there to try on screen; the unit tests cover it.
- Left in `payments-test`: the account "Screen test 9999", its 20-row 2024 statement, a few labels and the payees remembered from them.

**F33 finished (2026-12-30).** After an answer, Confirm takes no press while saving and for 800 ms after, so a second press does not answer the payee that moved up. Tried in `payments-test`: the second press saved nothing.
