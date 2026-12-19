# Plan — Community, made simple

> Drafted 2026-12-18 on `main` at `48efe017`. Status: **built** (2026-12-18; packages 1.1 to 3.3, see §8 As built). Phase 1 ran beside the Liquid Glass v2 plan; Phases 2 and 3 after its P10 (§7).
> Written to be run by a conductor session that hands each package to a nested session (§7).
>
> Companions: [spec-capability-nav.md](spec-capability-nav.md) (the registry every nav surface reads),
> [spec-calm-shell.md](spec-calm-shell.md) (apps, groups, the rail), [spec-decisions.md](spec-decisions.md),
> [spec-ideas.md](spec-ideas.md), [plan-governing-docs.md](plan-governing-docs.md),
> [spec-meeting-papers.md](spec-meeting-papers.md), [ux-standards.md](ux-standards.md).

---

## 0. What this plan is for

Community holds 13 pages in four groups for an admin. Several are two views of one thing, one cannot be
edited where it is shown, and one hides its main button behind an unrelated switch. Peter, 2026-12-18:
too many internal sections; Documents, Storage and Governing Documents feel repetitive; Rules and Governing
Documents could be one; Ideas and Decisions feel similar; the Roster cannot be edited; Convene the board is
not available to him.

The plan turns Community into **five pages with no group headings**, each a single page with tabs, plus
Pages when a community has that feature on. Meetings is a page of its own because managers and board
members will use it most.

Not in this plan: Messages (its own app), Money, Homes, Setup, Work. No schema change is expected; if a
package finds it needs one, it stops and asks (§7).

---

## 1. Today, and why each concern happens

| Group | Pages (admin) |
|---|---|
| Talk | Email |
| Decide | Decisions, Ideas, Meetings |
| Publish | Pages, Documents, Storage, Rules, Governing Documents |
| Board | Board Room, Roster, Responsibilities, Ledger |

Source: `core/shared/nav/registry.ts` (`NAV_ENTRIES`, `NAV_APPS.community.groups`).

| Concern | Cause |
|---|---|
| Documents, Storage, Governing Documents repeat | `/admin/documents` is the published library; `/admin/files` is the raw files behind it; `/governing` is a third library with its own upload, search and audit pages |
| Rules and Governing Documents overlap | Rules (`hoa_governance`, `useGovernance`) has by-law and CC&R categories: a paraphrase of what Governing Documents holds word for word |
| Ideas and Decisions feel similar | They are one path (`hoa_ideas.decision` links an idea to the vote it was put to) shown as two unrelated pages |
| Roster cannot be edited | `app/pages/[slug]/board.vue` only displays. Seats are edited in Homes › Members (`MembersPage.vue`, `Members/BoardTermSheets.vue`, `/api/org/board-terms/*`). Setup's "Board & terms" also lands on the read-only page |
| Convene the board is missing | `BoardroomPage.vue` passes `can-convene = layer.enabled`, which is the AI `director` surface. In 1033 Lenox the assistant is off for the community, so the button hides and the page says "The Director isn't on for you", which is the wrong reason. In demo Peter's membership is inactive; in payments-test he is a tenant |

---

## 2. The target

Community, in this order, no group headings:

| Page | Tabs | Replaces |
|---|---|---|
| **Meetings** | Upcoming · Past and minutes · (a live meeting opens over the page) | Meetings, Board Room |
| **Decisions** | Ideas · Open votes · Closed | Decisions, Ideas |
| **Email** | as today | Email |
| **Library** | Documents · Governing documents · House rules · Files | Documents, Storage, Rules, Governing Documents |
| **Board** | Roster · Who handles what · Ledger | Roster, Responsibilities, Ledger |
| Pages *(only when the feature is on)* | as today | Pages |

Names are plain nouns for the thing, not verbs for the job (Peter did not like Decide / Tell / Look up).
They are §6 question 1.

### 2.1 Meetings

- First in the list. The page a board member or manager opens most.
- **Convene the board becomes "Start meeting" on a meeting.** Any admin or seated board member may start
  and join one; the server route already admits exactly them (`sessions/index.post.ts`). Only **Draft with
  the assistant** needs the Director, and when it is off the Draft control says so and points to Setup ›
  Features. That keeps the paid assistant visible in place without blocking the room.
- The Board Room's agenda, plan and minutes parts move into the meeting they belong to. A plan drafted with
  no meeting ("the whole association") stays reachable from the Meetings page as "Plan with the assistant".
  How much of the Board Room desk fits inside a meeting is package 1.1's audit, before anything moves.
- **Today shows the next meeting** to board members and managers: date, agenda link, Join when live. A
  manager's phone bar has no Community slot, so this is their way in.

### 2.2 Decisions

- One page, three tabs. An idea's card shows where it is on the path (shared → under review → put to a
  vote → approved → project), and "Put to a vote" on an idea opens the new-decision form already filled in.
- Routes `/ideas/:id` and `/polls/:id` stay; only the lists merge.
- The `ideas` and `polls` feature switches still work on their own: a tab hides when its feature is off.

### 2.3 Library

- **Documents:** the published library, as today.
- **Governing documents:** the recorded declaration, by-laws and amendments, word for word, with its search.
  Its review, audit and upload pages stay where they are, reached from this tab.
- **House rules:** today's Rules, with the By-laws and CC&Rs categories removed (`GOVERNANCE_CATEGORIES` in
  `useGovernance.ts`), leaving Rules, Policies and Guidelines. No community has an entry in either
  (counted 2026-12-18), so nothing moves.
- **Files:** today's Storage, for admins and whoever holds the Documents grant.
- One search box over the first three tabs, results labelled by tab.
- Posted financial reports and meeting minutes stay in Money and Meetings; Library links to them rather than
  copying them.

### 2.4 Board

- **Roster is edited in place.** Add a seat, change office, end a term, on the Roster tab, using the sheets
  and routes Members already uses (`Members/BoardTermSheets.vue`). Members keeps its link. Setup's
  "Board & terms" lands here, now editable.
- Who handles what and Ledger become tabs. A resident sees Roster (when the community shows its board), the
  published register and the Ledger; a seat or admin sees the working versions. Same rules as today.

### 2.5 What does not change

- Every existing URL keeps working: old paths redirect to the page and tab that replaced them.
- Who may open what. Each tab carries the `needs` its page has today; the registry stays the one source.
- Feature switches. A page shows when any of its tabs' features is on.

---

## 3. How it is built

**Tabs are registry entries.** A page is a hub and its tabs are today's pills, so `nav-gate`,
`module.global`, Spotlight and the rail keep reading one registry. The change is to the entries' `section`,
`label` and order, the removal of the four groups from `NAV_APPS.community`, and a shared tab strip the five
pages render. No new access code.

**One tab strip.** A project component wrapping shadcn tabs (never edit `app/components/ui`), bound to the
route so a tab is a link, the back button works and a tab can be shared.

**Member, manager and admin layouts all follow.** `LAYOUT_PAGES.member` and `.manager` list the five pages;
the manage entries (`meetings-mgr`, `feedback`, `ideas-mgr`, `documents-mgr`, `responsibilities-mgr`) become
the same pages with their run controls, as Ideas and Decisions already do.

---

## 4. Packages

Each is one nested session, committed to local `main` when its checks pass.

**Phase 1 — the two faults (ship first, whatever follows)**

| # | Package | Done when |
|---|---|---|
| 1.1 | Audit: walk Board Room and Meetings side by side; write `docs/spec-community-simple.md` with what moves where, the redirect table and the tab `needs` | Spec written; open points listed for Peter |
| 1.2 | Convene without the assistant: the button shows for admins and seats; Draft alone needs the Director and says why when it is off | Walked in a community with the assistant off |
| 1.3 | Roster edited in place on `/board`; Setup's "Board & terms" lands on it | Add, change office and end a term from the Roster |

**Phase 2 — the merges**

| # | Package | Done when |
|---|---|---|
| 2.1 | The route-bound tab strip, and the registry change that makes tabs of pills | Nav tests pass; no page moved yet |
| 2.2 | Decisions: Ideas · Open votes · Closed | Old lists redirect; "Put to a vote" pre-fills |
| 2.3 | Library: four tabs and one search | Old paths redirect; each tab's access unchanged |
| 2.4 | Board: Roster · Who handles what · Ledger | Resident and seat views both walked |
| 2.5 | Meetings: the live room and plan inside a meeting; Board Room route redirects | A meeting started, joined by a second seat, minutes recorded |

**Phase 3 — the shell**

| # | Package | Done when |
|---|---|---|
| 3.1 | Remove Community's groups; five pages in order in all three layouts and on a phone | Rail, phone sheet and Spotlight agree |
| 3.2 | The next meeting on Today for board members and managers | Shown, and Join appears when live |
| 3.3 | Review: full suite and typecheck once; walk admin, board seat, manager, owner and tenant | Faults fixed or listed |

---

## 5. Left out on purpose

- Merging Pages into Email or Library.
- A single pipeline board that puts meetings in line with ideas and votes (the first sketch of this option):
  a meeting covers many items and has its own agenda, papers and minutes.
- Moving minutes or financial reports into Library.
- Renaming collections or module keys. Labels and routes only.

---

## 6. Decided (Peter, 2026-12-18)

1. **Names.** Meetings · Decisions · Email · Library · Board. **Decided 2026-12-18: yes, as listed** (Email's own name is question 4).
2. **By-laws and CC&Rs in Rules.** **Decided 2026-12-18: remove both categories.** No entry uses them.
3. **Pages.** **Decided 2026-12-18: stays its own page**, shown only when the feature is on.
4. **Email.** **Decided 2026-12-18: stays Email.**

---

## 7. Running it

### 7.1 Beside the Liquid Glass v2 plan

`docs/plan-liquid-glass-v2.md` runs on local `main` in the main folder and owns, until it closes:
`app/components/App/Rail.vue`, the top bar, `earnest-ui.css`, `rail.css`, `landing.css`, the menu, popover,
dialog and sheet wrappers, `scripts/audit-contrast-pairs.ts` and `tests/components/calm-shell.test.ts`.

| Phase | When | Where |
|---|---|---|
| 1 (the two faults) | Now, beside the glass plan. It touches the Board Room, the Roster page and one registry path, none of which the glass plan names | Its own worktree on branch `community-simple-p1`, cut from `main`; merged to local `main` when 1.3 passes |
| 2 and 3 (tabs, merges, the shell) | After the glass plan's P10 is committed. The tab strip is built from the finished material, 2.x restyles pages P5 to P8 are sweeping, and 3.1 changes the rail | Local `main`, or a worktree if anything else is running |

Two conductors must never share one folder: a commit runs `audit:all` over the whole tree and stages
whatever is there, so one plan's half-done work fails or leaks into the other's commit.

### 7.2 Rules

The conductor runs its packages in order, one nested session each, and does not ask between packages. It
stops only for: a schema or Directus permission apply, and a design call the spec gives no recommendation
for. Per package: route-specific checks only; the full suite and typecheck once, in 3.3. Never push. No
seed, walk or script may email 1033 Lenox. Models: 1.1 and 2.5 on Opus 5.5 or Fable 5.2; the rest may
run on Sonnet 5.5.

### 7.3 Start sentences

**Phase 1 (now):**

```
You are the conductor for docs/plan-community-simple.md. Read it, then run Phase 1 (packages 1.1 to 1.3) in order, each in its own nested session, in a new worktree on branch community-simple-p1 cut from main; touch none of the files §7.1 says the glass plan owns; merge to local main when 1.3 passes, never pushing.
```

**Phases 2 and 3 (after the glass plan's P10):**

```
You are the conductor for docs/plan-community-simple.md. Confirm docs/plan-liquid-glass-v2.md shows P10 done, read docs/spec-community-simple.md, then run packages 2.1 to 3.3 in order, each in its own nested session, on local main, never pushing.
```

---

## 8. As built (2026-12-18)

All eleven packages are on local `main` (Phase 1 merged through `03792e96`, Phase 2 and 3 packages merged one by one,
the last at `8f2b38f2`). 3.3 ran the full suite and typecheck once and walked five roles on the dev server
(commits on branch `claude/cs-3-3-review-473cbc`). Each earlier package ran only its own route checks (§7.2).

### 8.1 Per package

| # | Commit | Verified | Not verified |
|---|---|---|---|
| 1.1 | `a41be6f7` | Spec written from the code ([spec-community-simple.md](spec-community-simple.md)); open points §7 there, each taken on its recommendation | Nothing was run (by design) |
| 1.2 | `ce5b4a13` | The four `director/sessions` routes no longer call `requireAiAccess`. 3.3: with payments-test's Director switched **off**, the treasurer (a seat, not an admin) lists rooms (`GET …/sessions` 200), sees Start meeting on the board meeting's row, and in Plan with the assistant gets Draft disabled with "Drafting with the assistant is off for you. Ask an administrator to turn it on in Setup › Features." (no link, since a seat cannot open Setup). Convene the board stays enabled. Switch put back on | Starting a room with the Director off (3.3 did not create a session row). The test `ai-features.test.ts` still expected the AI gate on the session routes: fixed in 3.3 |
| 1.3 | `b173a5ac` | 3.3: Members › Board still edits as the demo admin (Add Board Position and Change office sheets open, nothing saved); Setup › Board & terms lands on `/board` | Add / change office / end term were not saved again in 3.3 (1.3 walked them) |
| 2.1 | `f9245342` | Tab strip and `NAV_TABS`/`tabsOf`; nav tests in the full suite | |
| 2.2 | `53b71f3d`, `cdc95a57` | 3.3: Decisions › Ideas · Open votes · Closed for every role; `/ideas` → `/polls?tab=ideas`; Ideas switch off hides the Ideas tab (and `?tab=ideas` falls back to Open votes); Decisions switch off leaves Ideas alone | "Put to a vote" pre-fill was not re-walked in 3.3 |
| 2.3 | `3e3619b9` | 3.3: Library tabs per role (admin four, everyone else three, no Files); `/rules`, `/governing`, `/admin/files` redirect by role, cold load and client; Governing off or Rules off hides that tab. The typecheck failed on `LibraryBar.vue` (a route object passed to a string prop): fixed in 3.3 | Clicking a house-rule search hit after the fix (no house rules in payments-test to hit; covered by the typecheck) |
| 2.4 | `6b8387c7` | 3.3: Board › Roster · Who handles what · Ledger for every role; `/responsibilities`, `/admin/responsibilities`, `/ledger`, `/admin/ledger` land on their tab for admin and seat | |
| 2.5 | `15b5d51a` | 3.3: `/admin/boardroom` → admin `/admin/meetings?plan=1` (query kept, cold load), seat `/meetings?plan=1`; seat's member Meetings shows Start meeting and RSVP; owner and tenant see RSVP only and `?plan=1` opens nothing for them; Presentations tab only for the admin | The live room and decision record were not walked in 3.3: drafting spends credits and 2.5 already walked a room. 2.5's walk data stays in payments-test (a saved, unposted minutes draft and one ended session row) |
| 3.1 | `dc2b1e3d` | 3.3: rail, phone sheet (375 px, the page title's menu) and Spotlight agree for all five roles; see §8.2 | |
| 3.2 | `9586b46e` | 3.3: Today's Next meeting card for the demo admin (date, Agenda → the agenda editor), the payments-test seat (Agenda → `/meetings`), the demo manager (date and Agenda, no Join); none for owner and tenant (they have the RSVP card) | Join on the card while a room is live (no room was started). The payments-test manager gets no card: its only meeting is board-only and that manager works billing alone, so the audience rule leaves them out, as intended |
| 3.3 | `48358250`, `e8b58c0a`, this doc | Suite: 4 failed / 15,492 passed before the fixes, all 4 in `ai-features.test.ts` (1.2); that file passes after. Typecheck: 1 error (`LibraryBar.vue`, 2.3) before, 0 after | The full suite was not re-run after the fixes (only the fixed file) |

### 8.2 The walk, per role

Sign-ins: admin = demo (Harborview Lofts) admin; seat = payments-test treasurer; owner = payments-test owner;
manager = payments-test manager and demo-manager; tenant = demo-tenant (from `core/shared/demo/scenario.ts`; 1033 Lenox
was not used).

| Role | Community pages (rail = phone sheet) | Spotlight | Old URLs | Today card |
|---|---|---|---|---|
| Admin (demo) | Meetings, Decisions, Email, Library, Board, Pages | Finds each page and each tab by name ("Board › Ledger", "Library › Files") | All land on the right page and tab | Shown |
| Seat (payments-test) | Meetings, Decisions, Library, Board | As admin, without Email and Files | All right; `/admin/files` → Library | Shown |
| Manager (payments-test) | Meetings, Decisions, Library, Board (phone: under More, as there is no Community slot) | Right | As owner | None (see 3.2) |
| Manager (demo) | Meetings, Decisions, Email, Library, Board | not checked | not checked | Shown, no Join |
| Owner (payments-test) | Meetings, Decisions, Library, Board | Right | Right, except the two below | None |
| Tenant (demo) | Meetings, Decisions, Library, Board, Pages | Right | Right, except the two below | None |

Feature switches (demo, as admin): Ideas, Decisions, Governing Documents and Rules were each switched off, the tab
checked, and switched back on. All four were back on at the end.

### 8.3 Open for Peter

1. **The decision record was not walked.** Drafting a plan spends assistant credits, so no plan was drafted and no
   decision record recorded in 3.3.
2. **Back leaves the page, not the tab.** `AppTabStrip` uses `router.replace` (like `useTabQuery`), so a tab is
   shareable and survives refresh, but Back does not step between tabs. Plan §3 said "the back button works"; say if
   tabs should push history instead.
3. **Managers now see Meetings, Decisions, Library and Board** on the rail through their resident entries, even with
   no grant for those areas (3.1 flagged it; confirmed on payments-test's billing-only manager). Their Board tab shows
   the Ledger. Say if a manager without a grant should not see these.
4. **Demo leftovers:** two archived test board terms for Tessa Tenant (Members › Board, Past), the "Quiet hours"
   house rule, and the demo Director audience, which may have been reset when it was switched off and on in an
   earlier package. 3.3 also switched payments-test's Director off and on: check its audience is still as you want it.
5. **A resident on an old admin link lands on Library.** An owner or tenant opening `/admin/boardroom` or
   `/admin/responsibilities` goes to `/documents` (the `admin-or-board` / `nav-gate` fallback, unchanged from before),
   not Meetings or Board › Who handles what. Residents never had those pages, so it is left as is.
6. **"Off for you" when the whole community has it off.** With the Director off community-wide, a seat reads
   "Drafting with the assistant is off for you." Spec §5.1 asked to tell "the community has it off" from "you are not
   in the audience"; 1.2 kept one sentence. A wording change only.
7. **Library's description says "and files"** in Spotlight for people who have no Files tab (seat, owner, tenant).
8. **The old names find nothing in Spotlight:** "board room" and "convene" return no destination. Worth a keyword on
   Meetings if people still say Board Room.
9. **Found in passing, not this plan:** Spotlight's meeting records show the UTC date (the 7 pm Dec 23 meeting reads
   "2026-12-24"; `search-reads.ts`); the admin Meetings page's "The year in meetings" chart draws on a white panel in
   dark mode.
