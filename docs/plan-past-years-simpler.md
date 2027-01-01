# Plan — A simpler Past Years

Asked 2027-01-01: "I want this to be simple and as easy as possible for financial management."
Status: **proposal. Nothing is built. Six choices are Peter's (see "Choices").**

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

## Order

Each package is its own nested session. Sonnet builds, Opus designs and reviews, Haiku sweeps.

| Pkg | Model | What | Done when |
|---|---|---|---|
| SP.0 | Opus | A mockup of the Rows screen at 375 and 1280 (`docs/mockup-past-years-simpler.html`) after walking every section on `payments-test`. The walk includes the loan screens (see "Loans"). Peter answers C1 to C6 on it | Peter has said yes or no to each choice |
| SP.1 | Sonnet | Changes 4, 5, 7: header, year bar, list tools. Small, no design risk | Component tests; walked at 375 and 1280 |
| SP.2 | Sonnet | Changes 2 and 6: views and the row | The same rows are reachable as before; a test for each old view's filter; loan rows as C6 says |
| SP.3 | Sonnet | Change 3: sections | The `?year=` and `?question=` links still land where they did; How This Works names the new sections |
| SP.4 | Opus, then Sonnet | Change 1: the answer list. Spec first, then build | Every question kind and every payee group is in the one list; preview before any write, as now; the loan answers, the split preview and Add the Loan kept, and Confirm All takes no loan row |
| SP.5 | Sonnet | Change 8: the phone | First row above 500 px at 375 |
| SP.6 | Opus | Review against `spec-past-books.md` §14 and `plan-loan-tracking.md` §4; update the spec and How This Works | Full suite and typecheck once, here |

Change 9 rides with SP.1 to SP.4. Walks use `payments-test` only, one sign-in at a time, no email.
Never 605 Lincoln or 1033 Lenox.
