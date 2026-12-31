# Plan — Open questions about past finances

Written 2026-12-31. The schema (OQ.1) was applied and the rules and routes (OQ.2) were built the same
day, and reviewed with the screens designed (OQ.3, `spec-past-books.md` §14.5). The Past Years screens
(OQ.4) and questions on rows (OQ.5) were built that day too. Builds on
`spec-past-books.md` (§11 who and gates, §15 PB.11 helpers) and `plan-past-years-questions.md`.

**Aim:** an admin, the President, the Treasurer or the Secretary asks a named person a question about
the community's old finances. That person sees it waiting for them. Everything still open is in one
list, with who it waits on.

---

## 1. Design calls (all settled, Peter, 2026-12-31)

Peter took every recommendation. The rest of the plan is written to them.

| # | Question | Decided |
|---|---|---|
| **D1** | **Schema:** add two collections, `past_questions` and `past_question_rows` (§5)? | **Yes (Peter, 2026-12-31); applied.** Neither existing notes collection can hold a question (§4) |
| **D2** | Which questions does a past books helper see? | Only the ones put to them. The board, admins and the bookkeeper see all of them |
| **D3** | May a question be put to someone who cannot open Past Years? | No. The person is made a helper first, with the existing warning. The form links to Helpers |
| **D4** | May the asker write down an answer they got by phone or in person? | Yes, marked "Written down by Pat". A former treasurer may never sign in |
| **D5** | May the person asked attach a photo or PDF to their answer? | Yes, one file, 4 MB, as owners already can in Something Looks Wrong. This is new for helpers, who upload nothing today |
| **D6** | Does the Finances page show anything? | One line, "2 finance questions wait for you", which opens Past Years. The list itself stays in Past Years |
| **D7** | Does the in-app notice also go to phones as a push? | No. Bell only |
| **D8** | Build the optional email at all? | Leave it until a community asks. If built: off by default, turned on by an admin, and it never quotes the question |
| **D9** | Past Years already has a card called "Questions for you" (the app asking how to label rows). Rename it? | Yes, to "Help label these rows", so the word "question" always means one from a person |
| **D10** | May a property manager ask, once the board lets managers grant helpers? | No. Asking stays with the four roles. A manager who is an admin can ask |
| **D11** | Can a question be about rows after the books' start date? | Not in this version. Helpers never see live money, and live rows have their own notes |

---

## 2. What a question is

| Part | Rule |
|---|---|
| The words | Required, up to 2,000 characters |
| Who it is for | Required, one person |
| About | Optional, any mix: up to 100 past bank rows, one past year, one account, one uploaded statement, one attached file |
| State | **Open** (waits for an answer), **Answered** (waits for someone to read and close it), **Closed** |
| The answer | One text, up to 4,000 characters, with who wrote it and when, and an optional file (D5) |
| Closing note | Optional after an answer. Required when closing without one ("We found the invoice") |

How it moves:

- **Open → Answered:** the person asked answers, or an asker writes down what they said (D4).
- **Answered → Closed:** an asker reads the answer and closes it.
- **Open → Closed:** an asker closes it without an answer and says why.
- The person asked may change their answer until the question is closed.
- **Ask Someone Else** changes who an open question is for. The person it was for stops seeing it.
- **Ask a Follow-up** starts a new question with the same rows, linked to the first. Nothing is
  overwritten, so the first answer stays as it was given.
- A closed question is kept and never deleted. It does not reopen; ask a follow-up.

What a question never does:

- It changes no figure and labels no row. After an answer, someone labels the rows as usual.
- It does not stop a year from closing. A closed year takes questions, as it takes notes.
- It is never shown to owners, in Earlier History or on My account.
- Its words are never sent to the Assistant.

---

## 3. Where people see it

### 3.1 Past Years: "Waiting for you"

A short card at the top of Past Years, above the year picker, because a question may belong to any
year or none. It shows only when something waits for the viewer:

- questions put to them that are open, oldest first;
- for the person who asked, answers they have not closed yet.

```
Waiting for you · 2
  Which owners borrowed from the association?
  Pat Lee asked, Dec 31                                     [Answer]
  What was this fee?   1 row · Mar 4, 2024 · Wire fee · −$45.00
  Pat Lee asked, Dec 30                        [See the Row] [Answer]
```

**Answer** opens a box in place: the question, what it is about, the answer, Attach a File, Save.
A helper with nothing waiting sees no card.

### 3.2 Past Years: "Open Questions"

A button in the page header, beside Helpers: **Open Questions · 5**. It is for everyone who reads
Past Years, except helpers. It opens the one list of everything not closed:

- grouped by who it waits on: each person by name, then "Answered, to read and close";
- each question shows its words, what it is about, who asked and how many days it has waited;
- a **Closed** switch shows the finished ones;
- askers get **Ask a Question**, and on each question **Close**, **Ask Someone Else**, **Write Down
  an Answer**.

A question whose person can no longer open Past Years says so: "Sam Ortiz's access ended Dec 12",
with **Renew Access** (opens Helpers) and **Ask Someone Else**. It still counts as open.

### 3.3 On a row

- **Ask** sits beside **Notes** on each row, and in the bar when rows are ticked ("Ask About 4 Rows").
- A row with a question not yet closed says "Question for Sam Ortiz", or "Sam Ortiz answered".
- The row's Notes panel shows its questions and answers above the notes, so what was learned stays
  with the row. The answer is shown there, not copied into a note.
- **See the Rows** on a question uses the existing `only` filter. Its chip always reads "Your last
  answer" today and must take its words from what set it. Rows across years open the first year and
  say how many are in others.

### 3.4 Finances

One line under the month check line, in the style of `MonthCheckLine.vue`: "2 finance questions wait
for you". It opens Past Years. It shows only to the board view and only when something waits; owners
never see it, and a failed read shows nothing. A helper usually cannot open the board's Finances, so
Past Years and the bell are their way in.

### 3.5 What a helper may see

`pastBooksGate` lets a helper through only on routes that opt in, and that stays the rule.

| Thing | A helper sees it? |
|---|---|
| A question put to them, with its past rows, year and account name | Yes, open or closed, while their access holds |
| Any other question, or how many there are | No. The server leaves it out |
| A statement named on their question | Its account and dates, with the existing CSV of its rows. Not the original file, which can carry full account numbers |
| A file attached to their question | Yes. The asker is told first: "Sam Ortiz will be able to open this file" |
| Bank rows on or after the books' start | No. Checked again on each read, because the start date can move |
| Who else can be asked | No. That list goes to askers only |

When access ends or is taken back, the questions, answers and files stop at once. The bell row
stays in their account, so **the notice never contains the question's words, a name or an amount**.

---

## 4. Can an existing collection hold it?

| Collection | Why not |
|---|---|
| `past_row_notes` | `row` is required and a note is deleted with its row, so a question with no row cannot exist. It has no person asked, state or answer. |
| `past_year_notes` | The closest: it has `state`, `answer`, `answered_by` and `file`. But it holds **owners'** notes. `member` is the owner who wrote it, and My account reads notes by that id; only the check on home and shared year would keep a board question off the page of the person asked. The Owners tab would list board questions as owner notes. Every current reader would need a new filter, and one missed filter is a leak. It also has no link to rows. |
| `hoa_tasks` | It has people and a state, but it can be read through ordinary Directus permissions, not only by the server, and it has no answer. Past-books data is server only. |

So a new collection is needed, plus one that links a question to its rows.

---

## 5. The schema change (applied 2026-12-31)

Two new collections. No existing field changes. Both are server token only, with no permission rows,
and `FULL_ONLY` in the community's export, like `past_helpers`.

**`past_questions`**

| Field | Type | Holds |
|---|---|---|
| `id` | uuid | |
| `organization` | M2O `hoa_organizations`, CASCADE, required | The community |
| `question` | text, required | The words |
| `asked_member` | M2O `hoa_members`, SET NULL | The person asked |
| `asked_user` | M2O `directus_users`, SET NULL | Their login when asked, as `past_helpers` keeps both |
| `asked_by` | M2O `directus_users`, SET NULL | Who asked |
| `state` | string: `open` · `answered` · `closed`, default `open` | |
| `year` | integer, null | The past fiscal year. A number, not a link, because a year may have rows before its `past_years` record exists |
| `account` | M2O `bank_accounts`, SET NULL | |
| `statement` | M2O `bank_statement_imports`, SET NULL | A statement already uploaded |
| `file` | M2O `directus_files`, SET NULL | A file the asker attached |
| `answer` | text, null | |
| `answer_file` | M2O `directus_files`, SET NULL | A file attached to the answer (D5) |
| `answered_by` | M2O `directus_users`, SET NULL | Who typed it. Not the person asked means "Written down by" |
| `answered_at` | timestamp, null | |
| `helper` | M2O `past_helpers`, SET NULL | The grant it was answered under, if any |
| `closed_by` | M2O `directus_users`, SET NULL | |
| `closed_at` | timestamp, null | |
| `closed_note` | text, null | |
| `follows` | M2O `past_questions`, SET NULL | The question this follows up |
| `user_created`, `date_created`, `user_updated`, `date_updated` | as every collection | |

**`past_question_rows`**

| Field | Type | Holds |
|---|---|---|
| `id` | uuid | |
| `organization` | M2O `hoa_organizations`, CASCADE, required | |
| `question` | M2O `past_questions`, CASCADE, required | |
| `row` | M2O `bank_transactions`, **SET NULL** | The past bank row |
| `row_text` | string(300), null | "Mar 4, 2024 · Wire fee · −$45.00", as it was when asked |
| author fields | as above | |

`row_text` is there because removing a statement deletes its rows, and uploading it again makes new
ones. The question then still says what it was about, with "This row was removed with its statement".

**No schema for:** the email switch (one key in `hoa_organizations.modules`, as
`managers_may_grant_past_helpers` is), the filters (§8) or the notices.

**How it is applied:** `scripts/add-past-questions.ts` with its work in
`scripts/lib/past-questions-fields.ts`, copied in shape from `add-past-helpers`: dry run by default,
safe to run twice, writing nothing on a conflict. The dry run is shown and the phase stops. Peter says
yes in that session. Then `--apply`, `pnpm snapshot:layout`, `pnpm generate:types`. Until then
`questionsReady()` is false, the screens show nothing new and writes answer 409 `not_ready`.

---

## 6. Who may do what

Two additions to `pastBooksAccess` (`core/shared/bank/past-access.ts`), built from what exists:

- `canAsk`: `canGrantHelpers({ …, manager: false })`. That is already exactly admin, President,
  Treasurer and Secretary (`records:keep`). The `manager: false` keeps the board's switch for
  granting helpers from also letting managers ask (D10).
- `canAnswer` is per question, so it is a pure function, not a flag: the caller is `asked_user`, their
  membership is still active with that login, and they hold `canNote` now.

| Action | Who |
|---|---|
| Ask, ask someone else, follow up, close, write down an answer | `canAsk`: any of the four roles, not only the one who asked |
| Answer, change an answer | The person asked, while they can open Past Years |
| Read every question | `canRead`: admins, board seats, the bookkeeper, a manager the board's switch admits |
| Read their own | The person asked, a helper included |

**Who can be picked.** Active members with a login who can open Past Years today, in three groups:
"Board and admins", "Property managers" (with the bookkeeper grant, or admitted by the board's
switch) and "Helpers" (with the date their access ends). The server builds the list from the members,
seats and grants with the same functions the gate uses, and checks it again on save. Someone missing
from it is reached through "Someone else? Give them access first", which opens Helpers. An asker may
pick themselves; no notice is sent.

**Other gates,** as for row notes: `pastBooksGate` in its usual order, so payments or funds must be
on, writes stop while QuickBooks leads, and the demo community is read only.

**Logged:** a helper's answer writes a board-only ledger line under their name, as their notes do
(`past_helper_answered`, the answer in the payload), again each time they change it. The board's own
questions and answers are kept on the question, not logged, as with board notes.

---

## 7. Notices

**In-app, always:** through `notifyUsers`, with category `request`, `push: false` (D7) and no `email`.

| When | Who is told | Words |
|---|---|---|
| Asked, or passed to someone else | The person asked | "Pat Lee asked you a question about past finances" |
| Answered | The one who asked | "Sam Ortiz answered your question about past finances" |
| Closed, or an answer changed | Nobody | |

- The bell opens `/admin/past-years?question=<id>`. That needs `past_questions` in
  `COLLECTION_TYPES` and a path in `core/shared/notifications/bell.ts`; without them the row would be
  treated as an announcement.
- A bell row does not turn into an email later: the daily or weekly digest never reads bell rows, and
  `notifyUsers` turns off Directus's own notification email.
- Someone who has muted Requests gets no bell. "Waiting for you" does not depend on it.

**Email, not built until a community asks (D8).** Then: `modules.past_question_emails`, off unless set, changed by an admin
only and logged. It sends the bell's words and a link, never the question. It respects each person's
email settings. 1033 Lenox stays off, and no script, seed or walk sets it there.

---

## 8. Two new views on Rows

In `VIEWS` (`app/components/PastBooks/past-years.ts`), after "Needs a look":

| Key | Label | Keeps a row when |
|---|---|---|
| `notes` | Has a note | `row.notes` is not empty |
| `question` | Has an open question | a linked question is `open` or `answered`, so not closed yet |

- Both tabs show only while there is such a row or the view is chosen, as "No home yet" does. There
  are already eight tabs.
- They combine with the account, home, fund, month and search filters, since those apply to any view.
- "Has a note" needs no schema: the year's read already carries notes.
- `PastRow` gains `questions?: { id, state, forName }[]`, filled on the screen from the question list.
  The year's route stays unchanged, and a helper's rows show only their own questions.

---

## 9. Routes

All under `core/server/api/org/past-books/questions/`, with the work in
`core/server/utils/past-questions.ts` and the pure rules in `core/shared/bank/open-questions.ts`.
(`core/shared/bank/past-questions.ts` is the existing labelling questions.)

| Route | Does |
|---|---|
| `GET questions?orgId` | Questions the caller may see, with their rows' facts, `waiting` and `canAsk`. `closed=1` includes closed ones. Opts in helpers, filtered to their own |
| `GET questions/people?orgId` | Who can be asked. Askers only, read when the form opens |
| `POST questions` | Ask. Checks the person, rows (past, this community), year, account and statement |
| `POST questions/[id]/answer` | Answer, change it, or write one down |
| `POST questions/[id]/pass` | Ask someone else |
| `POST questions/[id]/close` | Close, with a note if there is no answer |
| `POST questions/[id]/file`, `GET questions/[id]/file?which=question\|answer` | Attach, and open through the app, never by the file's own address |

- A change made from an old screen (answered or closed meanwhile) is refused with 409 and what it is
  now, not overwritten.
- Someone else's question answers 404 to a helper, not 403, so it does not reveal that it exists.
- Files use `storeRecordUpload` with a new mark, `pastQuestion: "record-past-question"`, count toward
  storage and can be opened only through this route.
- The questions and their rows are one batched read. The Past Years page makes it alongside the years
  list; Finances makes it after its own figures are up.

---

## 10. Phases

One session each, in order. Each ends with its tests, typecheck and a commit on local `main`; no push.
Walks are in `payments-test`, as an asker and as a helper, at 375 and 1280.

| Id | Model | What | Tests that prove it |
|---|---|---|---|
| **OQ.0** ✓ built 2026-12-31 | Sonnet | "Has a note" view (§8). No schema, so it can go first or alone | `VIEWS` unit test: a row with and without notes, combined with a month and a search. Worksheet test: the tab is hidden at zero and stays while chosen |
| **OQ.1** ✓ applied 2026-12-31 | Sonnet | The schema script, types and export entries. (`questionsReady()` moves to OQ.2, its first user.) | Script against a fake client: a dry run makes only GETs, a second run changes nothing, a field of another type stops it, a policy on either collection stops it. Export completeness test names both collections |
| **OQ.2** ✓ built 2026-12-31 | Sonnet | `open-questions.ts` (states, who may do what, who waits, who can be picked), `canAsk`, and the routes except files | Pure: every allowed and refused state change. Access: each role against each action, including a switched-on manager who may not ask. Routes: a helper gets only their own and 404 for others; an expired, taken-back or inactive helper gets nothing; a live row or another community's row, year, account or statement is refused; 409 on a stale answer or close; QuickBooks and demo refusals; a helper's answer is logged |
| **OQ.3** ✓ done 2026-12-31 | Opus | Review of OQ.2 for leaks, then the screen design at 375 and 1280, written into `spec-past-books.md` §14.5, with `docs/mockup-finance-open-questions.html` | A test for each leak found. My account's Earlier History answer is identical with and without questions. The design is shown to Peter before OQ.4 |
| **OQ.4** ✓ built 2026-12-31 | Sonnet | "Waiting for you", Open Questions, the ask form, answer, close, pass on, write down, follow up. The D9 rename | Component tests: card absent when nothing waits; list grouped by person; ended access shows its two ways on; a helper sees no Open Questions button; a refusal shows in the form and keeps what was typed |
| **OQ.5** ✓ built 2026-12-31 | Sonnet | On rows: Ask on one row or many, the row's mark, questions in the Notes panel, See the Rows, the "Has an open question" view | `VIEWS`: open and answered kept, closed not. Worksheet: asking about ticked rows sends those ids; the chip names what set it; a removed row shows its `row_text` |
| **OQ.6** ✓ built 2026-12-31 | Sonnet | Bell notices with their link, and the Finances line | Notice test: `push: false`, no `email`, no question text, name of a home or amount in it; asking yourself sends nothing. Bell test: the row opens the question. Finances: absent for owners, at zero and when the read fails |
| **OQ.7** ✓ built 2026-12-31 | Sonnet | Files on the question and the answer | Wrong kind and over 4 MB refused; storage counted; a helper opens only their own question's files; nothing opens after access ends; the asset proxy refuses the file |
| **OQ.8** reviewed 2026-12-31; walked as asker, helper and owner; director and bookkeeper still to walk | Opus | Review of the whole, the full test suite, and a walk as asker, helper, director, bookkeeper and owner | Everything passes. The owner finds no trace. Guides and release notes are updated |
| OQ.9 (held, D8) | Sonnet | The optional email, only once a community asks | Off unless set; only an admin changes it; the email holds no question text; a muted person gets none; no test or script sets it for 1033 Lenox |

**Settled while building OQ.2** (check in OQ.3):

- An asker writes an answer down on an open question, or changes one that was written down. They
  cannot write over an answer the person typed themselves (403).
- Every change sends `seen`, the question's `version` as the screen showed it. The write is also
  conditional on the state, person and answer read.
- A closing note is up to 2,000 characters.
- A follow-up sent with no `rowIds` takes the first question's rows.
- A row now on or after the books' start is listed with no date, amount, name or saved words, for
  everyone.
- The helper's answer stays on its Ledger line, and is left out of what the Assistant and search read.

**Settled in the OQ.3 review:**

- On the Ledger page, a property manager who cannot open Past Years sees that a helper answered, not
  the answer.
- A row whose record is gone is judged by the day in its saved words, so those too go once that day
  is on or after the books' start.
- One change at a time for a question on one server, and an answer writes the person it was put to
  again. Accepted: on two servers within milliseconds, a pass could still land just after an answer.
- Writing an answer down from an old screen is 409 with the question as it is, before 403.

**Design approved (Peter, 2026-12-31), as drawn in the mockup and §14.5.** Where they differ from §3
above, they win: "Give Access Again" replaces Renew Access, a helper keeps a "Your Earlier Questions"
link, and an asker may tick rows in a closed year, only to ask about them.

**Walked after OQ.4** in `payments-test` as an asker, at 375 and 1280, light and dark. Not walked: a
helper's screens and the person asked answering or changing their own answer, which need that
person's sign-in; component tests cover them. Writing an answer down and then changing it went
through the same route and `answered_at` match against the real database.

**Walked after OQ.5** in `payments-test` as an asker, at 375 and 1280, light and dark: one row, four
ticked rows, the mark and Notes panel, writing an answer down, See the Rows (one year and two), the
view and ticking in the closed year. Not walked: a helper's screens; asking yourself (the signed-in
account is not in the list of people who can be asked there); and giving access from Ask Someone Else
(a grant leaves a record that taking it back does not remove).

**Walked after OQ.6** in `payments-test` as an asker, at 375 and 1280, light and dark: the links to an
open, an answered, a closed and a made-up question, the bell's window and its button while Past Years
was open (with a notice held only in the browser), and the line on Finances. The three notices written
had the words of §7 and nothing else. Not walked: a notice arriving in a real bell, a helper's link, and
the Finances line for an owner. A helper's question that was closed without an answer is in no list they
have, so its link shows the "can't be shown" line (check in OQ.8).

**Built in OQ.7** (screens in `spec-past-books.md` §14.5): a question's file is left out of every file
list, and of the export's shareable copy (the full copy has had it since the choice below). **Peter, 2026-12-31:** a written-down answer's file stays
under the person's own answer unless they remove it or attach their own; the card says who added it.

**Walked after OQ.7** in `payments-test` as an asker, at 375 and 1280, light and dark: a PDF and a photo
on a question and on a written-down answer, opened and replaced; the wrong kind, over 4 MB, and a file
that failed after the words were saved. Not walked: a helper's screens and the person asked attaching to
their own answer. The test questions, files and notices were removed.

**Reviewed in OQ.8** (2026-12-31). Fixed, each with a test:

- A failed read of the answers' file names took the whole list down, and could fail an answer already saved.
- A person whose membership was replaced could not answer, and Ask Someone Else refused them as "already
  with them". Asking them again now works.
- Removing or replacing an answer's file from an old screen could delete a newer file nobody there had seen.
- An asker who had left the board was still told by the bell who answered. Now only someone who can open
  Past Years is told.
- When the question could not be read again after an answer was saved, the asker's notice and the helper's
  Ledger line were skipped.
- Two servers attaching a file at once could say "attached" about one that was lost. It is now refused and
  removed. Accepted: within milliseconds, a pass can still land as a file is attached to the question, and
  the new person can open it, as after any pass.
- A helper's question closed without an answer was in no list. "Your Earlier Questions" holds it.

**Peter, 2026-12-31:** an answer whose asker can no longer ask (off the board, or gone) waits in "Waiting for
you", and counts on Finances, for everyone who can close it. The bell tells nobody new.

**Peter, 2026-12-31:** the export's full copy holds the questions' files as well as the questions. The
shareable copy holds neither, and says the files are left out.

**Walked in OQ.8** (2026-12-31, `payments-test`). As asker: ask with a file and about a row, write down an
answer, change it and remove its file, close with and without an answer, the closed list and a link. As
helper (Olive Owner, access given and taken back): the bell and its link, answering with a file, taking over
a written-down answer ("Added by"), earlier questions, another person's question refused, and access taken
back while typing (nothing saved, the words kept to copy). As that owner afterwards: no trace on Finances,
My account, the Ledger or search. Not walked: a director with no officer role, and a bookkeeper, since
`payments-test` has neither.

Seen on the walk and left: after access is taken back, the old bell notices stay (they hold no question
text) and their link leads to Documents with no word why; a page already open keeps what it had loaded
until it is reloaded.

OQ.4 and OQ.5 both change `Worksheet.vue`, so they never run at the same time.

**Useful early:** after OQ.4 a question with no row can be asked, answered and closed. The former
treasurer sees it by opening Past Years; the bell comes in OQ.6.

**Before use in 1033 Lenox:** the former treasurer needs an active membership, a login and a helper
grant, since a grant invites and emails no one. Without them, the asker talks to the former treasurer
and uses Write Down an Answer.

---

## 11. Left out

- Questions about live rows (D11), and questions to owners or anyone outside the community.
- A back-and-forth thread. One question has one answer; a follow-up is a new question.
- Due dates and automatic reminders. The list shows how long each has waited.
- Labelling rows from an answer, and drafting questions with the Assistant.
- Stopping a statement with an open question from being removed. `row_text` keeps the record instead.
