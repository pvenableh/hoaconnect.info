# Spec: Community, made simple

> Package 1.1 of [plan-community-simple.md](plan-community-simple.md). Written 2026-12-18 on branch
> `community-simple-p1`, from reading the code only. Nothing was run, so the points that need a running app are listed
> in §6 for 1.2 and 1.3 to check.
>
> §1 is the audit of the Board Room and Meetings. §2 says what moves where. §3 is the redirect table and §4 the
> `needs` of each tab. §5 gives the build notes for 1.2 and 1.3. §6 lists the walks those packages owe, and §7 lists
> open points for Peter, each with a recommendation.

---

## 1. Today: the Board Room and Meetings side by side

### 1.1 The Board Room (`/[slug]/admin/boardroom`)

Route: `app/pages/[slug]/admin/boardroom/index.vue` uses middleware `admin-or-board` and `subscription`, and renders
`app/components/pages/BoardroomPage.vue`.

The page has four parts. On a desk they come in the order live, agenda, plan, minutes. On a phone the order is live,
plan, minutes, agenda (`DESK_ORDER` / `PHONE_ORDER`).

| Part | Components | Reads/writes | Needs the Director today? |
|---|---|---|---|
| Header: title, Live badge, people at the table, last activity, **Convene the board** / Leave / End meeting | `Boardroom/Header.vue` (prop `canConvene`, default `true`) | `useBoardroomSession`: `POST /api/ai/director/sessions`, `POST …/sessions/[id]` | **Yes**, twice: the page passes `:can-convene="layer.enabled.value"`, and the route calls `requireAiAccess(event, "director", orgId)` |
| Live meetings someone else convened ("pull up a chair") | `Boardroom/LiveSessions.vue` | `GET /api/ai/director/sessions` | Yes. The page only calls `room.listLive()` when `layer.enabled`, and the route requires `director` |
| Agenda: what the session is about (seven subjects, or "The whole association" when no subject is picked) plus a free-text topic, **Draft** / **Redraft** | `Boardroom/Agenda.vue` | `layer.planThis()` → `POST /api/ai/director/plan` (bills; cached for 6 h) | Yes. It is the paid assistant |
| Plan: slides, briefing, steps (approve/reject/undo/edit), **Record the minutes** | `Boardroom/Slides.vue`, `Briefing.vue`, `Steps.vue` | plan as above; steps are `ai_actions` rows; `POST /api/ai/director/minutes` | Yes. There is nothing to show without a plan |
| Minutes: decision records | `Boardroom/MinutesStrip.vue` (desk), `MinutesList.vue` (phone) | `GET /api/ai/director/minutes` → `hoa_director_minutes` | Yes (route requires `director`) |

When the AI is ready but `layer.enabled` is false, the page shows an empty state: "The Director isn't on for you"
(`data-boardroom-off`).

**What a Board Room "meeting" is.** It is a `hoa_director_sessions` row: a live wrapper round a plan. It holds the
host, the attendees (as JSON), the current slide, a `revision` counter that others poll every 5 s, and
`last_activity`. It is **not** a `hoa_meetings` row. It has no date, notice, agenda paper, RSVP or posted minutes.
The row already has `scope_type` (`org` | `entity`), `entity_type` and `entity_id`, and the sessions POST accepts
them (`core/server/utils/director-sessions.ts`, `createDirectorSession`). `plan.post.ts` already grounds on
`entityType: "meeting"` → `hoa_meetings`. **So a room can be tied to one meeting with no schema change**:
`entityType: "meeting", entityId: <hoa_meetings.id>`.

**Its "minutes" are not the meeting's minutes.** `hoa_director_minutes` is a decision record. It holds the plan's
intro and points, plus a tally of the steps that the server reads back. The association's minutes are the meeting
paper (`/api/org/meetings/[id]/papers/[kind]`, `MeetingPaper/*`). Both are reached from Meetings today:
`/admin/meetings/minutes/[id]` renders `BoardroomMinutesPage.vue` (admin only), and `MeetingsAdminPage.vue` shows a
`BoardroomMinutesStrip` to admins.

### 1.2 Meetings

| Path | Who | Component | Notes |
|---|---|---|---|
| `/[slug]/admin/meetings` | admin (`admin` middleware) | `pages/MeetingsAdminPage.vue` | Already has tabs in the URL: `?tab=meetings` · `?tab=presentations` (`useTabQuery`). The Meetings tab leads with the next meeting, then **Upcoming** and **Past & other** sections. Meetings are edited in a sheet. Admins see the Board Room decision-record strip |
| `/[slug]/manage/meetings` | manager/helper with `meetings` area | the same component | `managerCapability: "meetings"` |
| `/[slug]/admin/meetings/[id]/agenda`, `…/minutes` | admin | `MeetingAgendaPage`, `MeetingMinutesPage` | the meeting papers; mirrored under `/manage/meetings/[id]/…` |
| `/[slug]/admin/meetings/minutes/[id]` | admin | `BoardroomMinutesPage` | a Board Room decision record |
| `/[slug]/meetings` | any member (`auth`) | `pages/MeetingsPage.vue` | Published meetings the member's audience reaches. A board seat can approve minutes from here. There is **no** member `/meetings/[id]` route |
| `/[slug]/admin/presentations/[id]`, `/manage/presentations/[id]`, `/presentations/[id]` | by layout | deck editor / viewer | decks hang off meetings |

**The gap that matters for 2.5:** a board seat who is not an admin cannot open `/admin/meetings` (the `admin`
middleware). Their Meetings page is the member `/meetings`. The Board Room lets them in (`admin-or-board`). So when
the room moves into a meeting, the **member** Meetings page must carry Start/Join for seats (see §7, point 2).

### 1.3 `sessions/index.post.ts`: who may convene

It checks, in this order:

1. `checkAdminAccess(event, orgId).isAdmin` **or** `isCallerActiveBoardMember(...)`. Anyone else gets a 403, "Admin or
   board access required".
2. **then `requireAiAccess(event, "director", orgId)`.** This throws a 403 (`data.ai = "director"`, `why`) when the
   `ai_director` feature is off or locked, or when the caller is outside the community's Director audience.

The plan (§2.1) says the route "already admits exactly them". **That is only half true.** Step 2 refuses the
convene in a community with the assistant off, such as 1033 Lenox, whatever the page shows. The same pair of checks
is in all four session routes: `sessions/index.get.ts`, `sessions/index.post.ts`, `sessions/[id]/index.get.ts` and
`sessions/[id]/index.post.ts`. Package 1.2 must take step 2 out of all four (§5.1).

---

## 2. What moves where

| Board Room part | Goes to | Package | Why |
|---|---|---|---|
| **Convene the board** | **Start meeting** on a meeting (an upcoming `hoa_meetings` row): creates the session with `entityType: "meeting", entityId`. Until 2.5, it stays on the Board Room header and no longer needs the Director (1.2) | 1.2, then 2.5 | A room is "the board meeting, live". It should open from the meeting it is |
| Live meetings list (Join) | A **Live** badge and a **Join** button on the meeting's row in Meetings (both the admin and the member page), matched by `listLiveSessions(orgId)` → `entityType === "meeting" && entityId === m.id`. A room with no meeting (org-scoped, convened before 2.5 or from "Plan with the assistant") shows as one line above the Upcoming list | 2.5 | Rows are where people look |
| The live room itself (header, attendees, slides, steps) | Opens **over** the Meetings page (plan §2.1), as a full sheet or route child, e.g. `/meetings/[id]/live` for the member layout and `/admin/meetings/[id]/live` for admins | 2.5 | |
| Agenda part (subject, topic, Draft) | Inside a meeting's room it is **Draft with the assistant**. The subject defaults to "meetings", and the meeting is the entity (`entityType: "meeting"`), so the plan is about that meeting | 2.5 | |
| Agenda part with no meeting ("The whole association" and the seven subjects) | **Plan with the assistant** on the Meetings page, a button for admins and seats that opens today's Agenda + Plan parts in a sheet or sub-route. This keeps the whole-association plan reachable without a meeting | 2.5 | Plan §2.1 |
| Plan part (slides, briefing, steps) | Moves with the room. It is the same components, unchanged | 2.5 | |
| **Record the minutes** (decision record) | Stays as is inside the room. Its records are listed on the meeting they came from (`hoa_director_minutes` already takes `entityType` / `entityId` / `sessionId`), and the admin's strip on Meetings stays | 2.5 | |
| Decision-record page `/admin/meetings/minutes/[id]` | Stays where it is | none | Already under Meetings |
| The "Director isn't on for you" empty state | **Goes.** It is replaced by the Draft control saying why it is unavailable (1.2) | 1.2 | Wrong reason, plan §1 |

**What stays on the Meetings page:** the list (next meeting, Upcoming, Past and minutes), the edit sheet, the agenda
and minutes papers, RSVPs, reminders, presentations, the decision-record strip (admins), and **Plan with the
assistant** (admins and seats).

**Tabs on Meetings:** the plan names Upcoming and Past and minutes. Today's admin page also has a
**Presentations** tab (`?tab=presentations`), which the deck editor's Back button returns to. See §7, point 1.

---

## 3. Redirect table

Every old path keeps working (plan §2.5). The new page paths below **reuse an existing route wherever one already
serves the job**, so most redirects only add a `?tab=`. Tabs are a query param, the way `useTabQuery` works on
Meetings and Members today, so the back button and sharing behave. (§7, point 3 covers the alternative: new paths.)

Proposed tab keys: Meetings `upcoming` · `past` (· `presentations`); Decisions `ideas` · `open` · `closed`; Library
`documents` · `governing` · `rules` · `files`; Board `roster` · `handles` · `ledger`.

| Old path (layout) | New page › tab | Lands at | Package |
|---|---|---|---|
| `/admin/meetings` (admin) | Meetings › Upcoming | `/admin/meetings?tab=upcoming` (no redirect; default tab) | 2.5 |
| `/admin/meetings?tab=meetings` | Meetings › Upcoming | `?tab=upcoming` (map the old key) | 2.5 |
| `/admin/meetings?tab=presentations` | Meetings › Presentations | unchanged (see §7, point 1) | 2.5 |
| `/manage/meetings` (manager) | Meetings › Upcoming | `/manage/meetings?tab=upcoming` | 2.5 |
| `/meetings` (member) | Meetings › Upcoming | `/meetings?tab=upcoming` | 2.5 |
| `/admin/meetings/[id]/agenda`, `/minutes`, `/manage/meetings/[id]/…` | unchanged | the same paths | none |
| `/admin/meetings/minutes/[id]` | unchanged | the same path | none |
| `/admin/presentations/[id]`, `/manage/presentations/[id]`, `/presentations/[id]` | unchanged | the same paths | none |
| **`/admin/boardroom`** | Meetings | **by role**: admin → `/admin/meetings?plan=1`; seat (not admin) → `/meetings?plan=1`. `plan=1` opens Plan with the assistant. If a live room is open, add `&live=<sessionId>` | 2.5 |
| `/polls` (all) | Decisions › Open votes | `/polls?tab=open` (default tab) | 2.2 |
| `/admin/polls/[id]`, `/manage/polls/[id]`, `/polls/[id]` | unchanged | the same paths (plan §2.2) | none |
| `/ideas` (all) | Decisions › Ideas | `/polls?tab=ideas` | 2.2 |
| `/ideas/[id]` | unchanged | the same path | none |
| `/admin/documents` (admin) | Library › Documents | `/admin/documents?tab=documents` | 2.3 |
| `/admin/documents/upload` | unchanged | the same path | none |
| `/documents` (member; manager with the Documents grant) | Library › Documents | `/documents?tab=documents` | 2.3 |
| `/documents/[id]` | unchanged | the same path | none |
| `/admin/files` (Storage, admin) | Library › Files | `/admin/documents?tab=files` | 2.3 |
| `/rules` (all) | Library › House rules | admin → `/admin/documents?tab=rules`; others → `/documents?tab=rules` | 2.3 |
| `/governing` (all) | Library › Governing documents | admin → `/admin/documents?tab=governing`; others → `/documents?tab=governing` | 2.3 |
| `/governing/search`, `/overview`, `/audit`, `/upload`, `/review/[document]`, `/provisions/[id]`, `/[document]` | unchanged, reached from the tab | the same paths (plan §2.3) | none |
| `/board` (all) | Board › Roster | `/board?tab=roster` (default) | 1.3 makes it editable; 2.4 adds tabs |
| `/admin/responsibilities` (admin, seat, manager with the area) | Board › Who handles what (working register) | `/board?tab=handles` | 2.4 |
| `/admin/responsibilities/[id]` | unchanged | the same path | none |
| `/responsibilities` (member) | Board › Who handles what (published) | `/board?tab=handles` | 2.4 |
| `/admin/ledger` (admin) | Board › Ledger | `/board?tab=ledger` | 2.4 |
| `/ledger` (member) | Board › Ledger | `/board?tab=ledger` | 2.4 |
| `/admin/communications`, `/admin/email`, `/manage/communications` | Email, as today | unchanged | none |
| `/admin/pages`, `/manage/pages`, `/pages`, `/p/*` | Pages, as today | unchanged | none |

**How to redirect.** The old path keeps its page file. The file becomes a one-line `definePageMeta` middleware that
calls `navigateTo(target, { replace: true })` and carries over the query. This keeps the old route in the router, so
`nav-gate` and `module.global` still apply to it, and Spotlight's stored links still resolve. Role-aware targets
(`/rules`, `/governing`, `/admin/boardroom`) read `useCurrentDomainAccess()` the way `admin-or-board.ts` already does.

**Registry consequences** (2.1 and 3.1):

- `board-hub.path` is `/admin/boardroom` today. It must become `/board` when the Board Room redirects, and `match`
  must gain `/board`, which it already has.
- The `community` hub's `match` must gain `/rules` and `/governing` (they sit under `board-hub` today, as
  `rules-admin` / `governing-admin`).
- `useStackItems.ts:281` and `core/shared/home/tiles.ts:99` link `/admin/boardroom`. Point them at
  `/admin/meetings?plan=1`.
- `core/shared/home/setup-progress.ts:126` ("Board seated") and the `board-terms` Setup entry already point at
  `/board`. 1.3 only has to make that page editable.

---

## 4. The `needs` of each tab

Read from `core/shared/nav/registry.ts`. `A` is `{ admin: true }`, `mod(x)` is `{ module: x }`, `cap(x)` is
`{ capability: x }` and `area(x)` is `{ area: x }`. Every tab keeps the entry it is made from, so its `needs` are that
entry's, unchanged. A page shows when any of its tabs shows (plan §2.5).

### Meetings

| Tab / control | admin layout | manager layout | member layout |
|---|---|---|---|
| Upcoming, Past and minutes | `meetings-admin` [A, mod("meetings")] | `meetings-mgr` [area("meetings"), mod("meetings")] (`replaces: "meetings"`) | `meetings` [mod("meetings")] |
| Presentations (if kept) | same as above (`routes: ["/admin/presentations"]`) | same (`routes: ["/manage/presentations"]`) | none in the nav; `/presentations/:id` is opened from a meeting (`routes` on `meetings`) |
| Start / Join meeting (control, not a tab) | admin | none, unless also admin or seat | seated board member. Server: admin or `isCallerActiveBoardMember` |
| Plan with the assistant (control) | today's `boardroom` [cap("money:read")] **and** client `useAiAccess().can("director")` for Draft | none | same as admin |

### Decisions

| Tab | admin | manager | member |
|---|---|---|---|
| Ideas | `ideas-admin` [A, mod("ideas")] | `ideas-mgr` [area("feedback"), mod("ideas")] | `ideas` [mod("ideas")] |
| Open votes, Closed | `polls-admin` [A, mod("polls")] (`routes: ["/admin/polls"]`) | `feedback` [area("feedback"), mod("polls")] (`routes: ["/manage/polls"]`) | `polls` [mod("polls")] |

### Email

| Tab | admin | manager | member |
|---|---|---|---|
| (single page) | `email` [A, mod("email")] (`routes: ["/admin/email"]`) | `communications` [area("communications")] | none |

### Library

| Tab | admin | manager | member |
|---|---|---|---|
| Documents | `documents-admin` [A, mod("documents")] | `documents-mgr` [area("documents"), mod("documents")] | `documents` [mod("documents")] |
| Governing documents | `governing-admin` [A, mod("governing")] | none (the member entry applies if they are a member) | `governing` [mod("governing")] |
| House rules | `rules-admin` [A, mod("rules")] | none (as above) | `rules` [mod("rules")] |
| Files | `storage` [A, mod("files")] | **none today** (see §7, point 4) | none |

### Board

| Tab | admin | manager | member |
|---|---|---|---|
| Roster | `board-roster` [A, mod("board")] | none | `board` [mod("board"), { orgFlag: "show_board" }] |
| Who handles what | `responsibilities-register` [cap("responsibilities:read"), mod("responsibilities")] | `responsibilities-mgr` [area("responsibilities"), mod("responsibilities")] | `responsibilities` [mod("responsibilities")]; a seat gets the register through `responsibilities-register` (SHADOWED_BY) |
| Ledger | `ledger-admin` [A] | none | `ledger` [{ any: [mod(FINANCE_FEATURES), cap("money:read")] }] |

### Layout lists (`LAYOUT_PAGES`) and groups (`NAV_APPS.community.groups`)

- `admin`: `community`, `board-hub` (hubs whose pills are the entries above).
- `manager`: `communications`, `documents-mgr`, `meetings-mgr`, `feedback`, `ideas-mgr`, `pages-mgr`,
  `responsibilities-mgr`.
- `member`: `ledger`, `meetings`, `documents`, `polls`, `ideas`, `pages`, `rules`, `governing`, `boardroom`, `board`,
  `responsibilities-register`, `responsibilities`.
- Groups: `talk`, `decide`, `publish`, and `board` (`need: { capability: "money:read" }`). 3.1 removes all four.
  Several member entries carry `fallbackGroup: "publish"` for when the `board` group's need fails. That field goes
  with the groups.

---

## 5. Build notes

### 5.1 Package 1.2: Convene without the Director

Goal: the button shows for admins and seats. Only Draft needs the Director, and when the Director is off, Draft says
why and links to Setup › Features.

**Server (required; without it the button only moves the failure):**

- `core/server/api/ai/director/sessions/index.post.ts`, `index.get.ts`, `[id]/index.get.ts` and `[id]/index.post.ts`:
  remove `await requireAiAccess(event, "director", orgId);`. Keep the admin-or-board check exactly as it is.
- Keep `requireAiAccess` on `plan.post.ts` (it bills) and on the four `minutes/*` routes (a decision record is built
  from a plan, so it cannot exist without one).
- A room with a plan attached serves that plan's steps (`loadPlanSteps`) to everyone at the table, including a seat
  outside the Director audience. That is board business behind the same admin-or-board gate, and it is what "join
  the room" means. Do not add a gate.
- Tests: `tests/server/ai-director-rooms.test.ts` stubs `requireAiAccess` (line 91), so it is unaffected.
  `tests/server/ai-access-routes.test.ts` "a null policy and the Director" (around line 256) uses
  `sessions/index.get` as its example of a Director route. Point that test at `minutes/index.get` (still gated), and
  add one asserting that `sessions/index.post` admits a seat when `ai_director` is off.
- The route comments that say "Gated like the plan endpoint" must change to "Admin or seated board member; the
  assistant is not needed".

**Client, `app/components/pages/BoardroomPage.vue`:**

- `:can-convene="layer.enabled.value"` → admin or seat. The page is already behind `admin-or-board`, so this is
  `true` once roles have loaded. Use `useCurrentDomainAccess()` (`isAdminOfCurrentDomain || isBoardMemberOfCurrentDomain`)
  so the prop still means something.
- The `watch([orgId, () => layer.enabled.value], …)` that calls `room.listLive()` and `minutes.refresh()`: split it.
  `listLive()` runs on `orgId` alone. `minutes.refresh()` stays behind `layer.enabled`.
- Remove the `AppEmptyState` "The Director isn't on for you" (`data-boardroom-off`).
- The `agenda` part: render `BoardroomAgenda` always. Add a prop, e.g. `draftOff?: { reason: string; href: string }`,
  set when `!layer.enabled.value`. When it is set, Draft/Redraft are disabled and a line under them says, for
  example, "Drafting with the assistant is off for you. An administrator can turn it on in Setup › Features." The line
  links to `navEntry("features").path` = `/admin/settings/organization?tab=modules` (that is where
  `Settings/AiAccess.vue` lives, "Setup › Features, under the Assistant switches"). Show the link only to an admin.
  A seat gets the sentence alone, since they cannot open Setup.
- The wording should tell apart "the community has it off" (`why` = `feature_off` / `locked`) and "you are not in the
  audience" (`why` = `role` / `audience`). `useAiAccess().can("director")` only returns a boolean. The per-surface
  `why` is on `useRoleContext().ai`. Check what that carries before choosing words, and fall back to one sentence
  that covers both.
- The `plan` and `minutes` parts keep `layer.enabled` (nothing to show without a plan). On a desk, with the Director
  off and a room live, the plan part shows nothing, so the room is the attendee strip plus the activity line. That
  is enough for Phase 1. 2.5 puts the meeting's own agenda paper beside it (§7, point 5).
- `app/components/Boardroom/Header.vue`: the prop doc "False for someone the community keeps off the Director"
  becomes "False for someone who is neither an admin nor a seat". The description paragraph talks only about the
  assistant. Give it a line for the no-Director case, or leave it for 2.5 (it is copy only).
- `Boardroom/Agenda.vue` carries the AI mark comment (`allow-ai-mark`). Keep the mark on Draft even when disabled,
  so the paid assistant stays visible in place (plan §2.1).
- `tests/composables/useBoardroomSession.test.ts` covers the composable, which does not change.

**Nav:** the `boardroom` entry is [cap("money:read")] with no AI need, so seats already see it. Nothing changes in the
registry for 1.2.

### 5.2 Package 1.3: Roster edited in place on `/[slug]/board`

**Today:** `app/pages/[slug]/board.vue` (middleware `auth`, `subscription`, `nav-gate`) reads
`/api/hoa/board-members?slug=` (public, current published terms only, no `status` / `end_reason` / `holder_name`) and
renders `pages/BoardMembersSection.vue` read-only. `app/pages/board.vue` (no slug) is a separate public page and
stays out of scope.

**The editor already exists, in `app/components/pages/MembersPage.vue`'s Board tab (around lines 979–1065):**

- Data: `useDirectusItems("hoa_board_members").list` with fields `id, title, term_start, term_end, message, status,
  end_reason, holder_name, hoa_member.{id,first_name,last_name,email}`, filtered to the org (around line 240,
  `refreshBoardTerms`).
- "As of": `boardAsOf` / `boardDay`, `activeBoardTerms` / `pastBoardTerms` via
  `isCurrentBoardTerm(term, day)` from `#core/shared/roles/role-context` (around line 288).
- Add: `handleAddBoardTerm` / `handleSubmitBoardTerm` → `POST /api/org/board-terms` with body
  `{ orgId, hoa_member, title, term_start, term_end, message, status }`, and an `AppBottomSheet` "Add Board
  Position" (around line 1366). The member picker is a plain `<select>` over the org's members.
- End term / Change office / Correct: `startTermAction(action, term)` sets `termAction` / `termForAction`, which drive
  `<MembersBoardTermSheets v-model:action :org-id :term @saved="refreshBoardTerms" />`.
- Delete: `handleDeleteBoardTerm` → `DELETE /api/org/board-terms/[id]?orgId=` behind `useConfirm` (the route refuses
  with a 409 while a register job or attendance depends on the term).
- Labels: `officeLabel`, `endReasonLabel`, `OFFICES`, `END_REASONS` from `#core/shared/responsibilities/config`.

**`Members/BoardTermSheets.vue`:** props `orgId: string`, `term: BoardTermForSheet | null`,
`action: BoardTermAction | null` (`"end" | "change-office" | "correct"`). Emits `update:action` and `saved`. It calls
`POST /api/org/board-terms/[id]/end`, `POST …/[id]/change-office` and `PATCH /api/org/board-terms/[id]`. Its header
comment says "Add and Delete stay on the Members page". Update that comment when 1.3 moves Add.

**Server gate:** every `/api/org/board-terms/*` route calls `requireResponsibilitiesAdmin`, which is **admin only**
(`core/server/utils/responsibility-access.ts:84`). A seat cannot edit the roster. 1.3 should keep that: edit controls
for admins only, and the read-only roster for everyone else. Do not widen it without Peter (§7, point 6).

**Recommended shape for 1.3 (no new routes, no schema):**

1. Lift the Board tab's body out of `MembersPage.vue` into a new component, e.g. `app/components/Members/BoardTerms.vue`
   (prop `orgId`). It holds the "As of" control, the in-office and past lists, Add, the row actions, Delete, the Add
   sheet and `MembersBoardTermSheets`, plus the data read. `MembersPage.vue` renders it in its Board tab. The tab
   count reads `activeBoardTerms.length`, so either emit the count or keep a small read in the page. Members keeps
   its link (plan §2.4).
2. `app/pages/[slug]/board.vue`: for an admin of the current domain (`useCurrentDomainAccess().isAdminOfCurrentDomain`),
   render `<MembersBoardTerms :org-id>` under the header. Everyone else gets today's `PagesBoardMembersSection`.
   Keep `nav-gate`. An admin passes it through `board-roster` [A, mod("board")] even when `show_board` is off, because
   entries tied on a path are any-of.
3. Setup's "Board & terms" (`board-terms`, path `/board`) and the setup checklist's "Board seated"
   (`setup-progress.ts:126`) already land on `/board`. Nothing to change in the registry. Check that the Setup
   layout's dock renders `/board` with its chrome (the page uses layout `auth`).
4. Tests: `tests/server/board-terms-routes.test.ts` covers the routes, which do not change. Add a component test for
   the lifted component's three actions if one does not exist for the Members Board tab.

**Do not touch** (glass plan, §7.1): `App/Rail.vue`, the top bar, `earnest-ui.css`, `rail.css`, `landing.css`, or the
menu/popover/dialog/**sheet** wrappers. 1.3 *uses* `AppBottomSheet` and `DropdownMenu*` as they are; it must not edit
them.

---

## 6. Walks owed (not settled by reading)

| # | Walk | Owner |
|---|---|---|
| W1 | In a community with `ai_director` off (1033 Lenox is the real case; **do not email anyone there**, so use a test org with the switch off if possible): as an admin, Convene shows, opens a room, and a second seat sees it under Live and joins | 1.2 |
| W2 | The same, as a seat who is not an admin | 1.2 |
| W3 | With the Director off, Draft is disabled, the sentence reads right, and the admin's link opens Setup › Features at the Assistant switches | 1.2 |
| W4 | With the Director on, nothing has regressed: Draft, steps, Record the minutes | 1.2 |
| W5 | What `useRoleContext().ai` carries for `director` (boolean or `{ allowed, why }`), to choose the Draft wording | 1.2 |
| W6 | `/board` as admin: Add, Change office and End term from the roster. The list refreshes and the members' view updates | 1.3 |
| W7 | `/board` as a seat and as an owner: read-only, unchanged | 1.3 |
| W8 | Setup › Board & terms in the Setup layout lands on the editable `/board`, and the Members › Board tab still works | 1.3 |
| W9 | Peter's own memberships: plan §1 says he is inactive in demo and a tenant in payments-test. Walk W1/W6 as an account that is an admin there, or note which org was used | 1.2, 1.3 |

---

## 7. Open points for Peter

Each has a recommendation; the conductor may proceed on the recommendation unless Peter says otherwise.

1. **Presentations on Meetings.** Today's admin Meetings page has a Presentations tab. The plan's tabs are Upcoming
   and Past and minutes only.
   *Recommendation:* keep **Presentations** as a third tab for whoever runs meetings (admin, manager with the area).
   Members reach decks from their meeting, as now. Decks are reused across meetings, so they need a list of their own.

2. **Where a seat starts and joins a meeting.** Seats cannot open `/admin/meetings`. Their Meetings page is the member
   `/meetings`.
   *Recommendation:* put Start meeting, Join and Plan with the assistant on the member `/meetings` page for seated
   board members (and on `/admin/meetings` for admins). Gate them by the same admin-or-seat check the session routes
   use. Do not open `/admin/meetings` to seats.

3. **New paths or existing paths.** §3 reuses existing routes with `?tab=`: `/admin/meetings` / `/meetings`, `/polls`,
   `/documents` / `/admin/documents`, `/board`. The URL then still says "polls" for Decisions, and "documents" for
   Library.
   *Recommendation:* reuse the existing routes in Phase 2. Every detail route (`/polls/:id`, `/documents/:id`,
   `/governing/*`) already lives under them, and new paths would double the redirect work for no gain a member can
   see. Revisit `/decisions` and `/library` only if Peter wants the URLs to match the names.

4. **Files tab for the Documents grant.** Plan §2.3 says Files is "for admins and whoever holds the Documents grant".
   Today Storage is admin only (`storage` [A, mod("files")], `/admin/files` uses the `admin` middleware, and no
   manager entry exists). Plan §2.5 says who may open what does not change.
   *Recommendation:* keep Files admin-only in 2.3, as today. Opening it to the grant is an access change that would
   also need the files API checked, so take it as a later item if Peter wants it.

5. **What a live room shows when the Director is off.** After 1.2, a room opened without the assistant has attendees
   and the activity line, but no slides or steps (they come from a plan).
   *Recommendation:* accept that for Phase 1 (it fixes the reported fault). In 2.5, a room opened from a meeting shows
   that meeting's agenda paper (`/api/org/meetings/[id]/papers/agenda`) as its slides when no plan is attached, so a
   meeting without the assistant still has something on the table.

6. **Who may edit the Roster.** The board-term routes are admin only (`requireResponsibilitiesAdmin`).
   *Recommendation:* keep it admin only in 1.3. A seat editing their own board is a governance call, and the routes'
   activity log and money-approval re-ask (`settleAfterBoardChange`) were built around admin edits.

7. **The Board Room decision records versus meeting minutes.** Two records come out of a meeting: the assistant's
   decision record (`hoa_director_minutes`) and the association's minutes (the meeting paper).
   *Recommendation:* keep both as they are in Phase 2. List a meeting's decision records on that meeting, beside its
   minutes. Do not merge them: the paper is the legal minutes, and the decision record is the tally of steps.

8. **Board hub's home.** The admin `board-hub` opens `/admin/boardroom` today.
   *Recommendation:* in 2.4, make `/board` the Board hub's path, with Roster as its first tab. The Board Room leaves
   the Board group entirely, because it becomes part of Meetings.
