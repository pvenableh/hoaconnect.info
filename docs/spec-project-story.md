# Spec: a project's story and cost

What an HOA project page shows once the work is real: what it cost, where the money went, what
happened in order, and the papers behind it. Built 2027-01-01, using a finished roof replacement as
the example.

## 1. Why

The project page opened on an empty task list. A board member asking "what did the roof cost, who
did it, and when does the warranty end?" had to read four tabs and the bank. The Overview answers
that first.

## 2. Words

- **Step**: a row of `hoa_project_events`. It may hold a note, files and the meeting where it was decided.
- **Payment**: a past bank payment (`bank_transactions`) connected to the project, in whole or in part.
- **Budget**: what was agreed, `hoa_projects.budget_amount`. For contract work, the contracts' total.

## 3. Schema (applied 2027-01-01, `pnpm add:project-payments`)

- `project_payments`: `organization`, `project` (deleted with it), `row` and `step` (emptied when
  theirs goes), `paid_on`, `amount`, `label`, author fields. Server only: no role reads it directly.
  `paid_on`, `amount` and `label` are copies, so a payment still reads if its bank row goes.
- `hoa_project_events.meeting`: the meeting where a step was decided (emptied if the meeting goes).

Until both exist, `payments_ready` is false and the page offers no Connect.

## 4. Cost and payments

- Paid = connected payments + the project's expenses. The typed `actual_spend` counts only when
  there is neither.
- Payments with the same label add up together. That is the whole breakdown.
- One bank payment can be split over labels and projects; the parts never exceed the payment.
- A payment whose bank row has no invoice or receipt says so, with a count above the list. A check
  image is not one. It is judged by the whole bank payment: a part that no paper explains is named so
  in its label.
- Connecting changes nothing in Past Years, and needs the right to read Past Years.
- Past Years names the projects a row is connected to.
- Residents who may see a project never receive payments, step files, step costs or meetings they
  could not open themselves.
- Not built on purpose: budget against actual per label, forecasts, reconciliation.

## 5. Overview

- Order on a phone: figures, cost, paid over time, timeline, events, vendors, payments, files. At the desk the timeline is on the left.
- Long timelines show a short run first, then Show All.
- The dates line under the title gives the start and the finish.
- Work that ended more than 60 days ago draws no today line, and finished projects that old are left
  off the community timeline, with a line saying so.

## 6. Figures and charts (2027-01-01, asked for by Peter)

- **Figures**: how long it ran, events, payments (and how many have no invoice), files, vendors.
- **Cost against budget**: one bar. What went past the budget is the red part, and is also said in words.
- **Paid over time**: the running total on a real time scale, with the budget as a dashed line. Drawn
  only from two payment days up. Pointing or arrow keys read a day; a table holds the same figures.
- **Events**: how many of each kind.
- **Vendors**: what they did, contact, phone, email, website, and what each was paid. A payment belongs
  to the vendor its bank row is labelled with in Past Years; anything else is stated as one amount, so
  the list adds up. Residents never receive the contact details.
- Bars use `--theme-accent-mark`, the community colour as bright as a mark may be (3:1); links and
  buttons keep the darker ink, which has to be read as text.
- Budget colours are green within and red past it on every project, never the community colour: 1033
  Lenox's is red, which made the two parts look the same. What the money went on is grey beside them.
  Other marks use the community colour. No forecasts, no second axis.
- The spending line is smooth (Peter, 2027-01-01) and turns from green to red past the budget. A dot
  marks each day something was paid, because a smooth line alone would suggest spending between them.
- **What Happened** reads as a list or across the page, newest or oldest first. A list starts newest
  first; across starts at the beginning. Each reader's choices are kept in a cookie.
