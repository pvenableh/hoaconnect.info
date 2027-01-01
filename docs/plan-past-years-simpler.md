# Plan — A simpler Past Years

Asked 2027-01-01: "I want this to be simple and as easy as possible for financial management."
Status: **Peter answered C1 to C6 on 2027-01-01 (see "Answers"). Built, SP.0 to SP.6. See "As built".**

Builds on `plan-past-years-labelling-speed.md` (2026-12-30), which made labelling faster. This plan
makes the screen smaller. Nothing stored changes, no route is removed, and no schema is touched.

## What the screen holds today

Counted from `PastBooks/Worksheet.vue` and a look at `payments-test` on 2027-01-01 (Rows only, years
2026 and 2023, at 375 and 1280).

| Part | Today |
|---|---|
| Page header | 6 actions: How This Works, Open Questions, Helpers, Load Earlier Records, Statements and Accounts, Upload Statements |
| Year bar | Year picker, a progress line and Download CSV per account, See Where the Money Went, Close Year |
| Sections | 6: Rows, Summary, Homes, Compare, Rates, Owners |
| Views of the rows | 10: All, Unlabelled, Still to explain, Owner payments, Expenses, No home yet, Ignored, Needs a look, Has a note, Has an open question |
| Finding rows | Search, plus a filter sheet of 4 (account, home, fund, month) |
| Ways to label | 6: the question card ("Help label these rows"), Say it in a sentence, Who the money was with, the transfers panel, ticking rows for one form, one row's own form |
| Tools over the list | Select all shown, Select All N, Tick by amount, Split by Fund, Ask About N Rows, Review with the Assistant |
| On every row | 3 buttons: Label or Change, Ask, Notes |
| Phone | The first row starts 788 px down an 812 px screen |
| Code | `Worksheet.vue` is 1,520 lines; the folder is 40 files and about 9,000 lines; 57 routes |

Each piece was added for a real need. Together they ask a treasurer to choose among six ways to do
one job before doing it.

## The rule

A person comes here for three jobs: **put statements in, say what each payment was, read the year
and close it.** The screen shows the next step of the job in hand. Everything else is one press
away, under a plain name. Nothing is taken out of the product in the first round; it is put away.

## What changes

| # | Change | Why |
|---|---|---|
| 1 | **One place to answer.** The question card and "Who the money was with" ask the same thing twice (who is this payer, what is this payee). Make them one list, most money first, with the transfers in it. "Say it in a sentence" stays as a box on that card | Six ways to label become three: answer the list, tick rows, open a row |
| 2 | **Views: 10 to 4.** All, To do, Money in, Money out. "To do" is Unlabelled, Needs a look and Still to explain together. No home yet, Ignored, Has a note and Has an open question move into the filter sheet as "Show only" | One line of tabs that fits a phone. The counts people act on are All and To do |
| 3 | **Sections: 6 to 3.** Rows, Summary, Setup. Summary holds the year's figures, then Homes, then Compare. Setup holds Rates and what owners see | Rates and Owners are set once a year. Homes and Compare are ways of reading the same year |
| 4 | **Header: 6 actions to 2.** Upload Statements and a More menu (Statements and accounts, Earlier records, Helpers, Open questions, How this works). The phone already does half of this | The one thing done often is uploading |
| 5 | **Year bar: one line.** The year picker and "170 of 204 to do". Download CSV, See Where the Money Went and Close Year move to Summary, where the year is read | The rows start higher. Closing belongs where the figures are checked |
| 6 | **Row: one button.** Label or Change. Ask and Notes go behind one "Note or Ask" press, and a row that has a note or a question shows it as it does now | A phone row loses a whole line. Most rows never get a note |
| 7 | **List tools appear when used.** Tick by amount and Select All N only after a search or a tick. Review with the Assistant moves to More | An untouched list shows search and the rows, nothing else |
| 8 | **Phone: rows on the first screen.** The answer list is one line ("9 to answer") that opens; the views sit inside Filter | Today a phone shows no row without scrolling |
| 9 | **Split `Worksheet.vue`** as each part is touched: the year bar, the list with its ticking, the answer list. No change in what it does | 1,520 lines in one file is why each new feature collides with the last (see the `mark` clash found on 2027-01-01) |

Already done on branch `claude/merge-other-fund-mark`: the "Another fund's account" view is dropped;
the note stays on the row and in the CSV.

## Loans

Loans came into Past Years with `plan-loan-tracking.md` §4. None of the nine changes touches loan
data or a loan route, but three of them pass through a loan screen. Added 2027-01-01.

| Where loans sit today | Which change meets it | What must hold |
|---|---|---|
| The question card answers "A Loan" and "A Loan Payment", shows the split worked out from the loan before any write, and offers Add the Loan where there is none | 1 (SP.4) | All three are in the one list, with a test each |
| "Who the money was with": Confirm All never takes a loan row (§4.3) | 1 (SP.4) | Still so in the one list, with a test |
| Summary lists loan money received and principal repaid apart, "not in money in or out" | 2 (SP.2) | A "Money in" view that held loan draws would use the same words for a different set of rows. Peter's call, C6 |
| Summary's Loans card and the loan line per fund | 3 (SP.3) | They stay in Summary |
| The row form's loan picker; the "another fund's account" note on loan rows | none | Untouched |

`payments-test` keeps no loan: the loan run removed its data. SP.0 adds one test loan there (no
email, no real lender), walks the loan answer, the split preview, the row form's loan picker and
Summary's Loans card, then removes the loan and says so. The mockup shows loan rows.

## What the walk found

SP.0 walked `payments-test` on 2027-01-01 at 1280 and 375. Facts only; C1 to C6 are not answered
here. The drawing is `docs/mockup-past-years-simpler.html`.

**Seen.** At 1280: all six sections for 2023 and the closed 2025, and for 2026 all but Rates. At
375: all six sections for 2023, and Rows for 2025. At both: the loan answer, the split preview, the
row form's loan picker, loan rows and Summary's Loans card.

**Not seen.** A helper's view (the one helper's access had been taken back). A year from earlier
records (`payments-test` has none). Say it in a sentence and Review with the Assistant at work (no
AI credits). The transfers panel (no pairs in these years). The sections of 2024. At 375, the
sections of 2025 and 2026 other than Rows.

**Corrections to the table above**

| Part | The table says | Seen |
|---|---|---|
| Phone | First row 788 px down | 1,691 px in a year with work left (2023); 732 px in a closed year (2025) |
| Computer | Nothing | First row 907 px down at 1280 by 900 (2023), so no row is on the first screen there either |
| Year bar | 4 things | Also: the start of your books, "Closed … by …" with Reopen Year, "Owners see …", and the earlier records line. Change 5 gives none of these a place |
| Sections | Rates and Owners are set once a year | Owners is used through the year: months are shared one at a time, it links to unlabelled rows by month, and it holds owners' messages that need an answer |
| Sections | Nothing | "Into the books" sits under both Summary and Homes. Change 3 puts both on one page |
| Header | The phone already does half of change 4 | The phone has no Load Earlier Records |
| Phone | Nothing | Payees can be confirmed there, not changed, and rows cannot be ticked |

**Things a build must handle**

- **Overlap (change 1).** 2023 had 8 questions and 9 payees. 6 were asked in both, so one list
  holds 11. The two amount questions group rows by amount across payers, so their rows are also
  under payees. 3 payees that were ready to confirm were only in the payee panel.
- **Links between parts (changes 1 to 3).** "It Was an Assessment" and "It Was the Dues" open
  Rates, filled in. "See Them" opens Still to explain. Owners opens Rows for one month.
- **Two files named Download CSV (change 5).** The year bar's holds one account's rows for
  QuickBooks. Summary's holds the labels and the "another fund's account" note.
- **Counts (changes 2 and 5).** "To do" as defined includes rows labelled "Not explained yet", so
  it can be higher than the number of unlabelled rows.
- **Rows in no view but All (change 2).** Other income, bank interest and transfers.
- **A closed year (change 6).** It has no answer list. Its rows show View, Ask and Notes.
- **A loan payment is two things (C6).** Summary counts its interest in money out and keeps its
  principal apart. Today's Expenses view includes the row.
- **Add the Loan (change 1).** It says a name and the lender are enough. The lender must already be
  a vendor, and the signed day is required.
- **Row height (change 6).** A loan payment's row was 179 px on a phone; the buttons take about 50
  to 60 px of it.

The test loan and the two labels made for the walk were removed. All four years matched a copy taken
before, row by row, and no loan, loan terms or payee memory was left.

## What is not known

- **Which tools people use.** Nothing counts presses. Before anything is retired for good, ask the
  people who labelled the 1,300 rows which of Split by Fund, Tick by amount, Review with the
  Assistant and Say it in a sentence they used. Round one only puts things away, so a wrong guess
  costs one press, not a feature.
- **Summary, Homes, Compare, Rates and Owners were read in code, not seen.** Nor were a closed year,
  a helper's view, or a year from earlier records. The mockup step must walk them first.

## Choices (Peter)

| | Choice | Recommended |
|---|---|---|
| C1 | One answer list in place of the question card and the payee panel (change 1)? | Yes. It is the largest gain and the largest build |
| C2 | Four views (change 2), and are "Money in" and "Money out" the right two? | Yes |
| C3 | Three sections (change 3), or keep Homes as its own fourth? | Three |
| C4 | Ask and Notes behind one press (change 6)? Open questions came in version 2.6 and this makes them quieter | Yes, with the mark on the row kept |
| C5 | Keep both AI entries, or only Say it in a sentence? | Decide after asking the labellers |
| C6 | Do loan rows sit in the Money in and Money out views, or do the views get other names (see "Loans")? | Keep loan rows out of both, as Summary does; they stay under All and the filters |

## Answers (Peter, 2027-01-01)

These win over the tables above and the mockup's "recommended" marks.

| | Answer |
|---|---|
| C1 | Yes. One answer list |
| C2 | Yes. All, To do, Money in, Money out. Money in and Money out go by the bank's plus or minus, so every row is in one of them, labelled or not |
| C3 | Three: Rows, Summary, Setup. Setup shows a count when an owner's message needs an answer |
| C4 | Yes. "Note or Ask" behind one press; the mark stays on a row that has a note or an open question |
| C5 | Keep both AI entries for now. Review with the Assistant moves to More. Ask the labellers which tools they used before retiring any |
| C6 | Loan rows are in both views (the mockup's B). Summary still lists loan money apart, so a short line says why the two differ |

Also settled:

- The closed line with Reopen Year, and "Owners see ...", stay by the year picker, only in a year that has them.
- The start of your books and "From bank statements. Not reviewed." move to Summary on a phone. On a computer they stay in reach at the top or in Summary, without taking a line of their own above the rows.
- The two files called Download CSV get different names: "Download Summary CSV", and "Rows for QuickBooks" per account.

## Order

Each package is its own nested session. Sonnet builds, Opus designs and reviews, Haiku sweeps.

| Pkg | Model | What | Done when | Status |
|---|---|---|---|---|
| SP.0 | Opus | A mockup of the Rows screen at 375 and 1280 (`docs/mockup-past-years-simpler.html`) after walking every section on `payments-test`. The walk includes the loan screens (see "Loans"). Peter answers C1 to C6 on it | Peter has said yes or no to each choice | **Done:** `ecbd031c` |
| SP.1 | Sonnet | Changes 4, 5, 7: header, year bar, list tools. Small, no design risk | Component tests; walked at 375 and 1280 | **Done:** `1d695661`, merged `84a28126` |
| SP.2 | Sonnet | Changes 2 and 6: views and the row | The same rows are reachable as before; a test for each old view's filter; loan rows as C6 says | **Done:** `15b0d250`, merged `fc2da7fd` |
| SP.3 | Sonnet | Change 3: sections | The `?year=` and `?question=` links still land where they did; How This Works names the new sections | **Done:** `81456b97`, merged `55c781fe` |
| SP.4 | Opus, then Sonnet | Change 1: the answer list. Spec first (`docs/spec-past-years-answer-list.md`), then build | Every question kind and every payee group is in the one list; preview before any write, as now; the loan answers, the split preview and Add the Loan kept, and Confirm All takes no loan row | **Done:** spec `3c890a98`, rules `a9d563fa`, list `0bf44ec8`, merged `2643654a` |
| SP.5 | Sonnet | Change 8: the phone | First row above 500 px at 375 | **Done:** `16e5cdff`, merged `5ee092f5` |
| SP.6 | Opus | Review against `spec-past-books.md` §14 and `plan-loan-tracking.md` §4; update the spec and How This Works | Full suite and typecheck once, here | **Done:** the commit that adds this line |

Change 9 rides with SP.1 to SP.4. Walks use `payments-test` only, one sign-in at a time, no email.
Never 605 Lincoln or 1033 Lenox.

## As built

The screen is described in `spec-past-books.md` §14, the answer list in `spec-past-years-answer-list.md`.

**SP.6 found and fixed:** after answering part of a name's rows, the form kept that answer for the rows left, which
each name their own home; the transfers item had Confirm with no word that owners already see the month; three type
errors; three How This Works lines. Questions about rows in shared months were right in the code and wrong in
the spec.

**Left for Peter to decide**

- At 900 px wide the first row starts about 1,134 px down: the answer list is above the rows there.
- Setup counts owners' messages for the year on screen only.
- A helper who may suggest has an empty column on the right of a wide screen until a row is opened.
- A year from earlier records has a Rows section, normally empty, that says "No rows match".

**Nobody has checked on screen.** SP.6's walk stopped before any press, because the screen showed another
community's books under the `payments-test` address. Still unseen: a helper's view; an earlier-records year; the
keys; Tick by amount; the Helpers and Statements panels; dark mode; the Setup count; an amount answer's way to
Rates; links from the bell; See Them and See the Row; loan rows and loan answers in the new list; a real closed
year on a phone; and how long the years list takes with the owners' messages read SP.3 added.
