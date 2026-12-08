# Spec appendix: 1033 data census

Read-only census for package M1b of `docs/plan-1033-final-migration.md`, taken 2026-12-08 (after the
dry runs at 18:57 UTC). Sources: legacy 1033 Directus (`1033_DIRECTUS_URL`, GET only) and HOA Connect
(`DIRECTUS_URL`, GET only; org `5f00fc6d-467d-4794-b1c0-b08b3088217c`). Every script in
`scripts/migrate-1033/` was run with `--dry`; nothing was written to either Directus, and no email was sent.

## Method and caveats

- **Legacy counts:** `aggregate[count]=*` on each collection from `/collections`. `/collections` returned
  **88** non-system collections, not the 86 in the brief; all 88 have a row below.
- **Singletons:** `by_laws`, `corporation`, `features`, `site_access` are single objects, not lists. They
  are marked "singleton" and carry no count.
- **Forbidden on read (403) with the server token:** legacy `Finances`, `Projects`, `directus_users`,
  `directus_files`. Their counts are **unknown**. See Blockers.
- **Target counts:** filtered on `organization` where the collection has that field. Collections marked
  `(instance)` have no `organization` field, so the count is instance-wide (all 7 orgs) and not comparable
  to the legacy number. Target `directus_users` and `directus_files` also returned 403.

## Verdicts

Verdict key: **moved** (data is in HOA Connect; gap noted), **report** (kept as a finance report PDF, not
as rows), **archive only** (not moved by design; stays on legacy until shutdown), **empty** (0 rows at source).

| Legacy collection | Legacy | Target | Verdict | Gap / note |
|---|---:|---:|---|---|
| accounts | 3 | 3 (`finance_funds`) | report | Funds moved in F2; balances empty (waiting on November statements). |
| activity | 1010 | 1003 (`hoa_activity`) | archive only | Legacy activity feed has no home; target rows are the app's own feed. |
| announcements | 108 | 110 (`hoa_emails`) | moved | Target = 108 + 2 "[TEST]" sends. |
| announcements_email_activity | 0 | — | empty | |
| announcements_files | 10 | 0 | archive only | All detached at source; not re-attached (plan reconciliation). |
| announcements_people | 4734 | 3704 (`hoa_email_recipients`, instance) | moved | Plan: 998 empty rows and 116 duplicates skipped; 3573 distinct for the org. |
| assessment_ledger | 0 | — | empty | |
| assessments | 0 | — | empty | |
| assessments_files | 0 | — | empty | |
| audit_logs | 0 | — | empty | |
| board_member | 25 | 32 (`hoa_board_members`, instance) | moved | Phase 2 dry run: 25 skipped (present). Instance count is not org-filtered. |
| budget_admendments | 0 | — | empty | |
| budget_categories | 28 | 0 | report | Figures in 2023–2026 budget PDFs (F1). No rows. |
| budget_items | 144 | 0 | report | As above. |
| by_laws | singleton | 7 governing docs | moved | Governing documents in target. |
| cash_flow_projections | 0 | — | empty | |
| channel_members | 2 | 0 (`hoa_channels`) | archive only | Channels skipped (plan decision 3). |
| channel_message_files | 0 | — | empty | |
| channel_message_mentions | 3 | 0 | archive only | Channels skipped. |
| channel_messages | 19 | 0 (`hoa_channel_messages` 2, instance) | archive only | Channels skipped. |
| channels | 2 | 0 | archive only | Channels skipped. |
| comment_files | 0 | — | empty | |
| comment_mentions | 0 | — | empty | |
| comments | 6 | 6 | moved | |
| compliance_alerts | 0 | — | empty | |
| corporation | singleton | — | moved | Its 8 files are byte-identical to governing sources. |
| corporation_files | 8 | 0 added (9 sources) | moved | Duplicates of governing sources by design. |
| documents | 0 | — | empty | |
| email_activity | 10345 | 10292 (`hoa_email_activity`) | moved | Gap 53. Phase 6 and phase 7 each dry-run create 1 event (the 2026-12-07 tail). Plan dedup: 10345 → 10220 distinct. Remaining difference not re-derived here. |
| features | singleton | — | archive only | Site content, not community data. |
| features_files | 31 | 0 | archive only | Site images; no home (plan decision). |
| Finances | 403 | — | archive only | **Unreadable (403).** Finance engine; dropped by the finance plan. Count unknown. |
| financial_documents | 0 | — | empty | |
| fiscal_year_budgets | 4 | 0 | report | In budget PDFs (F1). |
| fiscal_years | 4 | 0 | report | In F1 PDFs (4 budget years). |
| ideas | 0 | 0 | empty | |
| ideas_files | 0 | — | empty | |
| junction_directus_users_units | 9 | 0 | archive only | Legacy logins (11, 3 active) not migrated; no logins created by rule. |
| leases | 1 | 1 | moved | Phase 3: skipped (present). |
| meetings | 17 | 17 | moved | |
| meetings_announcements | 5 | 0 | archive only | No home (plan Left behind). |
| meetings_files | 19 | 27 (`hoa_meetings_files`, instance) | moved | Plan: 27 distinct; phase 2 skipped 27. |
| meetings_people | 128 | 124 (`hoa_meeting_attendees`, instance) | moved | Gap 4: attendance rows with no meeting. |
| meetings_presentations | 0 | 0 | empty | |
| monthly_reconciliation_reports | 0 | — | empty | |
| monthly_statements | 44 | 0 | report | All 44 checked in F1; 4 months do not reconcile (see Findings). |
| newsletters | 1 | 0 | archive only | Site content. |
| notices | 2 | 0 | archive only | Not migrated (phase 4 scope). |
| payment_allocations | 0 | 0 | empty | |
| people | 89 | 89 (`hoa_members`) | moved | Target also holds 2 native test accounts (plan). |
| people_units | 2 | 0 | archive only | Not mapped by any script. Check whether the 2 rows are covered by unit links. |
| pets | 4 | 4 | moved | |
| pets_files | 0 | — | empty | |
| poll_options | 0 | 0 | empty | |
| polls | 0 | 0 | empty | |
| poll_votes | 0 | 0 | empty | |
| presentations | 2 | 2 | moved | |
| presentations_files | 47 | 41 (`hoa_presentation_slides`) | moved | Gap 6: empty slides skipped. |
| project_categories | 0 | — | empty | |
| project_event_categories | 0 | — | empty | |
| project_event_files | 1 | 1 | moved | |
| project_events | 4 | 4 | moved | |
| projects | 1 | 1 | moved | |
| Projects | 403 | — | archive only | **Unreadable (403).** Count unknown. |
| project_tasks | 0 | — | empty | |
| project_task_watchers | 0 | — | empty | |
| reactions | 14 | 0 | archive only | Reactions are channel-only; no home. |
| reaction_types | 12 | 0 | archive only | No home. |
| reconciliation_notes | 1 | 0 | archive only | Finance; not moved. |
| renderings | 9 | 0 | archive only | Site content. |
| requests | 5 | 5 | moved | |
| reserve_components | 0 | — | empty | |
| reserve_studies | 0 | — | empty | |
| reserves | 11 | 0 | archive only | Reserve snapshots; balances only in F1 PDFs. |
| rules | 11 | 11 (`hoa_governance`) | moved | Phase 8 dry run: all 11 skipped (present). |
| site_access | singleton | — | archive only | Passphrase; no home. |
| tasks | 2 | 0 | archive only | Not migrated. |
| transaction_files | 0 | — | empty | |
| transactions | 950 | 0 | report | Rows not moved; bank history in F1 PDFs. |
| units | 28 | 28 | moved | |
| units_people | 93 | 80 (`hoa_member_units` link set) | moved | Gap 13: null side, skipped. Phase 1b dry: 80 right, 0 wrong, 1 kept. |
| user_permissions | 1 | 0 | archive only | No home. |
| vehicles | 46 | 35 | moved | Gap 1 (dry-run create, see below). 10 empty drafts skipped. |
| vendors | 18 | 2 | moved | 16 finance payees skipped (archive only). |
| vendors_people | 1 | 0 | moved | Phase 7 dry: 0 created, 1 skipped (present). |
| vendors_projects | 1 | 0 | archive only | Names no project. |
| violation_reports | 9 | 0 | archive only | Finance-side; not moved. |
| votes | 0 | 0 | empty | |

**Legacy `directus_users` and `directus_files`:** 403, verdict **archive only**, count unknown.

## Dry runs

Every script was run as `pnpm exec dotenv -- tsx scripts/migrate-1033/<name>.ts --dry`. No run wrote to
either system. Logs are in the session scratchpad.

| Script | Creates | Fills | Skips | Gap / note |
|---|---:|---:|---:|---|
| phase1-drift | 1 vehicle, 1 vehicle photo | 0 | 45 vehicles, 28 units, 89 members, 80 links, 4 pets | Vehicle `AUDI Model S5 convertible PCCM56` (legacy #15, published) is missing from target. A real run writes it and the spot CSV. |
| phase1-unit-links | 0 | 0 | 80 | 1 kept edit; 0 wrong to delete. |
| phase2-governance | 0 | 0 | all | |
| phase3-records | 0 | 0 | 1 lease, 10 email files | |
| phase4-operations | 0 | 0 | all | 16 finance payees and 2 rule-like items skipped by design. |
| phase6-fixes | 1 activity | 0 | 578 activity, 108 emails, 116 recipients, 17 meeting times | The 1 create is the same tail event as phase 7; confirm in a real run that only one of these writes it. |
| phase7-open-items | 1 activity | 0 | 10344 activity, 110 emails, 23 former residents | "1 events missing, 2026-12-07 to 2026-12-07." |
| phase8-house-rules | 0 | 0 | 11 rules, 1 parking map | |
| phase9-storage | 0 | 0 | — | Counter 102,333,047 bytes; difference 0; no change needed. |
| phase10-email-totals | 0 | 0 | 110 | 0 emails read 0 recipients. |
| phase11-activity-links | 0 | 0 | 10292 | 0 events to link (8805 already linked). |
| finance2-funds | 0 | 0 | 1 fund | Balances left empty (no November statement). |
| finance1-reports | not counted | — | — | Dry run builds 14 PDFs under `logs/1033-finance/` (as-recorded and corrected, 7 each) and uploads nothing. The real run matches existing draft rows and needs `--figures=corrected` or `--figures=as-recorded`. |

### Explanations for every non-zero dry-run create

1. **Vehicle, PCCM56 (phase 1):** legacy vehicle #15 is published but not in target. Plan issue 6 already
   tracks the PCCM56 spot. The vehicle photo create belongs to the same vehicle (to confirm in the real run).
2. **Vehicle photo (phase 1):** see item 1.
3. **Activity event (phase 6) and activity event (phase 7):** both describe the one legacy email event
   dated 2026-12-07 that postdates the last import. The two scripts would each create it. Only one
   should write it; the real run must check for a duplicate before writing.

## Findings

- **Finance F1 data check (dry run):** 4 of 44 statement months do not reconcile (Operating March 2025 off
  $39,039.75; Reserve January 2026 off −$6,247.72; 40-Year January and February 2026 off $3,247.40 and
  −$2,549.49). Seven months have entries but no statement. The 2023 budget's category totals differ from its
  total expenses by $350.00. One transfer leg (2025-01-10, 40-Year, $1,191.00) has no matching other side.
  Reports must carry these caveats before publishing.
- **Reserve/Special rows:** 31 Reserve rows are Special Assessment transfers, and 6 Special rows were
  imported twice. The corrected set leaves them out.
- **Phase 9:** storage counter matches the org's files exactly.

## Blockers

1. **403 on legacy `Finances`, `Projects`, `directus_users`, `directus_files`.** The server token cannot read
   them. Fix the token scope or accept that these counts stay unknown. Peter's call.
2. **Target `directus_users` and `directus_files` return 403.** Same token issue on the HOA Connect side.
3. **Tables without `organization`** (for example `hoa_email_recipients`, `hoa_meeting_attendees`,
   `hoa_board_members`, `hoa_member_units`) report instance-wide counts. Org-level checks need a join.
