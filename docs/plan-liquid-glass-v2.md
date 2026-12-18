# Plan: Liquid Glass v2. One material, three thicknesses, across the workspace

> Drafted 2026-12-18 on `claude/liquid-glass-upgrade-2c9575` at `4aab8d1e`. Status: **not started.**
> Study: `docs/liquid-glass-study.html` (artifact https://claude.ai/artifact/YBByYCaekCxwgVDYhfiChq). Prototype: `.lg` in `earnest-ui.css`, `useGlassLight.ts`, on `App/Rail.vue` only.
> Run by a **conductor session** that hands each package to a nested session, one at a time, on local `main`, never pushing. It stops for the P2 schema apply, for any Directus permission change, and for the P9 dock question.
> Models: conductor on **Sonnet 5.5**. P6, P7 and P10 on **Opus 5.5** (design and motion judgement). Every other package on **Sonnet 5.5**. Read-only sweeps inside a package go to a **Haiku 5.5** subagent. **No Fable anywhere**, subagents included: name the model on every start.

**Start with:** `You are the conductor for docs/plan-liquid-glass-v2.md. First merge refs/heads/claude/liquid-glass-upgrade-2c9575 into local main (it holds the plan, the study and the rail prototype). Then read §0 to §3 of the plan and run P1 to P10 in order, each in its own nested session, on local main, never pushing.`

---

## 0. Token rules (the conductor enforces these)

1. **Fresh context per package.** Each nested session starts `fresh`, never `fork`. Its brief is three lines: the package id, "read §1, §2 and §P<n> of docs/plan-liquid-glass-v2.md and nothing else of the plan", and the model. The package section lists the files to read; reading beyond them needs a reason.
2. **The conductor reads reports, not code.** It reads each package's final report (at most 15 lines: commit, what changed, departures, what is not verified) and appends two to four lines to §4. It opens a diff only when a report names a departure or a failed check.
3. **Checks sized to the change.** Per package: the tests that cover the touched files, plus `pnpm audit:all` (the commit hook runs it). `pnpm typecheck` and the full suite run once, in P10.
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

1. **The top bar floats.** Search, New and the avatar become regular-glass capsules over a scroll-edge fade; the wordmark sits on the fade. (P7)
2. **Menus and popovers are see-through.** Thick glass at 88%; the opaque elevation step goes. (P4)
3. **Refraction ships where it works.** Chromium bends the edge of regular and clear controls; Safari and Firefox keep the blur. Never on thick glass (it would bend text being read). (P8)
4. **The light follows the pointer.** Mouse only, off under reduced motion; at rest it is top left. "Expensive" meant it looks premium. The cost is small: one angle per pane, written at most once a frame, repainting a 1px ring on three or four elements, no layout. (Prototyped; P1 keeps it.)
5. **Photos carry a tone.** A `tone` field on files, measured at upload, so floating controls adapt over photos. The schema change is approved in principle; the conductor still stops for Peter to apply it. (P2, P3)
6. **The tint stays on the selection.** The glass is neutral; the person's colour is on the selected lens, focus ring and solid fallback only. The study's "Tinted panes" switch shows the rejected alternative.
7. **Content stays solid.** `.ios-card` and every field, table and chart are untouched.
8. **Radii are concentric on one scale.** Sheets and dialogs 32 with 20 padding; menus 24 with 8 padding, items 16; every control a capsule. Inner = outer minus padding.

## 3. Hard rules (every package)

- Every blur keeps its fallbacks: Reduce Transparency, Increase Contrast, Solid surfaces (`data-a11y-solid`, copied from the media query by the postcss plugin in `core/build`) and `html.lite`. Each package checks its surfaces under all four, by computed style.
- Text reaches 4.5:1, glyphs 3:1, by the worst case in §1. `audit:contrast-pairs` grades it (P1 adds the glass pairs).
- Never edit `app/components/ui`; wrap shadcn in an `App/` component or reach it by its stock `data-slot`.
- `audit:all` green; the css-colors ratchet only goes down. A colour lives in a one-line token.
- Local `main` only, never push or deploy. Never email the 1033 Lenox community; nothing here sends mail, and the P2 backfill must write metadata only.
- Leave `landing.css` to the main session's public-site work. The public dock (`LandingDock.vue`) is P9's question.

---

## P1. The material, finished, on the rail (Sonnet 5.5)

Read: `core/app/assets/css/earnest-ui.css` (the "Liquid Glass v2" block and the html.lite block), `core/app/assets/css/rail.css`, `app/components/App/Rail.vue`, `core/app/composables/useGlassLight.ts`, `core/app/composables/useSlidingThumb.ts`, `scripts/audit-contrast-pairs.ts`, `tests/components/calm-shell.test.ts`.

- **Text mapping inside glass.** On `.lg` and `.lg--clear`: `--theme-text-secondary` and `--theme-text-muted` resolve to `--theme-text-primary`. On `.lg--thick`: `--theme-text-muted` resolves to `--theme-text-secondary`. (shadcn's `--muted-foreground` follows.)
- **Contrast pairs.** Add the worst-case glass pairs to `audit:contrast-pairs` (each thickness's fill over black and over white, against the roles it may carry), so a later fill change fails the gate.
- **Solid surfaces.** Confirm the `.lg` media-query fallback reaches `html[data-a11y-solid]` (computed style with the attribute set). If the plugin does not copy it, write the selector by hand beside it.
- **The rail.** The lens slides between apps with `useSlidingThumb` and stretches on the way (the study's 520ms spring); `.lg` controls get the press: `scale: 1.08` and `brightness(1.12)` on the house spring, none under reduced motion.
- **Adaptive classes.** `.lg--over-dark` and `.lg--over-light` (the dark material in light mode and the reverse), ready for P3.
- Walk: the rail on an org page, light and dark, the four fallbacks.

## P2. Photo tone: schema, upload, backfill (Sonnet 5.5)

Read: `core/server/utils/image-optimize.ts`, `core/server/api/org/storage/upload.post.ts`, one `*-files.ts` util (`project-files.ts`), `scripts/add-ai-access-fields.ts` (the pattern), the permissions setup script's handling of `directus_files`.

- `scripts/add-file-tone-field.ts`: `directus_files.tone`, string, choices `light` and `dark`, nullable, readable wherever the file is. **Conductor stops for Peter to apply it**, then runs `pnpm snapshot:layout`, then re-checks the field exists (a relation PATCH has dropped a foreign key before; this is a plain field, but check).
- `imageTone(buffer)` in `image-optimize.ts`: sharp `stats()` on a 64px thumbnail, relative luminance of the mean of the top and bottom thirds (where floating controls sit); dark below 0.4. Written on upload by every path that calls the optimizer.
- `scripts/backfill-file-tone.ts`: dry run by default, `--write` to apply; images only; writes `tone` and nothing else; no hooks, flows or mail fire on a metadata update (check the instance's flows on `directus_files` first and say so in the report).
- Tests for `imageTone` on a dark and a light fixture.

## P3. Adaptive controls (Sonnet 5.5, needs P1 and P2)

Read: `core/app/composables/useGlassLight.ts`, `app/components/App/Rail.vue`, and the photo components a Haiku sweep finds (workspace images that can scroll under the rail or the top bar: announcement images, project and space covers, the feed).

- Photo components render `data-tone` from the file's `tone` (add `tone` to their field lists).
- `useGlassTone(el)`: on scroll (passive, one read per frame) and resize, find the `[data-tone]` element under the control's centre and set `.lg--over-dark` or `.lg--over-light`. Off under Reduce Transparency, Solid surfaces and `html.lite`.
- On the rail and, after P7, the top capsules.

## P4. Menus, popovers, selects, tooltips, toasts (Sonnet 5.5, needs P1)

Read: `app/components/App/{PopoverContent,DropdownMenuContent,DropdownMenuSubContent,SelectContent,Combobox,TooltipContent}.vue`, the toast and `.chrome-float` rules in `earnest-ui.css`.

- Each wears `.lg .lg--thick`, radius 24, padding 8, items radius 16. Delete the `.glass-surface--strong.chrome-float` opacity rule. Toasts: thick, capsule when one line, 24 when two.
- Reka writes inline `outline: none` on poppers; the Increase Contrast outline keeps `!important` as today.
- Walk: open each over a photo and over the page, light and dark, the four fallbacks; contrast of a menu's secondary line by computed colour.

## P5. Dialogs and sheets (Sonnet 5.5, needs P1)

Read: `app/components/App/{DialogContent,SheetContent,BottomSheet,ConfirmDialog,UpdatePrompt}.vue`, the overlay rules in `earnest-ui.css`, and the auth forms that wear `glass-surface` (`app/components/Auth/*Form.vue`).

- Thick glass, radius 32, padding 20; bottom sheet keeps its square bottom edge. The overlay loses its blur and becomes a plain dim (light 30%, dark 55%), as BottomSheet's receding scrim already is.
- Auth cards: thick glass at 32.

## P6. Motion (Opus 5.5, needs P4 and P5)

Read: the P4 and P5 components, `variables.css` (motion scale and `--spring`), `useSlidingThumb.ts`.

- `useGlassMorph`: a popper grows out of its trigger (Reka publishes `--reka-*-content-transform-origin`; measure the trigger rect for the start shape) and shrinks back into it on close, on the house spring; replaces tw-animate's zoom for the P4 components. The trigger fades while the menu is out, as in the study.
- Dialogs rise 40px and scale from 0.9 on the spring.
- `AppTabLine` and segmented controls use the sliding lens from P1.
- All of it off under reduced motion; no animated `box-shadow`, `filter` or layout properties.

## P7. The floating top bar (Opus 5.5, needs P1, P3, P6)

Read: `app/components/App/Nav.vue`, `core/app/composables/useChromeHeight.ts`, `app/layouts/auth.vue` (header outlet and floor strip).

- No full-width bar. Regular-glass capsules: search (circle), New (capsule), the avatar; the wordmark on a scroll-edge fade (a gradient of the page ground plus a 6px masked blur, the study's `.p-edge`). Keep publishing `--app-nav-h` so sticky headers still clear it.
- Below 1024px, and with the floor strip, walk every combination; the page title (AppHeaderOutlet) must still read.
- Adaptive (P3) on the capsules.

## P8. Refraction (Sonnet 5.5, needs P1)

Read: the `lensMap` and `applyLens` functions in `docs/liquid-glass-study.html`, `useGlassLight.ts`.

- `useGlassLens(el)`: Chromium only (`/Chrome\/|Chromium\//` in the user agent), regular and clear panes only; builds the displacement map for the pane's size on a canvas, caches it by size, injects one `<filter>` per size into a shared hidden `<svg>`, sets `backdrop-filter: url(#…) blur() saturate() brightness()` inline. Re-measures on ResizeObserver.
- Off under Reduce Transparency, Increase Contrast, Solid surfaces and `html.lite`. Measure the rail's magnify frame time with it on; if frames drop, turn it off while the pointer moves.
- On the rail and the top capsules.

## P9. Retire the old recipes (Sonnet 5.5, needs P4, P5, P7)

Read: `earnest-ui.css`, `tests/shared/glass-accent-tokens.test.ts`, `app/pages/ui-kit.vue` (Materials section).

- **Conductor asks Peter first:** does the public dock (`LandingDock.vue`) move to `.lg` now, or after the main session's public-site work? If now, `.liquid-glass` and `--liquid-*` go too; if later, they stay.
- Delete `.glass`, `.glass-ultra`, the dead `.glass-surface` tint gradients, the Material V2 aliases no template wears, `--mat-hairline` where unused. Keep `--glass-rim-shadow` while buttons and fields use it.
- Update the glass-accent consumer list and the ui-kit Materials section to show the three thicknesses. Lower the css-colors baseline to the new count.

## P10. Review and walk (Opus 5.5)

- `pnpm typecheck`, the full suite, `pnpm lint`, `pnpm audit:all`.
- Walk at 1440 and 375, light and dark: rail, top bar, every menu type, a dialog, a bottom sheet, a toast, the auth card; under Reduce Transparency, Increase Contrast, Solid surfaces and `html.lite`; with a mouse (the light) and with touch emulation (no light, no refraction).
- Note what could not be seen: Safari (no refraction, blur only) is not available in the pane.
- Write §4's "As built" and the open questions for Peter.

## 4. As built

(The conductor appends two to four lines per package.)
