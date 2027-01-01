# Spec — Bring in bank history (C.1)

Written 2026-12-29 from the trial's findings F1 to F20 and F21, added after it (`docs/plan-bank-history-import.md` §8) and a read of the code. Peter's calls C1 to C9 are in the plan's §7; calls this spec took are there too, C10 to C20.

This spec changes parts of `docs/spec-past-books.md` (§2.4, §2.6, §4.1) and `docs/spec-bank-learner.md` (§4). Where they differ, this one wins, and the package that builds the change corrects the older line.

**No schema change.** No new field, collection or stored choice. Two things would need one and are left out: a loan-payment kind or category (F18), and descriptions over 200 characters (F1).

## 0. Who builds what

| Package | Session | Findings and items | Section |
|---|---|---|---|
| D.1 | S4 | F1, F9, F15; account from the file name | §2 |
| D.2 | S4 | F2, F3, F8, F16, F19 (with C3), F21 | §3 |
| D.3 | S4 | Check number and bank type; F4, F5, F12, F17, F20 | §4 |
| E.1 | S5 | F10, F11 | §5 |
| E.2 | S5 | F6, F13, F14, F18 | §6 |
| E.3 | S6 | F7 | §7 |
| E.4 | S6 | Split across homes; Still to Explain | §8 |
| G.2 | S8 | The guide page | §9 |

F4, F5 and F12 are in D.3, not E.2, because S5 and S6 both build on them.

**S6 starts after S5 is merged, not beside it (C20).** E.3 and E.4 add to `Payees.vue`, which E.2 creates, and E.3 is not done until an unknown sender can be answered there. They also share four files. Each keeps to its part:

| File | S5 (E.1, E.2) | S6 (E.3, E.4) |
|---|---|---|
| `core/server/utils/past-lines.ts` | `labelRows`, `clearRows`, the pair part of `suggestionsFor` | one new argument on `suggestionsFor` (`homeOf`) |
| `core/shared/bank/row-lines.ts` | the `expense` direction, the bank's-own-words suggestion | one new fact in `SuggestFacts` (`home`) |
| `app/components/PastBooks/LineEditor.vue` | the vendor field | the home part and the buttons under the lines |
| `app/components/PastBooks/Worksheet.vue` | the panels above the list | the view tabs (from `VIEWS` in `past-years.ts`) |

## 1. Test fixtures

D.1 writes them; later packages add rows only if they must. A script, `tests/fixtures/statements/make-chase-fixtures.py`, makes three files in the Chase layout. **Every name, amount and number is made up.** Never copy a row from the real files.

The layout:
- Header: `Details,Posting Date,Description,Amount,Type,Balance,Check or Slip #`.
- Newest first. Dates `MM/DD/YYYY`. Amounts signed, no `$`, no thousands commas.
- **Every data row ends with one extra comma**, so it has one more cell than the header.
- A pending row has a blank balance.

| File | Account | Holds |
|---|---|---|
| `Chase1111_Activity.csv` | Operating ••1111 | 2 pending rows on top; 8 rows from the last two days of 2024; the rest 2025; an `ORIG CO NAME:` description over 300 characters; 44 rows of one waste company; Zelle from 6 people, one of them on no home; 5 `REMOTE ONLINE DEPOSIT #          1` rows with a slip number; fees; bill payments (`Online Payment 20000000001 To Sample Locksmith 01/12`); one `Credit Return: Online Payment …` |
| `Chase2222_Activity.csv` | Special assessment ••2222 | Transfers from 1111, one back to it, 2 from an account ending 4444; interest; a wire fee |
| `Chase3333_Activity.csv` | Reserve ••3333 | Transfers from 1111; interest |

Two transfers from 1111 to 2222 share a day and an amount, and only their transaction numbers differ. Transfer wording:

- `Online Transfer to MMA ...2222 transaction#: 20000000001 03/05`
- `Online Transfer from CHK ...1111 transaction#: 20000000001`
- some with two spaces before `CHK` or `MMA`, as the bank does.

Also `Chase3333_Activity.qbo`: the same rows as OFX 1.x, with `NAME` cut to 32 characters and the rest in `MEMO`.

## 2. D.1 — Recognise the bank

### F1 (blocks): a long description stops the whole import

**Cause.** `NAME_MAX` in `core/shared/bank/statement-import.ts:71` is 255. The column `bank_transactions.name` holds 200 (`scripts/create-bank-feed.ts:301`). Directus refuses the whole request of rows.

**Fix.** Set `NAME_MAX` to 200 and correct its comment. `statement-pdf.ts` uses the same constant. What is cut is trace numbers at the end; the original file stays attached. Widening the column would be a schema change and is not needed.

**Test.** The 300-character row imports, and its stored name is 200 characters. Its payee key is the same as the key of the full text.

### F9 (slows): no Chase layout

**New pure file** `core/shared/bank/bank-layouts.ts`:

```ts
export interface BankLayout { key: string; bank: string; headers: readonly string[]; map: ColumnMap }
export const BANK_LAYOUTS: readonly BankLayout[];                                     // Chase only, for now
export function layoutFor(headers: readonly string[]): BankLayout | null;             // same names, same order; case and outer spaces aside
```

- Chase's map: date `Posting Date` as `MM/DD/YYYY`, description `Description`, amount `Amount`, balance `Balance`, check `Check or Slip #`, bank type `Type`.
- `ColumnMap` gains two optional names, `check` and `bankType`. `column_map` is JSON, so nothing changes in Directus. `columnMapProblem` ignores them when absent and drops one that names no header.
- `prepareStatement` picks the map in this order: the one sent, the recognised layout, the one remembered for the account.
- `preparedOut` answers `bank: "Chase" | null`, null when a map was sent.

**On screen**, above the proof: "This is a Chase file. Its columns are already matched." Change Columns stays. It works on a phone too, since no mapping is asked for.

### F15 (slows): `.qbo` is greyed out

- `UploadSheet.vue`: add `.qbo` to `accept`. Label: "Statement file (CSV, OFX, QFX, QBO or PDF)".
- `core/server/utils/private-uploads.ts:57`: add `qbo` to the `ofx` name pattern, or the stored file is renamed `….qbo.ofx`.
- Every message that says "CSV, OFX or PDF" becomes "CSV, OFX, QFX, QBO or PDF" (two in `past-books.ts`, one in `UploadSheet.vue`).

### The account, from the file name (plan §3 item 4)

- A pure `last4FromFileName(name)` in `bank-layouts.ts` reads `Chase1111_Activity….csv` as `1111`. Chase's pattern only.
- If no account is chosen and exactly one has that mask, the sheet chooses it.
- If none has it, under the account field: "This file is for an account ending 1111. Add that account first, or choose the one it belongs to."
- If the chosen account has different digits, the existing `mask_differs` warning shows. `prepareStatement` adds it from `upload.filename` for a CSV, as it does for OFX. It warns and never refuses.

**Done when** the three `.csv` files preview with no column question, and the `.qbo` can be picked and finds every row already here.

## 3. D.2 — Pending rows, stray days and what cannot go in

### 3.1 One way to leave rows out

F3, F16 and F19 all leave rows out of a file and still prove the rest. One pure function in `statement-import.ts` does it:

```ts
export interface LeftOut { pending: StatementRow[]; earlier: StatementRow[]; later: StatementRow[] }
export function trimStatement(s: ReadStatement, cut: { from?: string | null; before?: string | null }): { statement: ReadStatement; leftOut: LeftOut };
```

1. **Pending** rows go first (F3), inside `readCsvStatement`: it takes the closing balance and `periodEnd` from the newest row, so they must be gone before that. It answers them as `pending` on `ReadStatement`, and `trimStatement` passes them on.
2. Rows dated before `from` go to `earlier`. The opening balance grows by their sum, and `periodStart` becomes `from`.
3. Rows dated on or after `before` go to `later`. The closing balance shrinks by their sum, and `periodEnd` becomes the day before `before`.

For the other two, the same sums apply to a CSV, an OFX file and typed balances, so `prepareStatement` cuts after it has settled the two balances. If a balance is still missing, `needs_balances` comes first. The "every row is late" check comes before both. The proof, the dedupe and the running-balance check then run on what is left. A row keeps its `n`, so its stored id does not change.

`preparedOut` gains `leftOut: { pending, earlier, later }`, each a count, and `earlierFrom` and `laterFrom`, the two dates. The upload takes two new fields, `keepEarlier` and `onlyBeforeStart`, both `"1"` or absent. The import runs the same code as the preview, so both must send them.

### F3 (blocks): blank balances on the newest rows

**Rule.** In file order, take the unbroken run of rows with a blank balance at the **newest end**. They are pending if at least one other row has a balance. The newest end is the top when the first row's date is later than the last row's, the bottom when it is earlier, and whichever end has the blanks when they are equal. Decide this before `inDateOrder` sorts.

- A file with no balances at all is unchanged: it still asks for them.
- A blank balance in the middle is not pending. The row stays and the sum decides.
- An OFX file has no pending rows to find. Chase leaves them out of it.

**On screen**, under the counts: "2 rows are still pending at the bank and were left out. They will come in with your next download." For one: "1 row is still pending at the bank and was left out. It will come in with your next download."

### F16 (slows): one late row refuses the whole file

The `after_start` state keeps its refusal and gains a button, unless every row is late.

> 426 rows are dated on or after Jan 1, 2026, when your books start. Those belong in your books, not here.
> **Upload Only the Earlier Rows**

The button sends `onlyBeforeStart` and reads again. The ready screen then says: "426 rows dated Jan 1, 2026 or later were left out." If every row is late: "Every row in this file is dated on or after Jan 1, 2026, when your books start, so there is nothing to upload here." The list of ten rows goes.

### F19 and C3: the last days of an earlier year

F19 is polish, but C3 needs it, so it is built.

**Rule.** The file has stray days when all of these hold:
- its first row falls in an earlier fiscal year than its last row;
- the rows before the second fiscal year span 7 days or fewer, up to that year's first day;
- the account has no stored row dated before that day.

They are left out by default (C14). **On screen**, a ticked box: "Leave out 8 rows from before Jan 1, 2025, so your history starts on the first day of the year." Clearing it sends `keepEarlier`. The date is the fiscal year's first day (`fiscalYearRange`), not always 1 January.

### F8 (slows): rows go into a closed year without a word

`statementSpecs` also reads the community's `past_years` and typed months (`yearSpecs`). After the dedupe, look at the fiscal years of `toWrite` only. A file that adds nothing is still kept as proof.

New state `year_refused`, 409 on import, with `years: [{ year, reason, message }]`:

| Reason | Words |
|---|---|
| closed | "2025 is closed, so nothing can be added to it. An admin can reopen it from Past Years." |
| typed totals | "2025 has monthly totals entered by the board. Remove them first; a year is kept one way or the other." |
| earlier records | "2025 already holds earlier records loaded from another system." |

Use `yearRefusal` in `past-lines.ts` for the last two, so labelling and uploading agree. `past-lines.ts` already imports `past-books.ts`: if the import back causes a cycle, move `yearRefusal` and `typedYearsOf` to a small util of their own.

### F2 (blocks): no books start date

This stays a refusal. The date decides which rows are history, so it cannot be guessed. The trial read this from the code only. D.2 tries it on a test in which the community has no date, and makes the words say what to do.

- The Past Years card. Title: "When do your books start?" Text: "Past Years holds what happened before that day. Choose it once, then upload your statements." Button: **Choose the Start Date**, to `/admin/payments/opening`.
- The upload sheet's `no_start` state says the same, with the same link.
- `StatementAccounts.vue`: "Choose your books' start date first. Only the months before it are uploaded."

**A saved draft date is enough.** The books do not have to be open and `books_start_date` can stay empty: `booksStartFrom` reads the draft's date. Nothing on these screens may ask for the books to be opened. 1033 has a draft date of 2027-04-01 since 2026-12-29 (C5).

**The draft needs one named account line.** `books_openings` has no date column, so the date is kept on each statement line (`storedStatementLines`). With no lines the date is lost. The page already asks for a name on every line and will not remove the last one; keep both. Balances can stay at zero.

- On the opening page, under the start date: "To save the date for Past Years, name one bank account below and press Save Draft. The balances can wait." Shown only while no date is saved.
- `PUT /api/org/money/opening` accepts an empty `statementLines` and answers `saved: true` although the date is not kept. Refuse it: "Name at least one bank account, so the start date is kept."
- Test: a draft with one line at zero and no `books_start_date` gives a start, and the upload is not `no_start`.

### F21 (slows): Past Years is off, and nothing says what turns it on

**Cause.** Past Years needs Payments or Funds on (`requireAnyModule(["payments", "funds"])`). The Records level has neither. The nav hides the entry and the routes answer 404 `module_off`, whose only words are "Not found". The opening page has the same gate, so the level comes before the start date.

**Collect is enough**, with its Payments switch on; Track also works. The gate stays as it is (C19).

`Worksheet.vue` reads the refusal's `reason`. For `module_off` it replaces "Past Years isn't available" and its Try Again button. Title: "Past Years is off".

| Who and when | Words | Button |
|---|---|---|
| Admin, level is Records | "Your community is on Records, which only holds posted reports. Choose Collect or Track to bring in your bank history." | **Choose a Level**, to `/admin/settings/features` |
| Admin, any other level | "Turn on Payments in Features to use Past Years." | **Open Features**, same page |
| Anyone else | "An admin can turn it on in Setup › Features." | none |

- The level comes from `financeLevelOf` on the community's `modules`, already loaded on the client. A lock by HOA Connect is explained on the Features page.
- Any other failure keeps today's title and Try Again.
- So that an admin on Records can learn it exists, the Collect card's text in `core/shared/finance/levels.ts` becomes: "Dues, charges, online payments, expenses and past years' bank statements, with reports posted beside them."
- Never change the level from Past Years: it turns on other pages too.

Test the three cases, and that a 500 still shows Try Again.

**Done when** `Chase1111_Activity.csv` proves with nothing typed, its 2 pending and 8 stray rows left out and said so.

## 4. D.3 — Keep what the bank said; labels that save and clear

### Check number and bank type (plan §3 item 12)

- `StatementRow` gains `check` and `bankType`, both optional. A CSV reads them through the map; OFX reads `CHECKNUM` and `TRNTYPE`.
- A pure `bankNote(row)` writes them to `bank_transactions.note` on import: "Slip 1042 · Check deposit". The number is a "Slip" on money in and a "Check" on money out. At most 500 characters.
- Known Chase types get plain words in `bank-layouts.ts`: `ACCT_XFER` Account transfer, `ACH_CREDIT` and `ACH_DEBIT` Electronic payment, `ACH_PAYMENT` and `BILLPAY` Bill payment, `CHECK_DEPOSIT` Check deposit, `CHECK_PAID` Check, `DEPOSIT` Deposit, `FEE_TRANSACTION` Bank fee, `QUICKPAY_CREDIT`, `QUICKPAY_DEBIT`, `PARTNERFI_TO_CHASE` and `CHASE_TO_PARTNERFI` Zelle, `WIRE_INCOMING` Wire. OFX has its own short list: `CHECK` Check, `DEP` and `DIRECTDEP` Deposit, `INT` Interest, `FEE` and `SRVCHG` Bank fee, `XFER` Account transfer; `CREDIT`, `DEBIT` and `OTHER` say nothing and are left out. Any other type is written in lower case with spaces.
- The year route reads `note` and answers `bankNote`. `Row.vue` shows it in the muted line under the name. It is not one of the row's notes (`past_row_notes`), which are people's.

### F4 (blocks) and F12 (slows): "Choose a fund", though the account has one

**Cause, one for both.** Adding an account with Operating chosen stores `fund: null`, because an empty fund reads as Operating everywhere else (`FundSelect.vue`). Past Years reads that null as no fund. So the label form starts at "No fund", and Confirm on a group is refused.

**Fix.** A pure `accountFundOf(account, funds)` in `row-lines.ts`: the account's fund, else `operatingOf(funds)` from `past-year-figures.ts`. The year's totals already count a line with no fund that way, so the label and the totals agree.
- The year route reads `kind` on funds and answers each account's fund through it. `draftsFor` then starts right with no change.
- `labelRows` builds its `accountFund` map through it (`labelSpecs` reads `kind` too).
- `normaliseLine` fills an empty fund from the account for `expense` and `other_income` too, as it does for interest and fees. Then no route can be refused for a fund the account already has.
- Only when funds are on. With funds off, nothing changes.
- `past-review.ts` takes its `ownFund` from the same function.

In the form, the empty choice reads "The account's fund" for every kind but an owner payment, where it stays "No fund".

An owner payment with no fund stays not split, as today. Split by Fund and the rates decide it.

**Which fund is suggested.** In Past Years, payee memory's fund is used only for rows on an Operating account. On any other account the suggestion takes that account's fund, so one contractor paid from two accounts is not put in the wrong one.

**Test.** On an account stored with no fund and funds on, a group confirms with nothing labelled before, and its lines carry Operating.

### F5 (blocks): Clear Label leaves the home behind

**Cause.** `clearRows` takes the lines off and keeps the row's `unit`. The remove route counts a `unit` as a label.

**Fix.**
1. For an **uploaded** row, `clearRows` also empties `unit`, `vendor`, `party_by` and `party_at`, through `writeRowParties` with `party: null`. No screen but labelling sets them on an uploaded row. A bank feed row keeps its party, as `spec-past-books.md` §4.1 says; add this exception there.
2. **Relabelling has the same fault.** `labelRows` leaves the old `unit` when the new lines name no home: an owner payment changed to other income keeps its home. For an uploaded row whose lines name no home, write `party: null` there too.
3. The remove route stops counting an uploaded row that has a home or vendor and no lines. That frees rows cleared before this fix. `past-books-imports.test.ts` expects the old rule; change it.
4. The worksheet's `clear()` also sets `row.unit = null` for an uploaded row. The year route answers `uploaded: boolean`.
5. **Removing a labelled statement** no longer means clearing hundreds of rows by hand. When the remove route refuses with `import_in_use`, the screen asks again:

> **Remove the statement and its labels?**
> 212 of its rows are labelled. Those labels go too. This can't be undone.
> **Remove Both**

It sends `clearLabels: true`. The route then needs `canLabel` as well as `canUpload`, refuses if a labelled row is in a closed year, and still refuses a row with a `match_kind`. It takes the lines off the way `clearRows` does, so payee memory unlearns them and the ledger is posted again, and then removes the statement. Split the inner part of `clearRows` out for both to use.

### F17 (slows): an account cannot be removed, and a removed statement's file stays

**The file.** When a statement is removed and its report is still a draft, delete the report and the file and give the bytes back, as `financial-reports/[id].delete.ts` does for a draft. Share that code. A report that was published is withdrawn and kept, as today. The import row stays, `removed`, naming neither. The question becomes: "Its rows leave Operating ••1111, and the uploaded file is deleted."

**The account.** New route `DELETE /api/org/past-books/accounts/:id`, for `canUpload`, with `write: true`.
- Only an account kept from statements. Otherwise 409: "This account is connected to your bank. Manage it on Bank."
- Only with no statement and no row left. Otherwise 409: "Remove this account's statements first."
- It first deletes the reports and files of the account's removed statements, but only those that were never published (`published_at` empty, `source: bank`, audience board). This clears what the trial left behind.
- Deleting the account takes its removed import rows with it (`CASCADE`).

**On screen**, on an account with nothing uploaded: **Remove Account**, then "Remove Trial Chase ••1111? Nothing is uploaded to it. This can't be undone."

### F20 (polish, two lines)

`chosen` starts from `?year=` when that year is in the list, and `chooseYear` writes it with `router.replace`.

**Done when** a note shows on a row after upload; a group confirms on an Operating account with nothing labelled before; and an owner payment labelled, then cleared, lets its statement be removed.

## 5. E.1 — Transfers

Replaced on screen by one list: `spec-past-years-answer-list.md`.

### F11 (slows): pairs the bank's own number would settle

**Cause.** `proposeTransferPairs` drops ties, and two same-day transfers of the same amount tie. The bank gives both sides of a transfer the same transaction number.

**New pure file** `core/shared/bank/transfer-text.ts`:

```ts
/** "Online Transfer to MMA ...2222 transaction#: 20000000001 03/05" */
export function transferTextOf(name: string | null | undefined): { direction: "to" | "from"; last4: string; ref: string } | null;
```

`proposeTransferPairs` gains optional `refOf` and `maskOf` in its options. The bank feed and the month check pass neither and are unchanged.
1. **By number first:** the same number, opposite amounts, two accounts. No date window and no tie.
2. **Then as today**, for the rest, with one rule more: a row that names an account's last four pairs only with a row on that account.

### F10 (slows): one side at a time

**Saving one side labels both.** In `labelRows`, a `transfer` line that names an `otherRowId` adds the other row to the same write, as a transfer that points back, when that row:
- is in the community, on another account, for the opposite amount;
- has no lines;
- is in a year that is open and kept from statements.

If not, the other row is left alone and the first side still saves. The rows are read before the check, so `labelSpecs` takes the other ids too. `lines.put.ts` answers `rows` as well as `row`; the worksheet's `apply` already takes a list and skips a row that is not in the year shown. A helper's suggestion never adds the other side.

**Clearing one side clears both**, when the other side is a single transfer line that points back and its year is open.

**The other side keeps its suggestion.** `suggestionsFor` also offers, as a partner, a row whose only line is a confirmed transfer with no other row. This happens when a statement is removed and uploaded again.

### The panel

New `app/components/PastBooks/Transfers.vue`, above the payee groups, shown to whoever may label. Its rows come from the year answer.

**Pairs:**

> **Moved between your accounts**
> 149 transfers, $412,300.00. Each one left one account and reached another.
> **Confirm All 149** · Show Them

- It counts pairs, not rows. A pair with one side in another year counts once.
- Show Them lists the pairs: date, from, to, amount.
- Confirm All sends one side of each pair to `lines/bulk`, in requests of 200, so that both sides stay within the 500-row limit. The screen says "149 transfers labelled".

**Why a press and not on upload (C10).** Plan §3 item 7 says "without asking". This spec asks once, for all of them. Nothing in Past Years counts until a person confirms it, and the Secretary may upload but not label. One press costs a second.

**Waiting for a statement.** A transfer that names an account the community has, with no partner found: "23 transfers are waiting for the statement of Reserve ••3333." No button.

**An account that is not here:**

> 2 transfers came from an account ending 4444, which is not in HOA Connect.
> **Add That Account** · **Leave It Out**

- Add That Account opens the add form with the last four digits filled in.
- Leave It Out labels them `transfer` with the note "From an account ending 4444, not in HOA Connect" ("To …" for money out). It is not labelled Not ours: that would say the money is not the community's (C11).

**Done when** the three fixtures leave no unpaired transfer except the two from 4444, and two presses label every one of them.

## 6. E.2 — Label by payee

### F6 (blocks): one answer for many rows

Replaced on screen by one list: `spec-past-years-answer-list.md`.

**What the code shows.** Ticking rows does bring up **Label 3 Rows** (`Worksheet.vue:753`, with a component test). In the trial's picture the box that is ticked is a payee group's, not a row's. Both kinds of box sit on one screen and look the same, and the row button shows only after a tick. E.2 first ticks two rows in the browser. If the button does not come up, fix that as well and say so in §8.

The real gap is that only payees with a built-in guess are ever offered. The fix is a panel with every payee in it.

**New pure file** `core/shared/bank/past-payees.ts`:

```ts
export interface PayeeGroup {
  id: string;                      // `${in|out}|${payeeKey}`, or `bank|interest`, `bank|fee`
  label: string; direction: "in" | "out"; rowIds: string[]; totalCents: number;
  suggestion: RowLine | null;      // only when every row has the same one
}
export function groupByPayee(rows: readonly PastRow[]): PayeeGroup[];   // most rows first, then most money
```

- Rows with no lines only. Transfers are left out (§5), and so are rows that name no one (§8).
- **People and bill payments are included.** `payeeKey` marks "Online Payment … To X" and Zelle as a person's, and today's grouping skips those. That hid every bill-payment vendor. The rule against sending such names to a model stands, and nothing here sends any.
- "The same suggestion" means the same kind, home, category and vendor. Rows with different ones have none in common.

**New** `app/components/PastBooks/Payees.vue` takes the place of `BankPayeeGroups` in the worksheet. The bank feed keeps its own.

> **Who the money was with**
> Answer once for each. It labels all their rows, and is remembered for the next statement.
>
> **Sample Waste** · 44 rows · $11,928.00 out
> Suggested: Utilities · Sample Waste **Confirm** · **Change**
>
> **Sample Locksmith** · 3 rows · $640.00 out
> **Label All 3**

- No tick boxes, so nothing is mistaken for a row's box.
- Confirm shows when the suggestion would save as it stands. Change and Label All open `LineEditor` in `bulk` mode under that payee, starting from the suggestion. `firstDrafts` drops the suggestion in bulk today, so give it a `seed` prop.
- In bulk the fund starts as each row's own account fund, and the form says whether the rows keep their own or all take one (F23).
- Payees with Confirm ready come first (F26). Replaced on screen by one list: `spec-past-years-answer-list.md`.
- The panel sits above the list's view tabs; See the Rows moves the page to the list (F25).
- The first 10 show, then **Show All 73**. The heading counts what is left: "41 payees left". When none are: "Every payee is labelled."
- **See the Rows** filters the list to that payee. `RowFilters` gains `payee`.
- After saving, the panel keeps its place on the page and focus moves to the next payee.
- More than 500 rows go in several requests.
- On a phone: Confirm only, as the worksheet does today.

**Remembering** is already there: `learnFromRows` for expenses, fees and interest, `payment_names` for homes. E.2 adds nothing to it.

**Select all shown** covers the 200 rows on the page. When more match, add: **Select All 494**.

### F13 (slows): add a vendor from the line

`LineEditor.vue`: use `VendorsPicker` in place of the vendor list. It searches, offers near matches, and adds a vendor in one press.
- `seed` is the payee's label, `category` the line's category. `label` is the chosen vendor's name.
- When a vendor is picked and the category is empty, take the vendor's usual category.
- A new vendor is added to `year.vendors`, so its name shows. Emit `vendor-added`; the worksheet adds it.
- The vendor routes need `money:enter` and the Expenses module. The year route answers `canAddVendors` from those two. Without it the plain list stays, shown only when there are vendors.

### F14 (slows): interest, fees and few built-in vendors

- **The bank's own words.** A pure `bankOwnKind(name, amountCents)` in `row-lines.ts`:
  - money in that starts `INTEREST PAYMENT`, `INTEREST PAID`, `INTEREST EARNED` or `INTEREST CREDIT` is `bank_interest`;
  - money out with the word `FEE` or `SERVICE CHARGE`, no `ORIG CO NAME:` and no "payment to" or Zelle, is `bank_fee`.
- `suggestLines` offers it after memory and before the vendor pack, with `suggestedFrom: "pack"`, a value already stored. Reason: "The bank's own words".
- `groupByPayee` puts them in two groups, "Interest from the bank" and "Bank fees". Fees worded differently go in one group.
- **The vendor pack** gains national and Florida names. `utilities`: Breezeline, Comcast, Xfinity, Spectrum, AT&T, TECO Peoples Gas, Florida City Gas. `maintenance`: Otis, Kone, Schindler, TK Elevator. `insurance`: Citizens Property. Check each against `payeeKey`'s form with a made-up description. No local company goes in the pack.

### F18 (slows): refunds, returned payments and loan payments

**A refund from a vendor, or a payment that came back: built, with no new kind.** An `expense` line may be on money in, **on an uploaded row only**. It lowers what was spent.
- `lineRefusal` and `suggestLines` allow a money-in `expense` when the row's source is `upload`, and refuse it with `sign` otherwise. The live books read a bank feed row's lines and throw on an expense that is money in (`derive-bank.ts:133`); they skip uploaded rows.
- `kindsFor` offers it for money in when every row is uploaded (`uploaded`, from D.3), labelled "Refund or returned payment". `refusalText` passes the row's real source; today it always says `upload`. It needs a category and takes a vendor, like any expense.
- The fund figures need no change: they already add signed cents to `spent`.
- `yearSummary` lists it under money in as "Refunds: Utilities". Its key must differ from the expense's.
- `pastYearFigures` gives it to the dashboard as other income, as it does now for any money in with a category it does not know. The total is right and the dashboard is not touched.
- "This Is the Account I Uploaded" (`same-as.post.ts`) moves an uploaded row's lines onto the feed's row. Refuse the merge while such a pair has a money-in `expense` line: "Some refunds are labelled on the uploaded rows. Clear those labels first." Name the rows, as `rows_labelled_twice` does.
- Wording that starts `Credit Return:` is suggested as this kind, with the category and vendor that payee has in memory for money out.

**A loan payment: left out.** A kind or category of its own is a stored choice, which is a schema change. Until Peter wants one, a loan payment is an expense, category Other, with the lender as its vendor, so its total can be read by vendor. The guide page says so (§9).

**Done when** 44 rows are labelled in one action on the fixture, from a payee with no built-in guess, with a vendor added on the way.

## 7. E.3 — Owners by name

### F7 (blocks): owners are never suggested and a sender is not remembered

**Cause.** Labelling a Zelle to a home does save the sender's name on that home (`payment_names`, through `writeRowParties`). Past Years never reads it back. Nor does it read the names of the people on each home.

**New pure file** `core/shared/bank/past-homes.ts`:

```ts
export interface HomePerson { unitId: string; first: string; last: string; from: string | null; to: string | null; owner: boolean }
export interface HomeFacts {
  confirmed: ReadonlyMap<string, ReadonlyArray<string>>;   // payee key → homes on its confirmed money-in rows
  names: readonly PaymentNameFacts[];
  people: readonly HomePerson[];
}
export type HomeAnswer = { unitId: string; reason: string } | { choose: string[]; reason: string } | null;
export function homeOfSender(row: { name: string; date: string; payeeKey: string }, facts: HomeFacts): HomeAnswer;
```

Money in only, and only for a row that names someone. The first source that finds a home decides:

| # | Source | Reason on screen |
|---|---|---|
| 1 | The homes on this sender's confirmed rows | "Labelled Unit 4 before" |
| 2 | Saved names on payments, in use that day (`suggestParties`, homes only) | "A name saved for Unit 4" |
| 3 | A person on the home that day | "Jane Sample owned Unit 4 then" or "… lived in Unit 4 then" |

- **One home** is a suggestion: `owner_payment` for that home, `suggestedFrom: "same_payee"`, never strong.
- **Several homes** is no suggestion. If one of them has dues equal to the amount, the dues rule still offers that one. Otherwise the payee's line says "Jane Sample is on Unit 4 and Unit 7. Choose the home."
- Source 1 comes first so that a corrected label wins over an older saved name. Clearing a label does not take the name off the home: source 2 still offers it, as a suggestion only, until someone labels that sender otherwise or removes the name from the home.

**Matching a person's name:**
- The whole name, case, accents and punctuation aside: first and last name both present, as the first and last word, in either order ("SAMPLE JANE"). A middle name or initial between them is allowed.
- Two people joined by "and" or "&" match if either does.
- **Never by last name alone, and never part of a word.** Two people with the same name on two homes are several homes.
- By date: `start_date` on or before the row's date and `end_date` on or after it. An empty date is open. Skip links whose status is `archived` and that have no end date; an archived link with one is a past residency and counts (F22, C25). Owners and tenants both count.

**Wiring.** The year route adds two reads to its batch, `payment_names` (`PAYMENT_NAME_FIELDS`) and `hoa_member_units` (the fields `past-review.ts:59` reads). `confirmed` comes from the lines and rows it already has. Both go to `suggestionsFor` as `homeOf`. In `suggestLines` the new fact `home` comes after the row's own home and the transfer pair, and before the dues rule. If `payment_names` does not exist yet, read without it, as the feed does.

**Who sees it.** A past books helper reads this route too. The reason names a home and a sender the helper already sees on the row. Do not answer the lists of people or names.

**An unknown sender is asked once.** Their line in the payee panel has **Label All 12**. Its form starts at Owner payment with the home empty. Saving remembers the name for that home, for every later row and statement. This covers a relative, or a company that owns the home. E.3 adds one line under the home field in bulk: "Remembered: later payments from this sender will be suggested for this home."

**Done when** the fixture's five known senders are suggested on the right homes, one of them on the right side of a sale date, and the sixth is asked once and then suggested.

## 8. E.4 — Split a deposit; Still to Explain

### Split across homes

A deposit can be split today with Add Line, but the first line already holds the whole amount, so each one must be typed over. For an owner payment on one row, add beside Add Line:

- **Add a Home**: a new owner payment line with the home empty, and the category and fund of the line before. If the lines so far already add up to the row, all of them are set to equal shares, with the odd cents on the last.
- **Split Evenly**, from two lines up: equal shares again, after typing.

Adding a home does not change amounts a person typed that do not add up yet; the new line takes what is left. Use `spreadOver`'s arithmetic. Setting an amount keeps `setAmount`'s month sharing. "$0.00 left" and the refusal stay as they are. A split puts no home on the row and remembers no name (`spec-past-books.md` §4.1).

### Still to Explain

`VIEWS` gains `explain`, labelled "Still to explain", after Unlabelled. It keeps:
- rows with no lines, no suggestion and no payee key: a deposit slip, a withdrawal;
- rows with a line of kind `unexplained`.

A row that a Leave It Out or a label answers is gone from it. Above the list in this view:

> 103 rows, $231,400.00, that the bank gives no name for. They can wait: everything else can be labelled without them. The year can't be closed until each has an answer. A deposit slip or the month's management report says who paid.

Empty: "Nothing left to explain."

The payee panel ends with a link when there are any: "103 rows have no name from the bank. **See Them**". The slip number from D.3 shows on each row, which is how a treasurer finds the paper.

These rows are Not Labelled in every total, as today, and E.4 changes no figure. They never stop an upload, a label or the Summary. They do stop Close Year (`closeProblems`, `not_labelled`), and that rule stays (C18): a closed year with unnamed money in it would read as finished.

**Done when** a deposit split three ways adds up to the cent and saves, and the fixture's five deposits are the whole list once its payees are labelled.

## 9. G.2 — The guide page

Title: "Bring in your bank history". Put it where the app's other help is; if there is none, link it from the upload sheet as "How to get the file from your bank".

1. In Chase: open the account, choose Download account activity, file type CSV, and the longest range it offers. Do it once for each account.
2. Banks give about two years. For older years, upload the PDF statements.
3. Past Years needs the Collect or Track level (Setup › Features) and a start date for your books. A saved draft is enough. Then add each account and its fund, and upload its file.
4. Confirm the transfers, then answer once for each payee.
5. What is left has no name from the bank. Deposit slips say who paid.
6. A loan payment is an expense, category Other, with the lender as its vendor.
7. Download again later and upload the new file: rows already here are skipped.

G.2 checks step 1's words against Chase's page, or leaves them general.

## 10. What F.1 should know

- **The "90% labelled" bar is close to the limit.** The three real files have 113 deposits with no name (106 check deposits and 7 others), out of 1,223 rows, about 9%. Everything else labelled is about 91%. Score the bar on rows that name someone as well as on all rows.
- **Give `payments-test` people and vendors first**: made-up homes, people and vendors in the shape of the answer sheet, or E.3 cannot be scored. Never 1033's names.
- That community's books start on 2026-01-01. Upload Only the Earlier Rows now lets the real files in whole, with no 2025 copies and no cut descriptions.
- Use Remove Account on the three "Trial Chase" accounts. It also deletes the statement files the first trial left behind, which name 1033 owners.
- The counts in the plan's §3 are examples. 5129's file has 920 rows; 918 are finished.
