# Spec — Finance levels and reference reports (Phase 2)

Plan: `docs/plan-funds-and-ar.md` §1, §7, §8, §9 Phase 2, §10.3; `docs/plan-payhoa-parity.md` §5 (Phase 3, reference reports) and its question 4. Written 2026-12-04 from branch `claude/funds-ar-b51a1f` at `f9fa62f0` (Phase 1 steps 1–11 committed; another session is still editing Phase 1 money paths in this worktree). Every organization on the instance is test data: no migration or backfill.

> One code path for every level. A level only decides which surfaces exist and which routes answer; with funds off, everything sits in Operating, as Phase 1 already reads a null fund.

This spec's build order replaces the Phase 2 table in plan §9. Pricing (§10.3) stays open: this phase builds the level as a capability that a plan or add-on can set later, and sets no price.

## 1. Plan claims re-checked

Confirmed: `modules` is the per-org JSON map the plan names (`core/app/composables/useModules.ts:3-11`); no `hoa_financial_reports`, budgets or Plaid code; Ask the HOA has a document index (`ai_doc_chunks`, `core/server/utils/rag-ingest.ts`) beside the ledger index. Wrong, missing or out of date:

1. **The server module check has landed.** `requireModule(event, orgId, key)` and the pure `moduleOn` live in `core/server/utils/addons.ts:74-104` (Connections, not building-blocks), answering from one `hoa_organizations` row batched with the role context (`orgGateSpecs`, `:38-47`). Only the access and camera routes call it (`core/server/connections/access-routes.ts:60`, `camera-routes.ts:52`). No money route checks a module: turning Payments off today hides the dock entry and nothing else.
2. **The billing worker ignores modules.** It reads every active org (`scripts/billing-worker.ts:854-858`, no `modules` field) and generates dues, late fees and autopay regardless. A Records-level org must be skipped there, not only in the nav.
3. **`modules` is a boolean map written from the browser.** `ModulesForm.vue:94-101` merges the form over the stored map and saves through the Directus SDK, so a level string survives a save, but `moduleOn` reads any value that is not `false` as on (`addons.ts:75-78`). The map is public (`core/server/utils/public-org.ts:50`), so the level reaches the client with no extra read.
4. **Ask the HOA's document index has no visibility.** `retrieveRagContext` filters chunks by organization only (`core/server/utils/rag-retrieve.ts:61`) and is called the same way by the owner route and the staff assistant (`core/server/api/ai/ask.post.ts:114`, `chat.post.ts:82`); ingest indexes any published row (`rag-ingest.ts:266`). Only the ledger index carries a tier (`core/server/utils/ledger-index.ts`). A board-only report indexed as-is would answer owners.
5. **The indexer reads PDFs only** (`rag-ingest.ts:119`), and there is no spreadsheet library in `package.json`. Record uploads accept PDF, JPEG, PNG and WebP by magic bytes (`core/server/utils/private-uploads.ts:33-56`). Payhoa-parity's "table-aware chunking for XLSX" needs a new dependency.
6. **`ai_doc_chunks.source_collection` is a closed list**: two dropdown choices (`scripts/create-ai-rag-collections.ts:124-127,162-170`), a typed union (`core/types/directus.ts:93`), a hook allow-list (`core/server/api/directus/items.post.ts:118`) and a backfill list (`scripts/backfill-embeddings.ts:75-82`). A new source touches all four.
7. **No fiscal year exists anywhere** (no `fiscal_year_start_month`, no field or helper). Reports "by fiscal year" need one.
8. **§7's Records row overreaches.** "Budget" can only be an uploaded budget file: `budgets` and `budget_lines` are payhoa-parity Phase 2 and not built. "Optional read-only bank balances" need Plaid, which is Phase 4. "Required postings" has no definition in either plan (Q5). Expenses sit in no level (Q2).
9. **Nav gaps.** The Money hub needs `payments` or `expenses` (`core/shared/nav/registry.ts:100`), so at Records it would hide and take a reports pill with it. Setup › Funds needs only admin (`:184`). `/admin/reporting` is a retired empty route (`app/pages/[slug]/admin/reporting/index.vue`) kept for bookmarks; do not reuse it.
10. **Documents have no audience.** `hoa_documents` has no visibility field (`core/types/directus.ts:901-916`); every published document is for every member. Payhoa-parity's "typed category on `hoa_documents`" would lose board-only reports, which supports its own question 4 (own collection).
11. **Record files.** A new kind needs a mark and folder (`core/shared/records/files.ts:25-53`), a Records child folder (`core/server/utils/org-storage.ts:66-79`) and a rule in the asset proxy (`core/server/api/directus/assets/[id].get.ts:64-72`).
12. **Plan §8's ledger note** still says visibility is decided in `visibility.ts`; it is `defaultVisibility` in `core/shared/ledger/events.ts` (spec-funds §1.10). Unchanged here.

## 2. Records

`scripts/create-financial-reports.ts`, `pnpm create:financial-reports`, idempotent, `--dry-run`, house style of `scripts/create-funds-collections.ts`. The new collection has no policy entry (permission level none); every read and write is a route on the app token.

**`hoa_financial_reports`**

| Field | Type | Null / default | Notes |
|---|---|---|---|
| `organization` | M2O, CASCADE | required | |
| `title` | string ≤ 160 | required | Defaults from type and period ("Income statement, June 2026") |
| `report_type` | balance_sheet · income_statement · budget · budget_vs_actual · reserve_study · audit · tax_return · bank_statement · other | required | Payhoa-parity §5's list |
| `period_start` · `period_end` | date | start null, end required | A point-in-time report (balance sheet) has only an end |
| `fiscal_year` | integer | required | Written by the route from `period_end` and the org's start month (`fiscalYearOf`); the year the fiscal year ends in |
| `file` | M2O `directus_files`, RESTRICT | required | Marked `record-financial-report`, in `records/financial-reports` |
| `source` | manager · bookkeeper · board · bank | `board` | Labels "from your bookkeeper" |
| `status` | draft · published · withdrawn | `draft` | Withdrawn stays on record; only drafts delete |
| `audience` | owners · board | `owners` | Ledger tiers: owners = every member (Q4) |
| `fund` | M2O `finance_funds`, SET NULL | null | A reserve study's fund; shown only at Track |
| `notes` | text | null | |
| `published_at` · `published_by` | timestamp · user | null | |
| `user_created` · `date_created` · `user_updated` · `date_updated` | | | Author set in a second write |

**`hoa_organizations`**: `fiscal_year_start_month` (integer 1–12, default 1). The finance level is **not** a field: it is `modules.finance_level` (`records | collect | track`), Q1.

**`ai_doc_chunks`**: `audience` (string `owners | board`, default `owners`; existing rows read as owners, which is what governance and documents are); `source_collection` gains the choice `hoa_financial_reports`.

**Seeds.** None in the script. The demo seed (`core/shared/demo/seed.ts`) sets `finance_level: "track"` on the demo org and adds three reports (an owners budget, an owners year-end income statement, a board-only bank statement). Written in step 7, not run.

**Export map** (`core/shared/export/collections.ts`): `hoa_financial_reports` direct, `BOTH` tiers, beside `hoa_documents` (`:377`): a successor manager needs the board-only statements too.

**Community Ledger** (`events.ts` keys, builders in `entries.ts`):

| Event | Visibility | Summary |
|---|---|---|
| `financial_report_published` | owners if `audience` is owners, else board | "The board published the 2026 budget (Jan–Dec 2026)." Never names a household |
| `financial_report_withdrawn` | as published | "The June 2026 income statement was withdrawn: {reason}." |
| `finance_level_changed` | board | "Finances set to Collect (was Track)." Payload lists funds left with a balance |

## 3. Levels and who sees what

`core/shared/finance/levels.ts` owns the table; nothing else names a level.

| Surface (feature key) | Records | Collect | Track |
|---|---|---|---|
| Reference reports (`financial_reports`) | yes | yes | yes |
| Dues, charges, autopay, owner Payments page, payment setup (`payments`) | — | yes | yes |
| Expenses and spending approvals (`expenses`, Q2) | — | yes | yes |
| Funds, transfers, assessments wizard, per-fund report (`funds`) | — | — | yes |
| Bank feed, receivables workspace, QuickBooks (`bank_feed`, `receivables`, `quickbooks`) | — | — | yes (later phases) |

A feature is on when the level includes it **and** its own module toggle is not `false`; the level is a ceiling, the toggle still turns a surface off inside it. Records' own feature (reports) is the floor of every level and has no switch: a stored `false` is ignored, so Money never disappears for a community on Records (decided by Peter, 2026-12-18; 1033 Lenox had reports off and no way to reach its financials). An operator lock still turns it off. Unset level reads as `collect` (Q3).

| Record / action | Owner (member) | Board seat | Manager | Admin |
|---|---|---|---|---|
| Set the finance level | — | — | — | yes |
| Published `owners` reports, by fiscal year | yes | yes | with `documents` grant | yes |
| Drafts, withdrawn, `board` reports | — | yes (`money:read`) | with `documents` grant | yes |
| Upload, edit, publish, withdraw a report | — | `money:enter` | `documents` grant | yes |
| Delete a draft | — | its uploader | its uploader | yes |
| Required-postings checklist | — | yes | with `documents` grant | yes |
| Ask the HOA over reports | `owners` chunks | all chunks | all chunks | all chunks |

Below Track, funds data stays: rows keep their fund, balances and the all-funds report are unchanged, fund surfaces hide, and a write naming a non-operating fund is refused (Q6).

## 4. Routes

All under `core/server/api/`, `orgId` in query or body, reads through the org filter, the role decided before the module check (`addons.ts:16-19`).

| Route | Gate | Does |
|---|---|---|
| `PATCH org/finance-level` | admin | Sets `modules.finance_level` (merging the map, one read, one write); refuses Records while open charges or active schedules remain (Q6); writes `finance_level_changed` |
| `GET org/financial-reports` | member; `financial_reports` | `?fiscalYear=`; owner shape (published, owners) or books shape (all, with drafts and the checklist). One batch read |
| `POST org/financial-reports` | §3 writers; `financial_reports` | Multipart: PDF only (Q7) through `storeRecordUpload`; creates a draft with `fiscal_year`; second write sets the author |
| `PATCH org/financial-reports/[id]` | §3 writers | Meta; `status` publish / withdraw (reason) writes the ledger entry and calls `ingestItem("hoa_financial_reports", id)`; an `audience` change re-ingests |
| `DELETE org/financial-reports/[id]` | §3 writers | Drafts only; removes the file and chunks |
| `GET directus/assets/[id]` (exists) | `mayOpenFinancialReportFile` | `record-financial-report`: published `owners` to members, the rest to §3 readers |
| `POST ai/ask` (exists) | member | Passes `visibleTiersFor(viewer)` to `retrieveRagContext` |
| `POST ai/chat` (exists) | compose access | Passes `["owners","board"]` |
| Phase 1 funds routes (exist) | + `requireModule("funds")` | `org/funds/*` except `GET org/funds` (operating only below Track), transfers, assessments |
| `POST org/money/charges` · `PATCH org/money/charges/[id]` · `POST stripe/paymentintent` · `POST org/payments/record` (exist) | + `requireModule("payments")` | 404 `module_off` at Records; `paymentintent` only for a community charge, never an AI-credit purchase. The webhook is never gated: money already moved |

`core/server/utils/addons.ts`: `moduleOn` delegates to `featureOn(modules, key)` from `levels.ts`, so `requireModule`, `pagesModuleOn`-style callers and the client read one rule. `scripts/billing-worker.ts` adds `modules` to its org fields and skips an org where `featureOn(modules, "payments")` is false.

## 5. Pure modules

- `core/shared/finance/levels.ts`
  - `type FinanceLevel = "records" | "collect" | "track"`; `type FinanceFeature = "financial_reports" | "payments" | "expenses" | "funds" | "bank_feed" | "receivables" | "quickbooks"`
  - `financeLevelOf(modules: unknown): FinanceLevel` — unset or unknown reads `collect`.
  - `levelIncludes(level: FinanceLevel, feature: FinanceFeature): boolean`
  - `featureOn(modules: unknown, key: string): boolean` — a finance feature needs the level and its toggle; any other key is today's `moduleOn` rule.
  - `levelChange(from, to, state: { openCharges: number; activeSchedules: number; fundsWithBalance: Array<{ name: string; cents: number }> }): { allowed: boolean; reason?: string; hides: FinanceFeature[]; warnings: string[] }`
  - `FINANCE_LEVELS: ReadonlyArray<{ key; label; blurb; features }>` — the Features screen and a future plan mapping read it (no prices).
- `core/shared/finance/reports.ts`
  - `fiscalYearOf(date: string, startMonth: number): number` — the year the fiscal year ends in (start month 1 = calendar year).
  - `fiscalYearRange(year: number, startMonth: number): { start: string; end: string }`
  - `defaultReportTitle(type: ReportType, periodStart: string | null, periodEnd: string): string`
  - `groupReportsByYear(reports: ReportRow[]): Array<{ fiscalYear; reports: ReportRow[] }>` — newest year first, then `period_end` desc.
  - `requiredPostings(reports: ReportRow[], fiscalYear: number, today: string): Array<{ key; label; done: boolean; report?: string }>` — Q5's generic list.
  - `missingStatementMonths(reports, today): Array<{ from; to; months }>`, `statementGapLabel`, `statementGapPeriod`, `draftStatementsForGaps`, `fundsMissingOpening(funds)` — the gaps in the file record (docs/plan-missing-statements.md, option A). Only published `bank_statement` reports count, and coverage is the union of their periods, so one report spanning many months covers them all. The walk starts at the earliest covered month and ends last month, so a new community and the current month are never flagged. The Reports page shows the findings to writers (months to upload, drafts waiting to publish, funds with no opening balance) and director intel adds them to `gaps`. Judged per community, never per account; no balance matching.
  - `reportCitation(row: { title; report_type; period_start; period_end }): { title: string; section: string }` — what `ai_doc_chunks.source_title` and `section` hold.
- `core/shared/ledger/entries.ts`: `buildFinancialReportPublishedEntry`, `buildFinancialReportWithdrawnEntry`, `buildFinanceLevelChangedEntry`.
- `core/shared/records/files.ts`: `financialReport: "record-financial-report"`, folder `records/financial-reports`.

## 6. Pages and components

No file under `app/components/ui` changes.

- **Setup › Features** (`app/components/Settings/ModulesForm.vue`): the Money group becomes a level picker (`app/components/Finance/LevelPicker.vue`: three cards from `FINANCE_LEVELS`, the `levelChange` warnings in a confirm) above the payments and expenses toggles; saving the level goes through `PATCH org/finance-level`, never the SDK.
- **Reports** (`app/pages/[slug]/admin/financial-reports/index.vue`): fiscal-year tabs, table by period, status and audience badges, the required-postings card, upload sheet (`app/components/Finance/ReportUploadSheet.vue`: file, type, period with last-month default, audience, source, notes; publish now or save draft).
- **Owner Financials** (`app/pages/[slug]/financials/index.vue`): reports by fiscal year with a year picker, each opening the PDF through the asset proxy, labelled by source.
- **Nav** (`core/shared/nav/registry.ts`, `tests/shared/fixtures/nav-gate-baseline.json`): Money hub needs `mod(["payments","expenses","financial_reports"])`; pill `financial-reports-admin` (`/admin/financial-reports`, `[cap("money:read"), mod("financial_reports")]`) plus a tied entry `[area("documents"), mod("financial_reports")]`; member entry `financials` (`/financials`, `mod("financial_reports")`) in the Money dock group; `funds` gains `mod("funds")`; `payment-setup` gains `mod("payments")`. `useModules().isEnabled` calls `featureOn`, so `module.global.ts`, the dock and Spotlight follow.
- **Ask the HOA**: no UI change; citations already print `source_title` and `section`.

## 7. Tests

- `tests/shared/finance-levels.test.ts`: each level × feature, toggle off inside a level, unset and unknown level, non-finance keys unchanged, `levelChange` refusal and warnings.
- `tests/shared/finance-reports.test.ts`: fiscal year for start months 1 and 7 across the boundary, ranges, titles, grouping order, required postings done/missing, citation text.
- `tests/server/addons-check.test.ts` (extend): `requireModule("funds")` 404 at Collect, 200 at Track; `payments` 404 at Records.
- `tests/server/finance-level-route.test.ts`: admin only, map merge keeps other keys, Records refused with open charges, ledger entry.
- `tests/server/financial-reports-routes.test.ts`: every §3 gate, org filter, owner shape hides drafts and board reports, PDF only, fiscal year written, publish/withdraw ledger visibility, delete drafts only, module off → 404.
- `tests/server/financial-report-asset.test.ts`: the proxy rule for each audience and status.
- `tests/server/rag-audience.test.ts`: an owner's retrieval never returns a `board` chunk; staff sees both; ingest writes the report's audience; withdraw removes chunks.
- `tests/shared/nav-registry.test.ts`, `nav-hubs.test.ts`: Money hub at Records shows only Reports; Funds hidden below Track; baseline fixture updated.
- `tests/shared/export-collections.test.ts`, `ledger-visibility.test.ts`, `ai-ask.test.ts`: pass with the new entries.
- Billing worker: `tests/shared/billing-engine.test.ts` stays green; the skip is covered by a pure `orgsToBill(orgs)` test in `finance-levels.test.ts`.

## 8. Build order

Each step: merge `main` first, one writer, commit locally, report in ten lines. Per step: its own tests and lint on touched files; the full suite and typecheck once, in step 9. Steps that touch Phase 1 money files (4, 5) wait until the session now editing them has committed.

1. **Schema script, types, export map, ledger keys.** Sonnet. Depends on: Decided. Files: `scripts/create-financial-reports.ts`, `package.json` (`create:financial-reports`), `core/types/directus.ts` (hand-written: `HoaFinancialReport`, `fiscal_year_start_month`, `AiDocChunk.audience` and union), `core/shared/export/collections.ts`, `core/shared/ledger/events.ts`. Test: `pnpm vitest run tests/shared/export-collections.test.ts tests/shared/ledger-visibility.test.ts`. Done when: `pnpm create:financial-reports --dry-run` output is shown to the operator.
2. **Operator applies the schema.** Operator, then Haiku. Depends on: 1. Files: none, then `core/types/directus.ts`. Test: `pnpm generate:types` then `git diff --stat core/types/directus.ts`. Done when: applied on the operator's word, a second run skips everything, generated types match the hand-written ones.
3. **Pure modules.** Sonnet. Depends on: Decided (parallel with 1). Files: `core/shared/finance/{levels,reports}.ts`, `core/shared/ledger/entries.ts` builders, `core/shared/records/files.ts`, the two `tests/shared/finance-*` files. Test: `pnpm vitest run tests/shared/finance-levels.test.ts tests/shared/finance-reports.test.ts`. Done when: §7's pure cases pass.
4. **Level wiring: checks, nav, setting.** Sonnet. Depends on: 3. Files: `core/server/utils/addons.ts`, `core/app/composables/useModules.ts`, `core/shared/nav/registry.ts`, `tests/shared/fixtures/nav-gate-baseline.json`, `core/server/api/org/finance-level.patch.ts`, the Phase 1 funds routes and the four money write routes in §4, `scripts/billing-worker.ts`. Test: `pnpm vitest run tests/shared/finance-levels.test.ts tests/server/addons-check.test.ts tests/server/finance-level-route.test.ts tests/shared/nav-registry.test.ts tests/shared/nav-hubs.test.ts tests/server/funds-routes.test.ts`. Done when: each level shows and answers only its surfaces, and the worker skips a Records org.
5. **Reports routes and file rule.** Sonnet. Depends on: 2, 3. Files: `core/server/api/org/financial-reports/{index.get,index.post,[id].patch,[id].delete}.ts`, `core/server/utils/financial-reports.ts` (`mayOpenFinancialReportFile`, batch specs), `core/server/api/directus/assets/[id].get.ts`, `core/server/utils/org-storage.ts`. Test: `pnpm vitest run tests/server/financial-reports-routes.test.ts tests/server/financial-report-asset.test.ts tests/server/org-storage-parents.test.ts`. Done when: §3's rows hold and a board report's file is refused to a member.
6. **Ask the HOA over reports.** Sonnet. Depends on: 5. Files: `core/server/utils/rag-ingest.ts` (extractor, audience on rows), `core/server/utils/rag-retrieve.ts` (`tiers` argument), `core/server/api/ai/{ask,chat}.post.ts`, `core/server/api/directus/items.post.ts` (allow-list), `scripts/backfill-embeddings.ts`, `scripts/create-ai-rag-collections.ts` (choice, for a fresh instance). Test: `pnpm vitest run tests/server/rag-audience.test.ts tests/shared/ai-ask.test.ts tests/server/ledger-retrieval.test.ts`. Done when: an owner's question about a published report cites it by title and period, and a board-only report never reaches an owner.
7. **Pages and demo seed.** Sonnet. Depends on: 4, 5. Files: §6 pages and `app/components/Finance/*`, `ModulesForm.vue`, `core/shared/demo/seed.ts`. Test: `pnpm vitest run tests/shared/nav-registry.test.ts tests/shared/demo-ledger.test.ts` plus a browser walk. Done when: on a test org at each level, as admin, board seat, manager with `documents` and owner, light and dark, phone width: upload → publish → owner sees it under its fiscal year. The seed is not run.
8. **Plan and parity docs.** Haiku. Depends on: 7. Files: `docs/plan-funds-and-ar.md` §7 and §9, `docs/plan-payhoa-parity.md` §5 (points here; question 4 answered). Test: none. Done when: both docs match this spec.
9. **Review.** Opus. Depends on: all. Files: the gates (4, 5), the audience filter (6), the worker skip. Test: `pnpm vitest run` and `pnpm typecheck`. Done when: findings fixed or listed in plan §9; suite green; the operator is asked about the merge into `main`.

## Questions

1. **Where the level lives.** Recommend `modules.finance_level` (no schema; public with the org; `ModulesForm` already preserves unknown keys), written only by `PATCH org/finance-level`. Changes: no `hoa_organizations.finance_level` field; `featureOn` reads the map.
2. **Which level has expenses** (§7 is silent). Recommend Collect: Records means the app keeps no books, only the bookkeeper's. Changes: the `expenses` row in §3; Money approvals hide at Records.
3. **Default when unset.** Recommend `collect`: what every community had before funds, and not the likely paid tier. The demo org is set to `track`. Changes: test orgs lose Phase 1 fund surfaces until an admin picks Track.
4. **Who reads published reports.** Recommend every member (the ledger's `owners` tier, tenants included), like documents; owner-only would need residency in `LedgerViewer` and a third chunk tier. Changes: `audience` values; Ask the HOA filter stays two tiers.
5. **"Required postings".** Recommend a generic checklist, no state rules: next year's budget, last year's income statement and balance sheet, a reserve study in the last three years, an audit or review for last year. Shown to report writers only, never enforced. Changes: `requiredPostings`; a state-rules table later if a pilot needs it.
6. **Moving down a level.** Recommend: allowed with warnings, data kept and fund surfaces hidden, writes naming a non-operating fund refused; Records refused while open charges or active schedules remain. Changes: `levelChange`, `finance-level` route, `resolveFund` callers.
7. **File types.** Recommend PDF only in Phase 2 (uploaded, served, indexed); XLSX needs a parser dependency and a zip-safe sniff, later. Changes: payhoa-parity §5's XLSX chunking deferred.
8. **AI pre-fill of type and period.** Recommend none in Phase 2: a type picker and a last-month default. Changes: no model call or credit on upload.
9. **Notify owners on publish.** Recommend the ledger entry only, no bell or email in Phase 2; a "new financial report" notification can join the notification events later. Changes: step 5 scope.
10. **Fiscal year.** Recommend `fiscal_year_start_month` on the org (default January), set on Setup › Organization; `fiscal_year` stored on each report from `period_end`. Changes: one org field; reports filter by an indexed integer.
11. **Server checks on Phase 1 money routes.** Recommend gating the funds routes and the four money write routes in §4; leave reads and the webhook ungated (money already moved, statements must still open). Changes: step 4 touches Phase 1 files after the other session commits.

**Open, not decided — pricing (§10.3).** Whether Records is a cheaper tier and whether Track is a paid add-on is the operator's call. This phase builds `FINANCE_LEVELS` and `featureOn` so a subscription band or an `ADDONS` entry can set or cap the level later; no price, band or add-on is added.

## Decided

Taken by the conductor on the recommendation, 2026-12-04, operator away; the operator may override.

1. The level is `modules.finance_level`, written only by `PATCH org/finance-level`.
2. Expenses are in Collect and Track, not Records.
3. Unset reads as `collect`; the demo org is set to `track`.
4. Published reports with audience `owners` are for every member; `board` reports for board seats, admins and managers with the `documents` grant.
5. Required postings: the generic four-item checklist, shown to report writers, never enforced.
6. Moving down is allowed with warnings and data kept; Records is refused while open charges or active schedules remain; non-operating fund writes are refused below Track.
7. PDF only in Phase 2.
8. No AI pre-fill in Phase 2.
9. Publishing writes the ledger entry only; no bell or email.
10. `hoa_organizations.fiscal_year_start_month`, default 1; `fiscal_year` stored per report.
11. Funds routes and the four money write routes check the level; reads and the webhook do not.

Not decided: pricing (§10.3), above. Applying schema (step 2) and merging into `main` still need the operator's approval at that step.
