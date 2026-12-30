# Plan — bank history from PDF statements (2026-12-30)

Goal: a board member who is not technical can bring years of monthly PDF bank statements into Past
Years, check them, and download them as CSV for QuickBooks. First use: 1033 Lenox's 2023 and 2024.

Builds on PB.8 and PB.10 (`docs/spec-past-books.md`): the assistant reads each PDF, the add-up proof
decides, nothing unproved imports. No separate converter.

## Rules for every phase

- 1033 Lenox is live: no script writes to it, no email to its members, its books are not opened, no
  year is shared or closed, nothing touches 605 Lincoln. An import into 1033 happens only through
  the app's screens, after Peter says yes in the session that does it.
- Real statements and anything naming an owner stay outside the repo and out of reports. Tests use
  made-up fixtures.
- Never edit `app/components/ui`. No schema change without stopping for Peter.
- Each phase: its own session, commits, merges to local `main` when its checks pass. No push.
- Checks per phase are the touched tests and lint; the full suite and typecheck run in phases 4 and 5.

## Phases

| # | Phase | Model | Done when |
|---|---|---|---|
| 1 | ☑ Accuracy trial: read real 2026 statements (all three accounts, the busiest months) with the app's own prompt, read only, and compare with the Chase CSVs | Sonnet | Counts in "Trial results"; faults named |
| 2 | ☑ Design the wizard, in "Wizard design" below | Opus | A builder can follow it |
| 3 | ☑ Build the wizard and fix what the trial found | Sonnet | Component, route and pure tests pass |
| 4 | ☑ Download as CSV (a statement, or an account-year): Date, Description, Amount (money in positive) | Sonnet | Tests; full suite and typecheck |
| 5 | ☑ Review, walk in `payments-test` with made-up statements, guide page, full suite and typecheck | Opus | Walk notes below; all green |

## Trial results

Run 2026-12-30: 8 monthly statements of three accounts (2026, both file naming styles), read with the
app's own model, prompt, tool and clean-up, and compared with the bank's CSV exports. About $0.47.

- Real rows: 170 of 170 matched; none missed, no wrong date or amount.
- Opening and closing balances right on 8 of 8; the add-up proof passed 8 of 8; no unreadable row and
  nothing cut off. Largest reply 4,228 of 20,000 tokens, so one read holds roughly 230 to 300 rows
  (estimate): a whole year of the busiest account in one PDF would be refused as too long.
- **Fault 1:** the "Daily Ending Balance" table was read as $0 rows (49 extra, on 3 of 4 checking
  statements). The proof still passed, so they would have imported.
- **Fault 2:** the account's last four came back one digit off on 2 of 4 checking statements.

Both are fixed (the prompt names the table and asks for the digits one by one; `pdfStatementFrom`
drops a $0 daily-balance line; the wizard asks once about an ending no account has, starting at the
file name's account). A re-read of the three affected months with both
fixes (main at `27567881`) was right on all three. Phase 5a then changed the prompt again (see its notes). Not covered: other months, 2023 and 2024 statements, the screens.

**Re-read with the current prompt** (`3214707d`, reported by the conducting session): 5129 Jan, Jul and Sep 2026
gave 50 of 50, 47 of 47 and 42 of 42 rows, none extra, missed or wrong, the last four right on all three, and daily
balances matching the CSV 17 of 17, 15 of 15 and 18 of 18. 14 real-statement reads in the whole trial.

### 2023 and 2024 statements (2026-12-30)

61 PDFs, complete: checking and reserves Jan 2023 to Dec 2024, 40YC from Dec 2023. 8 sample reads, all adding up
and matching each statement's own item counts and totals; last four right; neighbouring months chain. 53 not read.
File names carry no last four, so the wizard shows no account or missing month until each file is read.

**2022 (June to December, included by Peter 2026-12-30):** 14 PDFs, checking and savings (savings is 7011, called
reserves from 2023). 4 sample reads right; all 14 periods match their names and the balances chain into January 2023.
4 are months with no activity. 10 not read.

## Wizard design

**Upload Statements** opens the wizard for every file. PDFs go through it; a CSV, OFX, QFX or QBO is handed
to today's upload sheet. No schema change. Two steps and a result: **Files**, **Check and fix**, done.
Accounts are settled inside Files, because a screen that only lists accounts asks nothing.

### Frame

- `app/components/PastBooks/StatementWizard.vue`, an `AppBottomSheet` `size="lg"`: "1 of 2 · Files" at the
  top, one main button in the footer. All state is in `statement-wizard.ts`, held by the wizard (the sheet
  unmounts its content on close), so closing and opening returns to the same place. Closing while reading
  stops after the file being read.
- The sheet treats choosing a file as an edit and would ask "Discard changes?". Bind `:dirty` to unsaved
  typing on Fix only.
- Hosted once by `Worksheet.vue` and once by `BankSettings.vue`, outside anything a reload or toggle
  removes. `StatementAccounts.vue` stops hosting an upload and emits `upload`. The Worksheet button needs a
  start date, no longer an account.
- Phone: all of it works at 375, with **Choose Files** as the way in. As today, adding an account is for a
  computer ("Add this account on a computer") and Fix opens the PDF in a new tab.

### Step 1 · Files

- The whole step is an `AppDropTarget` (`:accepts="['Files']"`), so a file dropped beside the box does not
  open in the browser and lose everything. "Drop all your monthly PDFs here, for every account at once."
- Files are listed under their account, oldest first, each with Remove. Before anything is paid for:
  1. **Account from the name.** `last4sFromFileName` replaces `last4FromFileName` (keeping its Chase
     activity rule): `statements-5129-`; checking, savings, account, acct or ending, then four digits; or
     four digits just before the extension. The last form counts only when an account has those digits, so
     `2024.pdf` never invents one.
  2. **No such account:** "Account ending 5129 isn't here yet", with **Add This Account** (the form opens in
     place, digits filled) or a select of the accounts here, since one may have been added without its digits.
     The answer holds for every file with those digits. The new account comes back without `imports`:
     treat that as none until the list reloads.
  3. **No account in the name:** "We'll find the account when we read these". Nothing to choose.
  4. **Not read at all:** already in (`markFiled`, against every account when unnamed), the same file twice
     (`markTwins`), or over 4 MB (`uploadSizeError`; the host refuses more, though the route says 5).
  5. **Probably no use:** "3 files look like months that can't take statements: after your books start, or in
     a closed or shared year." with **Remove Them**. It only suggests, since a name can mislead.
     `accounts.get` answers `closedMonths` for this: closed years, years from another source, shared months.
  6. **Missing months**, from the dates in the names: "No file for April 2023. Add it now, or carry on."
- Above the button, with `AiSpendMark`: "22 statements to read, about 310 AI credits. Longer ones cost
  more." Main button: **Read 22 Statements**. The figure is `PDF_READ_CREDITS`, corrected from the trial.

### Paying once

- `read-pdf` stops taking an account: `orgId` and `file` in, `{ pdf, last4, credits }` out. Choosing or
  changing the account then only repeats the free `preview` with `pdfStatement`.
- **Refuse before spending.** Today `read-pdf` runs its gate with `write: false`, so a community whose books
  are kept in QuickBooks pays for the read and is refused only at import. That cost one read when each month
  was imported at once; here it would cost all of them. Use `write: true`, and refuse no start date and full
  storage (`enforceStorageLimit`) before the AI call.
- **A failed read may have been charged.** `pdf_unreadable` and `pdf_too_long` are refused after the charge,
  and today the month goes back to "not read", so the next run pays again. Only 400, 401, 402, 403, 409,
  413 and 429 leave a file unread, and they stop the run as now where every file would meet them. Anything else, a
  lost connection included, is a new status `could_not_read`, never in the main button's count, with **Read
  Again** (with the spend mark) and **Leave Out**. No answer at all also stops the run.
- Months now wait to be imported, so a reload would lose readings that are paid for. Keep each one, with its
  corrections, in `sessionStorage` under community id + SHA-256 of the file until it is imported or left out.

### Step 2 · Check and fix

While reading: "Reading 5 of 22. Keep this page open." and **Stop**. What was read is kept, and a run that
stops early says why.

Then, per account: one line ("19 ready, 2 to fix, 1 missing"); a strip of twelve month cells per year (In,
Ready, To fix, Missing; never by colour alone, each with an `aria-label`); and the months needing a person.
The rest fold under **Show the 19 Ready**.

| What happened | Words | What they can do |
|---|---|---|
| Account unsure | "The file name says 5129 but the statement says 8373. Which account is this?" | A select, starting at the statement's |
| Does not add up | "March 2023 doesn't add up: $412.00 is unaccounted for." | **Fix** |
| Rows or a balance not read | "Some rows couldn't be read." | **Fix** |
| Missing, by date | "April 2023 is missing." | **Add the File** |
| Balances do not meet, no days missing | "May 2023 starts at $9,100.00 but April ended at $9,512.00." | **Check April**, **Check May** |
| Some rows after the start | "3 rows are from after your books start." | **Leave Them Out** (`onlyBeforeStart`) |
| All after the start, closed or shared | today's words | **Leave Out** |
| No activity | "No activity" among the ready ones | none |

- **The account is asked, never guessed.** The add-up check cannot catch a wrong account: any statement adds up in an
  empty one. The statement's digits place an unnamed file by themselves. When they disagree with the name, are
  not printed, or fit two accounts, the person chooses. Digits no account has use Files' "isn't here yet"
  question. A new account choice needs a new `clientKey` (the old one answers `key_used`).
- **Missing** is by days, not month names, because statements often end on the last business day:
  `missingSpans(spans)` in `statement-batch.ts` finds more than 7 days between one statement's end and the
  next one's start, over what is dropped and already in. A month mostly inside such a gap is Missing. That
  gap hides the `balanceGaps` message for the same break. Nothing before the first or after the last statement
  is called missing: the account may have opened or closed.
- **Fix** opens `PdfFix`, with **Back to the List**. Corrections use the free preview.
- Main button: **Import 19 Statements**, with "804 rows, Jan 2023 to Dec 2024. Every one adds up. 3 stay out."
  Only ready months are sent, one at a time, oldest first per account; the route proves each again. A refusal
  about one month (`year_refused`, `month_shared`, `does_not_add_up`) sends it back to the list and the rest carry
  on. Today `refusesImports` stops on every 409: narrow it. A lost answer is retried with the same `clientKey`.
- **Done:** the same screen, now "19 statements are in Past Years.", with what is left to fix, **Download as
  CSV** per account and year, **Add More Files** and **Done**.

### Two faults in today's code (read, not run)

- **A month with no activity.** A savings statement from Feb 1 to Feb 28 opens and closes at $5,000.00 with no
  rows. `prepareStatement` answers `unreadable` because there are no rows, and Fix cannot clear it. Without
  that line it would answer `after_start`, as 0 late rows equal 0 rows. A PDF with no rows, both dates and equal
  balances must be `ready`: it writes no rows and is kept as proof. Judge it against the start by its last day.
- **A statement crossing New Year.** January's runs Dec 30, 2023 to Jan 31, 2024. With nothing older stored, its
  December rows count as strays and are left out, and the rest still adds up, so nobody is told to look.
  It happens today when December 2023 is waiting for a fix or had no activity; in the wizard it would happen
  in every such check, as nothing is stored yet. Send `keepEarlier` whenever an older statement of the account is in
  the drop or already in. For the very first statement, today's choice stays.

### CSV, OFX, QFX and QBO

`UploadSheet.vue` stays for these, minus its PDF and batch parts, with a `file` prop. One such file alone opens
it straight away; among PDFs each is listed under "Bank downloads" with **Open**. Its answer block (adds up,
counts, left out, strays, not in the feed) moves to `StatementCheck.vue`, which Fix shows too, so a linked
account's tick boxes still work for a PDF. Its imports, column map and typed balances do not change.

### Download as CSV (phase 4)

- **A statement:** beside View File in Statements and Accounts. **An account and year:** in the account's
  heading there ("Download 2023 as CSV"), and on Done.
- `Date` (MM/DD/YYYY), `Description`, `Amount` (money in positive, no `$` or commas), oldest first, via `toCsv`
  in `core/shared/export/csv.ts`. The rows are the account's stored rows dated in the period, not only those the
  import wrote, so a month partly here before is still whole. For whoever can read Past Years; its years.

### Files and tests (phase 3)

- New: `StatementWizard.vue`, `StatementCheck.vue`, `statement-wizard.ts` (replaces `pdf-batch.ts`), a component
  per step and one for the month strip. Delete `PdfBatch.vue`. Rules stay pure in `statement-batch.ts`, with
  `runBatch` split into a read run and an import run.
- Pure: digits from names (both of Peter's forms, `2024.pdf`); `missingSpans` (Mar 30 to Apr 28 then Apr 29 to
  May 31 is whole; one absent; a quarterly one); which failures may be read again by the run; one closed month
  does not stop an import.
- Route: `read-pdf` with no account; no charge when QuickBooks leads, storage is full or there is no start; both
  faults above; nothing imports that does not add up.
- Component: three accounts in one drop; an unnamed file placed with one read; an account added midway with no second
  read; a name and statement that disagree ask; stop, close and carry on; a CSV opens the sheet.
- Rewrite the sheet, worksheet, statement-accounts and PDF route tests that expect the batch or an account.
  Update spec §2.4, §13, §14 and `read-pdf`'s header (it now answers the last four). No cards in the sheet.
  Run lint, the touched tests and `audit:all`. `check:phone` runs in the phase 5 walk.
- Never on screen: reconcile, parse, batch, proof, dedupe, mask.

## Phase 3 build notes (2026-12-30)

Built: `StatementWizard.vue` (hosted by Past Years and Setup › Bank), `WizardFiles.vue`,
`WizardCheck.vue`, `WizardQuestion.vue`, `MonthStrip.vue`, `StatementCheck.vue`,
`statement-wizard.ts`; the pure rules in `statement-batch.ts`; `read-pdf` takes no account and refuses
before spending; `accounts.get` answers `closedMonths`. `PdfBatch.vue` and `pdf-batch.ts` are gone.

The faults read in the code all held (a failing test each, on the old code): a month with no
activity was unreadable; January lost its December rows while December waited for a fix; a QuickBooks
community and one with no start were charged and then refused; a charged, unreadable month was read
again; one closed month stopped every import.

The trial's two faults (above) were fixed after the first build. The cost figure shown before reading
is still the estimate.

Departs from the design:

- No **Download as CSV** on Done: phase 4.
- A year after "checking", "account" and the like (`checking-2024.pdf`) counts as account digits
  only when an account has them, like four digits before the extension.
- The fix screen gained **Add a Row** for a statement read with no rows.
- A file already imported is matched by name and size, as before; the same file twice by its SHA-256.

Not checked on screen: the whole wizard, at any width. Nothing was run against a live server, a model
or a real statement.

## Phase 4 build notes (2026-12-30)

`GET past-books/accounts/:id/rows.csv` (`statement=` or `year=`), written by `core/shared/bank/past-csv.ts`.
Each imported statement has **Download CSV** beside View File; an account's heading there and on Done has
**Download <year> as CSV** (fiscal years, from the statements' periods, so `accounts.get` answers
`fiscalStartMonth`). Descriptions are one line, and one starting `=`, `+`, `-` or `@` gets an apostrophe.

- Statements and Accounts in Past Years shows to whoever may upload, so a reader who may not (a board
  member without that right) has no button there. Phase 5a gave them one in the year view.
- Not checked on screen, and no file was loaded into QuickBooks.

## Walk and review notes

### Phase 5a: code review (2026-12-30)

Read against the design; nothing was walked, no model was called and no real statement was read.

**Holds.** `read-pdf` refuses everything it can before spending, and a read that may have been charged is only
repeated by **Read Again**. The import route proves every statement again, whatever the browser says. A lost
answer is retried with the same key. The CSV route is scoped to the community and gives only what the year
view already shows; a description that starts like a formula is made text.

**Fixed:**

- **Choosing another community while reading** kept reading, and charged the new community. The run now ends after the
  file being read, and that reading is kept for the community that paid. Leaving the page ends a run the same way.
- **Ready statements could not be imported while any were unread**, a dead end with no AI credits left. Import and Read
  now stand side by side, and unread files can be left out.
- **An import that failed without a reason the check shows** (a server fault) said nothing. It is now said by name.
- **Balances that don't meet** across a hole of 8 to 15 days, too short to be a missing month, were not said.
- **A year taken for an account:** `statements-2024-01.pdf` read as account 2024. And when no digits can be read
  from the statement, four digits before the extension no longer choose the account; the person is asked.
- Answering one account question renewed the import key of every file; now only of the files it moves. A file dropped
  beside the drop area no longer opens in the browser and takes the page with it.
- **A row dated in the wrong year still added up.** December read as next December widened the statement's
  period to a year and would have imported. A row more than 7 days outside the printed period is now one to fix.
  When most rows are outside, the period is taken as misread and the rows' days are used.
- **Rows left out without a word.** The first statement of an account, when it starts in the year before, showed
  as ready with those rows dropped. It now says so, with **Keep Them**.
- **A wrong account could not be put right** before importing. The fix screen has the account, and **Leave This
  Statement Out**; changing the account makes a new key and checks again without a read. Dropping a left-out
  file again brings its reading back instead of paying for it.
- **A dead end:** a file name and a statement with two endings nobody has, and no accounts yet, offered nothing.
  It now offers **Add This Account**. Digits known only from the reading ask to be checked first.
- **The fix screen moved its warnings** to the wrong rows after **Add a Row Before**, and stayed locked when a check
  got no answer.
- The second copy of a file counted as "in"; months still to read showed as "to fix"; a file over 4 MB had no words
  on Check; files dropped there showed no cost, and a CSV dropped there was not shown; **Download 2022** was offered
  for rows that had been left out.

**Departure from the design:** when no digits can be read from the statement but the file name says the account in
words (`checking.5129`, `statements-5129-`), the name is used without asking. The account shows above the month and
can be changed before importing.

**Decided:**

- **The daily balance table is read into its own field** (`daily_balances`, kept as `daily`). When a statement that
  prints no balance beside its rows does not add up, the preview answers `doubtDays` and the fix screen names the
  days, shows their rows and offers **Add a Row** there. It is only a hint: the add-up check alone decides. This
  changed the prompt and the tool after the trial's re-read, so **the new prompt has not met a real statement**.
- **Download CSV sits beside each account's progress** in the year view, for whoever can read it, helpers included.
  Hidden accounts download too, since that view shows their rows.

**For the walk to check:**

- Re-read two or three real checking statements first: same rows as before, no $0 rows, the day table filled in.
- Drop files on the sheet, beside the list, and on Check; three accounts at once; an account that isn't here yet.
- Fix: a missing row in a statement with a day table, then **Check Again**; change the account; leave one out and drop
  it again; close with something typed.
- Switch community while reading, and leave the page while reading: no read after the current one.
- Stop and close while reading, reopen, reload the page, carry on: the credits used must not go up twice.
- A statement from Dec 30 to Jan 31, as the first one and after an older one.
- 375 wide: the month strip, the account select, the footer's buttons, the fix rows, Download CSV in the progress list.
- Load one downloaded CSV into QuickBooks or a spreadsheet; an account-year with a missing month.
- The cost shown against the credits used. By the trial's figures it is probably on the high side.

### Phase 5b: screen walk (2026-12-30)

`payments-test` only, dev server, desk and 375 wide, made-up PDFs. **No model read in this pass:** the community had no
AI credits (the read was refused before charging, and the files stayed unread). Readings matching the PDFs were put
where the wizard keeps paid ones, so everything after the read ran for real against the server.

**Worked:** eight files dropped at once over two accounts and a CSV; an account that isn't here yet, added in place;
an unnamed file; a misread account ending, asked; a missing month; a month that doesn't add up, with the day named,
fixed with **Add a Row**; a December row left out and **Keep Them**; close with something typed asks first; 8
statements imported; CSVs for 2023 and 2024 with the expected rows; a dropped file already in Past Years; removing
the statements and the added account put the years back to what they were. At 375 nothing is wider than the screen.

**Fixed:**

- A 502 from the gateway reached the SDK as success: "Account added" with no account, and the unnamed file was filed
  under it. `directusFetch` now answers such a reply as an error (any write could have done this).
- `savings-9999-2023-01.pdf` did not count as naming 9999: digits before a date were ignored even when no year
  starts with them.
- Nine missing months made nine cards: a run of them is now one line.
- The fix screen said "doesn't add up" twice and then "5 new rows to import".
- A file in an account question could not be removed before paying to read it.
- Smaller: a missing space in the footer total, balances without cents, the PDF's thumbnail column, "Show All 1
  Rows", the credits message twice.

**Guide:** "Bring in your bank history" now describes these screens; "Bank history into QuickBooks" shows to setups
B and C only (the guide tests keep the name out of the others).

**Real reads, later the same day:** 1,000 credits granted to `payments-test` (958 left). Three made-up statements
read by the model: rows, balances, the daily balance table, the last four and a month with no activity all right.
**Stop** ended the run after the file being read; a reload and the same drop brought that reading back, and only the
other two were read. 42 credits used in all. May's missing row was named by its day, fixed, imported and removed.
The wizard quoted 1,368 for them: the figure was 456 a statement, now 306 (the trial's real ones averaged about 235;
a free account pays about a quarter).

**Not walked:** a community switch or leaving the page while reading; loading a CSV into QuickBooks. The current prompt on real statements is covered by the re-read under
"Trial results".

### A wrong account ending after the import (2026-12-30)

The 75-statement import still met endings read one digit off. The text layer does extract (checked on
this computer over 108 real checking and savings PDFs, no model): each statement's own 15-digit
zero-padded number is on every page, and only it is.

- `read-pdf` now takes the ending from that text (`accountEndingFromText`, `settleEnding`) when the model
  is silent or one digit off. Further apart, it answers none and the person is asked, unless the file
  name says the account in words. A scan has no text: the model's reading stands.
- An answer to "which account is this?" still holds for later files read with the same digits, but each
  one placed that way is now said on **Check and fix**, with **Check**.
- The function answered right on all 108, none wrong or unanswered. Not run against a model or on screen.

## Open for Peter


- Importing 2023 and 2024 into 1033 Lenox: through the app's screens, after your yes in that session.
