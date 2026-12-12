# Plan — Calm shell: fewer apps, fewer pills, features an admin can switch off

> Drafted 2026-12-06 on `main` at `1e553797`. Status: **§6 decided; P1 to P4 done 2026-12-06 (spec in [spec-calm-shell.md](spec-calm-shell.md)); P4r reviewed it; P4e made the app registry the only nav source. Plan closed 2026-12-06 at `2fb9f77e` (local main, not pushed). Nothing open; see §8 conductor final.**
> Superseded on desktop (2026-12-11): the left labelled rail and the 13rem page list this plan describes for 1024px and up were replaced by Earnest's bottom rail pill and sticky floor strip under [plan-earnest-shell-parity.md](plan-earnest-shell-parity.md). Below 1024px the tab bar and page-list sheet are as this plan left them.
> Mock-ups: [calm-shell-mockups.html](calm-shell-mockups.html) (open in a browser; the Features switches change the other views).
> Inspiration: Earnest's `docs/role-ux-plan.md` (apps and floors, role presets, one global +, the U2 phone toolbar).
> Run by a **conductor session** that hands each package to a nested session. See §7 before starting.

**Start with:** `You are the conductor for docs/plan-calm-shell.md. Read that file and docs/spec-calm-shell.md §3 and §7, then run P2 and P3 side by side in the order spec §3 gives.`

---

## 1. What is wrong today

Measured on the demo community (`/demo`, admin, 1440px) and in `core/shared/nav/registry.ts`.

| Finding | Evidence |
|---|---|
| Too many destinations behind too few signposts | 104 registry entries. An admin's six dock hubs front 35 pages; Setup adds 16. Community's strip has 9 pills; Setup's scrolls sideways. `NAV_LAYOUTS.member` lists 21 entries and `manager` 19. |
| One shape means six things | On `/admin/members`, about 26 pill-shaped controls sit above the fold: header (org, New, Search, avatar), section strip (5), title button, view tabs (4, two with count badges), action row (3), dock (6 plus 2 badges). App, page, view, action, filter and status all look alike. |
| Three stacked levels of pills | Section strip, then view tabs, then filter or toggle pills (Requests: strip, selects, Table/Board). |
| Actions scattered | Members has Import top right, Manage Units left, Invite Member and Add Member right, and an "Invite" tab that is an action, plus a card explaining the difference. |
| No AI switch | `MODULE_GROUPS` has 25 toggles and none for AI. `/api/ai/*` has no org-level gate; only `ai_autonomy_tier` exists. |
| One layer of control | Module toggles are the org admin's. The platform operator (`/ops`) cannot lock a feature for a community. |

## 2. Four concepts

All four share the page rules in §3 and the feature control in §4. They differ in the shell.

| | Shell | Strength | Weakness |
|---|---|---|---|
| **A. Rail and floors** (recommended) | Slim rail of five apps. The open app's pages are a plain grouped list beside it. Phone: four apps and More; the page title opens the list as a sheet. | Shows a whole app's map at once with no sideways scroll, and groups absorb growth (Community's 11 pages become four groups). Pills leave navigation entirely. Matches Earnest, which helps the shared layer. | Largest change: Dock, SubNav, PageHeader. Uses 250px of width at desktop (the list collapses). |
| **B. Dock and one tab line** | Keep the floating dock, capped at five. The pill strip becomes one underlined tab line showing five, the rest under More. | Smallest change. Keeps the dock's look. | Community hides six pages one click deeper. Page tabs sit directly over view tabs: two lines of the same thing. |
| **C. Today first** | No app bar at rest. Today is a queue; apps are a library under it and in search. | Right for a resident who comes to do one thing. | An admin loses the map. Leans on the assistant, which §4 lets an org switch off. |
| **D. Keep the shell, fix the pages** | §3 and §4 only. | Cheapest; answers the pill complaint. | Leaves 9- and 16-pill strips. |

**Recommendation: A for admins and managers, with C's queue as the resident's Today.** D is A's first two phases, so choosing A costs nothing if it stops early: P2 and P3 ship value on their own, and P4 (the shell) is the only phase that depends on the choice.

### The five apps (to be confirmed by the P1 spec)

| App | Pages |
|---|---|
| Today | Overview, Building feed, Activity. Managers: Queue first. |
| Work | Requests, Projects, Tasks, Approvals, Leads, Moderation |
| Money | Coming in: Payments, Receivables · Going out: Expenses, Approvals · Books: Bank, QuickBooks, Reports |
| Community | Talk: Email, Channels · Decide: Meetings, Decisions, Ideas · Publish: Documents, Pages, Storage · Board: Boardroom, Roster, Responsibilities, Ledger |
| Homes | Members, Units, Spaces, Building access, Vendors |

Setup stays out of the five (bottom of the rail for an admin), as the dock already hides it once a community runs.

## 3. Page rules (shell-independent)

Shape carries meaning. Each rule gets an audit so it holds.

> Superseded (2026-12-12) for button shape only: actions are capsules and icon-only buttons circles, not 8px, under [plan-glass-shapes.md](plan-glass-shapes.md) §3. Navigation, views, filters and status are as written here.

| Thing | Rule | Today |
|---|---|---|
| Navigation | Text list or tab bar. Never a pill. | Pill strip, pill dock |
| Primary action | One filled button per page, 8px radius, top right. A split button when it has two forms ("Add member ▾": add a record, invite by email). | Up to four buttons in three places |
| Other actions | Behind one ⋯ menu (`AppHeaderMore` exists). | Loose outline pills |
| Views of one list | One underlined tab line, counts as plain numbers. A tab is never an action. | Segmented pills with count badges |
| Filters | One Filter button; a chip appears only for a filter that is applied. | Always-visible selects and toggles |
| Status | A dot and a word. A filled badge only for a count that needs action. | Filled badges |
| Summary numbers | One sentence under the title when they are facts ("13 people in 6 units"). Cards only when the number is the page's job (Money). | Three to four stat cards on every page |
| Help text | In the empty state or the control's own menu, not a standing card. | "Two ways to add members" card |
| Warnings | One line with its fix as a link. | Bordered card |

Target for Members: 26 pill-shaped controls above the fold down to 0, and 8 controls of any shape.

## 4. Feature control

**Two layers, one resolver.** `featureState(org, key)` returns `on`, `off` (the org admin's choice) or `locked` (the operator's, with a reason). Everything reads it: nav registry `needs`, create verbs, dashboard widgets, Spotlight, server routes, crons and email.

- **AI.** New module key `ai` (a master switch) with children `ai_ask`, `ai_draft`, `ai_notices`, `ai_director`. Off means: the assistant panel, Draft with AI, awareness chips, the Director layer and the AI spend page are not rendered; search reads "Search", not "Search or ask"; every `/api/ai/*` route answers 403 from one `requireFeature(event, "ai")`; the notices and action-expiry crons skip the org; no wallet spend.
- **Operator lock.** `hoa_organizations.feature_locks` (JSON: key to reason), written only from `/ops/communities`. A locked row in Setup shows the reason and a disabled switch. This is also the hook for plan tiers and paid add-ons (Building access already says "Paid add-on").
- **Features page.** Rows grouped by the five apps plus Assistant, children indented under their parent, replacing the five cards in `Settings/ModulesForm.vue`. Saves per switch; no Save button.
- **Off means off.** A test walks every module key and asserts: no nav entry, no create verb, no widget, route refuses. `tests/shared/nav-hubs.test.ts` is the model.
- Missing keys still default to on, so no data change is needed for existing orgs (all test data anyway).

## 5. Phases and packages

Models: **Haiku** for read-only surveys and doc edits; **Sonnet** for every build package; **Opus** for the conductor and each phase's review. **Fable only after Opus has failed the same package twice**, and the conductor tells Peter first.

| ID | Package | Model | Budget | Done when |
|---|---|---|---|---|
| **P0** | Peter picks a concept and answers §6 | conductor | 30k | **Done 2026-12-06** (§6) |
| **P1a** | Census: every registry entry mapped to app and group; pill count per page (script, not by eye); every AI surface and `/api/ai` route | Haiku | 80k | Three tables in `docs/spec-calm-shell.md` |
| **P1b** | Spec: build order for P2 to P4, component API for the new primitives, schema for `feature_locks` | Sonnet | 120k | Spec committed; open questions listed |
| **P2a** | Primitives in `app/components/App/`: tab line, status dot, facts line, split button, PageHeader with one primary and ⋯. Stock `ui/` untouched. `ui-kit.vue` shows them. | Sonnet | 150k | Kit page renders; lint clean |
| **P2b** | Audit `pill-budget` (ratchet) in the audit kit; `docs/ux-standards.md` gains the §3 rows | Sonnet | 80k | `pnpm audit:pill-budget --check` passes at today's baseline |
| **P2c–g** | Migrate pages, one app per package: Homes, Work, Money, Community, Today and Setup. Disjoint files, so two may run at once in separate worktrees. | Sonnet | 150k each | Baseline lowered in the same commit; screenshots at 375 and 1440 |
| **P2r** | Review | Opus | 80k | Full suite and typecheck once; before and after counts in the run log |
| **P3a** | `featureState` resolver, `ai` keys, `requireFeature` on `/api/ai/*` and crons, "off means off" test | Sonnet | 150k | Test green; AI off in the demo shows no AI surface |
| **P3b** | Operator lock: schema script with `--dry-run` (**Peter approves the apply**), `/ops` control, types regenerated | Sonnet | 120k | Locked row cannot be flipped by an org admin, server-side |
| **P3c** | Features page rebuilt | Sonnet | 100k | Every key in `ALL_MODULE_KEYS` has a row |
| **P3r** | Review | Opus | 60k | Suite once; permission check of the lock route |
| **P4a** | Registry: `app` and `group` on entries; five-app layouts per role; role presets for the phone's four tabs. No visual change yet. | Sonnet | 150k | `nav-hubs` test covers every route |
| **P4b** | Rail and floor list at desktop behind a per-person switch (old dock stays the default) | Sonnet | 200k | Both shells work from one registry |
| **P4c** | Phone and tablet: tab bar, More, page-list sheet | Sonnet | 150k | Checked at 375, 768, 1023 |
| **P4d** | Make it the default; retire `Dock.vue`, `SubNav.vue` strip code and the dock-order preference | Sonnet | 100k | No dead imports; audits pass |
| **P4r** | Review and walkthrough with Peter | Opus | 100k | Screenshots, light and dark, four widths; any admin page in two clicks |

Order: P1, then P2 and P3 side by side (different files), then P4. Stop after any phase and the app is better than before.

## 6. Decisions for Peter

1. **Which shell?** **Decided 2026-12-06: A, rail and floors.**
2. **Who is "admin" for switching features off?** **Decided 2026-12-06: both layers.** Org admins switch; the operator can lock.
3. **Board: a sixth app, or a group inside Community?** **Decided 2026-12-06: a group inside Community,** shown only to board seats and admins.
4. **AI: one master switch, or master plus four children?** **Decided 2026-12-06: master plus children** (`ai_ask`, `ai_draft`, `ai_notices`, `ai_director`).
5. **May the floating dock leave the desktop?** **Decided with 1: yes.** A rail replaces it there; the phone keeps a floating bar.

## 7. How the conductor runs it

Same conventions as [plan-funds-and-ar.md](plan-funds-and-ar.md) §8. In short:

- The conductor writes no code. It reads this file, run-log entries and `git diff --stat`, and opens a file only to settle a question.
- One package, one fresh nested session, never a fork of the conductor. A worker sends searches to Explore subagents and reads only what its brief names.
- A worker reports in ten lines: what changed, the check it ran and the result, what is left. At 80% of budget it commits and stops.
- Checks sized to the change: per package, lint and tests on touched files and the route's own audits. The full suite and typecheck run once, in the phase's review.
- Schema and permission changes are prepared with `--dry-run` and applied only when Peter approves that action.
- Commit to local `main` (or a worktree branch merged at phase end). Never push.
- One writer per set of files. Run `git status` first; if another plan is working in the main checkout, use a worktree.
- One phase per conductor run. Update §8 and stop.

**Brief template**

```text
You are running package <ID> of docs/plan-calm-shell.md in the HOA Connect repo. Model: <Haiku | Sonnet | Opus>.
Budget: <N>k tokens. Read docs/spec-calm-shell.md section <S> and only the files it names.
Do not survey the repo; send any search to an Explore subagent.
Done means: <the package's done-when line>.
Constraints: never edit app/components/ui; never raise an audit baseline; no schema apply without Peter.
Finish with a ten-line report and a local commit. Do not push.
```

## 8. Run log

**P1a census (Haiku), 2026-12-06, `bfb55d7f`.** About 119k of the 80k budget. The registry has 98 entries, not 104 (six of the `{ id:` matches are dock groups). AI routes are in `core/server/api/ai` (34 files). 21 have an org role gate, none has a feature gate, and 13 have neither. The static pill count (2 to 9 per page) misses layout chrome, so P1b moved the real measure into the audit.

**P1b spec (Sonnet), 2026-12-06, `7558f335`.** About 128k of the 120k budget. Rules and governing documents (4 entries) go to Community / Publish. Board shows to admins and `money:read`; residents keep Roster, Who handles what and Ledger through `fallbackGroup: publish`. It lists 9 P2/P3 file conflicts in spec §3. P3a's AI gates land after P2's page edits, and P2g runs after P3a and P3c. Five registry `needs` keys (`projects`, `funds`, `receivables`, `bank_feed`, `quickbooks`) have no `MODULE_GROUPS` row. There are 15 open questions in spec §7, each with a recommendation; the conductor takes the recommendations unless Peter overrides. Only `audit:all` ran (pre-commit hook, green); the spec is docs only.

**Conductor review.** Read spec §7. The recommendations are consistent with §6. Peter's ruling (2026-12-06): take every §7 recommendation, except that `projects` gets its Features row under Work (Q9). P1 is closed.

**P2r review (Opus), 2026-12-06.** About 80k of the 80k budget. Suite 498 files / 8464 tests green; `audit:all` 29 green; typecheck has the 2 known `useModules.ts` errors plus one P2g defect, now fixed: `UsersPage` still called the deleted `getStatusBadgeClass` in the "members without accounts" list (a runtime error on that tab); it is an `AppStatusDot` now. Other fixes: the AI wallet meter on compose and the Members email-bounce chip (a CSS `9999px` the audit cannot see) are no longer pills. The uncommitted `governing/[document].vue` edit (status badges to plain text) was finished P2f work and is committed here. Baselines: pill-budget 117 → 116, filter-pills 8 → 4.

| Gate / page | P2b | P2c | P2d | P2e | P2f | P2g | P2r |
|---|---|---|---|---|---|---|---|
| pill-budget sites | 413 | 377 | 306 | 235 | 158 | 117 | 116 |
| Homes: members (own+children / chrome) | 28 total | 19 | | | | | 12 / 7 |
| Work: requests | 16 | | 8 | | | | 1 / 7 |
| Money: payments | 29 | | | ? | | | 11 / 7 |
| Community: compose / polls/[id] | | | | | not done | | 44 / 7, 37 / 7 |
| Setup: users | | | | | | ? | 5 / 7 |

Browser, 1440, `main` only, above the fold (pills / controls): members 3 / 11 (Add, Invite, Import), requests 0 / 4, payments 0 / 4, compose 3 / 23 (email class segmented, Draft with AI, Add), users 1 / 10. No horizontal overflow. At 375 (checked after the commit): members 4 / 12 (adds the `PhoneFold` "Summary" toggle, an `AppButton`), requests 1 / 5 (Summary), payments 2 / 6 (Summary, "Income vs expenses"), compose 0 / 5, users 1 / 11 (Manage Members); no horizontal overflow on any. The phone sub-navigation strip above the title is a pill strip (chrome, P4). Every pill left at 375 is an `AppButton` on the default radius (point 1).

What is left, for the conductor:
1. **`AppButton` is a pill by default** (`app/components/App/button-variants.ts:47`, `rounded-full`). Every remaining page-owned pill on Members (12), compose and polls is an `AppButton` without a radius override; P2 packages added per-tag `rounded-md` instead. Plan §3 says actions are 8px, so the one-line fix is `rounded-full` → `rounded-md` there; it changes every button in the app, so it is a design call, not a review fix. Members cannot reach 0 without it. Peter's ruling (2026-12-06): leave it for P4.
2. **Chrome is 7 on every signed-in page** (`AppSubNav` weight 5, a `Nav` button, the posting-paused banner button): navigation pills that belong to P4.
3. **Compose and polls** are editor forms, not list pages, so the 8-control rule does not apply; their pills are actions (`AppButton`, point 1) and two form choices (`AppSegmentedControl` for email class, decision kind and results visibility). No navigation or status pills remain on them.
4. **The page report's `controls` column counts chrome (14) and the whole page**, so every page reads "over"; the browser numbers above are the real above-the-fold measure. Requests and payments meet 8; members (11) and users (10) do not, mainly the filter selects and row actions near the top.
5. P2e and P2g commit bodies left page before/after numbers out ("see commit run", "?" above).

**P3 feature control (Sonnet), 2026-12-06.** P3a `74439490`: `featureState` resolver, `requireFeature` on every `/api/ai/*` route and the crons, the `ai` master key plus four children. P3b `709d61f8`: operator lock route (`features.write`, App Admin only) and `PATCH /api/hoa/modules/:key`, which refuses a locked key with 403. P3b apply `70ab14be`: `hoa_organizations.feature_locks` created on the instance (Peter approved in the session: "Apply it") and types regenerated. P3c `fba81fa8`: Features page, one row per key (31), no Save button. Deferred gates `94d7da8b`: only 3 of the 10 C2/C3/C5 files needed a gate (Board Room plan drafting, `ai/EntityCard`, the home stack's Propose). The other seven were false matches ("director" as a board title) or already gated.

**P3r review (Sonnet, in the P3a session; the plan asks for Opus), 2026-12-06, `0b5a77c3`.** Suite 8464 green, `audit:all` green, typecheck has only the 2 known `useModules.ts` errors. Three fixes: a lock read that failed open, five AI endpoints outside `/api/ai` (email and landing generate, governing suggest-flags, OCR, org ai-spend) now gated, and two composable tests. The permission matrix (admin, board seat, support, operator, signed out) against `feature-lock.post` and the modules PATCH passes with the real guards.

**Conductor close, 2026-12-06.** P2 and P3 are done on local main, not pushed. The workers ran several packages per session because Peter started each next package from the session's own wrap-up; the plan's one-package-per-session rule was not kept, and only P2r ran on Opus. Open, for Peter or P4:
- Directus field permissions: exclude `feature_locks` (and ideally `modules`) from the org-admin role's update. This is a permission change and needs Peter's approval.
  - **Done 2026-12-06** (`pnpm restrict:feature-locks`): `feature_locks` removed from HOA Admin update (#98) and create (#148); both were `["*"]`, now an explicit 77-field list, so new `hoa_organizations` fields must be added to those rows. `modules` followed the same day after a search found no client or user-token write to it (every `modules` write is an app-token route); fields lists are now 76.
- P3c put the Projects row under Community because no Work group exists yet. Spec Q9 says Work; move it when P4a names the groups.
- `AppButton` defaults to `rounded-full` (`button-variants.ts:47`). Members cannot reach 0 pills without changing that default, which touches every button in the app. Peter (2026-12-06): change it in P4, not before.
- The 375-wide browser check was skipped in P2r.
- Two near-simultaneous switch toggles can still lose one save (the PATCH reads, then writes one JSON).

**P4a registry (Sonnet), 2026-12-06.** All 98 entries (and pinned pages) carry `app`, `group` and, for `board`, `responsibilities`, `ledger` and `responsibilities-mgr`, `fallbackGroup: "publish"`, exactly as spec §2c. New in `registry.ts`: `NAV_APPS` (six apps, Setup `foot`, Board a group with `need: money:read`), `APP_LAYOUTS`, `placeEntry`, `groupShown`, `appPagesFor(layout, ctx)` (the rail's grouped lists), `PHONE_APP_SLOTS` and `phoneAppSlots`. `useNavContext` exposes `appPages` and `phoneApps`; `useSectionNav` exposes `appPageList(appId)`. No `needs` changed (`nav-gate-baseline.json` untouched). Projects now sits in a new Work group in `MODULE_GROUPS` (Q9). Checks: `nav-*` and `modules-form` tests green (471), lint clean on touched files, typecheck shows only the 2 known `useModules.ts` errors. Not done on purpose: `NAV_LAYOUTS` and `DOCK_GROUPS` still drive today's dock and sub-nav (no visual change); the dock's groups differ from the apps (Board is its own dock group, Requests and Projects sit in Community), so deriving them would move pages. P4d retires them. For P4b: use `appPagesFor`, not `DOCK_GROUPS`.

**P4b rail and floor list (Sonnet), 2026-12-06.** Opt-in per person (Appearance › Sidebar navigation, `app_prefs.shell = { rail, list }`, no schema change); the dock stays the default. At 1024px and up the rail and page list replace `AppDock` and `AppSubNav`; below that nothing changes (P4c). `Nav.vue`, `Dock.vue`, `SubNav.vue` untouched: the layout pads its whole column. Spec §4 gives no Rail API or collapse rule, so P4b set them: `AppRail { items: RailItem[], activeId, collapsed }` emits `select`, `expand`; `AppFloorList { title, groups: FloorGroup[], activeId, collapsible }` emits `select`, `collapse` (P4c can reuse it in a sheet with `collapsible` off). Data: `core/shared/nav/shell.ts`, `useCalmShell`, `useShellBadges`. The list opens by default, hides by its button, reopens from the rail, and the choice is saved. Checks: `calm-shell`, `nav-*`, `app-prefs` tests (508), lint, three audits. Walked at 1440 and 1024 on demo as admin, and as the admin's member preview (not a real resident sign-in). For P4d: a resident's published roster is labelled "Board" under Publish (spec calls it Roster).

**P4c phone and tablet (Sonnet), 2026-12-06.** Same switch as P4b; below 1024px `AppTabBar` (the role's phone apps plus More) and `AppPageListSheet` (on `AppBottomSheet`, reusing `AppFloorList`) replace the dock and section strip. The page title opens the app's list; so does tapping the open app's tab, which covers a scrolled-away title and untitled pages (`Nav.vue`'s compact title is not clickable). More lists the other apps' pages and is hidden when none are left. Also touched: `AppHeaderOutlet` (`titleMenu` prop), `useCalmShell` (`enabled`, `compact`), the switch's description. The committed `manager` preset has three apps (Today, Work, Money), not four. Checks: `calm-shell`, `page-list-sheet-focus`, `bottom-sheet-keys`, `nav-*` tests, lint, three audits. Walked at 375 and 768 as admin and 1023 as the admin's member preview (no real resident sign-in); no horizontal scroll; manager hat not walked. For P4d: Today is a one-app list for admins, and the settings copy still says "Sidebar navigation".

**P4d default and retire (Sonnet), 2026-12-06.** The rail (1024px and up) and tab bar are the only shell. Deleted `Dock.vue`, `SubNav.vue`, `useDockApps`, `useOrderPref`, the "Sidebar navigation" and "Show app names" switches, `PHONE_SLOTS` and their CSS; stored preference keys are left alone. "+ New" now shows on phones (icon only), since it lived in the dock's Apps card. `AppButton` defaults to `rounded-md`; the per-tag overrides stay. "Board roster" per Q2. The manager preset keeps three apps, as §2c says. Baselines: pill-budget 116 → 112, raw-buttons 288 → 287. Also fixed two tests red since P4a/P4b (pinned-page shape; `useCalmShell` now reads width from `useWidthClass`) and moved `check:phone --role` route discovery to the tab bar (not run). Kept: `HeaderMore.vue` (PageHeader uses it); `NAV_LAYOUTS` and `DOCK_GROUPS`, still read by `useAppNav` (page transitions), `useSectionNav` (Spotlight), `manage/index.vue`, `navEntriesFor`, and `hubLabelForPath`/`dockLabelForPath` (page eyebrows). Checks: `tests/shared` and `tests/components` 3785 green, `audit:all` 29 green; typecheck and the full suite not run. Walked demo as admin at 1440 and 375. For P4r: admins' Today lists three pages (Overview, Building, Activity), not one; the dock's phone-only `NAV_LAYOUTS.sheet` extras (My home, a resident view of Board, Documents, Vendors for an admin) have no calm-shell equivalent; an "Unauthorized" toast showed at 375 and was not traced; `.mat-blur-capsule`, `--theme-nav-capsule-bg` and the `scripts/browser/verify-p2/p3b` dock selectors are dead.

**P4r review (Opus), 2026-12-06.** Checks once: full suite 8587 tests, 11 red, all in `nav-registry.test.ts` and all from this review's own Vendors fix (below), now green (415 in the two nav files). Typecheck: only the two known `useModules.ts` errors. `audit:all` 29 green; no baseline moved. Findings from P4d: (a) the "Unauthorized" pill is not the app's: it is the Nuxt DevTools dock (`devframes-dock-embedded`, dev only) asking for its one-time password. In 32 walked views (four personas, light and dark, 375/768/1024/1440) the app made no 401 or 403 request and showed no toast or error. (b) Of the dock's phone-only `NAV_LAYOUTS.sheet` extras, My home is Today's Overview (`/`), and Board roster and Documents sit under Community › Publish for a resident (`/board` is Community › Board for an admin, and an admin's Documents is `/admin/documents`). A resident's Vendors had no place, so `vendors` joined `NAV_LAYOUTS.member` and lands in Homes through its registry `app`. `sheet` is now read by nothing; its comment says so. (c) Removed `.mat-blur-capsule`, `--mat-blur-capsule`, `--theme-nav-capsule-bg` with its three contrast pairs, and stale dock comments. `verify-p2-nav.cjs` lost its dock, SubNav and App Library checks and the dock-prefs write; `verify-p3b-queue.cjs` reads the Community rail badge. Neither was run. (d) An admin's Today lists Overview, Building and Activity, which matches §2. Walkthrough (Playwright on the dev server, real persona sign-ins through `/api/demo/login {role}`: admin, manager, owner as resident, board as seat): no sideways scroll anywhere. The Board group shows for the admin and the seat, never for the resident or the manager. At 1024 and up every admin page is two clicks away (rail, then list; 51 pages across six apps). On a phone every page is now two taps too: Peter asked (same day) that a tab open its app's page list instead of landing on the first page. `AppTabBar` takes `listed` (apps with more than one page) and emits `open`; a one-page app (a resident's Today) still navigates. Checked at 375 as admin: Today › Money opens Money's seven pages, and Payments lands with Money marked current. AI off on the Features page left no assistant entry and no AI spend row at 1440 or 375; switched back on. Screenshots (41 PNGs) are in the review session's scratchpad, `/private/tmp/claude-501/s/662074397920/scratchpad/shots/`. Left for Peter: `NAV_LAYOUTS`/`DOCK_GROUPS` still feed transitions, Spotlight and eyebrows (P4d kept them on purpose); the browser `verify-p2`/`p3b` scripts are unrun since the dock went.

**P4e one source (Sonnet), 2026-12-06.** `NAV_LAYOUTS`, `DOCK_GROUPS` and `NAV_LAYOUTS.sheet` are deleted. `APP_LAYOUTS` names each layout's apps and `LAYOUT_PAGES` its pages. Transitions use `transitionOrder` (rail order, then list order, so a resident's pages in one app now floor-slide), eyebrows and the page crumb use `appLabelForPath` (the app's name, or Board for the Board group), Spotlight reads `appPages`, and `/manage` reads `LAYOUT_PAGES.manager`. Rails are unchanged for admin, setup, resident, seat and manager; a helper's Work and Publish rows reorder slightly. Eyebrows that change: Requests and Projects Community → Work (all roles); Ledger (`/ledger`) Money → Board, or Community for a resident; Rules and Governing documents (admin) Board → Community; Activity Board → Today; Moderation Community → Work; a resident's Roster and Responsibilities, and a manager's Responsibilities, Board → Community. The crumb now names the app where a resident's or manager's used to name the page. `nav-gate-baseline.json` unchanged. Checks: `tests/shared`, `components`, `composables` green (4092), lint, typecheck (the 2 known `useModules.ts` errors), `audit:all` 29 green; `verify-p2-nav` 48/48 and `verify-p3b-queue` 38/38 on the dev server (launched with Playwright's `chromium` channel; the headless shell crashed). Walked demo as admin at 1440 and 375.

**Conductor final, 2026-12-06.** After P4r, Peter chose that a phone tab opens its app's page list (`a46dcd70`); a one-page app's tab stays a plain link (`1c35b1b2`). P4e (`caa8db48`, `2fb9f77e`) deleted `NAV_LAYOUTS` and `DOCK_GROUPS`. Final check, run once by the conductor: full suite 500 files / 8588 tests green, `audit:all` 29 green, typecheck only the two old `useModules.ts` auto-import errors (`useActiveHoa`, `computed`, there before this plan). Nothing in this plan is pushed. The plan is closed.

**Last loose ends, 2026-12-06.** `4370fee4`: the two `useModules.ts` typecheck errors are gone. The module key catalogue moved to `core/shared/features/module-keys.ts`, so the modules PATCH and the ops lock route no longer import an app composable; `useModules` re-exports it by name. Typecheck is at 0. Then the race listed at the conductor close: the modules PATCH now saves one switch per community at a time on each server, and the Features page no longer resets a switch whose own save is still running. A new test saves two switches at once; it fails without the fix. The 375px check P2r skipped was covered by P4r's walk. Nothing from this plan is still open.
