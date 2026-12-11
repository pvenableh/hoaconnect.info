# Home, option C: Trim

_Design proposal, not built. One of three competing directions for the organization
home (A "Focus", B "Brief", C "Trim"). Mockup: `docs/home-mockups-trim.html`._

**The idea in one line:** keep the three bands (`Needs you`, `At a glance`, `What's new`)
and the `ROLE_HOMES` config from `docs/plan-unified-experience.md` §5, and make the home
simple by deleting what repeats, capping what stays, and giving every role the same
row and card. No new concept. The home a person sees is at most four blocks: a header,
one list of up to five things, two marks, and one list of news.

Grounded in: `core/shared/home/roles.ts`, `app/components/Home/Page.vue`,
`app/components/pages/DashboardPage.vue` (admin), `app/components/pages/MemberDashboardPage.vue`
(every other role), the band components in `app/components/Home/`, the widgets in
`app/components/dashboard/` and `core/app/composables/useDashboardWidgets.ts`,
`docs/ux-standards.md`.

---

## (a) What each role sees today, counted

Counted from the templates for a running community with every module on, default
widgets, and something in each list. **Blocks** are titled sections a reader has to parse
(a card, a group with an eyebrow, a widget). **Figures & marks** are numbers in a stat
card or figure strip, and charts. **Standing controls** are buttons, links, tabs and
toggles that are always there (not counting a list's rows). **Row verbs** are the different
inline actions a list row can carry.

| Role (one hat) | Blocks | Figures & marks | Standing controls | Row verbs |
|---|---|---|---|---|
| **Admin** (`DashboardPage`) | 20 (+2 tabs) | 16 | 26, plus ~30 more in edit mode | 9 |
| **Manager** (member page, manager hat, no unit) | 10 | 4 | 18 | 3 |
| **Board** (board hat) | 17 | 13 | 22 | 6 |
| **Team** (helper grant) | 13 | 5 | 20 | 3 |
| **Owner** | 13 | 5 | 19 | 4 |
| **Tenant** | 12 | 3 + a track per request | 16 | 2 |

How the admin's 20 blocks add up: page header · key figures strip · Setup health ·
Waiting on acknowledgment · Forms to sign (or its upgrade card) · the stacks card "What
needs you" with its three piles Decide / Do / Know · install card · chart rail (5 charts) ·
What's new · the "Your dashboard, your way" toolbar · eight default widgets (Quick
Actions, Shortcuts, Key Stats, Owners vs Tenants, Activity Timeline, Email Activity,
Recent Documents, Recent Emails). The 26 standing controls include 5 quick-action
buttons, 9 shortcut links, the background cycle button, Customize, the rail's hide
toggle, the stacks open/close toggle and two "one at a time" walks.

The member page adds the same tail to every role, whatever the hat: a hero with logo,
eyebrow, greeting, role chips and two action pills; an Overview / Building tab line; two
news cards (Announcements, Recent Documents); an 8-tile "Your portal" grid; a My
Household card with three stat tiles; a Contact Management card; and for the board two
more (Board Member Stats, Board Member Status).

### The same fact, several times

"Too many options" is mostly repetition. On today's admin home:

- **Money** appears 3 times: Past due figure, the rail's Outstanding, the rail's Money in.
- **Members** 3 times: Members figure, Key Stats' Members, Owners vs Tenants donut (plus the rail's Homes).
- **Email** 4 times: rail's Mail, Email Activity widget, Recent Emails widget, Key Stats' Emails Sent.
- **Open requests** twice: Open figure and the rail's Open.
- **Announcements and documents** twice: What's new and the Recent Documents widget (and a third time on the Building tab).
- **Where to go** three times: the dock, the Shortcuts widget, the Quick Actions widget.
- **Activity Timeline** charts documents and members that are hard-coded to 0 (`DashboardPage.vue`, `activityData`): it is an email chart under another name.

On the member home: **Pay** three times (hero pill, the Needs row, the Payments tile);
**a request** three times for a tenant (hero pill, "Your requests" list, the status-track
card listing the same requests again); **household** twice (portal tile, card); a
**manager** with no unit is shown "My Household: your unit record on file" and "Contact
Management: get in touch with your HOA management team", meaning themselves.

### Verdict per item

**Keep** stays on the home as is. **Merge** joins another item. **Move** leaves the home
for a page that already exists (or is named). **Delete** goes.

| Item today | Who sees it | Verdict | Why |
|---|---|---|---|
| Page header "Today" + description | admin | **Keep**, description becomes the facts line | The header is the one place the facts sentence belongs (`AppPageHeader` already takes `facts`). |
| Key figures strip (4 figures) | admin | **Merge** into the header's facts line, 3 facts | `ux-standards`: summary numbers are one `AppFactsLine` sentence, cards only where numbers are the page's job. Members dropped: it never needs action. |
| Overview / Building tabs | admin, all members | **Move** Building to `/feed` (page exists), via What's new's "See all" | A home with two views is two homes. The tab line is a control every visit for a feed most people open weekly. |
| Setup health | admin | **Merge** into the one Needs list | Each issue is already a row with a Fix link. |
| Stacks "What needs you" (toggle, tally, help paragraph, 3 piles, walk wizard) | admin | **Merge** Decide and Do into the Needs list; **move** Know to What's new; **delete** the toggle, the help paragraph and the walk | Decide/Do/Know is a second taxonomy inside a band that is already called Needs you. A list that can be shut is a list that is ignored. |
| Waiting on acknowledgment (tracking) | admin, board | **Merge** only overdue notices as Needs rows; **move** the full list to the notice's own page | Tracking that needs nothing from you is not a need. Overdue is (it wants a reminder). |
| Forms to sign tracking | admin, board | Same as acknowledgment | Same. |
| Forms upgrade card ("See plans") | admin on a plan without forms | **Move** to the Forms page and the header's New ▾ menu | See (d): an upsell belongs where the intent is. |
| Install card | everyone | **Keep**, at the foot of the page | Renders only when the device can install and hasn't dismissed it. |
| Chart rail (5 charts, hide toggle, phone fold) | admin | **Merge** 2 charts into At a glance; **delete** the rest and the toggle | Money in and Open-by-age earn a mark; Outstanding, Homes and Mail repeat the facts line or a hub page. |
| What's new | admin, manager | **Keep**, as the one feed list for every role | Already the right shape. |
| "Your dashboard, your way" toolbar | admin | **Delete** | Exists only for the grid and the background. |
| Background cycle button + ambient waves/orbs (`AmbientBackground`, 295 lines) | admin | **Delete** | Decoration that costs a control, a composable and a stacking-context hack. It is the single most "dated" thing on the page. |
| Widget grid, drag, arrows, ×, gallery, reset | admin | **Delete** (see (c) for where each widget's content already lives) | Customising a home is a cost every admin pays to fix a page that shows too much. Show less and there is nothing to customise. |
| Quick Actions widget (5 buttons) | admin | **Merge** into one `New ▾` split button in the header | `ux-standards`: one filled primary action, top right. |
| Shortcuts widget (9 links, approvals badge) | admin | **Delete** | The dock and section sub-nav list every area; the approvals count is a Needs row. |
| Key Stats, Owners vs Tenants, Activity Timeline, Email Activity, Recent Documents, Recent Emails, and the 5 gallery widgets | admin | **Delete** from home | Each is on a hub page already, or is a repeat (see (c)). |
| Member hero: logo, eyebrow, role chips | members | **Delete** | The shell's header names the community; who you are is not news. Board terms move to the profile. |
| Hero pills Pay dues / Submit a request | owner, tenant, board, team | **Merge**: Pay becomes the Needs row (when owed); New request is the header's one primary button | One primary action per page. |
| Acknowledge group | resident | **Merge** into Needs | Same list, same row. |
| Sign group | resident | **Merge** into Needs | Same. |
| Member Needs list (dues, votes) | owner | **Merge** | Same. |
| "Your requests" list | tenant, owner | **Merge** into the glance's request tracker | The status-track card showed the same requests a second time. A request waits on the community, so it is a glance, not a need (the code's own comment says so). |
| Announcements card + Recent Documents card | members | **Merge** into one What's new list | The admin and manager already have one list. Pinned and "To you" survive as a word on the row. |
| Your portal (8 tiles, greyed tiles included) | members | **Delete** | Its own comment: "Mirrors the member dock/nav set". A second nav on the home. |
| My Household card (3 stats, Manage, spaces, help text) | members incl. manager | **Move** to `/profile` (where Manage already goes) | Nobody's day starts with "I have 2 pets". |
| Contact Management card | members incl. manager | **Merge** into one line at the page foot; hidden for managers and admins | Residents do look for it; it does not need a card. |
| Board Member Stats (3 stat cards) | board | **Delete** | Total / owners / tenants, never actionable, rendered outside the bands. |
| Board Member Status (terms) | board | **Move** to `/profile` | About the person, not the day. |
| "Go to Admin Dashboard" button | admin previewing member | **Delete** if the shell's preview banner (`app/layouts/auth.vue`) already offers the exit; check in step 7 | Two exits from one preview. |
| Board approvals with ring, Approve / Decline | board | **Merge** into Needs; one verb on the row (Approve, with Undo toast); Decline in the opened record; the ring becomes "1 of 3 signed" text | One row style. |
| Board glance: arrears meter, collections trend, vendor heatstrip | board | **Keep** 2 (arrears, collections); **move** the heatstrip to Vendors | Cap of two marks. |
| Manager queue: assignee drag strip, Move to… select, Reply | manager | **Merge** into Needs, oldest first; verb "Reply" opens the request panel, where reassign lives; **delete** the drag strip from home | Drag-to-assign is a queue-page tool (`/manage/inquiries`), not a home control. |
| Manager glance: load bars, response sparkline | manager | **Keep** | Already two. |
| Team needs (tasks, check-off, See all tasks) + area queue | team | **Merge** into Needs; check-off stays the row's verb | Same list. |
| Team glance: ring + week strip | team | **Keep** | Already two. |
| Owner glance: paid ring, balance sparkline, next meeting + RSVP | owner | **Keep** next meeting (with RSVP) and paid ring; **delete** the balance sparkline from home | Cap of two; the balance owed is a Needs row when there is one, and its history is on Payments. |
| Tenant glance: request tracks, next event | tenant | **Keep** both, tracker capped at 3 requests | Already two. |

---

## (b) The Trim home, per role

Every home is the same four parts, always in this order:

1. **Header.** `AppPageHeader` with a greeting title, at most one primary action top
   right, and (admin and manager only) one facts sentence of at most three linked facts.
2. **Needs you.** One merged list, ranked by urgency, at most **5** rows, then
   "Show all N" which expands the same list in place. Each row: icon, title, one line of
   context, **one** verb or a chevron. An empty list says so in one line.
3. **At a glance.** At most **2** marks, in a two-column grid (one column on a phone).
4. **What's new.** One list of at most **5** items, newest first (pinned first), and
   "See all" to `/feed` (or `/announcements` when the feed module is off).

Plus, at the foot, a one-line contact for residents and the install card when it applies.

The ranking (pure, `core/shared/home/needs.ts`): overdue first (money past due, an
acknowledgment or form past its date, a task past due); then decisions only this person
can make (approvals waiting on them, votes closing soonest); then anything due within 7
days; then queues, oldest first; then the rest. Ties break by role order
(`HOME_ROLE_ORDER`), then date. De-dup by fact key (the stacks already have `factKey`).

| Role | Header | Needs you (sources, merged) | At a glance (2) | Before → after (blocks · figures & marks · standing controls) |
|---|---|---|---|---|
| **Admin** | "Today" · facts: *$4,820 past due · 12 open requests, 3 over 30 days · 7 unread* · primary **New ▾** (announcement, email, document, invite member, form) | setup health, stacks Decide + Do, overdue acknowledgments and forms | Money in, 12 months (sparkline) · Open requests by age (bars) | 20 · 16 · 26 → **4 · 5 · 7** |
| **Manager** | "Good morning, Sam" · facts: *23 open across 4 communities · oldest 9 days* | delegated queue, oldest first, verb Reply | Open by community (bars) · Hours to finish, 8 weeks (sparkline) | 10 · 4 · 18 → **4 · 4 · 4** |
| **Board** | "Good morning, Priya" · no facts · no primary | approvals waiting on me (Approve), votes (Vote), overdue acknowledgments and forms | Past due, of all owed (meter) · Collected, 12 months (sparkline) | 17 · 13 · 22 → **4 · 2 · 1** |
| **Team** | "Good morning, Luis" | my tasks (check-off), my area's queue (chevron) | Tasks done (ring) · This week (strip) | 13 · 5 · 20 → **4 · 2 · 3** |
| **Owner** | "Good morning, Dana" · primary **New request** | balance due (Pay), votes (Vote), forms (Sign), notices (Acknowledge) | Next meeting (with RSVP) · Paid this year (ring) | 13 · 5 · 19 → **4 · 1 · 6** |
| **Tenant** | "Good morning, Alex" · primary **New request** | notices (Acknowledge), forms (Sign), a charge if billed (Pay) | Your requests (status track, up to 3) · Next in your building | 12 · 3+ · 16 → **4 · 1 · 4** |
| **Board + owner** (multi-hat) | "Good morning, Priya" · primary **New request** | the union, ranked by urgency, not by hat: her own overdue dues first, then approvals, then her vote, then forms | Past due, of all owed (board's first) · Next meeting (owner's first) | 21 · 16 · 26 → **4 · 2 · 7** |

Standing controls after Trim are: the one primary button (and the admin's ▾), the linked facts, "Show all" (only when there are
more than 5), "See all" on What's new, the RSVP on the meeting card, and for residents the
contact line's phone and email. Row verbs fall from up to 9 kinds to one per row.

**Multi-hat rule for the glance cap.** Each role's glance list is ordered with its most
important mark first. A person with one role gets that role's two. A person with several
gets the first mark of each of their two highest roles. So board + owner gets the arrears
meter (board) and the next meeting (owner); admin + owner gets Money in and the next
meeting. Two marks, always, so a person with more hats does not get a busier home.

**Multi-hat Needs.** The union is ranked by urgency, so a board member's own overdue dues
can sit above an approval. Today the groups come in role order (board's approvals block,
then tracking, then the resident's own), which buries a personal overdue bill under three
board groups.

### Where the direction did not survive the code (what I changed and why)

1. **"One lead figure at most" became "one facts sentence of at most three facts", admin
   and manager only.** One figure cannot say which of money or requests is the problem,
   and the app already has the right primitive: `AppPageHeader`'s `facts` renders
   `AppFactsLine`, and `ux-standards` makes it the rule for summary numbers. Other roles
   get no lead: their Needs rows already carry the number (the balance due is the Pay row).
2. **"See all" cannot go to one page, because there is no page that lists all of a
   person's needs across kinds.** Approvals are on `/approvals`, tasks on `/tasks`, the
   queue on `/manage/inquiries`, the stacks nowhere but the home. Trim expands the same list
   in place ("Show all 12") instead of inventing an inbox page. That keeps the cap honest
   without a new route; the cost is a long page on a bad day.
3. **Inline acts from §5 are kept, but one per row.** The merged list cannot carry
   Approve + Decline + Edit + Undo + Propose + Dismiss + Move to… on one row style. The
   safe, single-step verb stays inline (Pay, Vote, Sign, Acknowledge, Approve with Undo,
   check-off, Reply); everything else moves into the sheet or record the row opens, which
   already exist (`HomePaySheet`, `HomeVoteSheet`, the sign sheet, `requestPanel`, the
   approvals record).
4. **The admin widget grid is deleted, not moved to a new page.** The brief suggested moving
   it to a dedicated page. The code shows every chart already has a hub home
   (`Admin/MoneyGlance` on Payments, `Admin/RequestsGlance` on Requests,
   `Admin/PeopleGlance` on Members, `EmailActivityPage` for mail). A "dashboard" page would
   be a third copy, and it would keep `useDashboardWidgets`, the gallery and drag alive.
5. **The admin gains an At a glance band** (today `glance: []` and the rail stands in). Two
   of the rail's five charts become the band; `ROLE_HOMES.admin.glance` gets real keys.
6. **`acts` loses keys that were never home acts.** `reorder-widgets` goes with the grid;
   `reorder-dock` is a dock behaviour and is not read anywhere on the home today (grep finds
   no consumer); `reassign` by drag leaves the home.
7. **Tracking leaves Needs unless overdue.** "14 haven't acknowledged" is information
   until the due date passes; then it is a need (send a reminder).

---

## (c) What leaves the home and where it goes

| Leaves | Goes to |
|---|---|
| Building tab (feed) | `/feed` (page exists), linked from What's new's "See all" |
| Stacks' Know pile (briefing headlines, notices) | What's new, as rows with a "Briefing" word |
| Walk "one at a time" wizard | Deleted; "Show all" expands in place |
| Acknowledgment and form tracking (not overdue) | The announcement's and form's admin pages (step 8 checks each shows who is outstanding, and adds the existing bottom sheet there if not) |
| Forms upgrade card | The Forms admin page, and a locked "Form to sign · Upgrade" item in the admin's New ▾ |
| Chart rail: Outstanding, Homes, Mail | Payments (`Admin/MoneyGlance`), Members (`Admin/PeopleGlance`), Email activity page |
| Widgets: Key Stats, Owners vs Tenants, Occupancy | Members (`Admin/PeopleGlance`) |
| Widgets: Email Activity, Email Engagement, Recent Emails | Communications / `EmailActivityPage` |
| Widgets: Collections, Requests Health | Payments, Requests hub glances |
| Widgets: Recent Documents, Channels | Documents; the Messages rail app |
| Widgets: Quick Actions, Shortcuts | The header's New ▾; the dock and section sub-nav |
| Activity Timeline | Deleted (it charts two series hard-coded to zero) |
| Ambient background and its toggle | Deleted |
| Member portal grid | Deleted (the dock is the nav) |
| My Household card, board terms | `/profile` |
| Board Member Stats | Deleted |
| Vendor end-dates heatstrip | Vendors page |
| Balance sparkline (owner) | Payments |
| Manager's assignee drag strip | `/manage/inquiries` |
| Contact Management card | One line at the home's foot (residents only) |

---

## (d) Rationale

**Why this is simpler.** Every home becomes the same four parts in the same order, so a
person with two roles, or a manager visiting a community, reads one shape everywhere.
The counts above drop by 70 to 85 percent, and almost all of the drop is repetition, not
capability: nothing a person could do from the home today becomes impossible, it is at
most one tap further. One row style (icon, title, context, one verb) and one card style
(`AppCard`, a mark and its label) replace the six list and card treatments in use now
(stack rows, grouped lists, approval rows with rings, queue rows with selects, portal
tiles, stat cards).

**Why it is more intuitive.** The home answers three questions, in order: what do I have
to do, how are things, what happened. Today the admin answers the second question five
ways before the first, and a resident reads a menu of eight tiles that repeats the dock.
Urgency-ranked Needs means the most overdue thing is the first row for every role,
including people with several hats.

**Faster, too.** Directus reads serialise (~40 ms each). The admin home drops about seven
reads (all emails with `limit: -1`, documents, channels, announcements, units, email
activity, the pending-approvals count); the member home drops recent documents, member
stats, household stats and board terms.

**What it costs.**

- Admins who customised their grid lose it. All orgs are test data, so no one is losing
  real work today, but the capability is gone, by design.
- One more tap for Decline, Edit, Reassign, Propose. Approve, Pay, Vote, Sign and
  check-off stay one tap.
- Board members lose the at-a-glance view of who has not acknowledged or signed until it
  is overdue.
- The Stacks' Decide / Do / Know framing (Round 2 Phase 7) is retired from the home.
- About 1,900 lines deleted, which is also risk: tests and audits keyed to `home-*` test
  ids and `useDashboardWidgets` need to follow.

**The risk that it does not go far enough.** Trim fixes "overloaded"; it may not fix
"dated". The page will still read as a list, two charts and a list, which is a familiar
dashboard shape, and a five-row list of mixed kinds can feel like an inbox rather than a
calm home. If, after Trim, the home still feels dated, the problem is the visual language
(cards, eyebrows, the chart vocabulary), not the inventory, and that is a design-system
task this option does not attempt. Trim is also the option most compatible with the
other two: A's single hero action could later sit above this Needs list, and B's summary
sentence could replace the admin's facts line, without redoing anything here.

**Revenue surfaces.** The home carries one upgrade prompt today: `HomeFormTracking`'s
"Forms to sign … See plans" card on the admin home, shown to every admin whose plan
lacks forms, every visit, in the Needs band. Trim moves it to the moment of intent: the
Forms admin page and a locked "Form to sign" entry in the header's New ▾ with an
"Upgrade" word. Fewer impressions, higher intent; the risk is lower discovery of the paid
feature by admins who never think to send a form. Mitigation: count clicks on the locked
item, and if discovery drops, allow one dismissible "plan" row at the bottom of Needs, at
most once a month. The stacks' "Propose" (an AI draft that spends credits) moves from the
row into the opened record, so it is seen less; it was also the one control on the home
that could bill, which `Stacks.vue` itself is careful about. No resident-facing revenue
surface is on the home today, and Pay stays one tap.

---

## (e) Implementation plan

Each step is one commit. "Parallel" means it touches files no other open step touches.

1. **Rank and cap, pure.** New `core/shared/home/needs.ts`: `NeedRow` (key, factKey,
   kind, title, sub, icon, tone, due, verb, open target), `rankNeeds(rows, now, roles)`,
   `NEEDS_CAP = 5`. Tests: new `tests/shared/home-needs.test.ts` (overdue first, decisions
   next, queue oldest first, de-dup by factKey, role tie-break, multi-hat interleaving).
   _Parallel with 2._
2. **Config caps.** `core/shared/home/roles.ts`: order each role's `glance` by importance;
   `GLANCE_CAP = 2` and the multi-hat pick (first mark of the two highest roles) in
   `homeForRoles`; admin glance `["collections-trend", "requests-age"]`; delete glance keys
   `dashboard-widgets`, `contracts-heatstrip`, `balance-sparkline`, `signature-ring`;
   rename `request-status-track` to `request-tracker`; delete act keys `reorder-widgets`,
   `reorder-dock`, `reassign`. Tests: update `tests/shared/home-roles.test.ts` (caps,
   multi-hat picks, union order). _Parallel with 1._
3. **One row, one band.** New `app/components/Home/NeedRow.vue` and `Home/Needs.vue`
   (takes `NeedRow[]`, renders 5, "Show all N" expands, empty line, one verb slot, opens
   the existing sheets). `Home/Page.vue` owns the band eyebrows so children stop rendering
   their own; delete the `HomeStacks` and `HomeGlanceRail` fallbacks and `hideGlance`
   (an empty glance renders no band). Tests: component test for the cap, expand and the
   empty line. _After 1._
4. **Sources to rows, staff side.** New `core/app/composables/useHomeNeeds.ts` with
   adapters for setup issues, stack Decide/Do items (`StackItem` → `NeedRow`), board
   approvals, manager queue, overdue acknowledgment and form tracking. Tests:
   `tests/composables/useHomeNeeds.test.ts`. _After 1; parallel with 5._
5. **Sources to rows, resident and team side.** Same composable: dues, votes, notices to
   acknowledge, forms to sign, my tasks, area queue. Tests in the same file, separate
   `describe`. _After 1; parallel with 4 (split the adapters into two files,
   `needs-staff.ts` and `needs-resident.ts`, so the two sessions do not collide)._
6. **Admin home.** Rewrite `DashboardPage.vue`: `AppPageHeader` with `facts` (from
   `KeyFigures`' data, 3 facts) and a `New ▾` `AppSplitButton`; `HomePage` with
   `HomeNeeds`, a new `Home/AdminGlance.vue` (Money in, Open by age, lifted from
   `ChartRail.vue`'s two charts), `HomeWhatsNew`, install card at the foot. Delete the tab
   panels, the widget grid, the toolbar, the ambient layer, the chart rail and its phone
   fold, and the page's own reads for documents, emails, channels, announcements, units
   and email activity. Remove the home's `overview` / `building` entries from the section
   sub-nav registry. Tests: update anything keyed to `admin-home`, `home-key-figures`.
   _After 3 and 4; parallel with 7._
7. **Member home.** Rewrite `MemberDashboardPage.vue`: header with greeting and one
   `New request`; `HomeNeeds`; glance from the capped config (the existing cards, with the
   request tracker capped at 3 and the "Your requests" list removed); `HomeWhatsNew`
   extended with pinned and "To you" mail (from the page's `newsItems` logic, moved into
   the component); one contact line. Delete the hero, the tab line and Building panel, the
   portal grid, My Household, Board Member Stats, Board Member Status, Contact card,
   `NewsCards`. Move the household summary and board terms into the profile page
   (`app/pages/[slug]/profile`). Tests: update `tests/shared/member-home.test.ts` and any
   `home-*` test ids. _After 3 and 5; parallel with 6._
8. **Tracking and the upsell move out.** Check the announcement and form admin pages show
   who is outstanding; where not, mount the existing bottom sheet from `AckPending` /
   `FormTracking` there. Move the upgrade card to the Forms page and add the locked item to
   the admin's New ▾. Move the vendor heatstrip to the Vendors page. _After 6; parallel
   with 9._
9. **Delete the dead code.** `Home/AmbientBackground.vue`, `useHomeAmbient` +
   `tests/composables/useHomeAmbient.test.ts`, `Home/ChartRail.vue`, `Home/GlanceRail.vue`,
   `Home/KeyFigures.vue`, `Home/Stacks.vue`, `Home/Stack.vue`, `Home/StackClearWizard.vue`,
   `Home/StackItemRow.vue` (only the stacks use it), `Home/BoardNeeds.vue`,
   `Home/ManagerQueue.vue`, `Home/TeamNeeds.vue`, `Home/TeamQueue.vue`, `Home/Acknowledge.vue`,
   `Home/SignForms.vue` (their sheets kept or moved into `Needs`), `Home/UpNext.vue` if
   nothing else uses it, every `app/components/dashboard/*` file,
   `core/app/composables/useDashboardWidgets.ts` + its test. Keep `useStackItems` (it feeds
   step 4). Tests: the suite stays green with the deleted tests removed. _After 6, 7, 8._
10. **Audits and the full run.** Ratchet the audit limits down (`pill-budget`,
    `hairline-surfaces` and the others will report lower counts), run the full test suite
    and typecheck once, check every role in the browser (admin, manager, board, team,
    owner, tenant, board + owner) at desktop and 375 px. _Last._

Parallel sessions: {1, 2} together; then 3; then {4, 5} together; then {6, 7} together;
then {8, 9}; then 10. Four waves of two.

## (f) Size

- 10 commits. Roughly **+900 lines** (needs logic and tests ~350, the composable ~250,
  `Needs` / `NeedRow` / `AdminGlance` ~200, page headers ~100) and **−3,000 lines**
  (`DashboardPage` 609 → ~120, `MemberDashboardPage` 1,244 → ~350, the stacks family ~990,
  the chart and glance rails ~830 less ~150 kept, the ambient layer ~370, the widgets and
  their composable ~800).
- About **3 to 4 working days** for one session, or **2 days** with the parallel waves.
  No schema or permission change; nothing in Directus.
