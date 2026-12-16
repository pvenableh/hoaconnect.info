# PS.0 — measurements, 2026-12-15

Computed in the browser pane at 1440 wide, with `.reveal` / `opacity-0` forced visible.
Reference = https://1033lenox.com (read-only). Ours = local `/1033-lenox` (classic, gold palette).
Screenshots could not be saved by the browser tools, so these numbers stand in. 390 wide was not
measured; both sites collapse the `lg:` grids to one column there. PS.6's walk covers 390.

Common to both: section `padding-top` 128px; container 1152px wide; a `200px 1fr` grid, gap 64px
(left column holds the number, content column is 888px); h2 48px/60px, weight 400, colour #454545.

| | Reference | Ours | Gap |
|---|---|---|---|
| h2 letter-spacing | normal | -0.48px | ours is tighter |
| Eyebrow / subtitle (04) | p after h2, 14px/20px, 2.1px tracking, uppercase, #8b7355, mb 32 | same style but *above* h2 (mb 16) | placement only |
| Body p | 16px/24px #454545 (03), 15px (some), 16px (06) | 17px/27.6px #6c6c6c | ours larger, greyer |
| Tagline | italic 18px/28px #8b7355 | same | none |
| Band colours | tinted rgb(245,243,239), plain rgb(253,252,250); intro (01) tinted | first numbered section tinted; alternates the other way (03 tinted, 04 plain...) | the §2 band flip |

## Per section (reference → ours)

**03 Thoughtfully Designed.** Reference: bg plain; body block 888 wide, then `grid sm:grid-cols-2 gap-6` of 5 icon points (432px columns, 24px gap, items 16px/24px). Ours: bg tinted; five "•" lines in one 17px paragraph (165px tall) and a 2-col grid of two photo cards (432 wide, 324 tall, 24px gap).

**04 All New.** Reference: h2 mb 16, subtitle under it (mb 32), body, 4 tiles `grid-cols-2 md:grid-cols-4 gap-4` (210px square, bg rgb(237,233,227), no radius), then a ruled panel: 2 columns 404px, `gap-x-8 gap-y-2`, 11 items, each 15px/22.5px, padding 8px 0, 1px bottom rule rgb(229,224,216). Ours: tiles identical (210 square, gap 16, same bg); the eleven items are "•" lines in a 17px paragraph (386px tall); no panel.

**05 Secure & Connected.** Reference: grid `md:grid-cols-[1fr_1fr] lg:` with gap 48px; text column 216px wide, photo column 860px (wide photo, top-aligned, ~701px tall); icon rows are a flex column, no gap, each 78px tall, padding 16px 0, 1px rule rgb(229,224,216), 16px text. Tagline has no rule above. Ours: `lg:grid-cols-2`, gap 48, columns 420/420, photo 592 tall (3/4 crop, centred); rows 420 wide, gap-y 24, 57px tall, 15px text; tagline has a top rule.

**06 Smart Investment.** Reference: list-only section, measure 672px (`max-w-2xl`); dot bullets as flex column, gap 16, padding-left 32, each 24px high, 16px text; tagline under, 672 wide. Ours: 888 wide, gap-y 4px, rows 42px tall (padding 10px 0), 16px.

**For sale / 10 Availability.** Reference: numbered section after FAQ, bg tinted, h2 "Available Units" (mb 32), line of body 17px/27.6px #6c6c6c (mb 48), `listings-grid sm:grid-cols-3 gap-6` three cards 280 × 210, ringed 48px circle icon (1px border rgb(229,224,216), fully rounded), italic tagline 18px. Ours: bg white, centred "For Sale & Rent" h2 48px mb 0 over an 11px/1.65px-tracked eyebrow "Available now", grid `lg:grid-cols-3 gap-8` cards 362 × 395, 1px border, 3px radius, white; sits after Contact.

## Corrections to §1

- The "Ours" 03 band is *tinted* and 04 plain, the reverse of the reference, as §1 says; nothing else in the table needed changing.
- Reference 05 text column is only ~216px (not half): the photo takes ~860px. §2/PS.2 should make `text-image` photo-wide when its text is a short list.
- Body size gap (17px grey vs 16px #454545) is not in §1; PS.2 should note it.
- Ours h2 carries `-0.48px` tracking the reference lacks.
