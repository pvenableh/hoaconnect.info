# Plan: finish the 1033 Lenox legacy migration

Status: **phases 1–4 done** (2026-12-05); open decisions below, then phase 5 · written 2026-12-05

Source: the legacy 1033 Directus (`1033_DIRECTUS_URL` + `1033_DIRECTUS_SERVER_TOKEN`, 86 collections).
Target: HOA Connect Directus, organization `1033-lenox` (`5f00fc6d-467d-4794-b1c0-b08b3088217c`).

Finance is out of scope for now (see "Left behind").

## Where it stands

This is a second pass, not a first import. `scripts/migrate-1033.ts` ran on 2026-08-22 and moved
units, members, unit links, vehicles, pets, meetings and the announcement emails with their
recipients and SendGrid activity. Parking spots became spaces through `migrate-parking-spots.ts`.
People have used the org since, so the target has edits the source does not know about.

Counts read from both instances on 2026-12-05:

| Data | Legacy | In HOA Connect | Gap |
|---|---|---|---|
| Units | 28 | 28 | none; `mailbox` (3 values) has no target field |
| People → members | 89 (28 archived, 1 test, 1 vendor) | 88 | about 1 new; 5 target members now have logins, 56 are `inactive` |
| Unit links | 93 (9 with no person) | 79 | re-check after members |
| Vehicles | 46 | 35 | 11 new; 22 photos, none copied |
| Parking | 29 vehicles with a spot | 18 spaces, 26 vehicles placed | spots for the new vehicles |
| Pets | 4 | 3 | 1 new; 2 photos, none copied |
| Meetings | 17 | 17 | text is in; files, attendees, agenda and minutes PDFs are not |
| Meeting attendees | 128 | 0 | all |
| Meeting files | 19 + 5 agenda + 4 minutes | 0 | all |
| Board terms | 25 (2022 to 2026) | 4 (3 entered natively in November) | the history |
| Presentations | 2 with 47 slides | 0 | all |
| Leases | 1 (unit 207, 2023) | 0 | all |
| Announcements → emails | 108 | 108 | 10 attachments to check |
| Vendors | 18 | 0 | all, see decision 1 |
| Projects | 1 with 4 events, 1 file | 0 | all |
| Requests | 5 with 6 comments | 0 | all |
| Corporation documents | 8 files | 0 | all |
| Bylaws and rules | 1 + 11 | 7 governing documents already seeded | verify only |
| Channels | 2 with 19 messages, 14 reactions | 0 | optional, see decision 3 |

Nothing moved any file. The legacy instance holds 501 files (786 MB); only the ones a migrated row
points at come across. Legacy assets download with the server token (checked).

## Rules for every phase

1. **Never clobber the target.** A row that already exists in HOA Connect is matched and left
   alone, apart from filling fields that are empty there. The August script updates on match; that
   has to change before any re-run, or it flips the 56 `inactive` members back to `active` and
   undoes edits.
2. **Dry run first.** Each script takes `--dry`, prints created / filled / skipped per collection,
   and the session reads that output before the real run.
3. **Idempotent.** Natural keys as today (org + unit number, org + email, …). Files keep their
   legacy UUID as the target file id, so "already copied" is one `GET /files/<id>`.
4. **No schema changes.** A legacy field with no home is listed under "Left behind", not given a
   new column.
5. **No logins created.** Legacy `people` carry no user link. Members get in through invitations.
   Where a row needs an author, match the legacy user to a target user by email, and fall back to
   no author. App-token creates stamp the token's user, so the author goes in a second write.
6. **No email is sent.** Scripts write through the items API with the static token only.
7. Scripts live in `scripts/migrate-1033/`, one file per phase, on a shared `scripts/lib/migrate-1033.ts`.
   Each real run appends its counts to `logs/1033-migration-<phase>.md`.

## Phases

### 1. Foundation and drift (Opus) — runs alone, first

**Done 2026-12-05.** `scripts/lib/migrate-1033.ts` (createOrFill, copyFile, orgFolder, loadUnitMap,
loadMemberMap, memberIndex, tallies, appendLog), `pnpm migrate:1033:phase1` and
`pnpm migrate:1033:unit-links`; the August script now refuses to run. What moved: 1 vehicle (a Tesla
that shares plate 89A KBV with the Jeep already there), 1 pet (a second unnamed Bulldog, unit 207),
22 vehicle and 2 pet photos into the org's Images folder under their legacy ids, 1 member phone filled.
No new person: all 87 eligible legacy people already matched. 10 of the 11 "missing" vehicles were
empty legacy drafts and were skipped. Neither new-vehicle candidate has a spot, so parking had nothing
to do. **Unit links were wrong:** the August script read `units.people` (junction ids) as person ids,
so 71 of 79 links joined a member to the wrong unit. Repaired with approval: 70 import-written wrong
links deleted, 71 right ones created; one wrong link edited in the app (Rachel Ehrenreich → 310) was
kept. Member status unchanged at 5 / 27 / 56. Counts in `logs/1033-migration-phase1.md` (gitignored).
Later phases: the target's unit links are now trustworthy.

- Lift the clients, org lookup, `upsert`, tallies and the unit and member id maps out of
  `migrate-1033.ts` into `scripts/lib/migrate-1033.ts`. Make `upsert` create-or-fill-empty.
- Add `copyFile(legacyId, folder)`: download from legacy, upload to the org's folder with the same
  id, return the id. Skips when it exists.
- Dry run, then real: units, members, unit links, vehicles, pets. Expect about 11 vehicles, 1 pet,
  1 person created and nothing overwritten.
- Copy vehicle photos (22) and pet photos (2).
- New vehicles' spots through `migrate-parking-spots.ts`, dry run first.
- Done when: a second dry run reports zero creates, and the member status counts in the target are
  unchanged from before (5 active / 27 archived / 56 inactive, plus any new person).

### 2. Governance (Sonnet) — after phase 1

- `board_member` → `hoa_board_members`: person → member, `start`/`finish` → term dates, title map
  (President, Vice President, Secretary, Treasurer, Board Member → director; read the allowed
  values from the field first), `icon`, `bio` → `message`. Legacy `archived` means a past term.
  Match on member + term start so the three November terms and the 2025 president are not doubled.
- `meetings_people` → `hoa_meeting_attendees`: member, `attendance: present`, `board_term` and
  `is_board_member` set when that person held a term on the meeting date.
- `meetings_files`, `agenda_file`, `minutes_file` → `hoa_meetings_files` (copied files, named so
  agenda and minutes are recognisable).
- `presentations` + `presentations_files` → `hoa_presentations` + `hoa_presentation_slides`
  (image slides, in order, width and height from the file).
- Done when: 25 legacy terms are accounted for, 128 attendee rows match, every meeting's file count
  equals legacy.

**Done 2026-12-05.** 25 board terms (20 ended, 5 to 2026-12-31), 124 attendees (4 legacy rows name no
meeting), 27 meeting files, 2 presentations with 41 slides (6 legacy slide rows are empty). None of the
4 terms entered in the app matched a legacy term, so offices now overlap: see "Open after phases 2–4".

### 3. Residency and records (Sonnet) — after phase 1, parallel with 2 and 4

- `leases` → `hoa_leases`: unit from the tenant's unit link, tenant member, owner member of that
  unit, dates, copied document, status expired.
- `corporation_files` → `hoa_documents` under a "Corporation Documents" category.
- `announcements_files` → `hoa_emails_files`, joined through the announcement → email match the
  August script already uses.
- Bylaws and rules: compare against the seeded governing documents and report differences. Write nothing.

**Done 2026-12-05.** 1 lease (unit 207, 2023, expired) with its PDF. No announcement attachments: all 10
legacy rows were detached before sending. Corporation PDFs not copied: they are byte-identical to the
governing sources already in HOA Connect. House rules not written; proposal in
`logs/1033-house-rules-proposal.md` (target `hoa_governance`, 5 published and 6 draft).

### 4. Operations (Sonnet) — after phase 1, parallel with 2 and 3

- `vendors` → `hoa_vendors` (name, contact, address joined to one text field, category mapped onto
  the target's list with `category_other` for the rest), `vendors_people` → `hoa_member`.
- `projects` + `project_events` + `project_event_files` → `hoa_projects` + `hoa_project_events` +
  `hoa_project_events_files`; `vendors_projects` → `hoa_projects_vendors`.
- `requests` → `hoa_requests` (unit, category → type, status map, the submitter's name, email and
  phone into `metadata`, member matched by email), then `comments` on them → `hoa_comments`.

**Done 2026-12-05.** 2 vendors (IKAAN Improvements, Waste Management; 16 finance payees left for the
finance pass), 1 project with 4 events and 1 file, 5 requests with 6 comments.

### 5. Verification (Sonnet, read-only) — last

- Reconcile every row of the table above from live counts, list orphans (links whose member, unit
  or file is missing), and open the org in the app to look at Members, Board, Meetings, Parking,
  Vendors and Documents.
- Writes the result into this doc under "Built".

## Open after phases 2–4

1. ~~**Overlapping board terms.**~~ Resolved 2026-12-05: the 4 overlapping terms were test entries
   (Oscar and Obie are test accounts) and were deleted. The board is now the legacy one: 2026 Camila
   Hoffman president, Alejandro Salinas vice president, Peter Wyatt secretary, Nenad Rakita
   treasurer, Nidia Cortes director; 2025 Peter Wyatt president. The 56 `inactive` members were set
   so by hand for testing on 2026-11-12 (Directus revisions), not by any import.
2. **House rules.** Import the 11 into `hoa_governance` as proposed, after removing the laundry door
   code and copying the parking map off the legacy server.
3. **Storage counter.** About 34 MB of copied files is not counted against the org's storage.

## Left behind

- **Finance, for now:** accounts, transactions, monthly statements, budgets, fiscal years,
  reserves, reconciliation, assessments, payment allocations, violation reports, financial documents.
- **Already moved:** announcements, recipients, email activity.
- **No home in HOA Connect:** unit `mailbox`, meeting `tags` and `recording_passcode`,
  meeting ↔ announcement links, `site_access` passphrase, `people.image` (1), `user_permissions`,
  `activity`, `audit_logs`, reaction types.
- **Empty at source:** polls, votes, ideas, documents, project tasks and categories.
- **Site content, not community data:** `features` (31 images), `renderings` (9), `newsletters` (1).

## Decisions

1. **Vendors.** Most of the 18 are payees the finance importer created ("General", people's
   names). Default: bring in only the ones not flagged `auto_created` / `created_from_import`, and
   list the rest in the log for the finance pass.
2. **Past board terms** land as ended terms with their real dates, visible in board history. Default: yes.
3. **Channels, tasks and notices** (2 channels, 19 messages, 2 tasks, 2 notices) depend on matching
   11 legacy staff logins to target users and are mostly test chatter. Default: skip.

## How it runs

This session orchestrates and reads results; the work runs in nested sessions on Opus (phase 1)
and Sonnet (the rest), never Fable. Phase 1 runs alone. Phases 2, 3 and 4 then run side by side,
each in its own script file, committing nothing; the orchestrator checks each log and commits to
local main. Phase 5 closes it.
