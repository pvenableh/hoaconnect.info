# Spec: one answer list in Past Years

Change 1 of `docs/plan-past-years-simpler.md` (C1: yes). Written 2027-01-01 against `55c781fe`. Rules and writes built
(`answer-list.ts`, `use-answer-writes.ts`, tests 1-11), then the card (`AnswerList.vue`, `AnswerItem.vue`, tests
12-24).

One list takes the place of the question card (`Questions.vue`), "Who the money was with" (`Payees.vue`) and
the transfers panel (`Transfers.vue`). Each thing to answer shows once. Nothing stored changes: no new route,
no schema, no new write. The mockup is C1 in `docs/mockup-past-years-simpler.html`; where it differs, this wins.
"Today" below means the three present components. Paths are under `app/components/PastBooks/` unless given.

Peter has no call to make.

## 1. Decisions

| | Decision | Why |
|---|---|---|
| D1 | A payee and its question (home, who, or repeat) are one item | The question's key is the payee group's id (`core/shared/bank/past-questions.ts:88`) |
| D2 | An amount question stays its own item, beside its payers' items | It asks what the amount was, not who paid. Answering it labels nothing |
| D3 | An assessment question keeps its rows; the payee items do not show those rows while it is open | Otherwise the same rows are asked about twice |
| D4 | All pairs of transfers are one item with Confirm. They are not in Confirm All | They are one press already, and are saved by their own write |
| D5 | Most money first for everything, ready or not. Places do not move during a visit | One order to understand. The button, not the order, now collects the ready ones |
| D6 | A payee that looks like a loan has Answer, not Confirm | Confirm today saves the whole payment as interest (`docs/plan-loan-tracking.md` §4.3) |
| D7 | Every payee offers the short choices, and All Choices for the full form | Today one payee has a short card in one place and the full form in another |
| D8 | Ask Me Later puts the whole item away for the visit, with Bring Them Back | Today the payee stayed in the second panel. Now nothing else would show it |
| D9 | The sentence box is on the card, once, above the list | It may be about any item |
| D10 | See the Rows is inside the open item, not on the line | The side panel is 23rem wide |
| D11 | A phone can change an answer, with the short choices only | Today its question card already does; its payee list only confirms |
| D12 | Someone who cannot save rates gets no rate buttons | Today the press opens Setup and the rate is dropped without a word (`Rates.vue:39`, `core/server/utils/past-rate-routes.ts:167`) |

## 2. What is in the list

Five kinds of item. An item's id is what "put away" remembers.

| Item | Id | Rows | From today's |
|---|---|---|---|
| Payee | the group id: `in\|key`, `out\|key`, `bank\|interest`, `bank\|fee` | The group's open rows, less those in an open assessment item | `groupByPayee`, and the `home`, `payee` and `repeat` questions |
| Amount | `amount\|cents` | The question's | `amount` question |
| Assessment | `assessment\|cents` | The question's | `assessment` question |
| Transfers | `transfers` | Both sides of every pair | `Transfers.vue` pairs |
| Unknown account | `unknown\|last4` | That account's lone transfers | `Transfers.vue` unknown |

**Building it, in this order:**

1. `pastQuestions(facts)`, as today.
2. Assessment items: every `assessment` question not put away.
3. Payee items: `groupByPayee(rows without step 2's rows)`. Attach the `home`, `payee` or `repeat` question
   whose key equals the group's id. There is never more than one, and its rows are always among the group's.
4. Amount items: every `amount` question.
5. Transfers and unknown accounts, by today's rules (`Transfers.vue:35-77`, moved as they are).
6. Drop the items put away.

**When a question's rows are only some of the payee's.** The line counts all the payee's rows. The short
choices answer the question's rows only, as today, and the open item says so:

- Money in: "This answers 8 of the 12 rows. The other 4 already name a home and stay here."
- Money out: "This answers 8 of the 12 rows. The other 4 already have a suggestion and stay here."
- One row left over: "The other 1 already names a home and stays here."

With no question attached, the short choices answer all the item's rows. All Choices and the loan answer of a
payee that looks like a loan (D6) always take all the item's rows.

**Amount and payee.** The two share rows, and each says so or explains itself:

- Answering the amount opens the rate form. When the rate is saved the year is read again, so its payers get
  suggestions. Three or more nameless deposits may come back as an assessment item.
- Answering a payee takes its rows out of the amount item. With fewer than 3 rows left that item goes.
- Putting one away leaves the other.

**Assessment and payee.** Putting the assessment away returns its rows to their payees, so they can still be
confirmed there. Answering it labels them.

**Not items.** Three lines at the foot, in this order, not counted:

- "3 transfers are waiting for the statement of Operating ••1234." One line for each account.
- "7 rows have no name from the bank. **See Them**" (rule `isStillToExplain`, as today).
- "2 put away for now. **Bring Them Back**"

**Where each of today's things goes:**

| Today | Now |
|---|---|
| Question: amount; assessment | Amount item; assessment item |
| Question: home; payee; repeat | The payee item |
| Payee ready; suggested but held back; with homes named (`homeChoice`); with nothing | Payee item. Confirm only when ready |
| Payee that looks like a loan; bank interest; bank fees | Payee item |
| Payee too small for a question (one payment under $1,000) | Payee item |
| Pairs; unknown account; waiting | Transfers item; unknown account item; foot line |
| Nameless rows | Foot line |

Two things stay as they are: a row holding a helper's suggestion has lines, so it is in no item, and a
nameless row that has a suggestion but is in no question is reached only in the rows, under To do.

## 3. Order

- Most money first (total of absolute cents), then most rows, then id. Transfers and ready payees take their
  place like the rest. A transfer pair counts once, in the money and in the rows.
- The order is set when the list is first drawn for a year. After that an item keeps its place when its total
  or its suggestion changes. New items go last, by money.
- It is set again on a change of year, on coming back to Rows from Summary or Setup, and on Bring Them Back.
- The first 10 show, then "Show All 23".

## 4. The card

Top to bottom:

1. **Heading** "Help label these rows" (`h2`), and "9 to answer · most money first" (all items, whether shown
   or not).
2. **Status line.** Always there, with room for two lines, so nothing below moves when it changes.
   - Before any answer: "Answer once for each. It labels all their rows, and is remembered for the next statement."
   - After one: "Labelled 12 rows. To undo one, open it and choose Clear Label. **Show Them**". Show Them
     filters the list to those rows (chip "Rows you just labelled", as today).
   - When any of them was in a month owners see: "Labelled 12 rows. **Show Them**", with no promise of undo.
   - Transfers and Leave It Out report here too, as "Labelled 8 rows." with both sides of a pair counted.
   - After a write that stopped part way, the rows that went in are named the same way.
3. **Say it in a sentence** (§8), for those who have it.
4. **Confirm All 4 Ready** (§6).
5. **The list** (`ul`), or the ticked list while Confirm All is open.
6. **Show All**, then the foot lines.

The card's error shows above the list when no item is open, and inside the open item otherwise.

## 5. One item

### Closed

| Item | First line | Second line | Buttons |
|---|---|---|---|
| Payee, ready | "Harbor Pool Service · 12 rows · $2,400.00 out" | "Suggested: Pool" | **Confirm**, Change |
| Payee, held back | the same | "Suggested: …" and today's "Held back. …" (`Payees.vue:46-52`) | Answer |
| Payee, looks like a loan | the same | Out: "Looks like a loan payment." In: "Looks like loan money received." | Answer |
| Payee, homes named | the same | `homeChoice`, as today | Answer |
| Payee, suggested but not ready for another reason (no vendor) | the same | "Suggested: …" | Answer |
| Payee, otherwise | the same | The question below; none for bank interest and fees | Answer |
| Bank item that is not ready, on a phone | the same | as above | **See the Rows** |
| Amount | "6 deposits of $1,200.00" | "Was there an assessment of this amount?" | Answer |
| Assessment | "9 deposits of $1,500.00" | "These match an assessment. Label them?" | Answer |
| Transfers | "Moved between your own accounts · 4 transfers · $18,000.00" | "Each one left one account and reached another." | **Confirm**, See |
| Unknown account | "3 transfers came from an account ending 4444, which is not in HOA Connect." (`Transfers.vue:80-84`) | none | Answer |

The payee's question:

- `home`: "Which home does Jane Doe pay for?"
- `payee`: "Who is Coastal Roofing?"
- `repeat`: "Is this laundry or other income?"
- No question: in, "What is the money from Jane Doe?"; out, "What was the money to Coastal Roofing for?"

Suggestion words are today's `suggestionText` (`Payees.vue:83`), or "Suggested: " plus the kind.

**Ready** is today's rule (`Payees.vue:58-72`) less anything that looks like a loan (`isLoan`, `Payees.vue:180`).
Confirm sends what it sends today (`partsOf`, `Payees.vue:140-171`; pairs, `Worksheet.vue:914`).

### Open

One item is open at a time. Answer, Change and See open it; the same button reads "Close" while open. From
1200 px the first item is open when the list is drawn, if its button is Answer. Below 1200 none is.

Inside, in order:

1. The payee's question, when the second line does not already say it, and the "This answers 8 of the 12
   rows" line where §2 asks for it.
2. Where a row is in a month owners see: today's sentence, "Owners already see … A row there can be labelled
   once, and it is recorded. To change it later, shorten the sharing." (`onceText`, `Worksheet.vue:382`).
3. "Show the 12 rows" / "Hide the rows": date, name and amount, in place. Transfers: "Show the 4 transfers" /
   "Hide the transfers", each "Operating ••1234 to Reserve ••5678". Transfers open with these showing.
4. **See the Rows** (payee items, not on a phone): filters the list. When the item holds the payee's whole
   group it uses the payee filter and, from 1200, ticks them (`seeRows`, `Worksheet.vue:858`). When some
   are in an assessment item it uses the `only` filter with the item's row ids and the chip "Coastal Roofing",
   ticked the same way.
5. The choices, the fields, then the buttons.

**Choices** (a group named "What it is"; the chosen one is pressed):

| Item | Choices, in order |
|---|---|
| `home` question, or money in with no question | A Home · Other Income · A Loan · Our Own Account · All Choices |
| `repeat` | Laundry or Other Income · An Owner · A Loan · Our Own Account · All Choices |
| `payee` question, or money out with no question | A Company or Person · A Loan Payment · Our Own Account · All Choices |
| Bank interest, bank fees | None: the full form shows |
| Assessment | None: **Preview** |
| Amount | **It Was an Assessment** · **It Was the Dues** · Ask Me Later |

Chosen when it opens:

- Looks like a loan: A Loan or A Loan Payment.
- A question is attached: the first choice.
- No question but a suggestion, or held back: All Choices, filled in with the suggestion (today's Change).
- Nothing: the first choice.

A phone's bank item that is not ready has no choices and no Confirm, so its button is **See the Rows**, which filters the
list so each row can be labelled by itself. It does not open.

On a phone there is no All Choices. In its place the choice that fits the suggestion is chosen and filled in:
an owner payment is A Home with its home; an expense is A Company or Person with its category and vendor;
other income is Other Income; anything else is the first choice. A ready bank item on a phone has Confirm only.

When a `payee` question's rows all have one suggested category, the category is filled in.

**Fields** keep today's words and controls (`Questions.vue:275-330`):

- A Home, An Owner: "Home", "Choose a home".
- Other income: "What it is", placeholder "Laundry, parking, a rental"; "Laundry" is filled in for `repeat`.
- A Company or Person: "What it was for", "Choose a category"; "Vendor (optional)" with the picker and the
  bank's name offered, or the plain list for someone who cannot add vendors. One column in the side panel.
- Loans: §7.
- All Choices: `LineEditor` with `bulk`, `seed`, and `narrow` in the side panel. Its own Save and Cancel; Cancel
  closes the item. It has no preview today and gets none.

**Buttons under the fields:** Preview · Ask Me Later · I Don't Know. The last two both put the item away for the
visit and write nothing. All Choices, loans and the unknown account also have Ask Me Later. A bank item and
transfers have none.

**Preview**, as today (`Questions.vue:343-365`), and the only way to a write from a short choice:

- "12 rows will be labelled. Nothing is saved until you confirm." Then each row and what it becomes.
- Assessment: "2 are saved with no home, to be named later."
- "3 rows left for you", which opens to each row and why.
- **Label 12 Rows** · Back.
- None can be: "No row can be labelled this way." with Back and Ask Me Later.
- Changing a choice or a field closes the preview.

**Amount.** Text: "Say what it was and the rate form opens, filled in. Once it is saved, these rows are suggested
from it. Each payer is also in this list, to say which home they pay for." The two buttons open Setup at Rates
with the form filled in (`answerWithRate`, `Worksheet.vue:886`). For someone who cannot upload (`!year.canUpload`), in
place of text and buttons: "An admin, the Treasurer or the Secretary can say what this was, under Setup › Rates."
with Ask Me Later.

**Unknown account.** "Add That Account" for those who have it today (`years.canUpload && past`), and "Leave It
Out", which sends today's two notes (`Transfers.vue:85-88`).

### After an answer

- The item goes. The next one takes its place, and when none is below, the one above.
- If the answer was made in an open item and the next one's button is Answer, the next opens, with focus on its
  heading. If not, focus goes to the next item's first button.
- When some rows were left out, the item stays in its place, open, with what is left. Focus goes to its heading.
  When the item's question is answered and only the name's other rows are left, the form starts again for them: the
  home or vendor just given is not kept.
  A loan stays on its split preview, which reads itself again.
- Confirm and every Label button take no press while saving and for 800 ms after, and keep focus (F33:
  `aria-disabled`, `Payees.vue:107`). Leave It Out is neither, and waits only for a save. Ask Me Later and I Don't
  Know start the same 800 ms, and a held Enter presses a button once.
- Below 1200, if the card's top moved, the page scrolls by the same amount (`Payees.vue:121-137`).
- After the last item, focus goes to the card's heading.

## 6. Confirm All

- **Ready** is §5's: a suggestion on every row that would save as it stands. So it takes no loan, no payment with
  no home, no misfit, no expense missing its vendor, no assessment item and no transfer.
- It takes nothing put away, and never a helper's suggestion: those rows have lines, so they are in no item.
  The route refuses one too (`helper_confirm`, `core/server/utils/past-lines.ts:422-424`).
- Shown with two or more ready, or with one that Show All is hiding. "Confirm All 4 Ready"; for one,
  "Confirm 1 Ready".
- It counts every ready item, shown or not.
- It opens today's ticked list in place of the list and the sentence box: "Look these over. Untick any that is
  wrong." Each has name, rows, total and suggestion, in the list's order. Above it, the "Owners already see"
  sentence when it applies. Then **Confirm 4 Payees · 38 rows** and Cancel. The words "4 Payees" become "4 Names".
- On success the list returns with focus on its first item's first button. On a part-way stop the ticked list
  stays, holding those still ready, with the error.

## 7. Loans

- A Loan (money in) and A Loan Payment (money out) show "Which loan?", "Choose the loan". It is chosen already with
  one loan, or when one loan's lender is the vendor suggested or named in the sentence.
- Preview opens `SplitPreview` with `row-ids` and the same label function. Nothing is written before its own
  "Label 12 Payments". Back returns. The short answer uses the question's rows; an item that looks like a loan uses
  all its rows.
- No loan recorded: "No loan is recorded yet. To add one you need a name and the day it was signed. Choose the
  lender too if it is already one of your vendors." and **Add the Loan**. This replaces "A name and the lender are
  enough to start", which is not so: the form needs the name and the day (`app/components/Finances/Loan/LoanSheet.vue:53`),
  and the lender must be a vendor already (`core/server/utils/loans.ts:142`). The form does not change.
- Every item that offers a loan answer offers Add the Loan: `home`, `repeat`, `payee`, and payees with no question.
- Someone who cannot add one reads today's "Ask an admin or the Treasurer to add the loan first, under Finances ›
  Bank Loans." (`Questions.vue:68-77`).
- After it is added the year is read again with the list kept, the item stays open on the loan, now chosen, and
  focus goes to "Which loan?".

## 8. Say it in a sentence

- Who: an admin, the Treasurer or the Secretary, in an open year, with the assistant on for them (`canReview`,
  `Worksheet.vue:538`). Nobody else sees the box.
- Label "Say it in a sentence", placeholder "Jane pays for unit 312", `AiSpendMark` beside **Read It** / "Reading…",
  300 characters.
- It sends payee, amount and assessment items, the open one first, then the list's order, 40 at most
  (`SAY_MAX_QUESTIONS`). Each goes as its question's kind and rows. A payee with no question goes as `home` (in)
  or `payee` (out) with all its rows. Not sent: transfers, unknown accounts, bank interest and fees.
- The answer opens its item, fills in the choice and, when complete, opens the preview. The list shows all if the
  item was past the tenth. The item scrolls into view and its heading takes focus. Nothing is saved.
- A rate answer opens the amount item with today's "Read as: an assessment of $1,200.00. Check it in the rate form,
  then save it there." and **Open the Rate Form**.
- Not understood: "I couldn't tell which answer that is. Try naming the person, company or amount, or choose
  below." A route refusal shows its own words in the same place.
- If another item was opened, or this one answered or put away, while it was reading, the answer is dropped. The
  sentence stays in the box until an answer is saved or the item it opened is put away.

## 9. Who sees it

The card shows when `editable` (`Worksheet.vue:373`), the year has rows, and `source` is not `reference_ledger`.

| Viewer | Sees |
|---|---|
| Board, bookkeeper, admitted manager | The card. No sentence box; no rate buttons unless they may upload |
| Admin, Treasurer, Secretary | All of it; the sentence box only with the assistant on |
| Helper, of either level | No card. A helper's own work stays on the row |
| Anyone, in a closed year | No card |
| Anyone, in a year from earlier records | No card. New: today's shows, and every save is refused (`other_source`) |

Months shared with owners: their unlabelled rows stay in the list and take one label. The sentence in §5 says so
before the press, on a line too: a ready item, or transfers, with such a row shows it above its Confirm. The split preview
leaves those rows and says why, as today.

## 10. Layout

- **1200 and up** (`side`): the card is the right-hand panel, in the place of `data-testid="past-answers"`, hidden with
  `v-show` while a row, ticks or a split is in the panel (`docked`), so its state is kept. Nothing is above the
  rows: `RowList` moves to the first grid row, and `grid-rows-[auto_1fr]` and `row-span-2` go. The panel scrolls;
  the list inside it does not.
- **768 to 1199:** above the rows. The list is held to `max-h-[45vh]` and scrolls inside; with an item open,
  `max-h-[70vh]`.
- **Phone:** above the rows, not held, as one line: a button with "9 to answer" and **Open** (`collapsed`,
  SP.5). Open shows the whole card under it and the same button reads **Close**. The card is hidden, not
  removed, so the open item, a half-made answer and what was put away are kept. It starts closed, again on a
  change of year and on coming back to Rows.
  - Open puts focus on the card's heading; Close puts it back on the button, which carries `aria-expanded`.
  - With nothing left to answer the line says the first of these that applies: "Labelled 12 rows" (the answer
    just saved, with Show Them inside), "3 put away for now", "8 rows have no name from the bank", "4
    transfers are waiting for a statement". With none of them there is no line.
  - Show Them, See Them, See the Rows and a question's See the Row close the card, bring up the rows with
    their chip, and put focus on the first row. A month from Owners lands with the card closed.
  - Above the rows after the line: search and Filter on one line. All, To do, Money in and Money out are
    inside Filter, and any but All shows as a chip.

## 11. States

| State | What shows |
|---|---|
| Year loading, or its read failed | The worksheet's own spinner or Try Again. The card has no read of its own |
| Loan split loading or failed | `SplitPreview`'s own, as today |
| Loans could not be read for Add the Loan | The "Ask an admin" line, as today |
| Nothing left | Heading without the count; "Nothing is left to answer here."; the status line and foot lines stay |
| Saving | The pressed button says "Saving…"; the rest wait |
| Refused | The route's words in the open item. Nothing moves and what was chosen stays |
| Half done (over 500 rows, or several parts) | The rows that went in leave. The rest stay, with the error, and the status line counts what went in |
| A home already chosen differently | Today's "Change the home on this row?" dialog |
| Rows changed by someone else | A refusal shows when the route gives one (removed, closed, shared month). Otherwise the last save wins, as today: the route does not compare |

## 12. Accessibility

- `section` named by its `h2`. The list is a `ul`; each item an `li` with an `h3` (`tabindex="-1"`) as its first line.
- Buttons are named with the item: "Confirm Harbor Pool Service". Answer, Change and See carry `aria-expanded`.
- Opening moves no focus. §5, §6 and §8 say where focus goes after an answer, Confirm All and a sentence.
  Preview puts focus on its first line; Back returns it to Preview.
- The toast the worksheet shows after a write ("12 rows labelled") is the announcement; the status line has no
  live role, so it is not read twice. Sentence notes and "Ask an admin" are `role="status"`; errors `role="alert"`.

## 13. Files

| File | |
|---|---|
| `answer-list.ts` (new, pure) | Below. In the app layer because ready needs `draftsFor` and `refusalText` |
| `AnswerList.vue` (new) | The card: heading, status, sentence, Confirm All, list, foot, order, focus, which is open |
| `AnswerItem.vue` (new) | One item, closed and open: choices, fields, preview, loan |
| `use-answer-writes.ts` (new) | `labelMany`, `labelPayee`, `confirmPairs`, `leaveOut` out of `Worksheet.vue` (809, 835, 914, 929), given `send`, the rows and the org id |
| `Questions.vue`, `Payees.vue`, `Transfers.vue` | Deleted once their code is moved |
| `Worksheet.vue` | One `<PastBooksAnswerList>` for the three; keeps `putAway`, `seeRows`, `seeNameless`, `seeAnswered`, `answerWithRate`, `addVendor`, `addThatAccount`, `sayIt`, `onceText` |
| `LineEditor`, `SplitPreview`, `LoanSheet`, `VendorsPicker` | Used as they are |
| `past-questions.ts`, `past-payees.ts` | No change |

`answer-list.ts`:

```ts
type AnswerItem = {
  id: string;                         // §2
  kind: "payee" | "amount" | "assessment" | "transfers" | "unknown";
  rowIds: string[]; totalCents: number; direction: "in" | "out" | null;
  label: string;                      // the first line's name
  question: Question | null;          // what the short choices answer; made up for a payee with none
  asked: boolean;                     // the question came from pastQuestions
  whole: boolean;                     // holds all of its payee group's rows
  suggestion: PastRow["suggestion"] | null;
  category: string | null;            // §5: the one category on every row of a `payee` question
  held: string | null; homeChoice: string | null;
  ready: boolean; loan: boolean; bank: boolean;
  pairs?: Pair[]; unknown?: Unknown;
};
answerList(year: YearAnswer, putAway: ReadonlySet<string>): { items: AnswerItem[]; waiting: Waiting[]; nameless: number; away: number }
inOrder(items, order: string[]): AnswerItem[]   // kept places first, new ones last by money
partsOf(item, year): Part[]                     // today's Payees.partsOf
choicesFor(item, phone): Choice[];  firstChoice(item, phone): { choice, unit, category, vendor, note }
sayItems(items, openId): Array<{ itemId, kind, rowIds }>
```

`category` is on the item because `firstChoice` is given no rows. `question` is null for bank interest and
fees, transfers and unknown accounts. A `Pair` holds `id` and `otherRow`; the item's `rowIds` are both.

The module also holds what the three old components share with it, so each rule has one version:
`heldText`, `savesAsItStands` (today's ready, before loans are taken out), `lendersOf`, `looksLikeLoan`,
`transfersOf`, `transfersWord`, `unknownText`, `leaveOutGroups`, `QUESTION_CHOICES` and `startingNote`.
`suggestionText`, `chosenLoan` (which loan is chosen) and `rowsWord` are there too.

`away` counts items put away that would still be there. `putAway` keys become `${year}|${item.id}`.

`AnswerList` takes `once: (rowIds: string[]) => string | null`, which is `onceText` over those rows. It asks before a
write, and keeps whether any row was in a shared month for the status line (§4).

The composable's functions return `{ ids: string[]; all: boolean }`: the rows that took the label (both sides of a
pair) and whether all did. The toasts stay as they are (`labelMany` has none: `saveBulk` says its own, from
the count).

Test ids kept: `payee-confirm`, `payee-change` (Answer, Change and See), `payee-see`, `payee-held`,
`payee-home-choice`, `data-payee`, `payees-review-open`, `payees-confirm-all`, `data-review`, `payees-show-all`,
`payees-nameless`, `payees-explain`, `transfers-confirm`, `transfer-list`, `transfers-waiting`, `data-unknown`,
`data-choice`, and every `question-*` except `question-title`. New: `answer-list`, `data-item`, `answers-away`.

Move with the code: the `allow-bare-empty` note (`Questions.vue:295`), and the name in the `allow-ai-mark` note in
`Worksheet.vue` above `sayIt`.

**Guides** (`core/shared/guides/common.ts`; 140 characters, never the word "payee"):

- `bank-history`, last step: "Then answer Help label these rows, once for each name. For a loan payment, choose A Loan Payment."
- `past-years-read`, new second step: "Help label these rows asks about each name once. Confirm All takes the ready ones, after you look them over."

**Docs in the same commit:** one line at the top of `spec-past-books.md` §14.4 and of `spec-bank-history-import.md` F6,
F26 and §5, each pointing here. SP.6 rewrites them.

`?year=` and `?question=` are not touched.

## 14. Tests

New, pure (`tests/components/past-books-answer-list.test.ts`), on small years made for each:

1. Each question kind gives its one item: amount, assessment, home, payee, repeat.
2. Each payee kind gives its one item: ready; held for a misfit; held for no home; homes named; no suggestion; one small
   payment; loan by lender, by `loan_interest` and by a `loan_*` kind; bank interest; bank fees.
3. Merge: a group and its question are one item, with all rows on the line and the question's rows to answer.
4. No merge: an amount and its payers are both there; putting one away leaves the other.
5. An assessment takes its rows from the payees; put away, they come back; `whole` is false meanwhile.
6. Every open row that is in a question, a payee group, a pair or an unknown account today is in at least one item, and
   in two only when one is an amount. Run on the statement fixture of the worksheet test
   (`tests/fixtures/statements/Chase1111_Activity.csv`), with rows added for the kinds it lacks.
7. Transfers: a pair once; waiting is not an item; unknown accounts by last 4.
8. Order: by money with transfers and ready mixed in; places kept when a total changes; new ones last.
9. A loan is never ready. A row with a helper's suggestion is in no item.
10. First choice for each row of §5's list, at both widths.
11. `sayItems`: open first, 40 at most, no transfers or bank items.

Component, in `tests/components/past-books-worksheet.test.ts` (register `PastBooksAnswerList` and `PastBooksAnswerItem` by
hand in the mount helper, in place of the three):

12. Each short choice: a preview first, no request until Label, and the same body as today.
13. A partial question leaves the other rows in the item, open, in its place.
14. Loan: one loan chosen already; the split preview's request holds the right rows; no write before its Label.
15. Add the Loan from a `home`, a `repeat`, a `payee` and a no-question item; the new words; the item stays open after.
16. Amount: the rate form opens filled in; someone who cannot upload has no rate buttons.
17. Confirm All holds no loan, no homeless, no transfer; one ready item past the tenth shows "Confirm 1 Ready".
18. After an answer: the next item opens or takes focus; the last one sends focus to the heading.
19. Ask Me Later, then Bring Them Back. I Don't Know writes nothing.
20. Sentence: moves to another item, expands Show All, previews, writes only on Label; dropped if another item is opened.
21. Viewers: bookkeeper, helper of each level, closed year, `reference_ledger` year, assistant off.
22. Shared month: the sentence on the line, in the item and in the ticked list; no undo promise after.
23. Refused and half-done writes, per §11. Nothing left: the line, with the foot still there.
24. At 1200 nothing is above the rows and a tick hides the card, state kept. On a phone: no All Choices, no See the
    Rows. On a phone the card is one line that opens and closes, state kept.

Carried over from that file, to pass with only their way in changed: transfers (916), F6, F7, F13, F23, F24, E.4 and bank
fees (943-1067), F33 (1069), F31 (1102), See the Rows ticks (1183), loan out of Confirm All (1191), Confirm All (1202),
held (1215), both lines (1232), questions (1244-1316), See Them (2117), rows just labelled (2154), Setup at Rates
(2242). Also `finances-loan-split`, `finances-loan-sheets`, `ai-marks`, `saving-past-books`, `guides-content`,
`bank-past-payees`, `past-books-questions` and `past-books-say`.

**Behaviour that changes on purpose:**

| Was | Now |
|---|---|
| Ready payees first (F26, test 1015) | Most money first; Confirm All reaches every ready one |
| A loan payee had Confirm | Answer, then the split (D6) |
| "Label All 44" opened the full form | Answer; the full form is under All Choices |
| See the Rows was on the line | In the open item |
| After Ask Me Later the payee stayed in the other panel | Put away whole, with Bring Them Back |
| A phone's payee list only confirmed | Short choices too |
| A year from earlier records showed the card | No card |
| "Every payee is labelled." | "Nothing is left to answer here." |
| The add-loan sentence; "Confirm 4 Payees" | The new words in §7 and §6 |

The build runs `npx nuxt prepare` first in a new worktree, then these tests, `audit:ai-marks`, `audit:empty-states`,
`audit:saving-states` and `audit:unresolved-components`. The full suite is SP.6's. Walk at 375, 900 and 1280 on
`payments-test` only, no email, and clear any label made.
