# Spec: pages in the site theme, and new page blocks

Written 2026-12-08 (package M3e of `docs/plan-1033-final-migration.md`). Extends `docs/spec-pages.md`.
M3f builds it; M3g reworks the 1033 pages onto it. Applies to **every community**: nothing here names 1033.

Decided (operator, 2026-12-08): **pages render in the community's site theme, with new general blocks.**
This replaces `spec-pages.md` "Pages › Viewer", where a members' page renders in the member shell.

## 0. What already exists (reuse it)

- A **public** page already renders in the landing's shell: `app/components/PageBlocks/PublicPage.vue`
  (`LandingNav`, theme, mode, palette, `LandingFooter`). Only members' pages use the app shell
  (`app/components/pages/CommunityPageViewPage.vue`).
- The legacy **numbered section** ("01 · First floor" beside a heading) is already the landing's `content`
  block: `number_label` + `category`, drawn in a `200px | 1fr` grid with a sticky label
  (`LandingContentSection.vue`, `.landing-num-label`). The M3 drafts look flat mostly because the labels
  were not set and `PageBlocks/Body.vue` **does not pass `continues`** to the section. No new
  "numbered section" block is needed: the label becomes a shared **section head** that every written block carries.
- Problem and benefit cards (`content`, `feature_style: "cards"`), number bands (`layout: "stats"`),
  captioned photo grids (`gallery`, `image-grid`), `callout`, `faq`, and the live blocks `space_map` and
  `documents` are used as they are.

## 1. Themed rendering

> **Changed 2026-12-17 (operator).** The look follows who the page is for. A **public** page wears the
> community's site theme, as below. A **members-only** page (members, owners, tenants, board) is drawn in
> the workspace: the `auth` layout, `AppPageHeader`, the app's own tokens
> (`app/components/pages/CommunityPageViewPage.vue`), with the same block components at the workspace's
> scale. The route picks by the page's visibility; a signed-in member's "not available" is the workspace's,
> a visitor's the site's. Custom sections (`core/shared/pages/custom.ts`) follow the same rule, since they
> are built from the page blocks' pieces. Where the text below says "every page" or "whatever its
> visibility", read "every public page".
>
> The workspace scale (`.page-workspace-scale`, `core/app/assets/css/landing.css`): block content takes the
> page header's width and gutters; copy at 15px; the numbered label column is 8.5rem, gone when no block on
> the page has a label, and one line above the title on a phone; a stat band's figures at a heading's size
> in as many columns as fit.

**Every page renders in the community's site theme** (`classic`, `modern`, `luxury`; its `mode` and
`palette`), with the landing's header, type, colours and footer, whatever its visibility.

- **One component.** Rename `PageBlocks/PublicPage.vue` to `PageBlocks/ThemedPage.vue` and use it for both
  reads. Delete `CommunityPageViewPage.vue`.
- **Route** (`app/pages/[slug]/p/[page].vue`): `shell` is gone. A page that loaded renders
  `<NuxtLayout name="auth-blank">` + `ThemedPage`. "Unavailable" renders the same way for everyone, inside
  `t-bg t-text`, with the theme forced when the organization read succeeded. The two reads, the 401
  fallback and the SEO rules are unchanged (members' pages stay `noindex`).
- **Gate unchanged.** Visibility is decided by `GET /api/org/pages/by-slug`, not by the shell. A signed-out
  visitor to a members' page still gets "This page isn't available".
- **Fonts, mode, palette** come from `normalizeLandingConfig(organization.settings.landing)` and
  `settings.theme` through `forceThemeStyle`, as today. A community with no valid theme gets `classic`
  (today `PublicPage` forces nothing; match `app/pages/index.vue`).
- **Header.** `LandingNav` as on a public page; it already takes `user`, so a member keeps the signed-in
  links. Under the title, signed-in members of the community also get a "Back to dashboard" link
  (`/<slug>/dashboard`, or the route the nav registry gives), because the dock is not there.
- **Edit.** `editHref` as today (`/admin/pages/<slug>` or `/manage/pages/<slug>`), the existing
  `data-testid="page-edit"` button in the header. A draft also shows a small "Draft: only editors see this"
  line there.
- **Members-only mark.** A non-public page shows an eyebrow "Members" (or Owners, Tenants, Board, from
  `PAGE_VISIBILITY_TEXT`) so nobody shares a link thinking it is public.
- **Two theme caveats.** `forceThemeStyle` also toggles `.dark` and does not remove `html.theme-app`
  (`useWorkspaceAppearance`, set by the `auth` layout), so test a client-side visit from the dashboard, not
  only a fresh load. The live blocks' `ios-card` and related rules scoped to `.ui-kit` (`earnest-ui.css`)
  apply only under the `auth` layout, and modern keeps the stock shadcn variables.
- **Leaving the page.** Check in the browser that going from a themed page back to the dashboard restores
  the workspace's own appearance (`useAppearance`). If the forced theme sticks, release it on unmount.
- **Live blocks** (members' pages) now sit on the theme. Check Decision, Ideas, Documents and SpaceMap in all
  three themes, light and dark; fix only with `t-*` tokens in their own files.
- The **editor preview** (`PageBuilder/Preview.vue`) renders through the same `ThemedPage` body and theme
  classes. Scope the theme to the preview frame; never force it on the editor itself.

## 2. Blocks

### 2.1 Section head (shared by every written block)

`number_label` (≤ 8), `category` (≤ 40), `title` (≤ 120), `body` (plain text ≤ 2000, `pre-line`),
`continues` (boolean). `content` already has these; add them to `faq` (`normalizeFaq`) and to every new
block. All empty means no head. Build it once as `PageBlocks/Section.vue`: the `200px | 1fr` grid, the
sticky label, head, then a slot. `continues` keeps the band, number column and background of the section
above, with no top border or padding.

`Body.vue` alternates `t-bg` / `t-bg-alt` per **section** (a continuing block inherits), as
`narrativeSections` does, not per array index. Numbers are never auto-assigned: only what is typed shows.

Per theme, for all blocks: **classic** serif headings, tracked accent eyebrows, hairlines, square cards
(2–3 px), square outline buttons. **modern** sans headings, the section number hidden (the category stays
as an eyebrow), `--radius` rounded cards with a soft shadow. **luxury** as classic with its brass accent
and the display face. All of it through `--theme-*` tokens, `landing-*` and `t-*` classes: no per-theme
branches in templates except hiding the number in modern.

### 2.2 Normalizing

In `core/shared/pages/blocks.ts`, add `banner`, `option_cards`, `info_cards`, `compare` to
`WRITTEN_PAGE_BLOCK_TYPES` (so public pages may hold them). Same rules as the existing normalizers: strings
trimmed and cut to length, lists cut to their maximum, empty items dropped, bad enum values fall to the
default, never throw. A block with no items is kept (the editor saves it half-made) and draws nothing.

**Links** (new, shared): `{ label ≤ 60, url ≤ 500 }`. `url` must be `https:`, `http:`, `mailto:`, `tel:`
or a same-site path starting with a single `/` (no `//`, backslash, whitespace or control characters).
Anything else drops the link. Write it as one pure `normalizeLinks(raw, max)` in
`core/shared/utils/landing.ts`. External links open in a new tab with `rel="noopener noreferrer"`.
Also add `links` (≤ 6) to the `content` block: the legacy pages link to apps, city pages and vendors, and
bodies are plain text.

**Images** are `{ file, alt ≤ 120, fit: cover|contain }`. **`pageBlockFileIds` must include every new image
field**, or the file rule serves them to no one.

### 2.3 `banner`

Why: the welcome page opens on a full-bleed photo with an eyebrow, title and italic line.

Fields: `eyebrow` (≤ 60), `tagline` (≤ 120). It has no title or image of its own: it draws the page's
`title` over the page's `cover` (one image, still the share card). Only the **first** block counts; later
ones are dropped. With a banner, `ThemedPage` omits its default title and cover header; the banner
carries the page's `intro` under the tagline and the way back to the community's site (its name, top
left). The strip under it draws only for an editor's Edit page and draft mark, a page's audience, or a
member's Back to dashboard (2026-12-18: it was a band holding one centred line). With no cover, it is a
tall type-only header on `t-bg-alt`.
Height `min(60vh, 560px)`, a dark scrim that deepens toward the words, white text. classic/luxury:
tracked eyebrow, uppercase serif title, short accent rule, italic tagline, centred. modern: left-aligned
and set low on the photo with the dark coming up from below, sans, no rule.

### 2.4 `info_cards`

Why: the welcome page's rooms, access code, app instructions, rules and WiFi cards.

Fields: section head; `columns` 1–3 (default 1); `items` ≤ 16 of
`{ label? ≤ 40, title? ≤ 80, text? ≤ 1000, value? ≤ 24, links ≤ 4 }`. An item needs a title, text or value.
`value` draws large in the heading face with an accent left rule ("2501#"). `label` is a small tracked
accent eyebrow. One column on phones. Every look: flat hairline card, square corners.

### 2.5 `option_cards`

Why: every vote page and the three-system comparison.

Fields: section head; `columns` 1–3 (default 2); `options` ≤ 9 of
`{ eyebrow? ≤ 30, title ≤ 80 (required), text? ≤ 600, chips ≤ 8 × ≤ 40, images ≤ 2, links ≤ 3, selected: boolean }`;
`vote?: { email, subject ≤ 120, deadline: ISO datetime or null, closed: boolean, note ≤ 300 }`.

- `vote` is dropped unless `email` is a valid single address (no `,`, `?`, `&` or spaces).
- Open vote: each card ends in a full-width "Vote for <title>" button,
  `mailto:<email>?subject=<encodeURIComponent("<subject>: <title>")>`. Above the grid: `note` and
  "Voting closes <date, time>".
- Closed (`closed`, or now past `deadline`): no buttons; "Voting closed <date>" (or "Voting is closed").
- Nothing is recorded or sent by the app. The editor says so: "Votes arrive in this inbox and are not
  counted here. For a counted vote use a Decision."
- `selected` shows a "Chosen" badge and an accent border.
- Two images sit side by side (`aspect-[3/4]`), one spans (`aspect-[4/3]`). `columns: 1` lays image left
  and details right from `lg`. Chips: outlined, tracked uppercase. Buttons align at the card foot.
  Square in every look (`landing-btn`).

### 2.6 `compare`

Why: access-control's requirements table and cost totals. Cards lose the side-by-side reading. This also
replaces the legacy chart: the figures go in rows, with no chart block.

Fields: section head; `columns` 2–4 headings (≤ 40); `rows` ≤ 20 of
`{ label ≤ 80, cells: [{ text ≤ 60, tone: none|good|warn|bad }] }`, cells padded or cut to the column count;
`footnote` ≤ 300. A real `<table>` with row headers, inside its own horizontal scroller with a sticky first
column (the page never scrolls sideways at 375). Tone is a tinted chip **plus** the text, never colour alone. The
tints are the page's own (`--page-tone-good|warn|bad`, landing.css): the app's success and warning
colours are not defined on a public site, which left them invisible until 2026-12-18.

### 2.7 Not built

Charts, tables inside body text, inline rich text, forms, lightbox, sticky vote bar, a unit picker for votes.

## 3. The 10 pages (for M3g)

All stay `members`, `draft`. Words come from `~/Sites/1033/1033/pages/<name>.vue`; originals at
`https://www.1033lenox.com/<name>`. Image ids are in `docs/spec-1033-final-migration.md` §1.2 and §5 and are
already page files. Number sections 01, 02… as the legacy page does; keep legacy URLs as `links`. Never add
the elevator consultant's cc. Where a legacy page shows a deadline, set `vote.deadline`; where it shows
none, set `vote.closed: true` unless the operator says the vote is open (question 2).

| Page | Blocks in order |
|---|---|
| `welcome` | `banner` (eyebrow "Miami Beach · Flamingo Park", tagline "The Smart Life in South Beach"; cover = `48693e40…`); intro = the welcome paragraphs; `info_cards` 01 First floor "Building Amenities" (Room 104–101); `info_cards` 02 Amenities "Laundry Room" (value card: access code; "Wash Connect App" card with 3 links; usage guidelines card); `info_cards` 03 "Trash & Recycling" (3 cards, city link); `content` image-below 04 Parking "Garage & Parking" (rules as lines, image `81a4cf9a…`, link "View full parking map"), followed by `space_map` if the community has a parking map; `info_cards` 05 "Zone 2 Resident Parking" (links); `info_cards` 06 "Rules & Regulations" (Unit usage, Pets, Balcony, Rentals, Bikes: replaces the FAQ); `content` text-image 07 "Swiftlane Access Control" (image `6f5f0c1f…`, guide link); `info_cards` 08 "Getting Connected" (WiFi, WhatsApp, You're in the System, Stay in Touch). Take the real numbers and labels from `sectionNum` in the source, skipping the dropped personal section |
| `volunteer` | `info_cards` 2 columns, one per form category; `content` full-width with the Requests line and link `/<community slug>/requests` (check the route) |
| `budget-surplus-2024` | `option_cards` 3 columns, eyebrows "Option 1–3", the 75% note as Reserves `text`, `vote` |
| `storage-lockers` | intro; `content` gallery 01 "Before" (6 photos, captions); `content` features cards 02 "Why the room needs a system" (8), `continues` if the legacy page has the photos under the same heading (then the heading goes on the gallery); `content` stats 03 "The proposal" (units, locker size, cu ft, cost); `content` image-grid `continues` (`fc12d1b5…`, `b2a911c2…`); `info_cards` 3 columns 04 "Layout options"; `option_cards` 2 columns 05 "Vote" (YES, NO, no images, `vote` with the 28 Sep 2026 11:59 PM EDT deadline) |
| `paint-railings` | `content` full-width result announcement (as the source words it); `option_cards` 1 column, the six published renderings in sort order, chips = building / railing / gate colour and extra cost, Option 1 `selected`, `vote.closed` |
| `door-numbers` | `option_cards` 2 columns (Top Justified, Vertically Stacked), `vote` |
| `doorbell-cameras` | `option_cards` 2 columns (Blink, Nest) with shop links, `vote` |
| `elevator-interiors` | `option_cards` 3 columns, "Option 1–3", the legacy chips, 2 images each, the three-step instructions as `vote.note`, deadline 7 Aug 2025 11:59 PM EDT |
| `exterior-floor-colors` | cover = `d5ceaa72…`; `option_cards` 2 columns (Bluestone, Dark Slate), `vote` |
| `access-control` | `option_cards` 3 columns (UniFi, Swiftlane, Amazon Key; 2 images, website link, no vote); `content` 01 "Executive Summary"; `compare` 02 "Requirements Compliance"; `compare` 03 "Cost Breakdown" (rows 1, 3, 5 years); `content` features 04–06 UniFi, Swiftlane, Amazon Key; `content` "Budget choice"; `content` stats "Monthly savings"; `content` "Amazon Key security concerns"; `content` "Recommendation & next steps"; `compare` "Detailed feature comparison"; `documents` for the four proposal PDFs (question 3) |

**How M3g writes:** `scripts/lib/migrate-1033-pages.ts` only creates. Add an explicit rework mode: match by
`(organization, slug)`, update `blocks`, `intro`, `cover` **only while `status` is `draft`**, `--dry` first,
run the body through `checkPageBody`, and fail if the normalizer drops anything or if an image the page had
before is no longer named (list intended ones). **Done:** each page side by side with its original at 375
and 1440.

## 4. Build order (M3f)

Run only the tests for what changed after each step; full suite and `pnpm typecheck` once at the end.

1. **Themed rendering.** `app/pages/[slug]/p/[page].vue`, `PageBlocks/ThemedPage.vue` (from
   `PublicPage.vue`), delete `app/components/pages/CommunityPageViewPage.vue`, `PageBlocks/Unavailable.vue`
   if needed. Update `docs/spec-pages.md` "Pages › Viewer" and Decided 6. No schema change.
2. **Pure rules.** `core/shared/pages/blocks.ts` (types, normalizers, `pageBlockFileIds`),
   `core/shared/utils/landing.ts` (`normalizeLinks`, `content.links`). Tests in
   `tests/shared/page-blocks.test.ts`: every limit; link schemes (`javascript:`, `data:`, `//host` refused);
   vote email refused with header characters; `banner` only first; cells padded; file ids from option
   images; new types survive a public page and `writtenBlocksOnly`. Extend `tests/server/page-files.test.ts`
   (an option image is served only to who may open the page) and `tests/server/public-pages.test.ts`.
3. **Renderers.** `PageBlocks/{Section,Banner,InfoCards,OptionCards,Compare}.vue`, `PageBlocks/Body.vue`
   (the new kinds in its `Drawn` filter, `continues`, section alternation), a check that
   `core/server/utils/page-blocks.ts` (`resolvePageBlocks`, `previewPageBlocks`) passes written blocks through, `Org/Landing/LandingContentSection.vue` (links) and
   `LandingFAQ.vue` (head). The landing must look unchanged. The closed-vote rule is a pure function
   (`voteState(vote, now)`) with its own test.
4. **Editor.** `app/components/pages/CommunityPageEditorPage.vue` (palette and adder),
   `app/components/PageBuilder/{BlockCard,Preview}.vue`, one editor each
   (`PageBuilder/{Banner,InfoCards,OptionCards,Compare}Editor.vue`) with a shared section-head and link-list
   field, labels in `core/shared/pages/labels.ts`, `LandingBuilder/ContentEditor.vue` (links; section head
   fields if not already editable). Image fields use the page uploader and `LandingBuilder/ImageField.vue`.
   Follow `docs/ux-standards.md`. No file under `app/components/ui` changes.
5. **Kit, seed, check.** In `app/pages/ui-kit.vue` add a "Page blocks" section: each new block with sample
   data, open and closed vote, with a theme switch scoped to that section. Add one of each to the demo
   "About the building" page in `core/shared/demo/pages.ts` (update `tests/shared/demo-pages.test.ts`).
   Walk one page in classic, modern and luxury, light and dark, at 375 and 1440.

**If budget runs short:** steps 1–3 and 5 unblock M3g (it writes JSON by script); step 4 can follow, but the
editor must then show a new block as "edit not yet available" and keep it intact on save.

## 5. Open questions

**Decided 2026-12-08 by the conductor:** every recommendation below is taken.

1. **Members' pages lose the app dock.** Recommend yes: header link back to the dashboard (§1). A dock on a
   themed page mixes two looks.
2. **Are any 1033 votes still open?** Recommend treating all as closed.
3. **The four access-control PDFs.** Recommend uploading them to an "Access control" document folder and
   using a `documents` block. That makes them visible to every member, as the page already is.
4. **Should the landing page also get the new blocks?** Recommend later: the landing has its own block list
   and builder.
5. **Counted voting from an option card.** Recommend no: Decisions already does it; email lines are for
   informal preferences.
6. **The legacy pages are public; the rebuilds are members only.** Recommend keeping members only (the
   welcome page shows the laundry code).
