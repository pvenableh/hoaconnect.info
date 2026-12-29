# Plan — Bring in bank history: the Chase files for 1033 Lenox, done the way a user would

Status: **written 2026-12-29, nothing started.** Conductor prompt: `docs/prompts/bank-history-import-conductor.md`.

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
| D.2 | Pending rows left out and said so; closing balance from the newest finished row; stray days of an earlier year offered as "start from 1 January" | S | The 5129 fixture proves with no typing |
| D.3 | Check or slip number and bank type kept on the row's note | S | Seen on a row after upload |
| E.1 | Transfers between the community's own accounts paired on upload; transfers to an unknown account listed with the two choices | S | The three fixtures leave no unpaired transfer except the unknown account's |
| E.2 | Worksheet grouped by payee; one answer labels the group and is remembered; add a vendor from the line | S | 44 rows labelled in one action on the fixture |
| E.3 | Owner names: Zelle sender matched to a unit's people by date; unknown sender asked once and remembered for the unit | S | Fixture senders land on the right units |
| E.4 | Split one deposit across units; "still to explain" list | S | A deposit split three ways adds up and saves |
| F.1 | Review D and E against the spec; then repeat the trial (B.1) on the test community and fill the same timings and score | O | §8 shows before and after; blockers are zero |
| G.1 | The real import into 1033 Lenox, through the screens, with Peter signed in. Order: 5129, 5872, 7011. Label by payee from the answer sheet Peter approved. Stops for Peter's yes before the first upload | S | Three accounts in; each closing balance equals the file's; counts in §8 |
| G.2 | Check: rows per account and year, totals by kind, the "still to explain" list, one unit's history read on screen. Guide page "Bring in your bank history". Full suite and typecheck, once | S | §8 filled; suite and typecheck clean |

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
| S6 | E.3, E.4 | Sonnet | S4 is merged, alongside S5 on its own worktree branch | no |
| S7 | F.1 | Opus | S5 and S6 are merged | no |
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

## 8. Progress

Nothing yet.
