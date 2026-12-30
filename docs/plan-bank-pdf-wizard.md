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
| 1 | ☐ Accuracy trial: read real 2026 statements (all three accounts, the busiest months) with the app's own prompt, read only, and compare with the Chase CSVs | Sonnet | Counts in "Trial results"; faults named |
| 2 | ☑ Design the wizard, in "Wizard design" below | Opus | A builder can follow it |
| 3 | ☐ Build the wizard and fix what the trial found | Sonnet | Component, route and pure tests pass |
| 4 | ☐ Download as CSV (a statement, or an account-year): Date, Description, Amount (money in positive) | Sonnet | Tests; full suite and typecheck |
| 5 | ☐ Review, walk in `payments-test` with made-up statements, guide page, full suite and typecheck | Opus | Walk notes below; all green |

## Trial results

(phase 1)

## Wizard design

One door: **Upload Statements** opens the wizard for every file. PDFs go through it; a CSV, OFX, QFX or
QBO is handed to today's upload sheet. No schema change.

### Frame

- `app/components/PastBooks/StatementWizard.vue`, an `AppBottomSheet` `size="lg"`; same frame as
  `Dues/Wizard.vue`: "2 of 4 · Files" at the top, Back and one main button in the footer. One child
  component per step. Closing keeps everything until the page is left; opening returns to the same step.
- One wizard per screen, hosted by `Worksheet.vue` and `BankSettings.vue`. `StatementAccounts.vue` stops
  hosting an upload and emits `upload`. The Worksheet button is disabled only when there is no start
  date: having no account no longer disables it.
- Phone: every step works at 375. As today, adding an account is for a computer ("Add this account on a
  computer. Its files wait here.") and the PDF opens in a new tab on Fix.

### Step 1 · Accounts

"Which accounts are your statements from?" Lists each account ("Operating checking ··5129") with its month
strip (below), and **Add an Account** (`PastBooksAddAccountForm`). Nothing is chosen here: it only shows
what is in already. With no accounts: "You can add them now, or drop your files and we'll tell you which
are missing." **Next** is always on.

**Month strip** (`MonthStrip.vue`): one line per year, twelve small cells J to D, each In, Ready, To fix,
Not read or Missing. Colour is never the only sign: Missing is an outlined empty cell, To fix has a mark,
and each cell has an `aria-label` ("March 2023, missing").

### Step 2 · Files

- `AppDropTarget` (`:accepts="['Files']"`) plus **Choose Files**. "Drop all your monthly PDFs here, for
  every account at once." More can be added until reading starts, and again after it ends.
- Files are listed by account, oldest first, each with its month and a Remove. Before anything is paid for:
  1. **Account from the name.** Replace `last4FromFileName` with `last4sFromFileName` (keep the Chase
     activity rule): `statements-5129-`, a word such as checking, savings, account, acct or ending
     followed by four digits, or four digits just before the extension. Digits that match an account win.
     Digits that match none count only from the first two forms, so `2024.pdf` is never an account.
  2. **Account not here:** a group "Account ending 5129 isn't here yet" with **Add This Account** (the
     form opens in place with the digits filled). Its files join the new account.
  3. **No account in the name:** a group "We'll find the account when we read these". Nothing to choose.
  4. **No reading needed:** already filed (`markFiled`, against every account when unnamed), the same file
     twice (`markTwins`), or over 4 MB (`uploadSizeError`; the host refuses more, though the route says 5).
     A month whose name says it is after the books' start is set aside, with **Read It Anyway**.
  5. **Missing months**, from the dates in the names: "No file for April 2023. Add it now, or carry on."
- Cost, above the button, with `AiSpendMark`: "22 statements to read, about 310 AI credits. Longer ones
  cost more. Files already here are not read again." Main button: **Read 22 Statements**. The per-read figure
  is `PDF_READ_CREDITS`, corrected from the trial.

### Reading once, account or not

- `read-pdf` stops taking an account. It takes `orgId` and `file` and answers `{ pdf, last4, credits }`
  (`last4` is the same four digits an account shows). It refuses `no_start` **before** the AI call.
- The wizard then finds the account and calls the free `preview` route with `pdfStatement`. Choosing or
  changing an account only repeats the preview, so it never costs a second read.
- **The statement beats the file name.** If its digits match another account, the file moves there, with a
  note: "Moved: the statement says ··8373." If they match no account, it goes to "Account ending 8373 isn't
  here yet". If no digits were read, or two accounts share them, a select asks "Which account is this?",
  starting from the name's match. The browser does this check, so `mask_differs` goes for PDFs.
- Each reading is kept in `sessionStorage` (community id + SHA-256 of the file) until imported, so a reload
  and a second drop do not pay again. It holds only the stripped statement; clear it on a community change.
- A read that was charged but failed (`pdf_unreadable`, `pdf_too_long`) becomes a new status
  `could_not_read`, outside the main button's count. It offers **Read Again** (with the spend mark) and
  **Leave Out**. Today "Read the N Left" would pay for it again without saying so.

### Step 3 · Check and fix

Reading shows here: "Reading 5 of 22. Keep this page open." and **Stop**. A stop, no credits, or the
assistant being off keeps what was read and says why.

Per account: the month strip, one line ("19 ready, 2 to fix, 1 missing"), then only the months needing a
person. Ready months fold under **Show the 19 Ready**.

| What happened | Words | What they can do |
|---|---|---|
| Does not add up | "March 2023 doesn't add up: $412.00 is unaccounted for. A row may be missing or misread." | **Fix** |
| Rows or a balance not read | "Some rows couldn't be read." / "We couldn't read the starting or ending balance." | **Fix** |
| Missing, by date | "April 2023 is missing. March ends Mar 31 and the next statement starts May 1." | **Add the File** |
| Balances do not meet, no month missing | "May 2023 starts at $9,100.00 but April ended at $9,512.00. One of them may be misread." | **Check April**, **Check May** |
| Rows after the start | "3 rows are from after your books start." | **Leave Them Out** |
| Not in the bank feed, closed year, shared month | today's words | today's tick boxes, or none |

- `missingMonths(spans)` in `statement-batch.ts`: from each account's first to last month (dropped and
  already in), a month no statement covers. A statement covers the months from its first day plus 7 to its
  last day, so Dec 30 to Jan 31 is January and a quarterly one covers three. A missing month hides the
  `balanceGaps` message for the same break. Months before the first or after the last are never called
  missing: the account may have opened or closed.
- **Fix** opens `PdfFix` in the wizard, with **Back to the List**. Corrections use the free preview.
- A missing month or balances that do not meet never blocks the other months.

### Step 4 · Import

- "19 statements, 804 rows, Jan 2023 to Dec 2024. Every one adds up." Below: "3 stay out: March 2023 doesn't
  add up…". Main button: **Import 19 Statements**. Only `ready` months are sent, one at a time, oldest first
  per account, and the import route proves each again. If one is refused it goes back to step 3 and the
  rest carry on, except for refusals every month would meet (`refusesImports`).
- Then: "19 statements are in Past Years." with the month strip, **Download as CSV** per account and year,
  **Fix the 2 Left** when there are any, and **Done**.

### Two gaps in today's code to fix in phase 3

- **A month with no activity** (a quiet savings account) reads as `unreadable`, and past that check would
  read as `after_start` (0 rows of 0). A PDF with no rows, both dates and equal balances must be `ready`:
  "No activity". It writes no rows and is kept as proof. Compare its period with the start instead.
- **A statement crossing New Year** (Dec 30 to Jan 31) is previewed before the older month is in, so its
  December days look like strays and are left out. Send `keepEarlier` whenever an older statement of
  that account is in the drop or already in.

### CSV, OFX, QFX and QBO

`UploadSheet.vue` stays as the sheet for these, with its PDF and batch parts removed and a `file` prop. A
drop of one such file opens it straight away; among PDFs, each is listed under "Bank downloads" with **Open**.
Its answer block (adds up, counts, left out, strays, not in the feed) moves to `StatementCheck.vue`, used by
the sheet and by Fix. Its imports, column map and typed balances do not change.

### Download as CSV (phase 4)

- **A statement:** beside View File in Statements and Accounts.
- **An account and year:** in the account's heading there, one per year ("Download 2023 as CSV", with
  "10 of 12 months" when some are missing), and on the wizard's last screen.
- Columns `Date` (MM/DD/YYYY), `Description`, `Amount` (money in positive, no `$` or commas), via `toCsv` in
  `core/shared/export/csv.ts`, oldest first. The rows are the account's stored rows dated in the period, not
  only those the import wrote, so a month partly here already is still whole. Works on a phone; open to
  whoever can read Past Years. Year means the community's year, as elsewhere in Past Years.

### Files and tests (phase 3)

- New: `StatementWizard.vue`, its step components, `MonthStrip.vue`, `StatementCheck.vue`,
  `statement-wizard.ts` (state; replaces `pdf-batch.ts`). Delete `PdfBatch.vue`. The rules stay pure in
  `statement-batch.ts`: split `runBatch` into a read run and an import run, both stoppable.
- Pure tests: names to digits (both of Peter's forms, `2024.pdf`, digits like a year), `missingMonths`
  (New Year, quarterly, one gap), missing beats balance gap, a failed read is not read again by the run.
- Route tests: `read-pdf` without an account, `no_start` before any spend, a month with no activity,
  nothing imports that does not add up.
- Component tests: three accounts in one drop; an unnamed file finds its account with one read; an account
  added midway previews without a read; a wrong name moves; stop and carry on; a CSV opens the sheet.
- Rewrite the sheet, worksheet and statement-accounts tests that expect the batch. Use `AppButton`,
  `AppStatusDot`, `AppInput`, `useSaving`; no cards inside the sheet. Run lint, the touched tests,
  `audit:ai-marks`, `audit:ai-access`, `audit:saving-states`, `audit:raw-buttons` and
  `audit:unresolved-components`. `check:phone` runs in the phase 5 walk. Update spec §2.4 and §14.
- Words: never reconcile, parse, batch, proof, dedupe or mask on screen.

## Walk and review notes

(phase 5)

## Open for Peter

- Where are the 2023 and 2024 PDF statements? None were found on this computer.
