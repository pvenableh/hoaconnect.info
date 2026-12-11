# Home, option A: "Focus"

_One of three competing directions for the organization home (A Focus, B Brief, C Trim). Plan only;
nothing here is built. Mock-up: `docs/home-mockups-focus.html` (open from disk)._

**The idea in one line:** the home answers "what do I need to do now?" and nothing else. One hero
(the single most important next action, with its button), at most three more things under it, then
What's new. Everything that is a number, a chart, a shortcut or a menu leaves the home for the page
that owns it.

---

## (a) What each role sees today, counted

Counted from the code as of `c4de6849`: `app/components/pages/DashboardPage.vue` (admin),
`app/components/pages/MemberDashboardPage.vue` (everyone else), the bands in `app/components/Home/`,
and the role config `core/shared/home/roles.ts`. "Blocks" are separately headed sections or cards a
person scrolls past. "Fixed controls" are buttons and links that are there whatever the data (row
actions come on top, one or two per row). Defaults assumed: every module on, default widgets visible.

| Role | Blocks on the home | Fixed controls (before any row) | Rows with their own actions | The same fact shown more than once |
|---|---|---|---|---|
| **Admin** | **19**: title · Overview/Building tabs · key-figures strip · Setup health · Waiting on acknowledgment · Forms to sign (+ upgrade card) · the stacks band (Decide / Do / Know piles) · install card · What's new · chart rail (5 glances) · edit toolbar · 8 default widgets (Quick actions, Shortcuts, Key stats, Owners vs Tenants, Activity timeline, Email activity, Recent documents, Recent emails) | **≈34**: 2 tabs · 3 figure links · stacks head + 2 "one at a time" walks · 5 glance links + hide-rail · Background cycle · Customize · 5 Quick actions · up to 9 Shortcuts · View all documents · (+5 hidden widgets in the gallery, each with Add) | Stacks rows: Approve / Propose / Dismiss / Open; ack and form rows open sheets | **Members** ×4 (figure, Key stats, donut, Shortcuts) · **documents** ×4 (What's new, Recent documents, Key stats, Quick actions) · **email** ×5 (rail, Activity timeline, Email activity, Recent emails, Key stats) · **past due** ×2 (figure, rail) |
| **Manager** (no residency) | **10**: greeting + chip · tabs · Needs you queue (8 rows) · assignee drag strip · At a glance (load bars, response sparkline) · What's new (announcements + documents cards) · Your portal (8 tiles) · My Household · Contact management | **≈17**: 2 tabs · Building feed · View all · 8 portal tiles · Manage household · phone · email · "All N open" | each queue row: open + Move to… select + drag | The **portal grid and My Household render for a manager with no home here** (only the header pills check residency) |
| **Board** (owner on the board, the usual case) | **17**: greeting + 2 chips · Pay dues / Submit a request pills · tabs · approvals (5 rows, signature rings) · Waiting on acknowledgment · Forms to sign tracking · Acknowledge · Sign · Needs you (balance, votes) · Your requests · At a glance (arrears meter, collections trend, vendor heatstrip, paid ring, balance sparkline, next meeting + RSVP) · What's new (2 cards) · Board stat cards (3) · Your portal (8 tiles) · My Household · Board member status · Contact | **≈22**: 2 pills · 2 tabs · Building feed · View all · RSVP ×3 · 8 tiles · Manage · Your spaces · phone · email · All N waiting | Approve / Decline per approval · Pay · Vote · Sign · Acknowledge | **Balance** ×4 (Pay pill, balance row, paid ring, sparkline) · **Payments** ×3 (pill, row, tile) · **members** ×2 (board stat cards vs. the admin's figures) |
| **Team** member (owner who helps) | **13**: header + pills · tabs · Needs you tasks (8) + See all · area queue · owner's Needs you · At a glance (team ring, week strip, owner's ring/sparkline/meeting) · What's new · portal · household · contact | **≈20** | check off a task · Pay · Vote | Tasks ×2 (list, ring) |
| **Owner** | **11**: logo + greeting + chip · Pay dues / Submit a request pills · tabs · Acknowledge · Sign · Needs you (balance + Pay, votes + Vote) · Your requests · At a glance (paid ring, balance sparkline, next meeting + RSVP) · What's new (Announcements, Recent documents) · Your portal (8 tiles) · My Household · Contact | **≈21**: 2 pills · 2 tabs · Building feed · View all · RSVP ×3 · 8 tiles · Manage · Your spaces · phone · email | Pay · Vote · Sign · Acknowledge | **Pay** ×3 (pill, row, tile) · **balance** ×3 · **requests** ×3 (pill, Your requests, tile) |
| **Tenant** | **10**: greeting · Submit a request pill · tabs · Acknowledge · Your requests · At a glance (status track per request, next event) · What's new · portal (7 tiles) · household · contact | **≈17** | Acknowledge (swipe) | **Each open request ×2** (Your requests row and its status track card, `request-status-track` + `my-requests`) |

So a resident meets 10 to 17 blocks and around 20 standing choices before anything they owe, and the
admin meets 19 blocks and about 34 standing controls, with the community's members, documents and
mail each shown four or five times. That is the "too many options" in numbers.

Two smaller findings while counting:
- The **Activity timeline** widget (default on) is not real: `DashboardPage.vue` feeds it
  `documents: 0` and `members: 0` for every day; only the email line is data.
- The admin's Needs band has **no money approvals**: they live on the board's member home only, so an
  admin who is not on the board never sees "approve this expense" on the home today.

---

## (b) The Focus home, per role

### The shape (every role)

```
Good morning, Dana                              [ one header action ]
One facts line (admin, manager only)

┌───────────────── HERO ─────────────────┐
│ eyebrow: why now ("Due Friday")         │
│ The one thing, in words                 │
│ one line of context                     │
│ [ Primary verb ]   secondary link       │
└────────────────────────────────────────┘
Also needs you                       See all 9
  row · row · row                    (cap 3)

What's new                           See all
  4 rows

Questions? Harbor Management · (555) 201-4400 · email     (residents)
```

- **Hero**: one item, its verb as the filled primary button (the only one on the page besides the
  header action). The verb runs where you are: the Pay sheet, the Vote sheet, the Sign sheet, the
  approve confirm, Acknowledge, the request slide-over. All of these exist today
  (`HomePaySheet`, `HomeVoteSheet`, `SignForms`'s sheet, `BoardNeeds.decide`, `Acknowledge`,
  `useAppSlideOver("request")`). When it is done, the next item rises into the hero: this is the
  stacks' "one at a time" walk made the default rather than a mode.
- **Also needs you**: the next three, ranked, each with one verb or a chevron. "See all N" opens a
  bottom sheet with the full ranked list (grouped by hat for multi-hat people), each source capped at
  five with a link to its own page ("All 31 open requests").
- **What's new**: four rows (announcements, documents, and for admin/board the stacks' Know pile:
  insight notices and saved briefing headlines). "See all" goes to the Building feed (`/feed`).
- **Header action**: one, top right, per the calm-shell shape rule. Admin: `New ▾`
  (`AppSplitButton`: Announcement, Email, Document, Invite member) — this is where Quick actions go.
  Residents: `New request`. Manager, board, team: none (their work arrives; it is not started here).
- **Facts line** (`AppFactsLine`, one sentence, each number a link): admin and manager only, e.g.
  "$4,180 past due · 12 open requests, 2 over 30 days · 3 unread". See (d) for why this survives.

### How the hero is chosen

Every source becomes a `FocusItem { kind, hat, tier, due?, age?, title, why, verb, open }`. One pure
ranker, `rankFocus`, sorts them:

| Tier | Meaning | Examples |
|---|---|---|
| **0 Blocking** | Something is broken or money is at risk | Setup health "bad" (billing lapsed, payouts off) · owner's balance overdue · approval waiting only on you and older than 7 days |
| **1 Due soon** | Has a date within 3 days, or is past it | Dues due ≤ 3 days · acknowledgment or form due · vote closing · task due today · request past its SLA (manager) |
| **2 Waiting on you** | Needs you, no date pressure | Approvals · AI proposals (Decide) · queue rows · tasks · forms or notices without a due date |
| **3 Soft** | Worth doing, nothing breaks | RSVP for a meeting in the next 14 days · unread channel conversations · area-queue counts (team) |

Within a tier: overdue first, then soonest due, then oldest. Ties go to the higher hat
(`HOME_ROLE_ORDER`: admin, manager, board, team, owner, tenant). **Tier 3 never takes the hero while
tier 0 to 2 has anything**, and never takes it at all for admin and manager (an unread chat is not
"the most important thing"); for them, tier-3-only means caught up, with the soft items as the list.

Two rules the code forces (see "Challenges" below):
1. **Settle, then pick.** Every source is `server: false` and answers at a different moment. The hero
   is chosen once all of this person's sources have answered (a fixed-height skeleton until then),
   and it **does not change while on screen** unless the person acts on it. New arrivals join the list.
2. **The hero is never something waiting on someone else.** A resident's own open request is not a
   need (today's code already keeps it out of "Needs you"); it shows as one line under the list:
   "2 of your requests are in progress →".

### Admin (running community)

- **Sources**: Setup health issues · money approvals (new for the admin: today only the board home has
  them) · stacks Decide (AI proposals, notices with a proposed action) · stacks Do (overdue requests,
  lapsed vendor cover, unwritten minutes) · acknowledgment/form tracking when a due date is ≤ 3 days
  and people are missing · unread channels (tier 3).
- **Typical hero**: "Approve the Bayside Roofing invoice — $12,400, waiting on you and Sam since
  Tuesday" [Approve] · Decline. Or, tier 0: "Card payments are off — payouts need a bank account"
  [Finish payouts].
- **Capped list**: e.g. "3 requests over 30 days" [Open] · "Pool rules notice: 14 haven't
  acknowledged, due Friday" [See who] · "Draft reminder for 6 past-due owners (proposed)" [Review].
- **Caught up**: "You're all caught up." + "Nothing needs a decision. 12 requests are moving with your
  team." + one quiet plan suggestion if the plan lacks a feature (see (d)) + `New ▾` remains.
- Setup (not yet launched): unchanged. `HomeSetupChecklist` is the home until Go live.

### Manager

- **Sources**: the delegated queue (`useManagerHome`), oldest first; approvals if they hold
  `money:read` in an area; unread channels (tier 3).
- **Hero**: the oldest request past its SLA: "Leak under unit 4B's sink — waiting 6 days, unassigned"
  [Reply] · Assign. Reply opens the request slide-over (today's row click); Assign opens the existing
  "Move to…" picker as a menu.
- **List**: next three queue rows with age and state; "See all" sheet shows 5, then "All 31 open" →
  `/manage/inquiries`. The drag-to-person strip leaves the home (it stays in Inquiries).
- **Facts line**: "31 open across 3 communities · median 14 h to finish this month."
- **Caught up**: "Your queue is clear." No portal, no household: the manager with no home here no
  longer gets a resident's page.

### Board member

- **Sources**: approvals (`/api/org/money/approvals`, with who has signed) · votes · acknowledgment and
  form tracking (due soon) · plus their owner or tenant sources.
- **Hero**: "Approve the 2027 landscaping contract — needs 2 of 3 signatures; Priya signed" [Approve] ·
  Decline · the record opens over the home as today.
- **List**: other approvals, a vote closing Thursday, "Pool rules: 14 haven't acknowledged".
- **Caught up**: "Nothing needs the board right now." The arrears meter, collections trend, vendor end
  dates and member counts are on Insights (c).

### Team / committee member

- **Sources**: my tasks (`myOpenTasks`) · my area queue counts (`teamQueueRows`, only non-zero) · plus
  their residency sources.
- **Hero**: the soonest-due task: "Book the gutter cleaning — due tomorrow, Grounds committee" [Mark
  done] · Open.
- **List**: next tasks; "2 drafts waiting in Documents" (area queue, tier 3).
- **Caught up**: "No tasks are waiting on you." The ring and week strip move to the Tasks page header.

### Owner

- **Sources**: Up next's dues, polls, meeting (`buildUpNext`) · notices to acknowledge · forms to sign.
- **Hero** when a balance is due: "$385.00 quarterly dues — due Friday, Jan 15" [Pay $385] · View
  statement. When paid up and a vote is open: "Vote on the 2027 budget — closes Thursday" [Vote].
- **List**: "Sign the pet registration form — due Jan 20" [Sign] · "Acknowledge the pool rules"
  [Acknowledge] · "Annual meeting Jan 14 — will you come?" [RSVP].
- **Below the list**: "1 of your requests is in progress →" (only if any).
- **Caught up**: "You're all set. Next dues: $385 on April 15." (the one number an owner wants, from
  the same charges read) + `New request` in the header.
- If QuickBooks leads (`payable: false`): the hero says "Pay through Harbor Management's portal" with
  no Pay button, as today's code does.

### Tenant

- **Sources**: notices to acknowledge · forms to sign · RSVP for building events · a charge only if
  the tenant has one (as today's `hasOpenCharge`).
- **Hero**: "Acknowledge: Water shut-off Tuesday 9–1" [Acknowledge] (swipe on a phone still works).
- **Below**: "Your request 'Hallway light out' is in progress →" (the status track lives on the
  request page; it is no longer drawn twice on the home).
- **Caught up**: "You're all set." + `New request`.

### Multi-hat: a board member who owns (the common case)

One ranked list across both hats; the hero is the top item whichever hat it belongs to; every item
carries a small hat word ("Board", "Your home") only when the person holds two or more hats.

- Board approval overdue + own dues due next week → hero is the approval (tier 0 beats tier 1).
- Own dues **overdue** + an approval from yesterday → hero is the dues (tier 0, the late fee is theirs).
- The "See all" sheet groups by hat: Board (4) · Your home (2).

This keeps the existing rule ("hats add, never switch") but adds what the union lacks today: an order
between hats. Today a board owner gets the board's stack and then the owner's stack and works out
priority alone.

### Empty and loading states

- Loading: one hero-sized skeleton and three row skeletons; no "Nothing needs you" until every source
  answered (today's `needsLoading` rule, generalised).
- A source that fails reads as empty for the hero, but the list shows one line: "Couldn't load
  approvals. Retry" — so "caught up" is never claimed on a failed read.
- Caught up: `AppEmptyState`-shaped hero (check mark, one sentence, one sub-line), never a blank page.

---

## (c) What leaves the home and where it goes

| Today on the home | Goes to | Why |
|---|---|---|
| Key-figures strip (admin) | One `AppFactsLine` sentence under the title; the full figures on **Insights** | ux-standards: summary numbers are one facts sentence; cards only where numbers are the page's job |
| Chart rail (5 glances) | **Insights** (new, `/insights`, in the Today app beside Home) | Ambience, not action; its own comment calls it "not an analysis surface" |
| Widget grid, widget gallery, Customize, reorder (`useDashboardWidgets`) | **Deleted.** Charts worth keeping (Collections, Requests health, Occupancy, Email activity/engagement) become fixed sections of Insights; no per-person layout | A layout editor is a second product; no live orgs means no saved layouts to migrate |
| Quick actions widget | Header `New ▾` split button (admin) | One filled action, top right |
| Shortcuts widget (9 links + approvals badge) | **Deleted.** The rail and search already reach every area; the approvals count becomes items in the Focus list | It existed because the old dock was lean; the rail is not |
| Key stats, Owners vs Tenants | Insights (Community section) | Numbers, not tasks |
| Activity timeline | **Deleted** | Two of its three series are hard-coded zero |
| Recent documents / Recent emails widgets | Documents page / Communications page (both already list them); documents also in What's new | Duplicates |
| Channels widget | Messages rail app (exists since `ab71af5c`) | Duplicate |
| Background cycle (Waves / Orbs / Off) | Settings › Appearance (per device, as now) | Not a home control |
| Overview / Building tabs | Building feed is its own page (`/feed`, exists); registry `building` path changes from `/?tab=building` to `/feed`; What's new "See all" links there | Two views of one page read as two navigations |
| Board glance (arrears meter, collections trend, vendor end dates) | Insights (Money section, `money:read`); a vendor ending in ≤ 30 days becomes a Focus item via the existing "lapsed vendor cover" notice | |
| Manager glance (load bars, response time) | Insights (manager variant) | |
| Team glance (ring, week strip) | Tasks page header | It describes the task list; it belongs above it |
| Owner glance (paid ring, balance sparkline) | Payments page (the §6 "balance as a timeline" already planned there) | |
| Next meeting card + RSVP | A tier-3 Focus item while the RSVP is open; after answering it leaves | A meeting is a need only until you answer |
| Request status tracks (tenant/owner) | Request detail page; on the home a one-line "in progress" link | Drawn twice today |
| Pay dues / Submit a request pills | Pay is the hero when due; New request is the header action | Three Pay buttons become one |
| Your portal (8 tiles) | **Deleted.** The dock/rail (`navEntriesFor`) already lists the same areas, gated the same way | A second navigation |
| My Household card, Your spaces link | Profile (`/profile`, already the Manage target) | |
| Board member status card | Board page (`/board`) | |
| Board stat cards (members, owners, residents) | Insights (Community section) | |
| Contact management card | One footer line on resident homes: "Questions? Harbor Management · phone · email" | Residents need it; it is not a choice to make, so it stays, small |
| "Go to Admin Dashboard" (admin previewing as member) | The preview banner in `app/layouts/auth.vue` | Already there |
| Install card | Stays, below What's new ("below the work", §3.4) | |
| Forms-to-sign upgrade card (admin) | The caught-up hero's plan suggestion, and Insights' locked sections (d) | |

**Insights** (`app/pages/[slug]/insights.vue`): one calm page, fixed order, no customisation. Sections
appear only when their module is on and the person may read them: Money (past due, collected 12
months, arrears meter, vendor end dates) · Requests (open, age buckets, response time) · Community
(members, owners vs tenants, occupancy) · Mail (sent, opened, clicked). Audience: admin, board
(`money:read`), manager (their areas, the existing `activity-mgr` style grant). Residents have no
Insights; their numbers are on Payments.

---

## (d) Rationale, cost, risk, revenue

**Why it is simpler.** The home goes from 10–19 blocks to 3 (hero, list, What's new) and from about
20–34 standing controls to 2–4 (hero verb, See all, header action, feed link). The person never
decides where to look first; the ranker did. Every fact appears once on the home, and every number
lives on the page whose job it is. Duplicates found in (a) all disappear by construction.

**Why it is intuitive.** The home's question is the one people actually bring to it (a push or email
reminder lands on the very action it was about, because the hero and Up next rank the same things in
the same words). One filled button means a first-time resident cannot get it wrong. Acting on the
hero and seeing the next one rise is the stacks' best idea ("one at a time") without the mode.

**What it costs.**
- **The overview is gone for admins and the board.** Someone who opens the app to see "how is my
  community doing" gets a task, not a picture. Mitigations: the one facts line, the Insights page one
  tap away in the Today app, and the caught-up state saying what is moving. This is the direction's
  real bet and the main reason to pick B instead.
- **A ranker is a judgement the product now makes for people.** A wrong hero is worse than a long
  list, because it hides the right thing one tap down. The tiers are simple and tested, the list is
  right under the hero, and "See all" shows everything.
- **New engineering, not just deletion.** The hero needs every source as one typed list. Today each
  band component fetches and renders its own data; Focus needs adapters to a common `FocusItem`, a
  composable that gathers them, and the in-place verbs extracted from five components. That is most
  of the work (e).
- **No personal layout.** The widget grid's "your dashboard, your way" goes. With no live orgs no one
  loses a saved layout, but someone may miss it.

**Risks.**
- Hero flicker or layout shift as sources arrive (handled by "settle, then pick", a fixed-height
  skeleton, and no re-pick while visible).
- Slower first meaningful paint: the hero waits for the slowest source. Mitigated because Focus *drops*
  reads: the chart rail, widgets, key figures, board stat cards and member glances go, including the
  `limit: -1` email list and three per-collection glances (the memory note on serialized Directus
  reads applies: fewer reads, not just parallel ones). A later step can move the gathering into one
  server route built on `getRoleContextWith` if the remaining reads are still slow.
- Discoverability for residents without the portal grid: the rail/dock must carry it; worth one browser
  check per role on a phone.
- Tier rules need tuning with real use; keep them in one pure file with tests so changes are cheap.

**Revenue surfaces.** On the home today there is exactly one upgrade prompt: `HomeFormTracking`'s
`upgrade-prompt` line ("Forms to sign … See plans") on the admin home. The stacks' Decide pile is also
the visible face of the AI tier (proposals), and it never bills on mount.
- Focus **keeps** the AI tier's visibility and raises it: a proposal can be the hero.
- Focus **moves** the upgrade line into the caught-up state: when the admin has nothing to do, the
  hero's sub-line can carry one plan suggestion ("Collect signatures online with Forms to sign — on the
  Plus plan. See plans"). That is a better slot than today's (a line mid-stack, above work): it shows
  when attention is free, and it never competes with a task. One suggestion at a time, from
  `/api/org/forms/access`-style checks, picked by a small pure list.
- Insights can show a locked section for a module the plan lacks (e.g. Collections when payments are
  off), with "Turn on payments", the natural upsell for the payments revenue line.
- Net: same number of prompts (one), shown at a better moment, plus a new page that can sell modules.

### Challenges to the brief (what the code says, and what changed)

1. **"No At a glance" vs. the admin's lead figures.** The key-figures strip is the admin's only answer
   to "is anything on fire?" when nothing is assigned to them. Changed: it survives as one facts
   sentence (admin and manager only), not a band. Without it, caught-up admins would have to open
   Insights to learn there is $4k past due.
2. **"One most important action" across heterogeneous sources.** There is no shared item model today:
   `useStackItems` (admin), `buildUpNext` (resident), `/api/org/money/approvals` (board),
   `myOpenTasks` (team) and `useManagerHome` (manager) each shape their own rows. Changed: Focus adds
   a `FocusItem` type and pure adapters, reusing the stacks' `factKey` de-dup rule so one fact cannot
   be both hero and row.
3. **Async sources would make the hero jump.** All of them are `server: false`. Changed: settle-then-pick
   and a sticky hero (above).
4. **The admin's needs lack approvals.** Changed: money approvals become an admin source too, so
   "approve an expense" can be an admin's hero as the brief imagines.
5. **"Answer a request" is not one action for a manager with 30.** The hero is the oldest past SLA, and
   the rest are a link to Inquiries, not a home list of 30.
6. **Own requests are not "needs you".** Kept out of the hero and list (as the code already separates
   them), shown as one "in progress" line.
7. **Setup.** Pre-launch admins keep `HomeSetupChecklist` as their home; Focus is the running home only.

---

## (e) Implementation plan

Each step is one commit, tests green at each. "‖" marks steps that can run in parallel sessions; the
rest are in order. All paths are under the repo root. No step edits `app/components/ui`.

1. **Focus model and ranker (pure).** Add `core/shared/home/focus.ts`: `FocusItem`, `FocusTier`,
   `rankFocus(items, roles)`, `pickHero(ranked, { allowSoftHero })`, `FOCUS_LIST_CAP = 3`, hat labels.
   Tests: `tests/shared/home-focus.test.ts` (tier order, due/age order, hat tie-break, tier 3 never
   heroes for admin/manager, de-dup by `factKey`, multi-hat grouping).
2. **Source adapters (pure).** Add `core/shared/home/focus-sources.ts`: `fromUpNext`, `fromApprovals`,
   `fromAcknowledgments`, `fromForms`, `fromFormTracking`, `fromAckPending`, `fromTasks`,
   `fromTeamQueue`, `fromManagerQueue`, `fromSetupIssues`, `fromStackItems`, `fromUnread`. Each maps an
   existing row type to `FocusItem` with its tier and verb. Tests: `tests/shared/home-focus-sources.test.ts`.
3. ‖ **Extract the in-place verbs** so the hero can call them: `core/app/composables/useApprovalDecide.ts`
   (from `Home/BoardNeeds.vue`'s `decide`), `app/components/Home/SignSheet.vue` (from `Home/SignForms.vue`),
   `useAcknowledge` (from `Home/Acknowledge.vue`). The old components call the extracted pieces;
   behaviour unchanged. Tests: existing ones keep passing; add one for `useApprovalDecide`'s refresh.
4. **Gatherer composable.** `core/app/composables/useFocusHome.ts`: given the role context, starts only
   the sources the roles need (config in step 6), maps them through step 2, exposes
   `{ hero, list, total, settled, failed, all, act }`; settle-then-pick and sticky hero. Tests:
   `tests/composables/useFocusHome.test.ts` with stubbed sources (late source does not swap the hero;
   failure never yields "caught up").
5. **Focus components.** `app/components/Home/FocusHero.vue`, `FocusList.vue` (cap + See-all
   `AppBottomSheet`, grouped by hat), `FocusCaughtUp.vue` (with the optional plan suggestion),
   `FocusFooter.vue` (resident contact line). Verbs wired to the sheets from step 3 and the existing
   `HomePaySheet` / `HomeVoteSheet` / request slide-over. Component test for the cap and See all.
6. **Role config to Focus.** Rewrite `core/shared/home/roles.ts`: drop `GlanceKey`, `glance`, `lead`
   and the reorder acts; each role lists its Focus `sources` and whether it gets the `facts` line;
   `homeForRoles` unions sources and keeps the order. Update `tests/shared/home-roles.test.ts` (the
   three admin/glance pins become source and facts pins).
7. **Shell.** Rewrite `app/components/Home/Page.vue` to three slots (hero+list, feed, footer) plus the
   facts line; remove the `hideGlance` prop and the `HomeStacks` / `HomeGlanceRail` fallbacks.
8. **Admin page.** Rewrite `app/components/pages/DashboardPage.vue` onto the shell (≈609 → ≈120 lines):
   delete the tabs, widget grid, gallery, edit toolbar, chart rail, ambient layer, and the
   documents/emails/channels/announcements reads that only fed widgets. Header gets `New ▾`
   (`AppSplitButton`). `HomeWhatsNew` gains the Know pile rows.
9. **Member page.** Rewrite `app/components/pages/MemberDashboardPage.vue` onto the shell (≈1244 →
   ≈300): delete the hero pills, tabs, glance cards, board stat cards, portal grid, household card,
   board status card, contact card (→ footer), admin link; keep the pay/vote/request sheets.
10. ‖ **Insights page.** `app/pages/[slug]/insights.vue` + `app/components/pages/InsightsPage.vue`:
    Money, Requests, Community, Mail sections built from `useHomeGlances` and the existing
    `DashboardCollectionsWidget`, `DashboardRequestsHealthWidget`, `DashboardOccupancyWidget`,
    `DashboardEmailActivityChart`, `HomeBoardGlance`, `HomeManagerGlance` (moved, not rewritten).
    Registry: add `insights` (Today app) in `core/shared/nav/registry.ts` for admin, `money:read`, and
    the manager area grant. Tests: the registry's visibility tests per role.
11. ‖ **Building feed off the home.** Registry `building` → `/feed`; a `?tab=building` visit redirects to
    `/feed`. Test in the registry suite. (Independent of 7–9; land before or after.)
12. ‖ **Appearance.** Move the Waves/Orbs/Off control to Settings › Appearance; `useHomeAmbient` and
    `HomeAmbientBackground` stay only if the owner wants the backdrop on Insights, else delete both
    and `tests/composables/useHomeAmbient.test.ts`.
13. ‖ **Glances to their pages.** `HomeTeamGlance` into the Tasks page header; owner's paid ring and
    balance sparkline into the Payments page. Small, independent of each other.
14. **Delete the dead.** `Home/ChartRail.vue`, `GlanceRail.vue`, `KeyFigures.vue` (if Insights doesn't
    reuse it), `Stacks.vue`, `Stack.vue`, `StackItemRow.vue`, `StackClearWizard.vue`, `UpNext.vue`,
    `BoardNeeds.vue`, `TeamNeeds.vue`, `ManagerQueue.vue` (their data/verbs now live in steps 2–4),
    `dashboard/WidgetCard.vue`, `WidgetGallery.vue`, `ActivityTimelineChart.vue`,
    `MembershipDonutChart.vue` (→ Insights or delete), `RecentEmailsList.vue`, `AnnouncementsList.vue`
    if unused, `core/app/composables/useDashboardWidgets.ts` and its test. Keep `useStackItems` (it is a
    source). Run the audits and ratchet `pill-budget` down.
15. **Verify.** Full suite + typecheck once (per the perf-check note), then the browser at desktop and
    375 px for each role and one multi-hat account.

**Parallel sessions:** after step 2 lands, steps 3, 10, 11, 12 and 13 touch disjoint files and can run
at once (four or five sessions). Steps 4 → 9 are one sequential lane. Step 14 waits for all.

## (f) Size

- 15 commits. New code ≈ 1,100 lines (ranker + adapters ≈ 350, gatherer ≈ 200, four components ≈ 300,
  Insights ≈ 250) plus ≈ 500 lines of tests.
- Deleted ≈ 3,000 lines (the two pages shrink by ≈ 1,400; chart rail, stacks UI, widgets and gallery,
  glance rail, widget composable ≈ 2,300, less what Insights reuses).
- Effort: medium. Roughly 2–3 days of agent sessions, of which the gatherer and the verb extraction
  (steps 3–5) are the risky half; the Insights page and the deletions are mechanical.
