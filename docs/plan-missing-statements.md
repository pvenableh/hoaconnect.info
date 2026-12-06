# Plan: show missing financial records and statements

Status: proposal (read-only research; nothing built). Asked by Peter so the board can see gaps such as 1033 Lenox's June–November 2026.

## 1. What "missing" means

Three kinds, in the order they pay off:

1. **Uncovered months (the main one).** A month, up to last month, that no published `bank_statement` report covers. Coverage is the union of each report's `period_start`..`period_end`, not an exact one-report-per-month match. That matters because the 1033 import is one report, "Monthly balances 2025–2026", whose period runs Jan 2025 to the last legacy month (`finance1-reports.ts`). It covers every month in that span. A per-month-report rule would flag all of it falsely.
2. **Funds with no opening balance.** A fund where `opening_balance` is empty or `opening_balance_date` is null. `director-intel.ts` already does a version of this, but only for Operating. The 40-Year Special Assessment fund (commit f4f4f2a6) is the live case: its opening balance waits on the November statements.
3. **Balance breaks.** One statement's ending balance does not equal the next one's opening. Defer this. Reports are PDFs or files, so ending and opening balances are not stored as data. It is only possible if the statement form grows numeric fields, and that starts to look like QuickBooks. Out of scope for v1.

**1033 specifics.** Legacy data stops May 2026, so June–November 2026 is six uncovered months. Reserve and Special stop earlier, so they are uncovered from their own last month. That is only visible if coverage is judged per fund or account. Today the `fund` field on `hoa_financial_reports` is documented as "a reserve study's fund", and the 1033 import sets `fundKind: null` on the combined statement. So for v1, **judge coverage per organization for bank statements**. Per fund or account is a follow-up that needs an optional per-account statement upload (fund set on the report). Fund-level staleness can also be read from the ledger instead: the latest dated allocation or expense per fund, from `finance_funds` plus the rows `fundBalances` already takes.

## 2. Where the data lives

- `hoa_financial_reports` (`core/types/directus.ts:1286`): `report_type`, `period_start`, `period_end`, `status`, `audience`, `fund`. Only `published` reports count, as in `requiredPostings`. Drafts do not close a gap. The 1033 finance history arrived as **drafts**, so it will show gaps until the board publishes it. That is correct, but the UI should say "N drafts waiting to publish" next to the gap.
- `finance_funds`: `kind`, `opening_balance`, `opening_balance_date`, `status`. Read by `fundBalances` in `core/shared/funds/balances.ts` (`operatingFundOf`, etc.).
- `core/shared/finance/reports.ts` already holds the pure checklist, `requiredPostings(reports, fiscalYear, today)`, plus `ReportRow`, `reportPeriodLabel` and the `parts`, `daysIn` and `pad` date helpers. The new function belongs here, so it stays pure with "no clock (callers pass today)".
- `core/shared/reporting/ledger.ts` has `monthKey` and `monthlySeries`. Reuse `monthKey` for the month grid. `monthlySeries` already knows which months have entries, which is the "activity but no statement" signal.
- UI: `app/components/Payment/FinancialsReport.vue` (Reports tab; the fund data it needs, `fundData.funds`, is already loaded there) and the existing required-postings checklist. Director intel is `core/server/utils/director-intel.ts`; its `gaps: string[]` (line 177) feeds the AI briefing text.

## 3. Where it shows, who sees it, cost

- **Reports tab checklist (primary).** Add a "Records" row set next to the required postings. Example: "Bank statements: missing Jun–Nov 2026 (6 months)", with each gap as a link to upload with the period prefilled. A green "All months covered" row when clean. Visible to people who can write reports (`requireReportWriter`).
- **Board-only alert (secondary).** A small dismissible banner on the finance landing for board and manager viewers only. It should fire once a gap has run past a grace period (e.g. the previous month is uncovered after the 20th of the next month), to avoid nagging on day 1. It should not nudge owners to do anything: owners see only what `mayReadReport` already lets them read.
- **Director intel.** Add the same findings to `gaps` so the briefing says "no bank statements on record for Jun–Nov 2026" rather than guessing. This is nearly free: the missing-opening-balance gap already exists there. Extend it from Operating to every active fund.
- **Cost.** No new collection and no new fields. The reports tab already loads the reports list and `fundData.funds`, so the check runs client-side on rows in hand: **zero extra Directus reads** there. Director intel already reads funds; if it does not already read reports, add **one** `hoa_financial_reports` read, filtered to `report_type=bank_statement`, `status=published`, and only the fields `period_start` and `period_end`. At ~40ms per serialized read that is one added read. Avoid a per-fund read loop. Only organizations at the `records` level or above (`financial_reports` feature on) get the report check; the fund check requires `funds` (Track).

## 4. Options

- **A. Pure helper plus checklist row (recommended).** `missingStatementMonths(reports, today, {from?})` and `fundsMissingOpening(funds)` in `core/shared/finance/reports.ts`, shown in the Reports tab checklist and fed to director intel `gaps`. No schema change. About a day.
- **B. A + board alert.** A adds a banner with a grace period and a dismiss, kept per user in localStorage or in the existing notification mechanism. A day more. Worth it, because the board is the audience for this gap, but it comes after A has been used for a cycle.
- **C. Per-account expectations.** Add a "statements expected" setting per fund or account (start month, cadence), with a gap per account and balance matching. Real data model, closer to a reconciliation product. Not recommended for a reporting system.

**Recommendation: A now, B next.** Calendar start: use the earliest of the first published bank statement's `period_start` and the org's first fund `opening_balance_date`. Never flag months before the community started using the app. This also keeps a new community clean.

## 5. Build plan

1. In `reports.ts` add `missingStatementMonths(reports, today)`. It merges the published `bank_statement` periods, walks months from the earliest start to the last full month before `today`, and returns contiguous gap ranges, e.g. `{ from: "2026-06", to: "2026-11", months: 6 }`. Add `fundsMissingOpening(funds)`, which returns the active funds whose `opening_balance` or `opening_balance_date` is empty. Add a `statementGapLabel` using `reportPeriodLabel`'s wording.
2. Reports tab: render the rows, with an "Upload statement" action that prefills the period. Also count draft statements that cover a gap ("2 drafts waiting to publish").
3. Director intel: push the same gap sentences into `gaps`; replace the Operating-only opening check with `fundsMissingOpening`.
4. (B) Board-only banner with a grace day, shown to viewers who can write reports.
5. Docs: one paragraph in `docs/spec-finance-levels.md`.

## 6. Tests (Vitest, pure functions)

- `missingStatementMonths`: no reports returns no gaps (no start date); one report Jan 2025–May 2026 with today in Dec 2026 returns one gap Jun–Nov 2026 (6 months); the current month is never a gap; two reports with a hole between them return the hole only; overlapping or adjacent reports merge; drafts and withdrawn do not count; non-bank-statement types do not count; a year boundary (Dec to Jan) and a fiscal start month other than January are correct.
- `fundsMissingOpening`: empty balance, zero balance with a date (set, not missing), balance without a date, closed funds ignored.
- Director intel: gap text appears for a missing opening on the Reserve fund, not just Operating.
- Component test for the checklist row (gap, clean and draft-waiting states).

## 7. Platform value

Every community has monthly bank statements, and boards and auditors ask "are we missing any?" Showing it makes the Records level concrete without becoming accounting software, and it is a clear reason for a board to upload into HOA Connect each month, which keeps the document history complete (the same data Ask the HOA cites). It is also a clean demo for sales to prospect boards ("it tells you what is missing"). The keep-it-simple limit: flag gaps in the file record, never reconcile balances.
