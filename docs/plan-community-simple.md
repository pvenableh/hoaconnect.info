# Plan — Community, made simple

> Drafted 2026-12-18 on `main` at `48efe017`. Status: **ready to run; every §6 question is decided.** Phase 1 may run beside the Liquid Glass v2 plan; Phases 2 and 3 wait for it (§7).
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
