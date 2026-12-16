# Plan — Public site: match 1033lenox.com, a cleaner Modern, and a builder that designs for the admin

> Drafted 2026-12-15 against `main` at `568c36b2`.
> Status: **done** (PS.0 to PS.6, 2026-12-15). How it works now: [spec-public-site.md](spec-public-site.md). Peter settled the six calls in §9 on 2026-12-15, each as recommended.
> Run by a conductor, from `main`, one package per commit, each in a nested session.
> Reference: `~/Sites/1033/1033/pages/index.vue` and `components/AvailableListings.vue`, live at 1033lenox.com.
> Ours: `/1033-lenox` (classic, light, gold palette), drawn by `app/components/Org/Landing/`.

---

## 0. What it is

Three things, in this order:

1. **Match.** The 1033 Lenox public site in HOA Connect follows the reference section for section, but
   the lists in 04, 05 and 06 and the for-sale section are drawn differently. Close those gaps, style for style.
2. **A cleaner Modern.** The same sections in the Modern look: one white ground instead of alternating
   bands, and titles and subtitles set uppercase and tracked out.
3. **Design by default.** HOA admins are not designers. The builder stops asking them design questions
   (layout, list style, columns, numbers, bands) and asks what they want to say. HOA Connect picks the
   layout. Everything they arrange, they drag.

Nothing here needs a Directus schema change: the whole landing config is one JSON value on
`block_settings.landing`.

## 1. What was measured

Both sites were opened side by side on 2026-12-15 and the live config read from `/api/hoa/find?slug=1033-lenox`.

| Section | Reference | Ours today | Cause |
|---|---|---|---|
| Band rhythm | Intro sits on the tinted band, so 01 is plain, 02 tinted, and so on | Intro is plain, so every numbered section is on the opposite band | `narrativeSections` starts the alternation on plain |
| 03 Design | Five icon points in two columns, the last one spanning both | Five lines typed into the body with a "•" character; no icons | Data: `features` is empty, bullets live in `body` |
| 04 All New | Title, then the subtitle under it, the body, four icon tiles, then a white panel headed "Recent Capital Improvements" holding eleven items in two columns with a hairline under each | Subtitle above the title; the eleven items typed into the body as "•" lines; tiles after them; no panel | No "ruled panel" list style; a section holds one list; the eyebrow always sits above the title |
| 05 Secure | Icon rows with hairlines beside a wide photo, top-aligned with the title; tagline has no rule above it | Rows match. The photo is cropped tall (3/4) and centred against the list; tagline carries a top rule | `text-image` fixes `lg:aspect-[3/4]` and `items-center` |
| 06 Smart Investment | Dot bullets in a narrow column (`max-w-2xl`), 16px, the rule under them the same width | Bullets match in kind; the column and rule run full width, rows are tighter (15px) | No measure on a list-only section |
| For sale | Numbered section "10 Availability": title "Available Units", a line of body, three compact white cards (ringed icon, name, one-line description, "View listings →" on hover), an italic tagline. Sits after the FAQ | Centred "For Sale & Rent" with large photo cards showing an empty grey placeholder and a "For Sale" pill. Sits after Contact | `LandingListings` has one card and its own centred header; a listing has no description or icon; the block takes no number, title, body or tagline |
| Ending | A full-width photo strip, then a dark photographic closing ("This Isn't Condo Living…", address, Submit Inquiry) | "Get in Touch" with a map | No closing look for the contact block (call 1, §9) |
| Icons | n/a | 1033's icons are stored as `i-heroicons-*`; the editor only knows lucide names | Data |

Two more things found on the way:

- **The seed is behind the site.** `scripts/seed-1033-landing.ts` still writes bullets into bodies, no
  feature lists, no gold palette and no listings. Run today it would undo work already on the site. It
  is brought up to date in PS.3 before anything runs it.
- **The same components draw community pages.** `LandingContentSection` and `LandingBuilderContentEditor`
  are shared with Pages (`docs/spec-pages.md`), so every change below reaches pages too. That is wanted,
  and PS.6 walks one page.

## 2. The model changes

All in `core/shared/utils/landing.ts`, all read through `normalizeLandingConfig` so an older config still loads.

| Change | Shape | Why |
|---|---|---|
| A section holds several lists | `lists: LandingList[]`, each `{ look, heading?, items, columns? }`. The old `features`, `feature_style`, `feature_columns` are read into `lists[0]` when `lists` is absent; on save they mirror `lists[0]`, because the deployed site reads the same Directus until the next push. `lists` wins when both are there | 04 needs tiles and a panel under one heading |
| A fifth list look, **ruled** | `look: "ruled"`: a white panel, an optional tracked heading, items in columns with a hairline under each | 04's "Recent Capital Improvements" |
| Columns are worked out | `columns` becomes optional. Absent, `listColumns(look, items, layout)` decides (rules in §4) | The admin never picks a column count |
| Subtitle placement is a rule | A section with a label (number or category) draws its eyebrow under the title as a subtitle; one without draws it above | 04 against the gallery heading; no new field |
| Listings join the narrative | The `listings` block may carry `category`, `title`, `body`, `tagline`, as `faq` already carries a title. `listings` and `faq` are added to the numbered sequence | "10 Availability" |
| A listing can be a link | `LandingListing` gains `description?` and `icon?` | Zillow, Redfin, Trulia cards |
| Numbers come from order | `number_label` stops being written; the sequence is the order on the canvas. A stored value is still honoured | Dragging a section renumbers the page |
| Bands start tinted | The first banded section takes the tinted band | Matches the reference; no live orgs, so no site to protect |

## 3. The looks

Type roles move out of per-component utility strings and into named classes in
`core/app/assets/css/landing.css`, so a look is decided in one place:
`.landing-title`, `.landing-subtitle`, `.landing-tagline`, `.landing-panel`, `.landing-tile`,
`.landing-listing`. Components keep layout utilities only.

**Classic and Luxury** stay as the reference draws them: Bodoni titles in sentence case, tinted bands,
italic serif taglines, numbers in the side column.

**Modern** becomes:

| Role | Modern (as built, PS.4) |
|---|---|
| Ground | One ground for every section: `#ffffff`, or `#121417` in dark (`--theme-bg-secondary` equals `--theme-bg-primary`). Sections part with a hairline (`#e2e5e9`; gold `#e5e0d8`; dark `#2d3239`) and space, never a tint |
| Panels, tiles, cards, callouts | The ground itself inside a hairline, 8px corners, no shadow at rest, where classic uses a grey fill |
| Title | Proxima, uppercase, weight 400, tracked 0.16em, `clamp(1.5rem, 3.4vw, 2.25rem)` on 1.3, lines balanced. 24px at 390, 36px at 1440 |
| Page title (`h1`, community pages) | The same, tracked 0.14em, `clamp(1.75rem, 4.4vw, 3rem)` on 1.2 |
| Subtitle, eyebrow, category label | Uppercase, 11px on 1.6, tracked 0.28em, muted ink instead of the accent |
| Tagline | Not italic. Uppercase, 12px on 1.8, tracked 0.18em, secondary ink, over the same hairline |
| Numbers | Hidden; the category stays as the label |
| Small ink | Muted and accent-as-text are darkened to pass AA on the ground: muted `#6b6e78` (gold `#707070`, dark `#868e96`), accent text `#0079a6` (gold `#7d6849`) |
| Filled button | Dark ink `#121417` on the accent; white on cyan or gold was about 2:1 |

## 4. The builder: what the admin is asked, and what HOA Connect decides

| Today the admin picks | After |
|---|---|
| Layout from a select of five names | A **kind of section** from a palette of drawn thumbnails: Story (words beside a photo), Photos, Highlights, Checklist, Facts panel, Spaces, Numbers, Photo strip, For sale, Questions, Closing |
| List style from a select | A row of five small drawn swatches under the list; the kind of section presets it |
| Columns 1 to 4 | Nothing. Worked out (below) |
| Number and Category fields | A single **Label** field. The number follows the order |
| "Full width", "Continue the section above" checkboxes | Full width goes; the intro kind implies it. Continuing becomes a link control between two cards on the canvas |
| Icon typed as `lucide:name` | A searchable icon grid, with three suggestions read from the item's words ("camera", "roof", "parking") |
| Features added one at a time, moved with up and down arrows | Drag to reorder. Paste several lines and each becomes an item |
| Bullets typed into the body | The editor notices lines starting with "•", "-" or "*" and offers **Turn these lines into a list** |
| Images added one at a time, caption and "contain" checkbox | Drop files on the section; drag to reorder; the frame shape follows the kind of section |
| Listings: type, title, URL, price, image | Paste a URL. A known portal (Zillow, Redfin, Trulia, Realtor.com, Apartments.com, StreetEasy) fills the name, description and icon. A photo or price turns that card into a unit card |
| Palette opens as a dialog and appends at the end | Add from a **+** between any two cards, so a section lands where it is wanted |

**Column rules** (`listColumns`), tested as a pure function:

- Beside a photo: one column.
- Tiles: as many as there are, up to four.
- Cards: two.
- Icon rows: two, and an odd last item spans both when it is the longest.
- Dots and ruled: one column up to six items, two above.

**Card rule for listings:** if no listing has a photo or a price, draw the compact link cards of the
reference; otherwise draw unit cards, and a listing without a photo gets the compact card's ringed icon
instead of an empty grey frame.

A collapsed **Fine tune** group keeps the overrides (columns, a fixed number, image fit) for the rare
case. It is closed by default (call 5, §9).

The AI draft (`AiWizard.vue`, `landing-ai`) writes the new shape: lists as lists, never "•" lines in a body.

## 5. 1033's own content

After PS.2, in `scripts/seed-1033-landing.ts` (brought level with the live site first, then run with `--dry` and read before it writes):

- 03: the five points move from the body to an icon list, last one wide.
- 04: subtitle and body as the reference; tiles; a ruled panel "Recent Capital Improvements" with the eleven items.
- 05, 06, 07: unchanged in content; they pick up the new drawing.
- Icons renamed to lucide.
- Listings: label "Availability", title "Available Units", the body line and tagline from the reference; the three portals with their descriptions; moved above Contact.
- The seed never emails anyone and this plan adds no send.

## 6. Packages

One commit each, on a branch cut from `main`, merged to local `main` when its checks pass. No push.

| # | Package | Done when |
|---|---|---|
| PS.0 | **Baseline.** Screenshots of every section of both sites at 1440 and 390 wide, saved under `docs/notes/public-site-match/`; the table in §1 corrected against them | Both sets exist and §1 agrees with them |
| PS.1 | **Model.** §2 in `landing.ts`, with `listColumns` and the listing card rule as pure functions. `tests/shared/landing.test.ts` and `landing-ai.test.ts` cover the old shape loading, the new shape round-tripping, numbering, bands and columns | Tests pass; an untouched org's site draws as before apart from the band flip |
| PS.2 | **Classic drawing.** Named type classes; several lists in a section; the ruled panel; subtitle rule; `text-image` photo wide and top-aligned; narrow measure for a list-only section; listings in the narrative shell with both cards | Sections 03 to 06 and listings overlay the PS.0 reference shots at 1440 and 390 |
| PS.3 | **1033 content.** §5 | `/1033-lenox` matches the reference from the intro to the listings, section for section |
| PS.4 | **Modern.** §3, set against 1033's content with the look switched to Modern in the preview only; light and dark | Peter has looked at it; §3's table holds the final values |
| PS.5 | **Builder.** §4. Splits naturally in two commits: the editor (kinds, swatches, label, paste, drag, icon grid, drop images, listings by URL) and the canvas (+ between cards, link control, thumbnails) | A new section of each kind can be added, filled and reordered without touching a select, and 04 can be rebuilt from an empty section in the builder |
| PS.6 | **Closing and the walk.** The closing look if call 1 says yes. Then a full walk: classic, luxury, modern; light and dark; 1440 and 390; reduced motion; one community page. Full test suite and typecheck once, here. `docs/spec-public-site.md` written from what was built | The walk is clean and the spec is in |

Per package: the checks for the routes it touches only. The full suite runs once, in PS.6.

## 7. What it does not do

- No new block types for the hero, the widget row or the nav.
- No per-section colour, font or spacing controls. That is the point.
- No change to how themes are chosen for the workspace.
- No copy of 1033's bespoke GSAP timings beyond the shared reveal already in place.

## 8. Risks

| Risk | Answer |
|---|---|
| The band flip changes every classic site | No live orgs. It is the reference's rhythm, so it is the right default |
| Moving type into named classes shifts something unnoticed | PS.0's screenshots are the check, for classic and luxury both |
| Unlayered rules in `landing.css` beat Tailwind utilities (it has happened twice) | New classes own their property outright; no utility is asked to override one |
| Pages share the section component | Walked in PS.6; modern pages currently set banner titles to sentence case, which call 6 settles |
| Auto columns pick badly for unusual content | Fine tune override; rules are one tested function, easy to adjust |

## 9. Calls (settled 2026-12-15, each as recommended)

| # | Call | Recommendation |
|---|---|---|
| 1 | Is the reference's ending (photo strip, dark photographic closing with Submit Inquiry) in scope? | Yes, as a second look for the Contact block, "Closing". The map version stays the default |
| 2 | In Modern, do section numbers stay hidden? | Yes. The label alone is cleaner on white |
| 3 | In Modern, how far does uppercase go? | Titles, subtitles, labels and taglines. Body copy, list items and FAQ questions stay sentence case. The hero tagline goes uppercase too |
| 4 | Does white on white mean one ground in Modern dark as well? | Yes |
| 5 | Keep the manual overrides at all? | Yes, in a closed Fine tune group, for every admin |
| 6 | Do Modern community pages take the uppercase titles too? | Yes, so a site and its pages read as one |

Worth weighing for income, not built here: the designed looks are a natural thing to tier later (Classic
free, Modern and Luxury on a paid plan), since the builder now makes each look a one-click change.


## 10. Progress

| # | Commit | Notes |
|---|---|---|
| PS.0 | `c722b579` | Baseline as measurements, not screenshots (the browser tools could not save files): `docs/notes/public-site-match/measurements.md`, 1440 wide only. Adds three gaps §1 lacks: body 17px grey against 16px #454545, h2 `-0.48px` tracking, and 05's text column is only ~216px beside a ~860px photo. |
| PS.1 | `c722b579` (swept into a meetings commit) and the one after | Model in `landing.ts` and `landing/ai.ts`: `LandingList`, `lists` with legacy load and mirror, `listColumns`, listing card rule, `listings` and `faq` numbered and banded. An unlabelled intro draws and uses up no number. |
| PS.2 | `cf8e5609` (A), `ec482c0e` (B) | A: named type classes in `landing.css`; subtitle under the title; list-only measure. B: several lists, the `ruled` panel (`.landing-ruled`), columns worked out, numbers from `narrativeSections`, FAQ (classic, luxury) and listings in the numbered shell (`PageBlocks/Section.vue`, shared with pages), compact and unit cards. Classic titles have no tracking. 05's narrow text in the reference is an accident of `1fr 1fr`: the 16:9 photo stretches to the row's height and pushes its column past the container. Ours gives the list a third, never under 17rem. Body copy stays 17px: the reference's markup sets it so, and PS.0's 16px in 03 was the list. Modern keeps its centred FAQ head until PS.4. |
| PS.3 | `5a030aff` | 1033's config lives in `scripts/data/1033-landing.json`; the seed's `--landing` writes only that, after a backup to `logs/`. 03 and 04 hold real lists, icons are lucide, listings sit after the FAQ. Stored numbers stay until the next push, because the deployed site draws only those |
| PS.4 | `9d99966c` | Modern as in §3, for the landing and community pages, keyed on the nearest theme class in `landing.css`. The FAQ now uses the numbered shell in every style. New `.landing-label` (category) and `.page-label` (card labels). Contrast measured on every text node over a solid ground: light and dark, gold and default, 4.5:1 or better except Mapbox's own attribution on the dark map. Community pages were checked through `/ui-kit`'s sample blocks, not a stored page. Classic and luxury filled buttons still set white on the accent |
| PS.5 | `2d9129b7`, `43bf628a` | The controls, then the editor and canvas. Twelve kinds (§4's eleven plus "Opening words", which carries the old full width), one Label, lists with drawn looks, photos dropped on a card, listings from a pasted link, a + between any two cards and at both ends, Join between two cards. The editor writes `lists` only; the preview and the save both normalize, so the older fields stay in step. Numbers that only repeat their place are dropped when the order changes; after a reload a pinned number equal to its place can't be told apart and is dropped too. Joined sections move together. Community pages share it, and keep a Number by hand in Fine tune because pages aren't numbered by order. Walked on a local page with 1033's data, not in the signed-in builder |
| PS.6a | this commit | The Closing look (`look` on the contact block), drawn by `LandingClosing.vue` over `LandingPhotoStrip.vue`; the editor's two drawn choices; `spec-public-site.md`. 1033's JSON has the reference's words, not yet seeded. The reference's closing photo (`77698749…`) is not in the file and our Directus refuses it (403), so the balcony at dusk (`3b5f4340…`) stands in. The photo is an `<img>` at 30%, because the first version, a blended background, drew as near black. Hydration mismatch fixed: the menu drawer teleported to `body`, now `#teleports`. Walk: six looks at 1440 and 390, switched in place and measured (overflow, clipping, contrast), with a few screenshots; the demo community's garage page in Modern. Fixed: small inks in Classic and Luxury are darker than the reference's, to reach 4.5:1; the footer's name follows the look's type; the hero's arrow stops under reduced motion. Left: the section numbers (about 2:1, as the reference), and the app's "Not going ahead" idea badge (3.1:1). Not seen: the new contact editor in the signed-in builder. Directus went silent twice during this step: after 28 new image sizes at once, and again later for about 15 minutes (a 502, then back) after three ordinary page loads from here; cause not known |
| PS.6b | this commit | The last things a non-designer could trip on. A gallery folder is chosen by name and takes over only once one is picked: with none, the section shows nothing. The public photo route lists only the folder saved for a gallery that is shown (an admin's preview may ask for another), never the whole library, Records or Uploads. Everyday words in the Map and area editor, the top of the page, Site settings and the page editor. Opening words is drawn without a photo, and it and Story say when to use each. Undo after removing a section on community pages. Sections move with the arrow keys on their handle. Tiles with a Ruled panel, the controls at 390 wide and the keyboard path checked on a local page with 1033's data, not in the signed-in builder |
