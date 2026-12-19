# Plan — One thread per record with an inbox, and "someone else is editing this"

> Drafted 2026-12-18 against `main` at `cdc95a57`. Checked again at `58961847`, after Liquid Glass v2 and community-simple 1.1 to 3.2: every file named here is still in place.
> Status: **done**, 2026-12-18.
> Run by a conductor on Sonnet 5.5, from `main`, one package per commit, each in a nested session. No Fable anywhere.
> Conductor prompt: [prompts/inbox-presence-conductor.md](prompts/inbox-presence-conductor.md).
> Today's rules: [comment-rules.md](comment-rules.md), [channels-schema.md](channels-schema.md).

---

## 0. What it is

Peter, 2026-12-18, two asks:

1. Discussion should live on the thing being discussed (a project, a request, a meeting), not in a
   separate Slack-style messages app.
2. Presence should be in more places, so a person knows when someone else is editing the same content.

Two tracks, one plan:

- **Track IN, the inbox.** Every record has one thread. Messages stops being a channel workspace and
  becomes an inbox: the threads you are in, newest first, each row opening its record. The board room and
  direct messages stay, as rows in the same inbox.
- **Track PR, presence.** Editors announce themselves, show who else has the same editor open, and every
  guarded save refuses to overwrite a change it has not seen.

One schema apply for both tracks (package S.1), which is the one planned stop for Peter. Nothing here
sends email. No org is live, so nothing is migrated: test channels linked to records are archived.

## 1. What is there today

| Thing | Today | Source |
|---|---|---|
| Comments | `hoa_comments`, on any record by `target_collection` + `target_id`. Threaded, mentions, attachments, internal notes, reactions, reports, live over the shared socket. No unread, no follow, no mute | `core/app/composables/useComments.ts`, `app/components/comments/` |
| Who may read a comment | One rule per record type, also used to pick who is notified | `core/server/utils/comment-access.ts` (`commentReaders`, `mayReadComment`) |
| What happens after a comment is written | The notification pipeline picks the people "already involved" and the people mentioned | `core/server/utils/notification-events.ts` (`commentRecipients`), `core/shared/notifications/events.ts` |
| Channels | `hoa_channels` with rosters, unread, mute, pins, search, moderation, presence, direct messages, a board channel | `app/components/channels/`, `core/server/api/hoa/channels/`, `core/shared/channels/rules.ts` |
| Channels linked to records | A project page shows a linked channel beside its comments; a request has "start a discussion", which also invites the ticket's author. `vendor` has a link column and no page | `app/components/channels/EntityChannel.vue`, `app/pages/[slug]/admin/projects/[id].vue`, `app/components/requests/RequestDetail.vue` |
| Messages in the nav | Its own rail app for every role, one page at `/admin/channels`, plus a Channels tab under Communications | `core/shared/nav/registry.ts` (row `channels`, app `messages`), `app/components/Communications/Tabs.vue` |
| Unread badge | Channel unread only | `core/app/composables/useChannelUnread.ts`, `useAppNav.ts`, `useAppBadge.ts` |
| Presence | A timestamp on the channel roster row, beaten every 60 s, good for 90 s. It means "reading this channel" and exists to skip notifications | `core/app/composables/useChannelPresence.ts`, `core/server/api/hoa/channels/[channel]/presence.post.ts` |
| Save-time check | Meeting agenda and minutes only: the save sends the row's `date_updated`, a 409 offers keep mine, use theirs, copy mine | `core/app/composables/useMeetingPaper.ts` |
| Direct saves | Most editors write through one proxy route | `core/app/composables/useDirectusItems.ts` to `core/server/api/directus/items.post.ts` |

## 2. Track IN: one thread per record, and the inbox

### 2.1 Which system holds a record's thread

**Comments.** They are already on seven record types and their access follows the record. Channels keep
only what has no record: the board room and direct messages.

- The project page and the request detail lose the linked channel and its "start" verb. Their comment
  thread stays and is the only place to talk on the page.
- A script archives every channel that has a `request`, `project` or `vendor` link (test data).
  The three link columns stay in the schema, unused.
- Nobody creates a general channel any more: `CreateChannelModal` and the Channels tab under
  Communications go. Opening the board room or a direct message still uses the channel thread page.

### 2.2 What the server keeps

Two small collections, written only by the server.

| Collection | Fields | Purpose |
|---|---|---|
| `hoa_threads` | `organization`, `target_collection`, `target_id` (unique together), `title`, `date_updated` | One row per record that has ever had a comment. `title` is the record's name, restamped on each new comment |
| `hoa_thread_follows` | `thread`, `user` (unique together), `organization`, `unread` (boolean), `muted` (boolean), `last_activity_at`, `last_actor` (user), `last_read_at` | One row per person in a thread. It is the inbox row |

**Who follows a thread.** Whoever the notification pipeline already treats as involved: the comment's
author, anyone mentioned, earlier commenters, and the record's submitter and assignee. Only people
`commentReaders` says may read that comment get or keep a row.

**On every new published comment**, in the same place notifications are planned:

1. Upsert the `hoa_threads` row with the record's current title.
2. Create follow rows for involved readers who have none.
3. One update by filter: every follow row of this thread whose user may read this comment and is not the
   author gets `unread: true`, `last_activity_at`, `last_actor`. An internal note therefore reaches staff
   rows only, with no second set of stamps.
4. The author's own row gets `last_activity_at` and `unread: false`.

Reads are the cost here (they queue at about 40 ms each): reuse the reader list the notification step
already computed, and add no read of the record beyond the one for its title.

**Routes.**

| Route | Does |
|---|---|
| `GET /api/org/inbox?orgId=` | One read of my follow rows with the thread nested, newest `last_activity_at` first, limit 100, muted rows last. Appends the board room and my direct messages from the existing channel unread data. Answers `{ rows, unread }`. Each row: kind, title, path, last actor's name, time, unread, muted |
| `POST /api/org/threads/read` | `{ target_collection, target_id }`: my row to `unread: false`, `last_read_at` now. Called when a comment thread mounts and when a live comment arrives while it is open |
| `POST /api/org/threads/follow` | `{ target_collection, target_id, muted }`: mute or unmute. A muted row never turns unread |

A row's path comes from the map the bell already uses for a comment's target
(`notificationTargetPath`), so the inbox and a notification open the same place.

**Permissions.** `hoa_threads`: no member or manager read; the route serves it. `hoa_thread_follows`: a
person may read `id`, `unread`, `muted` on their own rows, for the live badge. All writes are the server's.

### 2.3 The inbox page

- Route `/[slug]/inbox`. The `messages` rail app points at it for every role. `/admin/channels` with no
  channel redirects to it. `/admin/channels/[channel]` stays for the board room and direct messages.
- One list. A row is an icon for its kind (the record type's own icon, a lock for the board room, an
  avatar for a direct message), the record's title, "Dana replied" or "Dana mentioned you", the time, an
  unread dot. Opening a row goes to the record with the thread in view.
- Two filters as plain words: All and Unread. A row's menu: Mark read, Stop following.
- "New message" starts a direct message, by the picker `useDirectMessages` already has, for the people
  who may send one today.
- Empty: "Nothing yet. When someone replies on something you're part of, it shows up here."
- The badge on Messages is unread follow rows plus channel unread, live. `useAppNav` and `useAppBadge`
  read the one number.
- Built from the app's existing list and row parts. Nothing under `app/components/ui` is edited.

On a record, the comment thread gains one control in its header: Following or Stop following.

## 3. Track PR: someone else is editing this

### 3.1 Presence for editors

Only editing is tracked. Viewing a record announces nothing, and channel presence is left as it is.

| Piece | What |
|---|---|
| Collection `hoa_presence` | `organization`, `user`, `target_collection`, `target_id` (unique with user), `beat_at`. Server-written only, no Directus read for anyone |
| Rules | `core/shared/presence/rules.ts`, pure and tested: beat every 15 s, good for 40 s, small clock-skew allowance, as `isPresent` does for channels |
| Route | `POST /api/org/presence` with `{ orgId, target_collection, target_id, leaving? }`. Staff of that org only (admin, active board seat, the org's manager). One upsert, one read of the other fresh rows on that target, answer `{ others: [{ id, name, avatar }] }`. `leaving` deletes my row |
| Composable | `useEditingPresence(collection, id, active)`: beats only while `active` is true and the tab is visible, sends `leaving` on close, fails silently. Returns `others` |
| Component | `App/EditingPresence.vue`: avatars and one line beside the save button, "Dana is editing this too" or "Dana and Sam are editing this too". Drawn only when `others` is not empty |

`active` means the editor is open, not that the page is. A sheet turns it on when it opens; a page that
is always an editor turns it on at the first change, so reading an agenda announces nothing.

It warns and never locks. A lock held by a tab left open would block a volunteer board with nobody to
release it.

### 3.2 The save-time check

This is what actually prevents a lost change. Presence only warns.

- `core/server/api/directus/items.post.ts` accepts an optional `expect: { date_updated }` on an update.
  When present, the route reads the row's `date_updated` first and answers 409 with
  `data: { code: "changed", by, at }` if it differs. Without `expect` nothing changes, so every existing
  caller is untouched.
- `useDirectusItems().update` passes `expect` through from a new optional argument.
- `useSaveGuard()` holds the stamp an editor loaded, sends it, restamps after a good save, and on a 409
  opens one shared dialog: "Dana saved changes while you were editing." Choices: **Review theirs**
  (reload, with what I typed copied to the clipboard) and **Save mine anyway** (send again without
  `expect`).
- Agenda and minutes keep `useMeetingPaper`'s own check. They only gain presence.
- An editor that saves through its own server route, not the proxy, gets the same check in that route
  from one shared helper, `assertUnchanged(collection, id, expected)`.

### 3.3 Where it goes

PR.0 confirms each row against the code and fills in §8 before any of it is built.

| Surface | Presence | Save check | Believed file |
|---|---|---|---|
| Meeting agenda, minutes | Add | Has it | `app/components/pages/MeetingAgendaPage.vue`, `MeetingMinutesPage.vue` |
| Announcement | Add | Add | `app/components/Announcement/Sheet.vue` |
| Document details | Add | Add | `app/components/Governing/DocumentDetails.vue` and the documents equivalents |
| Public site and page builder | Add | Add | `app/components/PageBuilder/` |
| Request detail | Add, while the reply box has text: "Dana is replying too" | Add on status and assignee | `app/components/requests/RequestDetail.vue` |
| Budget and dues setup | Add | Add | `app/components/Finance/`, `app/components/Dues/` |
| Member and home edits | Add | Add | `app/components/panels/MemberPanel.vue` and the homes equivalents |

Left off: lists, settings switches, and anything that saves one field the moment it changes.

## 4. Packages

One commit each, on a branch cut from `main`, merged to local `main` when its checks pass. No push.

| # | Package | Model | Done when |
|---|---|---|---|
| S.1 | **Schema.** One idempotent script, `scripts/add-inbox-and-presence.ts`, for §2.2 and §3.1's three collections, their unique keys and permissions, in the style of `scripts/add-channel-phase7.ts`. Dry run first. **Stop for Peter before the apply.** After it: `pnpm generate:types`, `pnpm snapshot:layout`, commit both | Sonnet 5.5 | Dry run printed and approved, applied, types and layout committed, the schema re-read to confirm every relation kept its foreign key |
| PR.0 | **Survey, read only.** For each row of §3.3: the real file, how it loads, how it saves (proxy or own route), whether the row carries `date_updated`, and whether it is a sheet or a page. Writes the table into §8. No code change | Haiku 5.5 | §8's survey table is filled and committed |
| IN.1 | **Thread bookkeeping.** §2.2's four steps in the comment pipeline, the three routes, pure helpers in `core/shared/threads/` with table tests | Sonnet 5.5 | Tests cover: a first comment, a reply, a mention, an internal note reaching staff rows only, a muted row staying read, the author's own row, a reader who lost access. Route tests for the inbox answer |
| IN.2 | **One thread per record.** §2.1: linked channel off the project page and the request detail, `EntityChannel.vue` removed if nothing reads it, the archive script, `CreateChannelModal` and the Communications tab gone, the thread calls `threads/read` on mount and on a live comment, the Following control | Sonnet 5.5 | A project and a request each show one thread. Tests for the changed components pass. No link to creating a channel is left (grep) |
| IN.3 | **The inbox page.** §2.3: the page, the registry row, the redirect, the live badge on one number | Opus 5.5 | Walked as a board member and as a member at 1440 and 390, light and dark: rows open their record, unread clears, mute holds, the board room and a direct message open. Nav and badge tests pass |
| PR.1 | **Presence.** §3.1: rules with tests, the route, the composable, the component | Sonnet 5.5 | Rule and route tests pass. Two browser sessions on one test record each see the other within one beat, and the line goes within 40 s of a close |
| PR.2 | **Save check.** §3.2: `expect` in the proxy, `assertUnchanged`, `useSaveGuard`, the dialog | Sonnet 5.5 | Tests: no `expect` behaves as before, a matching stamp saves, a stale one answers 409 with who and when, "Save mine anyway" goes through |
| PR.3a | **Surfaces, first half.** Agenda and minutes (presence only), announcement, document details | Sonnet 5.5 | Each shows the line with a second session open, and a stale save opens the dialog. Their component tests pass |
| PR.3b | **Surfaces, second half.** Page builder, request detail, budget and dues setup, member and home edits. Runs after IN.2, which also edits `RequestDetail.vue` | Sonnet 5.5 | As PR.3a |
| F.1 | **Walk and specs.** Both tracks end to end with two sessions. Fix what it finds. Full suite and typecheck once, here. Write `docs/spec-inbox.md` and `docs/spec-presence.md`; correct `comment-rules.md` and head `channels-schema.md` with what channels are now for | Opus 5.5 | Suite and typecheck pass, specs committed, §8 complete |

Per package: tests and eslint for the files it touched only. The full suite runs once, in F.1.

**Order.** S.1 first. Then the two tracks, which share almost no files:

- IN: IN.1, IN.2, IN.3
- PR: PR.0, PR.1, PR.2, PR.3a, PR.3b (after IN.2)

The conductor may run one package from each track at the same time, each session in its own worktree
branch, merging to local `main` one at a time. Never two packages of the same track at once. F.1 last.

**Hold.** The community-simple plan's last package, 3.3 (its review), was still running when this
started. S.1, PR.0, IN.1, PR.1 and PR.2 touch none of its files and go ahead. IN.2, IN.3, PR.3a and PR.3b
wait until 3.3 is merged to `main` (`git log --oneline --grep="3.3" main`, and the Status line of
`docs/plan-community-simple.md`). The S.1 apply also waits for a moment when no other session is applying
schema, since both regenerate `core/types/directus.ts` and the layout file.

## 5. How the conductor keeps the run cheap

- The conductor reads this file and nothing else from the codebase.
- Each package runs in its own fresh nested session, on the model in §4, with a brief of a few lines that
  names this file, the package and the sections it needs. Nobody is handed the conversation that wrote
  this plan.
- A session reads only its sections: IN packages §1, §2 and their row; PR packages §1, §3, the survey in
  §8 and their row. It greps before it reads, and reads long files (`ChannelThread.vue`,
  `notification-events.ts`, `registry.ts`) by range, never whole.
- A session ends with a report of at most six lines: the commit, the checks and their result, what it
  left, anything this plan got wrong.
- The conductor checks a package with `git show --stat` on its commit and that package's own tests, not
  by reading the diff. It then writes the row in §8 and starts the next.
- A fix goes back to the session that made the change, not to a new one.
- Read-only sweeps (PR.0, and any "where is this used" question a session has) go to Haiku.
- Over Remote Control a new session cannot start on a turn Peter did not begin. Peter is at the desk for
  the S.1 apply anyway: on that same turn, start IN.1 and PR.0 together. If he is leaving after that, say
  plainly where the chain will stop.

## 6. What it does not do

- No move of old channel messages into comments. Linked test channels are archived, not converted.
- No change to who may comment, react or moderate, and no change to the board room or direct messages
  beyond where they are opened from.
- No typing indicator, no viewer presence on records, no change to channel presence.
- No locks, and no merging of two people's edits. The second saver chooses.
- No email. No new notification kinds: the bell and push keep working as they do.
- No comment thread on record types that have none today (vendors included).

## 7. Calls

Each has a recommendation, and the run goes ahead on it unless Peter says otherwise before S.1 starts.

| # | Call | Recommendation |
|---|---|---|
| 1 | Comments or channels as the record's thread? | Comments. Already on seven record types, access follows the record |
| 2 | Do general channels survive at all? | No. Board room and direct messages only. "Ask the board" is a request; community-wide talk is announcements and ideas |
| 3 | Does a member get the inbox? | Yes. Members comment on decisions, ideas, announcements and their own requests, and should see replies in one place |
| 4 | A person loses access to a record they follow. Does the old row stay in their inbox? | It stays as a title that no longer opens, and gets no new activity. Removing rows on every audience change costs reads on every comment for a rare case |
| 5 | Does presence update live over the socket instead of a 15 s beat? | Not now. The beat needs no Directus read rule on a table that points at any record. Revisit if 15 s feels slow in the walk |
| 6 | Who can see who is editing? | Staff of that community only: admins, the board, the manager. They are the only people with shared editors |
| 7 | Does the conflict dialog offer a side-by-side compare? | No. Review theirs with my text on the clipboard, or save mine. A compare view is design work per editor |
| 8 | Is presence or the inbox a paid feature? | Neither. Both are basics. The income angle is that record-attached discussion is what a group text cannot copy, so it belongs in the pitch, not behind a price |

## 8. Progress

### Survey (PR.0 fills this)

| Surface | File | Loads by | Saves by | `date_updated` on the row | Sheet or page |
|---|---|---|---|---|---|
| Meeting agenda | `app/components/pages/MeetingAgendaPage.vue` (routes `pages/[slug]/manage/meetings/[id]/agenda.vue`, `admin/meetings/[id]/agenda.vue`) | `useMeetingPaper`: GET `/api/org/meetings/:id/papers/agenda` | Own route PUT `/api/org/meetings/[id]/papers/[kind].put.ts`, which already checks `date_updated` (409) | Yes (`hoa_meeting_papers`) | Page |
| Meeting minutes | `app/components/pages/MeetingMinutesPage.vue` (routes `manage/meetings/[id]/minutes.vue`, `admin/meetings/[id]/minutes.vue`) | Same as agenda | Same route as agenda, with the check already present. Quorum PUT `/api/org/meetings/:id/quorum` has no check | Yes (`hoa_meeting_papers`). Quorum table not checked | Page |
| Announcement | `app/components/Announcement/Sheet.vue` | `useAnnouncements` → `useDirectusItems("hoa_announcements")` list | No write path found. The sheet only saves seen ids to local storage. No announcement editor found under `app/` or `core/app/` | Yes (`HoaAnnouncement`) | Sheet, read only |
| Document details | `app/components/Governing/DocumentDetails.vue` (used by `pages/[slug]/governing/review/[document].vue` as `GoverningDocumentDetails`) | `useGoverningDocs` → GET `/api/governing/documents/:id` | Own route PATCH `/api/governing/documents/[id].patch.ts`, which does not check `date_updated` | Yes (`HoaGoverningDocument`) | Inline form in a page. No sheet found |
| Public site and page builder | `app/components/pages/LandingBuilderPage.vue` (used by `pages/[slug]/admin/settings/site.vue`). Block editors are in `app/components/PageBuilder/` | `useDirectusItems` lists on `hoa_organizations`, `block_settings`, `block_hero`, `hoa_amenities`, `hoa_vendors` | Proxy `useDirectusItems().update` on `hoa_organizations` and `block_hero` | Yes on `HoaOrganization`, `BlockSetting`, `BlockHero` | Page |
| Request detail | `app/components/requests/RequestDetail.vue` (used by `pages/[slug]/admin/requests/[id].vue` and `panels/RequestPanel.vue`) | `useRequests` / `useDirectusItems("hoa_requests")` | Proxy `update` through `useRequests` (`updateRequest`, `applyTransition`). Area inquiries save through `/api/org/inquiries/:id` | Yes (`HoaRequest`) | Page and panel. Status, assignee and details are sheets (`AppBottomSheet`) |
| Budget and dues setup | `app/components/Dues/Wizard.vue`, `UnitRate.vue`, `RecurringList.vue`. `app/components/Finance/BudgetAdoptSheet.vue` | Not traced | Own routes only: `/api/org/money/schedules`, `/api/org/money/unit-rates`, `/api/org/money/budgets/:id/adopt`. None uses the proxy | `Budget` and `PaymentSchedule` yes. `BudgetLine` no. Unit rate table not found | Wizard and list not checked. `BudgetAdoptSheet` is a sheet |
| Member and home edits | Member: `app/components/panels/MemberPanel.vue`. Homes: `app/components/pages/UnitsPage.vue`, not a panel | Member: `GET /api/org/members/:id/record`. Units: `useDirectusItems("hoa_units")` list | Member: proxy `update` on `hoa_members` (contact, status). Units: own routes `/api/hoa/units/create`, `/update`, `/delete`, so the proxy `expect` would not cover them | Yes (`HoaMember`, `HoaUnit`) | Member: panel. Units: page with sheets |

Notes for PR.1 and PR.2:

- The §3.3 "Announcement, Save check: Add" row has no save path to guard. Confirm whether an announcement editor exists outside `app/` before PR.2.
- Budget and dues and homes save through their own routes, not the proxy, so PR.2 needs `assertUnchanged` in those routes rather than only `expect` on `items.post`.
- `items.post.ts` has no `expect` handling yet. Only the paper PUT has a `date_updated` check today.

### Packages

| # | Commit | Notes |
|---|---|---|
| S.1 | `be314546`, `27ad3144`, `383c1402` | Applied 2026-12-18. Three collections, seven foreign keys, three unique keys, two read rows; the script's re-check passed. Plan fix: Directus has no composite unique key, so each table has one unique string key (`thread_key`, `follow_key`, `presence_key`) the code builds on every write. The first apply ran its writes back to back and took the Directus server down; the script now waits 20 s after each write and pings before each (`--pace`). Types and layout regenerated |
| PR.0 | `fc9abba3` | Survey table above. Announcements have no editor; the site builder saves in `pages/LandingBuilderPage.vue`; budget, dues and homes save through their own routes |
| IN.1 | `83bf06e8`, `ef2cf543` | `core/server/utils/thread-follows.ts` called from the comment pipeline; `GET /api/org/inbox`, `POST /api/org/threads/read` and `/follow`; helpers in `core/shared/threads/`. Plan fixes: the record's title costs one extra read; the board room is any channel with no record link |
| IN.2 | `fc050ee4` | One comment thread on projects and requests. `EntityChannel`, `CreateChannelModal`, the Communications Channels tab and its page are gone. The thread marks itself read and has Following. Bell paths now cover ideas, announcements and projects. `threads/read` also answers `muted`. `scripts/archive-linked-channels.ts` was dry-run only and found none to archive |
| IN.3 | `7ee287a5` | `/[slug]/inbox` under Messages for every role; `/admin/channels` redirects to it; one badge number. Added `GET /api/hoa/channels/dm-people` for New message. Plan fix: rows say "replied" only, since follow rows do not record a mention |
| PR.1 | `bc477610`, `5e42bc35` | `core/shared/presence/rules.ts`, `POST /api/org/presence`, `useEditingPresence`, `App/EditingPresence.vue`. The upsert is an update by `presence_key` with a create on the first beat; one extra read for names; a missing table answers no others |
| PR.2 | `2842d720` | `expect` on the items proxy, `assertUnchanged`, `useSaveGuard`, `AppSaveConflictDialog` with its host in `app/app.vue` |
| PR.3a | `7ab521a1` | Agenda and minutes: presence. Governing document details: presence and the save check in its PATCH route. Left out, no editor exists: announcements, library document details |
| PR.3b | `240fcff0` | Site builder, request detail (status, assignee, "is replying too"), homes, member contact and status, dues wizard: presence and the save check. Unit rates and budget adopt: presence only. Not done: the budget-line editor, dues pause and cancel |
| F.1 | `43d09514`, `14e76d81`, `86b478cb`, `63ea68ad` | Full suite (15,597 tests) and typecheck pass. Fixed: the five faults the packages left, four more suite failures, a site-builder bug (two editors' first saves each made their own settings and hero rows; save now reads the organization's rows first), and the author's own inbox row reading "New reply". The three new collections are left out of the data export, with reasons. `/api/hoa/channels/create` removed. Specs: `spec-inbox.md`, `spec-presence.md`. Walked: inbox rows, unread, Stop following, presence on an agenda and a request, a stale save on the site builder. Not walked in a browser: governing document details (the test community has none), board room and direct-message rows (none exist), 390 width and light mode, minutes, homes, member, dues and the request status and assignee sheets (their tests only), two real editors (the second was a session calling the presence route). Left in Payments Test: one orphan settings row and one hero row. Plan fix: a member has no thread on a project, since the resident project page never had comments |
| L.1 | `dab10b83`, `1eeb5df9`, `50e33128`, `dc508d92` | The four leftovers, 2026-12-19. **Save check:** budget lines (`budget_lines` has no `date_updated`, so the budget row stands for its lines and a line write restamps it), budget adopt (`expect_date_updated`), unit rates (the home's row), and pause, resume, end and cancel on a dues group. **Member thread on a project:** the resident project page shows the thread; members read and post on a project shown to members; a project's bell and inbox path is now `/projects/:id`, which sends staff on to the staff page. No Directus change. **"Mentioned you":** `hoa_thread_follows.mentioned`, one field applied with Peter's yes by `scripts/add-thread-follow-mentioned.ts` (paced, one write); types and layout regenerated. **Announcements and library documents:** no editor of their own on main. Announcements are drafted as Communications emails, so on Peter's answer (2026-12-19) the email composer and the phone notice got presence and the save check on a draft opened from the list (`/api/email/save` and `/send` take `expect`). Library documents only rename and move inline; nothing to guard. **Walk:** member post and mention on a project, staff landing on Discussion from `#comments` (fixed in the walk), the owner's "mentioned" row, and stale saves on a budget and a draft (spec-presence §6). The dialog named the server token's user on own-route saves; fixed after the walk: those routes now note who saved, and the 409 names that person (spec-presence §3) |
