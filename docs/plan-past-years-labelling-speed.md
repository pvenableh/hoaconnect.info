# Plan — Faster labelling in Past Years

Asked 2026-12-30, after about 1,300 rows of 2022–2024 were labelled in a live community. The people doing this are not designers or bookkeepers: plain words, few presses, and the form never out of sight.

## What slowed it down, and the answer

| What happened | Answer |
|---|---|
| The payee panel sits above the rows; "Label N Rows" opens the form far from the ticked rows | **Wide screens (1200px and up): two columns.** Rows on the left. On the right a panel that stays put while the page scrolls. Smaller desk screens: the bulk form docks to the bottom of the window |
| No search | **Search box** over the bank's words, amount, date, vendor and label. "Select All N" then takes every match |
| One vendor shows as three or four payees | ACH wording is cut back to the company name before grouping (`payee-key.ts`; the group also re-reads stored rows) |
| The vendor box starts with the bank's text and must be cleared | The box starts **empty**. The bank's name is offered underneath: matching vendors, or "Add … as a Vendor", one press |
| "Show More" | The next rows load by themselves as the list is scrolled to its end (the button stays) |
| One Confirm per payee | **Confirm All Ready**: the ready payees as a ticked list, then one press |
| A payee with mixed amounts (dues and a special assessment) | **Amount buttons** ("$450.00 × 12") above a searched or one-payee list; pressing one ticks those rows |

## The right-hand panel (wide)

One thing at a time, from what the person is doing:

1. A row opened → that row's form.
2. Rows ticked → the form for all of them. No "Label" press. Ticking more rows keeps what was chosen in the form.
3. Split by Fund pressed → its proposal.
4. Nothing → "Who the money was with" and the transfers.

"See the Rows" on a payee shows its rows **and ticks them**, so the form is ready; untick the ones that differ. Shift-click ticks a run of rows.

## Narrower and phone

- 768–1199px: one column as before. The payee list is held to part of the window and scrolls inside it, so the rows start on the first screen. A single row still opens under itself; the bulk form docks at the bottom.
- Phone: unchanged but for the search box (confirm only; selecting is a desk job).

## Not done

- Stored `payee_key` values are not rewritten. Grouping re-reads the bank's words, so old rows group correctly; what was remembered stays under the key it was saved with.
- Short wording such as "FPL DIRECT DEBIT ELEC PYMT PPD ID" still groups apart from "ORIG CO NAME:FPL DIRECT DEBIT": where the company name ends cannot be told. Search covers it.
