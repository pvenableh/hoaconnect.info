# Plan — Past Years asks the questions

Written 2026-12-30, after 2022–2024 history was labelled in a live community. Builds on
`plan-past-books-worksheet.md`, `spec-past-books.md` and `plan-past-years-labelling-speed.md`.

## 1. What went wrong, and the aim

The slow part was not matching rows. It was facts the app did not have and never asked for: who pays
for which home, which payee is the contractor, which debit is a loan, what an assessment was. Each
fact, once said, settled tens of rows.

**Aim:** the app finds those gaps itself, asks about them in plain words, largest money first, and one
answer labels every matching row after a preview.

**Rule kept from §2.2a:** the app proposes, a person confirms. Code does every sum.

## 2. What exists already, and is reused

| Piece | What it does | What is missing |
|---|---|---|
| Past rates (`past-rates.ts`) | Dues and assessment streams; `once` assessments run side by side | Nobody is led to enter an assessment |
| Split by Fund (`fund-split.ts`) | Splits a payment into months, dues then assessment | Needs a home and a button press; a payment made before the assessment's month goes to later dues first |
| `payment_names` | Remembers payer → home | Set only by labelling a row |
| Payee memory | Remembers vendor, category, fund | Never learns owner payments (by design) |
| Suggestions (`row-lines.ts`) | Home, pairing, amount equal to dues | An amount equal to an assessment is not recognised; a remembered "Dues" wins over it |
| Review with the Assistant | Guesses up to 250 rows, one kind each | Asks nothing |
| PDF statement reader | Reads statement pages | Does not read deposit slips or check images |

## 3. Packages

One nested session each, in order. Each ends with tests, a walk in the test community and a local
commit. No push.

### Q1 — Assessments are recognised (Sonnet; no schema, no AI) ✓ built 2026-12-30

- A suggestion for money in that equals an assessment's amount per home, or that amount plus a month's
  dues, from the past rates. It names the assessment and, when two lines, shows both.
- That suggestion beats a remembered "Dues" for the same payer.
- `fund-split`: a payment equal to an open assessment's amount covers the assessment first, including
  one billed within the next six months.
- Confirm All holds back a row whose amount fits neither the dues nor an assessment, with the reason.
- **Done when:** on a fixture with two assessments ($8,200 then $2,634.61), every exact payment is
  suggested as Assessment, a combined payment splits to the cent, and no row is offered as Dues when
  its amount is not dues.

### Q2 — Questions for you (Opus design, Sonnet build; no schema) ✓ built 2026-12-30

`core/shared/bank/past-questions.ts`, pure: from the year's unlabelled and suggested rows, rates,
homes and vendors, a ranked list of questions. No model call.

| Question | Raised when | Answering does |
|---|---|---|
| "25 deposits of $8,200. Was there an assessment of this amount?" | An amount that is not dues repeats across three or more rows | Opens the rate form filled in; then Q1 suggests the rows |
| "Who is this? 12 payments, $37,940" | A payee with no label | Vendor and category, or "it's a loan", "it's our own account", "I don't know" |
| "Which home does this person pay for?" | A named payer with no home | Picks the home; saves the payer name |
| "Does this repeat come from your laundry company?" | Small regular money in from one company | Other income |

- A card above the rows: one question at a time, the rows it covers one press away, a preview of what
  changes, then Confirm.
- "It's a loan" labels money out as expense, Other, the lender as vendor, note "Loan payment", and
  money in as a transfer (`spec-bank-history-import.md` F18).
- "Ask me later" lasts for the visit. Keeping it longer needs a field (see §4).
- Homes and vendors are picked, never typed as ids.
- **Done when:** on the fixture, answering five questions labels at least 60 rows, and every answer can
  be undone with Clear Label.

**Card design** (settled 2026-12-30, before the build):

- Above the rows, in the rows column, for those who label an open year. One question at a time, the
  one covering the most money first, with "1 of N" and the rows one press away.
- A question is answered with plain choices and pickers, then **Preview**: each row and what it
  becomes, and the rows left out with why. Only **Label N Rows** saves. **Ask Me Later** and
  "I don't know" put it away for the visit.
- After saving, **Show Them** filters to those rows, where Clear Label undoes each. A payer's name
  saved for a home stays, as with any label.
- Five kinds, in code:
  - *amount*: three or more deposits of one amount that is not dues and in no past rate. Opens the
    rate form filled in (assessment, or dues).
  - *assessment*: three or more rows the rates read as an assessment, after the rate is saved. Labels
    them. A named payer with no home is left for the *home* question; a deposit with no name is
    saved with no home, which the preview says (D1: never in Confirm All).
  - *home*: a named payer of money in with no suggested home.
  - *payee*: a payee of money out with nothing to confirm (two rows, or $1,000).
  - *repeat*: three or more small deposits from one company over three months: other income.
- A row whose amount is not this home's dues or an assessment is left out of a *home* answer.

### Q3 — Say it in a sentence (Sonnet; AI; no schema) ✓ built 2026-12-30

- One box on the question card: "Jane pays for unit 312", "Acme is our general contractor".
- The model returns one of the Q2 answers (payer → home, payee → vendor and category, amount →
  assessment) as a tool call with keys, never ids. The same preview and Confirm follow.
- It goes through the AI-access policy and token plan, with `stripForReview` on all bank text.
- **Done when:** ten sample sentences map to the right answer or say they cannot; nothing saves
  without Confirm.

### Q4 — Read deposit images (Opus design, Sonnet build; AI; schema likely)

For deposits the bank gives no name for, the largest gap.

- Upload the bank's deposit detail or check images as a PDF. The model reads each check's amount,
  date and payer.
- Code matches a deposit to checks by date and amount, and to a home by payer name. A deposit of
  several checks splits into one line per home, and must add up to the deposit.
- Results are suggestions, confirmed like any other.
- **Starts with a spike:** what Chase actually offers to download, and how well images read. Stop and
  report if a clean export with names exists, which would be simpler and needs no AI.
- **Blocked on decision D2** (images carry account and routing numbers).

## 4. Schema

Q1–Q3 need none. Later, only if wanted, each as its own script, dry run first, applied by Peter:

- remembering "Ask me later" and "I don't know" between visits;
- keeping uploaded check images with their deposit (Q4);
- a loan kind and balance owed (its own plan, not part of this one).

## 5. Decisions for Peter

| # | Question | Recommendation |
|---|---|---|
| D1 | May an exact assessment amount be suggested with no home? (A home-less assessment can be saved as of 2026-12-30.) | Yes, but never in Confirm All. Built this way in Q1 |
| D2 | May check images, with their account and routing numbers, be sent to the model? | Only if the numbers can be blacked out in the browser first; otherwise do not build Q4 |
| D3 | Should questions use AI wording? | No: fixed sentences in Q2; AI only for Q3 and Q4 |

## 6. Left out

- Labelling without a person confirming.
- Loan tracking (balance, principal and interest).
- Questions on the live books; this is past years only.

## 7. Order and size

Q1 first: it prevents wrong labels. Then Q2, which saves the most time. Q3 and Q4 can wait for the
results of those two.
