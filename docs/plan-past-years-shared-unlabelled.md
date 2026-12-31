# Plan — Share a month before every row is labelled

Decided by Peter, 2026-12-30: owners see totals, with what the admins have not labelled flagged; admins
may label those rows after the month is shared, and that is recorded. Changes the sharing rule in
`spec-finance-year-parts.md` §4.

## Today

- A month with any row not fully labelled cannot be shared (`rows_not_labelled`, `past-sharing.ts`).
- Shared months are read only.
- The Finances page already counts such money as "Not yet labelled".

**Built 2026-12-30.** All five points and "Done when" (`tests/server/past-sharing-unlabelled.test.ts`).

## Change

1. ✅ **Sharing.** `rows_not_labelled` stops blocking. It becomes a warning before sharing: "March has 4
   rows not labelled yet. Owners see them as Not yet labelled." A month that has not ended, or whose
   statement does not add up, is still refused. Closing a year and posting into the books still need
   every row labelled.
2. ✅ **Labelling after sharing.** In a shared month, a row with no confirmed line may be labelled once.
   A row already labelled stays read only, including Clear Label. A closed year stays read only.
   Imports, deletes, rate changes and merges stay refused as today.
3. ✅ **Record.** Each such label writes an audit entry: who, when, the row's date and amount, what it
   became. The row shows "Labelled after sharing, <date>, by <name>", worked out from `confirmed_at`
   and `confirmed_by` against `shared_at`. No schema change.
4. ✅ **What owners see.** On My account's earlier history, for the shared months:
   - the community's money in and money out, with the part not yet labelled named and flagged;
   - "No payment matched yet" in place of "Not paid" while any money in is unmatched (unlabelled, or
     an assessment with no home);
   - one line: "Some money is not matched to a home yet. If you paid and it is not shown, tell us."
     with "Something Looks Wrong".
   Totals only: no payer names, bank wording or account numbers. The board's preview as an owner
   shows the same.
5. ✅ **Owners are told when it changed:** the year's "Updated" line counts a label made after sharing.

## Done when

On a fixture: a month with unlabelled rows shares; an owner sees totals that add up to the bank, with
the unlabelled part flagged, and no "Not paid" while money is unmatched; an admin labels an unlabelled
row in that month, cannot change it again, and the audit entry and row mark exist; a labelled row in a
shared month is still refused; a closed year is unchanged.
