# Plan — operate first: a clear header, phone pages that start with the work, and setup that ends

Written 2026-12-01 from the existing plans, a source survey, and a browser pass on the
demo community (Harborview Lofts, demo admin, 375 px and 1280 px, light).

**Status (2026-12-03): complete.** Every session in §7 is shipped and on local main. Two things
remain, both with Peter and outside the code: a lawyer's review of `/privacy` and `/terms`, and a
deploy (the 07:10 UTC notices cron and the nightly demo reset run a build from before these fixes).

**This is a delta.** `plan-role-first-ux.md` (role context, one nav registry, the resource
scaffold), `plan-unified-experience.md` (materials, motion, role homes) and
`plan-apple-platform-direction.md` (width classes, sheets, the installed app) are shipped and
stay the source for what exists. This plan changes three things they left alone: what the
chrome says, what a phone shows first, and the fact that a community is set up once and then run.

## 1. What Peter asked for

1. The header is confusing.
2. Page layouts, especially on small screens, need refinement and a better flow.
3. Once a property is set up, the person should work in an operational mode: day-to-day
   information and functions, not units and organization data.
4. Card elements look dated, the unit cards first (added the same day). The app should feel
   modern, liquid glass and clean.

The goal behind all three: an easy, beautiful, modern tool that covers projects, community
communications and engagement, board communications and transparency, reporting, real estate
transactions (buying, selling, renting) and property management.

## 2. What the browser and the source showed

Every row was seen on the demo community or read in the file named.

### The header and navigation

| # | Finding | Where |
|---|---|---|
| H1 | A phone shows four layers of navigation at once: the top bar, the section capsule, a page's own tab row, and the dock. On Members the word "Members" appears three times in the first 320 px (the active pill, the title, the page's own tab), under a "People" eyebrow | `/demo/admin/members` at 375 px |
| H2 | The top bar's largest element is the community's name, on every page. It answers "which community", which changes rarely, and not "where am I", which changes on every tap | `App/Nav.vue:263-310` |
| H3 | The dock is icons only (names are off by default since role-first Session 18). An admin has eight or nine hubs behind unlabelled glyphs; on a phone four show and the rest sit behind a ninth glyph | `registry.ts:185`, `app-prefs.ts:11-14` |
| H4 | One destination has several names. The Money hub's page is titled "Finances" and its pill is "Payments". The Settings hub's dock name is "Setup". The Dashboard's dock name is "Home". Approvals is a pill under Money and again under Requests | `registry.ts:66-138`, `/demo/admin/payments` |
| H5 | Hubs are grouped by kind of record (People, Records, Requests), so configuration and daily work share a hub: Units, Board terms and Teams sit beside Members; Rules and Governing Docs beside Meetings | `registry.ts:78-129` |
| H6 | Navigation hides in the community switcher ("People & members", "Preview member view"), and "+ New" leaves the header on a phone for the dock's Apps card | `OrgSelector.vue:131-145`, `Nav.vue:343-347` |

### Small screens

| # | Finding | Where |
|---|---|---|
| P1 | The page's primary button runs off the right edge: "New charge", "New request" and "Add Unit" are all clipped at 375 px | Payments, Requests, Units |
| P2 | The list is not on the first screen. Requests shows four full-width stat cards before the first request; Members shows three stat cards and a chart; Payments shows two tiles, two stat cards and a chart | same pages |
| P3 | Chrome takes about a third of an 812 px screen before any content: top bar and capsule about 185 px, the dock about 90 px | every page |
| P4 | "Worth a look 24" is the same card on every page, above that page's own content | Members, Payments, Requests |
| P5 | The admin home lists eleven names as chips under one notice, then eight under one form, before the figures (past due, open requests) that sit two screens down | `/demo` |
| P6 | Each unit card carries a full-size red Delete button | `/demo/admin/units` |

One page header component feeds 41 pages and its buttons go through one outlet
(`App/PageHeader.vue:69`, `App/HeaderOutlet.vue`), so P1 is one fix, not 41.

### Setup and operation

| # | Finding | Where |
|---|---|---|
| S1 | Nothing records that a community is set up. `hoa_organizations` has no such field, and the layout ids are admin, manager, member and sheet only | `core/types/directus.ts:1649-1747`, `registry.ts:184-191` |
| S2 | "Setup health" checks three things: the plan, the custom domain and payouts. It does not look at units, members, the board, features or branding | `core/shared/home/setup-health.ts:20-51` |
| S3 | After paying, a new admin lands on the Dashboard, built for a running community, with no units and no members. There is no checklist | `OrganizationSetupForm.vue`, `dashboard.vue:17-31` |
| S4 | Units and members are entered one at a time. No bulk entry or import exists | no import route or page in the repo |

### Cards

| # | Finding | Where |
|---|---|---|
| C1 | A unit card is the stock form card: a centred number, a centred status word, then three buttons (Records, Edit, Delete) stacked in a footer. The whole card is already a link to the same place as Records. It says nothing about the unit: no occupant, no balance, no lease | `pages/UnitsPage.vue:213-250` |
| C2 | Every figure is its own box. A page's summary is three or four separate cards, each with an icon tile, a number and two labels, so a phone shows boxes, not information | Members, Requests, Payments |
| C3 | The card material is an opaque white box with a 1 px grey ring and a drop shadow. Glass is on the chrome only, by a rule decided on 2026-11-18 and enforced by `audit:glass-content`, so no card carries any of the glass's light | `earnest-ui.css:763-778`, `docs/ux-standards.md` |
| C4 | The look lives in two places that reach nearly every card: the `.ios-card` class (105 files) and the `AppCard` wrapper (54 files) | `earnest-ui.css`, `App/Card.vue` |

C1 and C2 are anatomy; C3 is material. Changing the material alone would leave a glass box
with three buttons in it, so the plan changes both.

### Not checked

Only the demo admin was used. Member, board and manager views were not opened. On scroll at
375 px the community name and the page title overlapped in the top bar; the Browser pane stalls
transitions, so that needs a real phone before it is called a bug. Nothing was seen on a device.

## 3. The proposal

### 3.1 A community has two states, and the app knows which

**Setting up**, then **Running**. The state belongs to the community, not to the person.

- `setupProgress(org, counts)` replaces the three-check `setupIssues` with the real list:
  units entered against `declared_units`, members invited, board seated, features chosen,
  payouts connected (when payments is on), public site and branding, first dues schedule.
  Each step is required or optional, and done or not is derived from data, as today.
- One stored fact: `hoa_organizations.launched_at`. It is stamped by a "Go live" button that
  enables when the required steps are done. No community is live, so there is nothing to
  migrate; the demo seed stamps its two.
- **While setting up**, the admin's home is the checklist. Each step opens the page or sheet
  that completes it and returns. The dock shows Setup's areas only.
- **Once running**, the home is Today (§3.3) and Setup leaves the dock. It becomes one
  workspace, reached from the community switcher and Search, with its own pills and a
  "Back to Today" control. Entering it is deliberate and leaving it is one tap.

**Why not a switch each person flips.** A personal toggle is a state people forget they are in,
and it lets two admins of one community see different apps. `plan-unified-experience.md` §5
already chose "both sets, not a mode switch" for people with two hats. A community state plus a
separate Setup workspace gives the same focus with no hidden state.

**Access does not change.** Every entry keeps its `needs`; the route gates read the same
registry. This plan changes which entries a layout offers and in what order, nothing else.

### 3.2 Hubs follow the job

Proposed layout for a running community's admin (confirmed by Peter in Session 1, D4, 2026-12-01):

| Hub | Holds | Serves the goal |
|---|---|---|
| **Today** | Needs you, at a glance, what's new | everything, in one screen |
| **Work** | Requests, Projects, Tasks, Approvals (one place) | project management, property management |
| **Money** | Charges, Expenses, Ledger, Reports | reporting |
| **Community** | Email and notices, Channels, Polls, Meetings, Documents | communications and engagement |
| **Homes** | Directory, Units, Vendors, and later Leases and Sales | real estate transactions, property management |
| **Board** | Board Room, Responsibilities, Rules, Governing Docs, Activity | board communications and transparency |

**Setup workspace:** Organization, Building (unit structure), Member import and invitations,
Board and terms, Teams and delegation, Features, Payment setup, Public site and domain,
Billing, Data.

Three placements the table above does not name, confirmed with D4 on 2026-12-01: Leads (public
site inquiries) goes to Work, Storage (raw files) sits under Community › Documents, and AI spend
goes to Setup › Billing. Building feed and Moderation go to Community; Board roster and Activity
to Board.

A unit appears twice on purpose. In Setup it is structure you define once. In Homes it is a
record you look up: who lives there, what they owe, its lease, its history.

**Homes is where transactions land.** Sales, leases and resale certificates are not built, and
building them is outside this plan. The hub gives them a place, and resale and estoppel
certificates are a per-document fee most platforms charge, which fits the platform's revenue goal.

### 3.3 The chrome answers one question per layer

| Layer | Answers | Today | Proposed |
|---|---|---|---|
| Top bar, left | Switch community | A round mark with no name beside it | Unchanged: the round mark is the switcher (D2, decided 2026-12-01) |
| Top bar, centre | Which community, and where am I | The community's name | The community's name stays centred, with the page's title centred below it in smaller text; on desktop that line reads hub › page (D2) |
| Top bar, right | Find, talk, me | Search, Messages, avatar | Unchanged; "+ New" returns on a phone as the page's own action (§3.4) |
| Section pills | This hub's pages | A capsule under the bar | Kept, and the only pill row: a page's own tabs become a segmented control inside the page |
| Dock | The hubs | Icons, names off | Five named tabs on a phone (Today, Work, Money, Community, More); names on at every width |

One name per destination, taken from the registry: the dock, the pill, the page title and
Search all print the entry's label. `audit:page-h1` gains a check that a page's title is its
entry's label, so the names cannot drift again.

One of these reverses an earlier choice: names off by default (D1, decided 2026-12-01: names on).
D2 kept the community's name in the centre and added the page under it, so that earlier choice stands.

### 3.4 A phone page starts with the work

A contract for every page at widths under 640 px, built into the shared components so pages
comply without being edited one by one:

1. **Nothing leaves the viewport.** The header's primary action sits on its own row, full
   width, or as one floating button above the dock. Fixed in `AppPageHeader` and its outlet.
2. **The first record is on the first screen.** Summary figures become one compact strip
   (two columns or a side-scrolling row, at most 96 px tall). Charts move below the list or
   behind a "Summary" disclosure.
3. **One pill row.** The section capsule only.
4. **Attention lives on Today.** Other pages show their own items, not the community's 24.
5. **Long lists of people collapse to a count** that opens a sheet ("11 have not acknowledged").
6. **Destructive actions sit in the overflow menu,** as role-first §2.3 already says.

Two measured gates replace looking: on a fixed list of routes at 375 px, no element's right
edge passes the viewport, and the first record row's top is above 700 px. Both are read with
`getBoundingClientRect` in the Browser pane, which does not depend on animations finishing.

### 3.5 Cards: fewer boxes, a glass finish, four patterns

**Material.** Decided 2026-12-01 (Peter, D6): **option A**, solid with a glass finish. Option B is kept below as the record of what was weighed:

| | A. Solid with a glass finish (chosen) | B. Translucent cards |
|---|---|---|
| What it is | The card stays opaque. It gains what makes glass read as glass: a bright top-edge highlight in place of the grey ring, radii that share a centre with what is inside, a softer and wider lift, and a press that sinks and springs back | The card itself is a material: blur and a 70–80% fill over the page's backdrop |
| Legibility | Text contrast is unchanged | Every text pair on a card is regraded in light and dark; the 2026-11-20 review found translucent tiles had the lowest contrast on the screen |
| Cost | One CSS recipe and `AppCard`; no rule changes | The same, plus reversing the content-is-solid rule, `audit:glass-content` and `audit:contrast-pairs`, and a blur per card on long lists (the reason form fields are solid today) |

Apple's own Liquid Glass keeps content opaque and puts the material on what floats over it.
Option A follows that and still changes how every card looks. The content-is-solid rule,
`audit:glass-content` and `audit:contrast-pairs` stay as they are.

**Anatomy.** Four patterns, built once in `/ui-kit`, replace hand-made cards:

| Pattern | For | Rules |
|---|---|---|
| **Record tile** | A thing you open: a unit, a vendor, a project | The whole tile is the tap target. It shows what you would open it to learn (unit: number, who lives there, owner or tenant, balance if any, a status dot). No buttons; Edit and Delete are in a menu on the tile and on the record |
| **Grouped list** | Many records of one kind | One surface, rows divided by hairlines, not a box per row |
| **Summary strip** | A page's figures | One surface with the figures side by side, not one card each (this is §3.4's compact strip) |
| **Callout** | One thing that needs attention | The existing one-line attention treatment |

Left-aligned text, one weight of title, no centred card titles, no footer button stacks.
A new ratchet, `audit:card-anatomy`, counts cards with a button stack in the footer and
shadcn `CardHeader`/`CardFooter` used outside the four patterns, so the count only goes down.

## 4. Sessions

Each session is a fresh conversation, opens only the files in its row and its section here,
and ends with three lines under §7. Per commit, run the checks for the routes it touched;
run the full suite, typecheck and `audit:all` once at the end of the session.

| # | Session | Model | Open only | Done when |
|---|---|---|---|---|
| 1 | **Decide with mock-ups.** One artifact: two header and dock concepts at 375 and 1280 px, the §3.2 hub map, the Setup checklist home, one phone index page before and after, and the Units page in the option A material with the four patterns. No code | Opus | §2, §3, `App/Nav.vue`, `App/Dock.vue`, `registry.ts:60-200`, `earnest-ui.css:763-778`, `pages/UnitsPage.vue:205-255` | D1–D5 answered and written into §6 |
| 2 | **Lifecycle, spec and pure code.** `setup-progress.ts` with a table test per step, the `launched_at` script, `GET /api/org/setup-progress`, "Go live" route | Opus | §3.1, `core/shared/home/setup-health.ts`, `Home/AdminSetup.vue`, `setup-organization.post.ts` | tests pass for empty, partial, ready and launched communities |
| 3 | **Setup home.** The checklist as the admin home until launch; each step deep-links and returns; Go live | Sonnet | §3.1, Session 2's files, `pages/DashboardPage.vue`, `[slug]/index.vue` | a new community lands on the checklist and reaches Today after Go live |
| 4 | **Bulk entry.** Units from a pattern (floors and numbering) or pasted rows; members from pasted rows or CSV, with a preview and per-row errors | Sonnet | §2 S4, the units and members create routes, `InviteMemberForm.vue` | 40 units and 40 members entered in under two minutes on the demo |
| 5 | **Registry: hubs by job.** A `kind` on each entry (setup or operate), the running-admin layout, the Setup workspace layout, `layoutFor` reading the state, redirects for moved hub roots | Opus | §3.2, `registry.ts`, `useNavContext.ts`, `useSectionNav.ts`, their tests | registry table tests pass; every existing route is still reachable (the walk-pages test) |
| 6 | **Header and dock.** The concept chosen in Session 1, phone and desktop | Sonnet | §3.3, `App/Nav.vue`, `App/Dock.vue`, `App/SubNav.vue`, `OrgSelector.vue` | each layer shows what §3.3's table says, at 375 and 1280 px |
| 7 | **One name per destination.** Titles, pills and dock names from the registry; the `audit:page-h1` check | Haiku | §3.3, the files the audit lists | the audit is at zero |
| 7a | **Card material and patterns.** Option A's recipe in `.ios-card` and `AppCard`; Record tile, Grouped list and Summary strip as components in `/ui-kit`; `audit:card-anatomy` as a ratchet; Units rebuilt as the proof | Sonnet | §3.5, `earnest-ui.css` (the card block), `App/Card.vue`, `App/StatCard.vue`, `pages/UnitsPage.vue`, `app/pages/ui-kit.vue` | the patterns show in `/ui-kit` in light and dark; `audit:contrast-pairs` passes; a unit tile shows occupant and balance and has no buttons |
| 7b | **Card sweep.** Every card the new audit lists, onto a pattern | Haiku | §3.5, the files the audit lists | the audit is at zero or each remaining card is tagged with a reason |
| 8 | **Phone contract in the shared components.** Header actions, the compact summary strip, one pill row, dock clearance; the two gates as a script; proven on Requests, Payments and Members | Sonnet | §3.4, `App/PageHeader.vue`, `App/HeaderOutlet.vue`, `App/StatCard.vue`, `App/ResourceIndex.vue` | both gates pass on the three pages |
| 9 | **Phone sweep, index pages.** Every page the gate script lists as failing | Haiku | §3.4, the failing pages only | both gates pass on every index route |
| 10 | **Phone tooling and the shared fixes.** Playwright as a dev dependency so `pnpm check:phone` signs into the demo and measures every route by itself; a "More" menu in `AppPageHeader` for the actions Session 8 hid on a phone; `ResourceIndex`'s filter rows folded on a phone (Responsibilities' first job at 830 px); Channels' split view on a phone | Sonnet | §3.4, `App/PageHeader.vue`, `App/HeaderOutlet.vue`, `App/ResourceIndex.vue`, `scripts/check-phone-layout.ts`, `scripts/phone-gate-probe.js`, the channels page | `pnpm check:phone` runs unattended over every index route and passes |
| 10b | **Phone sweep, the rest, and the card patterns.** Record pages, settings forms, compose, meetings, governing documents; the lists Session 7b only stripped move onto Grouped list or Record tile | Sonnet | §3.4, §3.5, the routes `check:phone` lists as failing, and the 7b commits' pages | `pnpm check:phone` passes on the listed routes; each 7b list page uses a pattern or says why not in §7 |
| 11 | **Today.** The running admin's home: needs you with collapsed lists, figures on the first screen, attention removed from other pages | Sonnet | §3.4, `core/shared/home/roles.ts`, `Home/Page.vue`, `Home/Stacks.vue` | past due and open requests are visible at 375 px without scrolling |
| 12 | **Walk-through.** One seeded login per role (`seed-demo-roles.ts`), 375 and 1280 px; output is a fix list | Haiku | §2's tables as the checklist | the list is appended to §7 |
| 13a | **Navigation for everyone but the admin.** Session 12 fix list #2–6, 13, 16, 17: one resident dock (Home, Payments, Requests, Meetings, More) on every route; one desktop slot per destination grouped into §3.2's hubs; More-sheet and switcher links built from the slug and shown only to roles that can open them; the manager's home leads with the queue, counted from the queue's own query | Opus | §3.2, §3.3, §7's Session 12 fix list, `core/shared/nav/registry.ts`, `useNavContext`, `useSectionNav`, `App/Nav.vue`, `App/Dock.vue`, the switcher, `core/shared/home/roles.ts`, `Home/Page.vue` | items #2–6, 13, 16, 17 closed, or each open one has a reason in §7 |
| 13b | **Page fixes from the walk.** Session 12 fix list #1, 7, 8, 10, 11, 12, 14, 15, 18, 19, 21; #9 in the demo seed only | Sonnet | §3.4, §7's Session 12 fix list, the pages each item names, `core/shared/demo/seed.ts` for #9 | the items closed, or each open one has a reason in §7; `pnpm check:phone` passes on `/demo`, `/demo/payments`, `/demo/ledger`, `/demo/admin/responsibilities` |

Order: 1 first. 2 → 3 → 4. 5 after 2; 6 and 7 after 5. 7a → 7b, and 7a before 8 (the summary
strip is one of its patterns). 8 → 9 and 10. 11 after 5 and 8. 12 and 13 last. Sessions 2 and
7a do not depend on each other and can run in parallel worktrees.

Fifteen sessions: three on Opus, eight on Sonnet, four on Haiku, none on Fable.
A session moves up a model only after its gate fails twice on the same cause, and then
only for that failure.

### 4a. Running the sessions in sequence (set up 2026-12-01)

One session, the conductor, starts each row below as a fresh session on that row's model,
checks the result itself, and starts the next. It writes no code.

**Manifest.** `Gate` is run by the session before it finishes and again by the conductor.
`G` = `pnpm typecheck && pnpm test && pnpm audit:all`.

| # | Model | After | Stops for Peter | Gate |
|---|---|---|---|---|
| 1 | `claude-opus-5-5` | — | **Yes, throughout:** D1–D5 | §6 has an answer in every row |
| 2 | `claude-opus-5-5` | 1 | **Before the `launched_at` script runs on the live Directus** (dry run first) | G; the four setup-progress cases pass |
| 3 | `claude-sonnet-5-5` | 2 | — | G |
| 4 | `claude-sonnet-5-5` | 3 | — | G |
| 5 | `claude-opus-5-5` | 4 | — | G; the walk-pages reachability test passes |
| 6 | `claude-sonnet-5-5` | 5 | — | G |
| 7 | `claude-haiku-5-5` | 6 | — | G; `pnpm audit:page-h1 --check` |
| 7a | `claude-sonnet-5-5` | 7 | — | G; `pnpm audit:card-anatomy --check` exists and passes |
| 7b | `claude-haiku-5-5` | 7a | — | G; `audit:card-anatomy` at zero or every hit tagged |
| 8 | `claude-sonnet-5-5` | 7b | — | G; the phone-gate script passes on Requests, Payments, Members |
| 9 | `claude-haiku-5-5` | 8 | — | G; the phone-gate script passes on every index route |
| 10 | `claude-sonnet-5-5` | 9 | — | G; `pnpm check:phone` passes unattended on every index route |
| 10b | `claude-sonnet-5-5` | 10 | — | G; `pnpm check:phone` on the swept routes |
| 11 | `claude-sonnet-5-5` | 10b | — | G |
| 12 | `claude-haiku-5-5` | 11 | **After:** Peter prunes the fix list | the list is in §7 |
| 13a | `claude-opus-5-5` | 12 | — | G; the walk-pages reachability test passes |
| 13b | `claude-sonnet-5-5` | 13a | — | G; `pnpm check:phone` on the routes in its row |

Three stretches run without Peter: 3→4, 5→11, and 13. Pushing and deploying are never part of a session.

**The brief each session gets** (its whole prompt; the conductor fills the blanks):

> Read `docs/plan-operate-first-ux.md` §⟨sections⟩ and the row for Session ⟨n⟩ in §4. Open only
> the files in that row. Build it in small commits on `main` (per commit, check only the routes
> it touched). Before finishing, run the row's gate from §4a once, then write three lines under
> §7 (what shipped, what deviated, the commits) and commit that. Do not push, deploy, or run a
> script against the live Directus without Peter's go-ahead. If the gate is not met within the
> row's files, stop, write what failed, where and what was tried under §7, and end.

**The conductor, after each session ends:**

1. Read only that session's §7 lines and `git log --oneline` since the last session. Never its transcript.
2. Run the row's gate itself. A session's own report is not proof.
3. Gate passes and the tree is clean: mark the row `[x]` in §7 and start the next row on its model.
4. Gate fails: start one retry on the next model up (Haiku → Sonnet → Opus), briefed with that
   failure only. A second failure stops the sequence and tells Peter what failed.
5. A row marked "Stops for Peter", an unclean tree, or a session that asked a question: stop and say so.

One session at a time, in this checkout, so nothing needs merging.

## 5. Why this plan

- **It fixes causes, not pages.** The clipped buttons, the buried lists and the repeated names
  each come from one shared component or one registry, and the card's look from one CSS block
  and one wrapper. Four of the fifteen sessions change shared code; the sweeps after them are mechanical, which is why they run on Haiku.
- **The expensive model is used where a wrong call costs most.** Opus decides the look once
  (Session 1), specifies the one new piece of state (Session 2) and regroups the registry that
  every gate reads (Session 5). Everything else is execution against a written gate.
- **Decisions come before code.** The last two chrome rebuilds (role-first Sessions 15 and 18)
  went from an approved mock-up to one gated commit each. Session 1 repeats that, so no build
  session carries a design argument.
- **Setup ends.** Today an admin sees Units, Board terms, Features and Billing beside the
  request queue for the life of the community. After launch they are one tap away and out of sight.
- **It is cheap to build on what exists.** The registry already drives the dock, the pills,
  Search and the route gates. Setup health is already derived. No permission changes, one new
  field, and one new feature (bulk entry) that needs no new collection.
- **Every area in the goal has a hub.** Projects and property management in Work, communications
  in Community, transparency in Board, reporting in Money, transactions in Homes.

**What it costs.** Session 5 moves hub roots, so bookmarks and the custom-domain redirect map
need redirects (the pattern exists from content-first Phase A). Named dock tabs take more
width than glyphs. Session 4 is feature work inside a UI plan; without it the checklist's
first two steps are still forty forms each.

## 6. Decisions for Peter (Session 1 shows each as a mock-up)

| # | Question | Recommended |
|---|---|---|
| D1 | Dock names on by default, and a five-tab named bar on a phone? | Yes. Reverses Session 18's "names off". **Decided 2026-12-01: yes.** Names on at every width; a phone gets five named tabs (Today, Work, Money, Community, More) |
| D2 | The top bar's centre shows the page, and the community's name moves beside its mark? | Yes. **Decided 2026-12-01: no, a variant.** The community's name stays centred and the page's title sits centred below it in smaller text (hub › page on desktop); the round mark stays the switcher. §3.3 updated |
| D3 | Setup and running as a community state with a Go live button, not a personal toggle? | Yes. **Decided 2026-12-01: yes.** Checklist home until Go live; then Setup is a workspace reached from the switcher and Search |
| D4 | The six hubs in §3.2, including Homes as the place for leases and sales later? | Yes; names open to change. **Decided 2026-12-01: yes, as shown**, names included, with Leads in Work, Storage under Community › Documents and AI spend under Setup › Billing (§3.2) |
| D5 | On desktop, keep the bottom dock, or move the hubs to a left sidebar with their pages listed under them? | Keep the dock for now; the sidebar removes a layer on wide screens but rewrites chrome finished on 2026-11-28. Mock both. **Decided 2026-12-01: keep the dock**, now with names (concept A) |
| D6 | Cards: solid with a glass finish (A), or translucent (B)? | **Decided 2026-12-01: A.** |

## 7. Status

| Session | State | Notes |
|---|---|---|
| 1 | [x] 2026-12-01 | D1–D5 decided; see the three lines below |
| 2 | [x] 2026-12-01 | Lifecycle, spec and pure code; see the three lines below |
| 3 | [x] 2026-12-01 | Setup home and Go live; see the three lines below |
| 4 | [x] 2026-12-01 | Bulk entry; see the three lines below |
| 5 | [x] 2026-12-01 | Registry: hubs by job; see the three lines below |
| 6 | [x] 2026-12-01 | Header and dock; see the three lines below |
| 7 | [x] 2026-12-01 | One name per destination; see the three lines below |
| 7a | [x] 2026-12-01 | Card material and patterns; see the three lines below |
| 7b | [x] 2026-12-01 | Card sweep; see the three lines below |
| 8 | [x] 2026-12-01 | Phone contract in the shared components; see the three lines below |
| 9 | [x] 2026-12-01 | Phone sweep, index pages; responsibilities is the one open route, with its reason below |
| 10 | [x] 2026-12-01 | Phone tooling and the shared fixes; `check:phone` passes on every index route; see below |
| 10b | [x] 2026-12-01 | Phone sweep, the rest, and the card patterns; see below |
| 11 | [x] 2026-12-01 | Today: figures first, people lists collapsed; see below |
| 12 | [x] 2026-12-01 | Walk-through; the fix list is below |
| 13a | [x] 2026-12-01 | Navigation for everyone but the admin; see below |
| 13b | [x] 2026-12-01 | Page fixes from the walk; see below. The plan is complete. |

Session 1 (2026-12-01):
- Shown: today's header and dock beside concept A (named bar and dock) and concept B (desktop sidebar) at 375 and 1280 px; the §3.2 hub map with the Setup workspace; the Setup checklist home with Go live and how Setup is reached once running; Requests at 375 px before and after §3.4; Units as Record tiles, a Grouped list and a Summary strip in option A.
- Decided: D1 yes; D2 a variant (name stays centred, page title centred below it in smaller text, mark stays the switcher; §3.3 updated); D3 yes; D4 yes as shown (Leads, Storage, AI spend placed in §3.2); D5 keep the dock, named.
- Artifact: https://claude.ai/artifact/YGwaaJ3eENTYGJjSkq6jkU (version 2 shows concept A with D2's centred two-line title; Session 6 builds from it).

Session 2 (2026-12-01):
- Shipped: `docs/spec-setup-progress.md`; `setupProgress(org, counts)` in `core/shared/home/setup-progress.ts` (seven steps, `canGoLive`, `state`) with table tests for empty, partial, ready and launched; `pnpm add:launched-at` (run on the live Directus at Peter's go-ahead, types regenerated); `GET /api/org/setup-progress` and `POST /api/org/go-live` (admins of that community only, one batched read, 409 naming open steps, idempotent once running); the demo seed stamps its two communities. `setupIssues` unchanged. Gate G green (323 files, 5147 tests, 24 audits).
- Deviated: required = units, members, and payouts and first dues schedule when payments is on; board, features and site are optional (one constant, `REQUIRED`). Members counts as done with any member besides the first admin or a pending/accepted invitation. The demo seed was changed but not run. There was no duplicate `## 7. Status` heading to remove.
- Commits: f809a77a, 14e8ea6d, 7ffc18e5, d1aba3c3, fe582739, e0576ad3.

Session 3 (2026-12-01):
- Shipped: while a community is setting up, an admin's `/{slug}` is `Home/SetupChecklist.vue` (required and optional groups, each step linking to its page, progress re-read on every visit to the home); Go live is enabled only when `canGoLive`, otherwise the line under it names the open steps (`goLiveHint`); it confirms with `useConfirm()`, posts `/api/org/go-live` and swaps to the dashboard in place. `workspaceHome()` in `setup-progress.ts` picks the home, with a table test (`tests/shared/setup-home.test.ts`). `/demo` still opens on the dashboard; the checklist and Go live were seen in the browser pane by stubbing both endpoints in the page (no Directus writes). Gate G green (324 files, 5160 tests, 24 audits).
- Deviated: a step "returns" by Back or the dock, not by the completing page sending you home (that would mean editing those pages, outside this row); the home re-reads on return so the step shows done. A failed progress read falls back to the dashboard. The dock and section pills still show the running layout while setting up (Session 5), and at 375 px the long page title runs into the switcher chevron in the bar (Session 6). In the browser pane the confirm dialog ignored pointer clicks after several client navigations and needed the keyboard; not reproduced outside the pane.
- Commits: f312722e, 64862148, and this one.

Session 4 (2026-12-01):
- Shipped: `core/shared/units/bulk-units.ts` (pattern floors × per-floor numbers with prefix and digits, or pasted rows with an optional status column) and `core/shared/members/bulk-members.ts` (pasted rows or CSV, header in any order or name/email/unit/type positional; `blockedEmails` runs the single invite's `inviteGateFor` plus pending invitations), with table tests; `POST /api/hoa/units/bulk-create` and `POST /api/hoa/invite-members` (admin of that community only, rows re-checked server-side, one `createItems` per request, per-row results), with route tests; `issueInvitations` in `invitations.ts` (one org read, one role read, one create, then the emails; `issueInvitation` wraps it). "Add several" on Units and "Import" on Members as bottom sheets (input → preview table with per-row problems → create → count and skipped-with-reason); the checklist's Units and Members steps open them (`?bulk=1`, `?import=1`) until done. On `/demo`: 40 units (floors 3–12, 01–04) and 40 pasted members at example.com in 65 s end to end, including dismissing the What's-new dialog; the server log shows all 40 invitation emails suppressed by the demo guardrail, none sent. Then deleted exactly those 40 invitations and 40 units by id (the demo is back to its 4 units); bulk invite creates no `hoa_members` rows. Gate G green (326 files, 5199 tests, 24 audits).
- Deviated: opened `core/server/utils/invitations.ts` (to batch the single invite's logic) beyond the listed files. The pattern runs floors 3–12 because the demo already has 101, 102, 201 and 202; the sheet flagged those four as existing when tried with floors 1–10. Bulk invites always use the Member role (owners and tenants); managers and admins stay one at a time. A one-person `issueInvitations` keeps the single `createItem` so the existing invite tests are unchanged. The CSV is read in the browser (file → text), not uploaded.
- Commits: d9e96272, e7c48573, 5657d222, 88ff6e19, and this one.

Session 5 (2026-12-01):
- Shipped: `kind` (`setup` | `operate`) on every registry entry; the running admin layout (Today, Work, Money, Community, Homes, Board, then Setup; Queue first with the manager hat) with §3.2's pills, and a `setup` layout (the checklist, then Organization, Building, Members & invitations, Board & terms, Teams, Users & roles, Features, Payment setup, Public site, Billing, AI spend, Data), which is also the Setup hub's pill list. `layoutFor` takes `state`; `useNavContext` reads it from `launched_at`, now one of `/api/hoa/find`'s admin-only fields (same batch), and Go live patches the cached org. `/admin/reporting` (Records, retired) redirects to Community; `/admin/people` and `/admin/more` still redirect, now as Homes and Work. Tests: `tests/shared/nav-hubs.test.ts` (both layouts and states, Setup reachable by Search in both, every `needs` and every page × 20 personas' gate equal to `fixtures/nav-gate-baseline.json` frozen before the change, and the walk over every page under `[slug]`, with `ROUTE_ONLY_PAGES` in the registry). On `/demo` at 1280 px: seven dock slots and each hub's pills as listed; the three old roots land on Email, Members and Requests. Gate G green (327 files, 5328 tests, 24 audits).
- Deviated: ids kept where a hub took over a section (dashboard → Today, requests → Work, people → Homes, settings → Setup; badges and roots keep working); `comms` and `records` retired for new `community` and `board-hub` with `needs: [admin]` (their module lists would hide meetings and documents with them), the Board hub's `routes` keeping `/admin/reporting` admin-gated. Ledger sits under Board, not Money (Money hides when payments and expenses are off; the ledger has no module); Building feed stays under Today (the dock picks a slot by path, so `/?tab=building` is always Today). Setup is still the last dock slot until Session 6 moves it to the switcher (`SETUP_HUB`). New entries: `setup-home`, `unit-structure` (`/admin/units?bulk=1`), `member-import` (`?import=1`), `board-terms` (`/board`), `payment-setup`, `data`; no Tasks, Reports, Leases or Sales (no page). Opened beyond the row: `public-org.ts` and its test, `[slug]/index.vue`, `useAppNav.ts` (badge keys), `Dock.vue` (one line: `isAdminLayout`), the page-transition test. The Setup layout was checked by tests only; both demo communities are launched.
- Commits: 18ee0ab8, 312b5ae2, f27646a7, d4599172, and this one.

Session 7a (2026-12-01):
- Shipped: option A's material from one token set in `earnest-ui.css` (`--card-hl`, `--card-edge`, `--card-radius`/`-inner`; `.ios-card` composes `--card-rest` and `--card-lift` once and `AppCard` reads them), `.card-press` and `.status-dot`; plain (1 px ring) under reduced transparency and increased contrast, static under reduced motion. `AppRecordTile`, `AppGroupedList`/`AppGroupedRow`, `AppSummaryStrip` in `/ui-kit` (data and empty states, plus the existing callout). Units are Record tiles (number, occupant, owner or tenant, balance when owed, status dot; Edit and Delete in the menu, Delete still confirms) under a Summary strip, from two batched reads joined by `unitTiles()` (`core/shared/units/unit-tiles.ts`, table-tested). `audit:card-anatomy` ratchet at 70, in `audit:all`. Measured in the pane at 375 and 1280 px: light and dark box-shadow, 16.9 px card radius, 7.5 px chip radius, 57 px strip. Gate G green (26 audits).
- Deviated: the card radius is 18 px (was 16) and the lift is wider; a balance is counted once, on the member's primary unit; the demo has no balances, so the balance chip was seen in `/ui-kit` only. Light mode was measured on `/ui-kit`; the pane kept the app's dark theme on Units. The first card commit also carried the Units page and `unit-tiles` files (an earlier hook-blocked commit had staged them).
- Commits: b36f67b3, 0a716e50, f3a0d7f7, and this one.

Session 7b (2026-12-01):
- Shipped: `audit:card-anatomy` at 0 (from 70; 24 files, one commit each, BASELINE lowered in each). Every shadcn `CardHeader`/`CardFooter` is now a plain block with the same classes; the Settings subscription footer, the invite and organization-setup action pairs and the transition wizard keep their handlers and routes. Gate G green (329 files, 5362 tests, 26 audits), run with some unrelated uncommitted Units and demo-seed edits present in the tree (not committed here). Browser at 375 px on Members, Users, Email, Data and Billing: `scrollWidth` 375 on each, and the only elements past the viewport are inside their own scrollers or the empty toaster region; the former actions are present.
- Deviated: the audit listed 24 files, not about 15. Most list cards kept their row markup and only lost the shadcn parts; no list was rebuilt as a Grouped list or Record tile, and no `allow-card-anatomy` tag was needed. Form action pairs moved into a plain row inside the card body, not the sheet's own action area. A card shell (`AppCard`) remains around every converted block. One MembersPage commit was amended once to include its BASELINE, before any push. Billing's single non-scroller overflow was not identified element by element; the Email page's was the toaster.
- Commits: fe92dacf, 92c706ee, 751657a0, d40ee78f, 64f8ac84, 4232f947, b85ec8be, 408b4607, 9dd778a1, 3fb8e437, c485a7b7, a099dada, d9ce75af, 4be11067, 571994e9, 7c8a7f3a, 64e782fe, 7bfb646d, 71ebb4db, 66aa6f75, 883c6c7d, 258d5bdc, c702ff8d, 7c8b1dd7, and this one.

Conductor (2026-12-01, after 7b):
- Demo balances: unit tiles read `hoa_members.outstanding_balance`, which nothing writes, so every tile said $0. `unitTiles` now sums open charges (3ea60c33); the seed gives each demo units and houses its residents (4f504885, run on the live demo). Harborview reads 12 units, 8 occupied, 7 owing $5,760.00, checked at 1280 and 375 px.
- 7b met its gate by removing shadcn parts, not by moving lists onto Grouped list or Record tile, so those pages look much as before. Carried to Session 10b (Sonnet: it needs judgment per page); Session 9 stays on the phone gates. Seen on Units: the eyebrow still says "People" under the Homes hub (for Session 12).
- Still reading `outstanding_balance`, so likely $0 there too: email merge's "Balance due", AI notices and the entity context (`core/server/utils/email-merge.ts`, `ai-notices.ts`, `entity-context.ts`). Outside this plan.

Session 8 (2026-12-01):
- Shipped: below 640 px a page header's actions take the full width under the title, wrap, and the last one fills its own row (`App/PageHeader.vue`, `App/HeaderOutlet.vue`; the outlet's right gutter was being overwritten by the layout's `.app-inspector-pad` and is restored, which also squares the desktop actions with the content edge); `App/StatBand.vue` (a page's stat cards become one surface, at most 96 px, scrolling sideways; desktop is the caller's grid, unchanged) and `App/PhoneFold.vue` (charts behind a "Summary" row, width from `useWidthClass`), used by `Admin/RequestsGlance`, `MoneyGlance`, `PeopleGlance` and Payments' two totals; the community-wide `DirectorLayer` strip removed from Members, Payments, Projects and Meetings (Today has its own band; a record's page keeps its entity-mode layer); main clears the dock by `--app-dock-h`; `scripts/phone-gate-probe.js` and `pnpm check:phone`. Measured at 375x812, animations off, `getBoundingClientRect`: Requests first row 516 px, Payments 616, Members 658, no element past the viewport (`scrollWidth` 375), on each; 1280 px checked by screenshot on all three. Gate G green (329 files, 26 audits, typecheck).
- Deviated: Playwright is not a dependency, so `check:phone` runs Playwright only if it is installed ad hoc (that branch has not been run) and otherwise prints the Browser-pane steps; the numbers above came from the probe in the pane. No overflow menu: a phone hides secondary actions instead (Requests' Website leads and Teams; Members' Import, which the setup checklist still opens with `?import=1`; Payments' Manage expenses; Members' Manage Units and Invite row), each reachable from the nav. Requests had its own hand-rolled header, now `AppPageHeader`. The outlet's blurb is hidden on a phone. Members' tabs were already a segmented control inside the page; the section capsule is Session 6's. The probe's "first record row" is the first `tbody tr`, `li`, record tile or grouped row in `main`; `null` below means it found none.
- Index routes still failing at 375 px (for Session 9; iframe sweep in the pane, `/demo/admin/<route>`): overflow: documents ("Upload Documents" button), users ("Manage Members" button); first row below 700 px: communications (1096), responsibilities (1119); no row found (card or form pages, or the empty state, so each needs a look): announcements, approvals, boardroom, channels, email, files, meetings, moderation, projects, settings, teams. Passing: requests, payments, members, expenses, units. Not swept: `/demo/admin` (Today), `more`, `people`, `reporting` (redirects), `communications/*`.
- Commits: 652bda8d, e250de38, and this one (the PhoneFold width fix is the one before it).

Session 9 (2026-12-01):
- Shipped: documents' Upload button and users' Manage Members wrap (both overflow gates pass); communications' four figures in `AppStatBand` with the community card hidden on a phone, first email row at 555 px; meetings' three figures in `AppStatBand` and the year chart behind `AppPhoneFold` (`Admin/MeetingsGlance.vue`); responsibilities' counts in `AppStatBand` through the grid's summary slot, the Florida label shortened on a phone, the drag-to-holder row hidden on a phone. Gate G green (329 files, 5362 tests, 26 audits).
- Deviated: responsibilities is still open: its first job is at 830 px, because the shared `ResourceIndex` filter rows (four selects in two rows, then the search, status and "As of" rows) and the stacked header actions sit above the list; the stop rule sends this to Session 10. Channels' split view (list in half the width, "Pick a channel" beside it) passes the gate but is cramped, for Session 10. Announcements and email redirect to communications, so they are measured there. The probe's row selector does not match meetings' or channels' rows, so their rows were read by `getBoundingClientRect`. The overflow column excludes the dock, the scroll-edge, the slide-over stack and body-level children, which the pane positioned from `innerWidth` (982 px on some loads); `scrollWidth` was not read for every route.
- Commits: 33027f68, e8675a00, 3e82ee3b, 5dcb96ed, 83452821, and this one.

| Route (`/demo/admin/…`) | Page overflow | First row / first content | Result |
|---|---|---|---|
| documents | 0 | category card at ~424 px | pass (33027f68) |
| users | 0 | empty state at ~490 px | pass (e8675a00) |
| communications | 0 | first email row at 555 px | pass (3e82ee3b) |
| responsibilities | 0 | first job at 830 px | **open**: ResourceIndex filters, Session 10 (5dcb96ed) |
| announcements | — | redirects to communications | pass (555 px) |
| email | — | redirects to communications | pass (555 px) |
| approvals | 0 | empty state at 228 px | pass |
| boardroom | 0 | "Convene the board" at 276 px | pass |
| channels | 0 | first channel at ~465 px | pass; split view cramped (Session 10) |
| files | 0 | folder grid at 369 px | pass |
| meetings | 0 | first meeting row at ~470 px | pass by measurement (83452821) |
| moderation | 0 | empty state at 226 px | pass |
| projects | 0 | first card at ~491 px | pass |
| settings | 0 | configuration card at 204 px | pass |
| teams | 0 | create form at 264 px | pass |
| `/demo` (Today) | `scrollWidth` 375 | — | pass; the only overflowing SVG is the ambient background, clipped by its own `overflow: hidden` |

The conductor's 7b note above (Session 10 for the card pages) was uncommitted when this session started; it is included in this commit.

Conductor (2026-12-01, after 9): Peter agreed to Playwright as a dev dependency (a one-time browser download) so the phone gates run unattended. Session 10 split into 10 (tooling and the shared fixes: the More menu for the actions Session 8 hid on a phone, ResourceIndex's filters, Channels) and 10b (the rest of the sweep and the 7b pages onto the card patterns).

Session 10 (2026-12-01):
- Shipped: `@playwright/test` (dev) with Chromium; `pnpm check:phone [-- --base URL] [routes…]` signs in with POST `/api/demo/login`, loads each route at 375x812 with animations off, runs `phone-gate-probe.js` (the one measurement), prints one line per route and exits 1 on a failure; the parsing and result logic is `scripts/phone-gate-lib.ts` with a test. `App/HeaderMore.vue`, a phone-only "More" menu, brings back every action Session 8 hid (Requests: Website leads, Teams; Members: Import, Manage Units, Invite Member; Payments: Manage expenses). `ResourceIndex` folds its status control and filters behind one "Filters (n)" button on a phone, search beside it (Responsibilities' first job 830 → 670 px). Channels shows one pane at a time on a phone (list under the search, or the open thread with its back control). Gate G green (330 files, 5370 tests, 26 audits).
- Deviated: the runner launches the full Chromium (`channel: "chromium"`); the headless shell crashed every app page. The probe gained `firstContentTop` (first card, form, kanban column, channel row or empty state) for pages with no record rows, and skips what a sideways-clipping ancestor inside the viewport hides (the `/demo` ambient SVG); `scrollWidth` is no longer read, since the app clips the page sideways and it read 982 on Documents with nothing scrollable. Opened beyond the row: `core/app/composables/useResource.ts` (`activeFilterCount`) and `ChannelsWorkspace.vue`. On a phone, every `ResourceIndex` page now has its status control behind Filters, not only Responsibilities. The More menu and the Filters fold were measured by the gate, not looked at in the pane.
- Commits: 4aae23e9, 72bfd400, 01b63e26, c4e2d255, d3c9e208, and this one.

`pnpm check:phone` (default list, dev server on :3000, exit 0):
```
PASS /demo  overflow=0px  first-row=254px
PASS /demo/admin/requests  overflow=0px  first-row=568px
PASS /demo/admin/payments  overflow=0px  first-row=616px
PASS /demo/admin/members  overflow=0px  first-row=658px
PASS /demo/admin/expenses  overflow=0px  first-row=461px
PASS /demo/admin/units  overflow=0px  first-row=411px
PASS /demo/admin/documents  overflow=0px  first-content=327px
PASS /demo/admin/users  overflow=0px  first-content=204px
PASS /demo/admin/communications  overflow=0px  first-row=555px
PASS /demo/admin/responsibilities  overflow=0px  first-row=670px
PASS /demo/admin/approvals  overflow=0px  first-content=134px
PASS /demo/admin/boardroom  overflow=0px  first-content=333px
PASS /demo/admin/channels  overflow=0px  first-content=279px
PASS /demo/admin/files  overflow=0px  first-content=461px
PASS /demo/admin/meetings  overflow=0px  first-content=260px
PASS /demo/admin/moderation  overflow=0px  first-content=134px
PASS /demo/admin/projects  overflow=0px  first-content=134px
PASS /demo/admin/settings  overflow=0px  first-content=204px
PASS /demo/admin/teams  overflow=0px  first-content=137px
```

For Session 10b, the non-index routes (`/demo/admin/…`, same runner, run once):
```
FAIL /demo/admin/communications/compose  overflow=0px  first-content=1469px
PASS /demo/admin/communications/templates  overflow=0px  first-content=268px
PASS /demo/admin/communications/audience  overflow=0px  first-content=327px
FAIL /demo/admin/communications/activity  overflow=0px  first-row=974px
PASS /demo/admin/documents/upload  overflow=0px  first-content=213px
PASS /demo/admin/settings/organization  overflow=0px  first-content=271px
FAIL /demo/admin/settings/site  overflow=0px  first-none=-
PASS /demo/admin/settings/data  overflow=0px  first-content=182px
PASS /demo/admin/settings/domains  overflow=0px  first-content=254px
PASS /demo/admin/settings/property-management  overflow=0px  first-content=333px
PASS /demo/admin/leads  overflow=0px  first-content=134px
PASS /demo/admin/ledger  overflow=0px  first-row=240px
PASS /demo/admin/vendors  overflow=0px  first-content=333px
FAIL /demo/admin/activity  overflow=0px  first-row=1515px
PASS /demo/admin/ai-spend  overflow=0px  first-row=526px
FAIL /demo/admin/meetings/minutes  overflow=0px  first-none=-
```
Failing: compose (first content at 1469 px), communications/activity (first row 974), activity (1515), settings/site and meetings/minutes (no row or card found by the probe, so each needs a look). Not run: record pages (`requests/[id]`, `communications/[id]`), governing documents, units and members record panels.

Session 10b (2026-12-01):
- Shipped: Activity (`AdminActivityPage`: figures in `AppStatBand`, the chart behind `AppPhoneFold`, recent activity and the three top lists as grouped lists; first row 1515 → 423 px) and Email activity (five figures in `AppStatBand`, filters behind a "Filters" fold; first row 974 → 525). Site builder's header actions wrap (its Save button sat at 452 px). The record pages (request, email, governing documents, unit) pass as they were. Part B, per file: `Documents/CategoryManager` two grouped lists (categories; quick setup); `dashboard/AnnouncementsList` and `RecentEmailsList` grouped lists; `pages/AdminActivityPage` as above; `pages/EmailPage` grouped list of emails with figures as stat cards, no card around the list; `pages/EmailDetailPage` delivery figures as a summary strip (the rest is a record: preview, attachments, recipients table, activity tabs stay as sections); `pages/MemberDashboardPage` announcements and documents grouped lists, "Needs you" on `AppGroupedList`; `pages/MembersPage` roster is a grouped list with a ⋯ menu per member (Message, Edit, Restore or Archive, Delete); `pages/UsersPage` accounts, join requests and members without accounts as grouped lists, the two info boxes plain tinted text, the org card hidden on a phone; `Settings/SubscriptionSettingsCard` headed sections (a settings tab is the surface, five nested cards removed), usage in a summary strip, add-ons a grouped list; `Settings/ConnectPayoutsCard` a headed section with its status on a grouped row. Gate G green (330 files, 5370 tests, 26 audits, typecheck).
- Deviated: the probe was wrong, not the pages, for three routes. Compose measured 1469 px because it took the first card in DOM order (a lower one came earlier); its first card is at 320 px, so the probe now takes the visually topmost match, waits out a page's own `.spinner-ios`, and matches `rounded-xl` blocks (settings/site, whose builder starts at 342 px). `/demo/admin/meetings/minutes` has no page, only `minutes/[id]`: it is a 404, so it leaves the list. Members lost the sortable column headers of the table (the roster shows in the order loaded) and the five row icon buttons are now one menu, same handlers; the email type chip's category colours are now plain text on the Email page. Rows in custom grouped lists carry `data-record-row` so `check:phone` sees them. The Settings forms, wizards and `EmailComposePage` were not opened: no nested card was looked for there. The record panels for a member (a sheet) and the unit/request/email pages were measured with `check:phone` only; the pass for the request, unit and governing pages is first content at 137 to 204 px (the header), so it is weak evidence.
- Commits: 1a303582, 86eff388, d558db8b, 0ccf21c5, c651c92a, 22e13860, caa6e021, ad6d5ab6, 7387a386, cf666e75, 8e136e52, cb1d8963, d62dae9c, and this one (the probe commit is between 86eff388 and d558db8b; EmailDetailPage's is after 7387a386).

`pnpm check:phone` (default list, dev server on :3001, exit 0):
```
PASS /demo  overflow=0px  first-row=254px
PASS /demo/admin/requests  overflow=0px  first-row=568px
PASS /demo/admin/payments  overflow=0px  first-row=616px
PASS /demo/admin/members  overflow=0px  first-row=600px
PASS /demo/admin/expenses  overflow=0px  first-row=461px
PASS /demo/admin/units  overflow=0px  first-row=411px
PASS /demo/admin/documents  overflow=0px  first-content=327px
PASS /demo/admin/users  overflow=0px  first-content=204px
PASS /demo/admin/communications  overflow=0px  first-row=451px
PASS /demo/admin/responsibilities  overflow=0px  first-row=670px
PASS /demo/admin/approvals  overflow=0px  first-content=134px
PASS /demo/admin/boardroom  overflow=0px  first-content=333px
PASS /demo/admin/channels  overflow=0px  first-content=279px
PASS /demo/admin/files  overflow=0px  first-content=402px
PASS /demo/admin/meetings  overflow=0px  first-content=260px
PASS /demo/admin/moderation  overflow=0px  first-content=134px
PASS /demo/admin/projects  overflow=0px  first-content=134px
PASS /demo/admin/settings  overflow=0px  first-content=204px
PASS /demo/admin/teams  overflow=0px  first-content=137px
```
Routes touched (same run):
```
PASS /demo/admin/communications/compose  overflow=0px  first-content=320px
PASS /demo/admin/communications/activity  overflow=0px  first-row=525px
PASS /demo/admin/activity  overflow=0px  first-row=423px
PASS /demo/admin/settings/site  overflow=0px  first-content=342px
PASS /demo/admin/settings/organization  overflow=0px  first-content=271px
PASS /demo/admin/requests/9ab34292-3fae-4e69-94dc-3cf44f00d159  overflow=0px  first-content=137px
PASS /demo/admin/communications/092c69f7-6226-4ae5-a1a3-261eb7f7f19d  overflow=0px  first-row=525px
PASS /demo/governing  overflow=0px  first-content=204px
PASS /demo/admin/units/d5dbc668-4063-48c7-9208-acfb492e3f58  overflow=0px  first-content=137px
```
Seen at 1280 px (0.5-scale screenshots, pane 800 px wide): Members, Email and Activity render their grouped lists and stat band; the Subscription and Payouts tabs were not looked at in the pane.

### Leftovers and bug sweep (2026-12-02)

- #1 `outstanding_balance`: closed. Email merge "Balance due", AI notices (single and org sweep) and the member dossier sum open `payment_requests.amount_remaining` (active, partially_paid, overdue) through `core/shared/money/member-balance.ts` + `core/server/utils/member-balance.ts`: one read per audience or sweep (the sweep reuses its invoices read). The always-empty "Outstanding balance" column is dropped from `members.csv` (the payments export carries the charges). The field stays in the schema, unwritten.
- #2 Members sorting: closed. A Sort select with a direction toggle (name, email, type, unit, status) replaces the column headers; `roster-sort.ts` is table-tested; checked in the pane.
- #3 Email type chips: closed (checked in dark).
- #4 Units eyebrow: closed, from the registry (the hub's label, "Homes"); Members had the same literal "People" and got the same fix.
- #5 `check:phone --role admin|owner|tenant|board|team|manager`: closed. `POST /api/demo/login` takes `{ role }` in dev only; with no routes a non-admin role walks its dock (slots and More, via `data-dock-app`) through the registry. The script now also fails a route that logs console errors, hydration warnings, 404s or 5xx. All six roles, 75 routes, PASS.
- #5 fixes from the roles: the owner's Outstanding cards were not record rows (first row read 993 px, now 306); `vue-sonner/style.css` 404ed on every page in dev (resolved to a file path in the layer config); Users page 500ed for every admin (join requests and `directus_users.last_access` were read with the admin's own token, which no policy grants): now `GET /api/hoa/join-requests` and `/api/hoa/accounts-last-access`.
- #6 Unmeasured items: closed. Dock group hairline at 1280 dark (board): 1 px x 28 px, rgb(47,60,72) on the dock, visible; owner's payments page at 375 via role login: PASS; "not for your role" on client navigation (team to `/demo/admin/units`, then `/admin/members`): one toast each, lands on Documents; What's new across a version change: `whatsNewAction` is a pure function, tested for first visit (record), older line (open) and seen (none).
- #7 Open: the live Directus still gives the HOA Admin role no read on `hoa_join_requests`/`last_access`; fixed in the app, so nothing to change there. Not done: Last access shows "Never" for a sign-in that has never signed in and is blank while loading, a deliberate simplification. `check:phone` measures only the dock's routes, not each role's pages beyond them (e.g. admin hub sub-pages, `/demo/admin/*` for a manager).
- Commits: 6d4cdbff, 225a30f5, daeab6fd, 367080d0, c3e496a2, 060beb67, ed8fb037, 5be26f0b, daec34ef, af3c90ae, 49a65ffe, and this one. Gate: typecheck, 332 files and 5395 tests, 26 audits green; `check:phone` PASS for every role.

### Phone depth and hover audit (2026-12-02)

- #1 `check:phone --deep`: closed. After each page it follows the section pills (`[data-app-subnav]` links) and the first record row's link (a marked row, record tile, grouped row, table row or list item), once each by path and query; records are leaves. The same gates apply to what it reaches (overflow, first row above 700 px, console errors, hydration warnings, 404, 5xx). All six roles, 114 routes (20 pills and 10 records beyond the dock's routes), PASS; nothing needed fixing. One admin run (under load, with Safari open) failed `/demo/admin/vendors` on a 500 from `/api/directus/notifications`; it passed on the rerun and in the all-roles run, and the dev log shows that endpoint answering 500 for an expired Directus token ("Token expired", 401 upstream), so an expired session reads as a 500 there. Not reproduced, not fixed. Dock-less pages a role reaches only by a button (not a pill or a row) are still unwalked.
- #2 `audit:hover-reveal`: closed. A gate at zero in `audit-all`; `findHoverReveals` in `scripts/lib/audit-matchers.ts` with a 24-row table test. A `:hover` rule that shows content (opacity, visibility, display, or a transform at rest on a descendant or pseudo-element) outside `@media (hover: hover)` is a hit, and so is any `any-hover` / `any-pointer` query; `allow-hover-reveal: <reason>` is the tag. Four hits at the first run, all wrapped in `(hover: hover) and (pointer: fine)`: the landing dock's label, the Org view-back button, the Payment nav item, the experimental pricing glow. Tailwind's `hover:` utilities already emit that query, so templates are not scanned.
- #3 Install card on Today: closed. `DashboardPage` mounts it at the end of the Needs-you band, below the lists, not above the key figures; still dismissible. Seen in iPhone Safari: figures at the top, the card after "What needs you". The resident home (`MemberDashboardPage`) still has it above its news cards; left, as it is not Today.
- #4 iPhone Safari spot-check: open. iPhone 17 simulator, Safari, `http://localhost:3002`. Today rendered signed in as the admin on first load (figures first, then Setup health, acknowledgments, forms, "What needs you", the install card, the tiles) but the session did not hold: the `Secure` cookie is not kept on http localhost, the next load showed the public landing page and a client-only half-signed-in Today ("N/A"). Requests, Payments, Members and a record were not seen in Safari; the cookie was not changed. Every other check here ran in Chromium at 375 px.
- Commits: 28f15445 (hover audit and the four fixes), 8641148f (`--deep`), 7b5ae435 (install card), and this one. Gate: typecheck, 333 files and 5437 tests, 27 audits green; `check:phone --deep` PASS for every role.

### iPhone Safari pass (2026-12-02, conductor)

- Last access on Users: "Last seen …" by calendar day, "Never signed in" only when known, a placeholder while loading, nothing when the read fails (`core/shared/members/last-seen.ts`, table-tested). 0885ec0f.
- iOS simulator (iPhone 17, Safari) found what Chromium cannot: the dock took two taps (its hover tooltip spent the first; the guard was `any-hover: none`, which a trackpad iPad and the simulator fail), now gated on `(hover: hover) and (pointer: fine)` (334841b5; `audit:hover-reveal` since guards the rest). Setup health's 22 px gap (feefb70e).
- The dev session cookie is no longer `Secure`, so Safari stays signed in on http localhost (62fdbc4e); production keeps `Secure`. Seen signed in: Today, Requests, Members, a request record.
- Every alert with an `<Icon>` had its icon on the title's first word (shadcn's Alert lays out an svg, `<Icon>` is a span); fixed once in `earnest-ui.css` (cd4f13b7). Requests' four figures fit (`fit`, "Over 30 days") and its eyebrow is Work; the Members strip says Active (11 active of 13 listed) (efe7e532).
- Page eyebrows: closed. `hubLabelForPath` (registry, table-tested) names the hub; `AppPageHeader` uses it when no eyebrow is passed, and thirteen literal eyebrows were dropped (Documents and Storage read Community, Users, AI spend and Data read Setup, Activity and Governing Documents read Board, the owner's Ledger reads Money, Meetings reads Community instead of the community's name). `audit:page-eyebrow`, a gate at zero, flags any static `eyebrow="…"`; eight are tagged with a reason (Governing Documents' drill-downs name their parent, Setup's checklist, account, ops console, ui-kit).
- Resident homes in Safari (owner, then tenant): the balance sparkline stopped a quarter of the way in (WebKit ignores `pathLength` with `non-scaling-stroke`, so the dash reveal never finished); it now reveals with a clip-path and fills its card (`fill`) on the owner, board and manager homes (ebaf5712). The install card moved below Needs you, and the meeting cards lost their 22 px card gap (41039988). "Pay dues" sits in the header only for a role that pays or a member with a charge open, so a tenant no longer sees it (40ae2e4c). The resident Payments page uses `AppPageHeader` ("Payments", eyebrow Money) instead of a boxed second title; page-h1 is at 38 (64479126). Dev only: `/auth/login?demoRole=<role>` signs the demo into that role (ebb78309).
- `/api/directus/*` answered 500 for an expired Directus token: the SDK puts the upstream status on `response.status` and the routes read only `statusCode`. `directusErrorStatus` (table-tested) maps auth codes to 401 and keeps the upstream status otherwise; nine routes use it (aa6c71c3). Checked live only without a session (401); an expired token is covered by the unit test, not reproduced.
- After that pass: `check:phone --deep` tenant 15/15, owner 12/12 PASS. The tenant's dock showing Payments with nothing owed is closed below.
- Eyebrows follow the viewer's dock (Peter, 2026-12-02): `dockLabelForPath(rel, layout, entries)` (registry, table-tested) gives an admin the hub, as before, and a member or manager the DOCK_GROUPS group of their own dock entry for the page; it is not shown when it equals the title. DOCK_GROUPS changed with it: a resident's Requests, Projects, Rules and Governing Documents moved to Community (Work and Board are staff and board jobs; a helper's managing Projects stays in Work), so the desktop member dock reads Home · Payments, Ledger · Requests, Projects, Meetings, Documents, Polls, Rules, Governing · Board, Who handles what. The phone's four slots are unchanged. Rules, Requests, Polls, Projects and Board moved to `AppPageHeader` with their registry labels as titles (Board lost a hand-kept "People", which no hub is called); page-h1 is at 33. A tenant reads Community over Rules, Requests, Polls, Projects, Governing, Meetings, Documents; Money over Payments and Ledger; Board over Who handles what. An admin still reads Board over Rules and Governing, Work over admin Requests.
- A tenant's Payments (2026-12-02): `/api/org/role-context` answers `billed` (one `payment_requests` read on the caller's own membership, made for a tenant only; null for anyone else), and `navEntriesFor` leaves Payments out of a tenant's dock unless `billed` is true, so it never shows and then leaves. The route stays open (a charge's email links to it). The phone's free slot goes to Documents (`PHONE_SLOTS.member` names it fifth), so a demo tenant's bar is Home, Requests, Meetings, Documents, More; with Payments switched off the same holds. The home's portal grid leaves the Payments tile out for that tenant rather than greying it. Seen live: tenant has no Payments in the bar, the More card or the grid; the owner keeps all three and Pay dues. A billed tenant is covered by the route and registry tests only (no demo tenant has a charge; seeding one writes to Directus). `check:phone --deep`: tenant 14/14, owner 15/15.
- The board in Safari (2026-12-02):
  - **Approvals name the viewer as "you".** Waiting-on lists (`core/shared/money/waiting-on.ts`, `waitingOnWords`) put the viewer first as "you", on the home's needs band, the approval panel and `/approvals` ("2 more approvals needed from you and Ava Bennett (Director)"). Before, Bea read her own name.
  - **The needs band is evenly spaced.** It is `space-y-6`, with even 23 px gaps. The acknowledgment and form-tracking rows use the shared row type instead of `type-card`/`type-meta`.
  - **AI notices type as Insights, not Payments.**
    - The cause: the notices cron wrote inbox rows with `collection: null`, so the subject heuristic typed "dues" notices as payments. That put a false 9+ on the board's Payments chip.
    - The fix: rows are now written with `collection: "ai_notice_history"` and `item` set to the action route. The bell types them `insight`: an Insights tab, an "Open" button, no dock badge. Only a same-origin `/` path is followed.
    - Not fixed: the demo rows already written keep the old typing until a reseed or cleanup. That needs a Directus write, which is not done without a go-ahead.
  - **No description flash on a phone.** The header outlet hides the blurb below 640 px, but the server's inline `AppPageHeader` showed it. A phone painted three lines of description that vanished on hydration, and the list jumped up. The inline header now hides it too.
  - **More-grid labels hyphenate.** A single word wider than a More-card cell was clipped mid-word ("RESPONSIBILIT"). Grid labels now use `hyphens: auto`, with `overflow-wrap: anywhere` as a fallback, and read "RESPONSIBILI-TIES".
  - Seen live: Home, Approvals, the More card, Board and Meetings. The board's Approvals eyebrow is Money, from its hub, consistent with the section nav.
- The manager in Safari (2026-12-02):
  - **"Move to…" works on an iPhone.** Each queue row was `draggable`, and iOS swallowed the tap that opens a draggable row's select, so a manager on a phone could not reassign at all. Rows are now draggable only under `(pointer: fine)`, decided after mount so hydration matches. On a phone, the menu is a 44 pt icon with the native select laid over it, the "Reply" word goes, and titles get the row's width back. Before, they were cut to "Unapproved item on …".
  - **The assignee strip shows only where you can drag.** On a phone it read as four filters that did nothing. Its pills were also square: the target's scoped `border-radius: inherit` beat `rounded-full`. The wrapper now carries the pill, so it rounds.
  - **Queue and Inquiries no longer share the inbox icon.** Inquiries is now `mailbox`.
  - **The manager chip doesn't repeat itself.** `managerChip` shows a title that already says "manager" on its own: "Property Manager", not "Manager · Property Manager".
  - **Four pages use the shared header.** Inquiries, the manager's Approvals (data changes), Directory and admin Projects now use `AppPageHeader`, with actions in `#actions`. That gives the dock eyebrow, a full-width action on a phone and no phone blurb. Projects loses its literal "Project Management" eyebrow. Inquiries' status pills sit left on a phone instead of on a stray right-aligned row. page-h1 is down from 33 to 29.
  - **Empty Board columns are short on a phone.** With no pointer to drag, an empty column says "None" instead of a 110 pt "Drop projects here" well.
  - Seen live: Queue home, Inquiries, Approvals, Projects (board and a project), the More card, Directory and Communications. Reassigning was opened but not chosen, because a choice writes to Directus. `check:phone --deep`: manager 14, owner 15.
- The admin in Safari (2026-12-02):
  - **Today has no kicker.** The community name is already the nav's first line, so "HARBORVIEW LOFTS / Today" stacked twice on a phone. `AppPageHeader eyebrow=""` now means none.
  - **More shares the primary's row even with desktop-only buttons between them.** The header rule was `[data-header-more] + *:last-child`; Requests puts hidden desktop buttons between the two, so New request fell to its own row and More sat alone. It is now `~` in both `PageHeader` and `HeaderOutlet`.
  - **Requests filters keep an order on a phone.** The type pills scroll inside their own row, and Table/Board sits last on the right instead of wrapping between the status pills.
  - **Left as is:** the More card's Create list uses Title Case ("New Request") while page buttons use sentence case ("New request"). `tests/shared/create-verbs.test.ts` holds Title Case on purpose, so changing it is Peter's call. The admin bell and Money badge still read 9+ from old AI-notice rows typed as payments. New notices type as insight; clearing the old rows needs a Directus write. The scheduled email isn't sent locally because its cron doesn't run here.
  - Seen live: Today, Requests, Payments, Email, the More card, Members and the Board Room.
- The owner in Safari (2026-12-02):
  - **Outstanding charges are oldest due first.** The member Payments page kept the fetch's newest-created order, so next month's dues led and the overdue charge came last. It is now sorted by due date.
  - **The balance sparkline says its number.** "Balance, last 12 months" was a bare line with no scale. Today's figure ("$500 owed") now sits beside the title.
  - **The paid-this-year ring sits beside its label.** The card underneath is `flex-col`, and the ring centres itself, so on a phone it floated over a tall card. The card is now `flex-row`, with the ring in a `shrink-0` wrapper.
  - **The account sheet names the kind of member.** On a community page it said "Member" for every resident while the home chip said "Owner". It now says Owner or Resident, as the chip does.
  - The owner's 9+ is real (19 unread). Seen live: Home, Payments and the account sheet.
- The tenant in Safari (2026-12-02):
  - **"Needs you" says where each request stands.** Her own open requests were bare titles under "Needs you", so they read as things she owed. Each row now carries its state ("Open", "In Progress"), as the manager's queue does.
  - **One request button on a resident's home.** The header's "Submit a request" went to the Requests page, and "New request" a row below opened the sheet. The header button now opens the sheet where the role has one, and the second button shows only when the header has none.
  - **"Scheduled for" fits the sheet.** Date fields from a request type's config were a bare `type="date"` input, which iOS keeps at its intrinsic width, past the sheet's right edge. They use `DateInput`, as Due date does.
  - **Documents folders lose their blank band.** The card's padding, the accordion's `pb-4` and the list's `pb-4` stacked under every one-file folder.
  - Seen live: Home, the request sheet (closed without submitting) and Documents.
- The resident request form and the board's Board Room (2026-12-02):
  - **A resident's request sheet asks only what a resident knows.** It had asked for "Due date" and, on maintenance, "Scheduled for", which are the HOA's decisions. `RequestForm` takes a `staff` prop (the admin Requests page passes it). Without it, Due date is hidden and not sent, and a metadata field marked `staffOnly` (now `scheduled_for`) is left out. Priority and a lone metadata field go full width instead of sitting beside an empty cell.
  - **Every board seat reaches the Board Room.** It sat behind the `admin` middleware, so a director tapping it was sent to Documents, and the member nav never listed it, though `/api/ai/director/*` already admits an active board member. The route is now `admin-or-board`, the entry `needs` `money:read` (admins and every seat, not a manager), and it leads the member layout's Board group. The nav-gate baseline and a new registry test pin it: owners, tenants and managers don't get it.
  - Seen live as Bea Board: More → Board Room, the agenda's scope pills and the empty table. "Convene the board" and "Draft a plan" weren't pressed, because both spend AI credits.
- The board's Approvals and Meetings in Safari (2026-12-02):
  - **An approval card says each thing once.** It gave "0 of 2 approvals", then "Needs a majority of the board: 2 approvals", then "2 more approvals needed from you and Ava Bennett". It now gives the count, the rule without the number, and "Waiting on you and Ava Bennett (Director)". A count appears only when more people can act than are needed. The Waiting tab drops each card's "Waiting" pill; All keeps the pills, since states mix there.
  - **A meeting's agenda reads as a list.** The admin writes it one item per line, but members saw it through `v-html`, so "Budget draft / Gutter repair approval / Holiday party" ran together as one sentence. It is now a numbered list, and minutes keep their line breaks. Both render as text, never as stored markup (`meetingPlainText`).
  - **Unpublishing or deleting a meeting takes back its notice.** Bea's Meetings badge said 1 after she opened every meeting: its "Board meeting scheduled" row pointed at a meeting since unpublished or deleted, which nothing could open and so nothing could mark read. The meeting PATCH (on unpublish) and DELETE now archive that item's unread notices (`withdrawItemNotifications`). The demo's existing orphan (notification 156) needs a Directus write to clear, so it's left for Peter.
  - Seen live as Bea Board: Approvals (Waiting and All, nothing approved or rejected) and Meetings (all three opened).
- The tenant in Safari, again (2026-12-02):
  - **Home and Requests agree on a request's state.** Home read the coarse `status`, so the faucet request said "In progress" on Home and "Open" on Requests. Home now reads `metadata.workflow_state` through `currentStateOf()`, as the list does. The row's `status` still says in_progress, which is data drift left for Peter.
  - **A resident's request shows only what's filled in.** The Details card listed blank fields, and the assignee line read "Assigned: Unassigned". Non-board viewers now see only the fields that have values. The assignee line reads "Assigned to X" or "Not assigned yet". Dates are formatted and read in local time (a bare `YYYY-MM-DD` no longer slips a day).
  - **Rules follows the filter standard.** The violet category pills became one category `<Select>` beside the search box (plan §2.3), and tags use the app accent. Search and the filter are hidden while no rules are published.
  - **Vendors and Projects use the shared header and empty state.** Vendors had its own header (no eyebrow, no title in the bar), and a blank band under each vendor without contact details. Projects had its own empty card. Both now use `AppPageHeader` and `AppEmptyState`, and the contact block shows only when there is something to show.
  - Kept: the Ledger eyebrow says "Money" for a tenant (Peter's call, above).
  - Seen live as Tessa Tenant: Home, Requests (list and one request), Rules, Governing, Board, Vendors and Projects. All 14 of the tenant's pages pass `check:phone --deep` (the owner's 15 too). The Meetings badge 1 was the same orphan notice as Bea's.
  - **Cleared in Directus with Peter's go-ahead.** Notices 154–159 ("Board meeting scheduled", one per resident, all for deleted meeting `f0b3c026…`) are archived, so no Meetings badge is left over. No demo request had a `workflow_state`, so all 19 read as their workflow's first state: the faucet said "Open" while its status said in progress, resolved jobs said "Open", and a violation stored the state `cure_period` as its status. Each now has its state, with the status that state maps to. The seed writes both (`requestState()` in `core/shared/demo/scenario.ts`), and questions and violations now use their own states (asked, answered, reported). Side effect: Directus restamps `date_updated` on every PATCH, so those 19 rows now read "updated Dec 2". The seed's own back-dating PATCH has the same limit, and its `updated` values never survived it.
- The manager in Safari, again (2026-12-02):
  - **Inquiries and Projects follow the filter standard (plan §2.3).** Inquiries had two pill rows, type and status. It now has one Open/Resolved/All control and a type select. Projects' view switch is now `AppSegmentedControl`, and its Active/All/Archived pills are a select. `audit:filter-pills` dropped from 8 to 6; the baseline is left as it is.
  - **A project card on the board doesn't repeat its column.** Cards in the Active column said "ACTIVE". `ProjectCard` takes `hideStatus`, set by the board only; the team page keeps the pill.
  - **Approvals' empty state is the shared one**, with the shared spinner while it loads.
  - **Email's stat strip adds up.** "1 Total, 0 Sent, 0 Drafts, 0 Failed" left the one scheduled newsletter out. The strip is now Sent, Scheduled, Drafts and Failed; the tabs already give the total.
  - **Polls says each thing once.** On the Polls page cards drop the "Poll" kicker and the "Closed" tag, since the page and its Closed heading already say both. The feed keeps them. The manager's bare "Close" (it read as dismissing the card) is now "Close poll" / "Reopen poll".
  - **Responsibilities' switch says what it does.** "Unassigned · 14 jobs" with the switch on read as a filter to only those 14 while 45 showed. It now reads "Show unassigned · 14 jobs".
  - Seen, not changed: the newsletter scheduled for Dec 1, 11 PM still says Scheduled; no send worker runs locally. Request rows read "Dec 2" because they show `date_updated`, which the requests backfill above restamped.
  - Seen live as Max Manager on an iPhone 18 Pro (the owner session had the iPhone 17): Home (queue), Inquiries, Approvals, Projects, Email, Polls, Directory and Responsibilities. All 14 manager pages pass `check:phone --deep`.
- The admin in Safari, again (2026-12-02):
  - **Form tracking says it once.** A Home row read "11 have not signed · 2 of 13 signed". It now reads "11 have not signed" (or "Everyone has signed") and the due date; the sheet still lists both groups. The board's Home uses the same component.
  - **Requests' filters fit one row on a phone.** The status and type pill rows were two scrolling strips above the Table/Board switch. They are now a status select, a type select and the Table/Board control on one row (plan §2.3). `audit:filter-pills` is at 4; the baseline is left as it is.
  - **A charge's status reads as words.** Charges and the charge panel showed `active` and `partially_paid` capitalised by CSS ("Partially_paid"). `chargeStatusLabel()` in `useChargesResource` reads Due, Upcoming (due date ahead), Overdue, Partially Paid, Paid, Canceled, Withdrawn and Draft. The type tag is dropped when the title already says it ("Monthly assessment" with an "Assessment" tag). Tested.
  - **Members' "Show them" shows them.** The no-unit alert's button only switched the list to Active, so 2 members with no unit sat among 14. It now narrows to those members, with a "Showing the active members with no unit" line and Show all. Changing status or onboarding clears it. The meta line no longer starts or ends with a stray " · " when a member has no residency.
  - Seen, not changed: on a phone the admin's Charges render as stacked label/value cards from `DataTable`, which the owner session is changing; left to it. Home's section capsule sits above the "Today" title on purpose (comments in `Home/Page.vue`).
  - Seen live as Demo Admin on an iPhone 18 Pro: Home, Requests, Payments (Charges and a charge), Members, Units, Meetings and Settings. `check:phone --deep` passes for all five roles (admin 40, board 16, owner 15, tenant 14, manager 14).
- The owner's Pay and Ledger in Safari (2026-12-02):
  - **Payments says what is due.** The header's amount never showed: Directus sends money as strings, so the outstanding total concatenated ("0250.00250.00250.00") and was never above 0. `dueSplit()` in `core/shared/home/glances.ts` reads the amounts as numbers and splits them at today, so Owen's header reads "$500.00 due now · $250.00 upcoming", which agrees with Home's "$500 owed". Tested.
  - **A charge card says each thing once.** January's dues read "Due" beside "Due January 1, 2027"; an active charge with its due date ahead now reads Upcoming, as the admin's Charges do. The type tag ("Monthly Dues") is hidden when the title already says it. The empty state is `AppEmptyState`, and Outstanding and Payment History share one heading style.
  - **Payment history is one row a payment.** On a phone each payment was four labelled lines (Description, Date, Amount, "Receipt —"). It is now a stacked row: title and amount, then the date, with a Receipt link only when Stripe issued one. The root cause was shared: `DataTable`'s `hideOnMobile` never hid anything on a phone, because `.data-table__col--desktop` lost to the phone rule that sets every cell to `display: flex`. Now fixed for all 29 columns that use it. On `/ui-kit` at 375 px, 15 of 15 such cells are hidden.
  - **One pay sheet.** Pay Now on Payments opened a centred "Make Payment" dialog, while Home opened a bottom sheet for the same charge. Payments now opens Home's `HomePaySheet`. Inside it, `PaymentMethods` no longer adds a second "PAYMENT" heading (`heading=false`). A 403 refusal (the demo's "Payments are disabled in the demo.") is a grey notice instead of a red "Payment Error". The sheet was opened and closed; nothing was submitted.
  - **Ledger's category filter is a Select** (plan §2.3), shown only when entries span more than one category. Not seen live: the demo's ledger has no entries, so the page showed the Ask box, "Nothing recorded yet" and the footnote.
  - Seen, not changed: the Pay dock badge says 3, counting the charge that is not due yet. The marketing footer ("HOA Connect", Platform, Account) closes every in-app page. No charge detail page or receipt exists for an owner (no Stripe receipts in the demo), and the confirmation page is reached only after a real payment.
  - **Owner charge detail (decided by Peter, 2026-12-03; c93fd344).** Tapping a charge on Pay (an Outstanding card, or a Payment History row) opens `/[slug]/payments/:id`. It leads with the amount owed, the `chargeStatusLabel` pill and Pay, which opens Home's `HomePaySheet` (no second payment flow). Below are Details (Home, from the charge's unit or else the member's primary unit, since demo charges carry none; amount, due date, period, type), the late fees the charge drew (a fee links back to its charge), a full waiver as "Waived", and the payments recorded against it. A paid charge gets a Receipt (community, what for, home, paid on, amount, method such as "Card ending 4242" or "Recorded by your community", reference) and "Print receipt", where print CSS prints only that card. It's one read, scoped as Pay is: this community and `member = currentOrg.id`, on top of the member policy's `member.user = $CURRENT_USER`. A tenant opening the owner's charge gets "Charge not found". The logic is pure and tested in `core/shared/billing/charge-detail.ts`. `/payments/x` was added to the nav-gate fixture with `/payments`' exact gate. Seen as Owen Owner at 375 px: November (overdue, Unit 104, Pay sheet opened and closed, nothing submitted) and October (paid, receipt; the print layout was checked by applying its rules on screen). `check:phone --deep` passes for owner 16 (the new page included, first content 212 px) and tenant 14. The three gaps left from that are closed (Peter, 2026-12-03). **Waivers** (8db78333): the page now reads through `GET /api/org/money/my-charges/[id]` (403 unless an active member here; the charge, its fees, payments and approvals read with the server token but only among the caller's own rows, so another household's or another community's charge is a 404; approvals come back as kind, state, amount and decided date only). It shows "Waiver requested · awaiting the board", "$X waived" for a partial waiver, and "Waived" for a full one, on the charge and each fee; seen live on Owen's November charge. **Demo receipts** (4bfef551): `seedDemoPayments` (pure plan in `core/shared/demo/receipts.ts`, tested) gives every seeded paid charge a succeeded payment linked by `payment_request`, dated to its paid day, each member's two latest by card ending 4242 and the rest "Recorded by your community"; it is idempotent and clears only its own payments whose charge is gone. **Not run yet**: the demo still reads "Not recorded" until the seed runs with Peter's go-ahead. Pay's history no longer lists a covered charge twice. **Several charges in one payment** (b3ffdff0): autopay already records every charge in the transaction's `metadata.charge_ids`; the route finds a payment by any charge it covers, the row says "One payment for N charges", and the receipt shows that charge's own share. No payment flow needed changing, and no existing row lacks the list (the live instance holds one transaction, for one charge). Gate on b3ffdff0: typecheck, 343 files and 5586 tests, 28 audits; `check:phone --deep` passes for owner 16 and tenant 14 (each passed on a rerun after one passing failure on `/demo/rules` or `/demo`).
  - Seen live as Owen Owner on the iPhone 17: Payments (before and after), the pay sheet, and Ledger. `check:phone --deep` passes for owner 15, tenant 14 and admin 40.
- The board in Safari, again (2026-12-02):
  - **An approval row on Home says each thing once.** Next to the "0/2" ring, the line read "0 of 2 approvals · waiting on you and Ava Bennett". It now reads "Waiting on you and Ava Bennett". It falls back to the count only when nobody is named. The At a glance meter "Past due of outstanding" now reads "Past due, of all owed".
  - **Polls don't flash "Results only".** Until a card's results arrived, the card treated Bea as unable to vote: 0% bars and an italic "Results only" for a few seconds, then her ballot. `PollCard` now shows no bars, count or "Results only" until its first answer is in.
  - **A member's Requests list says whose it is.** It holds only the requests the viewer sent, but its empty state read "Track community requests… all land here" to a board director, while the community has 19 requests. It now reads "No requests from you yet". The empty state's second "New Request" button is gone, since the header has one. `RequestList` takes `emptyTitle` and `emptyDescription`; the admin's list keeps its wording.
  - Rechecked: the admin's Charges on a phone, now that the owner session's `DataTable` fix is in. Each row shows the title and status pill, then member, amount, due date and actions on one line.
  - **A charge past its due day reads Overdue.** A charge due Dec 1 and still unpaid read "Due" in the admin's list, because its stored status is still `active`, while the owner's Home said "1 day overdue". `chargeStatusLabel()` now reads an active charge by its due day, as Home does: "Upcoming" before the day, "Due" on it, and "Overdue" after it. Tested; not seen on the phone, because the simulator had been shut down.
  - Seen live as Bea Board on an iPhone 18 Pro: Home, Polls, Documents and Requests. `check:phone --deep` passes for the board (17) and the tenant (14).
- The board's Money pages in Safari (2026-12-02):
  - **Recent activity is one entry in two lines.** On a phone the in/out mark took a line of its own and the amount ran off the right edge. Each entry now shows what happened, with a small in/out mark, and the signed amount on the first line. Who and when go on the second.
  - **Charges, Recurring and Expenses stack on a phone.** These tables used a labelled card per cell. They now pass a `stack` only below `sm`, read through `useWidthClass().isCompact`, so the desktop tables keep their columns.
    - A charge went from 159 px to 72 px at 375.
    - An expense went from 132–149 px to 89–91 px.
    - A schedule went from 117 px to 61 px. The schedule's status was `hideOnMobile`, so a paused schedule read as live; it now sits beside the title.
  - **The Charges status chart is hidden on a phone.** It repeated the Outstanding and Collected figures just above it and pushed the first charge off screen. Filters still filter by status.
  - The charge status pill now uses `chargeStatusClass(row)` (from the plan session), so a pill reading "Overdue" is always red.
  - Seen, not changed:
    - The Ledger says Bea approved $650.00 to Bright Nights Co. for the lobby holiday lighting on Nov 26, but Expenses lists that expense as "Awaiting approval · 0 of 2 approvals". Traced and fixed below.
  - **The demo reset clears the Ledger entries of the votes it erases.** Each night the reset reopens the three seeded expense votes and deletes their decisions. It left behind the Ledger's "Money decision" and "Expense approved" entries for those votes. So the Ledger kept "Bea Board (Director) approved $650.00…" (and the same for the $1,800 roof gutter repair) while Expenses correctly read 0 of 2. Peter chose to delete those entries rather than open a round 2.
    - For the demo community only, the reset now deletes the vote's `org_audit_log` rows, matched by `payload.approval_id` through `ledgerRowsOfVote()`, and their `ai_ledger_chunks` rows. Tested.
    - Nothing was written by hand: the two stale entries go at the next nightly reset.
    - Sofia Marchetti's charges are titled "Monthly dues — 2026-12". This is stored data that no generator in the repo produces, and fixing it needs a Directus write.
    - The only recurring schedule has no member, so it shows "—". Its next date reads Sep 1, 2026, which has passed.
    - A board member sees the "Stripe is in test mode" notice, which only matters to whoever sets up Stripe.
    - The Overview's "Income vs expenses" card repeats the stat band's Collected figure.
    - The stat band reads $0.00 until the charges load.
    - The Pay badge reads 9+, which comes from the known old AI-notice rows.
    - The marketing footer closes every in-app page.
  - Seen live as Bea Board:
    - On the iPhone, in Safari: Payments' Overview and Charges.
    - In the Browser pane at 375 px: Charges, Recurring, Reports, Expenses, Ledger and her own Pay.
    - `check:phone --deep` passes for the board, the manager and the admin (40). An earlier admin run failed once on a unit record page with a 500 from `/api/hoa/units/records` and a 503 from notifications, then passed on the rerun.

- The tenant in Safari, a third time (2026-12-02):
  - **A resident's own requests aren't "Needs you".** Tessa's two open requests ("In Progress", "Open") sat under Needs you, though both wait on staff. They now have their own "Your requests" list. The member's Needs you list (dues, votes) is left out when it would only say "Nothing needs you" above them.
  - **No stray line on the Acknowledge card.** The swipe-to-acknowledge action sat behind the row all the time, and its accent showed through the card's rounded corner as a short blue line along the top. It is now hidden until the row moves.
  - **An Overdue charge pill is red, as a stored-overdue one is.** `chargeStatusClass()` makes the pill's colour follow its label; the charge panel uses it. The admin's Charges list (`admin/payments`) gets the same one-line swap from the owner session, which has that file open. Seen on the phone: the Dec 1 dues read "Overdue".
  - Seen, not changed: some December and November dues are titled "Monthly dues — 2026-12" while others read "December 2026". The titles are stored on those Directus rows, and no code here writes that form; changing them needs a live write.
  - Seen live as Tessa Tenant on an iPhone 18 Pro: Home, Requests and Polls, plus the admin's Charges. `check:phone --deep` passes for tenant 14, owner 15 and board 17.
- The manager in Safari, a third time (2026-12-02):
  - **The community's root lights Queue.** On `/demo`, Max's bar showed no hub name and the dock ringed nothing. Every other layout has a hub at the root (Today, Home, Checklist), but the manager's queue lives at `/manage`. `activeKeyFor` now gives the root to the layout's first hub when no entry claims it. Seen on the phone: the bar reads "Queue" and the dock rings Queue.
  - **The queue and Inquiries agree on a request's state.** The balcony violation read "Reported" on Home but "Cure Period" in Inquiries. The queue was matching the coarse `status` against workflow states, so every row fell back to the first state. It now reads `metadata.workflow_state`, as the list and the record do.
  - Seen live as Max Manager on an iPhone 18 Pro: Home (queue), Inquiries and Projects. `check:phone --deep` passes for manager 14 and admin 40.
- Dues titles and the Ledger's leftover votes (2026-12-02):
  - **A scheduled charge is titled in words.** The billing engine titled each charge `${schedule.title} — ${period key}`, so the dues schedule wrote "Monthly dues — 2026-12" beside the seed's "Monthly dues — December 2026". `periodLabel()` now names the month ("December 2026", or "October–December 2026" for a longer period), and late fees follow ("Late fee — April 2026", "Late fee — due Mar 1, 2026"). The period key still decides what was billed. Live, with Peter's go-ahead: the 20 Harborview charges titled "— 2026-09" to "— 2026-12" were retitled. They belong to other members than the seeded rows, so none was a duplicate.
  - **The reset drops every vote entry whose vote is gone.** 354efe05 matched only the approval the reset reopens. The Ledger also kept "Bea approved $1,800 to Harbor Roofing for Home check: roof gutter repair", whose expense and approval the purge had deleted. `ledgerRowsWithoutVotes()` now drops each `money_decision` or `expense_approved` row whose approval has no decisions left. Live, with Peter's go-ahead: both stale entries (lobby lighting, roof gutter) and their two `ai_ledger_chunks` rows were deleted.
  - Seen, not changed: those two were the only Ledger entries a resident could see. What remains (three billing runs, one charge correction) is board-only, so a tenant's Ledger now reads "Nothing recorded yet".
- The tenant's Money pages in Safari (2026-12-02):
  - A tenant has one Money page, the Ledger, under More. Tenants don't get Pay.
  - **The Ask box suggests Ledger questions only when there are entries to answer from.** Over Tessa's "Nothing recorded yet", it offered "When did the board change managers?", "What has the community spent money on?" and "What did we decide about the lobby?". Every visible entry is board-only, so a tap would spend an AI credit to be told the records don't say. `AskTheHoa` takes `examples`, and the Ledger page turns them on once its first load has entries. Without them the placeholder reads "Ask about the community's documents". Bea still gets all three.
  - Seen, not changed: the demo seed writes no resident-visible Ledger entries ("Expense recorded", published documents, decided polls), so every resident's Ledger in the demo is empty. Seeding a few would show owners and tenants what the Ledger is for.
  - Seen live as Tessa Tenant on an iPhone 18 Pro: Home, More and the Ledger, before and after. Bea's Ledger was checked in the Browser pane. `check:phone --deep` passes for tenant 14, owner 15 and board 17. No question was asked.
- The manager's Money pages (2026-12-02):
  - A manager has no Money pages. The dock is Queue, Inquiries, Approvals (directory changes, not money), Projects and More, and a manager doesn't hold `money:read`. Nothing was changed.
  - Reached by link anyway:
    - Payments (`/admin/payments`) and Approvals (`/approvals`) say "That page is not for your role." and land on Documents, as row 16 of §9 settled. For a manager, Documents is an entry under More rather than one in the dock, so the bar lights nothing. Kept, because it's the plan's call.
    - Pay (`/payments`) opens and reads "You're all caught up · You have no charges from your community right now". That's true, though a manager is billed nothing by the community.
    - Ledger opens with the entries a member sees. With the demo's resident-visible entries now seeded (by the main session), it shows "Expense recorded" rows and the Ask box's three suggestions. Before that seed, the suggestions stayed hidden over an empty Ledger.
  - Seen in the Browser pane at 375 px as Max Manager: Payments, Approvals, Pay and Ledger. Safari kept Tessa's session through two demo sign-ins, so the manager wasn't seen on the iPhone. `check:phone --deep` passed for the manager (14) earlier today. Its 503 from `/api/directus/notifications` came and went.
- The demo's Ledger for residents (2026-12-02):
  - **A resident's Ledger has a record.** After the stale votes went, everything left was board-only. The seed (`core/shared/demo/ledger.ts`, run from the scenario) now writes entries for what the demo really holds: its three published documents and each expense paid in the last 92 days (13). It uses the app's own builders, so they read and filter like real ones. It is append-only and adds only what is missing, by kind and title. No poll result is invented, since the demo has no closed poll. Live, with Peter's go-ahead: `seed:demo` wrote the 16 entries, and `backfill:ledger-embeddings --apply --org=demo` indexed them for Ask (19 indexed). The scenario writes rows directly, so the indexer hook doesn't run for them; new entries after a reset need that backfill.
  - **Ask answers in plain text.** The page shows the answer as written, so the model's `**bold**` showed as asterisks. The prompt now asks for no markdown. Seen on the phone as Tessa: "What has the community spent money on?" answers by vendor and month, with its citations and no asterisks.
  - Seen, not changed: two of the Ask chips, "When did the board change managers?" and "What did we decide about the lobby?", have nothing in the demo's Ledger to answer them, so they get the honest refusal. The `seed:demo` run also resets the demo logins' passwords, which signs out any open demo session.
- Ask after a demo reset (2026-12-02):
  - **The reset indexes the Ledger it seeds.** The seed writes its Ledger rows directly, so `writeAuditEntry`'s indexer never ran for them and Ask found them only after a manual backfill. `POST /api/demo/reset` now runs `indexUnindexedLedgerEntriesSafely()` for both demo orgs after `seedDemos`. It shares the backfill's lookup (`findUnindexedLedgerEntries`, two reads) and loop (`indexLedgerEntries`), which now live in `ledger-index.ts`. It embeds only entries with no chunk, newest first, at most 50 or 20 s a reset; anything left waits for the next reset or the backfill. It never throws, and it does nothing without a Voyage key. Tested, including an embedding outage and Directus being down. Live, read-only: the sweep found the demo's 20 entries all indexed and embedded nothing.
  - **Why Ask left out the 2026 Operating Budget.** It's the score, not a bug. For "Which documents were published recently?", the three `document_published` entries scored 0.427 (November Board Minutes), 0.414 (Bylaws) and 0.371 (2026 Operating Budget) against `ASK_MIN_SCORE` 0.38. The recency floor's three places went to newer entries (the Nov 25 and Nov 18 expenses, the Nov 18 charge correction), since the documents are dated 12 Nov. So only two documents reached the model. No tie-break or lexical fallback was involved, and the thresholds are unchanged.
  - **An entry's embedded text leaves out ids and the state it moved from.** A published document's chunk carried its document id and "draft" (its status before publishing). `embeddableLedgerText` now skips id keys (`id`, `*_id`, `*Id`), any UUID value and `previous_*` keys. The backfill and the reset's sweep now also re-embed a chunk whose `content_hash` no longer matches its entry's text, in place (`currentChunkIds`). Live, at Peter's request: `backfill:ledger-embeddings --apply` re-embedded 39 entries after the ids went, then 19 after "draft" went; all 42 are current.
  - It didn't bring the budget back. Its score went from 0.3709 to 0.3797 without the id, then to 0.3725 without "draft" (Minutes 0.4215, Bylaws 0.4114). It is still under 0.38, so Ask still names two of the three documents. The thresholds are unchanged. Spending and maintenance questions score as before (0.44, 0.55).
  - **The Ledger floor is 0.37** (`ASK_MIN_SCORE`, was 0.38), at Peter's call (2026-12-03). It applies to the vector path and the lexical fallback alike. Measured live on the demo:
    - "Which documents were published recently?" now has 3 relevant entries (was 2), and the 2026 Operating Budget reaches the model beside the Minutes and Bylaws.
    - Spending (18) and maintenance (17) questions are unchanged.
    - "What is the pet policy for the rooftop?" goes from 3 relevant entries to 5. "Can I paint my front door red?" still has 0 and refuses without calling the model.
    - Seen, not changed: "Who won the Super Bowl?" has 1 relevant entry at 0.38 and at 0.37 (top 0.382), so it reaches the model at either floor. The Ledger floor alone doesn't make an off-topic question refuse; the prompt's rule to answer only from the context does.
- In-app pages end at their content (2026-12-02):
  - **The marketing footer is gone from the signed-in app.** Every in-app page closed with "HOA Connect", Platform and Account links, which read as leaving the app. `AppFooter` was mounted only in the workspace layout (`layouts/auth.vue`), so it was removed there and the component deleted. The page's `<main>` already pads its foot for the floating dock, so the last content still stops above it.
  - Where its links live now: Account, Your profile and Help & support (`/support`) are in the account menu (the avatar). Its Platform links duplicated the dock. Its Contact and Help Center links went to `/contact` and `/help`, and its signed-out Privacy, Terms and About links to `/privacy`, `/terms` and `/about`. None of those pages exists, so nothing reachable was lost.
  - Public pages are unchanged: a community's public site keeps its own `LandingFooter`, and the login and landing pages (`auth-blank`) never had a footer.
  - **A Privacy Policy and Terms of Service exist now** (f84203bb, 2026-12-03). `/privacy` and `/terms` are public on every host, signed in or out, in one reading layout (`LegalDocument`) with no dock. They're linked from the account menu (under Sign out), the sign-in pages (`AuthShell`) and a community's public footer. The policy names only the services the code calls (Stripe, SendGrid, Anthropic, Voyage AI, Mapbox, OpenWeather, push services, the host). Seen in the Browser pane at 375 px (light) and 1280 px (dark); `check:phone --deep` passes for owner 15 and admin 40.
  - Left for a decision: neither page has been reviewed by a lawyer. The company name is plain "HOA Connect" with no legal entity; Florida law and Miami-Dade courts, a liability cap of 12 months' fees or $100, and no arbitration clause are assumptions. There's no self-serve account deletion, so both pages say to email support.
  - Seen in the Browser pane as Owen Owner at 375 px and 1280 px, light and dark: `/demo`, `/demo/payments` and `/demo/ledger` end at their content above the dock, and `/demo?preview` keeps the community footer. `check:phone --deep`: no page overflows for owner or admin; the runs failed only on Directus answering 503 "Under pressure" and one `/demo/admin/files` load timing out. `pnpm typecheck` fails only in `core/shared/billing/engine.ts`, which another session has uncommitted.
- The admin's Money pages in Safari (2026-12-02):
  - **Recent activity drew a payment twice.** Its rows were keyed by kind, date and title, so Terry's and Bea's November dues (both paid on Nov 3) shared a key. Vue left a stale row at the top, and the list showed nine rows for eight entries. Each row is now keyed by its own charge or expense id.
  - **An expense showed the day before.** `expense_date` and `paid_date` come back as midnight UTC ("2026-11-25T00:00:00.000Z"), so a viewer west of UTC saw the November management fee on Nov 24 in Payments and Expenses, while the Ledger said Nov 25. A new `calendarDayOf()` (in `calendar-day.ts`, tested) reads such a value as the day it was written. Expenses, Payments' Recent activity and the Cash in and out chart use it. The chart had also filed an expense dated the 1st under the previous month.
  - **Recurring said when a schedule next bills.** The demo's dues read "— · Next Sep 1, 2026" three months in. The worker records progress only in `last_generated_period`; `next_payment_date` stays at the start date. The engine now has a tested `nextDueDate()`. `GET /api/org/money/schedules` returns it as `next_due`, so the row reads "Every home · Next Jan 1, 2027". A schedule billed by audience reads "Every home" or "N homes" instead of "—".
  - **No $0.00 while loading.** Outstanding, Collected and the Income vs expenses card read "$0.00" for a moment before the real figures (SSR included). They show a skeleton on first load, and so does Expenses' Total. Recent activity shows its loading rows. The Past due card no longer says "0 charges overdue" under its skeleton.
  - Copy: "Add Expense" and "Record Paid" are sentence case, as their own form and sheet titles already were. Approvals reads "Demo Admin can't decide this." instead of "Can't decide this: Demo Admin." The demo's waiver note now matches what it waives ("…asks the board to waive them this once") instead of "the late fee". The live pending waiver keeps the old note until a reset recreates it, since nothing was written to Directus.
  - **The Stripe test-mode pill is for whoever charges.** Payments showed it to every board member reading the books. It now shows only with `canWrite` (an admin of this community).
  - Decided by Peter (2026-12-03), from the board walk's list:
    - **Income vs expenses leads with the difference.** The card's income bar repeated the Collected tile. It now opens with "$620.00 more in than out" (or "more out than in"), and the two bars below are its working. The Net row at its foot went, since the headline says it.
    - **Pay counts what is due now, not notices.** The resident's Pay badge counted unread `payment` notifications, so a notice about next month's dues lit it, and paying left it up until the notice was read. It now counts the member's charges due today or late (`dueNowCount`, the split Home's "owed" and Pay use; `useMyChargesDue`). It reads once when the dock mounts and again on leaving Pay, and recounts against today on each route change. The admin's Payments hub still counts unread payment notices. Seen as Owen: three unread payment notices, and Pay reads 2 (November and December overdue; January is upcoming).
    - **The 9+ rows are Insights now.** At Peter's go-ahead, `pnpm reclassify:ai-notice-bells -- --apply` set `collection: ai_notice_history` on 218 bell rows with no collection whose subject matches one of the notices cron's own title templates. Nothing was deleted, and read state is unchanged. The demo admin now has no unread payment-typed rows (87 Insights, which carry no badge). The five other rows with no collection (plan renewal, posting paused) were left alone. Community still reads 9+ for the admin, from 22 real unread announcements.
    - Why the rows kept coming: the notices cron runs on Vercel at 07:10 UTC (`vercel.json`), and the deployed build predates 7ed60ad4, since commits stay local. It will write untyped rows again each night until the next deploy; rerun the script after that if any land.
  - Seen, not changed: the expense category "Admin" reads as a person in the Ledger ("…November 2026 (Admin)."). The label is kept in four places, the demo Ledger seeder included, so the rename waits for a decision. In Charges, Sofia has two "Monthly dues — December 2026" charges ($260 and $100) with the same title, and nothing in the row says which home each is for.
  - Opened in Safari (iPhone 18 Pro) as the demo admin: `/demo/admin/payments` (Overview and Charges), `/demo/admin/expenses`, `/demo/approvals` and, by a stray tap, `/demo/ledger`. Recurring and Reports were read in the Browser pane.
- The team in Safari (2026-12-02):
  - **Team Home waits for its tasks.** Needs you said "No tasks are waiting on you" and the Tasks done ring said "0 of 0" until the first read answered (the read is `server: false`, so it starts "idle"). Both now show "Loading…" until it does.
  - **An overdue task says so.** Terry's three open tasks read "Due Nov 23" a week after that day. A task past its day now reads "Was due Nov 23" (`taskDueLabel`, tested).
  - **This week counts what is late too.** The week strip was a row of dots, which read as a clear week while three tasks sat overdue. Its header now reads "Nothing due · 3 overdue" (or "N due"), from `overdueTaskCount` (tested).
  - **The Tasks done ring sits beside its label**, as Paid this year's does, instead of stacked above it. A team member who also owns has two glance grids, which touched; the glance band now spaces them like any other cards.
  - **Pay agrees with Home on a late charge.** Home said "1 day overdue" while Pay's pill said "Due". Pay now uses the same `chargeStatusLabel` as Home and the admin's Charges: Upcoming before the due day, Due on it, Overdue after it.
  - **A late project is marked where it is listed.** Home said "1 overdue project", but Projects, the project page and the admin project card showed only a target date, and a day early (Nov 26 for a Nov 27 target, read as UTC midnight west of it). They use `formatCalendarDay` now and add "· Overdue" from the same `isProjectOverdue` the Home queue counts with (tested).
  - **Home's Projects row goes where the nav does.** It opened the residents' read-only `/projects`; More opens `/admin/projects` for a projects helper (registry `projects-mgr`). The row now goes there too.
  - **Polls no longer tells a helper about their management company.** A resident helping with feedback counts as holding the `feedback` grant, so `viaGrant` was true and Terry read "this community granted your management company access to its feedback". `viaGrant` now also needs no seat, as its own doc comment already said ("no seat and no office"); a manager with no seat still gets the line. Tested.
  - **A documents helper sees drafts on Documents.** Home's "Documents · 1 draft document" row opened `/admin/documents`, which is admin-only, so Terry was redirected to `/documents`, where only published documents showed: the draft it counted was nowhere he could open (and in Safari the redirect left the admin page's skeleton up). Directus already lets a member read every document in their community; the published-only filter was the page's. `documentStatusesFor()` (`core/shared/documents/visibility.ts`, tested) adds drafts for a member helping with `documents`, the page marks each "Draft · not published to residents" in place of a date, and the queue row now opens `/documents`. Seen on the iPhone 17 as Terry: "Parking rules (draft)" under Other Documents. Owen (owner) still sees the three published documents only. Opening a draft is still a download; editing or publishing it stays with an admin.
  - **A Tasks page (decided by Peter, 2026-12-03).** `/tasks` lists the person's assigned tasks as Overdue, Open (soonest first) and Done recently (the latest ten, "Done Nov 20"), from the same read and wording as Home's Needs you (`myTaskGroups`, tested; `HomeTaskRow` is now the one row both draw). Home's Needs you has "See all tasks". Registry entry `tasks` (`needs: [area("any")]`) joins a helper's member dock and the manager's, last in Work, so on a phone it sits behind More, never in the four slots; admins get a `tasks-admin` pill in Work, as §3.2's table asked. Seen as Terry at 375 px: three overdue, two done, first row at 182 px; More shows Tasks. A board seat or owner with no area does not get the entry (Home shows them no tasks either).
  - Seen, not changed: Terry has no Tasks page; tasks live only on Home. The More grid hyphenates "RESPONSIBILI-TIES", as ee381884 chose. The Pay badge reads 2 (unread `payment` notices, as the admin walk noted). The demo was reset during the walk, so dates moved (the meeting to Dec 15, the project's target to Nov 28). Nothing was approved, voted, closed or paid, and nothing was written to Directus.
  - Seen live as Terry Team on the iPhone 17: Home, Pay, Projects (list and one project), Meetings, Polls and More, before and after. Home's Projects and Documents rows were followed. `check:phone --role team --deep` passes all 14 routes; two earlier runs each failed one route on a passing 503 or 500 from Directus.

- Close-out of the iPhone Safari pass (2026-12-03, conductor):
  - Merged on local main, nothing pushed: the team walk (2b5ea39c to e08e7d00, then 019e59e9), the admin's Money pages (fec550b3, c0e84f24), in-app pages without the marketing footer (db5a3ef5, 16cc0397), the Privacy Policy and Terms of Service (f84203bb, 5902409a), and Ask over the demo Ledger (0cca4863, 69a623f7, caabbfc3: an entry's embedded text leaves out ids and the old state, and `ASK_MIN_SCORE` is 0.37).
  - Gate on 019e59e9: typecheck clean, 340 files and 5538 tests, 28 audits green. `check:phone --deep` passes for all six roles: admin 40, board 17, owner 15, tenant 14, team 14, manager 14 (tenant's first run hit one Directus 503 under load from parallel sessions and passed on rerun).
  - Seen live as Owen Owner: Ask's "Which documents were published recently?" names the November Board Minutes, the Bylaws and the 2026 Operating Budget, each cited to its Ledger entry.
  - Still with Peter: a lawyer's review of `/privacy` and `/terms` (entity name, Florida law, Miami-Dade courts are placeholders); a deploy, since the 07:10 UTC notices cron on Vercel still runs a build from before 7ed60ad4 and writes uncategorized bell rows nightly; renaming the "Admin" expense category, which reads as a person in the Ledger.

- The §7 leftovers, decided by Peter (2026-12-03, conductor):
  - **The "Admin" expense category reads "Administration"** (842e772f) on the expense form, the Financials report, the Ledger entry the pay route writes and the demo Ledger seeder. The stored value stays `admin`; entries already in the Ledger keep "(Admin)", since it is append-only.
  - **A charge in the admin's Charges says which home it is for** (d192d5b0): the charges read asks for `unit.unit_number` and the row shows "Unit 202" beside the member. Sofia's two December dues now read Unit 202 ($260) and Unit 201 ($100). Only charges that name a unit show one (20 of 96 in the demo); on a phone such a row puts its actions on a third line.
  - **A Tasks page** (b3caf9b3, de60830e) and **a resident's charge page with a receipt** (c93fd344, d4cc1bd0), each recorded above. The charge page's three gaps are closed (8db78333 waivers through `GET /api/org/money/my-charges/[id]`, 4bfef551 demo payments, b3ffdff0 a payment covering several charges, 76ca34ef). At Peter's go-ahead the demo was re-seeded: 69 and 50 demo payments were written, and 0656cc40 moved the older ones to the day their charge was paid, so Owen's March dues read paid March 4 on the receipt and on the payment row alike. A dry run after it finds both communities current.
  - Gate on 0656cc40: typecheck clean, 343 files and 5587 tests, 28 audits green. `check:phone --deep`: admin 41, board 18, owner 16, tenant 14, team 17, manager 15. Owner, tenant and team needed reruns: Directus answered "Under pressure" and the demo login 500 while other sessions ran their own checks, and once the Playwright browser cache had been cleared (Chromium was reinstalled with `pnpm exec playwright install chromium`).
  - Still with Peter: the lawyer's review of `/privacy` and `/terms`, and a deploy for the 07:10 UTC notices cron, as noted in the close-out above.

- Cleanups and the last walk (2026-12-03, conductor):
  - **Demo data, at Peter's go-ahead.** The faucet request and 18 other demo requests had no `workflow_state`, so they read their workflow's first state whatever their status; each got the state its status means, and the balcony violation's status became "waiting" to match its cure period. 45 unread notices whose row the nightly reset had deleted (the water shut-off announcement among them, one more each night) were archived.
  - **The nightly reset archives the notices of the rows it deletes** (d38329f2), so those stop piling up once deployed; until then the old reset can make more.
  - **A resident's At a glance waits for its charges** (c759ebd9) instead of reading $0 while they load.
  - **Search tells two destinations with one name apart** (02d66763): a board seat saw "Payments" twice (their own dues and the community's books); the second now reads "Money › Payments", and each carries its description.
  - **A manager's account menu names the hat** (d3176ad4): it read "Member" while the switcher read "Property Manager"; it now takes the same manager chip.
  - **Teams takes the shared page header** (e877713d): it drew a second, empty `h1` and a back link to Requests from before it moved to Setup; it now reads Setup › Teams.
  - Walked in the Browser pane: Search, the switcher and the account menu at 375 px for owner, board, team and manager (no overflow, nothing past the edge, account links slug-less by design); the manager's Directory and Approvals at 375 and 1280; record pages at 1280 for manager (an inquiry), owner (a charge, a request, a meeting) and board (money Approvals); the admin's twelve Setup pages at 375 and 1280.
  - Gate on e877713d: typecheck clean, 343 files and 5588 tests, 28 audits green. `check:phone --deep` passes for manager 15 and admin 41, first run.
  - Seen, not changed: the demo has no projects, so no project record was walked; the live pending waiver still carries the old "late fee" note until a reset recreates it. The inquiry page's comment toggle read "Internal (board only)", but a manager reads the thread as staff and a helper on the area reads and posts internal notes through its notes route; it now reads "Internal (staff only)" (8d54582c).

## 8. Not in this plan

Sales, leases and resale certificates as features; new reports; the public landing and
marketing pages; member, board and manager layouts beyond what the shared components and the
walk-through change; schema beyond `launched_at`.

Session 6 (2026-12-01):
- Shipped: the bar's centre is the community's name with the page's title under it in smaller text, and from sm it reads hub › page (`App/Nav.vue`); both lines truncate inside their cell, so at 375 px a long name and a long title stay between the switcher and the buttons (measured with `getBoundingClientRect`, a stress string included, on `/demo`, `/demo/admin/requests` and `/demo/admin/members`, 375 and 1280 px, light and dark: no overlap, nothing past the viewport, pills start at the bar's bottom). Scrolling hands the title up by colour and a back-to-top tap only, so the bar's height and the line's position do not change. The dock's names are on by default (`DEFAULT_DOCK_NAMES = true`; the stored `dock.names: false` now turns them off; tests flipped); a phone shows Today, Work, Money, Community and More (More opens the Apps card with the other hubs and the create verbs); the open hub keeps its ring. Setup is out of a running admin's dock and Apps card and is "Set up <community>" first under the community in the switcher's menu; Search still finds every Setup page (registry unchanged). Gate G green (327 files, 5328 tests, 24 audits).
- Deviated: Setup is hidden in `Dock.vue` (a filter on `SETUP_HUB` when the layout is `admin`), not removed from `NAV_LAYOUTS.admin`, so the Setup pills, section nav and Search keep reading it. The mock-up listed Setup in More; the brief put it only in the switcher and Search. Opened `OrgSelector.vue` for the menu item; `registry.ts`'s comment still says "until Session 6" (not edited, read-only here). Found, not fixed: `useActiveHoa` fetches `/api/hoa/find` on SSR without the cookie, so after a hard load `activeHoa` has no `admin_view` or `launched_at` and `useNavContext().state` is null, which reads as the running layout even for a community still setting up (a client fetch returns both); fixed afterwards with `useRequestFetch()` in `useActiveHoa` (no route rule caches pages, the admin answer is `private, no-store`; a curl with the demo cookie now shows `admin_view` and `launched_at` in the server payload, an anonymous one does not). Page titles still differ from hub labels ("Dashboard" under Today); Session 7.
- Commits: 4cdda0e6, 418a102e, 3c9c7610, and this one.

Session 7 (2026-12-01):
- Shipped: `audit:page-title` (a gate at zero, in `audit-all`): a route page's `AppPageHeader` title, following the page body it mounts (`<PagesX />` → `app/components/pages/X.vue`), must be a label of a registry entry at that route. Pure matcher `findPageTitleMismatches` and `routeOfPageFile` in `scripts/lib/audit-matchers.ts`, table-tested (`allow-page-title:` needs a reason). Six titles now read the registry label: Today (was "Dashboard"), Payments (was "Finances"), Users & roles, Data, Storage (was "Files"), Governing Documents. Its first run listed seven findings; the run after the fixes is at zero with one tagged.
- Deviated: `EmailPage` is one body mounted by `/admin/communications` (Email) and `/manage/communications` (Communications), so its title stays "Email" with a reasoned `allow-page-title` tag rather than a per-route title prop. The page-h1 ratchet stays at 40 (no raw `<h1>` changed, so nothing lowered). No registry label was judged wrong and none changed. Still open, not a Session 7 item: the registry's own comment says "until Session 6" (noted in Session 6).
- Commits: d905c248 (matcher and table test), e662cf57 (audit, wiring, title fixes), and this one.

Session 11 (2026-12-01):
- Shipped: the running admin's home opens with a `lead` band (`roles.ts`, `Home/Page.vue`): `Home/KeyFigures.vue`, one `AppSummaryStrip` of Past due ($ and charge count), Open requests, Members, Unread, each tapping through (the strip's items take an optional `to`); the admin has no glance band (the rail's tiles are the strip) and the chart rail sits behind `AppPhoneFold` ("Charts") on a phone, unchanged from 640 px. "Waiting on acknowledgment" and "Forms to sign" are one grouped row per notice or form ("11 have not acknowledged") that opens an `AppBottomSheet` with the names (and, for forms, the signed list with Signed copy). `tests/shared/home-roles.test.ts` pins the admin's bands and that no other role has a lead band or a changed glance band. Measured at 375x812, `/demo`: Past due figure top 214 px (strip 204-277 px, 72 px tall), Needs you list rows at 423 and 525 px; `check:phone /demo` PASS overflow=0px first-row=348px. 1280 px looked at once (figures first, chart rail beside). Gate G green.
- Deviated: there is no existing remind action for acknowledgments or forms (the only reminders are automatic), so the sheets list names and the signed copies and do not remind; adding one needs a new endpoint, left out. Opened `App/SummaryStrip.vue` (additive `to` and `hint`). Members, other roles' homes and the setup checklist are untouched; an admin who also holds another role still gets the glance rail from that role's keys. The Decide/Do/Know card was not changed.
- Commits: 8a9e4840, 538ab1c0, and this one.

Session 12 (2026-12-01):
- Walked: all six roles on `/demo`, one at a time, each at 375 and 1280 px. Home, each dock destination (the admin's by tap; the other roles' by URL, the routes their docks name), one record (a manager inquiry, a responsibility for the team), the More sheet, the switcher and the account menu (admin, tenant), Search (admin at 375). Dark-mode contrast was measured on the home at 1280 for admin, board, team and manager, and on Payments for owner and tenant (tenant's page had three texts, so that one is weak). Measurements were read after data loaded, which took 2 to 5 s in dev.
- Not reached or not done: non-admin dock taps at 375 (URLs used); Search, switcher and account at 375 for owner, board, team and manager; records at 1280 for non-admin roles; the manager's Directory and Approvals hubs; the admin's Setup layout. The 0.5-scale screenshots were taken in the browser pane, which cannot save files, so they are not committed and exist only in the session transcript.
- Commit: this one.

### Session 12 fix list

| # | Role | Width | Route | What is wrong | Severity | Suggested fix |
|---|---|---|---|---|---|---|
| 1 | Owner | 375 | `/demo/payments` | Each Outstanding card's "$250.00" ends 9 px past the viewport (right edge 384 of 375). | blocker | Give the amount its own line, or let the title column shrink (§3.4 rule 1). |
| 2 | Owner, tenant, board, team, manager | 375 | dock on every route | The resident phone dock is Home, Meetings, Documents, Rules, More: Payments and Requests sit behind More, and a slot changes with the path (Rules on Home, Requests on Requests). | should | Fix the resident dock to Home, Payments, Requests, Meetings, More on every route (§3.3). |
| 3 | All six | 1280 | dock | The desktop dock has 9 named slots (tenant, owner, team) up to 15 (board), with duplicates: Money and Payments, Responsibilities and "Who handles what", Documents, Rules and Governing Docs. | should | One slot per destination, grouped into the hubs of §3.2. |
| 4 | All six | 375 and 1280 | More sheet and switcher | Dashboard, Documents, Members and Domain Setup have no community slug: `/domain-setup` shows "Organization Not Found", `/members` lands on `/dashboard`, and a tenant sees Members. | should | Build these links from the slug (`/demo/…`) and show each one only to roles that can open it. |
| 5 | Manager | 375 and 1280 | `/demo` | The home is the resident template: a "Member" chip, "Pay dues" and "Submit a request". | should | Lead with the queue; show resident actions only when the account has dues or a unit. |
| 6 | Manager | 375 and 1280 | `/demo` | "Open by community: 0 open" sits beside a queue that lists seven Harborview inquiries. | should | Count from the same query as the queue. |
| 7 | Owner, tenant, board, team, manager | 375 | `/demo` | "Needs you" reads "Nothing needs you right now." until its data arrives (owner, first load); the manager's queue shows "Loading the queue…" for 3 to 5 s. | should | Show a loading row, not the empty copy, until the queue has loaded. |
| 8 | Board | 375 | `/demo` | Approval rows cut the vendor name ("$650.00 to Brig…", "$4,200.00 to S…") and the count line, so the approver cannot see whom she approves. | should | Let the title wrap to two lines; put the amount on its own line. |
| 9 | Admin | 375 | `/demo` and `/demo/admin/communications` | Today's contract notice says "still marked active" for a contract that ran out 2026-11-30; a newsletter still reads "Scheduled" for Nov 30, 11:00 PM. | nice | Expire past-due notices and mark past sends as sent or failed. |
| 10 | Admin | 375 | Money and Community hubs | The dock says Money and the page and pill say Payments; Community's eyebrow says COMMUNICATIONS and its title is Email. | should | Take each eyebrow and title from its registry entry (§3.3, `audit:page-h1`). |
| 11 | Tenant | 375 and 1280 | `/demo/ledger` | No page title (no h1); the dock says Ledger and the page reads "Ask your community". | should | Give the page a registry title and an h1. |
| 12 | Manager, board, team | 1280 dark | `/demo` (glance card) | "Parking spots", "Vehicles", "Pets" and "Pending changes" are #7a8794 on #1b242d, 4.28:1 (under 4.5:1); six texts on the board's home. | should | Lighten the grey label token on glance cards to at least 4.5:1. |
| 13 | Board | 375 | dock | Phone labels abbreviate Meetings to "MEET" and Documents to "DOCS". | nice | One label per destination at every width. |
| 14 | Team | 375 | `/demo/admin/responsibilities` | The stat strip's "All 45" figure runs past the edge with no scroll cue; the first job is at 560 px. | nice | Fit the four figures, or show a scroll cue. |
| 15 | Team | 375 | `/demo` | "No tasks are waiting on you." sits above four rows that read "0 draft documents", "0 open polls", "0 overdue projects", "0 unassigned jobs". | nice | Show only the rows with a count above zero. |
| 16 | Team | 375 | `/demo/admin/units`, `/admin/members` | Both redirect to Documents with no message. | nice | Say "not for your role" once, then land on Documents. |
| 17 | Tenant | 375 | switcher | "Manage all organizations" is offered to a resident with one community (its target not opened). | nice | Hide it for single-community accounts; check the target. |
| 18 | Admin | 375 | `/demo`, first load | The "What's new" sheet covers the home and dock until dismissed. | nice | Show it once per version, not over the first screen. |
| 19 | Admin | 1280 | Search | Searching "unit" ranks Overview, Projects and Expenses above Units. | nice | Rank exact label matches first. |
| 20 | Admin | 375 | switcher | "Set up Harborview Lofts" is offered for a launched community. | nice | Say "Setup" only while the community is in setup. |
| 21 | Admin | 1280 | `/demo` | The last Shortcuts row sits under the floating dock (seen at 0.5 scale, not measured). | nice | Reserve the dock's height at the foot of the main column, as the phone does. |

**Pruned by Peter, 2026-12-01.** All kept except #20: "Set up <community>" in the switcher is how Setup is reached after launch (D3); 13a may shorten the label to "Setup". #9 is fixed in the demo seed only. Navigation items go to 13a (Opus, registry work like Session 5); the rest to 13b (Sonnet).

Session 13a (2026-12-01):
- Shipped: the registry is the dock's only source for every role. `PHONE_SLOTS`/`phoneSlots` fix a member's phone dock to Home, Payments, Requests, Meetings, More on every route (a helper's Meetings takes its slot; a hidden slot fills from the dock's order); member and manager docks are sorted into §3.2's groups (`DOCK_GROUPS`, a hairline between groups from 640 px) and a page offered twice shows once (`SHADOWED_BY`); `shortName` is gone, so the dock prints each entry's label at every width, wrapping instead of abbreviating. The footer's Platform links are registry entries built from the slug and gated like the dock; the switcher says "Setup" and offers "Manage all organizations" only with more than one community. A manager without a unit gets "Your queue", the manager chip and no resident buttons; Open by community counts the community on screen from the queue's own read. The `admin` and `nav-gate` middleware leave a one-minute cookie that the app bar turns into "That page is not for your role." once. Checked in the browser pane: owner, tenant, board, team, manager and admin at 375 and 1280 (owner `/demo` and `/demo/rules`, tenant `/demo/requests` and switcher, board and team docks at 1280, manager `/demo` at 1280: 7 open beside 7 queue rows, team on `/demo/admin/units` and `/admin/members` by SSR and by client navigation, admin switcher and footer at 375). Gate G green: typecheck, 330 files and 5378 tests (the walk-pages reachability test `nav-hubs.test.ts` among them), 26 audits.
- Items: #2, #3, #4, #5, #6, #13, #16, #17 closed. Deviated: a board seat keeps both Money (the community's books, a hub with Payments, Expenses and Approvals pills) and Payments (their own dues): two destinations, side by side in the Money group, not a duplicate; Rules and Governing Documents also stay two (house rules and the recorded declaration). The "More sheet" links of #4 were the footer's (`App/Footer.vue`, outside the row), and #16's message needed `middleware/admin.ts`, `middleware/nav-gate.ts` and a new `useRoleDenied.ts`; #5 and #6 lived in `pages/MemberDashboardPage.vue` and `useManagerHome.ts`, which render the manager's `/demo`. Member and manager docks no longer follow a saved drag order (the grouping would not survive one); the admin's still does. A manager's phone dock is its first four (Queue, Inquiries, Approvals, Projects) plus More, fixed. Not measured: a 1280 px dark-mode pass of the dock's hairline.
- Commits: 2a6f9e15 (dock, registry, labels), f63e72f5 (footer and switcher), 146b7f7e (manager home), faaa7169 (role message), and this one.

Session 13b (2026-12-01):
- Shipped: #1 owner Outstanding cards stack the amount on a phone and the meta row wraps (right edge 341 of 375); #7 "Needs you" shows "Loading…" until the up-next and request reads answer (`useUpNextGlance` now returns `loading`; the manager queue already had its loading row); #8 board approval rows wrap to two lines, buttons on their own row on a phone; #10 Money and Community eyebrows read the registry (`navEntry`); #12 dark `--theme-text-muted` #7a8794 → #8190a0 (4.81:1 on #1b242d); #14 `AppStatBand` gets a `fit` prop, used on Responsibilities (four figures end at 254 of 375); #15 team home lists only areas with a count above zero; #18 What's new records the version silently on a first visit instead of opening; #19 `rankDestinations` (exact, prefix, word, contains, description; table-tested) orders Search's "Go to"; #21 the footer carries the dock pad; #9 `settlePastDue` at the end of `seedDemos` (lapsed vendors inactive, past scheduled sends marked sent).
- Items: #1, 7, 8, 10, 12, 14, 15, 18, 19, 21 closed; #9 closed in code, not run (the live data changes at the next seed). #11 was already closed before this session: `/demo/ledger` as tenant has an h1 "Ledger" and the bar says Ledger, no edit made. Deviated: #8's amount stays in the headline sentence (it wraps) rather than on its own line; #10 left Payments as the page title (its registry label) with Money above it; #12 is a token change, so every muted text in dark gets lighter; #18 is checked by reading the code and a fresh profile, not across a version change. #7 and #15 were seen on the live demo with data (loading row seen; the zero case is the `filter`).
- Commits: 07a4980f, f6b369c9, 00a2c673, and the five after it (eyebrows and token, stat strip and team queue, What's new, search, footer, demo seed), and this one. Gate: typecheck, 330 files and 5381 tests, 26 audits green; `check:phone` /demo, /demo/payments, /demo/ledger, /demo/admin/responsibilities PASS (admin login only: the script signs in as the demo admin, so the owner's payments page was measured by hand in the pane).
