# Plan: the home as a brief (option B, "Brief")

_One of three competing directions for the organization home (A "Focus", B "Brief",
C "Trim"). This is B. Nothing here is built. Mock-up: `docs/home-mockups-brief.html`
(opens from disk; a role switcher shows each of the six roles and one person with
several hats, at desktop and phone width)._

**The idea in one line.** The home opens with a greeting and two to four plain
sentences written for this person ("You owe $350 for Q1 dues, due January 1. One
form is waiting for your signature. The annual meeting is Thursday at 7 pm."). The
verbs in those sentences are the buttons, and each opens the sheet that already
exists (pay, sign, vote, RSVP, approve) over the home. Under the brief are at most
three quiet figures, then What's new. That is the whole page.

---

## (a) What each role sees today, counted

Counted from the templates (`DashboardPage.vue`, `MemberDashboardPage.vue`, the band
components in `app/components/Home/`) for a typical running demo org: 2 live notices
to acknowledge, 1 open form, 1 dues row, 1 open poll, 2 open requests, 5
announcements, 5 documents, default widget layout. A **section** is a block with its
own heading or card. A **target** is anything tappable on first load (links, buttons,
rows, toggles). The tab line (Overview / Building) is not counted.

| Role (page) | Sections | Targets | Figures and marks | What repeats |
|---|---|---|---|---|
| **Admin** (`DashboardPage`) | 18: key figures, setup health, acknowledgment tracking, form tracking (or its upgrade line), Decide / Do / Know piles, install card, What's new, chart rail (5 glances), toolbar, 8 default widgets (quick actions, shortcuts, key stats, members donut, activity timeline, email activity, recent documents, recent emails) | about 70: 3 figure links, ~10 pile rows with approve or dismiss (~20), 5 rail links and its hide toggle, background cycle, Customize, 5 quick actions, 9 shortcuts, 6 document links, ~5 email rows, 6 What's new rows. Customize adds drag, arrows, × per widget and a gallery of 5 more | 16: 4 key figures, 5 rail glances, 4 stat cards, a donut, 2 charts | Past due sits in key figures and the rail (and the Collections widget if on). Documents in What's new and the Recent documents widget. Quick actions and Shortcuts repeat the rail and dock. The activity timeline draws `documents: 0` and `members: 0` on every day: two of its three series are placeholders. |
| **Manager** (`MemberDashboardPage`, no unit) | 8: manager chip, queue, load bars and response sparkline, announcements card, documents card, portal grid (8 cards), My Household card, contact card | about 40: 8 queue rows each with drag and a "Move to…" menu (16), the assignee strip, 10 news rows and 2 buttons, 8 portal cards, Manage | 2 marks | My Household shows to a manager who has no household. The portal grid repeats the dock. |
| **Board** (usually also an owner) | 17: chips, 2 hero pills, approvals, acknowledgment tracking, form tracking, the owner's Needs you, paid ring, balance sparkline, next meeting, arrears meter, collections trend, contract heatstrip, 3 board stat cards, announcements, documents, portal grid, household card, board status card, contact card | about 50 | 9 | Members, owners and tenants as three stat cards; the board's term card repeats the chip in the hero. |
| **Team** (usually also an owner) | 13: the owner's set plus my tasks, area queue, progress ring, week strip | about 45: adds 8 task rows with a check each | 6 | Tasks show as rows, as a ring and as a week strip. |
| **Owner** | 11: hero (2 pills, chips), acknowledgments, forms, dues and polls list, your requests, paid ring, balance sparkline, next meeting with RSVP, request status tracks, announcements, documents, portal grid, household card, contact card | about 35 | 4 | "Pay dues" is a hero pill and a Pay button on the dues row. Each open request is listed twice: under Your requests and again as a status track. |
| **Tenant** | 9: as the owner without money; portal grid has 7 cards | about 28 | 1 | Same double listing of requests. |

**What "too many options" means in numbers:** an admin meets about 70 targets and 16
figures before scrolling ends, an owner about 35 targets across 11 sections, and in
every role the same fact is shown in two or three places. The person's actual
obligations today (for the demo owner: one bill, two notices, one form, one vote) are
five of those 35.

---

## (b) The Brief, per role

### How a brief is made

- **Pure templates, no model call.** A new pure module, `core/shared/home/brief.ts`,
  turns a `BriefFacts` object into sentences. Each sentence is an array of parts:
  plain text and at most one **action phrase** (`{ label, action, id? }`). The same
  facts always give the same words. The words reuse the reminders' own formatters
  (`formatDay`, `formatWhen`, `formatMoney` in `core/shared/reminders/rules.ts`), so a
  push that says "due Thursday" lands on a home that says "due Thursday".
- **Facts come from the pure logic that already exists.** `buildUpNext` (dues,
  meeting, poll, request change), `dueSplit` / `paidThisYear` (money),
  `outstandingFor` (acknowledgments), the forms route's rows, `delegatedQueue` /
  `responseHoursSeries` (manager), `myTaskGroups` / `weekStrip` / `teamQueueRows`
  (team), `setupIssues` (admin), `pastDue` / `staleRequests` / `collectionMonths`
  (money and requests), `vendorEndDays` (contracts). No new arithmetic, only new
  wording.
- **Each sentence has a priority**: `urgent` (overdue, or due within 3 days: the same
  rule `buildUpNext` uses), `due` (something to do), `info` (a fact). Sentences sort
  urgent, due, info; within a tier, by the hat order below.
- **One action per sentence**, and the phrase is the verb: "pay it", "sign it", "see
  who", "review them". A phrase that would open a list of more than one opens the
  sheet that walks them one at a time (the existing `StackClearWizard` pattern).
- **Cap**: at most four sentences show. If more qualify, a fifth line reads "Also: 2
  approvals, 1 task, 3 notices" and each item in it is a phrase that opens its sheet.
  Nothing is dropped silently.
- **Never empty**: when nothing qualifies, the brief says so in one sentence and adds
  the one standing fact that role watches (see each role's "Nothing to report").
- **Loading**: the brief does not render "Nothing needs you" until its facts have
  answered (the bug `needsLoading` already guards against). Until then, three grey
  text lines in the brief's place.

### Greeting

"Good morning, Maya." (time of day as today's `welcomeMessage`), and under it one
muted line naming the hats in this community: "Owner, unit 214 · Board treasurer".
The org logo and the role chips in today's hero collapse into that line.

### Owner

| # | Sentence (template) | Facts from | Action |
|---|---|---|---|
| 1 | **Overdue**: "Your {title} of {$} was due {day}; it's {n} days late. **Pay it now**." **Due soon**: "{$} for {title} is due {day}. **Pay it**." **Nothing due, something upcoming**: "You're paid up. The next {$} is due {day}." **Nothing billed**: "You're paid up." | `buildUpNext` dues rows; `dueSplit` for now / upcoming; earliest `isUpcoming` charge for the next date | Pay sheet (`HomePaySheet`, by charge id). When `payable === false` (QuickBooks leads), the phrase is "**see how to pay**" and opens Payments, as today. |
| 2 | "{n} form(s) {is/are} waiting for your signature{, the first due {day}}. **Sign it / Sign them**." | `/api/org/forms/mine` (`isFormOverdue` for "was due") | Sign sheet (lifted out of `HomeSignForms`) |
| 3 | "Please **acknowledge** {title}{ by {day}}." / "{n} notices need your acknowledgment. **Read them**." | `/api/org/acknowledgments/mine` (`outstandingFor`) | Acknowledge sheet (lifted out of `HomeAcknowledge`) |
| 4 | "Voting on {poll} closes {when}. **Vote now**." | `buildUpNext` poll rows (unvoted only) | `HomeVoteSheet` |
| 5 | "The {meeting} is {when}{ at {location}}. **RSVP**." When already answered: "…; you said you'll be there." | `buildUpNext` meeting row; RSVP state from `HomeRsvp`'s read | RSVP sheet (the existing `HomeRsvp` buttons in a sheet) |
| 6 | "Your request "{title}" is now {state}." | `buildUpNext` request row (changed in the last 7 days) | Opens the request |

**Three tiles**: Balance due now (`dueSplit.dueNow`), Paid this year (`paidThisYear`,
"$1,050 of $1,400"), Next meeting (date). The ring and sparkline become plain numbers.

**Nothing to report**: "Nothing needs you today. You're paid up{; the next {$} is due
{day}}."

### Tenant

| # | Sentence | Facts from | Action |
|---|---|---|---|
| 1 | Acknowledgments, as the owner's #3 | same | same |
| 2 | "Your request "{title}" is {state}{, updated {when}}." One sentence per request changed in 7 days, at most 2; otherwise "You have {n} open requests; none changed this week." | `openRequests`, `requestStateLabel`, `buildUpNext` request rows | Opens the request |
| 3 | "Next in your building: {event}, {when}." | `buildUpNext` meeting row | Opens the meeting |
| 4 | Forms, as the owner's #2 (a form addressed to tenants) | same | same |

**Tiles (two)**: Open requests, Next event. A tenant has no money to watch; a third
tile would be filler, and the cap is a ceiling, not a quota.

**Nothing to report**: "Nothing needs you right now. If something in your home needs
fixing, **report it**." (opens the new-request sheet, which replaces today's "Submit a
request" hero pill).

### Board member

| # | Sentence | Facts from | Action |
|---|---|---|---|
| 1 | "{n} payment(s) wait for your approval: {$} to {payee}{ and {$} to {payee}}. **Review them**." With signatures: "…; {k} of {needed} have signed." | `GET /api/org/money/approvals?view=open` (`canDecide`, `approvals`, `needed`, `approvalHeadline`) | Approval walk: the approval panel (`useAppSlideOver('approval')`) stepped one by one |
| 2 | "{n} of {reached} households haven't signed {form}{, due {day}}. **See who**." (worst one only; the rest go to "Also") | `/api/org/forms/pending` | The form tracking sheet that `HomeFormTracking` already opens |
| 3 | Same shape for acknowledgments: "{n} households haven't acknowledged {notice}. **See who**." | `/api/org/acknowledgments/pending` | `HomeAckPending`'s sheet |
| 4 | "Owners owe {$} past due across {n} charges{; {$} of it is over 90 days}." | `pastDue`, `ageingBuckets` (`useMoneyGlance`) | Opens Money |
| 5 | "{vendor}'s contract ends {day}." (the soonest within 60 days) | `vendorEndsOn` over the vendors read | Opens the vendor |

**Tiles**: Past due (`pastDue.total`), Collected this month (`collectionMonths` last
point), Contracts ending in 90 days (count from `vendorEndDays`).

**Nothing to report**: "No approvals are waiting. Owners owe {$} past due." (the
arrears figure is always worth saying to a board member; if it is $0: "Every account
is current.")

### Team or committee member

| # | Sentence | Facts from | Action |
|---|---|---|---|
| 1 | "{task} was due {day}. **Mark it done**." (the oldest overdue) / "You have {n} open tasks; {k} {is/are} overdue. **Go through them**." | `myTaskGroups` | Check off in place (one task) or the task walk (several) |
| 2 | "{n} more are due this week." | `weekStrip` | Opens Tasks |
| 3 | "{text} in {area}." e.g. "2 draft documents wait in Documents." One sentence per area with a count | `teamQueueRows` (only rows with count > 0) | Opens the area |

**Tiles**: Open tasks, Due this week, Done this month (`teamProgress`).

**Nothing to report**: "Your tasks are done. Nothing is waiting in {areas}."

### Property manager

| # | Sentence | Facts from | Action |
|---|---|---|---|
| 1 | "{n} requests are open across your {c} communities; the oldest, "{title}" at {community}, has waited {d} days. **Work the queue**." With one community: drop "across…". | `delegatedQueue`, `loadByCommunity`, `requestAgeDays` | Queue sheet: today's `HomeManagerQueue` (reassign by drag or "Move to…", open record) in a slide-over |
| 2 | "{u} have no one assigned. **Assign them**." (only when u > 0) | queue rows with empty `assigned_to` | Same sheet, filtered to unassigned |
| 3 | "{community} is busiest with {n} open." (only with 2+ communities and a clear leader) | `loadByCommunity` | Queue sheet filtered to that community |
| 4 | "You closed requests in {h} hours on average last week{, down from {h0}}." | `responseHoursSeries` (last two points) | None (a fact) |

**Tiles**: Open, Over 7 days, Average response (hours).

**Nothing to report**: "Your queue is clear across {c} communities."

### Admin

| # | Sentence | Facts from | Action |
|---|---|---|---|
| 1 | Setup issues, worst first, one sentence each, at most two: "Stripe still needs details, so owners can't pay online yet. **Finish payouts**." / "Your trial ends in 5 days. **Choose a plan**." / "harborview.org isn't verified yet. **Check the domain**." | `setupIssues` (already the words; they become sentences) | Link to the fix (as today's Setup health rows) |
| 2 | "Owners owe {$} past due{, and {k} requests have waited over 30 days}." | `pastDue`, `staleRequests` | "**See requests**" when stale > 0, else opens Money |
| 3 | Form and acknowledgment tracking, as the board's #2 and #3 | same | same |
| 4 | "The Director has {n} draft(s) for you to approve. **Review them**." | the Decide pile's proposal count from `useStackItems` (a read of the saved queue; never `POST /api/ai/director/plan`) | `StackClearWizard` over the home (the existing "Decide, one at a time" walk) |
| 5 | Upgrade line (see (d)): "Forms to sign aren't on your plan. **See plans**." | `/api/org/forms/access` | Plan settings |

**Tiles**: Past due, Open requests (with "{k} over 30 days" as its hint), Collected
this month. Members and Unread leave the figures: the member count is a fact for the
Members page, and Unread is the Messages rail app's badge.

**Nothing to report**: "Everything is running: no setup issues, nothing past due, and
no request has waited a week."

### A person with several hats (e.g. board treasurer who owns unit 214)

Hats add, as `homeForRoles` already does. The brief makes **two short paragraphs at
most**, because people separate their own business from their volunteer duty:

1. **For the community** (admin, manager, board, team sentences), first if it has
   anything urgent, otherwise second.
2. **At home** (owner or tenant sentences).

Each paragraph has a small label only when both are present. Within a paragraph,
sentences sort urgent, due, info, then by `HOME_ROLE_ORDER`. The four-sentence cap is
shared: each paragraph gets at least one sentence, the rest by priority, and the
overflow line covers both. Where the same fact appears under two hats (a form the
treasurer must sign and also tracks), the personal sentence wins and the tracking
sentence says "{n} others haven't signed" instead.

**Tiles**: at most three, picked one per hat in hat order, then filled by hat order:
the board member who owns gets Past due, Collected this month, and **Your balance**.

---

## (c) What leaves the home, and where it goes

| Leaves | Goes to | Why |
|---|---|---|
| Widget grid, `WidgetCard`, `WidgetGallery`, Customize, drag and arrows, `useDashboardWidgets` and its saved layout | **Deleted.** Each widget's content has a better home (rows below) | A customisable grid is a second navigation the person must maintain. No live orgs, so no saved layouts to migrate. |
| Quick actions (5 buttons), Shortcuts (9 links) | **Deleted**: the rail and dock already go to every one of these | Third copy of the navigation. |
| Key stats (documents, units, members, emails) | **Deleted**: each count is the header of its own page (`AppFactsLine`) | A stat card per number is what `ux-standards.md` rules out. |
| Members donut, Occupancy widget | Units page header (`/admin/units`), as one `AppFactsLine` with the donut beside it | It answers "who lives here", which is the Units page's question. |
| Activity timeline | **Deleted** | Two of its three series are hard-coded zeros. |
| Email activity, Email engagement, Recent emails | `/admin/email/activity` (already exists) | The page that owns sending owns the chart. |
| Collections widget, the rail's money glances, arrears | Payments page (`/admin/payments`, which already draws `AppChartBars`) | One place for money. |
| Requests health, the rail's queue-age glance | Requests page (`/admin/requests`), above the list | Same. |
| Chart rail (`HomeChartRail`, 633 lines) and `HomeGlanceRail` | **Deleted** after their pieces move (rows above) | |
| Decide / Do / Know piles (`HomeStacks`) | Off the home. The Decide count becomes the admin's Director sentence; the walk opens over the home. Hub pages keep the same piles as "Worth a look" (`Director/Layer.vue`) | The piles are a second inbox; the brief says how many and opens the walk. |
| Ambient background and its cycle button (`HomeAmbientBackground`, `useHomeAmbient`) | **Deleted** (or, if the owner wants to keep it, a line in Appearance settings) | Decoration with a control on the home is the opposite of calm. |
| Board and team glances (meter, sparkline, heatstrip, rings, week strip, load bars) | Their numbers become sentences and tiles. The charts stay on Payments, Vendors, Tasks | |
| Member hero pills (Pay dues, Submit a request) and role chips | Pay and report become brief phrases; chips become the greeting's one muted line | |
| Portal grid (8 cards) | **Deleted**: the dock and rail are the portal | |
| My Household card, board status card, contact card | Profile page (`/profile`); contact goes to the Support entry | Records, not news. |
| Board stat cards (members, owners, tenants) | **Deleted** (Members page header) | |
| Announcements card and Documents card | One What's new list (`HomeWhatsNew`, extended to carry "To you" emails), at most 5 rows and "See all" | Two cards for one kind of thing. |
| Needs you lists (dues, votes, acknowledgments, forms, approvals, queue, tasks) | The brief's sentences; the rows' actions become sheets | |
| Install card (`AppInstallCard`) | Stays, below What's new | Already rule-bound to sit below the work. |
| Overview / Building tabs | Stay | Building is the feed, a different view, not home content. |

---

## (d) Why this, what it costs, what could go wrong

### Why it is simpler

- **One reading order for everyone**: greeting, what matters, a few numbers, what's
  new. The admin goes from 18 sections and ~70 targets to 3 sections and about 8
  targets; the owner from 11 and ~35 to 3 and about 7.
- **It answers the question people open the app with** ("do I owe anything, is
  anything waiting for me?") in words, not in marks they have to decode. A ring at
  75% says less than "$350 is due January 1".
- **The verb is in the sentence**, so there is no hunting for the button that belongs
  to the row. Every action still happens in place, in the sheets that exist today.
- **Each fact is said once.** Today's duplicates (past due ×2, requests ×2, pay ×2,
  documents ×2) disappear by construction: the brief is built from facts, not
  components.
- **The words already exist.** Reminders compose the same four facts into emails and
  pushes with the same formatters. The brief is the reminder you didn't need to be
  sent.

### What it costs

- **A new server read.** The facts live in a dozen components today, each fetching on
  its own. A brief at the top cannot say "Nothing needs you" until all of them answer,
  and Directus reads queue one behind another. So the plan adds one route,
  `GET /api/org/home/brief`, that reads everything in one Directus request through the
  `getRoleContextWith` batch (the same mechanism the forms and acknowledgment cards
  moved to). This is the biggest single piece of work.
- **Sheets must be lifted out of their rows.** Sign, acknowledge, the queue and the
  task walk live inside list components today; they become standalone sheets.
- **Lost glanceability for people who like charts.** A board treasurer who read the
  collections sparkline daily now clicks through to Payments. The tiles keep the
  number; the shape is one tap away.
- **Copy is now product.** Every template needs singular/plural, empty, loading and
  "late" wording, and tests that pin each one. About 40 templates in all.
- **Admins lose personalisation.** No layout to arrange. With no live orgs, nobody is
  losing a saved layout today.

### Risks, and how the design handles them

| Risk | Handling |
|---|---|
| **A sentence hides volume** (a manager with 40 open items reads one calm line) | The sentence always carries the count and the worst case ("40 requests are open…; the oldest has waited 23 days"), the tile repeats the count, and the queue sheet opens the full list. Urgency words ("late", "over 30 days") come from the data, never softened. |
| **Too many sentences** (a busy multi-hat person) | Hard cap of four plus one "Also:" line whose items are phrases. Tested with a fixture that has every fact at once. |
| **Robotic or wrong grammar** | Templates own plural and article rules in one helper; every template is a unit test with 0, 1 and many. |
| **Stale text after an action** | Each sheet emits `done`; the brief refetches its facts (one request) and the sentence changes or leaves. |
| **"Paid through March" can't be said** (the direction's own example) | Charges have a due date but no coverage period, so "paid through" is not derivable. The brief says "You're paid up. The next $350 is due January 1" instead, which is true. |
| **Screen readers** | The brief is a `<p>` per sentence with real buttons inside; the action label is the verb plus its object ("Pay $350 Q1 dues"), not "Pay it". |
| **Accessibility of tone** | Urgent sentences carry a dot and the word "late", not only colour. |

### Effect on revenue surfaces

The home carries three today: **Setup health's billing lines** (trial ending, payment
failed, resubscribe: these protect subscription revenue), the **forms-to-sign upgrade
line** in `HomeFormTracking` (admin only), and the **AI Director's** visible proposals
in the Decide pile (they show what AI credits buy).

- Billing issues become the admin's **first sentence** and are always shown when
  present, so they are more prominent than today's card (sentence 1 of 4 versus block
  2 of 18).
- The forms upgrade becomes the admin's **last sentence**, shown only when the brief
  has two or fewer other sentences, so it never displaces work. Same quiet rule as
  today, better placed: read in a short brief, it is noticed.
- The Director keeps a sentence with its count and an in-place review walk, so its
  value stays visible every day. The "Know" pile's saved AI headlines leave the home;
  they remain on hub pages.
- The brief itself is a **natural tier lever** later (e.g. a weekly emailed brief, or
  the manager's cross-community brief on a higher plan), because it is a product
  surface with its own words, not a layout.

---

## (e) Implementation plan

Each step is one commit, tests green, local main (no push). Route-specific checks per
commit; full suite and typecheck once at the end.

| # | Step | Files | Deletes | Tests | Parallel |
|---|---|---|---|---|---|
| 1 | **Pure brief module**: `BriefFacts` types per hat, one builder per hat returning sentences with parts, `priority`, action; ordering, two-paragraph grouping, cap and "Also" line; tile picker; plural/article helper | new `core/shared/home/brief.ts` | — | new `tests/shared/home-brief.test.ts`: every template at 0 / 1 / many, urgent sort, cap, multi-hat grouping, dedupe of personal vs tracking, "never empty" per role | Alone (everything builds on it) |
| 2 | **Role config**: `HomeConfig` gains `brief` (which builders) and `tiles` (keys); `lead`, `glance` and the layout `acts` (`reorder-widgets`, `reorder-dock`) go | `core/shared/home/roles.ts` | `GlanceKey`, `LeadKey`, unused `ActKey`s | update `tests/shared/home-roles.test.ts` | With 3a, 3b |
| 3a | **Resident facts reader**: charges (my-charges), forms mine, acks mine, polls, next meeting, my requests, RSVP state, as batch specs | new `core/server/utils/brief-resident.ts` | — | new `tests/server/home-brief-resident.test.ts` (fake Directus fixture, as `home-cards-batch.test.ts`) | With 2, 3b |
| 3b | **Hat facts reader**: approvals open, forms/acks tracking counts, past due and collected, vendors ending, my tasks and area queue counts, manager queue summary, setup org row, Director decide count | new `core/server/utils/brief-hats.ts` (reusing the approvals and tracking routes' read functions) | — | new `tests/server/home-brief-hats.test.ts`: each hat sees only its facts; a caller without money:read gets none | With 2, 3a |
| 3c | **The route**: `GET /api/org/home/brief?orgId=` runs both readers in one `getRoleContextWith` batch and returns `BriefFacts` | new `core/server/api/org/home/brief.get.ts`, `core/app/composables/useHomeBrief.ts` | — | `tests/server/home-brief-route.test.ts`: one Directus request per call, org isolation | After 3a, 3b |
| 4a | **Brief and tiles components**: greeting line, paragraphs, phrase buttons (`AppButton variant="link"` inline), loading lines, the "Also" line; tiles wrap `AppSummaryStrip` (≤3) | new `app/components/Home/Brief.vue`, `Home/BriefTiles.vue` | — | component test for phrase → action emit; `pnpm audit:all` (pill-budget, raw-buttons) | With 4b |
| 4b | **Sheets out of rows**: `HomeSignSheet` (from `SignForms`), `HomeAckSheet` (from `Acknowledge`), `HomeQueueSheet` (wraps `ManagerQueue` in `AppSlideOverShell`), `HomeTaskWalk` (from `TeamNeeds`), `HomeApprovalWalk` (approval panel stepped), `HomeRsvpSheet` | new files in `app/components/Home/`; `SignForms.vue`, `Acknowledge.vue` reduced to use the sheets | — | existing home component tests updated; one test per sheet's `done` | With 4a |
| 5 | **Member home swap**: `MemberDashboardPage` renders `HomeBrief`, `HomeBriefTiles`, `HomeWhatsNew` (now with "To you" emails), install card; one action registry maps phrases to sheets | `MemberDashboardPage.vue` (1244 → ~250 lines), `HomeWhatsNew.vue` | hero pills, chips, portal grid, household, board stats, board status, contact cards, NewsCards, the glance template, `HomeUpNext` fallback | update any e2e or data-testid checks on `member-home`; browser check per demo role | After 1–4; with 7 |
| 6 | **Admin home swap**: `DashboardPage` renders the same three pieces | `DashboardPage.vue` (609 → ~120 lines), `Home/Page.vue` slots become brief / tiles / feed | widget grid, toolbar, ambient, chart rail, stacks, key figures from the page | browser check: admin, admin in setup (checklist still wins), "view as member" | After 5 (shared `Page.vue`) |
| 7 | **Re-home the charts**: Collections and ageing to Payments, Requests health to Requests, Occupancy and the members split to Units, email activity and engagement to Email › Activity | `admin/payments/index.vue`, `admin/requests/index.vue`, `admin/units/index.vue`, `admin/email/activity.vue` | — | route checks on the four pages | With 5 |
| 8 | **Delete the dead**: `useDashboardWidgets` (+ test), `useHomeAmbient` (+ test), `dashboard/WidgetCard`, `WidgetGallery`, `ActivityTimelineChart`, `Home/ChartRail`, `GlanceRail`, `KeyFigures`, `Stacks`, `Stack` (`StackClearWizard`, `StackItemRow` and `useStackItems` stay: the Director walk uses them), `AmbientBackground`, `ManagerGlance`, `BoardGlance`, `TeamGlance`, `UpNext` | — | ~3,500 lines | `pnpm audit:all` and lower each ratchet baseline it reports; `tests/shared/home-glances.test.ts` stays (the arithmetic is still used) | After 6, 7 |
| 9 | **Docs and final check**: `plan-unified-experience.md` §5 table becomes the Brief table; full suite, typecheck, each role in the browser on the demo org | docs | — | full `pnpm test`, `pnpm typecheck` | Last |

**Parallel sessions**: 2, 3a, 3b together after 1; 4a and 4b together after 3c; 5 and 7
together; everything else in order. Three waves of two or three sessions each.

---

## (f) Size

- **Added**: about 1,700 lines (brief module ~350 and its tests ~450, two readers and a
  route ~400 with tests ~300, components and sheets ~500 after moving code).
- **Deleted**: about 4,500 lines (the two pages shrink by ~1,500; the widget, rail,
  stack, glance and ambient components and composables ~3,000).
- **Effort**: 12 commits (steps 1, 2, 3a, 3b, 3c, 4a, 4b, 5, 6, 7, 8, 9), roughly
  **medium-large: 4 to 5 focused sessions, about 2 days** of agent time with the
  parallel waves, plus one review pass on the sentence copy by the owner.
