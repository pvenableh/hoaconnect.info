# The public site

What a visitor sees at `/<slug>` or on the community's own domain. Why it looks this way is in
`plan-public-site-match.md`; community pages are in `spec-pages.md`. This file is how it works now.

## Where things live

| What | Where |
|---|---|
| The config, its limits and the worked-out rules | `core/shared/utils/landing.ts` (pure, tested in `tests/shared/landing.test.ts`) |
| Stored at | `block_settings.landing`, one JSON per community, always read through `normalizeLandingConfig` |
| The looks | `core/app/assets/css/landing.css`, as named classes. Components keep layout utilities only |
| The page | `app/components/Org/Landing/`, put in order by `LandingBlocks.vue` |
| The numbered section shell | `app/components/PageBlocks/Section.vue`, shared with community pages |
| The builder | `app/components/LandingBuilder/` |
| 1033's own content | `scripts/data/1033-landing.json`, written by `scripts/seed-1033-landing.ts --landing` |

## The sections

- **Content**: label, title, subtitle, words, photos, numbers, up to six lists, a callout, links, a tagline.
  The layout says where the photos go.
- **Lists** have five looks: icon rows, dots, cards, tiles, and `ruled` (a titled panel with lines between items).
- **For sale**, **Questions**: the same numbered shell as content.
- **Photos**: a gallery, from chosen photos or a folder.
- **Location**, **About**, **Board**, **Amenities**: filled from the community's records.
- **Contact** has two looks:
  - `map` (the default; stored as nothing): address, phone, email and the map.
  - `closing`: a moving strip of photos, then a dark band with the block's title, words and one photo, a short
    rule, the address, the inquiry button, and phone and email as quiet links. Without a photo it is a plain
    dark band. It is dark in every theme and mode.

## The looks

Three styles, each light and dark, each wearing one of nine palettes (below). Classic and Luxury use serif titles, tinted
bands and numbers in the side column. Modern is one white (or near-black) ground, hairlines instead of tints,
tracked capitals, and no numbers. Every look has square corners on everything but a whole circle (an icon's
ring, a bullet, the avatar), the inquiry dialog included. Modern's controls are the exception (2026-12-18):
its buttons, the inquiry dialog's fields and buttons, and its feature icons are iOS Liquid Glass, as the
app rail is. They are capsules and glass discs, the filled button is tinted glass with a lit rim, and the
rest are clear glass over the page. Reduce Transparency, Increase Contrast and Solid surfaces draw them
solid. Cards, photos and panels stay square. Every button on a public site, in every look, is set in small
tracked capitals (0.2em). Every value is in `landing.css`, keyed on the nearest theme class, so a community
page with its own theme gets the same drawing.

### Palettes

Decided 2026-12-18 (study: https://claude.ai/artifact/2u11t3YJSANSeKEmvex2ZN). A site's accent is one of
nine palettes, picked in Site settings as drawn swatches with plain names, never a colour picker. Seven are
quiet: Harbour, Ink blue, Brass, Sage, Bordeaux, Clay and Graphite. Each is one hue with a light-page and a
dark-page value, and each passes 4.5:1 as words on every look's page, band and cards, so the accent carries
the small things (eyebrows, numbers, rules, link underlines). Their filled buttons are set in ink: the
page's text colour, with the page's ground as the words. Two are heritage: Cyan (1033lenox.com's blue) and
Warm gold (the reference gold with warm greys). They keep accent-filled buttons with dark ink (`#121417`),
and in Classic and Luxury light their eyebrows and accent words are drawn no lighter than oklch L 0.5. Luxury light's bronze-grey labels are `#7a6549` on public pages (4.7:1 or more on every ground).

A site that has not picked one wears its look's: Classic Harbour, Modern Graphite, Luxury Brass. A stored
`"default"` follows the look when the look changes. `core/shared/landing/palettes.ts` holds the swatches and
`landingPaletteClass(style, palette)`, which every public surface uses to put `landing-palette-<id>` on
`html`. The values are in `landing.css` (PALETTES, BUTTONS IN INK), tested in
`tests/shared/landing-palettes.test.ts`. 1033 Lenox stays on Warm gold.

The app's community colour is a separate setting (Settings, Branding) but starts on the same swatch: until
a community sets its own Branding colour, `useAppearance` uses its site palette's light value.

## Links and the footer

The public site links only to public things. `publicSiteLinks(org, slug, viewer)` in
`core/shared/landing/public-links.ts` (pure, `tests/shared/public-site-links.test.ts`) decides them:

| Link | When |
|---|---|
| Home | Always |
| Board | The landing shows the board (`show_board` not false and the board block on) |
| Each public page | Every entry of `page_menu` (visibility public, nav slot `public_menu`), in order, by title |
| Login | Signed out, last and alone |
| My portal | Signed in and a member, in Login's place |
| Request access | Signed in but not a member, in Login's place, to `/{slug}/request-join` |

The footer is 1033lenox.com's drawing in every look: centered columns of two small capital links, one contact
line, the property-management line, Privacy and Terms, the copyright. It holds no link to a member page. Classic
and Luxury have no menu (2026-12-18): their header is the centered logo with the avatar on the right (the
portal when signed in, the login otherwise), and no notifications bell. The dock (Modern) holds sections, public
pages and one login action, drawn as the app rail (2026-12-18): the same Liquid Glass pill, bare glyphs, names
in a tooltip, the lens under the public page you are on, and the same magnification. It shares the rail's
classes (`core/app/assets/css/rail.css`) and `useRailMagnify`, and keeps its capsule on a square-cornered
site. No surface lists a locked member page (`portalLinks`, `lockHref` and the footer's `member` prop are gone). The footer's
"powered by HOA Connect" credit shows only where the residents section below does not.

## For every resident

HOA Connect's own section above the footer on every public site: the landing (after the last block, a Closing
too) and every public community page. It is not a block: not in the builder's list, not movable, not
removable, no section number, and no admin control over it (an open income idea: hiding it, with the credit,
as a paid option). The builder's preview draws it, so the admin sees the real page.

- **Copy and rules** are in `core/shared/landing/resident-features.ts` (pure,
  `tests/shared/resident-features.test.ts`); it is drawn by `app/components/Org/Landing/LandingResidents.vue`,
  styled by `.landing-residents*` in `landing.css`.
- **Tiles**: an icon, a two or three word name and one plain line, not links, one for each feature the
  community has on, in this order: payments, Finances (`financial_reports`, on at every finance level, so it shows
  unless locked), documents, meetings, requests, rules, polls, directory, projects. Read through
  `orgWithLockedKeys` and `featureIsOn`, so a locked feature never shows. At most eight; **fewer than three on
  and the section is not drawn.** (The plan's "announcements" has no feature key and is not listed.)
- **Assistant callout**: "Ask the HOA" (`ai_ask`, off when `ai` is off or locked) is not a tile but one wide
  tile under the grid: the icon, the name, its line and questions a resident might ask, in quotes. Four
  questions that need the records read together (contractor hours and the elevator, window approval, renting,
  late dues) cross-fade every 4.5 seconds in one cell, so the tile never changes height. The turn waits while
  the tile is off screen, the tab is hidden, or a pointer or focus is on it; under reduced motion the first
  stays, and screen readers hear only the one shown. Outside the cap of eight, so it is never cut; shown only
  where the Assistant is on (2026-12-18).
- **Words**: the label ("For every resident", or the community's own noun), title and line are the same on
  every site, with the name and noun filled in (`residentsCopy`).
- **One button**: Resident login (signed out), Request access (signed in, not a member). A member never sees
  the section (`residentsSectionDraws`). Under the tiles, small: "powered by HOA Connect".
- **Looks**: Classic and Luxury, a tinted band with tiles on the page's ground; Modern, one ground with
  tracked-capital tile names. Square corners; four columns wide, two at phone width. After a Closing (dark in
  every look) it follows on the look's own ground.
- **Contrast**: checked on every text node of the section and the footer in all six looks, with and without
  the gold palette, at 1440 and 390 wide (2026-12-18): all at least 4.5:1. The filled button on gold takes
  dark ink (`#121417`, about 8:1) in every look, as Modern's always has: white on gold was 2.2:1, and Peter
  chose dark ink over a darker gold (2026-12-18), so the gold itself still matches 1033lenox.com. The label inside the section and the footer's current-page link use plain text colors so they
  hold on every ground.
- **Motion**: only the shared scroll-in, which `prefers-reduced-motion` and the still preview switch off.

## What the code decides, not the admin

- **Numbers** follow the order. A section that continues the one above, or has no label, takes none.
- **Tint** alternates over content, for sale and questions. A continuing section keeps the tint above it.
- **Columns**: `listColumns`. One beside a photo; tiles up to four; cards two; icon rows two, where an odd
  last item spans both when it is the longest; dots and ruled one up to six items, then two.
- **Listing cards**: compact link cards, unless any listing has a photo or a price (`listingCardKind`).
- **The strip** draws only when the gallery has photos and no gallery section is already on the page.
- **Links** must pass `isSafeLinkUrl`.

## Rules to keep

- Small text is at least 4.5:1 on its ground; only the section numbers sit lower, as drawn in the reference. The closing photo is drawn at 30% over the dark ground so that
  white words hold even over a white photo.
- Reduced motion stops every animation here. The strip stands still and can be scrolled by hand.
- **Never ask for many new image sizes at once.** Directus makes each size on first request. A burst of 28
  was followed by several minutes with no answer from it, for every site on it (2026-12-15). Use a size the
  site already uses, cap the count, and load near the viewport. The strip takes 12 photos at the gallery's
  `card` size, two at a time.
- Anything teleported goes to `#teleports`, the one target Nuxt renders on the server. The menu drawer went to
  `body` and caused a hydration mismatch on every load.
- Older fields (`features`, `feature_style`, `feature_columns`) are still written beside `lists`, because the
  deployed site reads them.

## Editing it: the builder and its preview

- Adding from **Add section** puts the section above a last Closing; a + between two cards puts it exactly there. The new card opens and comes into view.
- The preview (`/{slug}/admin/site-preview`, in a frame) goes to the open section, and a click on a section in it opens that section's card. Written sections are found by their block id, the built-in ones by a fixed id (`about`, `faq`, `contact`…). It scrolls with `window.scrollTo`, never `scrollIntoView`, which would scroll the builder around it.
- The preview stands still (`landing-still`): no scroll-in and no count-up, or a section added after load would stay invisible.
- A typed list item takes an icon from its own words when the admin leaves the row. One saved without an icon, or set to No icon, is left alone.
- The strip above a Closing draws the gallery's photos. With no Gallery section on the page, the Closing's editor is where they are changed.
- Save stays on screen, and refresh or close asks first while something is unsaved. "Preview as" never changes the site; **Use …** beside it does.
