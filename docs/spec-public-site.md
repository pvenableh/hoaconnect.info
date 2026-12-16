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

Three styles, each light and dark, with an optional gold palette. Classic and Luxury use serif titles, tinted
bands and numbers in the side column. Modern is one white (or near-black) ground, hairlines instead of tints,
tracked capitals, and no numbers. Every look has square corners on everything but a whole circle (an icon's
ring, a bullet, the avatar), the inquiry dialog included. The footer is 1033lenox.com's in every look: columns of
two small capital links (Home and the modules the community has on), one contact line, credit, copyright. Every value is in `landing.css`, keyed on the nearest theme class, so a
community page with its own theme gets the same drawing.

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
