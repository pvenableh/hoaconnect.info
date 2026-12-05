# Plan: finish the 1033 Lenox legacy migration

Status: **done** (2026-12-05); see "Built" and "Closed last"; two Communications display issues noted · written 2026-12-05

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
2. ~~**House rules.**~~ Done ("Closed last"). Import the 11 into `hoa_governance` as proposed, after removing the laundry door
   code and copying the parking map off the legacy server.
3. ~~**Storage counter.**~~ Done ("Closed last"). About 34 MB of copied files is not counted against the org's storage.

## Left behind

- **Finance, for now:** accounts, transactions, monthly statements, budgets, fiscal years,
  reserves, reconciliation, assessments, payment allocations, violation reports, financial documents.
- **Already moved:** announcements, recipients, email activity.
- **No field for it:** vehicle `color` (35 rows) and `state` (1), people `url` slug (6), the
  description of the 2023-01-03 and 2023-05-23 meetings (the agenda took the only text field).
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

## Built

Phase 5, 2026-12-05. Read-only: the data checks only sent `GET`s and nothing was edited in the app
(signing in and browsing may have logged page views). Counts are live, for org `1033-lenox`.

| Check | Result |
|---|---|
| 1. Counts | **Fail**: phases 1–4 reconcile; the August data has unexplained gaps (issues 1, 3, 7) |
| 2. Orphans and integrity | **Pass**, one note (issue 5) |
| 3. Content spot check | **Fail**: sampled rows match, but meeting times are wrong as shown (issue 2) |
| 4. App pages | **Fail**: data is there; issues 2, 9, 10, 11 show on screen |

Issues 1, 2 and 3 were fixed the same day (see "Fixed after the check"); the table and issues below
describe the state the check found.

### Reconciliation

| Data | Legacy | Expected after skips | Live | Difference |
|---|---|---|---|---|
| Units | 28 | 28 | 28 | none |
| People → members | 89 | 87 (− vendor, test user) + 2 native test accounts = 89 | 88 | **−1, unexplained** (issue 3) |
| Unit links | 93 | 80 usable (13 null side) + 1 kept edit = 81 | 80 | −1: the two people of issue 3 collapse into one link |
| Vehicles | 46 | 36 (− 10 empty drafts) | 36 | none |
| Vehicle photos | 22 | 22 | 22 | none |
| Vehicles with a spot | 29 | 26 (− 2 empty drafts, PCCM56) | 26 | PCCM56, issue 6 |
| Spaces | 19 distinct spots | 18 (spot 8 is only on an empty draft) | 18, 18 open assignments | none |
| Pets / photos | 4 / 2 | 4 / 2 | 4 / 2 | none |
| Board terms | 25 | 25 | 25 | none (4 test terms deleted) |
| Meetings | 17 | 17 | 17 | none |
| Meeting attendees | 128 | 124 (− 4 with no meeting) | 124 | none; 67 flagged as board, all consistent with terms |
| Meeting files | 19 + 5 agenda + 4 minutes | 27 distinct (− 1 empty, file repeats) | 27 | none |
| Presentations / slides | 2 / 47 | 2 / 41 (− 6 empty) | 2 / 41 | none |
| Leases / document | 1 / 1 | 1 / 1 | 1 / 1 | none |
| Announcements → emails | 108 | 108 | 106 from legacy + 2 test sends = 108 | **−2, hidden by the matching total** (issue 1) |
| Recipients | 4734 | 3620 usable rows (− 998 empty, − 116 of issue 1) = 3563 distinct | 3573 (+ 10 for test sends) | only issue 1 |
| Email activity | 10344 | 10220 distinct | 9619 from legacy + 61 app sends = 9680 | **−601** (577 issue 1 and later events, 24 issue 7) |
| Announcement attachments | 10 | 0 (all detached) | 0 | none |
| Vendors | 18 | 2 (− 16 finance payees) | 2 | none |
| Vendor ↔ project | 1 | 0 (names no project) | 0 | none |
| Projects / events / event files | 1 / 4 / 1 | 1 / 4 / 1 | 1 / 4 / 1 | none |
| Requests / comments | 5 / 6 | 5 / 6 | 5 / 6 | none |
| Corporation documents | 8 | 0 (all 8 byte-identical to governing sources, rechecked) | 0 added, 9 sources | none |
| Bylaws and rules | 1 + 11 | rules not imported yet | 7 governing documents, 0 `hoa_governance` | known |
| Channels | 2 / 19 messages | 0 (skipped, decision 3) | 0 | none |

### Orphans and integrity

- **Links:** member–unit, vehicle, pet, space, space assignment, lease (unit, tenant, owner),
  attendee (meeting, member, board term of the same member), board term, meeting file, request,
  comment, slide, project event and event file: no dangling or cross-org reference. Null where the
  source has nothing (vehicle PCCM56 has no unit).
- **Files:** all 94 referenced files exist, download, and are byte-identical to the legacy asset
  (one transient 503 on a first pass).
- **Duplicates:** none for unit number, member email or name, member–unit, board member + start +
  title, attendee, meeting, meeting file, slide, vendor, request, comment, space or email. Two
  repeats come from the source: plate 89A KBV (Tesla and Jeep, unit 205) and two unnamed Bulldogs
  (unit 207).
- Nine members have no unit link (the 2 test accounts, 5 archived, 2 inactive); legacy has none for
  them either. Every unit has a member.

### Spot check

Random rows, field by field: people #20, #28, #60, #81, #89; vehicles #8, #15, #39, #40, #42;
meetings #9, #10, #11, #14, #17; board terms #3, #8, #9, #13, #21. The one difference is #15's spot
(issue 6). Meetings match as stored, which is itself the problem in issue 2.

All rows compared beyond the sample: people differ only for issue 3; board terms only in Peter
Wyatt's 2025 end date (deliberate, edited 2026-12-05). The 56 `inactive` statuses are later edits
(revisions, 2026-11-12). No other later app edit turned up.

### Issues

1. **Two announcements are missing.** Legacy #128 "Board Meeting: Wednesday, September 9, 2026" and
   #129 "Storage Room Lockers Vote" were sent after the August import, and no phase re-read
   announcements. Their recipients (116 junction rows) and 496 activity events are missing too, plus
   81 events since the import on older announcements. The total of 108 matched only because the
   target holds two "[TEST …]" sends.
   *Fix:* a create-only drift script for emails, recipients and activity (items API, nothing sent).
   The legacy site was still sending in September, so run it again before cutover.
2. **Meeting times show 4–5 hours early.** Legacy date + time is Miami wall time; the August import
   stored it as UTC. All 17 are affected: 2023-02-08 17:00 shows as 12:00 PM, and the two with no
   time (2026-03-10, 2026-06-24) show on the previous day at 8:00 PM. Computed for a browser in
   America/New_York and confirmed on screen: Aug 12, 2026 (7:00 PM at source) shows 3:00 PM. `hoa_emails.sent_at` came from
   naive legacy values the same way.
   *Fix:* convert `meeting_date` (and imported `sent_at`) from America/New_York to UTC, only on rows
   not edited since import. The migration scripts match on these values, so change their matching
   in the same pass or a re-run will miss or duplicate rows.
3. **Mickael Ohana was never imported.** Legacy #59 (owner, unit 201) and #62 Sandra Hamou
   (property manager, unit 201) share one email, so both matched one member. The August import
   alternated between them; the row is now named Sandra Hamou but has Mickael's member type `owner`
   and phone (phase 1 filled the phone, logged as "Mickael Ohana"). The phase 1 note "all 87 eligible
   legacy people already matched" is therefore wrong.
   *Fix:* create Mickael Ohana (owner, inactive, unit 201, phone, no email unless a separate one is known);
   clear Sandra's phone and set the right member type.
4. **The lease PDF is not marked as a record file.** File `79f78c34…` has no `record-lease`
   description. The app's asset route still limits it to admins, owner and tenant, but the member
   file policy treats an unmarked library file as editable, so a signed-in member's own token could
   move or replace it (read from `scripts/lib/member-files.ts`, not tried).
   *Fix:* set the file's description to `record-lease`.
5. **Two meeting files are unmarked** (March 7 2023 agenda and minutes, filed in Meetings ›
   Agendas/Minutes) because they were also announcement attachments, but no attachment was linked in
   the end. *Fix:* mark them `record-meeting` unless they should stay in the members' library.
6. **PCCM56 has no space.** The source gives it spot 1 and no unit; spot 1 belongs to unit 201
   (64BGHV). *Fix:* ask whose car it is, or archive it.
7. **24 activity events from 2025 are missing** (opens, delivered, deferred, processed; no
   announcement id). Cause not found. *Fix:* pick them up with issue 1's script.
8. **Source fields dropped and not listed under "Left behind":** vehicle `color` (35 rows) and
   `state` (1), people `url` slug (6), the description of the 2023-01-03 and 2023-05-23 meetings
   (the agenda took the only text field), and IKAAN's contact person Sebastian Iturbe
   (`hoa_vendors.name` is empty). *Fix:* add to "Left behind"; type Sebastian Iturbe into the vendor.

9. **Former residents show as current occupants.** 23 unit links belong to `archived` members, in
   13 units, none with an end date and all marked primary. Unit 201 lists Nick Valencia (archived)
   first among "3 current", and the Units list names the unit after that person. Legacy holds no
   move-out dates. *Fix:* archive or end-date those links (a write that needs your OK).
10. **App bug: board term dates on `/board` are a day early.** A term from 2026-01-01 reads "Dec 2025
    - Dec 2026"; the admin Board tab shows it correctly. `formatTermDate` in
    `BoardMembersSection.vue` parses a date-only string as UTC. *Fix:* format it as a plain date.
11. **App bug: empty pill beside board attendees.** `MeetingsPage.vue` draws `role_at_meeting` for
    every board attendee, and the import left it empty on all 67. *Fix:* hide the pill when empty,
    or show the term's office.

### App

Signed in by Peter on localhost as an admin of 1033 Lenox. Pages were opened, not edited.

| Page | Seen |
|---|---|
| Members | 61 current (5 active, 56 inactive), 27 archived. Sandra Hamou shows as Owner (issue 3) |
| Board (admin) | 5 current terms and 20 past, dates correct |
| Board (`/board`) | Only Camila Hoffman: the page lists `active` members only, and the other 4 directors are `inactive` from the 2026-11-12 test change. They return when set active. Dates wrong (issue 10) |
| Meetings | 17, with attendee and file counts; times wrong (issue 2). The Aug 12, 2026 detail shows agenda, recording link, attachment and attendees (issue 11) |
| Presentation (June 2026) | Published, 28 slides, no broken images (not every thumbnail had loaded) |
| Spaces | 18 parking spaces, all assigned |
| Units 201, 203, 207 | Vehicle and pet photos on 203 load. 207: two unnamed Bulldogs, expired lease with its document link. 201: issue 9 |
| Vendors | IKAAN Improvements, Waste Management |
| Requests | Open view shows 2; "Fix this" shows its 6 comments. The list dates them Dec 5 (import day) and the tile counts 2 old requests as resolved in the last 30 days; both seem to follow the last-updated date (not checked) |
| Projects | Swiftlane proposal with its 4 events, "Overdue" from the source's Jan 31, 2026 target |

There is no separate Leases page; the lease is on unit 207. Console errors were all from loads
before sign-in.

Also seen in code, not tested: `MeetingsAdminPage.vue` saves meeting times with a fixed `-05:00`
offset, which is an hour off during daylight saving.

### Fixed after the check

2026-12-05, approved by Peter: `scripts/migrate-1033/phase6-fixes.ts`, old values in
`logs/1033-migration-phase6.md`. A second dry run reports no creates or fills.

- **Meeting times (issue 2):** 17 converted from America/New_York to UTC; on screen Aug 12, 2026 now
  reads 7:00 PM. The two with no time at source read 12:00 AM on the right day.
- **Announcements (issue 1):** #128 and #129 added as `sent` (nothing was sent), with 114 recipients
  and the 577 activity events since the import. The 24 older events (issue 7) are still missing.
- **Mickael Ohana (issue 3):** created as an active owner of unit 201 with his phone and no email.
  Sandra Hamou's phone and member type cleared. `memberIndex` and `phase1-drift.ts` changed so a
  re-run does not fold the two together or copy the shared address back.
- **Statuses:** the 56 members set `inactive` on 2026-11-12 are `active` again; the org is 62 active,
  27 archived. All five directors show on `/board`. No reminder rule is on and nothing is queued, but
  the next email to members reaches all of them.
- `phase2-governance.ts` and `phase3-records.ts` now match meetings and emails in either time form.

### Open items fixed

2026-12-05, approved by Peter: `scripts/migrate-1033/phase7-open-items.ts`, old values in
`logs/1033-migration-phase7.md`. A second dry run reports no creates or fills.

- **Email times:** `sent_at` converted on 103 August-imported announcements. (An earlier note said
  106; three of those were never sent and have no date.)
- **Former residents (issue 9):** the 23 links now carry an end date and are `archived`. The date is
  the day legacy marked the person archived, from its revision history; legacy records no move-out
  date, so correct any that matter. All 58 current links belong to active members.
- **File marks (issues 4, 5):** lease PDF marked `record-lease`; the March 7 2023 agenda and minutes
  marked `record-meeting` and moved to Records › Meetings (no email attaches them).
- **Activity (issue 7):** the 24 older events added.
- **Vendor (issue 8):** IKAAN Improvements contact is Sebastian Iturbe. The other dropped fields are
  under "Left behind".
- **Board dates (issue 10):** term dates are formatted in UTC on `/board` and on the member
  dashboard, which had the same fault.
- **Attendee pill (issue 11):** reads "Board" when no role was recorded.
- **Meeting edit form:** it opened an evening meeting a day late and saved times with a fixed
  `-05:00`. Both sides now use the viewer's time zone (`core/shared/meetings/date-fields.ts`).

Typecheck passes and the 7,200 tests pass. Seen in the app: `/board` dates, the attendee pill, the
meeting times; the edit form opening each meeting on the day and time the list shows (not saved);
unit 201 with 3 current occupants and 1 in history; the Units list; unit 207's lease document and
the two moved meeting files opening; corrected times in Communications.

Seen there, not changed or looked into: the imported announcements read "0/0" recipients, and the
Communications list is not in send-date order.

### Closed last

2026-12-05, decided by Peter:

- **PCCM56** (issue 6; Audi S5 convertible, no unit, no member, no space): deleted with its photo.
  Nothing referred to either.
- **House rules:** `scripts/migrate-1033/phase8-house-rules.ts` imported all 11 into
  `hoa_governance` (5 published, 6 draft; Rentals as `policy`, the rest `rule`). The laundry door
  code is kept as written, on Peter's call. The parking map was copied off the legacy server and
  both links point at `/assets/81a4cf9a-…` on HOA Connect; it renders for a signed-in admin (no
  member login tried; Parking is a draft). A second dry run creates nothing.
- **Storage:** `scripts/migrate-1033/phase9-storage.ts` recomputes `storage_used_bytes` from the
  files in the org's folders: 61,186,104 → 102,268,792 bytes (108 files). A second dry run changes
  nothing.
