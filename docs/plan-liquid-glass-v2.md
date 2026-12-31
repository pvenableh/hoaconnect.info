# Plan: Liquid Glass v2. One material, three thicknesses, across the workspace

> Drafted 2026-12-18 on `claude/liquid-glass-upgrade-2c9575`, merged into local `main` the same day with the study and the rail prototype. Status: **built, P1 to P12, 2026-12-18; open questions at the end of §4.**
> Study: `docs/liquid-glass-study.html` (artifact https://claude.ai/artifact/YBByYCaekCxwgVDYhfiChq). Prototype: `.lg` in `earnest-ui.css`, `useGlassLight.ts`, on `App/Rail.vue` only.
> Run by a **conductor session** that hands each package to a nested session, one at a time, on local `main`, never pushing. It stops for the P3 schema apply, for any Directus permission change, and before P11 to confirm the main session's public-site work in `landing.css` has landed.
> Models: conductor on **Sonnet 5.5**. P7, P8, P11 and P12 on **Opus 5.5** (design, motion and the public brand). Every other package on **Sonnet 5.5**. Read-only sweeps inside a package go to a **Haiku 5.5** subagent. **No Fable anywhere**, subagents included: name the model on every start.

**Start with:** `You are the conductor for docs/plan-liquid-glass-v2.md. Read §0 to §3 of the plan and run P1 to P12 in order, each in its own nested session, on local main, never pushing.`

---

## 0. Token rules (the conductor enforces these)

1. **Fresh context per package.** Each nested session starts `fresh`, never `fork`. Its brief is three lines: the package id, "read §1, §2 and §P<n> of docs/plan-liquid-glass-v2.md and nothing else of the plan", and the model. The package section lists the files to read; reading beyond them needs a reason.
2. **The conductor reads reports, not code.** It reads each package's final report (at most 15 lines: commit, what changed, departures, what is not verified) and appends two to four lines to §4. It opens a diff only when a report names a departure or a failed check.
3. **Checks sized to the change.** Per package: the tests that cover the touched files, plus `pnpm audit:all` (the commit hook runs it). `pnpm typecheck` and the full suite run once, in P12.
4. **Look with text first.** In the browser pane use `read_page`, `get_page_text` and `javascript_tool` for computed styles. One screenshot per surface per mode, at the end of a package, as proof; none while iterating.
5. **Sweeps go to Haiku.** "List every file that wears `glass-surface`" or "find every `data-tone` consumer" is a Haiku 5.5 `Explore` subagent with a narrow brief, not the package's own reading.
6. **Do not re-derive.** §2 settles the design; §1 holds the numbers. A package that disagrees writes the departure in its report and carries on with the plan's answer, unless it would break a hard rule (§3).
7. **Start the next package while Peter is here.** Over Remote Control a chained start can be refused; if it is, the conductor proposes the next package and ends its turn.

## 1. What exists today (from the study, measured 2026-12-18)

| Finding | Evidence |
|---|---|
| Five glass recipes at once | `.glass`/`.glass-ultra`; `.glass-surface` (its tint gradient is dead: Material V2 sets `background-image: none`); Material V2 bar 70%, menu 82%, sheet 92%, all 20px; `.material-rail` 88%, 24px; `.liquid-glass` 62%, 14px. |
| Three rim recipes | `--glass-rim-shadow`, `--mat-hairline`, `--liquid-rim`. |
| Popovers are opaque | `.glass-surface--strong.chrome-float { background-color: var(--chrome-float) }` in `earnest-ui.css`. |
| Four radius scales | `--r-*`, `--theme-radius-*`, `--card-radius`, `--shape-*`. Dialog 16px with 24px padding, popover 12px, toast 22px, card 18px. |
| Motion | tw-animate fade + zoom-95 on every Reka portal; the rail's lens jumps; only the rail has a press (scale 0.94). `useSlidingThumb` already exists (tests use it). |
| Uploads already pass through sharp | `core/server/utils/image-optimize.ts`, called by `org/storage/upload.post.ts` and the `*-files.ts` utils. |
| The rail needs an org page with apps | `useCalmShell.enabled` needs `nav.appPages`, empty off an org page. The Avery test account showed no rail on any page tried; find a login that does (the demo org, Harborview Lofts, from `.env.test-users`). |

**The material (prototype, `earnest-ui.css`, "Liquid Glass v2").**

| Thickness | Fill light / dark | Blur | Carries | Wears it |
|---|---|---|---|---|
| `.lg--clear` | 30% / 38% | 3px + refraction | glyphs only, adaptive required | controls over photos |
| `.lg` (regular) | 62% / 68% | 10px + refraction | glyphs and primary text | rail, top capsules, segmented thumb |
| `.lg--thick` | 88% / 88% | 24px | primary and secondary text | menus, popovers, selects, combobox, tooltips, toasts, dialogs, sheets, Spotlight |

Worst-case contrast (pure black or white behind, no credit for the blur): primary passes regular at 62% light and 68% dark; secondary needs 80% light and 82% dark; muted needs 93% light and 95% dark. Hence the text mapping in P1.

## 2. Decisions (Peter, 2026-12-18)

1. **The top bar floats.** Search, New and the avatar become regular-glass capsules over a scroll-edge fade; the wordmark sits on the fade. (P8)
2. **Menus and popovers are see-through.** Thick glass at 88%; the opaque elevation step goes. (P5)
3. **Refraction ships where it works.** Chromium bends the edge of regular and clear controls; Safari and Firefox keep the blur. Never on thick glass (it would bend text being read). (P9)
4. **The light moves.** With a mouse over a pane it follows the pointer; otherwise (touch, or the mouse elsewhere) it travels round the rim as the page scrolls, the web's stand-in for the iPhone's tilt. Off under reduced motion and in Simple glass; at rest it is top left. The rim is 1.5px with a faint shade opposite the light, so it shows on white glass, plus a glint inside the pane. "Expensive" meant it looks premium; the cost is a repaint of a ring and a glint on three or four panes, no layout. (Prototyped in `useGlassLight.ts`; on an immersive page, which scrolls an inner element, it rests.)
5. **Photos carry a tone.** A `tone` field on files, measured at upload, so floating controls adapt over photos. The schema change is approved in principle; the conductor still stops for Peter to apply it. (P3, P4)
6. **Tint is the person's switch, and it tints the panes.** On: the person's colour washes every pane (the study's Tint switch) and the swatches appear. Off (the default): neutral glass. The selected lens, focus ring and solid fallback carry the colour either way. Contrast is graded with the tint on.
7. **Content stays solid.** `.ios-card` and every field, table and chart are untouched.
8. **Radii are concentric on one scale.** Sheets and dialogs 32 with 20 padding; menus 24 with 8 padding, items 16; every control a capsule. Inner = outer minus padding.
9. **Each person controls the heavy parts (P2).** In Appearance: **Glass** Full, Simple or Solid, saved per device (Full: blur, moving light, refraction; Simple: blur only, light at rest, no refraction; Solid: today's Solid surfaces, which it replaces). A device the app finds weak (`html.lite`) starts on Solid, as today. **Tint** and **Adapt to photos** are switches saved on the account.

**Not in this plan.**
- **Buttons and inputs in the page.** They keep today's look: soft buttons their quiet pane and top-lit rim (`--glass-rim-shadow`), primary buttons their ink, fields their recessed material and focus ring. No blur on them (clusters of blurred buttons scroll badly) and no moving light. Only controls that float over content (rail, top capsules, toolbars that float) wear `.lg`. If Peter later wants the new edge on soft buttons, it is the static rim only, a follow-up.
- **Buttons stay as they are** (Peter, 2026-12-18): no new edge on soft buttons either.
- **The public site** waits until P11, after the workspace is done and after the main session's public-site work has landed.

## 3. Hard rules (every package)

- Every blur keeps its fallbacks: Reduce Transparency, Increase Contrast, Solid surfaces (`data-a11y-solid`, copied from the media query by the postcss plugin in `core/build`) and `html.lite`. Each package checks its surfaces under all four, by computed style.
- Text reaches 4.5:1, glyphs 3:1, by the worst case in §1. `audit:contrast-pairs` grades it (P1 adds the glass pairs).
- Never edit `app/components/ui`; wrap shadcn in an `App/` component or reach it by its stock `data-slot`.
- `audit:all` green; the css-colors ratchet only goes down. A colour lives in a one-line token.
- Local `main` only, never push or deploy. Never email the 1033 Lenox community; nothing here sends mail, and the P3 backfill must write metadata only.
- Leave `landing.css` alone until P11; the main session owns it until then.

---

## P1. The material, finished, on the rail (Sonnet 5.5)

Read: `core/app/assets/css/earnest-ui.css` (the "Liquid Glass v2" block and the html.lite block), `core/app/assets/css/rail.css`, `app/components/App/Rail.vue`, `core/app/composables/useGlassLight.ts`, `core/app/composables/useSlidingThumb.ts`, `scripts/audit-contrast-pairs.ts`, `tests/components/calm-shell.test.ts`.

- **Text mapping inside glass.** On `.lg` and `.lg--clear`: `--theme-text-secondary` and `--theme-text-muted` resolve to `--theme-text-primary`. On `.lg--thick`: `--theme-text-muted` resolves to `--theme-text-secondary`. (shadcn's `--muted-foreground` follows.)
- **Contrast pairs.** Add the worst-case glass pairs to `audit:contrast-pairs` (each thickness's fill over black and over white, with and without the strongest swatch's tint, against the roles it may carry), so a later fill or tint change fails the gate.
- **Solid surfaces.** Confirm the `.lg` media-query fallback reaches `html[data-a11y-solid]` (computed style with the attribute set). If the plugin does not copy it, write the selector by hand beside it.
- **The rail.** The lens slides between apps with `useSlidingThumb` and stretches on the way (the study's 520ms spring); `.lg` controls get the press: `scale: 1.08` and `brightness(1.12)` on the house spring, none under reduced motion.
- **Adaptive classes.** `.lg--over-dark` and `.lg--over-light` (the dark material in light mode and the reverse), ready for P4.
- Walk: the rail on an org page, light and dark, the four fallbacks.

## P2. Glass settings (Sonnet 5.5, needs P1)

Read: `app/components/App/AppearanceSettings.vue`, `core/app/composables/{useAppearance,useSolidSurfaces}.ts`, `core/shared/a11y/solid-surfaces.ts`, `core/shared/nav/app-prefs.ts`, `core/app/plugins/lite.client.ts`, `core/shared/motion/lite.ts`, the head prepaint script that stamps the solid attribute (a Haiku sweep finds it).

- **Glass: Full, Simple, Solid.** One per-device setting (localStorage, stamped on `<html>` before first paint as `data-glass="full|simple|solid"`), replacing the Solid surfaces switch: Solid sets the existing `data-a11y-solid` attribute, so every fallback keeps working. A stored Solid surfaces "on" reads as Solid. Default: Full, or Solid where `isLiteDevice()` says so; the person's choice wins over `html.lite` either way.
- **Simple** in CSS: `html[data-glass='simple']` keeps the blur and drops the glint, the moving light (useGlassLight checks it) and refraction (P9 checks it).
- **Tint:** change the existing switch's meaning to "tint the panes" (decision 6): `.lg` gets the tint gradient from `--app-accent-*` times `--glass-tint`; default Off (`DEFAULT_TINT_ON = false`; no live communities, so no migration). The swatches stay.
- **Adapt to photos:** a switch saved with the app prefs (`adapt?: boolean`, default true), written to `<html>` as `data-adapt="off"` when off; P4 reads it.
- The panel: Appearance (Light, Dark, Auto), Tint and its swatches, Adapt to photos, Glass as a three-way control with one line under it naming what the current choice does. Tests: prefs round-trip, the prepaint stamp, the old Solid key read as Solid.

## P3. Photo tone: schema, upload, backfill (Sonnet 5.5)

Read: `core/server/utils/image-optimize.ts`, `core/server/api/org/storage/upload.post.ts`, one `*-files.ts` util (`project-files.ts`), `scripts/add-ai-access-fields.ts` (the pattern), the permissions setup script's handling of `directus_files`.

- `scripts/add-file-tone-field.ts`: `directus_files.tone`, string, choices `light` and `dark`, nullable, readable wherever the file is. **Conductor stops for Peter to apply it**, then runs `pnpm snapshot:layout`, then re-checks the field exists (a relation PATCH has dropped a foreign key before; this is a plain field, but check).
- `imageTone(buffer)` in `image-optimize.ts`: sharp `stats()` on a 64px thumbnail, relative luminance of the mean of the top and bottom thirds (where floating controls sit); dark below 0.4. Written on upload by every path that calls the optimizer.
- `scripts/backfill-file-tone.ts`: dry run by default, `--write` to apply; images only; writes `tone` and nothing else; no hooks, flows or mail fire on a metadata update (check the instance's flows on `directus_files` first and say so in the report).
- Tests for `imageTone` on a dark and a light fixture.

## P4. Adaptive controls (Sonnet 5.5, needs P1 and P3)

Read: `core/app/composables/useGlassLight.ts`, `app/components/App/Rail.vue`, and the photo components a Haiku sweep finds (workspace images that can scroll under the rail or the top bar: announcement images, project and space covers, the feed).

- Photo components render `data-tone` from the file's `tone` (add `tone` to their field lists).
- `useGlassTone(el)`: on scroll (passive, one read per frame) and resize, find the `[data-tone]` element under the control's centre and set `.lg--over-dark` or `.lg--over-light`. Off under Reduce Transparency, Solid glass, `html.lite` and `data-adapt="off"` (the person's switch, P2).
- On the rail and, after P8, the top capsules.

## P5. Menus, popovers, selects, tooltips, toasts (Sonnet 5.5, needs P1)

Read: `app/components/App/{PopoverContent,DropdownMenuContent,DropdownMenuSubContent,SelectContent,Combobox,TooltipContent}.vue`, the toast and `.chrome-float` rules in `earnest-ui.css`.

- Each wears `.lg .lg--thick`, radius 24, padding 8, items radius 16. Delete the `.glass-surface--strong.chrome-float` opacity rule. Toasts: thick, capsule when one line, 24 when two.
- Reka writes inline `outline: none` on poppers; the Increase Contrast outline keeps `!important` as today.
- Walk: open each over a photo and over the page, light and dark, the four fallbacks; contrast of a menu's secondary line by computed colour.

## P6. Dialogs and sheets (Sonnet 5.5, needs P1)

Read: `app/components/App/{DialogContent,SheetContent,BottomSheet,ConfirmDialog,UpdatePrompt}.vue`, the overlay rules in `earnest-ui.css`, and the auth forms that wear `glass-surface` (`app/components/Auth/*Form.vue`).

- Thick glass, radius 32, padding 20; bottom sheet keeps its square bottom edge. The overlay loses its blur and becomes a plain dim (light 30%, dark 55%), as BottomSheet's receding scrim already is.
- Auth cards: thick glass at 32.

## P7. Motion (Opus 5.5, needs P5 and P6)

Read: the P5 and P6 components, `variables.css` (motion scale and `--spring`), `useSlidingThumb.ts`.

- `useGlassMorph`: a popper grows out of its trigger (Reka publishes `--reka-*-content-transform-origin`; measure the trigger rect for the start shape) and shrinks back into it on close, on the house spring; replaces tw-animate's zoom for the P5 components. The trigger fades while the menu is out, as in the study.
- Dialogs rise 40px and scale from 0.9 on the spring.
- `AppTabLine` and segmented controls use the sliding lens from P1.
- All of it off under reduced motion; no animated `box-shadow`, `filter` or layout properties.

## P8. The floating top bar (Opus 5.5, needs P1, P4, P7)

Read: `app/components/App/Nav.vue`, `core/app/composables/useChromeHeight.ts`, `app/layouts/auth.vue` (header outlet and floor strip).

- No full-width bar. Regular-glass capsules: search (circle), New (capsule), the avatar; the wordmark on a scroll-edge fade (a gradient of the page ground plus a 6px masked blur, the study's `.p-edge`). Keep publishing `--app-nav-h` so sticky headers still clear it.
- Below 1024px, and with the floor strip, walk every combination; the page title (AppHeaderOutlet) must still read.
- Adaptive (P4) on the capsules.

## P9. Refraction (Sonnet 5.5, needs P1)

Read: the `lensMap` and `applyLens` functions in `docs/liquid-glass-study.html`, `useGlassLight.ts`.

- `useGlassLens(el)`: Chromium only (`/Chrome\/|Chromium\//` in the user agent), regular and clear panes only; builds the displacement map for the pane's size on a canvas, caches it by size, injects one `<filter>` per size into a shared hidden `<svg>`, sets `backdrop-filter: url(#…) blur() saturate() brightness()` inline. Re-measures on ResizeObserver.
- Only when Glass is Full (P2); off under Reduce Transparency, Increase Contrast, Solid and `html.lite`. Measure the rail's magnify frame time with it on; if frames drop, turn it off while the pointer moves.
- On the rail and the top capsules.

## P10. Retire the old recipes (Sonnet 5.5, needs P5, P6, P8)

Read: `earnest-ui.css`, `tests/shared/glass-accent-tokens.test.ts`, `app/pages/ui-kit.vue` (Materials section).

- `.liquid-glass` and `--liquid-*` stay: the public site still wears them until P11.
- Delete `.glass`, `.glass-ultra`, the dead `.glass-surface` tint gradients, the Material V2 aliases no template wears, `--mat-hairline` where unused. Keep `--glass-rim-shadow` while buttons and fields use it.
- Update the glass-accent consumer list and the ui-kit Materials section to show the three thicknesses. Lower the css-colors baseline to the new count.

## P11. The public site (Opus 5.5, needs P1, P2, P3, P10)

**Before it starts** the conductor checks that the main session's public-site work (the accent colours) has landed and that nobody else has uncommitted changes in `landing.css`; if not, it asks Peter and waits.

Read: `core/app/assets/css/landing.css` (the Modern glass block near "iOS 26 glass", the blur tokens at the top, the fallback block), `core/app/assets/css/rail.css`, `app/components/Org/Landing/LandingDock.vue`, the memory notes on the public looks (Classic matches 1033lenox.com; Modern is white on white with tracked capitals; the gold button takes dark ink).

- **The dock, every look:** `LandingDock.vue` wears `.lg` like the app rail, with the moving light and refraction (Full glass only). It already shares the rail's classes, so the two are one drawing again.
- **Modern:** its glass capsules (the filled and quiet buttons, the fields, the icon discs, the glass widgets, the CTA) move from `--liquid-*` onto the `.lg` tokens and thicknesses: the shaded 1.5px rim and the glint on every glass surface; the moving light on the dock and the hero's primary button only, so a page of buttons does not repaint as it scrolls. The filled button keeps the accent with dark ink where the accent is light.
- **Classic and Luxury** stay flat and square: only the dock changes there. Note it in the report if a section looks out of place beside the new dock.
- **Adapting:** the dock and floating controls adapt over hero and gallery photos by their `tone` (P3), with the same composable as the app (P4).
- **Visitors have no Appearance panel.** The public site follows the device: Reduce Transparency and Increase Contrast go Solid, `html.lite` goes Solid, reduced motion holds the light; a signed-in person's Glass setting (per device, P2) applies here too because it is on `<html>`.
- Delete `.liquid-glass`, `--liquid-*` and the Modern `--liquid-btn-*` tokens once nothing wears them; lower the css-colors baseline.
- Walk the demo org (Harborview Lofts) in Classic, Modern and Luxury, light and dark, 1440 and 375, the four fallbacks. **Never submit the inquiry form or any form on the 1033 Lenox site**; on the demo, open the inquiry dialog but do not send it.

## P12. Review and walk (Opus 5.5)

- `pnpm typecheck`, the full suite, `pnpm lint`, `pnpm audit:all`.
- Walk at 1440 and 375, light and dark: the public dock and Modern's glass, the rail, top bar, every menu type, a dialog, a bottom sheet, a toast, the auth card; under Reduce Transparency, Increase Contrast, Solid surfaces and `html.lite`; with a mouse (the light) and with touch emulation (no light, no refraction).
- Note what could not be seen: Safari (no refraction, blur only) is not available in the pane.
- Write §4's "As built" and the open questions for Peter.

## 4. As built

(The conductor appends two to four lines per package.)

- **P1** (`14aa9f72`): text mapping, 84 glass contrast pairs, rail lens slide and press, `.lg--over-*` classes. Departures: pane tint wash is capped at 8% by the gate (P2 must respect it); clear glass graded only in its adaptive pairing; tertiary text also maps to primary in regular and clear. Not seen: the rail on a real org page (no login showed it; use Harborview Lofts from `.env.test-users`).
- **P2** (`76696dae`): Glass Full/Simple/Solid per device (`useGlass.ts` replaces `useSolidSurfaces.ts`, `data-glass` stamped before paint), Tint now washes panes (default off, wash capped at 8%), Adapt to photos pref (`data-adapt="off"`). Departures: `--glass-tint` defaults 0 and `data-tint='on'` sets 1; three older tests flipped for the new Tint default. Not walked in a browser; typecheck not run.
- **P3** (`a22e1157`): `imageTone` (64px thumbnail, top and bottom thirds, dark below 0.4), best-effort tone write after upload via `file-tone.ts` (covers `storeRecordUpload`, upload, optimize, optimize-sweep), `add-file-tone-field.ts`, `backfill-file-tone.ts` (dry run by default, writes `{ tone }` only). No Directus flow touches `directus_files`. **Schema not applied yet; waiting on Peter.** Open: the public files grant may need `tone` for anonymous readers (P4 or P11).
- **P3 applied** (`f423ec3e`): Peter applied the schema; types and layout regenerated; backfill wrote 202 photos (75 light, 127 dark, 0 failed). Open: the public files grant does not list `tone` (anonymous visitors; P11), and a live upload has not been tried.
- **P4** (`29a44fd5`): `useGlassTone` (one read per frame; off under the four fallbacks and `data-adapt="off"`) wired on the rail; `tone` added to decision, idea and page covers and rendered as `data-tone`. Departures: top capsules wait for P8; public landing images wait for P11; spaces, units, vehicles and detail views carry no tone yet. Not seen in a browser.
- **P5**: menus, submenus, popovers, selects, combobox and tooltips wear `.lg .lg--thick` (24 radius, 8 padding, items 16, set in px since the root font is 15px); opaque `.glass-surface--strong.chrome-float` rule deleted (`.chrome-float` keeps hover-fill tokens); `.lg` joins the Increase Contrast `!important` outline; toasts get the thick recipe at radius 24 (a one-line toast is already near a capsule, sonner exposes no line count). Walked the New menu on /dashboard: 88% fill, 24px blur, secondary #414b59, dark and `html.lite` fallbacks by computed style. Not seen: over a photo, selects, combobox, tooltips, toasts, submenus, Increase Contrast and Reduce Transparency live; no org page with the rail (Harborview login not in `.env.test-users`).
- **P6**: dialogs (`AppDialogContent`, `ConfirmDialog`), side sheet, `BottomSheet` (panel and dialog form) and the four auth cards wear `.lg .lg--thick` at radius 32 (px; sheets and dialogs padding 20; bottom sheet keeps its square bottom edge; auth keeps its own roomier padding). Dialog, alert-dialog, sheet and BottomSheet overlays are a plain dim, light 30% and dark 55%, no blur, no accent wash; the old 6px/8px overlay blur rules are gone. Walked the Harborview demo: auth card and the Add Member BottomSheet (dialog form at 1024 and sheet form at 375) by computed style in light, dark, `html.lite` and `data-a11y-solid`. Not seen: Reka `AppDialogContent`, `AppSheetContent` and `ConfirmDialog` live (only edited, same recipe), Increase Contrast and Reduce Transparency live; `UpdatePrompt` still on `glass-surface--strong` (left for P10). **Changed 2026-12-31 (Peter):** the side sheet's corners are square on every side; the rest keep 32.
- **P7**: `useGlassMorph` (`core/app/composables`, installed by `plugins/glass-morph.client.ts`) finds each placed `.lg--thick[data-side]` popper's trigger by Reka's `aria-controls`/`aria-describedby`, writes the start pose as `--lg-morph-*`, and `lg-morph-in`/`-out` grow it from and shrink it into the trigger (open `--spring-out` 530ms from 0.4 opacity, close 320ms); with no trigger it grows from 0.9 at Reka's origin. Reka dialogs, alert dialogs and the BottomSheet dialog form rise 40px from 0.9 on `--spring-lift` and fall on `--ease-exit`. AppTabLine takes the liquid lens via a new `scaleWidth` option (transform-only); the segmented thumb takes the rail lens's 520ms `--spring`. Every rule sits under `prefers-reduced-motion: no-preference` and every keyframe is transform and opacity only.
- P7 departures: the trigger hides only for the length of the morph (as the study does), not while the menu stays out, and never for tooltips, submenus or the combobox field. The segmented thumb and rail lens still animate `width` (a capsule cannot `scaleX` without stretching its ends); open for P12. Walked on the Harborview demo (Create menu, Search dialog, Add Member dialog, members tab line) by computed style with frames stepped by hand, since the pane was hidden. Not seen: reduced motion live (no emulation; checked the CSSOM conditions), selects, popovers, combobox, tooltips, submenus and alert dialogs morphing, the trigger fade on screen.
- **P8**: the top bar is no longer a pane. `.lg-edge` (earnest-ui.css) draws the scroll-edge fade (page-ground gradient over a masked 6px blur, overhanging 1.25rem); search, "+" and the avatar each sit in `AppGlassCapsule` (`.lg .lg-press`, `useGlassTone`), 40px (36 below 640) with the control inside left transparent, so Reka triggers, rings and hit areas are unchanged. `--app-nav-h` still published (56px). The earned hairline and `.glass-bar` on the nav are gone; under the four fallbacks the fade is solid with a 1px rule.
- P8 departures: with the floor strip, the fade stops at the bar and goes solid, since the strip's own gradient continues it (the overhang washed the strip's tabs); "New" stays a "+" circle, not a worded capsule; the org switcher grows to 40px with `--chrome-btn`. Walked on the Harborview demo at 1440 (strip), 800 and 375 (no strip), light and dark, scrolled so the title hands over; `html.lite` and `data-a11y-solid` by computed style. Not seen: Reduce Transparency and Increase Contrast live (CSSOM only), the capsules over a real photo (stack checked with a stand-in `data-tone` block; rAF does not run in the hidden pane).
- **P9**: `useGlassLens` (`core/app/composables`) ports the study's displacement map: Chromium only, regular and clear panes (never `.lg--thick`), one `<filter>` per size in a shared hidden `<svg>`, inline `backdrop-filter: url(#…) blur() saturate() brightness()` from the `.lg` tokens, re-measured on ResizeObserver. On the rail and `AppGlassCapsule`. Inline style is removed (not just ignored) under Simple, Solid, `data-a11y-solid`, `html.lite`, Reduce Transparency and Increase Contrast, since it would beat the CSS fallbacks.
- P9 departures: the rail drops to the plain blur while the pill is growing under the pointer (`pillStyle` set), since its width changes every frame and each new size would build a map; it returns on pointer leave from the cached map. **Frame time not measured**: the pane is hidden and rAF does not run, and no org-page rail login was at hand; the pause rule is a precaution, not a result. Not seen: the bend on screen, Safari/Firefox fallback; only the pure helpers are unit-tested (`tests/composables/glass-lens.test.ts`).
- **P10**: `.glass`, `.glass-ultra`, `.glass-surface` (base, `--strong`, `--hoverable`, the dead tint gradients), `.glass-bar`, `.material-bar/-menu/-sheet/-solid/-highlight`, `--glass-fill*` and the unused `--mat-bar-*`/`--mat-sheet-*` fill tokens are gone from `earnest-ui.css`. The last consumers (`UpdatePrompt`, the Storage selection bar, the channel search popover, the AI panel) now wear `.lg .lg--thick`. Kept: `.material-rail` (the public dock), the toast's recipe and `--mat-menu-*`, `--mat-hairline`/`--mat-shadow-*` (active thumb, primary button, rail), `--glass-rim-shadow`, `.liquid-glass`. The accent-edge list drops `.glass-surface`; the ui-kit Materials section shows clear, regular, thick and solid; css-colors baseline 163 to 130.
- P10 departures: `.lg-edge::after` (P8) failed `solid-surfaces-coverage` since P8, so its fallbacks now also say `backdrop-filter: none`. Stale comments in `App/*Content.vue` still name `.glass-surface`. Not seen in a browser: UpdatePrompt, AI panel and channel search over thick glass (class swap only; `audit:all` and `tests/shared/glass-accent-tokens` + `tests/build` pass).
- **P11**: the public dock wears `.lg` (moving light, refraction, adaptive ink, all three composables as on the rail); Modern's buttons, icon discs and the hero button take the `.lg` fill, blur, thickness shadows, shaded rim and glint from the same tokens (`--lg-ring-mask` is new), and the light moves only on the dock and the hero's primary button. `.liquid-glass`, `.material-rail`, `--liquid-*` and the Modern `--liquid-btn-*` tokens are gone (the lens tokens became `--lg-lens`, `--lg-lens-rim`, `--lg-hover`); css-colors baseline 130 to 126. Classic and Luxury unchanged beside the dock (checked by computed style: no rim, no blur).
- P11 departures: the hero carries `data-tone="dark"` outright, since its scrim darkens any photo (the photo's own tone would mislead); gallery and photo-strip images carry their measured `tone` from `/api/landing/gallery`; hand-picked gallery images have none. **No grant change**: every tone read is server-side with the app token, so the public files grant needs nothing (adding `tone` would only expose it to anonymous `/files`). Modern fields keep the static edge only (an input has no pseudo-elements). Walked `/demo/admin/site-preview` by computed style (look classes toggled by hand; Full, Simple, `html.lite`, `data-a11y-solid`) at 1024 and 375; not seen: 1440, Luxury/Classic dark, the dock over the gallery photos, the demo's inquiry dialog, Reduce Transparency and Increase Contrast live, the light moving on the hero button.
- **P12** (`1c8c03fa`, `6a7d386f`): typecheck had 15 errors from P3/P4 (`imageTone`'s band sums, `ideaImagesOut`'s guard) and three route tests predated the `tone` field; fixed. `useGlassLens` and `useGlassTone` now re-run when Reduce Transparency or Increase Contrast changes with a page open (before, the inline bend stayed over the solid fallback until reload). Final: typecheck 0 errors (it needs `NODE_OPTIONS=--max-old-space-size=8192`; at the default 4 GB it aborts), 998 test files / 15,398 tests pass, lint 0 errors, `audit:all` 34/34 green.
- P12 walk, with the pane **visible** (frames ran, 60fps then 30fps once the pane throttled): Harborview demo at 1440 and 375, light and dark, mouse and touch emulation. Seen live: the rail and top capsules refracting (`url(#lg-lens-n)`); the light following the mouse on the rail (88° right, −88° left) and travelling on scroll with the mouse away and under touch; the menu morphing out of "New" (0.40 × 0.28 to 1 with a slight overshoot); dropdown, popover, select, combobox, tooltip (opened by keyboard focus; the pane's hover did not reach it), toast, dialog (rises 40px from 0.9) and side sheet, all thick at 88% / 24px with radii 24 / 16 / 24 / 32, light and dark; the BottomSheet at 375 dark (32 top, square bottom); the public dock over the hero (`lg--over-dark`, bent, light on the rim moving with scroll); Modern light and Classic and Luxury dark at 1440; the inquiry dialog opened and closed unsent (thick glass, plain 30% dim, rises on the spring; square corners there are the public site's own rule). Fallbacks by computed style: `data-a11y-solid`, `html.lite`, Simple, and Reduce Transparency and Increase Contrast by injecting their media blocks unwrapped: every pane goes solid white, outline 1px under Increase Contrast and Solid.
- P12 measured: the rail's magnify holds 16.7ms frames (p95 16.8, none over 20ms) with refraction paused while it grows, as P9 built it; the bend returns from the cached map on leave. The lens and segmented thumb animating `width`: absolutely positioned leaves, frames identical to idle (33–34ms at the throttled 30fps, no long animation frames), so **no fix**; the departure stands.
- P12 not seen: Safari and Firefox (no refraction, blur only; not in the pane); reduced motion live (the pane cannot emulate it; rules sit under `no-preference`); the real media-query toggles (only their CSS, injected); a submenu (no menu in the demo or ui-kit has one); any app page with a toned photo under the rail (the demo's ideas and decisions carry no images) and the dock over a toned gallery photo (the demo's gallery images carry no tone); the auth card live (P6 walked it; signing out would end Peter's session).

- **P12 follow-ups, Peter's answers (2026-12-18), done.** (1) `useGlassLens` bends only on `(hover: hover) and (pointer: fine)`, so touch keeps the plain blur (`9263bf58`, test updated). (2) `AppGlassCapsule` carries the moving light via `useGlassLight`, same rules as the rail (`12cb9037`).
- (3) `tone` added to hand-picked gallery photos (`/api/landing/gallery?picked=1`, only ids the saved config lists), vehicle and pet thumbnails (space, household and unit reads; `image_tone` beside `image`), and the idea and decision detail photos as `data-tone` (`3b36dd80`). No schema or grant change. (4) `typecheck` script sets `NODE_OPTIONS=--max-old-space-size=8192` inline (no `cross-env` in the repo; POSIX shells only).

- **Final check (2026-12-18, after the four follow-ups).** Full suite 998 files / 15,399 tests pass; lint 0 errors (66 warnings, limit 67). Walked the Harborview demo with the pane's frames running: with a mouse the rail and all three top capsules carry `url(#lg-lens-n)` in their backdrop-filter, and under touch emulation (375px, `fine` pointer false) none do, no inline filter left; the capsules' `--lg-light` moves with the pointer (-45deg left, 90deg right) and travels on scroll with the mouse away (113deg). `data-tone` seen live on the ideas list card and on both photos of an idea's detail page (`dark`).
- Not verified: `data-tone` on gallery, vehicle, pet and decision photos (the demo has no gallery images, vehicles, pets or decision photos, so only the code and tests cover them); reduced motion live; Safari and Firefox.

**As built.** One material in three thicknesses (`.lg--clear`, `.lg`, `.lg--thick`) replaces five recipes. Floating controls (the rail, the public dock, the top bar's search, "+" and avatar capsules) are regular glass with a shaded 1.5px rim and glint, Chromium refraction, and ink that flips over photos by their measured `tone`; the rail, dock and Modern's hero button also carry the light that follows the mouse or travels round the rim on scroll. Every menu, popover, select, combobox, tooltip, toast, dialog, sheet and auth card is see-through thick glass on one concentric radius scale (32 / 24 / 16, capsule controls), morphing out of its trigger or rising on the house spring. Each person chooses Glass (Full, Simple, Solid, per device), Tint and Adapt to photos; Reduce Transparency, Increase Contrast, Solid and `html.lite` turn every pane solid. Modern's public buttons and discs share the material; Classic and Luxury stay flat and square beside the new dock. Content (cards, fields, tables, charts) and in-page buttons are unchanged.

**Open questions for Peter.**
1. **Refraction on phones.** Android Chrome is Chromium, so touch devices get the bend (P12's brief expected none on touch). Keep it, or limit it to `(hover: hover) and (pointer: fine)`?
2. **The light on the top capsules.** They bend and adapt but carry no moving light (only the rail, dock and Modern's hero button do). Add it, or keep the top bar quiet?
3. **Photos with no tone.** Hand-picked gallery images, spaces, units, vehicles and detail views carry no `tone`, so floating controls do not adapt over them. Extend tone to those, or accept it?
4. **Typecheck memory.** `pnpm typecheck` aborts at Node's default 4 GB heap; set `NODE_OPTIONS=--max-old-space-size=8192` in the script?
