# Plan — Public site: a footer of public links only, and a "for every resident" section

> Drafted 2026-12-18 against `main` at `48efe017`.
> Status: **done**, 2026-12-18.
> Run by a conductor on Opus 5.5, from `main`, one package per commit, each in a nested session. No Fable anywhere.
> Conductor prompt: [prompts/public-site-residents-conductor.md](prompts/public-site-residents-conductor.md).
> How the public site works today: [spec-public-site.md](spec-public-site.md). Pages: [spec-pages.md](spec-pages.md).

---

## 0. What it is

Peter, 2026-12-18: the footer on 1033 Lenox's public site links to interior pages, and "that feels
unnecessary". The only links on a public site should be the login and the public pages the community has.
In place of the interior links, every public site gets a section at the bottom that shows what HOA Connect
gives every resident, drawn in the site's own look.

Two things:

1. **Public links only.** The footer and the menu stop offering member pages, locked or not.
2. **A residents section.** One new section above the footer, on every public site, listing the features the
   community has on, with one way in.

No Directus schema or permission change. Nothing here sends email. The section uses icons only, so it asks
Directus for no new image sizes.

## 1. What is there today

| Where | Today | Source |
|---|---|---|
| Footer links | Home, then Meetings, Announcements, Projects, Rules / Regulations, Documents for each module that is on, two to a column, then Login. A visitor's interior links go to login; a member's open the page | `PORTAL` and `columns` in `app/components/Org/Landing/LandingFooter.vue` |
| Menu drawer (Classic, Luxury) | The page's sections and public pages, then a locked "portal" group: Dashboard, Documents, Meetings, Payments, Requests, Rules, Polls, Directory | `portalLinks`, `lockHref` in `core/app/composables/useLandingNav.ts`; drawn in `LandingDrawer.vue` |
| Dock (Modern) | Sections, public pages, one login action. No interior links | `LandingDock.vue` |
| Public pages in the menu | Pages with visibility public and nav slot `public_menu`, sent by `/api/hoa/find` as `page_menu` | `useLandingNav` explore links |
| The footer is used by | The landing (`Org/PublicLanding.vue`) and every community page (`PageBlocks/ThemedPage.vue`) | |
| Footer looks | `.landing-footer*` in `core/app/assets/css/landing.css`, from line 982 | |
| Tests | `tests/components/landing-footer.test.ts` | |

## 2. The links, after

One pure function decides them, used by the footer: `publicSiteLinks(org, slug, viewer)` in
`core/shared/landing/public-links.ts`, tested.

| Link | When |
|---|---|
| Home | Always. The landing |
| Board | When the landing shows the board (`show_board` is not false and the board block is on). `/{slug}/board` is a public page |
| Each public page | Every entry of `page_menu`, in its order, by its title |
| Login | Signed out. On its own, last |
| My portal | Signed in, in Login's place |

Kept, because they are not links into the community: the address, phone and email line, the
property-management line, the credit, the copyright, Privacy and Terms.

Gone: every module link in the footer, and the locked portal group in the drawer with `portalLinks`,
`lockHref` and the `PORTAL` list, if nothing else reads them. The drawer keeps its sentence about signing in
and its login, request-access and create-account actions.

The footer keeps its drawing: centered columns of two small capital links, Login alone. With only Home and
Login it is one short row, which is right.

## 3. The residents section

**What it says.** A label, a title, one line, a grid of features, one button.

- Label: "For every resident" (or "member", from `orgMemberNoun(org.type)`).
- Title and line: written once by HOA Connect, the same on every site, with the community's name and the
  noun filled in. No admin wording.
- Features: one tile for each that the community has on, read through `orgWithLockedKeys` and `featureIsOn`
  so a feature HOA Connect has locked never shows. Each tile is a lucide icon, a two or three word name and
  one plain line. The tiles are not links.
- Button: "Resident login", or "My portal" when signed in. For a signed-in person who is not a member,
  "Request access" to `/{slug}/request-join`.
- Under the grid, small: "powered by HOA Connect", moved up from the footer's credit so it is said once.

**The features**, in this order, each shown only when on. The session writing RF.2 confirms every key against
`core/shared/features/` and drops any that does not exist rather than inventing one:

| Feature | Name | Line |
|---|---|---|
| payments | Pay dues online | See what you owe and pay by card or bank, with a receipt every time. |
| documents | Documents | The declaration, rules, minutes and budgets, always the current copy. |
| meetings | Meetings | Dates, agendas and minutes, with a reminder before each one. |
| announcements | Announcements | News from the board, in one place and in your inbox. |
| requests | Requests | Ask for a repair or an approval and follow it to the answer. |
| rules | Rules | The house rules in plain words, easy to search. |
| polls | Decisions | Vote on what the community is deciding, from your phone. |
| directory | Directory | Find a neighbour or the board, with what each has chosen to share. |
| projects | Projects | What is being worked on in the building, and where it stands. |
| assistant | Ask the HOA | Ask in your own words and get the answer from the community's own records. |

At most eight tiles are drawn, the first eight that are on. Fewer than three on: the section is not drawn.

**Where the copy lives.** `core/shared/landing/resident-features.ts`: the list above and a pure
`residentFeatures(org)` that returns the tiles to draw. Tested: order, the cap, a locked feature left out,
the noun, fewer than three.

**Where it draws.** `app/components/Org/Landing/LandingResidents.vue`, placed by `PublicLanding.vue` after
the last block (after a Closing too) and before the footer, and by `ThemedPage.vue` on a public page. It is
HOA Connect's own, so it is not a block: not in the builder's list, not movable, not removable, and it takes
no section number. It is drawn in the builder's preview so the admin sees the real page.

**Who sees it.** Signed-out visitors and signed-in people who are not members. A member does not: they are
already inside.

**How it looks.** The existing parts only: the section shell (`PageBlocks/Section.vue`), `.landing-label`,
`.landing-title`, and the tile look (`.landing-tile`) at up to four columns, two at phone width. New rules
go in `landing.css` under `.landing-residents`, keyed on the nearest theme class like the rest.

| Look | Drawing |
|---|---|
| Classic, Luxury | Serif title in sentence case, tinted band, tiles as the reference draws tiles, square corners |
| Modern | One ground with a hairline above, title and label in tracked capitals, tiles as the ground inside a hairline, square corners |
| After a Closing | The Closing is dark in every look. The section follows on the look's own ground, so the page ends light, then the footer |

Small text reaches 4.5:1 on its ground. The button follows the look's filled button as it is today, the
open gold contrast call included. No motion beyond the shared scroll-in, and none under reduced motion or in
the still preview.

## 4. Packages

One commit each, on a branch cut from `main`, merged to local `main` when its checks pass. No push.

| # | Package | Model | Done when |
|---|---|---|---|
| RF.1 | **Links.** §2: `publicSiteLinks`, the footer on it, the drawer's locked group removed, `useLandingNav` trimmed, the footer test rewritten, a test for the function | Sonnet 5.5 | Tests for the footer, the function and anything that read `portalLinks` pass. On `/1033-lenox` signed out, the footer and the drawer hold no link to a member page |
| RF.2 | **The section.** §3: `resident-features.ts` with its test, `LandingResidents.vue`, the `.landing-residents` rules for the three looks, light and dark, placed on the landing, public pages and the builder preview. "powered by HOA Connect" moves into it where it draws, and stays in the footer where it does not | Opus 5.5 | Its tests pass. Drawn on `/1033-lenox` (Classic, gold) and switched in the preview to Modern and Luxury, light and dark, at 1440 and 390 wide, with nothing clipped or overflowing |
| RF.3 | **Walk and spec.** Six looks at 1440 and 390: contrast on every text node of the section and the footer, reduced motion, signed out, signed in as a non-member, signed in as a member (section absent), one public page, one community with fewer than three features on. Fix what it finds. Full test suite and typecheck once, here. `spec-public-site.md` and the nav line of `spec-pages.md` rewritten to what was built | Sonnet 5.5 | The walk is clean, the suite and typecheck pass, the specs are in |

Per package: the checks for the files it touches only. The full suite runs once, in RF.3.

RF.1 and RF.2 both edit `PublicLanding.vue`, `ThemedPage.vue` and `landing.css`, so they run one after the
other, never side by side.

## 5. How the conductor keeps the run cheap

- The conductor reads this file and nothing else from the codebase. It never opens `landing.css` or a
  component.
- Each package runs in its own fresh nested session, started with a brief of a few lines that names this
  file, the package and its model. The session reads §1 to §3 and its own row of §4.
- A session greps `landing.css` for the classes it needs. It does not read the file whole (it is over a
  thousand lines).
- A session ends with a report of at most six lines: the commit, the checks it ran and their result, what it
  left, anything §2 or §3 got wrong.
- The conductor checks a package with `git show --stat` on its commit and the package's own tests, not by
  reading the diff. It then writes the row in §8 and starts the next.
- A fix found by the conductor goes back to the session that made the change, not to a new one.
- Over Remote Control a new session cannot start on a turn Peter did not begin. If Peter is leaving, say so
  before he goes: the chain stops at the next package.

## 6. What it does not do

- No change to the dock, the hero, the widget row or any block.
- No admin control over the section's words, order, or whether it shows.
- No new public route. A public page that is not on the site menu stays unlisted.
- No change to what a signed-in member sees inside the workspace.

## 7. Calls

Each has a recommendation, and the run goes ahead on it unless Peter says otherwise before RF.1 starts.

| # | Call | Recommendation |
|---|---|---|
| 1 | Does the drawer's locked portal group go too, or only the footer's links? | It goes. "The only links on the public site" covers the menu, and the new section does that group's job better |
| 2 | Which public pages does the footer list? | The ones the admin put on the site menu (`page_menu`), plus Board. A public page left off the menu was left off on purpose |
| 3 | Can an admin hide or reword the section? | No. It is HOA Connect's, the same on every site. Worth weighing for income later: hiding it, with the credit, as a paid option |
| 4 | Does a signed-in member see the section? | No |
| 5 | Do Privacy and Terms stay in the footer? | Yes. They are the platform's legal links, not links into the community |
| 6 | Does the section link to HOA Connect's own marketing site? | Not now. The credit stays plain text, as it is today |

## 8. Progress

| # | Commit | Notes |
|---|---|---|
| RF.1 | `9ab50f40` | Footer on `publicSiteLinks`; the drawer's locked group, `portalLinks`, `lockHref`, `portalIntro` and the footer's `member` prop are gone. 13 tests pass. Plan fixes: the drawer's sign-in sentence lived inside the locked group and went with it (its login, request-access and create-account actions stay). Board is on by default, so a bare site's footer reads Home, Board, Login. Fix `1ca50120`: a signed-in non-member gets Request access in the footer, not My portal, matching the section |
| RF.2 | `515781f6`, `6d3fbbd2` | `residentFeatures`, `LandingResidents.vue`, `.landing-residents` for the three looks; placed on the landing (and so the builder preview) and public pages; the footer drops its credit where the section draws. Checked at 1440 and 390, light and dark, by theme class (the browser's sign-in is not a 1033 Lenox admin). Plan fixes: `announcements` has no feature key and is dropped; "Ask the HOA" is `ai_ask`, last. Only white on the gold button is under 4.5:1, the open gold call |
| RF.3 | `8b6f4527` | Walk: six looks, gold and not, 1440 and 390, no overflow; footer's current link and Luxury light section label raised to 4.5:1. Full suite (15,359 tests) and typecheck pass. Specs rewritten. Not walked, no way in from the pane: a signed-in member (rests on `residentsSectionDraws`), a community with fewer than three features (no test org has one; rests on the unit test), the builder preview (the pane is not a 1033 Lenox admin). White on the gold button still about 2.2:1, the open gold call |
