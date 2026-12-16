# Plan: bring the new home's UX to the rest of the app

> **Status: complete (2026-12-12).** Waves 0 to 12 landed on local `main` (W12.4 skipped by the owner),
> walked at 375, 768, 1024 and 1440, and every gap the walks found is closed. The one check left is the
> owner's own real-device test. See "Plan complete" at the end of section 7.

_Drafted 2026-12-11 on local `main` at `aa891b35`, revised the same day at `6a052aba` after the owner's
decisions (below). Plan only; nothing here is built. The follow-on that `docs/plan-home-hybrid.md`
("Owner decisions (2026-12-11)", last bullet) asks for. Read with `docs/ux-standards.md` (the rules and
audits) and `docs/plan-calm-shell.md` (the shell, closed)._

**The idea in one line.** Every page is designed for the phone first and scales up: the home's look
and motion (springs, receding sheets, large titles, grouped inset lists, pressed states) go
everywhere; its gestures go only where the job is clearing small decisions; admins and managers get
phone versions of the things they do away from a desk (approve, reply, look up, send a notice, check
who paid), while the desk keeps everything it has; a short, explicit list of editors is "view and
approve on the phone, edit on a computer".

**Start with:** `Run wave 0 of docs/plan-ux-rollout.md. Read that file's "Owner decisions", sections 0, 2 and 4, and only the files wave 0 names; commit each step to local main, no push.`

---

## Owner decisions (2026-12-11)

These win over any earlier text in this plan that disagrees.

1. **Card stack beyond the home:** an opt-in `Review one by one` mode on **board approvals and tasks
   only**. Never on Requests or Members, and not on any admin or manager queue. (Settles the former
   D1 and removes its owner stop, formerly W3.2.)
2. **Records on a phone:** **full pages** with the push transition, as today's URLs. Desktop keeps the
   slide-over from a list. (Settles the former D2.)
3. **Admin and manager pages:** **phone-first redesigns**, not motion and headers only. Every admin and
   manager page is designed for 375 px first and keeps its desktop strengths (multi-column, slide-over
   records, tables, keyboard). Pages where a phone editor is not worth building are listed as explicit
   exceptions (section 2.8) for the owner to confirm. (Reverses the former D4 default; waves 5 to 12
   are new.)

4. **D7, the exception list:** accepted as section 2.8 lists it. Those pages are "view and approve on
   the phone, edit on a computer".
5. **D8, phone notices:** accepted. A separate plain `NoticeComposer` for phones; designed emails stay
   computer-only.

6. **D3, swipe verbs:** accepted as section 2.3 lists them, with its exclusions (never money, never
   Members or Units, never on desktop, every swipe also in the row's ⋯ menu).
7. **D5, profile and account:** yes, in the settings shape. W4.6 does not stop for the owner.
8. **Run:** waves 0 to 12 run back to back, each after the previous wave's check passes.
9. **D6, `Add to home` from hub charts:** skipped. W12.4 is not built; tiles are added only from the
   home's catalog.

No owner decisions remain open. Wave 0 landed on 2026-12-11 (run log, section 7).

---

## 0. What exists on `main` today

The home build (`docs/plan-home-hybrid.md` (f)) has landed through **step 17** (deletions,
`dcb09cf6`) plus the ambient background, back and switchable per account (`85b25cf5`), and fixes
after it (`28ab46a6` … `6a052aba`). A few fix commits may still land, and `useHomeTiles.ts` and its test
have uncommitted edits from that session; this plan touches neither.

| Primitive | Where | State | Reuse here |
|---|---|---|---|
| Spring solver, presets, `springEase`, `springLinear` | `core/shared/motion/spring.ts` | committed | W0.2 turns it into CSS tokens |
| Card swipe decisions, `rubberBand`, `peekPose`, edge dead zone | `core/shared/motion/kit-b.ts` | committed | review mode, swipe rows |
| Row swipe (`swipeIntent`, `swipeSettle`, `SWIPE_*`) + `useSwipeRow` | `kit-b.ts`, `core/app/composables/useSwipeRow.ts` | exists; **no user left** (`AcknowledgeRow` went in step 17; only `ui-kit.vue` shows it) | W0.3 gives it a component |
| `HomeCardStack` (generic, HOA-agnostic: `items`, `label`, `groupOf`, `leaves`; emits `do`/`later`/`undo`/`fan`) | `app/components/Home/CardStack.vue`, used by `Home/Page.vue` | committed | W0.1 moves it to `App/` |
| `NeedCard`, `CaughtUp`, `useNeeds`, `Page`, `NewMenu`, `WhatsNew`, ambient | `app/components/Home/`, composables | committed | home only |
| Verb sheets: `PaySheet`, `VoteSheet`, `SignSheet`, `ApproveSheet`, `WhoSheet` (who has not acknowledged or signed), `Rsvp`; verbs `useAcknowledge`, `useApprovalDecide` | `app/components/Home/`, composables | committed | waves 1, 3, 6 open them from list pages |
| `Home/TaskRow.vue` | still used by `/tasks` | kept by step 17 | W3.3 replaces it |
| Tiles: `Tile`, `TileRow`, `TileCatalogSheet`, `useHomeTiles` | `Home/`, composables | committed (`35fb0408`), edits in flight | home only; optional link W12.4 |
| `AppBottomSheet` with detents and **page recede on by default** (`recede: true`); off under reduced motion, the desktop dialog and `html.lite` | `app/components/App/BottomSheet.vue` | committed | already app-wide: 68 files use the sheet |
| `html.lite` low-end fallback | `core/shared/motion/lite.ts`, `core/app/plugins/lite.client.ts` | committed | every wave respects it |
| Tile lift and jiggle CSS | `core/app/assets/css/earnest-ui.css` | committed | home only |
| Large collapsing title (`6a052aba`: the bar's label now waits for the collapse) | `AppPageHeader` → `AppHeaderOutlet` | exists | every page on `AppPageHeader` already has it |
| Grouped inset lists | `AppGroupedList` / `AppGroupedRow` | exists, 14 files | the default phone list |
| Resource scaffold: search, one status filter, **phone filters body inline**, **`#bulk` slot with a checkbox column and a selected-count bar**, row opens the panel | `app/components/App/ResourceIndex.vue` (4 users), `AppResourceRecordPage` (2) | exists | wave 5 makes selection, filters and records phone-first |
| Tables with phone stacking (`stack`, `hideOnMobile` per column) | `AppDataTable` + `data-table-stack.ts`, 14 files | exists | W5.3 turns it into one phone-columns contract |
| Slide-over records | `AppSlideOverStack` + `panels/` (request, approval, task, charge, responsibility) | exists | desktop only for records (decision 2) |
| App-wide keys and the ⌘/ list | `AppKeyboardShortcuts`, `core/shared/shortcuts` | exists | W5.5 adds list keys |

---

## 1. Inventory of page types

172 route files under `app/pages/`: **128 inside a community** (`[slug]/`: 43 shared and resident, 67
admin, 18 manager) and **44 outside** (auth, `/ops` and billing, public and legal pages, org pickers,
account, legacy redirects, `ui-kit`). Of the 67 admin routes, **9 are redirects** (`admin/index`,
`announcements`, the four `admin/email/*`, `people`, `reporting`, `more`), so admins have 58 real
pages; all 18 manager routes are real, and 10 of them render the same page component as an admin route
(communications, meetings, pages, polls, presentations, receivables, spaces, QuickBooks). The 44
outside are out of scope except `account.vue` and `support/*`. Counts are by my reading of each
route's job (±2 per row).

| Type | Resident & shared | Admin | Manager | Total | Examples |
|---|---|---|---|---|---|
| **Home / hub / redirect** | 3 | 2 (+7 more redirects counted in their types) | 1 | **6** | `index`, `feed`, `manage/index` |
| **Lists** | 15 | 18 | 5 | **38** | `documents`, `polls`, `vendors`; `admin/members`, `units`, `users`, `teams`, `files`; `manage/directory` |
| **Records** | 12 | 5 | 1 | **18** | `requests/[id]`, `polls/[id]`; `admin/units/[id]`, `admin/requests/[id]`; `manage/inquiries/[id]` |
| **Queues** | 4 | 4 | 1 | **9** | `approvals`, `tasks`; `admin/approvals`, `admin/requests`, `admin/moderation`, `admin/leads`; `manage/inquiries` |
| **Forms and editors** | 4 | 8 | 5 | **17** | `request-join`; `communications/compose`, `pages/[page]`, `presentations/[id]`, `spaces/maps/[id]`, `meetings/minutes/[id]`, `polls/[id]` |
| **Settings** | 1 | 11 | 0 | **12** | `profile`; `admin/settings/*` (10), `site-preview` |
| **Money** | 4 | 10 | 2 | **16** | `payments`, `ledger`; `admin/payments`, `charges/[id]`, `expenses`, `receivables`, `bank`, `quickbooks` |
| **Messages** | 0 | 9 | 3 | **12** | `admin/channels`, `communications/*` (the Messages rail app) |

The biggest admin page components, which drive the cost: `EmailComposePage` 2,104 lines,
`MembersPage` 1,919, `StorageManagerPage` 1,093, `EmailDetailPage` 941, `MeetingsAdminPage` 939,
`UsersPage` 897, `DocumentsPage` 884, `SettingsPropertyManagementPage` 797, `admin/payments/index`
598, `UnitsPage` 553.

### Which home pattern applies, by type

| Type | Stack | Swipe rows | Sheets | Large title | Grouped inset list | Springs / recede | Tiles |
|---|---|---|---|---|---|---|---|
| Lists | **No** (scan, search, compare) | Only a reversible verb (messages read/mute). Never members, documents, vendors | Filter, sort, create, quick edit | Yes | **Yes** on phones | Yes | No |
| Records | No | No | The record's verbs | Yes | Fields as grouped rows on phones | Yes; push | No |
| Queues | **Board approvals and tasks only**, opt-in (decision 1) | Yes for instant reversible verbs and verbs that open a sheet | The decision | Yes | Yes | Yes | No |
| Forms and editors | No | No | Short forms yes; editors are pages, or exceptions (2.8) | Forms yes, editors no | Form sections on phones | Springs | No |
| Settings | No | No | Edit one field group | Yes | **Yes** | Springs | No |
| Money | No (board money approvals is a queue) | **Never** | Pay, record a payment, remind, approve | Yes | Yes on phones; tables at desk | Springs | No (Money keeps its stat cards at desk) |
| Messages | No | Channels: read, mute | Info, members, new channel | List yes, thread no | Channel list | Springs, push | No |

**Where a pattern would hurt** (so nobody "finishes the job" later):
- **A stack on Requests, Inquiries, Members or any admin queue** (decision 1). A request needs a
  written reply; a member is looked up, not cleared.
- **Swipe rows on any money row or on desktop.** Desktop rows show their ⋯ at rest (`hover-reveal`).
- **Tiles anywhere but the home.** One place for numbers you chose.
- **Collapsing titles in editors and threads.** They need the bar.
- **A phone editor for a designed artefact** (an email layout, a landing page, a space map, a slide
  deck): the exception list, 2.8.

---

## 2. The rules

These go into `docs/ux-standards.md` as a "Phone-first, gestures and motion" block in W0.6.

### 2.1 The stack
Opt-in `Review one by one` on board money approvals (`/approvals`) and my tasks (`/tasks`) only
(decision 1). The page's default is the list; leaving the mode returns to the same scroll. Every rule
in the home plan (b) holds: a button for every gesture, money and destructive verbs open a sheet,
instant verbs commit late with a 6 s Undo, 28 px edge dead zones, reduced motion swaps instantly.

### 2.2 Sheet versus page
- **Sheet** (`AppBottomSheet`; a centred dialog on desktop): a task under a minute that returns you
  where you were. Pay, vote, sign, RSVP, approve or decline, new request, assign, remind, record a
  payment, filter and sort, edit one group of fields, pick a person, audience or file. Medium detent
  for a choice or confirm, large for a form.
- **Page**: anything with a URL worth sharing or returning to, anything longer than a screen, every
  editor, every settings section. **On phones a record is always a page** (decision 2): a row that opens
  a slide-over at the desk navigates to the record's route below 768 px. Panels with no route of their
  own (approval, task) open as a sheet, since they are a verb, not a record.
- A sheet never opens a page beneath itself and may open one nested sheet (only the first recedes the
  page).

### 2.3 Swipe actions on rows
- Phone lists only, at most two actions per row, each **reversible and instant with Undo, or opening a
  sheet**: channel read/mute, task done, feed read; admin: profile-change **Approve** (instant, late
  commit, Undo) and **Decline** (sheet with reason), request **Assign** (sheet) and **Close** (instant,
  Undo; reopen exists), moderation **Hide** (instant, Undo), email draft **Delete** (Undo), scheduled email
  **Unschedule** (back to drafts).
- **Never** money (no Remind or Record on a swipe; they are sheets from the row's ⋯ or the record),
  never Members or Units, never on desktop. Every swipe action is also in the row's ⋯ menu.
- One component, `AppSwipeRow` (W0.3).

### 2.4 Tiles
Home only. Optional `Add to home` from a hub chart's ⋯ (W12.4, D6).

### 2.5 Large collapsing titles
Every page on `AppPageHeader` (the `page-h1` ratchet, 28 today, is the work list), except editors and
threads.

### 2.6 Springs
Motion reads tokens (`easing` ratchet 16). W0.2 adds `linear()` spring tokens from `spring.ts` and
points `--spring` / `--spring-out` at them under `@supports`. Transform and opacity only. Reduced
motion: instant. `html.lite`: springs stay, recede and jiggle go, bars solid.

### 2.7 Phone-first, desk-complete
A page is laid out for 375 px first, then gains columns. What the phone leads with is the page's most
likely phone job (per type, section 2.9). The desk **keeps**: tables with every column and sort,
two-pane list and slide-over, board (Kanban) views, drag and drop, checkbox bulk select, keyboard
shortcuts, charts. Nothing an admin does at a desk today goes away or moves behind a tap.

### 2.8 The exception list: view and approve on the phone, edit on a computer (D7)

Below 768 px these pages show a read-only view, the verbs that make sense away from a desk, and one
line "Edit this on a computer" with `Copy link`. No phone editor is built.

| Page (route) | On the phone | Why not a phone editor |
|---|---|---|
| Designed email (`EmailBuilderRoot` in `communications/compose`, admin and manager) | Preview, recipients, Send, Schedule, Unschedule. **Plain notices are phone-native** (W9.1, D8) | Block layout editing at 375 px is a desktop tool squeezed |
| Community page editor (`admin/pages/[page]`, `manage/pages/[page]`) | Preview, Publish / Unpublish | Block editor |
| Site and landing builder (`admin/settings/site`) | Preview, Publish | Block editor with a live canvas |
| Presentation editor (`admin/presentations/[id]`, `manage/presentations/[id]`) | Present, view | Slide canvas |
| Space map editor (`admin/spaces/maps/[id]`, `manage/spaces/maps/[id]`) | View the map | Drawing canvas; bookings themselves are phone-first (W11.5) |
| Decision and poll editor (`admin/polls/[id]`, `manage/polls/[id]`) | Results, Publish a prepared draft, Close, Extend | Ballot design, eligibility and rules are a long form |
| Minutes editor (`admin/meetings/minutes/[id]`) | Read, Approve minutes | Long rich-text document |
| Governing review, upload, audit (`governing/review/[document]`, `governing/upload`, `governing/audit`) | Read the flags and the summary | Side-by-side document review |
| Bank feed matching and bank settings (`admin/bank`, `admin/settings/bank`) | Balance, unmatched count | Two-sided matching table |
| QuickBooks (`admin/quickbooks`, `admin/settings/quickbooks`, `manage/quickbooks`) | Connection status, last sync, errors | Customer and account mapping tables |
| Funds settings and financial report builder (`admin/settings/funds`, `admin/financial-reports`) | Read the reports | Fund allocation and report setup |
| Member import (CSV) and bulk unit add (`Members/ImportSheet`, `units/BulkAddSheet`) | "Import from a computer" in ⋯ | Pasting a spreadsheet |
| Domains, data export and import, connections (`admin/settings/domains`, `data`, `connections`) | Status | DNS records and file handling |
| Responsibilities map (drag to assign, `Responsibilities/Map.vue`) | The list view assigns through a sheet | Drag canvas |
| Email templates and audience segments (edit) | Pick a template, use a segment | Template design, segment rules |
| Storage organisation (bulk move, categories manager) | Browse, upload one file, share | Tree editing |

### 2.9 Phone-first design, by admin and manager page type

| Type (pages) | The phone leads with | Wide table → phone list | Sheets and swipes | Bulk and filters on a phone | The desk keeps |
|---|---|---|---|---|---|
| **Queues** (`admin/requests`, `manage/inquiries`, `admin/approvals`, `admin/moderation`, `admin/leads`, `/approvals`) | What waits longest on **me**: a tab line of three (`Open · Mine · Waiting`, counts as plain numbers), sorted oldest past SLA first | Row = title, unit or person, age ("3 d"), status dot, assignee initials. Category, created date, channel, priority move into the record | Request: Assign (sheet), Close (Undo). Profile change: Approve (Undo), Decline (sheet). Moderation: Hide (Undo), Keep. Leads: none (call and email buttons in the record) | `Select` (header ⋯, or long press) enters selection; a bar above the tab bar carries ≤ 3 verbs (Assign, Close, Approve) and ⋯; `Done` leaves. One `Filter` button opens a medium sheet with filters **and sort**; applied filters show as removable chips under the search | List + slide-over side by side, the Requests board view and the drag-to-person strip, checkbox column, `j`/`k`/`Enter`/`x`/`/` keys (W5.5), `r` reply and `a` assign in a request (W7.5) |
| **Tables** (charges, schedules, activity, expenses, receivables tabs, email activity, AI spend, storage) | The filter the job needs (this period, unpaid, submitted) already applied | **Survive**: the identity (member, title), the amount right-aligned in tabular numerals, the status dot, and one meta line of at most two facts (due date, unit). **Move into the record**: category, method, fund, frequency, memo, created by, reference numbers, every Actions column | The row opens the record; actions live in the record and the row's ⋯ | Selection as queues; sort in the Filter sheet; pagination becomes "Show more" | Every column, sortable headers, column actions, checkbox bulk |
| **Records** (`units/[id]`, `requests/[id]`, `inquiries/[id]`, `teams/[id]`, `projects/[id]`, `responsibilities/[id]`, `charges/[id]`, a member) | Title, status word and **the one verb** pinned in a bar above the tab bar (Reply, Record payment, Mark done); people get Call · Text · Email buttons (`AppContactActions`) | Fields as grouped rows; long histories collapse to the latest three with "Show all" | Every edit is a sheet for its group; secondary verbs in ⋯ | — | Two columns (the record and a side column of facts), opened as a slide-over from the list |
| **Editors** | The exception list (2.8): view, preview, approve, publish | — | Publish, Close, Approve as sheets with a confirm | — | The full editor |
| **Money** (`admin/payments`, `receivables`, `expenses`, `ledger`, `financial-reports`, `ai-spend`) | **Who has paid this period**: one facts sentence ("31 of 40 households paid · $3,465 outstanding"), then the unpaid households first | As tables: household, amount, days late; method and charge breakdown move into the charge record | Remind (sheet: preview, recipient count, Send), Record a payment (`RecordPaymentSheet`), New expense with a receipt photo (sheet, camera input). **No money on a swipe** | Select unpaid households → `Remind selected` (sheet with the count and a confirm). Filters: period, status | `AppStatBand` stat cards, the income-vs-expenses chart (already in `AppPhoneFold` on phones), tables, ledgers, reports |
| **Settings** (`admin/settings/*`) | The settings hub as a grouped inset list (iOS Settings); a section page is grouped rows | — | A field group edits in a sheet; switches stay inline (`AppSwitch`, ticks on iPhone) | — | The same pages, wider; no second layout |
| **Member management** (`members`, `units`, `users`, `teams`, `manage/directory`, vendors) | **Look someone up**: a sticky search, then an A–Z grouped list (name, unit, residency word, status dot) | Members' five views become a tab line of two (`Members · Pending`) plus the Filter sheet (status, onboarding state, unlinked, sort); balance and board office move into the record | Add member / Invite (the split button, each a sheet), Resend an invitation (⋯), board terms (`BoardTermSheets`). No swipe | Selection for Invite selected and Resend selected. Import is an exception | The roster table, every view as today, checkbox bulk, Import |
| **Email composing** (`communications/*`, `manage/communications/*`) | **Send a notice**: `New notice` opens the phone composer (To, Subject, Body, attachment, Send now / Schedule / Save draft). The list leads with `Sent · Scheduled · Drafts` | Sent rows: subject, when, open rate as meta; recipients and bounces move into the email's page | Audience picker, schedule, preview and the send confirm (with the recipient count) are sheets; swipe Delete on drafts, Unschedule on scheduled | Filter by audience and date in the sheet | The designed-email builder, templates, audience segments, the activity table |

---

## 3. Per-role impact

| Role | Device | What changes for them | Waves |
|---|---|---|---|
| **Owner, tenant** | Mostly phone | Pay, request, vote, RSVP and acknowledge open the home's sheets from every page; grouped lists; messages with swipe; profile in the settings shape (D5) | 0 to 4 |
| **Board member** | Phone and laptop | Money approvals with `Review one by one`; ledger and financials readable on a phone; who-has-paid and member lookup when they also hold admin-like grants | 3, 6, 10 |
| **Team / committee** | Phone | Tasks: swipe to done and review mode; their delegated area pages follow the admin waves | 3, 11 |
| **Manager** | Desk, and the phone between buildings | Inquiries as a phone queue (reply, assign, close), the cross-community directory for lookups, notices from the phone, receivables (record a check). The desk keeps the list and slide-over, the board view, the keys | 5 to 10 |
| **Admin** (often a volunteer board officer, at work or at home) | Desk for setup; **phone for the day-to-day** | Approve, reply, look up, send a notice, check who paid, all from a phone; editors stay at the desk (2.8). The desk loses nothing (2.7) | 5 to 12 |
| **Operator (`/ops`)** | Desk | Out of scope | — |

---

## 4. The rollout

Each code step is **one commit** on local `main` (a wave check commits only the fixes it makes), no
push, tests green, never touching `app/components/ui`, never raising an audit baseline (lower it in the
same commit). Per the perf note: route-specific tests and `pnpm audit:all` per commit; full suite and
typecheck once per wave, in its check. Every page step walks its page at 375 and 1440 and runs
`pnpm check:phone` on it. "‖" = can run in a parallel session (disjoint files); no mark = after the step
above it.

**Order.** Waves 0 to 4 are residents (highest traffic). Waves 5 to 12 are admins and managers, ordered
by what they most plausibly do from a phone: approve (6), reply to a request (7), look up a member or
unit (8), send a notice (9), check who has paid (10), run the community (11), then settings and the
exceptions (12). After wave 0, the admin lane (5 onward) can run beside the resident lane; the file
overlaps are named on the steps that have them.

### Wave 0: shared foundations

| Step | What | Files | Tests | Lane |
|---|---|---|---|---|
| W0.1 | Move the generic stack to `App/` as `AppCardStack`; the home imports it; no behaviour change | `Home/CardStack.vue` → `App/CardStack.vue`, `Home/Page.vue`, `tests/components/home-card-stack.test.ts` → `app-card-stack.test.ts` | the moved test; `unresolved-components` | — |
| W0.2 | Spring tokens from `spring.ts` in `variables.css`; `--spring` / `--spring-out` point at them under `@supports`; a twin test | `core/app/assets/css/variables.css`, `core/shared/motion/index.ts` | `tests/shared/motion-tokens.test.ts`, `audit:easing` | ‖ |
| W0.3 | `AppSwipeRow`: leading or trailing actions (`{ label, icon, tone, run, undo?, opensSheet? }`, at most two, no `money` by type), the ⋯ twin, keyboard, edge dead zone, one delegated pointer listener per list | `app/components/App/SwipeRow.vue`, `useSwipeRow.ts`, `ui-kit.vue` | `tests/components/app-swipe-row.test.ts` | ‖ |
| W0.4 | `AppReviewMode`: the `Review one by one` button and the full-screen stack around `AppCardStack` | `app/components/App/ReviewMode.vue` | `tests/components/app-review-mode.test.ts` | after W0.1 |
| W0.5 | Recede sweep: the 68 `AppBottomSheet` users at 375; `:recede="false"` where a sheet opens from a slide-over, a dialog, a canvas or another sheet; fix cards inside sheets (`overlay-boxes`) | the offending users (expect ≤ 10) | `tests/components/BottomSheet-recede.test.ts` (nested case) | ‖ |
| W0.6 | Rules into `docs/ux-standards.md` (section 2, condensed, with the exception list) | docs | — | ‖ |
| W0.7 | Wave check | — | full suite, typecheck | last |

### Wave 1: resident money and requests

| Step | What | Files | Tests | Lane |
|---|---|---|---|---|
| W1.1 | `/payments`: balance in the header meta, `Pay` opens `HomePaySheet`; history grouped by month on phones | `app/pages/[slug]/payments/index.vue` | `tests/components/resident-payments.test.ts` | ‖ |
| W1.2 | `/payments/[id]`: receipt as grouped rows | `payments/[id].vue` | route test | after W1.1 |
| W1.3 | `/requests`: grouped rows with `AppStatusDot`; `New request` stays the large sheet | `requests/index.vue`, `app/components/requests/RequestList.vue` | `tests/components/request-list.test.ts` | ‖ |
| W1.4 | `/requests/[id]`: grouped fields, reply composer pinned with safe area, photos viewer sheet | `app/components/requests/RequestDetail.vue`, `requests/[id].vue` | `request-detail` test | after W1.3 |
| W1.5 | `/polls`, `/polls/[id]`: `Vote` opens `HomeVoteSheet` | `polls/index.vue`, `polls/[id].vue`, `app/components/decisions/DecisionCard.vue` | `polls` test | ‖ |
| W1.6 | `/meetings`: `RSVP` opens `HomeRsvp`; grouped by month | `app/components/pages/MeetingsPage.vue` | `meetings-page` test | ‖ |
| W1.7 | `/documents`: grouped list; pending acknowledgment or signature shows its verb | `MemberDocumentsPage.vue`, `documents/[id].vue` | `member-documents` test | ‖ |
| W1.8 | Wave check: owner and tenant walk at 375, reduced motion, keyboard at 1440 | — | full suite once | last |

### Wave 2: messages and the building feed (every role)

| Step | What | Files | Tests | Lane |
|---|---|---|---|---|
| W2.1 | Channel list on phones: grouped rows, `AppSwipeRow` (read, mute), push into the thread; desktop two-pane unchanged | `app/components/channels/ChannelsList.vue`, `ChannelsWorkspace.vue` | `channels-list` test | — |
| W2.2 | Thread: compact bar title, composer pinned, attachments and members as sheets (`ChannelMembersPanel` dialog → `AppBottomSheet`) | `ChannelThread.vue`, `ChannelEditor.vue`, `ChannelMembersPanel.vue` | `form-dialogs` stays 0 | after W2.1 |
| W2.3 | `/feed` (its own page since `ddb403f6`) and `announcements/email/[id]` | `app/components/feed/ActivityFeed.vue`, `FeedItem.vue`, `announcements/email/[id].vue` | `feed` test | ‖ |
| W2.4 | `support/*`: the thread rules | `app/components/Support/*`, `app/pages/support/*`, `[slug]/support/[id].vue` | route test | ‖ |
| W2.5 | Wave check | — | full suite once | last |

### Wave 3: board and team queues

| Step | What | Files | Tests | Lane |
|---|---|---|---|---|
| W3.1 | `/approvals` (board money approvals): list default; `Review one by one` with `useApprovalDecide` and `HomeApproveSheet`; Decline only inside the sheet | `app/pages/[slug]/approvals.vue` | `approvals-review` test (money never on a swipe) | ‖ |
| W3.2 | `/tasks`: `AppSwipeRow` (done, late commit, Undo) replaces `HomeTaskRow`; `Review one by one`; delete `Home/TaskRow.vue` | `tasks/index.vue`, `Home/TaskRow.vue` | `tasks` test (Undo makes no write) | ‖ |
| W3.3 | `/board`, `/ledger`, `/financials`: grouped roster, ledger and statements as phone lists (W5.3's contract if landed, else `stack`) | `board.vue`, `BoardMembersSection.vue`, `CommunityLedgerPage.vue`, `MemberFinancialsPage.vue` | `check:phone` | ‖ |
| W3.4 | Wave check, board and team personas at 375 | — | full suite once | last |

### Wave 4: the resident remainder (all ‖)

| Step | Pages |
|---|---|
| W4.1 | `ideas/index`, `ideas/[id]` |
| W4.2 | `projects/index`, `projects/[id]` |
| W4.3 | `vendors/index`, `responsibilities/index`, `security/index` |
| W4.4 | `rules/index`, `governing/index`, `governing/[document]`, `governing/overview`, `provisions/[id]`, `governing/search` |
| W4.5 | `spaces/index` (map full-bleed, list as a medium sheet) |
| W4.6 | **⏸ Owner, D5**, then `profile/index.vue` (583 lines) and `account.vue` in the settings shape |
| W4.7 | Wave check |

### Wave 5: admin phone foundations

| Step | What | Files | Tests | Lane |
|---|---|---|---|---|
| W5.1 | Phone selection: `Select` in the header ⋯ and long press enter it; `AppSelectionBar` above the tab bar (≤ 3 verbs + ⋯, count, `Done`); the desk's checkbox column unchanged | `app/components/App/ResourceIndex.vue`, new `App/SelectionBar.vue` | `tests/components/app-selection-bar.test.ts` (enter, act, Done, Esc, live region) | — |
| W5.2 | `AppFilterSheet`: ResourceIndex's inline phone filters move into a medium sheet with sort; applied filters as removable chips (`allow-pill: selected-filter chip`); the desk keeps its Filters control | `ResourceIndex.vue`, new `App/FilterSheet.vue` | `app-filter-sheet` test; `pill-budget`, `filter-pills` not up | after W5.1 |
| W5.3 | Phone columns contract: `AppDataTable` takes `phone: { primary, trailing, status, meta: [≤ 2] }`, replacing per-page `stack` and `hideOnMobile` (both still read for one wave); "Show more" for pagination on phones | `App/DataTable.vue`, `App/data-table-stack.ts` | `tests/shared/data-table-stack.test.ts` (table-tested resolution) | ‖ |
| W5.4 | Records on phones: `AppResourceRecordPage` gains the pinned verb bar and ⋯; `AppContactActions` (Call, Text, Email via `tel:`, `sms:`, `mailto:`); a panel row navigates to its record route below 768 px (approval and task panels open as sheets) | `App/ResourceRecordPage.vue`, new `App/ContactActions.vue`, `App/SlideOverStack.vue`, `app/components/panels/registry.ts` | `app-record-page` test; `slide-over-phone-route` test | ‖ |
| W5.5 | Desk list keys: `j`/`k` move, `Enter` open, `x` select, `/` search, `Esc` close, listed in the ⌘/ sheet | `ResourceIndex.vue`, `core/shared/shortcuts` | `tests/shared/shortcuts.test.ts` additions | after W5.2 |
| W5.6 | Wave check: the four primitives in `ui-kit.vue` at 375 and 1440, keyboard only, reduced motion | — | full suite once | last |

### Wave 6: approve

| Step | What | Files | Tests | Lane |
|---|---|---|---|---|
| W6.1 | `/approvals` for admins and managers with `money:read`: the desk becomes two-pane (list, detail with who signed); phone as W3.1 without the review mode for non-board roles | `approvals.vue` | `approvals` test (rule waits on me first) | after W3.1 |
| W6.2 | `admin/approvals` (profile changes): rows show who and what changed ("Mailing address → 12 Elm St"); swipe Approve (late commit, Undo), Decline (sheet, reason); `Approve selected`; the desk: table + diff panel | `app/pages/[slug]/admin/approvals/index.vue` | `profile-approvals` test (Undo inside the window writes nothing; bulk approve) | ‖ |
| W6.3 | `admin/moderation`: reported item preview in a sheet; swipe Hide (Undo), Keep | `app/components/moderation/ModerationQueue.vue`, `ideas/IdeaReportsSection.vue`, `admin/moderation/index.vue` | `moderation-queue` test | ‖ |
| W6.4 | Wave check: admin and board-seat personas, approve a payment and a profile change on a 375 phone | — | full suite once | last |

### Wave 7: reply to a request

| Step | What | Files | Tests | Lane |
|---|---|---|---|---|
| W7.1 | `admin/requests`: `Open · Mine · Waiting` tab line, oldest past SLA first; rows per 2.9; swipe Assign (person sheet, the existing Move-to picker) and Close (Undo); selection for Assign and Close; the board view and drag-to-person strip render at 1024 px and up only | `admin/requests/index.vue`, `RequestList.vue`, `RequestBoard.vue` | `admin-requests` test (board hidden < 1024, swipe twins) | after W1.3 |
| W7.2 | Staff side of `RequestDetail`: pinned Reply with an internal-note switch, status and assignee as sheets, photos | `RequestDetail.vue`, `admin/requests/[id].vue` | `request-detail-staff` test | after W1.4, W7.1 |
| W7.3 | `manage/inquiries`: the same list across communities (community as the meta line), violation create stays the sheet | `manage/inquiries/index.vue` | `manager-inquiries` test | after W7.1 |
| W7.4 | `manage/inquiries/[id]` on the staff `RequestDetail` | `manage/inquiries/[id].vue` | route test | after W7.2 |
| W7.5 | Desk keys in a request: `r` reply, `a` assign, `c` close; the slide-over's `RequestPanel` | `app/components/panels/RequestPanel.vue`, `core/shared/shortcuts` | shortcuts test | ‖ after W5.5 |
| W7.6 | Wave check: admin and manager at 375 and 1440 | — | full suite once | last |

### Wave 8: look up a member or unit

| Step | What | Files | Tests | Lane |
|---|---|---|---|---|
| W8.1 | Split `MembersPage.vue` (1,919 lines) into `Members/Roster.vue`, `Members/PendingInvites.vue`, `Members/RosterFilters.ts` (pure); **no visual change** | `app/components/pages/MembersPage.vue`, new `app/components/Members/*` | existing members tests; new `tests/shared/roster-filters.test.ts` | — |
| W8.2 | Members phone-first: sticky search, A–Z grouped list, `Members · Pending` + Filter sheet, Add / Invite sheets, selection for Invite / Resend selected, Import as an exception line; the desk keeps the table | `MembersPage.vue`, `Members/*` | `members-phone` test | after W8.1 |
| W8.3 | The member record on phones: `AppContactActions`, units, balance (`money:read`), open requests, board terms (`BoardTermSheets`), each group edited in a sheet | `Members/*`, the member panel | `member-record` test | after W8.2 |
| W8.4 | Units: `UnitsPage` A–Z list; `units/[id]` leads with residents and their contact buttons, balance, requests, vehicles and pets; `BulkAddSheet` an exception | `UnitsPage.vue`, `admin/units/[id].vue`, `app/components/units/*` | `units-phone` test | ‖ with W8.1 to W8.3 |
| W8.5 | `UsersPage` (accounts and join requests): join requests as a queue with Approve in a sheet (it grants access), link-account sheet | `UsersPage.vue` | `users-page` test | ‖ |
| W8.6 | `manage/directory`: cross-community lookup on the same list | `manage/directory/index.vue` | route test | ‖ |
| W8.7 | Wave check: look up a resident and call them from 375 | — | full suite once | last |

### Wave 9: send a notice

| Step | What | Files | Tests | Lane |
|---|---|---|---|---|
| W9.1 | `Communications/NoticeComposer.vue` (D8): To (audience sheet with the Audience presets), Subject, Body (`TiptapEditor`, plain marks), attachment, Send now / Schedule (sheet with `DateTimeInput`) / Save draft; the send confirm names the recipient count. Uses today's send and schedule routes. Desk: `New ▾ › Quick notice` | new `app/components/Communications/NoticeComposer.vue` | `notice-composer` test (confirm shows the count; schedule in the past refused) | — |
| W9.2 | `EmailComposePage` below 768 px: a designed (block) email shows preview, recipients, Send / Schedule and the exception line; a plain draft opens `NoticeComposer` | `EmailComposePage.vue` (a branch at the top, not a rewrite), `admin/communications/compose.vue`, `manage/communications/compose.vue` | `email-compose-phone` test | after W9.1 |
| W9.3 | `EmailPage`: `Sent · Scheduled · Drafts` as grouped rows with open rate; swipe Delete (drafts, Undo) and Unschedule | `EmailPage.vue` | `email-page` test | ‖ |
| W9.4 | `EmailDetailPage`, `EmailActivityPage`: a facts sentence (sent, opened, bounced), recipients grouped, "Resend to unopened" as a sheet with a confirm; the activity table on the W5.3 contract | `EmailDetailPage.vue`, `EmailActivityPage.vue` | `email-detail` test | ‖ |
| W9.5 | Templates and audience on phones: pick and use; editing is an exception | `EmailTemplatesPage.vue`, `admin/communications/audience/index.vue` | route test | ‖ |
| W9.6 | Wave check: send a test notice to a demo audience from 375 (demo data only) | — | full suite once | last |

### Wave 10: check who has paid

| Step | What | Files | Tests | Lane |
|---|---|---|---|---|
| W10.1 | `admin/payments` phone lead: the facts sentence for this period, unpaid households first; Remind (sheet) and `Remind selected`; Record a payment (`RecordPaymentSheet`); stat band and chart stay at the desk (chart already in `AppPhoneFold`); tables on the W5.3 contract | `app/pages/[slug]/admin/payments/index.vue` | `admin-payments-phone` test (no money verb on a swipe; Remind confirm shows the count) | — |
| W10.2 | `charges/[id]`: who paid, who has not, `ChargeCorrectionSheet` | `admin/payments/charges/[id].vue`, `Payment/ChargeCorrectionSheet.vue` | route test | after W10.1 |
| W10.3 | Receivables: the Receive tab phone-first (record a check, close a deposit); Payments, Deposits, Aging as phone lists; Statements read-only | `ReceivablesPage.vue`, `app/components/Receivables/*` | `receivables-phone` test | ‖ |
| W10.4 | Expenses: phone rows; `New expense` sheet with a receipt photo (`accept="image/*" capture`); row actions from the server's `row.actions` in the record and ⋯ | `admin/expenses/index.vue` | `expenses-phone` test | ‖ |
| W10.5 | Admin ledger, financial reports, AI spend: read on phones (builder an exception) | `CommunityLedgerPage.vue` (after W3.3), `FinancialReportsPage.vue`, `AdminAiSpendPage.vue` | `check:phone` | after W3.3 |
| W10.6 | Wave check: a board-treasurer persona checks who paid and records a check at 375 | — | full suite once | last |

### Wave 11: run the community

| Step | What | Files | Lane |
|---|---|---|---|
| W11.1 | `MeetingsAdminPage` (939): next meeting first (agenda, RSVP count, Send reminder sheet), New meeting sheet; minutes an exception | `MeetingsAdminPage.vue`, `admin/meetings/index.vue`, `manage/meetings/index.vue` | ‖ |
| W11.2 | Projects, `projects/[id]`, teams, `teams/[id]` (`TeamManager`): grouped lists, task swipe done (`AppSwipeRow`), board view at the desk | `admin/projects/*`, `admin/teams/*`, `app/components/teams/TeamManager.vue`, `app/components/projects/*` | ‖ after W4.2 |
| W11.3 | Responsibilities (list assigns through a sheet; map an exception), Boardroom, Activity | `admin/responsibilities/*`, `BoardroomPage.vue`, `AdminActivityPage.vue` | ‖ |
| W11.4 | Documents admin and files: browse, upload one file from the phone, share link; categories and bulk move exceptions | `DocumentsPage.vue`, `DocumentsUploadPage.vue`, `StorageManagerPage.vue` | ‖ |
| W11.5 | Spaces run (bookings), building access, vendors (`SettingsPropertyManagementPage`, 797), leads | `SpacesRunPage.vue`, `BuildingAccessPage.vue`, `SettingsPropertyManagementPage.vue`, `admin/leads.vue` | ‖ |
| W11.6 | Wave check | — | last |

### Wave 12: settings, the exceptions, and the close

| Step | What | Files | Lane |
|---|---|---|---|
| W12.1 | Settings hub and organization settings as grouped rows, field groups in sheets (`settings-boxes` 12 → lower) | `SettingsHubPage.vue`, `SettingsOrganizationPage.vue`, `admin/settings/index.vue` | ‖ |
| W12.2 | `AppDeskOnly`: the read-only phone shell with the page's away-from-desk verbs and "Edit this on a computer · Copy link"; applied to every page in 2.8 (about ten lines each) | new `App/DeskOnly.vue`, the 2.8 pages | ‖ |
| W12.3 | `page-h1` sweep of what is left, one commit per app | the remaining pages | ‖ per app |
| W12.4 | Optional (D6): `Add to home` in the hub glances' ⋯ | `Admin/MoneyGlance`, `RequestsGlance`, `PeopleGlance` | ‖ |
| W12.5 | Final check: full suite, typecheck, `audit:all`, `check:phone --role` for admin, manager, owner, tenant, board, team at 375/768/1024/1440, light and dark, reduced motion, `html.lite` forced; screenshots in the scratchpad; run log appended here | — | last |

### Parallel lanes, at a glance

- Wave 0: W0.2, W0.3, W0.5, W0.6 at once; W0.1 → W0.4.
- After wave 0, **two lanes**: residents (waves 1 to 4) and admin (wave 5, then 6 to 12). Cross-lane
  waits: W6.1 after W3.1 (`approvals.vue`), W7.1 after W1.3 and W7.2 after W1.4 (`RequestList`,
  `RequestDetail`), W10.5 after W3.3 (`CommunityLedgerPage`), W11.2 after W4.2 (projects).
- Inside waves: wave 1 runs five sessions; waves 4, 11 and 12 nearly all at once; waves 8 to 10 run as
  three side-by-side lanes once wave 5 lands (members, notices, money touch disjoint files).
- Two sessions never write the same file; `docs/ux-standards.md` belongs to W0.6; each step lowers only
  its own baselines, and a later commit rebases a number another lowered rather than raising it.

### Where the owner decides

| # | Decision | Default in this plan | When |
|---|---|---|---|
| ~~D1~~ | Stack beyond the home | **Decided:** board approvals and tasks only | — |
| ~~D2~~ | Phone records | **Decided:** pages | — |
| D3 | Swipe verbs (2.3: channels, tasks, feed; admin approve, decline, assign, close, hide, delete draft, unschedule) and no desktop swipe | As listed | Before wave 2 |
| ~~D4~~ | Admin and manager | **Decided:** phone-first redesigns | — |
| D5 | Profile and account in the settings shape | Yes | W4.6 |
| D6 | `Add to home` from hub charts | Skip unless asked | W12.4 |
| **D7** | **The exception list (2.8)**: which pages stay "view and approve on the phone, edit on a computer" | The sixteen rows of 2.8 | Before wave 5 (it shapes waves 9 to 12) |
| **D8** | **Phone notices**: a separate plain `NoticeComposer` (sends a plain, branded email; designed emails stay desk-only) | Yes | Before wave 9 |

---

## 5. Costs and risks

### The audit ratchets (`scripts/audit-all.ts`, 29 gates)

| Audit | Baseline | What this plan does to it |
|---|---|---|
| `pill-budget` | 112 | Status is `AppStatusDot`; applied-filter chips carry `allow-pill: selected-filter chip`; tab lines replace view pills. Should **fall**, mostly in waves 7 to 9 (Members, Requests, Communications were the heaviest pages in the calm-shell counts). |
| `filter-pills` | 4 | Filters move into `AppFilterSheet` (W5.2). Falls. |
| `raw-buttons` | 283 | Swipe actions, the selection bar and contact buttons are `AppButton`/`ActionButton`; one `allow-raw-button` reason decided in W0.3. Falls. |
| `overlay-boxes` | 20 | Content in the reused sheets is never `ios-card`; W0.5 checks. Falls. |
| `settings-boxes` | 12 | W4.6, W12.1. Falls. |
| `form-dialogs` | 0 (gate) | Every new form (notice, expense, record a payment, member edits) is in `AppBottomSheet`. Must stay 0; `EmailComposePage` has 4 `AppDialogContent` uses to watch in W9.2. |
| `glass-content` | 0 (gate) | The selection bar is chrome (`allow-glass-chrome` with its reason); rows and cards are content. |
| `card-anatomy` | 0 | Records use `AppGroupedRow`, not `CardHeader`/`CardFooter`. |
| `easing` | 16 | `linear()` tokens are not counted; no per-use `cubic-bezier` fallbacks. |
| `hover-reveal` | 0 (gate) | Desk row actions visible at rest. |
| `native-dialogs` | 0 (gate) | Every confirm (send, remind, approve all) is `useConfirm()` or a sheet. |
| `page-h1` | 28 | Falls each wave; W12.3 closes it. |
| `empty-states`, `type-scale`, `heading-labels` | 49, 271, 2 | Fall where pages are rewritten. |
| `unresolved-components` | 0 (gate) | W0.1's rename and W8.1's split update every tag in the same commit. |
| `color-literals`, `css-colors`, `contrast-pairs`, `raw-switches`, `materials` | 524, 172, 0, 0, 0 | New tones are theme tokens; switches stay `AppSwitch`. |

### Performance on low-end phones
- **Springs are free at run time** once they are CSS tokens; no `requestAnimationFrame` loops anywhere
  in this plan. Recede is already off under `html.lite`.
- **Long admin lists on phones** (a 400-household roster, a year of charges): grouped rows are plain
  DOM; swipe rows use one delegated listener; lists over ~150 rows render "Show more" in pages of 50
  rather than all at once (W5.3), since `AppDataTable` paginates at the desk but phone stacks today
  render every row given. No virtual scrolling library is added.
- **No new reads.** Phone layouts reuse each page's data; record pages on phones read what the
  slide-over reads. Directus reads serialise (~40 ms each); a step that adds a read says why. The
  facts sentence on Payments comes from the rows the page already loads.
- **Review mode** loads GSAP dynamically, as the home does. The standing cost is still
  `core/app/plugins/gsap.client.js` registering six plugins at boot on every page; lazy registration
  is a separate follow-up that would help every page here.
- **Camera input** (W10.4, W11.4) is a native file input; images are resized before upload only if
  the existing upload path already does (check in W10.4; do not add a client resizer in this plan).
- Measure: `pnpm check:phone` per page step; a 4× CPU-throttled walk of `/payments`, `/requests`,
  `admin/members` and `admin/payments` in their wave checks, comparing interaction latency before and after.

### Other risks
- **Size.** The admin half is larger than the resident half, and two pages (`MembersPage`,
  `EmailComposePage`) are each about 2,000 lines. W8.1 splits Members before redesigning it; W9.2
  branches Compose rather than rewriting it.
- **Two layouts per page drift apart.** Phone-first means one component that gains columns, not a
  phone page and a desk page. Where a page truly needs two layouts (Requests board), the desk-only part
  is a child component rendered at a width, never a copy of the list.
- **Desk regressions.** Each admin step's test covers the desk path (columns present, slide-over opens,
  keys work) as well as the phone; the wave check walks 1440 as well as 375.
- **Outward-facing sends from a phone** (notices, reminders, resend to unopened): every one ends in a
  confirm sheet that names the recipient count; no send is on a swipe; tests assert the confirm.
- **Inconsistency mid-rollout.** For a few weeks some pages will feel like the home and some will not;
  the order puts each role's most frequent phone jobs first.
- **Accessibility drift.** Every new primitive ships with keyboard and screen-reader tests; a page step
  that adds a gesture without its twin fails review.

---

## 6. Size

| Wave | Steps | New / changed code | Tests | Effort (agent sessions) |
|---|---|---|---|---|
| 0 Foundations | 7 | ≈ 550 new | ≈ 350 | medium, ~1 day |
| 1 Resident money & requests | 8 | ≈ 900 changed | ≈ 300 | medium, ~1 day |
| 2 Messages & feed | 5 | ≈ 500 changed | ≈ 150 | small-medium, ~½ day |
| 3 Board & team queues | 4 | ≈ 400 changed, ≈ 150 deleted | ≈ 200 | small-medium, ~½ day |
| 4 Resident remainder | 7 (1 owner stop) | ≈ 1,100 changed | ≈ 200 | medium, ~1 day |
| 5 Admin phone foundations | 6 | ≈ 650 new (selection bar, filter sheet, phone columns, record page, contact actions, keys) | ≈ 400 | medium, ~1 day |
| 6 Approve | 4 | ≈ 450 changed | ≈ 200 | small-medium, ~½ day |
| 7 Reply to a request | 6 | ≈ 700 changed | ≈ 250 | medium, ~1 day |
| 8 Look up a member or unit | 7 | ≈ 1,400 changed (Members split ≈ 600 of it) | ≈ 300 | medium-large, ~1½ days |
| 9 Send a notice | 6 | ≈ 450 new (composer) + ≈ 700 changed | ≈ 250 | medium, ~1 day |
| 10 Who has paid | 6 | ≈ 1,000 changed | ≈ 300 | medium, ~1 day |
| 11 Run the community | 6 | ≈ 1,500 changed | ≈ 250 | medium-large, ~1½ days |
| 12 Settings, exceptions, close | 5 | ≈ 150 new (`AppDeskOnly`) + ≈ 800 changed | ≈ 150 | medium, ~1 day |
| **Total** | **77 steps**: 64 code commits and 13 wave checks; W4.6 waits on D5 | ≈ 1,800 new + ≈ 9,000 changed, ≈ 150 deleted | ≈ 3,300 | **large, ~13 agent-days**; about 6 to 7 wall-clock days with the two lanes and the in-wave parallel sessions |

The risky parts are the primitives (waves 0 and 5) and the two 2,000-line pages (W8.2, W9.2).
Everything else is assembly. The plan can stop after any wave and leave the app better than before;
if it must be cut, stop after wave 10 (every frequent phone job for every role done) and leave waves 11
and 12 for later.

---

## 7. Run log

_Each wave appends: steps and commits, checks run and results, baselines moved, what is left._

### Wave 0 (2026-12-11)

**Landed** (local `main`, no push): W0.1 `f1b606e9` card stack → `App/CardStack.vue` (`AppCardStack`);
W0.2 `6cae6c4c` spring tokens (`--spring-smooth/-snappy/-lift` + `-ms`, `linear()` under `@supports`;
`--spring` → smooth, `--spring-out` → snappy); W0.6 `7a0b845c` rules in `docs/ux-standards.md`;
W0.4 `7f320831` `AppReviewMode`; W0.3 `c86c8fdd` `AppSwipeRow` + `AppSwipeList`; W0.5 `d955dbe9`
recede sweep; W0.7 this entry.

**Checks.** Per step: the step's tests and `audit:all` (all 29 green). Wave check: full suite 546 files /
9,234 tests pass, `nuxt typecheck` clean. Browser: the home after W0.1 as owner at 375 (stack, See all /
Fold, Pay sheet recedes) and admin at 1440 (stack, Later by key); W0.5 at 375 as listed below; the
`AppSwipeRow` ⋯ menu in `/ui-kit` at 375. Not walked: `AppReviewMode` in a page (no user until waves 3
and 6), swipe gestures by touch in a browser (unit tests only).

**Baselines.** `overlay-boxes` 20 → 18. No other moved (`raw-buttons` 267, `easing` 16 unchanged).

**Deviations.**
- W0.5: no per-sheet `:recede="false"` for slide-overs and dialogs. The same sheets (Record a payment, the
  responsibility forms, the request sheets, Create channel) open from a page and from a slide-over or the
  Channels layer, so `AppBottomSheet` now skips the recede when a visible `role=dialog`/`alertdialog`/
  `aria-modal` element sits outside `#__nuxt` (other bottom sheets excepted; the nested rule covers them).
  `:recede="false"` is set only over canvases: `PageBuilder/SettingsSheet`, `LandingBuilder/SiteSettingsPanel`,
  the map settings in `SpaceMapEditorPage`, and both sheets in `PresentationEditorPage`. Opened at 375:
  Record a payment over the charge slide-over and Create channel over Channels (no recede, focus held in
  the sheet while typing); New request on `/requests` (focused field), the home's Pay and Add a tile, the
  long Account sheet (body scrolls, window does not), all receding. Judged from code and unit tests only:
  nested sheets and a sheet over a reka dialog (no reachable flow opens either), and the canvas opt-outs.
- W0.3: the "≤ 2 actions" cap is enforced at run time (extras cut, dev warning); the type blocks only
  `money`. No `allow-raw-button` reason was needed, so section 5's line about one is moot.
- W0.4: the button shows from two items; an emptied stack stays open (shows `empty` or "All done") so the
  last Undo is in reach; z-index 65 (above slide-overs at 60, below sheets at 70 and toasts).

**For wave 1 and later.**
- `AppSwipeRow` API: `leading`/`trailing: SwipeAction[]` (`{ label, icon?, tone?: neutral|accent|danger,
  run, undo?, opensSheet? }`), `label`, `as`, `disabled`; emits `action(label, via)`; a `menu` slot for
  menu-only items (the money sheets). Wrap rows in `AppSwipeList`. The Undo toast is the caller's.
- `AppReviewMode`: `items`, `label`, `v-model:open`, the stack's props; slots `card`/`peek`/`row`/`empty({ close })`;
  re-emits `do`/`later`/`undo`. Its header repeats the stack's eyebrow label; a prop on `AppCardStack` to
  hide its own header would remove the repeat (not done, as nothing uses it yet).
- `--spring` now starts from zero velocity (a real spring), so every token surface eases in slightly
  softer than the old push curve; watch page pushes and panels in the wave walks.
- No owner decisions remain open (D3, D5, D6 settled as decisions 6, 7, 9 while wave 0 ran); waves run back to back (decision 8). Nothing blocks wave 1.


### Wave 1 (2026-12-11)

**Landed** (local `main`, no push): W1.1 `e390cc9d` `/payments` header Pay (opens `HomePaySheet` on the
charge due first), balance as the header's facts, statement behind ⋯, history by month on phones
(`PaymentHistoryMonths`, `groupByMonth` in `core/shared/month-groups.ts`); W1.2 `5e0dd690` a charge's
receipt, details, late fees and payments as grouped rows (new `AppGroupedField`, `AppGroupedList as`,
`chargeStatusTone`); W1.3 `b2773283` `RequestList` as one grouped list with a state dot
(`requestStateTone`), `New request` the header primary; W1.4 `6d871b1e` `RequestDetail` grouped details,
`CommentThread pinComposer`, description photos in `AppPhotoSheet`; W1.5 `a00f29ff` `Vote` on decision
cards and the decision header (`awaitsYourVote`); W1.6 `97ef39f2` meetings by month, RSVP opens the
home's "Are you coming?" sheet, the meeting itself a sheet; W1.7 `5700b56f` documents as grouped lists,
"Waiting on you" (`DocumentsWaitingOnYou`: Sign → `HomeSignSheet`, Acknowledge with 6 s Undo),
`documents/[id]` on `AppPageHeader`; W1.8 this entry.

**Checks.** Per step: the step's tests, `audit:all` (29 green) and `check:phone` on its pages. Wave check:
full suite 553 files / 9,257 tests pass, `nuxt typecheck` clean. `check:phone` (375, reduced motion) as
owner and as tenant on `/payments`, `/requests`, `/polls`, `/meetings`, `/documents`, a document: 12/12
pass; also a charge, a request and a decision as owner, `manage/inquiries` as manager and `admin/requests`
as admin after W1.3 (all pass). Browser at 375 as owner: every wave 1 page and its sheet (Pay, New
request, Vote, RSVP, the meeting, Sign, Acknowledge then Undo: no POST sent), the reply composer pinned
8 px above the tab bar over a long thread; as tenant: payments (no charges: funds lead), requests,
decisions, documents. At 1440 by keyboard as owner: Pay, Vote, RSVP and Sign open from Enter with focus
inside, Escape returns focus to Pay; the payments table shows and the month list hides; the composer is
static; as admin the decision's Edit / Close voting reach the header and `admin/requests` rows open the
slide-over by Enter.

**Not checked.** A real photo in a request description (the demo has none; unit tests cover the markup
and the sheet); a ballot's Vote (the demo's open decisions are polls); casting a vote, an RSVP, a
signature or a committed acknowledgment (left the demo data as it was); reduced motion beyond
`check:phone`'s reduce context (the pane cannot emulate it; wave 1 adds no motion but a guarded
`scrollIntoView`); the 4× CPU-throttled walk of `/payments` and `/requests` (section 5) was not run.

**Baselines.** `color-literals` 508 → 507, `type-scale` 254 → 252, `page-h1` 28 → 27. No other moved.

**Deviations.**
- W1.1: the balance moved from the `#meta` slot to the `facts` prop. `AppPageHeader` reads its slots
  once (`useSlots` in a computed), so a slot behind a `v-if` that turns true after data loads never
  reached the header in the workspace: the due-now line had not been showing. The same fix (slot always
  given, `v-if` inside) went into `/polls` (grant note) and `/polls/[id]` (manager actions).
- W1.2: `AppGroupedRow`, `AppFactsLine` and `AppSummaryStrip` passed the string `'NuxtLink'` to
  `<component :is>`, which renders an inert `<nuxtlink>` element; every grouped row or fact with `to` in
  the app was not a link. They `resolveComponent("NuxtLink")` now. The phone probe counts `.grouped-field`
  as a record row.
- W1.3: the dot follows the request's state, not its type colour. The two staff pages that share
  `RequestList` (`admin/requests`, `manage/inquiries`) lost only their `ios-card p-2` wrapper.
- W1.4: the work is in `RequestDetail` and `CommentThread`; `requests/[id].vue` is unchanged. Request
  photos are images inside the description (the editor inserts them inline), not `attachments`.
- W1.5: a ballot's `Vote` opens its page (cards) or brings the options into view (page header): the
  vote sheet is `PollsPollCard`, which votes polls in one tap and sends ballots to their page.
- W1.7: `hoa_documents` carries no acknowledgment or signature; those live on `hoa_forms` and
  announcements. The verbs sit in a "Waiting on you" group on Documents, which adds two GETs
  (`forms/mine`, `acknowledgments/mine`, one batched Directus request each, as the home makes).
  Document rows still download on tap.

**For wave 2 and later.**
- New shared pieces: `AppGroupedField` (label/value in `AppGroupedList as="dl"`), `AppPhotoSheet`
  (`photos: {src, alt}[]`, `v-model:open`, `v-model:index`), `groupByMonth`, `photosInHtml`,
  `CommentThread`'s `pinComposer` (sticky above the tab bar below 768 px), `chargeStatusTone`,
  `requestStateTone`, `awaitsYourVote`.
- Any page that gives `AppPageHeader` a slot behind a data-driven `v-if` has the read-once bug: give the
  slot always and put the `v-if` inside it, or use `primary` / `more` / `facts`.
- `RequestList` brings its own card: W7.1 should not wrap it again. `RequestDetail`'s staff field editor
  is an "Edit details" card under the grouped details; W7.2 owns its redesign.
- `decisions/ImageLightbox.vue` duplicates `AppPhotoSheet`; folding it in is a small cleanup for later.
- Nothing blocks wave 2.

### Wave 2 (2026-12-11)

**Landed** (local `main`, no push): W2.1 `37b80404` the Messages roster below 768 px as grouped inset
lists (Pinned, Channels and their folders, Private, Direct messages), each row a link into its thread
(`ChannelsChannelPhoneRow` on `AppSwipeRow`/`AppSwipeList`): swipe right Mark read (only while unread),
swipe left Mute / Unmute, both in the row's ⋯ with Move to folder for admins (menu only), both instant
with a 6 s Undo on the deferred queue (`useChannelQuickActions`); the two-pane roster keeps its compact
rows; W2.2 `49b0713e` the thread as a compact bar on phones (back, name, search, members, options at
44 px; description, Private pill and presence from 768 px), composer as the last row clear of the home
indicator with a 16 px field, members as an `AppBottomSheet`, image attachments in `AppPhotoSheet`;
W2.3 `909968b5` `/feed` comments in a large sheet on phones (inline at the desk), email cards link to
their web view, `announcements/email/[id]` gains a bar with the subject and Back; W2.4 `51e47530`
`/support`, `/support/new`, `/support/:id` on `AppPageHeader`, the reply pinned on phones, image
attachments in `AppPhotoSheet`; W2.5 this entry and the `AppBottomSheet` first-focus fix below.

**Checks.** Per step: the step's tests, `audit:all` (29 green) and `check:phone` on its pages. Wave
check: full suite 557 files / 9,279 tests pass, `nuxt typecheck` clean. `check:phone` (375, reduced
motion) as admin on `admin/channels`, a thread, `admin/communications/channels`, `/feed`, `/support`,
`/support/new`; as owner on `/feed`, `/support`, `/support/new`; as tenant on `/feed`: 10/10 pass.
Browser at 375 as admin: the roster's rows; a swipe on Board Room by synthetic touch pointer events
(open at −80 px showing Mute), Mute from the revealed button then Undo from the toast (no POST: the
write waits out the window); the ⋯ menu (Mute, Move to folder); a row pushes into its thread; the
thread's bar fits 375 (it ran off the right edge before); the members sheet recedes the page. As owner
at 375: `/feed` and a post's comments sheet; `/support` and `/support/new`. At 1440 by keyboard as
admin: Enter on a roster row opens the thread, the two-pane layout and compact rows unchanged, no back
button; members opens as a centred dialog with focus in its search field, Escape closes it and returns
focus to the trigger (after the fix below); a post's Comment opens the thread inline by Enter.

**Not checked.** Swipe by mouse drag: `AppSwipeRow` takes touch and pen only (W0.3), so the swipe was
driven by synthetic touch pointer events, not a real finger. Mark read in a browser (no channel in the
demo had unread messages; unit tests cover it, Undo included). A support thread (none in the demo, and
opening one messages HOA Connect; unit tests cover the header, the pinned reply and the photo sheet).
The email web view with a real email (the demo's only email is scheduled, and `/api/email/resolve`
answers 404 for unsent mail; unit tests cover the bar). The channels roster as a resident: owner and
tenant have no channel membership in the demo, so `channel-access` sends them home; as board, the
roster is empty with an "Unauthorized" toast from the realtime channel list (`useRealtimeSubscription`,
unchanged this wave). Reduced motion beyond `check:phone`'s reduce context. The 4× CPU-throttled walk.

**Baselines.** `raw-buttons` 267 → 265, `page-h1` 27 → 24. No other moved.

**Deviations.**
- W2.1: the mute flag rides the unread call the roster already makes (`muted: true` on a channel's
  entry; the server's cursor rows carried it), so no new reads. `useChannelUnread.markRead` no longer
  takes a muted channel's count off the total (it was never in it). Mark read waits out the Undo window
  because the read cursor only moves forward.
- W2.2: "attachments as sheets" is in `ChannelAttachments` (not in the plan's file list). The library
  picker (`StorageFilePickerDialog`, five users) stays a reka dialog.
- W2.3: section 2.3 allows a "feed read" swipe, but feed items have no per-reader read state; adding one
  is a schema change and W2.3's row does not ask for it, so the feed has no swipe.
- W2.4: the support thread keeps `AppPageHeader`'s collapsing title (section 2.5 excludes threads):
  `AppPageHeader` has no fixed compact mode, and a raw title would add to `page-h1`. `[slug]/support/[id]`
  is a redirect and is unchanged.
- W2.5 fix: `AppBottomSheet` focused the first matching field on open, and a switch's hidden native
  checkbox (tabindex −1) matched first, so focus stayed on the trigger and Escape (which answers only
  inside the sheet) did nothing: channel members at the desk. It now takes the first field a person can
  tab to, and falls back to the sheet itself. Any sheet with a switch before its first field had this.

**For wave 3 and later.**
- New shared pieces: `ChannelsChannelPhoneRow`, `useChannelQuickActions` (a template for any list's
  instant swipe verbs: overlay state held for the window, `createDeferredQueue`, flush on page hide),
  `useChannelUnread.setMuted` / `mutedFor`.
- `AppSwipeRow` rows that are links work: the swipe's click is swallowed, a tap navigates.
- W3.2 (`/tasks` done with Undo) can copy `useChannelQuickActions`' shape directly.
- The board persona's empty roster ("Unauthorized" from the realtime channel list) is worth a look
  before wave 3's board walk; it is not from wave 2.
- Nothing blocks wave 3.

### Wave 3 (2026-12-11)

**Before W3.1: the board's empty Messages list.** Not a permission bug and not the persona switch:
channels are membership-scoped (`scripts/restrict-channel-access.ts`) and board access is real
`hoa_channel_members` rows, made when a channel is created. A board member seated after the channels
existed was never enrolled; the back-fill route that does it (`/api/hoa/channels/backfill-board`) had no
caller. Fixed in `bd17c109`: `POST /api/org/board-terms` enrolls a published seat
(`enrollOrgChannelMembers`, shared with the back-fill route; four reads and one batched create on a
rare admin action; a failure keeps the seat). The demo was repaired by running the back-fill once (one
row: the board persona in Board Room). The "Unauthorized" wave 2 saw is the **Nuxt DevTools dock's own
badge** (`devframes-dock-embedded`, bottom left), dev-only chrome on every persona, not the app: every
app request on a fresh board page answers 200. No Directus change was needed.

**Landed** (local `main`, no push): `bd17c109` the board channel fix above; W3.1 `b4cf675d` `/approvals`:
the list stays the default, each approval waiting on you has one verb, Decide, opening the home's
`HomeApproveSheet` (Approve or Decline with a note; new `recordLink` prop hides its "full record" line
here); `Review one by one` (`FinanceApprovalsReview`) stacks those approvals with the home's cards
(`fromApprovals`, `HomeNeedCard`); a swipe, Enter or the card's verb only opens the sheet, the card
leaves once the sheet decides, Later moves it down with Undo; W3.2 `c52d5e42` `/tasks`: sections as
grouped swipe rows (`TasksTaskRow` on `AppSwipeRow`; `Home/TaskRow.vue` deleted): swipe right, the
check or ⋯ marks done (Not done on a done task), instant with a 6 s Undo, written late
(`useTaskQuickDone`); `Review one by one` over the open tasks (Mark done flies out, Later, ⌘Z);
W3.3 `b2671ece` `/board` roster as a grouped list below 768 px (Officers, Directors; the card grid from
768 px), `/ledger` (and `admin/ledger`) one grouped list per month with kind and "Board only" on the
meta line, `/financials` one grouped list per fiscal year; W3.4 this entry.

**Checks.** Per step: the step's tests (`channel-enrollment`, `board-terms-routes`, `approvals-review`,
`tasks`), `audit:all` (29 green) and `check:phone` on its pages. Wave check: full suite 560 files /
9,294 tests pass, `nuxt typecheck` clean. `check:phone` (375, reduced motion): `/approvals`, `/tasks`,
`/board`, `/ledger`, `/financials` as board; `/tasks`, `/board` as team; `/ledger`, `/financials` as
owner: all pass. Browser at 375 as board: Messages lists Board Room after the fix; `/approvals` review
mode open, the card's verb opens the decide sheet over the stack (no POST), Cancel, Later then Undo
from the toast; `/board`, `/ledger` (Details opens the fields), `/financials`. As team at 375: `/tasks`
swipe a task done by synthetic touch pointer events, Undo from the toast (no task write after 7 s);
review mode Mark done then ⌘Z (the card comes back, the toast is dismissed). At 1440 by keyboard as
board: Enter opens review with focus on the top card, Enter opens the sheet with focus in the note,
Escape closes the sheet back to the card, Escape closes the stack back to the button; the list's
Decide opens the sheet (as a centred dialog) and Escape returns focus to it. As team: a row's ⋯ by
Enter, Done, then Undo (no write).

**Not checked.** Approving or declining for real (left the demo's money approvals waiting; the sheet's
POST is the home's, unchanged); a task written after the window in the browser (unit tests cover it;
Undo kept the demo unchanged); a real finger swipe (synthetic touch events, as wave 2); reduced motion
beyond `check:phone`'s reduce context; the 4× CPU-throttled walk; `/board` with `showEmail` (no route
passes it).

**Baselines.** `raw-buttons` 265 → 263, `type-scale` 252 → 249. No other moved.

**Deviations.**
- Board channels: fixed in code with a test (`bd17c109`) before W3.1, as the brief asked.
- W3.1: the review stack is its own component (`Finance/ApprovalsReview.vue`), not only `approvals.vue`,
  so it can be tested without mounting the page. The page's prompt-based Approve / Reject per card is
  gone; Decline lives only in the sheet. Approvals' Later shows a toast with Undo (the home's plain
  Later does not).
- W3.2: the round check is the same late-commit verb as the swipe (not an immediate write), so every
  way of marking done has the one Undo. Flipping a task back inside the window cancels the write.
- W3.3: none of the three pages uses `AppDataTable`, so neither W5.3's contract nor `stack` applies;
  they are grouped lists. `board.vue` is unchanged (the roster is `BoardMembersSection`).

**For wave 4 and later.**
- New shared pieces: `useTaskQuickDone` (instant done with Undo, `undoLast` for a stack's ⌘Z, toast
  dismissed on undo), `FinanceApprovalsReview`, `TasksTaskRow`, `HomeApproveSheet`'s `recordLink`,
  `enrollOrgChannelMembers`.
- A `data-testid` passed to `AppReviewMode` is dropped: its button keeps `review-mode-open`.
- W6.1 builds on W3.1: the decide sheet and `FinanceApprovalsReview` are in place; for admins and
  managers without a board seat the review mode should not show (decision 1).
- After an instant verb moves a row to another section (task done), keyboard focus is not put back on
  a neighbour; the review stack's top card also loses focus after ⌘Z. Worth a shared fix in
  `AppSwipeRow` / `AppCardStack` later.
- Board members seated with a future start or as a draft are not enrolled until the back-fill runs;
  a daily job, or enrolling when a term starts, would close that.
- Nothing blocks wave 4.

### Wave 4 (2026-12-11)

**Landed** (local `main`, no push): W4.6 `b91b4304` `/profile` (My household) and `/account` in the
settings shape (D5): grouped inset rows each opening its sheet; household On file / Vehicles / Pets /
Leases / Email (the email preferences are a sheet, opened by `#email` too); account's three tabs gone
(identity row → Profile sheet, Sign-in and security, Notifications, Push, Email digest, Appearance,
Language and time zone, About); `AppGroupedRow` gains `button`, `icon`, `accent` and `#trailing`;
W4.2 `37ef14d1` `/projects` grouped by status with a dot and "Target … · Overdue", the record's fields
as grouped rows and its timeline collapsed to three; W4.3 `1774cffb` `/vendors` grouped by category with
Call · Text · Email · Website, Building access (`/security`, `/manage/security`) Connections in ⋯ and
status dots; W4.1 `7d2aeda9` `/ideas` grouped rows with a trailing support heart, one Filter sheet with
chips, `/ideas/[id]` Support the primary and the board's verbs in ⋯, fields grouped, history three with
Show all, pinned reply, `AppPhotoSheet`; W4.5 `afad1c24` `/spaces` map full-bleed down to the tab bar,
"Your spaces · N" opens a medium sheet (`SpacesMySpacesList`), tap a space to open its row, Show to
switch maps; W4.4 `5add15d8` rules and the governing reading pages on the calm header, grouped lists
and fields, a document's contents as a sheet below `lg`, a rule in a sheet, Filter sheet + chips on
rules and search; W4.7 this entry. W4.1 to W4.5 were built by parallel subagents on disjoint files;
the lead reviewed, measured baselines against `HEAD` in a scratch worktree, walked and committed each.

**Checks.** Per step: the step's tests (`settings-shape`, `resident-projects`, `resident-directory`,
`ideas-phone` plus the idea suites, `my-spaces-list`, `governing-reading`), `audit:all` (29 green at
each commit) and `check:phone` on its pages. Wave check: full suite 566 files / 9,322 tests pass,
`nuxt typecheck` clean. `check:phone` (375, reduced motion) as owner, tenant and board on `/ideas`,
`/projects`, `/vendors`, `/responsibilities`, `/rules`, `/governing`, `/governing/overview`,
`/governing/search?q=vote`, `/spaces`, `/profile`, `/account`: 33/33 pass; as admin `/security`,
`/manage/security`; `--deep` as owner an idea and a project record: all pass. Browser at 375 as owner:
`/profile` rows and the Email sheet from `#email`, `/account` rows and the Notifications sheet, `/projects`,
`/ideas` (Your ideas, the board, support hearts, Filter), `/spaces` (full-bleed map, the sheet);
as tenant: `/profile` (no Leases, as before), `/spaces` (3 spaces). At 1440 by keyboard as owner on
`/account`: Enter on Email digest opens the centred sheet with focus inside it, Escape closes it and
returns focus to the row; `/spaces` (list beside the sticky map) and `/ideas` (cards and selects kept).

**Not checked.** A governing document, a provision or a rule with data (the demo org has none; those
pages were reached only empty or as "not found"; unit tests cover the new pieces); submitting any
household change, removal, avatar upload or preference save (left the demo data as it was: nothing was
written this wave); a real finger on the spaces map; reduced motion beyond `check:phone`'s reduce
context; the 4× CPU-throttled walk; `/ideas/[id]` and `/projects/[id]` by keyboard at the desk.

**Baselines.** `type-scale` 249 → 236, `color-literals` 507 → 495, `page-h1` 24 → 22, `raw-buttons`
263 → 259, `empty-states` 46 → 43, `pill-budget` 111 → 109, `heading-labels` 2 → 0, `css-colors`
164 → 163.

**Deviations.**
- W4.5: the brief said "keep booking working"; `/spaces` has no booking (none anywhere in spaces), so
  none was added. The desk shows one map at a time with a switcher instead of every map stacked.
  `AppBottomSheet` has no peek detent, so a floating button opens the list.
- W4.6: on `/account` the Language and time zone sheet's Save still saves only the notification
  preferences: locale and timezone were never persisted (pre-existing). A pet row opens its fields and
  Request removal (pets had no edit before); a vehicle with a change waiting opens what is on file and
  removal (Edit was disabled before). `ProfileEmailPreferences` is now a sheet body with no card.
- W4.4: a rule's text opens in a sheet instead of expanding in place. Search's hydration mismatch
  (server spinner vs client "No provisions match") and a bare prompt that failed `check:phone` are fixed.
- W4.3: `/responsibilities` unchanged: `AppResourceIndex` already folds filters on phones and its rows
  carry no contact details. No `AppContactActions` exists; vendors use plain `AppButton` links.
- W4.2: "latest three" on a project's timeline is the last completed step and the two after it (the
  timeline is a planned sequence). List rows drop the description excerpt.
- W4.1: disabled status moves are left out of the idea's ⋯ (a menu item cannot be disabled); the
  board panel's hint says when they open. `IdeaCard` (page builder) and `IdeaReportsSection` untouched.

**For wave 5 and later.**
- New shared pieces: `AppGroupedRow` `button` / `icon` / `accent` / `#trailing` (a settings row that
  opens a sheet, an "Add …" row) — W12's settings hub can use it directly; `GoverningContentsSheet`,
  `GoverningFilterChips`, `IdeasIdeaFilters` (a Filter sheet + chips pattern W5's queue filters can
  follow), `SpacesMySpacesList`, `core/shared/projects/resident-view.ts`, `IDEA_STATUS_TONE`.
- A contact-verbs component (`AppContactActions`, named in 2.9 Records) still does not exist; vendors
  built the verbs inline. W8 (look up a member) should make it and fold vendors in.
- `AppBottomSheet`'s first focus lands on the dialog itself in a sheet whose first control is an
  `AppSwitch` (Email digest): Escape works, but the switch is not focused. Worth a look with the W2.5 fix.
- The account page's locale and timezone have no store; persisting them is a small follow-up.
- Nothing blocks wave 5.

### Wave 5 (2026-12-11)

**Landed** (local `main`, no push): W5.1 `534ee7c1` phone selection (`AppSelectionBar`,
`SelectionAction`, `useLongPress`, `AppResourceIndex` `bulkActions`); W5.2 `225c401b` `AppFilterSheet`
(filters, sort and chips on phones; `AppDataTable` `v-model:sort`; `useResource` `resetFilter`);
W5.3 `07996d4c` the `AppDataTable` `phone` contract and "Show more"; W5.4 `abc575e3` records on phones
(phone routing and verb sheets in `AppSlideOverStack`, `phoneDestination`, the shell's `verb` / `more`,
`AppRecordVerbBar`, `AppContactActions`; vendors folded in); W5.5 `b8cbbd25` desk list keys
(`LIST_KEYS`, `stepRow`, `claim` on shortcut rows); W5.6 this entry, with the fixes below.

**Checks.** Per step: the step's tests (`app-selection-bar`, `app-filter-sheet`, `data-table-stack`,
`app-record-page`, `slide-over-phone-route`, `resident-directory`, `shortcuts`) and `audit:all` (29
green at each commit). Wave check: full suite 570 files / 9,377 tests pass and `nuxt typecheck` clean;
after the W5.6 fixes, the component and shortcut suites (41 files / 282 tests) and typecheck again,
clean. `check:phone` (375, reduced motion) as admin on `/admin/payments`, a charge record,
`/admin/responsibilities`, `/vendors`: all pass (`/ui-kit` has no record rows, so the probe's
first-row check does not apply). Browser, `/ui-kit` at 375: Select then rows toggle (`aria-pressed`,
a check), the bar announces "2 members selected", Message confirms "Message: 3 members?" (at the desk;
Cancel, nothing sent), the Filter sheet (status, balance, sort; Owners as a chip, the chip removes it,
Member descending reorders), the phone row (name and balance over unit and type) with "Show 1 more",
Call · Text · Email, the pinned verb bar; at 1440 the checkbox column and inline bulk bar, the inline
segmented control and select, every column, the bar and phone cell hidden. Keyboard only at 375:
Select by Enter lands on the first row, Space toggles, Escape leaves (focus stays on the row), Done by
Enter returns focus to Select; Filter by Enter opens the sheet with focus inside, Escape returns focus
to Filter. Admin `/admin/payments` (Charges) at 375: the Filter sheet, a row opens
`/admin/payments/charges/:id` (no slide-over drawn) with Mark Paid pinned, Back returns to the list; at
1440 by keyboard: j j j k lands on row two, Enter opens the docked inspector with Mark Paid in its
header, j re-points it to the next charge, Escape closes it, `/` focuses the search and j / k type into
it, ⌘/ lists Search the List, Next Row, Previous Row, Open Row, Close Record. `/admin/responsibilities`
at 1440: j moves. As team at 375: a task opens as a bottom sheet (rounded, from the bottom), Escape
closes it (nothing written).

**Not checked.** A real finger long press (`useLongPress` is unit-tested; the browser walk entered
selection by Select); an approval panel as a sheet (no route in the demo opens `?slide=approval:`; it
shares the task's code path and test); reduced motion beyond `check:phone`'s reduce context (the pane
cannot emulate it; the new motion is the sheet's rise, which falls back to the stack's opacity-only
path); the keys on `/ui-kit` (the kit has `layout: false`, so the app's shortcut listener is not
installed there; checked on two real pages instead); the 4× CPU-throttled walk; Mark Paid itself
(nothing recorded; the demo data is unchanged this wave).

**Baselines.** `pill-budget` 109 → 108. No other moved.

**Deviations.**
- No admin list page uses `AppResourceIndex` with selection yet (its users are admin payments, both
  responsibilities pages and the kit); members and requests are bespoke pages, so the wave check's
  "real page" was admin payments and responsibilities. Waves 6 to 12 adopt the primitives page by page.
- W5.1: verbs are data (`bulkActions`), drawn on both the phone bar and the desk bar; `#bulk` stays as
  desk-only markup. Selection made on a phone carries over if the window widens (one selection).
- W5.2: Clear Filters leaves the search alone. The chip for a filter reads `filterLabels[name](value)`,
  else "name: value". Sort choices come from the sortable columns ("Due, ascending").
- W5.3: the plan named `tests/shared/data-table-stack.test.ts`; the resolver's tests already lived in
  `tests/components/data-table-stack.test.ts`, so the phone cases joined them. `AppResourceIndex`'s width
  flag is `compact` now (a local `phone` shadowed the new prop).
- W5.4: the verb bar is drawn by `AppSlideOverShell` (the verbs belong to the panel), not by
  `AppResourceRecordPage`. The shell's page mode now always gives `AppPageHeader` its `#actions` (the
  read-once bug hid a record page's data-driven actions). Request panels stay panels on phones: their
  route depends on the viewer (`/requests/:id` or `/admin/requests/:id`); W7 should add `page` for them.
- W5.5: a shortcut row may carry `claim(e)` (in `useShortcuts`), so Enter, x and Escape stay listed in
  ⌘/ but leave a press they have no use for to the browser. With two lists on a page the one holding
  focus owns the keys.
- W5.6 fixes: focus follows selection by keyboard (Select → first row; Done → Select); the focus owner
  rule above; a "Record on a phone" section in the kit.

**The APIs, for waves 6 to 12.**
- `AppResourceIndex` new props: `bulkActions?: SelectionAction[]` (turns on selection: desk checkbox
  column and bulk bar; phone Select in the header ⋯, or a toolbar button without `title`, long press,
  `AppSelectionBar`); `filterLabels?: Record<filter, (value) => string | undefined>` (chip words);
  `phone?: DataTablePhone`, `phonePageSize?: number` (passed to the table). Desk keys come free.
- `SelectionAction` (`App/selection.ts`): `{ label, icon?, run(), danger?, outward?, confirm?(count) =>
  ConfirmOptions, testid? }`. `outward: true` for anything that sends or touches money: always confirmed,
  default title "Label: 3 households?". Helpers `selectionConfirm`, `splitSelectionActions`, `countLabel`.
- `AppSelectionBar`: props `count`, `noun {one, other}`, `actions` (≤ 3 shown, rest in ⋯), `more?:
  HeaderMoreItem[]`; emits `done` (also Escape) and `action(label)`. For a bespoke list (requests, members)
  use it directly with the page's own selection and `useLongPress`.
- `useLongPress(onPress(el), { match(target) => el | null, enabled?(), ms? = 500, slop? = 10 })` returns
  `onPointerdown/-move/-up/-cancel`, `onClickCapture`, `onContextmenu`; touch and pen only.
- `AppFilterSheet`: props `chips: { key, label }[]`, `title?`, `sortItems?: { value, label }[]` (first is
  the default); `v-model:open`, `v-model:sort`; emits `remove(key)`, `clear`; default slot = the fields.
  Medium sheet; chips render after the button (allow-pill). A bespoke page's Filter + chips should use it
  (Ideas' `IdeasIdeaFilters` and `GoverningFilterChips` predate it and could fold in).
- `AppDataTable` new: `phone?: { primary, trailing?, status?, meta?: [≤ 2] }` (below 640 px the row is
  primary + trailing, then status · two facts, through the same `#cell-<key>` slots; every other column
  belongs in the record); `phonePageSize?` ("Show N more" on phones); `v-model:sort` (`DataTableSort
  { key, dir }`); `rowSelected?(row)` (phone selection state). `stack` and `hideOnMobile` are still read
  this wave only: wave 6 onward gives `phone` instead, and the last of them goes in W12.
- `AppSlideOverShell` new: `verb?: RecordVerb` (`{ label, icon?, onSelect, disabled?, busy?, testid? }`)
  and `more?: HeaderMoreItem[]`. Slide-over: first in the header's actions. Page: in the header at the
  desk, pinned above the tab bar below 768 px (`AppRecordVerbBar`, usable on its own).
- Panel registry: `sheet: true` for a verb panel with no route (a bottom sheet below 768 px); a panel with
  `page` navigates there below 768 px (`phoneDestination(type, id, depth)`); depth 2 stays a panel.
- `AppContactActions`: props `name?`, `phone?`, `email?`; `#after` slot for a further verb (Website).
  Pure `contactLinks`, `dialable` in `App/contact-actions.ts`. W8 uses it on member and unit records.
- Keys: `LIST_KEYS` and `stepRow` in `core/shared/shortcuts.ts`; a `Shortcut` may have `claim(e)`. W7.5's
  `r` reply and `a` assign register the same way with `useShortcuts` (bare keys, `inFields` false).

**For wave 6 and later.**
- Requests (W7) and members (W8) are bespoke lists: they get `AppSelectionBar`, `AppFilterSheet` and
  `useLongPress` directly, or move onto `AppResourceIndex` if their views fit it.
- Give the request panel a `page` once W7 settles the staff route, so a phone opens it as a page.
- Entering selection from a header ⋯ menu item: the menu returns focus to its trigger after the item
  runs, so the first-row focus may be undone there; the toolbar Select is fine. Worth a check when the
  first titled index adopts selection.
- Nothing blocks wave 6.

### Wave 6 (2026-12-11)

**Landed** (local `main`, no push): W6.1 `aacbfdcf` `/approvals` ordered by the rule (waiting on me first,
then on others, oldest first; closed last, `orderApprovals` in `core/shared/money/approval-order.ts`);
from 1024 px two panes, the list (`AppGroupedRow`s with kind, "Needs you" or progress, age) beside the
open approval with its rule, who it waits on and who has decided (`FinanceApprovalBody`, shared with the
phone card); j / k move, Enter opens the decide sheet; `Review one by one` only for a board seat (the
list route returns `boardSeat` from the seats it already reads); W6.2 `8d08f4c9` `admin/approvals`:
rows say who and what changed (`profile-change-summary.ts`), oldest first; phones swipe right Approve
(late commit, 6 s Undo, `useProfileChangeDecide`) and left Decline (sheet with the reason), both in ⋯,
a tap opens the change in a sheet, Select or a long press → `AppSelectionBar` with Approve Selected
(confirm names the count); the desk is `AppDataTable` with a checkbox column, a bulk bar and the
before → after panel (`AdminProfileChangeDiff`), j / k / x; W6.3 `a032fa98` `admin/moderation` as
grouped swipe rows (`ModerationReportRow`) with a preview sheet; comments swipe Hide and Keep, instant
with Undo (`useModerationQuickActions` in `app/components/moderation/quick-actions.ts`); the desk keeps
its buttons; W6.4 this entry and the `check:phone` fix below. W6.3 was built by a subagent beside W6.2
(disjoint files); the lead reviewed, walked and committed it.

**Checks.** Per step: the step's tests (`approval-order`, `money-approvals`, `approvals-review`,
`profile-approvals`, the change-request server suites, `moderation-queue`, `ideas-phone`,
`app-swipe-row`), `audit:all` (29 green at each commit) and `check:phone` on its pages. Wave check:
full suite 587 files / 9,604 tests pass, `nuxt typecheck` clean. `check:phone` (375, reduced motion):
`/approvals` as admin, board and manager; `admin/approvals` and `admin/moderation` as admin: all pass
(after the fix below). Browser at 375 as board: `/approvals` shows `Review one by one` and Decide;
decided the $650.00 Bright Nights lobby lighting spend for real (Approve in the sheet; the card lost
Decide, the row now reads "1 of 2 approvals"). As admin at 375: `/approvals` has no review button and
no Decide (admin cannot decide money); `admin/approvals` approved Phone → 555-0142 for real from the
change's sheet (POST after the window, row gone); swiped Phone → 555-0177 right by synthetic touch
pointer events, then Undo from the toast: the row came back and no decide POST was sent in 7.5 s;
Select from the header ⋯, two rows toggled, "2 changes selected", Approve Selected confirms "Approve
2 changes?" (Cancel); `admin/moderation` rows and the idea's preview sheet. At 1440 by keyboard: as
board on `/approvals` j then Enter opens the decide sheet with focus in the note, Escape closes it back
to the row; as admin on `/approvals` j j lands on row two of the list (after a fix in W6.1: the first j
skipped the top row); `admin/approvals` j j x selects row two and shows the bulk bar with its
before → after beside it; `admin/moderation` Enter on a row opens the preview dialog, Escape returns
focus to the row, Keep and Hide idea are buttons in the tab order.

**Demo data changed.** As owner (via `POST /api/org/change-requests`, so reviewers got the usual
in-app notice): three profile changes for Owen Owner: phone 555-0142, mailing address 12 Elm St ·
Portland, OR 97201, phone 555-0177. As admin: approved phone 555-0142 (Owen Owner's phone on file is now
555-0142; he got the "Change approved" notice). Still pending: the mailing address and phone 555-0177.
As board: approved the $650.00 Bright Nights Co. lobby holiday lighting spend (1 of 2; it still waits
on Ava Bennett). Nothing else was written: every Undo and Cancel above sent nothing. Demo guardrails
send no real email.

**Not checked.** Declining for real (the Decline sheet was opened, not sent); Approve Selected
confirmed for real; a moderation Hide or Keep for real (the demo has no reported comment, only one
reported idea, left as it was); a lease approval (it invites a tenant); a real finger swipe or long
press (synthetic touch, as waves 2 and 3); reduced motion beyond `check:phone`'s reduce context; the 4×
CPU-throttled walk; manager at 1440.

**Baselines.** `color-literals` 495 → 489, `type-scale` 236 → 234, `page-h1` 22 → 21, `raw-buttons`
259 → 258, `filter-pills` 4 → 3. The payments-easy merge (`59553889`, landed between W6.1 and W6.2)
freed further counts (color-literals, page-h1, settings-boxes, pill-budget); those baselines were left
for that work to lower.

**Deviations.**
- W6.1: the plan's "approvals test" is `tests/shared/approval-order.test.ts` plus a `boardSeat`
  assertion in `tests/server/money-approvals.test.ts`. The two panes start at 1024 px; 768 to 1023
  keep the cards. W6.4 fix: each phone card carries `data-record-row`; once an approval had a decision,
  `check:phone` took the "who has decided" list item inside a card for the first row and failed.
- W6.2: Approve Selected writes after its confirm, not after an Undo window (the confirm is the
  guard, as for every bulk verb). The pending list's member relation also returns phone and mailing
  address (same read) for "On file"; vehicles, pets and leases show what is asked only (their rows
  would be extra reads). Dates sort on the client (oldest first) over the server's newest-first read.
- W6.3: reported ideas' Hide and Keep open the existing reason and dismiss prompts (the author is told
  the reason; there is no undismiss endpoint), so on ideas both swipes open sheets (2.3 allows it).
  The desk's Dismiss is now Keep. The idea link moved into the preview.

**For wave 7 and later.**
- New shared pieces: `orderApprovals` / `approvalAge` (queue age "3 d"), `FinanceApprovalBody`,
  `useProfileChangeDecide` (late approve, sheet decline, bulk), `AdminProfileChangeDiff`,
  `ModerationReportRow`, `useModerationQuickActions`. W7.1's Close (Undo) can copy
  `useProfileChangeDecide`'s shape; its tab-line age can use `approvalAge`.
- A bespoke list with selection now exists (`admin/approvals`: own `selectedIds`, `useLongPress`,
  `AppSelectionBar`, a desk bulk bar); W7.1 and W8 can follow it.
- At 375 the Nuxt DevTools badge covers the bottom-right of a bottom sheet's footer (dev only); use
  the keyboard or a ref when a walk needs that button.
- Nothing blocks wave 7.

### Wave 7 (2026-12-11)

**Landed** (local `main`, no push): W7.1 `b347f68f` `admin/requests` as a queue: `Open · Mine · Waiting`
with counts, past SLA first, then oldest (`core/shared/requests/queue.ts`); rows per 2.9 (title, "Late",
person, age, assignee initials, status dot); phones swipe right Assign (the new person sheet,
`RequestsAssignSheet`) and left Close (late commit, 6 s Undo, `useRequestQueueActions`), both in ⋯;
Select from the header ⋯ or a long press → `AppSelectionBar` with Assign and Close (confirm names the
count); the desk keeps list + slide-over with a checkbox column and bulk bar; the board view and its
drag-to-person strip only from 1024 px. New routes `GET /api/org/inquiries/assignees` and
`POST /api/org/inquiries/:id/assign`; `transition` takes `close: true` (`planClose`). W7.2 `d1ed3305`
the staff side of `RequestDetail`: Status and Assigned to as rows opening sheets (the workflow's moves
plus Close; the person sheet), fields as grouped rows with internal ones marked, "Edit details" in a
sheet, the pinned composer reads Reply, and "Add note" with the `AppSwitch` internal-note switch.
W7.3 `42a7e9d1` the queue moved into `RequestsRequestQueue`; `manage/inquiries` uses it (rows open the
inquiry page, no board), New violation stays its sheet. W7.4 `fa6310cb` `manage/inquiries/[id]` already
rendered the staff `RequestDetail` through the area routes; this adds its route test. W7.5 `b445cece`
`REQUEST_KEYS` (`r` Reply, `a` Assign, `c` Close) registered by `RequestDetail` for staff. W7.6 this
entry and the two fixes below.

**Checks.** Per step: the step's tests (`admin-requests`, `request-list`, `delegated-area-routes`,
`request-detail-staff`, `request-detail`, `manager-inquiries`, `manage-inquiry-page`, `shortcuts`),
`audit:all` (29 green at each commit) and `check:phone` on its pages. Wave check: full suite 591 files /
9,639 tests pass; `nuxt typecheck` clean after two fixes it found (below). `check:phone` (375, reduced motion) `--deep`:
`admin/requests` as admin, `manage/inquiries` as manager, `/requests` as owner, each list and record: all
pass. Browser, admin at 375 (W7.1, W7.2): tabs "Open 7 · Mine · Waiting 1", Late rows first; ⋯ Assign
gave Leaking kitchen faucet to Max Manager; ⋯ Close on Pet policy question then Undo sent nothing in
7.5 s; Select, two rows, "Close 2 requests?" (Cancel); a record's Status sheet lists the moves and Close.
Admin at 1440 in the slide-over on Hallway light out on level 3: `r` focuses Reply, a reply posted; the
switch turns the button to "Add note" and the placeholder to the internal line, a note posted (tagged
Internal); `a` opened the person sheet, assigned Demo Admin; `c` showed Closed with Undo, Undo, Open
after reload; typing `c` in the composer types; ⌘/ lists Reply R, Assign… A, Close Request C under Edit;
board view and strip seen. Manager at 375 on `manage/inquiries`: "Open 7 · Mine 1 · Waiting 1", Select
in the header ⋯; on Gate fob stopped working a reply and an internal note posted, Assign to Max Manager;
on Hallway light Close then Undo (inside the window) sent nothing. Manager at 1440 on an inquiry page:
`a` opens the person sheet; `c` does nothing on a closed request.

**Demo data changed.**
- Leaking kitchen faucet: assigned to Max Manager (internal note "Assigned to Max Manager").
- Hallway light out on level 3: assigned to Demo Admin (internal note "Assigned to Demo Admin"); a
  public reply by Demo Admin "Wave 7 check: an electrician is booked for Thursday morning." and an
  internal note "Wave 7 check: vendor quote is 180, approve before Thursday." Still open.
- Gate fob stopped working: assigned to Max Manager (internal note); a public reply by Max Manager
  "Wave 7 check: a new fob is ready at the front desk." and an internal note "Wave 7 check: fob
  reprogrammed, charge the replacement fee."; **closed** (note "Closed — status set to Closed").
- Pet policy question: **closed** (same note).
- The two closes were not meant to land: the Undo tap came after the 6 s window (see below). The
  submitters (Tessa Tenant, Owen Owner) got the usual in-app notices for the replies and closes;
  demo guardrails send no real email. Nothing else was written.

**Not checked.** A real finger swipe or long press (synthetic events, as before); a bulk Close or bulk
Assign confirmed for real; the board's drag to a person for real; a helper holding the inquiries area
(not a demo persona) on the notes route in the browser (the server tests cover it); reduced motion
beyond `check:phone`'s reduce context; the 4× CPU-throttled walk; photos added to a reply.

**Baselines.** `color-literals` 489 → 488 (W7.2 dropped the old Edit details card's `text-amber-600`;
the audit now counts 486, the rest is the payments-easy work's to lower).

**Deviations.**
- W7.1: there was no person picker to reuse (the board's "Move to" moves status) and no
  drag-to-person strip; both are new. Workflows close only from Resolved, so Close is a staff move
  straight to the closed (or terminal) state, written through the inquiries route for admins too.
  Assignees are two reads batched with the access snapshot, made when the sheet or strip first opens.
  No notice goes to the assignee (only the internal note).
- W7.2: `admin/requests/[id].vue` is unchanged; `CommentComposer` and `CommentThread` changed (Reply
  label, switch, `focus`), not in the plan's file list.
- W7.3: "across communities, community as meta line" does not fit: `manage/*` is per community (the
  slug) and no cross-community read exists, so the queue serves the selected community.
- W7.4: no page change was needed, only the route test.
- W7.5: the keys are registered by `RequestDetail`, not `RequestPanel`, so the slide-over and both
  request pages get them from one place; they stay quiet while one of the record's sheets or the ⌘/
  list is open.
- W7.6 fixes: (1) a staff internal note failed ("No internal notes route", since `ae6d0b81`):
  `CommentThread` always provided the notes source, so the composer sent every internal note to a route
  only helpers have; the source now says whether it is `routed()`. (2) The editor read its placeholder
  once, so the switch's placeholder never showed; `ChannelEditor` now reads it each render.
  Typecheck then caught `planClose` reading a possibly missing state; it now refuses instead.

**For wave 8 and later.**
- Undo can outlive its window: Sonner pauses a toast's timer while the page is hidden or the toast is
  hovered, but the deferred commit fires at 6 s regardless, so a late Undo tap does nothing (and says
  nothing). Shared by W6.2, W6.3 and W7.1/W7.2; worth tying the toast to the queue (or saying "Already
  closed") once, in `deferred-commit`.
- Running `pnpm typecheck` beside the running `pnpm dev` left every SSR page at 500 ("Unexpected
  token ','" in a server module) until a server file was touched and Nitro rebuilt; touch one after
  the wave check's typecheck before walking again.
- A cross-community staff queue needs a new read (all of a manager's communities); relevant to W8.6.
- New shared pieces: `RequestsRequestQueue`, `RequestsAssignSheet`, `useRequestQueueActions`
  (late close, assign, bulk), `REQUEST_KEYS`, the composer's `reply` mode and `focus(internal)`.
- Nothing blocks wave 8.

### Wave 8 (2026-12-11)

**Commits.** `492ae63b` Undo fix (carried from wave 7) · `6440fc1b` W8.1 · `587e1752` W8.2 · `a330e2cb` W8.3 ·
`7e8c4dc2` W8.4 · `6ea46da3` W8.5 · `ba4c5dd8` W8.6 · this commit W8.7. W8.4–W8.6 were built by
subagents in parallel (one writer per file) and reviewed and committed here.

**Undo fix.** `deferred-commit` handles gain `onSettled`, which fires just before the write is sent (timer
or flush), on undo, and when a newer defer replaces the entry. The new `showUndoToast`
(`core/app/utils/undo-toast.ts`) dismisses its toast on settle, so the toast is gone at or before the write.
A late Undo says "Too late to undo" with the caller's line (for example "The request was already
closed."). Callers: home stack, task done, profile approvals, acknowledgments, moderation Hide, request
Close, channel read and mute. Tests: `deferred-commit` (+3), `undo-toast` (6).

**Checks.** Per step: the step's tests and `audit:all` (29 green at each commit). W8.1 is proven
identical by a normalized `main` HTML fingerprint taken before and after the split (members, pending, board
at 1440; members, pending at 375). Wave check: the first full suite run gave 600 files, 2 failing, both
from this wave: typeless buttons in sheet forms (LinkAccountSheet, InviteMemberForm in the phone
invite sheet, MemberPanel's Cancel) and the nav gate fixture lacking `/admin/members/x`. Both are fixed
here. Rerun: 600 files, 9,710 tests pass. `nuxt typecheck` is clean. `check:phone` (375, reduced
motion) first failed on Members, Units and Users with hydration mismatches. Those pages swapped their
whole layout on `useMediaQuery`, so the server's desk HTML never matched a phone. The new `usePhoneLayout()`
reads the query after mount. All pass now: `admin/members` `--deep`, `admin/units` `--deep` (unit record),
`admin/users`, a member record, and `manage/directory` as manager.

Browser checks:
- Admin at 375: search "owen" → Owen Owner. His record leads with Call, Text and Email (Call reached,
  not placed). Below that: status, contact, Unit 104, $750.00 owed and two open requests. Unit 104 opens
  its record with residents and Call. Ava Bennett's record opened the Edit and Status sheets, both
  cancelled.
- Manager at 375: the directory search "owen" → the sheet with Call (reached, not placed). The demo
  manager holds no admin area in Harborview Lofts, so Units and Members redirect them by design.
- Admin at 1440: the desk roster is unchanged. Keyboard: focus a row's ⋯, Enter, ArrowDown to "Open
  record", Enter → the record page.
- Users: nothing approved or declined.

**Demo data changed.**
- Reopened through the REST API, since the app has no move out of Closed: "Gate fob stopped working"
  (`open`, workflow state `open`) and "Pet policy question" (`open`, workflow state `asked`). These undo
  wave 7's late-Undo closes.
- Each got an internal note: "Reopened: the wave 7 check closed this by an Undo that came too late."
  The notes are authored as the token's user.
- During the 1440 keyboard check, a stray Enter opened Message to Ava Bennett. That opened the existing
  direct-message channel (created 2026-11-12). Nothing was sent.
- Nothing else was written. Every invite confirm was cancelled.

**Not checked.**
- A real finger long press (synthetic events, as before).
- Invite or Resend selected confirmed for real.
- Saving a contact or status from the record.
- The 4× CPU-throttled walk.
- The manager's cross-community directory with more than one community (the demo manager has one;
  the route tests cover several).

**Baselines.**
- W8.4: `color-literals` 488 → 485, `empty-states` 43 → 42, `page-h1` 21 → 20, `raw-buttons` 258 → 255,
  `type-scale` 234 → 233.
- W8.5's share, lowered in the W8.6 commit: `overlay-boxes` 18 → 16. The W8.5 commit message claimed it
  wrongly.

**Deviations.**
- W8.1: the pure filter helpers live in `core/shared/members/roster-filters.ts`, not
  `Members/RosterFilters.ts`, because a .ts file under components is scanned as a component.
- W8.2: import stays desk only, so the phone ⋯ copies a `?import=1` link. Invite by email is a bottom sheet
  on phones. The phone tabs are Members · Pending, plus Board only while it is active.
- W8.3: the desk keeps its roster and edit sheet and gains "Open record" in the row's ⋯. The record
  edits status and contact only; units, role and representative stay in "Edit all details". Reads:
  one batch (member, terms, open charges, access snapshot), then open requests. The shaper is
  `core/shared/members/record.ts`: the running dev server had cached a miss for `member-record`, which
  500'd every page until the module took a fresh name.
- W8.4: bulk unit add is desk only (the phone ⋯ copies `?bulk=1`). The unit record reads open requests
  by unit, and charges only with `money:read`.
- W8.5: the desk's Reject became Decline. The link-account dialog became a bottom sheet.
- W8.6: `org/directory` gained an `orgIds` mode (at most 25 communities). It is gated per community and
  drops only 403s.

**For wave 9 and later.**
- Use `usePhoneLayout()` for any page that swaps its whole layout on phones. Use `useMediaQuery` only
  for pieces that render the same on the server.
- A new shared module imported by a new server route can be missed by the running dev server's
  resolver: the server reports the file as missing even though it exists, and touching or re-creating
  it does not help. Create the shared module before the route that imports it, or restart the dev server.
- A member's open requests (by login or unit) and a unit's open requests (by unit) can differ, by
  design: Owen's two requests name no unit.
- New shared pieces: `AppAzList`, `azGroups`/`matchesQuery`, `useMemberInvites`, `showUndoToast`,
  `usePhoneLayout`, the `member` panel and its record route, the `unit-phone` helpers.
- Nothing blocks wave 9.

### Wave 9 (2026-12-12)

**Commits.** `d1d7b808` W9.1 · `6391f250` W9.2 · `19eac780` W9.3 · `f209236b` W9.4 · `db530257` W9.5 · this
commit W9.6. W9.3, W9.4 and W9.5 were built by subagents in parallel (one writer per file), then reviewed
and committed here.

**What landed.**
- W9.1: `CommunicationsNoticeComposer`. To opens an audience sheet: All members, Owners and Tenants with
  their counts, or chosen people. Then Subject, Body and one attachment row, and Send now · Schedule ·
  Save draft. Send and Schedule confirm with the count ("Send to 42 members?"). A past time is refused in
  the Schedule sheet. It uses `/api/email/save` and `/api/email/send` through `useEmailSystem`, sending
  a basic community email in visual mode. Its rules live in `core/shared/email/notice.ts`.
- W9.2: `EmailComposePage` branches at the top for phones (`usePhoneLayout`).
  - A new or plain draft opens the notice, which gets the members and the draft the page already read.
  - A designed (builder or MJML) email shows To, Preview, Send now, Schedule or Unschedule (each with a
    confirm), and "Edit this on a computer · Copy link".
  - `?mode=notice` opens the notice at any width (the desk's Quick notice). `?template=<id>` starts a
    new email from a template.
- W9.3: the list on a phone.
  - `Sent · Scheduled · Drafts` as grouped rows with a status dot. An `all` query reads as Sent.
  - Drafts swipe Delete and scheduled emails swipe Unschedule. Both use the shared late commit (6 s
    Undo, one deadline) and are also in ⋯.
  - The desk keeps everything; its Compose is now a split button with Quick notice.
- W9.4: the email detail opens with a facts sentence, and phones group its recipients. The resend opens a
  sheet listing who it reaches, then a confirm with the count. The activity table follows the W5.3 phone
  contract, with `AppFilterSheet`.
- W9.5: templates as rows with "Use this template", and "Edit templates on a computer · Copy link". The
  audience page moves onto `AppPageHeader`, with "Send a notice to …" rows.

**Checks.**
- Per step: the step's tests (`notice-composer`, `shared/notice`, `email-compose-phone`, `email-page`,
  `email-read-gates`, `email-detail`, `email-templates-phone`, `comms-audience-page`) and `audit:all`
  (29 green at each commit).
- Wave check: the full suite passes, 607 files and 9,754 tests.
- The first `nuxt typecheck` found two narrowing errors on `scheduleTime`'s result, in the composer and
  the compose page. Both are fixed in this commit, and typecheck is now clean.
- `unresolved-components` needed `npx nuxt prepare` once, after the new component was added, because no
  dev server was running.

**Not checked: the browser walk.** The walk at 375 as admin and manager, at 1440 by keyboard, and with
reduced motion was not done, and neither was `check:phone`. Starting the dev server in the browser pane
needs the owner's approval on the computer, and none came while they were on Remote Control. The walk
is the first thing to do when they are back. Every flow above is covered only by the component tests.

**Email and demo data.** No email was sent and none left the machine. Nothing in the demo data changed:
no draft, schedule or unschedule was written. Delivery is suppressed for the demo community:
- `/demo` (Harborview Lofts) has `is_demo: true`.
- `DEMO_ALLOW_EMAIL` is commented out in `.env`.
- Every community send goes through `sendOrganizationEmail`, which checks `shouldBlockDemoEmail`.

The walk should still stop at the send confirm. Two reasons: `isDemoOrg` returns false on any read error,
and the demo's 13 members include a gmail.com address (plus six hoaconnect.info, five
harborviewlofts.demo and one of the owner's own). Prove the flow by saving a draft, scheduling it,
unscheduling it and deleting it.

**Fixes found on the way.**
- `GET /api/email/:id` now returns `content_mode`, `header_text`, `footer_image`, `cc`, `bcc` and
  `recurrence_rule`. Without them, a designed draft reopened as a plain one, at the desk and on a phone.
  A save from such a draft, as Unschedule does, also wrote it back as plain and dropped its copies.
- `TiptapEditor` gains a `plain` toolbar (bold, italic, lists, link).

**Baselines.** `page-h1` 20 → 19 (the audience page). The audit counts 18; the other 1 belongs to
someone else's work.

**Deviations.**
- W9.3: sent rows show the delivered rate, not an open rate. `hoa_emails` stores no open counts, and the
  list reads none.
- W9.4: "Resend to unopened" is the existing resend to the unknown (no SendGrid event after an hour),
  which makes a draft rather than sending. The activity read returns only the latest 50 events, so there
  is no reliable per-person unopened set, and no route was added.
- W9.1: the desk's Quick notice landed with W9.3 and W9.2, not in W9.1.

**For wave 10 and later.**
- The notice's confirm wording comes from `sendConfirm` and `scheduleConfirm`
  (`core/shared/email/notice.ts`); W10.1's "Remind selected" confirm can follow the same shape.
- An Unschedule that lands within its 6 s window of the send time may still go out.
- Nothing in the code blocks wave 10. The wave 9 browser walk is still owed.

### Wave 10 (2026-12-12)

**Commits.** `1b24f794` W10.1 · `055b4bdc` W10.2 · `8362b682` W10.3 · `d991ec40` W10.5 · `d673bee2` W10.4 ·
this commit W10.6. W10.4 and W10.5 were built by subagents in parallel (one writer per file) beside W10.3,
then reviewed and committed here; W10.5 finished first, so it landed before W10.4.

**What landed.**
- W10.1: admin Payments on a phone leads with `PaymentWhoPaid`: one facts sentence ("1 of 3 households
  paid · $650.00 outstanding") and the households that owe, the longest late first (household, unit,
  "12 days late", amount, status dot). A household opens a sheet with its open charges, Record a Payment
  (`ReceivablesRecordPaymentSheet` on that household) and Remind. Select or a long press → `AppSelectionBar`
  with Remind Selected, which opens `PaymentRemindSheet`; its Send confirms "Remind 3 households?". The
  stat band is desk only; the activity, charges and recurring tables are on the W5.3 `phone` contract.
  Rules in `core/shared/money/who-paid.ts` (pure, sums only the summary's own `remaining`).
- W10.2: the charge record (`ChargePanel`) shows its fields as grouped rows and, for a charge billed to
  several households (same title and due day), "2 of 4 households paid" with the unpaid first and the paid
  collapsed to three (`chargeRun`, from the Charges resource rows it already holds). Edit, Ask to Waive,
  Move and Withdraw moved into the shell's `more`, so on a phone they sit in the ⋯ beside the pinned
  Mark Paid; each opens `ChargeCorrectionSheet` or the withdraw prompt as before.
- W10.3: Receive leads with a full-width Record a Check on a phone (opens the page's Record a payment
  sheet), then the open deposit and Close Deposit (its sheet), its payments as grouped rows with the
  running total. Payments and Deposits are grouped lists with their actions in ⋯. Aging is one row a
  household on a phone (owed, oldest late bucket, oldest due); the desk keeps the bucket table.
- W10.4: expenses on the phone contract with a ⋯ built only from the server's `row.actions`
  (`ExpensesRowMore`), the record in a sheet (`ExpensesRecordSheet`); New expense is an `AppBottomSheet` at
  every width with a "Take a photo" input (`accept="image/*" capture="environment"`) through the existing
  receipt route.
- W10.5: Reports read-only on a phone with "Set up reports on a computer · Copy link" (2.8); AI spend
  with a facts line, stat cards in `AppPhoneFold`, its table on the phone contract with "Show more";
  the ledger's filter and Load older go full width.

**Checks.**
- Per step: the step's tests (`who-paid`, `admin-payments-phone`, `money-summary-route`,
  `charge-record-phone`, `panel-registry`, `slide-over-phone-route`, `receivables-phone`,
  `expenses-phone` and the expense receipt and write suites, `money-read-phone` and the reports and
  AI spend route suites) and `audit:all` (29 green at each commit).
- Wave check: the first full run found one failure from this wave, `sheet-form-buttons`: the expense
  sheet's camera control (`AppButton as="label"`) had no `type`. Fixed here. Rerun: 613 files, 9,791
  tests pass. `nuxt typecheck` is clean.

**Not checked: the browser walk.** As in wave 9, starting the dev server in the browser pane needs the
owner's approval on the computer, and none came while they were on Remote Control (three tries). So
the board persona at 375 checking who paid and opening Record a check on Receivables (to stop at the
final Record Payment), the 1440 desk by keyboard, reduced motion, `check:phone` on the five pages and
the 4× CPU-throttled `admin/payments` walk were all not done. Every flow is covered only by component
tests. The demo has no treasurer login; the board persona holds `money:enter`, so it can record
(Remind is admin only). Nothing in the demo data changed and no email was sent.

**Baselines.** None moved by this wave. The audit's counts below their ratchets (`color-literals`
483/485, `settings-boxes` 10/12, `page-h1` 18/19, `pill-budget` 106/108) predate it.

**Deviations.**
- W10.1: there is no "send a reminder now" route (it belongs to payments-easy Phase 4.3, held). Remind
  sends a plain, essential-class email to the chosen members through the composer's save and send routes
  (`useEmailSystem`), as the phone notice does; the message names no amount (Payments shows it). A
  household whose charges name no member is listed as unreachable. The money summary's `chargeRows`
  gained `memberId` (`member.id` on the same read): a projection, no money logic. Remind is admin only
  (it sends email); Record is admin, board seat (`money:enter`) or billing.
- W10.1: on a phone the recurring table keeps Pause, Resume and Cancel on the row (meta: member and
  actions), since a schedule has no record to move them to; its next due date shows at the desk only.
- W10.2: the plan's `charges/[id].vue` is a one-line `AppResourceRecordPage`; the work is in
  `ChargePanel`. `ChargeCorrectionSheet` needed no change (its submit is the confirm).
- W10.3: Statements was already a read-and-download form; unchanged.
- W10.4: the inline form became a sheet at every width (a centred sheet at the desk); "Add expense" is
  now "New expense". The rows switch at 640 px (`useWidthClass`), the table's own breakpoint, with no
  whole-layout branch. Neither client nor server resizes images, so a phone photo over 4 MB gets the
  existing "over 4 MB" toast.
- W10.5: a missing statement's Upload copies the link on a phone (`MissingRecords` was outside the step's
  files, so its button still shows); the desk-only line shows only to report writers.
- Record a payment's explicit confirm is the sheet's own Record Payment button; no second dialog was
  added.

**For wave 11 and later.**
- Still owed when the owner is at the computer: the wave 9 and wave 10 browser walks and `check:phone`.
- Phone receipt photos over 4 MB are refused; a client resize (or a higher limit) is a follow-up for
  W11.4's camera upload too.
- New shared pieces: `PaymentWhoPaid`, `PaymentRemindSheet`, `whoPaid` / `chargeRun` / `remindConfirm` /
  `dollars` (`core/shared/money/who-paid.ts`), `ExpensesRowMore` (`expenseVerbs`), `ExpensesRecordSheet`.
- Nothing in the code blocks wave 11.

### Wave 11 (2026-12-12)

**Commits.** `924dc5f6` W11.1 · `9ec3047b` W11.2 · `a47f33f5` W11.3 · `c6a7650e` W11.4 · `a83129c0` W11.5 · this
commit W11.6. W11.3, W11.4 and W11.5 were built by subagents in parallel (one writer per file) beside W11.1
and W11.2, then reviewed and committed here in order.

**What landed.**
- W11.1: Meetings (admin and manager) leads with `MeetingsNextMeeting`: when, where, the RSVP count, the
  first five agenda items, and Send Reminder, Edit, Delete; a draft says residents can't see it.
  `MeetingsReminderSheet` names the audience and the recipient count, and its Send confirms "Remind 2
  members?" before anything goes out. On a phone the other meetings are grouped rows that open the edit
  sheet (Delete in its footer), the year strip folds (`AppPhoneFold`), and the minutes read-only with
  "Write minutes on a computer · Copy link". Rules in `core/shared/meetings/reminder.ts` (`nextMeeting`,
  `canRemind`, `reminderRecipients`, `boardIdsOn`, `reminderConfirm`, `reminderDraft`).
- W11.2: a project's tasks (`ProjectsTaskList`) and a team's tasks are `TasksTaskRow` swipe rows on a phone
  with `useTaskQuickDone` (Done at once, written after the 6 s Undo window); subtasks indent (`depth`).
  Projects are grouped rows; the board and org timeline render at the desk only; New and Edit project are
  sheets at every width. A project's Timeline tab on a phone is its list of steps; the chart beside
  the list, and dragging, are for the desk. Teams are grouped rows with New team in a sheet; a team's roster has Make lead
  and Remove in each row's ⋯. Both record pages moved onto `AppPageHeader`.
- W11.3: Responsibilities on a phone is the list only (W5.3 phone row; a row's ⋯ assigns, hands over or
  adds a holder through the holder sheet a drop opens; "Use the map on a computer · Copy link"). A job's
  page pins Assign or Hand Over, the rest in ⋯, facts as grouped rows, history the latest three with Show
  all. Boardroom leads with live meetings and the plan on the table, decision records as a grouped list
  (`BoardroomMinutesList`). Activity: one Filter sheet with chips, figures in `AppPhoneFold`, recent
  activity on the phone contract.
- W11.4: Documents and Files browse as grouped rows with a ⋯ per file (`StoragePhoneFileRow`: Open, Share
  or Copy link, Download, Rename, Delete confirmed); Upload takes one file in a sheet through
  `DocumentsUploadOneForm` (moved out of the upload page, which now uses it too); "Organise files on a
  computer · Copy link" stands in for the categories manager, bulk move and batch edit.
- W11.5: Spaces run on the phone contract with the existing space sheet (Assign, Release) and one Filter
  sheet; New map desk-only. Vendors and management settings: grouped rows, edit sheets, inline grant
  switches, preset and routing sheets. Leads: `New · Handled · All`, rows with age and a status dot,
  `LeadsLeadSheet` with Call · Text · Email and Mark handled / Reopen; no swipe.

**Checks.**
- Per step: the step's tests (`meetings-reminder`, `meetings-admin-phone`, `projects-teams-phone`, `tasks`,
  `resident-projects`, `responsibilities-phone`, `boardroom-phone`, `admin-activity-phone`, the
  responsibilities, activity, panel and slide-over suites, `documents-phone`, `storage-phone`,
  `member-documents`, `sheet-form-buttons`, `leads-phone`, `spaces-run-phone`,
  `property-management-phone`, the space and vendor suites) and `audit:all` (29 green at each commit).
- Wave check: full suite 624 files / 9,861 tests pass at the first run; `nuxt typecheck` clean. A server
  file was touched afterwards so the dev server rebuilds.

**Not checked: the browser walk and `check:phone`.** As in waves 9 and 10, opening the browser pane needs
the owner's approval at the computer and none came over Remote Control (one try), and the dev server was
not running, so `check:phone` could not run either. Not walked: admin and manager at 375 (the next
meeting, Send reminder up to its confirm, a project task swiped done then Undo, uploading one document),
the 1440 desk by keyboard, reduced motion, the 4× CPU-throttled walk. Every flow above is covered only by
component tests. No email was sent and nothing in the demo data changed.

**Baselines.** `page-h1` 18 → 16 (W11.2) → 15 (W11.5), `filter-pills` 3 → 2, `raw-buttons` 255 → 254 (W11.5).
`empty-states` stays 42: `HEAD` counted 43 between W11.1 and W11.4 (the leads page's old bare empty line,
already over before this wave), and W11.5 removed it.

**Deviations.**
- W11.1: there is no meeting reminder route. The reminder is a private, essential-class `reminder` email
  through the composer's save and send routes (`useEmailSystem`), as W10.1's Remind does, to the members
  with an email whom the meeting's audience reaches (board seats counted on the meeting's day). Who it
  reaches is read from `/api/org/communications/recipients` when the sheet first opens (one read, on
  demand). Both routes need the Communications area: Send Reminder shows only to those who work it, and
  the sheet says so on a 403. The next-meeting card shows at the desk too (phone-first, scaled up).
- W11.2: `TasksTaskRow` gained `depth`; the project Timeline (Gantt) became desk-only on phones, which the
  plan did not list; New and Edit project became sheets.
- W11.3: Activity's recent list is an `AppDataTable` at the desk (it was a grouped list); `ResponsibilityPanel`
  changed (the job's page).
- W11.4: Share copies the document's own page link; no public link was added. The phone builds the
  category list from the documents already read (no new reads). The extracted form's `defineExpose`
  moved above its `await` (lint).
- W11.5: spaces have no bookings in the data model, so there is nothing to approve; the phone leads with
  spaces and who holds them. `BuildingAccessPage` is unchanged (its tabs are already rows). The leads
  page's title is now "Leads" (the registry label, `page-title` gate).

**For wave 12.**
- The pre-commit audit reads the working tree, so a parallel lane's uncommitted work can hide a
  regression in a commit (it hid `empty-states` here). Measure a commit's own counts from a `git archive`
  of `HEAD` when lanes run side by side.
- `AppDeskOnly` (W12.2) can fold the "… on a computer · Copy link" lines that now exist by hand: email
  templates, reports, meeting minutes, the project timeline, the responsibilities map, documents
  organising, space maps.
- Still owed when the owner is at the computer: the wave 9, 10 and 11 browser walks and `check:phone`.
- Phone uploads over 4 MB are refused (no client resize), now for documents as well as receipts.
- New shared pieces: `MeetingsNextMeeting`, `MeetingsReminderSheet`, `core/shared/meetings/reminder.ts`,
  `ResponsibilitiesRowMore`, `BoardroomMinutesList`, `DocumentsUploadOneForm`, `StoragePhoneFileRow`
  (`phoneFileMeta`), `LeadsLeadSheet`, `PropertyManagementPresetSheet`, `PropertyManagementRoutingSheet`.
- Nothing in the code blocks wave 12.

### Wave 12 (2026-12-12)

**Commits.** `14047d24` W12.1 · `8e235983` W12.2 · `6255a29d`, `bc0fbf9f`, `bb2f37fa`, `7259b03d` W12.3 (one per
app) · this commit W12.5. **W12.4 was not built:** the owner skipped it (decision 9, D6); tiles are added
only from the home's catalog. The W12.2 pages were built by three subagents in parallel (one writer per
file), then reviewed and committed here.

**What landed.**
- W12.1: the Settings hub (`AdminSectionHub`, which only Settings uses) draws each group as a grouped
  inset list, two groups to a row at the desk. On a phone Organization shows the one section it was opened
  on, titled by it, with Settings to go back; the desk keeps the tab line. Organization › General is the
  settings shape at every width: Maintenance mode and Show board members are inline switches that save as
  they flip; Organization, Email and phone, Address and Fiscal year each open a sheet that writes only its
  own changed fields (`core/shared/settings/org-general.ts`). Reminders' rules are headed groups on one
  surface.
- W12.2: `AppDeskOnly` (slot: the read-only view and the away-from-desk verbs; then "… on a computer ·
  Copy link") and `useDeskLink`. Applied to the community page editor (Publish, Unpublish with a confirm,
  View, the preview), the site builder (View and the preview), the presentation editor (Present and
  Publish in the header; slides read-only), the space map editor (read-only map), the decision editor
  (Open for votes, Preview, Delete draft, Extend), governing review, upload and audit, funds, domains, data
  export, connections, the bank feed and bank settings, and QuickBooks. The hand-made lines of waves 9 to
  11 (templates, reports, minutes, documents, files, the designed email, the responsibilities map, the
  project timeline, space maps) and Members' import and Units' bulk add copy all go through it now.
- W12.3: Channels (Communications), Request to Join (its four outcomes are empty states), agency billing
  and My Organizations moved onto `AppPageHeader`. The six titles left have no shell to register with
  (the approval link, community sign-up, the full-screen presenter, the missing-community state of the
  community home) and are tagged `allow-page-h1` with why.

**Checks.**
- Per step: the step's tests (`org-general`, `app-desk-only`, `editors-desk-only`, `settings-desk-only`,
  `bank-quickbooks-desk-only`, and the eleven phone suites the fold touched) and `audit:all` (29 green at
  each commit). `npx nuxt prepare` once, after `AppDeskOnly` was added (`unresolved-components`).
- Final: `audit:all` on a clean tree, 29 green. Full suite 629 files / 9,934 tests pass. `nuxt typecheck`
  is clean.

**Not checked: the browser walk.** Starting the dev server from the browser pane needs the owner's
approval at the computer, and none came over Remote Control (one try). So none of these were done:
`check:phone --role` for admin, manager, owner, tenant, board and team; 375/768/1024/1440; light and dark;
reduced motion; `html.lite` forced; screenshots. The walks owed since waves 9 to 11 are still owed too:
meetings, send-a-notice compose (stop at the send confirm), admin Payments and Record a check (stop at the
final confirm), Expenses, documents upload, and a task swiped done with Undo. `check:phone` drives its own
headless Chromium, so it needs only the dev server, not the pane. No email was sent, no money was
recorded, and nothing in the demo data changed.

**Baselines.**
- `settings-boxes` 12 → 4 (W12.1).
- `page-h1` 15 → 14 → 8 → 6 → 0 (W12.3). The ratchet is closed.
- In this commit: `color-literals` 485 → 478 and `pill-budget` 108 → 106. The tree already counted that
  low; earlier waves had left the slack.

**Deviations.**
- W12.1: Payment settings keeps its two cards (`settings-boxes` 4 = those two, the email sender's
  white-label card and the Reminders preview), as money settings were out of bounds while payments-easy
  is paused. Branding, SEO, Modules and Subscription were not reshaped; on a phone they show as one
  section each, through the hub.
- W12.2: the minutes page (`admin/meetings/minutes/[id]`) is a read-only record with no editor and no
  approve verb, so it gets no desk line (its tallies wrap on phones). The decision editor has no Close
  handler, so it offers none. The site builder has no publish step (Save goes live), so it offers View
  only. The bank feed's unmatched count is of the rows already loaded ("latest N" while more exist); a total
  would need a new read. Member import and bulk unit add stay as ⋯ copies (their own pages have no editor
  to wrap). The 2.8 rows for email templates, segments and storage were already phone-native from wave 9
  and 11.
- W12.3: `[slug]/index.vue`'s missing-community state is tagged rather than restyled (no layout there).

### Rollout status (2026-12-12)

Waves 0 to 12 have landed on local `main` (W12.4 skipped by the owner), unpushed. Every resident,
board, team, admin and manager page is laid out for 375 px first: grouped lists, sheets with recede,
large titles, swipe rows only where 2.3 allows them, the review mode on board approvals and tasks, phone
selection and filter sheets, records as pages, and the 2.8 editors as `AppDeskOnly` shells. The desk keeps
its tables, slide-overs, board views and keys. `page-h1` is closed at 0.

**Never walked in a browser.** Waves 9 to 12 were checked by component tests, the full suite and
typecheck only. The owner's approval for the browser pane never came over Remote Control. Owed when they
are at the computer: `check:phone --role` for all six personas; 375/768/1024/1440, light and dark,
reduced motion, `html.lite`; the meetings reminder up to its confirm; a notice up to its send confirm;
Payments, Remind and Record a check up to the final confirm; a new expense with a photo; a document
upload; a task swiped done with Undo; the settings hub, Organization › General's sheets, and a few
`AppDeskOnly` pages at 375. Also never done: the 4× CPU-throttled walks, and a real-finger long press.

**Open deviations** (detail in each wave's entry):
- Remind (W10.1) and the meeting reminder (W11.1) send through the composer's save and send routes. A
  dedicated reminder route belongs to payments-easy Phase 4.3.
- "Resend to unopened" (W9.4) is a resend to the unknown, made as a draft.
- Phone uploads over 4 MB are refused (no client resize), for receipts and documents.
- An Unschedule within 6 s of the send time may still go out (W9).
- Payment settings and the remaining Organization tabs were not reshaped (W12.1).
- The minutes page, decision Close and the site builder's publish have no phone verb, since the page has
  none (W12.2).
- Fixed: phone photos over 4 MB are no longer refused. `fitPhoto` (`core/app/utils/photo-upload.ts`)
  redraws them to fit for receipts, documents, ideas, slides, decisions, the channel editor, support and
  the profile photo (`5e936948`, `4a02adbf`, `4d15b34c`), then pet, vehicle, rich-text, landing,
  branding (never below 1280 px; SVGs untouched), meeting, page-cover and space-plan images (`6909470b`;
  the rich-text and landing code was swept into `baf1e3dc`). Every upload limit is now 4 MB, under
  Vercel's 4.5 MB body (`d5b7cec9`), and documents over 4 MB are refused when picked (`5ed232fd`).
- Fixed: Remind (W10.1) and the meeting reminder (W11.1) no longer go through the composer. They call
  `POST /api/org/payments/remind` (money:read; per-household sent or skipped with a reason) and
  `POST /api/org/meetings/:id/remind` (the Meetings area), which send the automatic reminders' emails,
  rules and suppressions and write `hoa_reminder_log` (`baf1e3dc`, where the routes landed in a shared
  commit, and `2203ca8f`).
- Fixed: Payment settings (layout only), Branding and its email sender, SEO, Modules and Subscription
  (the tab and `/settings/subscription`) are grouped rows with a sheet per group (`5b2dc99c`, `fa543d7d`,
  `f568cb27`, `5ff65a24`, `9c72be8a`, `baf1e3dc`). `settings-boxes` 4 → 1 (the Reminders preview).
- Fixed: Account's language and time zone now save and load (`6473a80f`): language in
  `directus_users.language`, time zone in `app_prefs.timeZone`. The zone takes effect in the home's Up Next
  and the community ledger (`32003458`). No screen picks a language yet, and server emails still use the
  community's zone.
- Shared-index note: helpers working in one checkout swept each other's staged files into `5b2dc99c`
  (a home-tiles file) and `baf1e3dc` (the reminder routes and some upload work); `baf1e3dc` alone does not
  build. Not rewritten (no amends). Parallel lanes in one checkout should commit with a pathspec.

### Browser walk (2026-12-12, at the computer)

Suite 10,024 tests in 638 files, `nuxt typecheck` clean, `audit:all` 29 green (before the fixes below).
`check:phone --role` for admin, manager, owner, tenant, board and team: 35 pass, 3 fail (admin and owner
home at 703 and 723 px, admin Settings at 785 px); after `a576eb31` admin and owner pass every route.

Walked in the browser pane, nothing sent or recorded:
- 375 admin: the notice composer to its confirm ("Send to 11 members?"); Payments' who-has-paid; a
  household's sheet and Remind to its confirm (dry run through the new route; a household with no app
  account is listed as left out); Receivables' Record a check sheet; the meeting reminder sheet
  ("Everyone · 7 members"); the settings hub; Payment settings' Late fees sheet; New expense with a 36 MB
  generated photo (redrawn to a JPEG that fits; discarded unsaved); "Design your site" at 375.
- 1440 dark: Payments and Payment settings; Tab reaches the grouped rows with a 2 px focus outline.
- 375 with `html.lite` forced: the home renders with no console errors.

Found and fixed in this pass:
- `cc34a786` Receivables on a phone showed Record payment and Record a check, both opening one sheet:
  the header's goes on a phone's Receive tab.
- `693152b7` "check" → "check" across the money screens (US spelling).
- `67c2e9f1` the Remind sheet titled "Remind 0 households" while counting and when it reached no one.
- `a576eb31` Settings: only the glance tiles worth a look on a phone; the probe counts the home's card
  stack as its lead.
- `34ae00eb` the site builder's live preview threw DataCloneError on every post (pre-existing, 8 days).

Still not done: 768 and 1024 passes, reduced motion with the OS setting on, a task swiped done with
Undo (the demo projects have no tasks), a real document upload, the 4× CPU-throttled walk and a
real-finger long press.

### Browser walk at 768/1024 (2026-12-12)

**Demo task seeded.** `81395654`: `core/shared/demo/scenario.ts` gives Hallway repaint two open tasks
("Patch and sand the level 3 walls", new; "Pick the hallway paint color", in progress). Each run puts them
back to those states, so the nightly reset undoes a visitor's done. `pnpm seed:demo` ran once against the
live demo. The first try hit a Directus 503 and skipped the scenario; the second wrote both tasks. No
schema or permission change was needed.

Walked in the browser pane at 768 × 1024 and 1024 × 768 as admin, then owner and manager homes. It ran
against another session's dev server on :3000. Nothing was sent or recorded, and no draft was left
behind. Every confirm was cancelled and every sheet closed with Escape. The overflow probe (elements past
the right edge, outside scroll boxes) found nothing on any page at either width:
- Admin home: card stack, tiles, tile edit mode and Escape to Done. Below 1024 the tab bar shows; from
  1024 the rail pill does.
- Payments: the desk stat band, charts, and the Overview and Charges tables. Who-has-paid, the household
  sheet and the Remind sheet are phone-only (`v-if="phoneLayout"`), so they are not on these widths.
- Receivables: the Record a payment dialog. Expenses: the table and New expense, which fits 768 px tall.
- Email compose, up to "Send to 11 members?", then cancelled. Communications still shows 0 drafts.
- Meetings and the Send a reminder sheet ("Everyone · 7 members").
- Settings: the glance, plus Payment settings, Branding, SEO, Modules, the Subscription tab and
  `/settings/subscription`.
- Account: the time zone set to Pacific is still there after a reload. It was then put back to
  Community time zone.
- Hallway repaint › Tasks: the desk check and uncheck at both widths. At 375, a touch-pointer swipe right
  gave "Done: Patch and sand the level 3 walls" with Undo. Undo restored the row, and no PATCH went out in
  the 7.5 s after.
- Owner and manager homes at both widths.

Found and fixed:
- `153ec5ff` Charts: a two-bar chart labelled its axis Outstanding | Paid | Paid (Payments › Charges).
  `numTicks` let d3 tick at 0.5. `AppChartBars` now passes one `tickValues` entry per bar.
- `ab75cfcd` Expenses: the table ran 934 px in a 700 px card at 768, with Amount cut at the edge. The
  Expense column (title and vendor) now wraps.
- `7e7aa73b` Email: the desk composer's "Send to N members" sent immediately; only the phone asked.
  Both go through `sendConfirm` now (test added).
- `838330d5` Tasks: the desk check on an open task wrote `in_progress`, not `completed`. `TaskList` and
  `TaskPanel` flipped the status, then called `toggleComplete`, which read the flipped value. Both now
  send the status they show (test added). The 768 check that showed it left the task in progress; it was
  put back to new through the app's own route.

Seen, not changed:
- The Settings glance says Plan "Comped"; the Subscription tab says "Free Plan · Trial".
- On Communications the stat band reads 0 until it loads, not a placeholder.
- At 768 the compose page stacks Send and its options above Email Type and the content.
- The Payments Charges table scrolls sideways at 768 (820 px in 700). Status and actions are past the
  edge.
- Two Vue `_leaveCb` transition errors came from a page load during HMR after the edits. They did not
  come back on fresh loads.
- The pane's "Unauthorized" chip lives in a dev overlay's shadow root next to "38 warnings". It is not
  the app.

Still unchecked: the `TaskPanel` check in the browser (unit-tested only), a real-finger swipe (the
swipe here was synthetic touch `PointerEvent`s), reduced motion with the OS setting on, a real document
upload, the 4× CPU-throttled walk and a real-finger long press.

Leftovers closed (2026-12-12, after the walk):
- `7e1ca537` Subscription: the tab resolves the plan through `resolveEntitlement`, as the glance does. A
  comped community reads Comped there, with no trial line or price (test added).
- `cc0cc4b0` Payments › Charges: "Waiver awaiting approval" moved from Actions to under the status
  badge. At 768 the table is 700 px in its 700 px card, with Actions in view.
- `91abf1c4` Email: the desk stat band shows skeletons until the first counts arrive. A tab switch
  keeps the last numbers.
- `22a30ea8` Compose: below `lg` the side column is `max-lg:contents`. The order is recipients, then the
  email, then the Send card (`max-lg:order-3`). From 1024 the sticky side column is unchanged.
- The `TaskPanel` check was walked at 1024. It PATCHes `status: completed`; the task was then put back
  to `new`.
- Full suite: 638 files, 10,027 tests pass. `nuxt typecheck` exits 0.

Still unchecked: a real-finger swipe and long press, reduced motion with the OS setting on, a real
document upload, and the 4× CPU-throttled walk.

Two gaps closed (2026-12-12):
- `14ef9305` Email time zones: a person who chose a zone in Account reads a meeting's or vote's time
  in their emails on that clock, with the zone named ("4:00 PM PST"). This covers the scheduled meeting
  and vote reminders, the meeting Remind now, and the meeting-scheduled announcement. When a reminder
  is due stays on the community's clock. Each zone is its own send, because a group shares one wording.
  The zones come from one `directus_users` read (`core/server/utils/member-time-zones.ts`); if it fails,
  everyone stays on the community's clock. Due dates stay community calendar days.
- `faa00803` Reminders settings: grouped rows with a sheet per row. Send time, each reminder, Preview
  an email, and the next-24-hours check each get a sheet. Turning a reminder on in its sheet still
  approves its wording. `settings-boxes` is at 0. Walked at desk and 375: a save round trip (send hour
  9 → 10 → 9), the preview and the dry run.
- Full suite: 639 files, 10,035 tests pass. `nuxt typecheck` exits 0.

Language: `aafaf5e4` hides it until the app is translated (decided 2026-12-12). Account shows a Time
zone row and sheet, and its Save sends only the zone, so a language on file stays. To bring it back,
set `LANGUAGE_SETTING_SHOWN` in `core/shared/user-locale.ts`.

### Plan complete (2026-12-12)

Closed by the owner. Every wave has landed, and every deviation listed under "Rollout status" is
fixed except the language, which is hidden until the app is translated by the owner's decision
(`aafaf5e4`). Waves 9 to 12 were walked in the browser at 375, 768, 1024 and 1440.
`settings-boxes` and `page-h1` are at 0. The full suite and `nuxt typecheck` pass, and all 29 audits
are green.

Left to the owner: the real-device test (a finger swipe with Undo, a long press, reduced motion with
the OS setting on, a document upload, and a slowed-down CPU). Known and left as is: `baf1e3dc` doesn't
build on its own (no history rewrite). Nothing is pushed.
