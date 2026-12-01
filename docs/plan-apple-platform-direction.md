# Plan — Apple platform direction for HOA Connect

**Status:** Closed 2026-12-01 (sessions 1 to 25 done; D1–D3 decided). One thing is open: the "For Peter, on a real
iPhone" checklist at the end of §8, which only a device can settle. · **Author:** Peter + Claude · **Date:** 2026-11-28

This plan follows Earnest's `docs/apple-platform-direction-plan.md`, whose eleven phases are all on Earnest's `main`.
That file holds the Apple evidence (HIG and WWDC25/26 links, §2) and the as-built notes (§6–§6i); this plan cites it as
**E§n** and does not repeat it.

**How HOA Connect was read.** A survey agent read the repo at `1ed274cb` on 2026-11-27, and the counts in §1 and §3 were
re-run by grep afterwards. Anything from the survey alone is marked _(survey)_; anything nobody checked is in §8. This
file is the source of truth for the work: update the §6 table at the end of each session.

## 1. Where HOA Connect starts

HOA Connect is ahead of where Earnest started, so this is a shorter plan. Already in step with Apple, keep as is:

- **Materials are named and gated.** `.material-bar` / `-menu` / `-sheet` / `-solid` in `earnest-ui.css`, and
  `audit:materials` keeps `backdrop-filter` in that file _(survey)_. Cards are `.ios-card` (104 files).
- **Motion has tokens.** `--spring`, `--spring-out`, `--motion-*` in `variables.css`, twinned in `core/shared/motion`
  with a drift test _(survey)_. 40 `cubic-bezier(` literals in 12 files, against Earnest's 199.
- **Navigation is one registry** (`core/shared/nav/registry.ts`) feeding the dock, pills, Spotlight and the gate; push
  and pop transitions are direction-aware; the page title collapses _(survey)_.
- **Zoom is allowed** (`maximum-scale=5`, `core/nuxt.config.ts:392`), `viewport-fit=cover` is set, the manifest has four
  shortcuts, and the sheet and slide-over both trap focus with reka-ui `FocusScope`.

Three things to settle before building, because they change what the gap is:

| Looks true                                       | What the code says                                                                                                                                                                                          |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Push is done (round 3 says "code shipped")       | `docs/push-verification.md` has 20 unchecked boxes: nothing was confirmed on a real phone _(survey)_.                                                                                                       |
| The device's Reduce Transparency turns glass off | Earnest found on Peter's iPhone that iOS does not expose `prefers-reduced-transparency` or `prefers-contrast` to a page at all (E§7). If that holds here, those rules are dead on iOS and no switch exists. |
| The four materials are the system the app uses   | No `.vue` file under `app/` names a `material-*` class (grep, 0 files). They may be applied inside `earnest-ui.css` or from `core/`; session 1 finds out which.                                             |

No native shell exists (no Capacitor, no Swift) _(survey)_. Earnest parked widgets, Live Activities, App Intents and
Spotlight actions for that reason (E§1, decided 2026-11-26). This plan assumes the same for HOA Connect; say so if not.

## 2. Apple's direction

Unchanged from E§2: glass is a layer for chrome, colour is rationed, shapes are concentric, navigation floats and gets
out of the way, sheets have detents, every size is a window, every command has a key, accessibility settings reshape the
material. Read E§2 for the links.

## 3. The gaps

Ordered by how much a person feels them. HOA members skew older than Earnest's users, which moves H1 and H2 up.

| #   | Gap                                                                                                                                                                                                                  | E§2 item | Where                                               |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | --------------------------------------------------- |
| H1  | **Push is unproven on a device**, and the service worker must be alive for it: no declarative push (`web_push` appears nowhere in `core/`).                                                                          | 8        | `docs/push-verification.md`, `core/public/sw.js`    |
| H2  | **Increase Contrast and Reduce Transparency are thin, and probably unreachable on iOS.** `prefers-contrast` is in 2 files, `prefers-reduced-transparency` in 5, against 86 `backdrop-filter` hits. No in-app switch. | 9        | `earnest-ui.css`, `App/AppearanceSettings.vue`      |
| H3  | **The installed app is locked to portrait** (`core/shared/pwa/manifest.ts:69`), and only the bottom safe-area inset is used (5 places); top, left and right appear nowhere. Unlocking needs the side insets first.   | 6        | `manifest.ts`, `layouts/auth.vue`, `App/Dock.vue`   |
| H4  | **Reduced motion switches motion off.** `variables.css` flattens every duration to 1ms (`variables.css:72-82`); Apple swaps slides for short fades. No ratchet stops new easing literals.                            | 9        | `core/app/assets/css/variables.css`                 |
| H5  | **Width is decided in three places.** `BottomSheet.vue:67` (768), `Dock.vue:38` (767), `AccountMenu.vue:49` (639), each its own `matchMedia`. No shared width class, and no pointer axis.                            | 6        | those three files                                   |
| H6  | **The dock never gets out of the way.** `Dock.vue` has no scroll handling; no soft edge where content passes under it.                                                                                               | 3, 4     | `App/Dock.vue`                                      |
| H7  | **Sheets have one height and do not guard edits.** No detents, and nothing in `BottomSheet.vue` tracks unsaved changes. 52 `AppDialogContent` uses sit beside 25 sheets _(survey)_, so some forms are dialogs.       | 5        | `App/BottomSheet.vue`, `scripts/audit-form-dialogs` |
| H8  | **Slide-overs are always modal.** `SlideOverStack.vue:318` is `aria-modal` at every width; no inspector beside the list.                                                                                             | 5, 6     | `App/SlideOverStack.vue`                            |
| H9  | **One shortcut.** ⌘K in `Spotlight.vue:256` is the only global key; no registry, no list.                                                                                                                            | 7        | `App/Spotlight.vue`                                 |
| H10 | **Pointer is an afterthought.** Six files query `pointer` or `hover`; targets are one size for finger and mouse.                                                                                                     | 6, 9     | app-wide                                            |
| H11 | **Haptics do nothing on iPhone.** `useHaptic.ts` is `navigator.vibrate`, which iOS Safari lacks, as the file says.                                                                                                   | —        | `core/app/composables/useHaptic.ts`                 |
| H12 | **Glass as a layer is unaudited for content.** `audit:materials` gates where blur is written, not what wears it. Earnest needed a mockup and a sweep (E§6i); HOA Connect may need only a check.                      | 1, 2     | `earnest-ui.css`, `scripts/audit-materials.ts`      |

Not gaps: typography. Proxima Nova and the `type-*` scale are the brand; this plan does not move to system fonts.

## 4. What to adopt, per width

Lay out by **width class**, never by device: **compact** < 640px, **regular** 640–1023px, **wide** ≥ 1024px, with
`pointer: fine` as a separate axis (E§4). HOA Connect's 768px line moves to these in session 4.

| Surface       | Compact                                                                                    | Regular                 | Wide                                             |
| ------------- | ------------------------------------------------------------------------------------------ | ----------------------- | ------------------------------------------------ |
| Navigation    | The dock. Add: folds on scroll down, returns on scroll up or tap; soft fade above it.      | The dock (decision D2). | The dock (decision D2).                          |
| Detail        | Full-screen push (today).                                                                  | Modal slide-over.       | Inspector beside the list from 1280px, no scrim. |
| Create / edit | Bottom sheet, medium and large detents, drag on the header, confirm before discarding.     | Centred form sheet.     | Centred card; ⌘↩ saves, Esc cancels.            |
| Targets       | 44px.                                                                                      | 44px.                   | 28px under `pointer: fine`, with hover.          |
| Keyboard      | Works when a keyboard is attached.                                                         | Same.                   | ⌘K, ⌘N, ⌘F, ⌘, and ⌘/ for the list.              |
| Installed app | Shortcuts, badge, declarative push, any orientation.                                       | Same.                   | Same.                                            |
| Accessibility | All widths: a Solid surfaces switch; Increase Contrast gives borders; Reduce Motion fades. |                         |                                                  |

## 5. Decisions for Peter

All three decided 2026-12-01 (session 25), on the recommendations.

- **D1. Native shell. Decided: parked.** No Capacitor or Swift shell; widgets, Live Activities, App Intents and
  Spotlight actions stay out, as in Earnest. The installed web app (sessions 9 and 11) is the app. Homeowners may expect
  a store app more than agency staff do; reopen only on that evidence.
- **D2. The dock at regular and wide. Decided: keep the dock at every width.** The dock is HOA Connect's design at
  every width (role-first plan, session 18). Earnest built a tab row at regular and a rail at wide; nothing is built
  here. Revisit only if it crowds at 640.
- **D3. ⌘F. Decided: left to the browser.** In Earnest it opens Spotlight and takes the browser's find-in-page away
  (E§6f). Here ⌘F stays find-in-page; governing documents are long text people search. Spotlight keeps ⌘K.

## 6. Sessions

Legend: `[ ]` not started · `[~]` in progress · `[x]` shipped and green. Each session names its model and its whole
reading list; do not survey the repo. Earnest paths are under `~/Sites/earnest/earnest`.

| Session | What                                                                                                                                                                                                                                                                                  | Closes  | Model      | Read first                                                                                             | State |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ---------- | ------------------------------------------------------------------------------------------------------ | ----- |
| 1       | **Truth on a device.** Peter walks `push-verification.md` on his iPhone. Copy Earnest's `public/media-probe.html` and read what iOS reports with Increase Contrast and Reduce Transparency on. Find where `material-*` is applied. Add `apple-mobile-web-app-title`.                  | H1 part | Sonnet 5.5 | `docs/push-verification.md`; `earnest-ui.css:1298-1413`; `core/nuxt.config.ts:385-400`                 | [[x]   |
| 2       | **Solid surfaces.** Every `backdrop-filter` rule answers Reduce Transparency and Increase Contrast. Appearance gains a per-device Solid surfaces switch that applies the same rules by attribute, stamped before first paint. Port Earnest's PostCSS copy so rules stay written once. | H2      | Sonnet 5.5 | E§7 third bullet; Earnest `scripts/postcss-solid-surfaces.ts`, `useSolidSurfaces`; `useAppearance.ts`  | [[x]   |
| 3       | **Motion that degrades.** Under reduced motion, slides become 150ms fades (sheet, slide-over, page push). Add `audit:easing` to `audit:all` at today's count and lower it.                                                                                                            | H4      | Sonnet 5.5 | E§6b; `variables.css:50-85`; `core/shared/motion/index.ts`; Earnest `scripts/audit-easing.ts`          | [[x]   |
| 4       | **Width classes and orientation.** One composable returns `widthClass` and `pointer`; the three `matchMedia` sites read it. Add left, right and top safe-area insets to the shell, dock and sheet, then drop `orientation` from the manifest. No visual change at a phone upright.    | H3, H5  | Opus 5.5   | E§6c first bullet; Earnest `app/composables/useAppsMode.ts`; `Dock.vue:30-45`; `BottomSheet.vue:60-75` | [x]   |
| 5       | **The dock gets out of the way.** Compact only: fold on scroll, return on scroll up, tap, focus or route change; a soft scroll edge above it. Hold the page's bottom padding while folded (E§6e "two heights").                                                                       | H6      | Opus 5.5   | E§6e; `App/Dock.vue`; `layouts/auth.vue:225-241`                                                       | [x]   |
| 6       | **Sheets.** Detents, header drag, unsaved-changes confirm through `useConfirm()`, ⌘↩ submit, only the topmost sheet hears keys. Then sort the `AppDialogContent` uses into forms, confirms and viewers, and move the forms.                                                          | H7      | Opus 5.5   | E§6d; Earnest `app/components/apps/AppBottomSheet.vue`; `App/BottomSheet.vue`; `audit-form-dialogs.ts` | [x]   |
| 7       | **Keyboard and pointer.** A shortcut registry, the standard set per D3, a ⌘/ list generated from it, `--target-min` 44px / 28px and a `.hit-target` helper.                                                                                                                           | H9, H10 | Sonnet 5.5 | E§6f; Earnest `app/composables/useShortcuts.ts`, `shared/shortcuts.ts`; `Spotlight.vue:240-270`        | [x]   |
| 8       | **Inspector.** The slide-over docks beside the list from 1280px: no scrim, no trap, no `aria-modal`; same-type rows re-point it with `router.replace`. Needs session 4.                                                                                                               | H8      | Opus 5.5   | E§6g; Earnest `app/components/apps/AppSlideOverStack.vue`; `SlideOverStack.vue`; `SlideOverShell.vue`  | [x]   |
| 9       | **Installed app.** Declarative push beside the service-worker path; launch intents so each manifest shortcut opens its surface and consumes its param; on iOS, haptics only where the tap itself lands on a label for a hidden switch (session 1: script-driven flips do not tick). Needs session 1's device results.                                                  | H1, H11 | Sonnet 5.5 | E§6h; `core/public/sw.js`; `core/shared/pwa/manifest.ts`; `usePush.ts`; `useHaptic.ts`                 | [x]   |
| 10      | **Glass as a layer.** List what wears a material or blur outside chrome. If the list is short, fix it and add a content gate like Earnest's `audit:glass-content`. If it is long, mock it and get Peter's yes before any sweep.                                                       | H12     | Opus 5.5   | E§6i; `earnest-ui.css:1298-1413`; `scripts/audit-materials.ts`; `docs/ux-standards.md`                 | [x]   |
| 11      | **A community's own Home Screen.** Short name from the org's name; icon from the community's icon, else its logo on a white tile, served per community and size; shortcuts reuse the open window. From session 1's and 9's device walk.                                                | H1 part | Opus 5.5   | `core/shared/pwa/manifest.ts`; `manifest.webmanifest.get.ts`; `useOrgBranding.ts`                       | [x]   |
| 12      | **The public site is the community's.** Canonical and og:url on a community's own domain; the SEO tab read at last (title, description, share image, robots); no platform name in the landing title; an App name field for the Home Screen label.                                         | —       | Sonnet 5.5 | `app/pages/index.vue`; `app/pages/[slug]/index.vue`; `SeoSettingsForm.vue`; `BrandingSettingsForm.vue`  | [x]   |
| 13      | **A community's own sitemap.** On its own domain, `/sitemap.xml` lists the community's landing with the SEO tab's change frequency and priority, and nothing under No index; `robots.txt` points at it. The platform host's sitemap is unchanged. | —       | Sonnet 5.5 | `SeoSettingsForm.vue`; `site-config-tenant.ts`; `@nuxtjs/sitemap` `dist/runtime/server/sitemap/`        | [x]   |
| 14      | **Toggles tick on iPhone.** `AppSwitch` wraps the stock shadcn Switch with `AppHapticTick` over it (coarse pointer only), same props and events; every use moves to it and `audit:raw-switches` gates the raw one at 0. | H11 part | Sonnet 5.5 | `App/HapticTick.vue`; `App/SegmentedControl.vue`; `ui/switch/Switch.vue`; `scripts/audit-raw-buttons.ts` | [x]   |
| 15      | **The platform's own sitemap.** app.hoaconnect.info/sitemap.xml lists its public pages only, not the sign-in-only routes (`/ops/*`, `/ui-kit`, `/dashboard`, `/settings/*`…), by a `sitemap` filter in `core/nuxt.config.ts`. A community domain's sitemap is unchanged, and empty under No index. | —       | Sonnet 5.5 | `core/nuxt.config.ts`; `sitemap-tenant.ts`; `@nuxtjs/sitemap` `dist/runtime/server/sitemap/builder/sitemap.js` | [x]   |
| 16      | **Live checks and a community's own favicon.** No index switched on and off on www.605lincolnroad.com; both sitemaps submitted to Search Console; a community without an icon gets its tile as its favicon (96px), and 605 Lincoln Road gets a bold icon of its own. Recorded under §7 session 15. | —       | Sonnet 5.5 | `useOrgBranding.ts`; `core/shared/pwa/app-icon.ts`; `sitemap-tenant.ts` | [x]   |
| 17      | **⌘↩ in every sheet form.** The Members add/edit sheet and the sheets whose body is a shared component (`RequestForm`, `ChargeForm`, `BatchDocumentUpload`) get a `<form>` that Save submits, so the sheet's ⌘↩ (`requestSubmit`) sends them. First read every button inside, child components too (`PostingPause`, `HelperAreaSwitches`, service history), and type each one, so none turns into Save. `sheet-form-buttons` follows child components, not just templates. | H7 part | Sonnet 5.5 | §7 session 6 Not checked; `App/BottomSheet.vue:190-215`; `pages/MembersPage.vue`; `requests/RequestForm.vue`; `Payment/ChargeForm.vue`; `Documents/BatchDocumentUpload.vue`; `tests/components/sheet-form-buttons.test.ts` | [x]   |
| 18      | **The last upload dialog becomes a sheet.** The Categories tab's "Upload Documents" (`DocumentCategoryView`) still opens `BatchDocumentUpload` in a shadcn `Dialog`; move it onto `AppBottomSheet` as `DocumentsPage` does, so ⌘↩ and the discard confirm reach it. `audit:form-dialogs` missed it because the `<form>` lives in a child: make `findFormDialogs` follow child components the way `sheet-form-buttons` does, and move or tag what else it finds. Name the channel editor's six icon-only toolbar buttons (`aria-label` and `title`). Then press plain Enter with real keys (`computer` key action, not a dispatched event) in a single-line field of each session 17 sheet, and in the new-category field. | H7 part | Sonnet 5.5 | §7 session 17 Not checked; `Documents/DocumentCategoryView.vue:635-650`; `pages/DocumentsPage.vue:866-877`; `scripts/audit-form-dialogs.ts`; `scripts/lib/audit-matchers.ts` (`findFormDialogs`); `tests/components/sheet-form-buttons.test.ts` (`nuxtName`, `reached`); `channels/ChannelEditor.vue:534-546` | [x]   |
| 19      | **Session 18's walk, finished.** In the Browser pane on Harborview Lofts at 375, 820 and 1440, light and dark: the Categories upload, the unit page's pet / vehicle / lease sheets, Members' edit (Daniel, so Helps with and Posting render), the File library's batch upload, New request and New charge. Plain Enter and ⌘↩ with real keys in a single-line field of each, submits caught so nothing saves. Confirm "Attach from library" and the five toolbar buttons' names and `aria-pressed` where they render. Fix what breaks. | H7 part | Sonnet 5.5 | §7 session 18 Not checked; `Documents/BatchDocumentUpload.vue`; `pages/MembersPage.vue`; `channels/ChannelEditor.vue` | [x]   |
| 20      | **The toolbar and the library together.** On a published document's page and an open request's detail, `CommentComposer` shows the toolbar and "Attach from library" together: check them at 375, 820 and 1440, light and dark, read the seven names and five `aria-pressed`, open the picker and close it with Escape without closing the page's sheet, press plain Enter with a real key (posts stubbed). Show `BatchDocumentUpload`'s uploading, done and failed tints in dark with a stubbed upload. Lower `audit:color-literals` to 536. | H7 part | Sonnet 5.5 | §7 session 19 Not checked; `core/shared/demo/scenario.ts`; `comments/CommentComposer.vue`; `channels/ChannelEditor.vue`; `App/SlideOverStack.vue`; `Documents/BatchDocumentUpload.vue` | [x]   |
| 21      | **Escape in the composer, the upload's reason, and the t-bg pairs.** Find why Escape in the channel editor never reaches the slide-over stack, and fix it. Show the server's reason on a failed upload row, not ofetch's line. List every element that pairs an unlayered `t-bg-*` with a Tailwind `bg-*`. | H7 part | Sonnet 5.5 | §7 session 20 Not checked; `channels/ChannelEditor.vue`; `App/SlideOverStack.vue`; `Documents/BatchDocumentUpload.vue`; `core/app/composables/useDirectusFiles.ts`; `core/app/assets/css/theme.css` | [x]   |
| 22      | **Escape leaves the composer for the panel.** When Escape blurs a composer with text, move focus to the panel instead of `<body>`; give `TiptapEditor` the same Escape pass-through as `ChannelEditor`; walk Escape in the request panel at 375 and 1440 (docked inspector), light and dark, with real keys. | H7 part | Sonnet 5.5 | §7 session 21 Not checked; `core/shared/escape-passthrough.ts`; `channels/ChannelEditor.vue`; `TiptapEditor.vue`; `App/SlideOverStack.vue`; `App/BottomSheet.vue` | [x]   |
| 23      | **Focus goes back to the row.** When the request panel closes, return focus to the row that opened it instead of `<body>`; check Escape at 820, and Escape in a page text field beside the docked inspector on a route that has one. | H7 part | Sonnet 5.5 | §7 session 22 Not checked; `App/SlideOverStack.vue`; `App/ResourceIndex.vue`; `pages/[slug]/admin/requests/index.vue` | [x]   |
| 24      | **Session 23's walk, finished.** Walk the focus return at 375 light and dark; close the top of two stacked panels and confirm focus lands in the one beneath; force a list re-render on close to exercise the 1.5s look-again path. | H7 part | Sonnet 5.5 | §7 session 23 Not checked; `App/SlideOverStack.vue`; `core/app/composables/useAppSlideOverStack.ts` | [x]   |
| 25      | **Wrap-up.** Two stacked panels opened by real clicks from a board home; every check the iOS Simulator can make (Safari and the installed app: focus return, Reduce Motion, bar colour, push, keys); D1–D3 recorded; §8's open items settled or handed to Peter as a device checklist. | —       | Sonnet 5.5 | §5; §7 session 24 Not checked; §8 Not verified; `Home/BoardNeeds.vue`; `public/media-probe.html` | [x]   |

Why this order: 1 is a question whose answer shapes 2 and 9. 2 and 3 are CSS and config, and serve the members most
likely to need them. 4 is the hinge for 5, 6 and 8. 10 is last because it may restyle content and should be argued from
a list, not found mid-sweep.

**Rules every session inherits**

- The house rules: husky runs `audit:all`; never raise an audit baseline; `ui/` stays stock, changes go in `App/`
  wrappers; theme tokens and `type-*` only.
- A surface feels instant only if its endpoint does not queue behind its own access check (E§5, a rule that came from
  HOA Connect's approvals endpoint). Sessions 5 and 9 touch chrome counts; time them the same way if they change a read.
- Check in the Browser pane on the demo orgs (`pnpm seed:demo`, Harborview Lofts and The Beaumont Residences) at 375,
  820 and 1440, light and dark, and write what was and was not checked into §7.

## 7. As built

One subsection per session, in Earnest's form: what changed, what was checked and how, what was not checked.

### Session 1 — Truth on a device (2026-11-27; device walk 2026-11-28 and 2026-11-30)

**What changed.**

- `public/media-probe.html`: Earnest's probe, copied unchanged but for its header comment. Static, no app code; it lists
  what the browser reports for `prefers-reduced-transparency`, `prefers-contrast`, reduced motion, inverted and forced
  colours, colour scheme and display mode, and four swatches that turn green only if CSS applies the query.
- `apple-mobile-web-app-title`: a default of "HOA Connect" in `core/nuxt.config.ts`, and per host in
  `useOrgBranding.ts` beside `theme-color`, from a new `homeScreenName` (settings title, then org name, then
  `companyName`). That is the chain the manifest's `short_name` uses, so the name iOS offers on Add to Home Screen
  matches the manifest. It is not `siteName`: on the platform host that falls back to `siteTitle`, "HOA Connect -
  Premier Property Management App", too long for an icon.

**Where `material-*` is applied: nowhere.** No `.vue`, `.ts` or `.js` file in `app/` or `core/` names `material-bar`,
`-menu`, `-sheet`, `-solid` or `-highlight` (grep, 0 files). The app wears the older aliases that share their rules in
`earnest-ui.css`: `glass-surface glass-surface--strong` (the sheet material) on 21 files, chiefly the `App/` wrappers for
dialog, sheet, popover, select, dropdown, tooltip, combobox, confirm and bottom sheet, plus the four auth forms;
`glass-surface` alone (the menu material) only in `Responsibilities/Map.vue` and `MapSlider.vue`; `glass-bar` (the bar)
only in `App/Nav.vue`; `glass-active-thumb` (the highlight) in 7; `glass-btn-primary` from `button-variants.ts`.

**Found for session 2.** The `prefers-reduced-transparency` block in `earnest-ui.css` lists `.material-bar`,
`.glass-bar`, `.material-menu`, `.material-sheet` and the toast, but not `.glass-surface` or `.glass-surface--strong`.
So every dialog, sheet, popover and menu keeps its blur under Reduce Transparency even in a browser that reports it.
Session 2 should rename the uses to `material-*` or add the aliases to every solid rule; either way the rule must name
what the templates name. (Only lines 1298–1413 were read; the scoped-blur block after them was not.)

**Checked, and how.** On the dev server: `/` serves one `apple-mobile-web-app-title` of "HOA Connect" (unhead keeps
one tag, the composable's); `/demo` serves "Harborview Lofts" and `/demo-classic` "The Beaumont Residences";
`/media-probe.html` answers 200 `text/html`; `/api/manifest.webmanifest` on the platform host has `short_name` "HOA
Connect". ESLint on both files (one existing warning, unused `route`) and `audit:all` (21 green). The Browser pane
refused the localhost tab this session, so checks were by `curl`; nothing here changes layout, so no 375/820/1440 pass.

**Not checked — Peter's device walk.**

- [x] Media probe (2026-11-30, iPhone, after `37f7ea7f` deployed). With Reduce Transparency, Increase Contrast and
      Reduce Motion each toggled, nothing changed: the only queries that matched were `prefers-contrast: no-preference`
      and `display-mode: browser`. So, as in Earnest, iOS gives a page neither `prefers-reduced-transparency` nor
      `prefers-contrast`; on iOS the Solid surfaces switch (session 2) is the only way to turn glass off. Two things
      Peter did not note: whether the page was reloaded after each toggle, and whether one run was from the Home Screen
      (`display-mode: browser` says the run reported was a Safari tab). WebKit does ship `prefers-reduced-motion`, so
      Reduce Motion not matching is unexpected; that one alone is worth one recheck with a reload.
- [x] `docs/push-verification.md`: the iPhone row passed on 2026-11-28 (subscribe, received closed, tap opens, badge
      sets and clears; the in-place second tap not tried). Desktop Chrome receives with a tab open once subscribed. Long-press shows no
      shortcuts on iOS, so session 9's launch intents are checkable only on Android or desktop Chrome. Found on the way and
      fixed in `68657de9`: a community reached as a path got the platform's manifest, and every static icon was missing.
- [x] Add to Home Screen on a community host offers the community's name, not "HOA Connect" (2026-11-30, on
      www.605lincolnroad.com): it offered "605 Lincoln Road - Premiere Office Space…". That is `homeScreenName` working
      as built: the org's settings title, the same string as the manifest's `name` and `short_name` (checked by `curl`).
      Two follow-ups it shows: a settings title is a page title, too long for an icon label, so `homeScreenName` wants
      a short name of its own (the org name, or a new field); and the icon is HOA Connect's, because
      `apple-touch-icon.png` and the manifest icons are static platform files. The page also has two
      `apple-touch-icon` links.
- [x] The haptic switch-checkbox from §8, on `/haptic-probe.html` (2026-11-28, iOS version and tab vs Home Screen not
      noted). **Ticks:** 1 (the visible switch), 3 (a `<label>` for a switch at opacity 0) and 4 (a label for a
      `display: none` switch). **No tick:** 2 (`navigator.vibrate`), 5 (script calls `label.click()`), 6 (script calls
      `input.click()`), 7 (row 5 from a 300ms timer). So iOS plays the haptic only when the person's own tap lands on
      the switch or its label; a flip from script does not, inside the tap's handler or after it. `useHaptic()`, which
      is called from script, cannot get an iOS path. What session 9 can build instead: a control whose tappable
      surface IS a `<label>` for a hidden switch (a toggle, a segmented control, a checkbox row) ticks on its own tap.
      Snaps, detents and swipes that land after the finger lifts cannot tick on iOS.

All in as of 2026-11-30; session 1 is ticked in §6 and §8 is updated.

### Session 2 — Solid surfaces (2026-11-27)

Run before session 1's device results, because it builds both halves either way: the media rules, for a browser that
reports the settings, and the switch, the only route on iOS if Earnest's finding holds here.

**What changed.**

- **Every blur answers both settings.** Each `@media (prefers-reduced-transparency: reduce)` block now reads
  `(prefers-reduced-transparency: reduce), (prefers-contrast: more)`, as in Earnest: Increase Contrast also makes the
  glass opaque. Twelve existing blocks across `earnest-ui.css`, `theme-app.css`, `SlideOverShell.vue`, `SlideOverStack.vue` and
  `SubNav.vue`.
- **The materials block names what the templates wear.** The block after Material v2 sets `--mat-bar-fill`,
  `--mat-menu-fill` and `--mat-sheet-fill` to 100% (`:root` and `.dark`), so each surface keeps its own ground (bar:
  elevated; menu and sheet: card) and stops showing through. It also drops the blur from `.glass-surface`,
  `.glass-surface--strong` and `.dark .glass-surface--strong`. Before, those three re-added their blur after the older
  block near the top of the file, so every dialog, sheet, popover, menu, the dock and the auth cards kept their glass
  under Reduce Transparency even where the browser reported it.
- **The public site too.** `.glass-widget`, `.landing-drawer`, `.landing-glass-btn` (earnest-ui.css), `.landing-blur-sm`
  / `-md`, `.landing-cta`, `.landing-dock`, the modern-theme widget (landing.css) and the drawer CTAs
  (`LandingDrawer.vue`) lose their blur. Controls over a photo take `--landing-solid-ground`, a near-black token in
  landing.css, so the white label holds on any image; the drawer and the dock take `--theme-bg-elevated`.
- **Increase Contrast edges reach the menus.** Reka writes an inline `outline: none` on every popper, which beat the
  edge rule, so menus, popovers, selects and comboboxes never got their edge. The edge is now `!important`, and the rule
  also names `.material-*`.
- **Solid surfaces.** Appearance gains a fourth row (`AppearanceSettings.vue`, `data-appearance-solid`). It is per device:
  `useSolidSurfaces` stores `app-solid-surfaces` in localStorage and toggles `data-a11y-solid` on `<html>`. A head script
  in `core/nuxt.config.ts` stamps the attribute before first paint on every page, the public site included. The key,
  the attribute and the script live in `core/shared/a11y/solid-surfaces.ts`.
- **The rules stay written once.** `core/build/postcss-solid-surfaces.ts` (Earnest's plugin, wired in
  `core/nuxt.config.ts` `postcss.plugins`) copies every block whose query uses either setting behind the attribute, at
  the original specificity. One change from Earnest: a selector that starts with `[data-` is no longer taken for
  `<html>`. Here `[data-slot="dialog-overlay"]` sits on the element, and treating it as the root left the dialog scrims
  blurred under the switch. Only `[data-tint…]` counts as the root now.
- **Tests.** `tests/build/postcss-solid-surfaces.test.ts` (Earnest's, plus the `data-slot` case) and
  `tests/build/solid-surfaces-coverage.test.ts`. The second fails if any blur in a stylesheet or Vue `<style>` (outside
  `ui/`) has no `backdrop-filter: none` twin under both settings, or if a block answers Reduce Transparency alone. It
  checks that the twin exists, not that it wins the cascade.

**Checked, and how.** In the Browser pane, signed in as the demo user on Harborview Lofts (`/demo`):

- The switch sets the attribute and the key. After a reload the head script (first script in `<head>`) has the
  attribute on before the app mounts.
- With the switch on, no element on the dashboard has a `backdrop-filter`: not with the Create menu open, not with
  Spotlight open. The bar, dock, pills and menu are opaque with a drawn edge; Spotlight's scrim is a flat 60% black.
- Checked at 375 dark, 820 light and 1440 light. With the switch off at 1440, the bar, pills and dock blur again.
- On the login page, test elements wearing every glass and landing class go opaque, light and dark, and the auth card
  goes from 92% to solid white.

Also run: `audit:all` (21 green, after the near-black moved into a token), `pnpm test` (310 files, 5033 tests),
`typecheck` (exit 0). A production build has 71 gated rules in the emitted CSS, unprefixed `backdrop-filter: none` kept.
The build ran out of memory at Node's default heap after writing the client CSS, and finished with
`NODE_OPTIONS=--max-old-space-size=8192`. Whether that OOM predates this session was not checked; Vercel builds with
its own memory.

**Not checked.**

- The media-query path itself: the pane cannot emulate either setting (§8), so only the attribute copies were exercised.
  The coverage test is what ties the two together.
- The public landing pages in the pane. Their classes were checked on test elements, not on a rendered community page.
- A slide-over and the bottom sheet open with the switch on. Their rules are in the coverage test, but they were not
  opened.
- On a device. Session 1's probe decides whether the media rules ever fire on iOS; whatever it says, the switch is the
  route there and wants one look on the iPhone.

### Session 3 — Motion that degrades (2026-11-27)

**What changed.**

- **A fade token.** `--motion-fade: 150ms` in `variables.css` and `DURATION.fade` in `core/shared/motion`, twinned like
  the rest (`motion-tokens.test.ts`). It is the one duration the reduced-motion block does not collapse to 1ms; the
  floor for everything else stays as it was.
- **Page push, pop and floor moves** (`main.css`): under reduced motion, no transform; the leaving and entering views
  cross-fade on opacity over `--motion-fade`. Before, they swapped with no transition at all. `motion-kit-a.test.ts`
  now pins the fade instead of `transition: none`.
- **Slide-over stack** (`SlideOverStack.vue`): this one was a bug. The panels' inline transition used a 400ms literal,
  which the token block cannot reach, so under reduced motion they still slid for 400ms on a linear curve. Now
  `usePreferredReducedMotion` (reactive) keeps every panel at the identity transform and moves only opacity over
  `DURATION.fade`. The panel behind keeps its 0.6 dimming, and the backdrop fades on the same timing. The unmount
  timers follow the fade (182ms, not 432ms). The shell's FLIP flight was already skipped under reduced motion.
- **Bottom sheet**: it already faded instead of rising; its 160 / 140ms fades now read `--motion-fade`.
- **`audit:easing`** (`scripts/audit-easing.ts`, in `audit:all`, ported from Earnest on `audit-kit`): counts every
  `cubic-bezier(` outside comments in `app/**` and `core/**`, except the five house tokens in `variables.css`, the JS
  home `core/shared/motion/index.ts` and `ui/`. **29 at HEAD → 16**:
  - Deleted as unused (no reader anywhere): `--bounce`, `--curve`, `--bounce2`, `--hoverEasing`, `--returnEasing`, and
    `--theme-transition-slower` (three definitions, plus its line in theme.css's reduced-motion block).
  - The four charts' settle (`0.22, 1, 0.36, 1` in Meter, Ring, Sparkline and StatusTrack) is now
    `var(--ease-out-expo)`, a near-identical expo-out.
  - theme.css's `var(--spring, cubic-bezier(…))` lost its fallback.
  - The 16 left are the landing site's editorial ease (landing.css, LandingNav, LandingDrawer), the
    `--theme-transition-*` scale in theme.css, and `Payment/Methods.vue`.

**Checked, and how.** In the Browser pane, signed in as the demo user on Harborview Lofts.

- **Page moves.** The reduced-motion rules were switched on through the CSSOM (§8). The push, pop, floor and neutral
  classes then compute to `opacity 0.15s`, `transform: none` and opacity 0 at the from/to poses. `--motion-fade` stays
  150ms while `--motion-page` drops to 1ms and `--spring` to linear. Before the switch, the push still computed
  `translateX(100%)` on the spring.
- **Slide-over.** `matchMedia` was stubbed to report reduced motion, and the stack was remounted by routing through a
  page on another layout. Opening a request through `?slide=request:…`, the panel stayed at the identity matrix. Its
  opacity read 0.11, 0.74 and 1.00 at 60, 110 and 250ms, with the backdrop in step. On close it read 0.89 and 0.15 at
  60 and 120ms, and was unmounted by 220ms. With the stub removed and the stack remounted, the same panel slid in on
  the spring (`translateX` 520px at 80ms, 80px at 200ms, settled by 700ms).
- **Sheet.** The served stylesheet carries the sheet's reduced-motion animations on `var(--motion-fade, 150ms)`.

Also run: `audit:all` (22 green, easing at 16), `pnpm test` (310 files, 5034 tests), `typecheck` (exit 0).

**Not checked.**

- A real Reduce Motion setting. The pane cannot emulate it, so the CSS was switched by CSSOM and the stack by a stub. On
  the iPhone, the media probe's reduced-motion swatch says whether iOS reports it to a page; Earnest's notes do not
  record that row.
- An actual page navigation under reduced motion. The computed rules were checked, and the settle hooks end on the
  shorter transition by construction, but no push was watched with the rules on.
- The bottom sheet opened under reduced motion: only its CSS was read.
- The charts on the new curve were not looked at; the change is a near-identical expo-out.

### Session 4 — Width classes and orientation (2026-11-27)

**What changed.**

- **One width decision.** `core/shared/layout/width-class.ts` holds the classes (`compact` < 640, `regular` 640–1023,
  `wide` ≥ 1024, Tailwind's `sm` and `lg`), the pointer kinds and their queries. `useWidthClass()`
  (`core/app/composables`) returns `widthClass`, `pointer` (primary `pointer:`, fine / coarse / none) and `isCompact`.
  The refs are module-level with one set of listeners, as in Earnest's `useAppsMode`; SSR says `wide` and `fine`.
- **One change from Earnest: no animation frame.** Earnest attaches one `requestAnimationFrame` after mount, to stay
  clear of hydration. A hidden pane (and a background tab) never runs that frame, so the dock stayed at `wide` until the
  tab was shown. Here a caller set up during hydration attaches on Nuxt's `app:suspense:resolve` plus a `setTimeout(0)`;
  a caller set up later (a sheet, anything under `<ClientOnly>`) attaches in setup and renders right on its first frame.
  No hydration warnings in the console.
- **The three sites read it**, and the 768 line is gone:
  - `Dock.vue`: four apps and an Apps button at compact only. From 640 to 767 the full row now shows (it was the phone
    dock). Magnification was a fourth width query (768 with `any-hover` and `any-pointer: fine`); it is now
    `!isCompact && pointer === "fine"`, the same line as the row.
  - `BottomSheet.vue`: the centred dialog from regular (640), per §4's "centred form sheet"; was 768.
  - `AccountMenu.vue`: the bottom sheet at compact, the popover above; unchanged at 639/640.
- **Safe-area tokens.** `--safe-top`, `--safe-right`, `--safe-bottom`, `--safe-left` on `:root` (`variables.css`), each
  `env(safe-area-inset-*, 0px)`. Chrome reads the tokens, not `env()`, so a check can set them to a phone on its side.
- **The insets, applied.** `App/Nav.vue`: the bar takes `--safe-top` and its 1rem / 1.5rem gutter is added to the side
  insets (`px-4 sm:px-6` moved into scoped CSS), so the glass still runs edge to edge. `layouts/auth.vue`: `main` and
  the footer pad by the side insets. `Dock.vue`: centred in the safe area (`left: calc(50% + (left − right) / 2)`) and
  `bottom: max(1rem, --safe-bottom)`. `BottomSheet.vue`: the frame pads by top and side insets, the scrim still covers
  every edge; the sheet panel keeps its bottom-inset padding; the dialog frame adds all four insets to its 1.5rem and
  the dialog panel drops its own bottom padding (it is off the edge).
- **The manifest turns.** `orientation: "portrait"` is gone from `buildManifest`; `pwa-manifest.test.ts` pins its
  absence.
- **A ratchet.** `tests/shared/width-class.test.ts` checks the classes and fails if any `.vue` or `.ts` under `app/` or
  `core/app` (outside `ui/`) opens a `matchMedia` on `min-width` / `max-width`, other than `useWidthClass`.
  `Org/Landing/LandingDock.vue` (the public site's dock, a 768 magnify gate) is listed as the one exception, not moved.

**Checked, and how.** In the Browser pane (hidden throughout), signed in as the demo admin on Harborview Lofts.

- **Upright phone, against HEAD.** At 375 × 812 the changes were stashed and the page probed, then restored and probed
  again. Both: dock 51–325 with five items and the Apps button, 15px off the bottom; bar padding 0 / 15 / 15, height 63;
  `main` padding 0; no horizontal overflow. No visual change, as the session asked.
- **The lines.** 639: phone dock. 640: the full row, eight apps, 106–534, with 106px either side; with Show app names
  on, 104–536, so D2 holds at 640 and nothing crowds. HEAD at 700 still showed the phone dock; this commit shows the
  row. Resizing live from 375 to 820 swapped the account menu from sheet to popover with no reload.
- **A phone on its side**, simulated: 844 × 390 with `--safe-left` / `-right` 47px and `--safe-bottom` 21px set on
  `<html>`. The bar box runs 0–836 while its content starts at 70; the page heading starts at 70; the dock is centred
  at 418 and 21px up. The UI kit's two sheets open as dialogs (regular width), padded 22.5 / 69.5 / 43.5, panels at
  185–651 and within 49–336 of 390 tall; the scrim covers 0–836 × 0–390.
- **Compact sheet**, with `--safe-bottom` 34px: bottom presentation, grabber, panel padding-bottom 34px, frame padding
  0.
- **1440**: popover account menu, full row, and a pointer move over the first chip magnifies the row.

Also run: `audit:all` (22 green), `pnpm test` (311 files, 5038 tests), `typecheck` (exit 0), ESLint on the changed
files (two old warnings in `Nav.vue`). The demo user's Show app names was turned on for the check and back off.

**Not checked.**

- A real device on its side, installed or in Safari. The insets were simulated through the tokens; whether iOS reports
  `safe-area-inset-top` above 0 with `apple-mobile-web-app-status-bar-style: default` was not read for. Turning the
  installed app needs the manifest change deployed and the app re-added; iOS may cache the old orientation.
- Pages and chrome outside the shell, dock and sheet: `SubNav.vue`, the slide-over stack, Spotlight, the channels and
  assistant panels, toasts, `UpdatePrompt.vue`, and the public landing site and `LandingDock.vue`. Those still read
  `env()` or nothing; a phone on its side may put their edges under the notch. Session 8 (inspector) and 5 (dock fold)
  touch some of them.
- The phone dialog at 390 tall with a long form: the UI kit's sheets fit, a real create form was not opened.
- Light and dark were not compared; nothing here touches colour. Screenshots were not taken; the pane was hidden, so
  sheet rises were stalled mid-animation (as §8 warns) and only geometry was read.
- `pointer` is not read by anything yet but the dock's magnifier; session 7's `--target-min` is its first real user.

### Session 5 — The dock gets out of the way (2026-11-28)

**What changed.**

- **The fold** (`App/Dock.vue`, compact only). Scrolling the page down folds the dock to one 52px circle, centred where
  the pill was, showing the app you are in (its icon and the active ring; with no active app, the grid icon and no
  ring) and a dot when anything is unread. It folds after 48px of downward travel, only past the top 40px and only on a
  page with at least 160px of scroll. It returns on 24px of upward travel, within 40px of the top, on a tap on the
  circle, on keyboard focus reaching the circle, on a route change and when the width leaves compact. It never folds
  while the Apps card is open. The scroll is clamped to the page, so the rubber band at either end is not travel.
  Folded, the pill is `inert` and the circle is the only stop; unfolded, the circle is `inert`.
- **Only the document's scroll counts.** One passive `scroll` listener on `window`, not Earnest's capture listener on
  the document. Channels (the immersive pages) scroll inside themselves, so the dock there never folds, which keeps the
  way across to the rest of the app.
- **Focus.** A tap or Enter on the circle opens the dock and focuses the open app's chip (`preventScroll`). Focus that
  arrives by keyboard (`:focus-visible`) does the same on its own; a pointer's focus waits for its click.
- **Two heights.** The fold is a transform, so the pill keeps its layout box and `--app-dock-h` holds while folded:
  the immersive page's foot padding reads it, and other pages pad by a fixed `pb-28`. `--app-dock-live-h` is new, set
  on `<html>` to 52px only while folded. The phone's toasts (`app.vue`'s `Toaster` offset) and the soft edge read it
  first, so they ride down with the circle.
- **The soft scroll edge** (`.app-scroll-edge` in `earnest-ui.css`, the one file allowed a blur). Compact only, not on
  immersive pages. A fixed band, full width, behind the dock (z 49), from the screen's foot to 28px above the dock's
  live top: the page blurs `--mat-blur-scrim` (6px) under a 72% wash of `--background`, both masked to nothing at the
  top, and the band's height eases with the fold. Under Reduce Transparency, Increase Contrast and the Solid surfaces
  switch it is a plain fade of `--background` with no blur. Earnest drops the edge under Increase Contrast; here one
  combined block keeps it as a fade, so the switch and the coverage test need nothing new.
- **Motion.** The pill shrinks into the circle (scale 0.3, the quick exit) while the circle grows out of it (from 1.6,
  on `--spring`). Under reduced motion they cross-fade in place on `--motion-fade`. No `requestAnimationFrame`
  anywhere (§8).

**Checked, and how.** In the Browser pane (hidden throughout), signed in through "Try the live demo" on Harborview
Lofts. Scroll events are throttled in a hidden pane, so each check scrolled with `behavior: 'instant'` and dispatched
the `scroll` event itself; CSS transitions were finished through `getAnimations()` before reading geometry.

- **375, the Dashboard (4,518px of scroll).** Folds at 200 on the way down. Up 10 and up 20 stay folded; up 25 opens.
  Down 55 folds again. At the end, a push 40px past it changes nothing. Up 200 opens; down 50 folds; 35 from the top
  opens.
- **Geometry, folded.** The circle is 162–214 × 745–797 (centred on 187.5, 15px off the bottom, as the pill was); the
  pill at opacity 0 still measures 59px, so `--app-dock-h` stays 59px while `--app-dock-live-h` is 52px. The edge goes
  102px → 95px. `main`'s bottom padding stays 105px throughout.
- **Tap.** Unfolds without moving the page (scroll stays at 300), the pill back at 51–325, and focus on the Dashboard
  chip. **Keyboard.** With the last input a key, focus on the circle unfolds it and lands, focus-visible, on the open
  app's chip. A real Tab could not reach the circle: the Nuxt devtools frame, between the footer and the dock in the
  DOM, takes Tab in dev.
- **Route change.** Folded on the Dashboard, then People from the dock: on `/demo/admin/members` the dock is open.
- **Apps card open.** 300px of scroll does not fold it.
- **A short page.** Vendors trimmed to 120px of scroll: no fold. Restored to 859: folds.
- **Channels** (`/demo/admin/channels`): no edge; the document does not scroll, so no fold.
- **820 and the desktop pane (724 wide).** Scrolled 600: no fold, no circle, no edge, no live height. Leaving 375 while
  folded unfolds it.
- **Light and dark** at 375, folded on the Dashboard: the circle wears the sheet material, its ring and dot. The "What
  needs you" cards soften into the edge above it.
- **Solid surfaces** (`data-a11y-solid` set on `<html>`): the edge's `backdrop-filter` goes from `blur(6px)` to `none`
  and it paints the plain fade.

Also run: `audit:all` (22 green, materials 0, css-colors 181, raw-buttons 288), `pnpm test` (311 files, 5038 tests,
the solid-surfaces coverage test included), `typecheck` (exit 0), ESLint on `Dock.vue` and `app.vue` (clean).

**Not checked.**

- A real iPhone: momentum scroll, Safari's own toolbar collapsing at the same moment, and whether the 48 / 24px
  thresholds feel right under a thumb. The scroll logic was driven by dispatched events, not a finger.
- The fold animating. The pane was hidden, so transitions were finished by hand and only end states were read;
  neither the shrink nor the reduced-motion cross-fade was watched.
- A toast while folded: the offset reads the live height, but no toast was raised.
- 1440: only 820 and the pane's own 724 were scrolled. Nothing in the fold runs above compact, and the edge and circle
  are not rendered there.
- No unit test pins the thresholds; they live in the component. If a later session moves the dock's logic into a
  composable, that is the place for one.

### Session 6 — Sheets (2026-11-28)

**What changed.**

- **One sheet, upgraded in place** (`App/BottomSheet.vue`), so its 24 call sites inherit everything. Shape still follows
  `useWidthClass()`: a bottom sheet at compact, the centred form sheet from regular.
- **Detents** (compact): `medium` 50dvh and `large` 88dvh (or `max-height`, which now caps large); `:detents` restricts.
  It opens at large. Drag anywhere on the header (grabber, title, empty space; its buttons, links and fields keep their
  clicks). Down from large settles at medium when the content is taller than medium plus 48px, otherwise dismisses; a
  pull past 260px or a 1.5px/ms fling skips medium. Down from medium dismisses; up from medium (60px or a fling) returns
  to large; from large an upward pull rubber-bands. The decision is `sheetDetentRelease` in `core/shared/motion/kit-b.ts`
  (unit-tested); `useSheetDrag` and `sheetRelease` are gone. Earnest's pinned-height snap is ported, so the top edge moves
  one way (§8).
- **A bug found on the way.** The rise keyframe filled `both`, and a filled animation outranks the inline transform, so
  the old grabber drag probably never moved the panel. The enter keyframes (panel, dialog, scrim) now fill `backwards`.
- **Unsaved changes.** Edits are tracked from `input` / `change` inside the panel (not `type="search"`, not under
  `[data-sheet-no-dirty]`); `:dirty` overrides. Escape, the backdrop, the ✕ and a dismissing drag ask "Discard
  changes?" through `useConfirm()` (Keep editing / Discard, destructive; `ConfirmDialog` is z-80 over the sheet's 70 and
  focuses Keep editing). The consumer's own Cancel and Save close without asking. `:confirm-discard="false"` on the
  account menu, What's new, the vote sheet, the stack-clear wizard and Site settings (its fields write straight into the
  builder's draft, so closing loses nothing).
- **Keys.** ⌘↩ / Ctrl+↩ submits the form the focused field belongs to, else the sheet's first, and does nothing while
  every submit button of that form is disabled. Only the topmost open sheet answers (a module-level stack). A key whose
  target is outside the panel (a Select's listbox, the discard confirm) is left to that layer. Escape now stops at the
  sheet: before, the slide-over stack's `window` listener also heard it, so one Escape closed both.
- **Focus and roles.** `role="dialog"` moved to the panel with `aria-labelledby` / `-describedby`. With a fine pointer the
  first field takes focus on open; with touch the panel does. The sheet now suspends the slide-over's focus trap while
  open, as Earnest's does.
- **The dialogs, sorted.** 51 `<Dialog>` uses outside the wrapper. 19 were record forms and moved onto the sheet, each
  with its fields in a `<form id>`, Cancel `type="button"` in the footer and the primary as `type="submit" form="…"`:
  category and document batch edit, new folder (Documents), new folder, rename and library sharing (Storage), save as
  template (Compose), board position (Members), vendor and invite PM (Settings › Property management), approve join
  request, start a discussion channel, move channel, the operator-console action (per-instance form id), new violation,
  the profile section editor, new/edit rule, the public "Get in touch" form and Site settings. 8 are not record forms
  and are tagged `allow-form-dialog`: the channel member picker, the AI prompt, both AI wizards, the attachment and file
  pickers, the account picker, and the UI kit's Dialog demo. The rest (about 24) are confirms and viewers and stay
  dialogs. `@keyup.enter` save handlers on single-line fields went, since Enter now submits once.
- **Existing sheets got forms** so ⌘↩ reaches them: expense pay, holder, holder correction, board term, charge
  correction, job, unit and meeting. Members' add/edit sheet did not (below).
- **Tests.** `tests/components/bottom-sheet-keys.test.ts` (11: Escape stops at the sheet, topmost only, teleported
  layers, persistent, the discard confirm, search and no-dirty exclusions, `:dirty`, `:confirm-discard`, ⌘↩ picks the
  focused form and respects a disabled submit). `tests/components/sheet-form-buttons.test.ts` fails if any button in a
  sheet that holds a `<form>` has no `type` (the shadcn Button has none, so it would submit).
- **Gates.** form-dialogs 27 → 0 (baseline lowered to 0). overlay-boxes 26 → 21, color-literals 567 → 559, page-h1
  41 → 40, baselines lowered to match (the moved dialogs carried them; whether all of it was this session's was not
  separated). Three agents moved the forms by file, to one recipe; each diff was read, three were opened.

**Checked, and how.** In the Browser pane (hidden), the dev server on 3001 (the pane only opens localhost through
`preview_start` with a URL; `navigate` is refused).

- **UI kit, 375** (its New announcement sheet is now a form): a 60px header drag springs back, 160px dismisses. With a
  900px spacer: large (top 97, 715 tall) → medium (top 406) → large → medium → dismissed. After typing, a drag, Escape
  and a backdrop click each ask; Escape on the confirm keeps editing and focus returns to the field; Discard closes;
  Cancel closes without asking; ⌘↩ submitted once. A fresh open is clean. Touch focuses the panel.
- **UI kit, 820**: centred, no grabber, first field focused, a header drag does not move it, the ✕ asks after typing.
- **New rule on Harborview Lofts**: 820 centred (91–721), Cancel `button`, Publish `submit`, title focused; ⌘↩ submitted
  once (intercepted, nothing saved); Escape after typing asked, Discard closed. 375 dark: bottom sheet at large with the
  grabber; a header drag settled at medium (top 406). 1440 light: centred 630 wide, title focused, Cancel closes.

Also run: `audit:all` (22 green), `pnpm test` (313 files, 5054 tests), `typecheck` (exit 0), ESLint on the sheet
and kit-b (clean); the agents ran ESLint on theirs (only old warnings).

**Not checked.**

- A real finger on an iPhone: drags were dispatched pointer events, and the snap was read at its end state with
  transitions finished by hand (pane hidden), so the pinned-height spring was not watched.
- A sheet over an open slide-over in the browser; the Escape rule is covered by the component test only.
- 17 of the 19 moved forms were not opened (New rule and, through the kit, the recipe were).
- [x] **Members' add/edit sheet has no `<form>`**, so ⌘↩ does nothing there. It holds child components that act on
  their own (posting pause, service history, delegation switches) whose buttons were not read for a `type`; wrapping it
  could turn one of them into Save. Same for the sheets whose body is a shared component (`RequestsRequestForm`,
  `PaymentChargeForm`, `DocumentsBatchDocumentUpload`): those components have no `<form>`. Done in session 17 (§7).
- [x] `sheet-form-buttons` reads templates only; child components inside a form are not followed (DateInput,
  HolderPicker and AppSortable were read by hand and are typed). It follows them since session 17 (§7).

**Follow-up fixes (same day).**

- **"Get in touch" keeps the public site's type.** The sheet's `#header` slot now passes `titleId` and `descId`, and
  the panel is always `aria-labelledby` / `-describedby` those ids. The inquiry form fills the slot with its eyebrow
  (the org name), a `landing-heading text-3xl` title and the `landing-lede`, as the dialog had them. Checked in Site
  preview at 820: the title computes to the page's own heading face (Bodoni on Harborview Lofts, 28px), the panel is
  labelled "Get in touch".
- **The sheet reads the width when it opens.** Once, at 375 after a resize from 820, the rules editor came up as the
  dialog until a reload, though `matchMedia` already said compact. It did not happen again on the rules page or the UI
  kit (both times the `change` events arrived), and Nuxt sets `isHydrating` false before calling
  `app:suspense:resolve`, so a missed attach is not shown either. Whatever missed, `useWidthClass()` now returns
  `refresh()`, which re-reads `.matches` (or attaches if nothing has, never during hydration), and the sheet calls it
  each time it opens. Checked by forcing the shared width class to `wide` at 375 through the composable's dev module:
  New rule still opened as a bottom sheet at large and the class read `compact` again. The component test pins the
  call on every open.

### Session 7 — Keyboard and pointer (2026-11-28)

**What changed.**

- **One registry**, ported from Earnest: the pure half in `core/shared/shortcuts.ts` (matching, key caps, menu-order
  grouping, and `liveRows`, which keeps the newest row per key combination and drops rows whose `when()` is false), the
  live half in `core/app/composables/useShortcuts.ts` (module-scope rows, one window `keydown` listener,
  `useShortcuts([...])` for the life of a component, `useShortcutsSheet()` for the list's open state, `isMacPlatform()`).
  ⌘ and Ctrl are both the mod key everywhere; ⌘ chords fire inside text fields, bare keys do not; a row whose `when()`
  is false leaves the key to the browser and drops out of the list. Keys a surface owns while open (the sheet's ⌘↩ and
  Escape, Spotlight's arrows) stay with it and are not rows.
- **The standard set**, per D3 (`App/KeyboardShortcuts.vue`, mounted once in `layouts/auth.vue` beside Spotlight):
  ⌘K Search (toggles Spotlight; Spotlight's own listener is gone), ⌘N New… (Spotlight on `new `, which the create verbs
  answer with every one this person may run, so their gates hold; admins only, otherwise the key stays the browser's),
  ⌘, Settings (`/account`, where Appearance and Notifications live; off on an org's own domain, where that page is on
  another host), ⌘/ Keyboard Shortcuts. **⌘F stays the browser's find-in-page.** `useSpotlight()` gained `seed` and
  `openWith(text)`; the field reads the seed once as it opens. The Nav's ⌘K hint now asks `isMacPlatform()`.
- **The ⌘/ list** is generated from the live rows in menu order (App · File · Edit · View · Go · Help), ⌘ glyphs on
  Apple platforms and Ctrl elsewhere, with a footnote for the form keys (⌘↩ saves, Esc closes). It is an
  `AppBottomSheet` (large detent only, no discard confirm), so it is a bottom sheet at compact and the centred sheet
  from regular. Rows are `--target-min` tall. ↩ carries U+FE0E: without it the pane's Android font drew a blue emoji
  tile. The caps are tinted from the text colour; on the dark sheet `--theme-bg-secondary` all but vanished.
- **Targets by pointer.** `--target-min` in `variables.css`: 44px, 28px under `(pointer: fine)` (the primary pointer,
  the same axis as `useWidthClass().pointer`). `.hit-target` in `theme.css` grows an invisible centred `::after` to that
  floor without changing the drawing. `.header-pill` carries it, so the Nav's + New, Search and Messages pills and the
  assistant panel's pills (32px drawn, shown from 640px, so on an iPad) take a 44px tap. Their spacing (8px in the Nav,
  6px in the panel) keeps one pill's box off its neighbour's drawn edge.
- **Hover only where something hovers.** `.header-pill:hover` and `.app-nav__icon-btn:hover` now sit under
  `(hover: hover) and (pointer: fine)`, so a tap does not leave them in the hover look; focus, open and active keep the
  accent ring. Tailwind's `hover:` already did this.
- **Tests.** `tests/shared/shortcuts.test.ts` (8): the mod key either way, extra modifiers fail, a symbol that needs
  Shift on the layout, fields, key caps, menu order, `liveRows`.

**Checked, and how.** In the Browser pane (hidden), this session's dev server on 3002, Harborview Lofts (slug `demo`) as
the admin. Keys were dispatched as `KeyboardEvent`s, as in Earnest.

- **1440 light**: ⌘/ opened the list, 420 wide, four rows in four groups (App Settings, File New…, Go Search, Help
  Keyboard Shortcuts) and the footnote; ⌘/ closed it. ⌘N opened Spotlight holding `new `, focus in the field, rows
  Invite Member through New Charge and Ask the assistant. ⌘K from inside the field took the dialog to `closed`, again to
  `open`, empty. ⌘, went to `/account` and closed Spotlight. `--target-min` read 28px; the header pills' `::after` was
  their drawn size (69×32, 180×32, 32×32). With the floor set to 44px by hand, the Messages pill's box measured 44×44 and
  `elementFromPoint` 3px outside its drawn edge landed on it on all four sides, 7px outside did not; with 28px it did not.
- **375 dark** (the pane emulates touch there): `--target-min` 44px; the list rose as a bottom sheet with the grabber,
  rows 44px; screenshot read after the glyph and cap fixes.
- **820 light**: the list centred (196–616), no grabber, focus inside; Ctrl+/ opened it; Escape closed it.

Also run: `audit:all` (22 green, every count at baseline), `pnpm test` (314 files, 5063 tests), `typecheck` (exit 0),
ESLint on the edited files (two old warnings in `Nav.vue`). The console's only error was a dev 404 for
`_nuxt/vue-sonner/style.css`, not this work.

**Not checked.**

- A real keyboard: the pane's own key path was not tried; every key was a dispatched event. Which browsers hand ⌘N and
  ⌘, to a page is still open (§8); Chrome keeps ⌘N in a tab, so ⌘N likely works only in the installed app.
- A real iPad: the 44px floor was forced by hand at 1440 and seen only through the pane's touch emulation at 375, where
  the header pills are hidden.
- Not swept: other controls under 44px on touch. `.hit-target` is the tool, applied where a control is found short.
- ⌘N for a board member or manager: `useCreateVerbs` gives verbs to admins only today, so for them ⌘N is the browser's.

### Session 8 — Inspector (2026-11-28)

**What changed.**

- **The gate.** `INSPECTOR_MIN_PX = 1280` and `INSPECTOR_QUERY` in `core/shared/layout/width-class.ts`: a line inside
  `wide`, not a fourth class. `useWidthClass()` returns `inspector` from the same listeners (SSR says false, so a cold
  `?slide=` paints modal for a frame and then docks, as in Earnest). The width-class ratchet still holds.
- **Docking** (`App/SlideOverStack.vue`, ported from E§6g). From 1280, with no fullscreen panel open: no scrim (it stays
  mounted at opacity 0 with no pointer events, so narrowing fades it back), no focus trap, no `aria-modal`, no body
  scroll lock. The top panel is `role="complementary"` named "Inspector"; the one beneath is `aria-hidden`, steps to
  `translate3d(-6%)` at opacity 0 with no pointer events, and the panel layer clips to the column plus 40px for the
  shadow. Escape closes only from inside the inspector or with nothing focused, and leaves an already-handled key
  alone. Crossing 1280 switches it live, open or not.
- **Fullscreen stays modal.** `App/SlideOverShell.vue` registers itself in `useSlideOverFullscreenPanels()` while
  `fullscreen` is set, keyed by instance uid; the page presentation never registers.
- **Width and room.** `INSPECTOR_WIDTH` (`min(40rem, max(28rem, 34vw))`) and `INSPECTOR_GAP` (24px) in
  `useAppSlideOverStack.ts`. The stack owns `--inspector-pad` on `<html>` (the width plus the gap while docked and open,
  `0px` otherwise, reset on unmount), because the dock is teleported to `<body>` and inherits nothing from the layout.
  Readers: `.app-main` and the footer (after `--safe-right`), the title outlet and sub-nav (`.app-inspector-pad` in
  `layouts/auth.vue`), the Nav's content (the glass bar still runs edge to edge), and the dock, which centres on what is
  left. Each moves on the spring, and not at all under reduced motion.
- **Selection, not navigation** (`useAppSlideOverStack.ts`). Docked, a same-type row re-points the inspector with
  `router.replace`; a row of the bottom panel's type clicked two deep starts it over on that row. The history marker
  now counts the slide entries above the page (the old `true` reads as 1), so after that reset Close steps back
  `go(-n)` past all of them. The marker helpers check for `history` alone (the server has none, and vitest has no
  `import.meta.client`), so the counting is under test.
- **Tests.** Five more in `tests/composables/useAppSlideOverStack.test.ts`: the count, docked re-point by replace,
  undocked still pushes, the reset from two deep and its `go(-2)`, the old boolean marker.

**Checked, and how.** In the Browser pane (hidden), this session's own dev server on 3007 (a throwaway launch entry,
removed afterwards), Harborview Lofts as the admin, Money → Charges. Transitions were switched off through the CSSOM
before reading geometry, as §8 warns.

- **1440 light**: a charge opened as a 490px complementary column from x=942, scrim opacity 0 with no pointer events,
  body not locked; `--inspector-pad` 514px on `main`, the title outlet and the sub-nav, 536px on the Nav's content; the
  table ran 30–888; the dock sat at 245–673, clear of the column. Another charge re-pointed it with `history.length`
  unchanged (3) and the marker at 1. Escape with focus in the page's search field left it open. One Close returned to
  `/demo/admin/payments` with the padding back to 0.
- **1279**: the same row opened the 630px modal (`role="dialog"`, `aria-modal`, scrim 1, body overflow hidden).
  Widening to 1280 while open docked it (435px, scrim 0, scroll unlocked); Escape with nothing focused closed it.
- **Depth 2**, through the router (no panel pushes another, and the board's approvals list is not on the admin home):
  `?slide=charge:…/task:none` drew the charge at -6%, opacity 0, `aria-hidden`, no pointer events, its left edge at 913
  inside the clip at 902; clicking a charge row then reset the stack to one panel with `history.length` unchanged.
- **1440 dark**: screenshot; the panel is `rgb(11 16 21)` with a visible seam. **375**: unchanged, a full-width modal
  dialog, no padding.

Also run: `audit:all` (22 green, every count at baseline), `pnpm test` (314 files, 5068 tests), `typecheck` (exit 0),
ESLint on the changed files (the two old warnings in `Nav.vue`).

**Not checked.**

- The real two-deep path through `push()` in the pane: the marker's count and the `go(-2)` Close are covered by the unit
  tests only. A board member's home (approvals that open both `approval` and `charge`) is where it happens for real.
- A real keyboard and screen reader on the complementary region; focus is no longer trapped, so where it lands on open
  was not walked.
- Pages with their own right-side fixed chrome (the channels and assistant panels, toasts, `UpdatePrompt.vue`): none
  read `--inspector-pad`. They sit at z-indexes of their own and were not opened beside the inspector.
- A fullscreen panel: none of the five registered panels sets `fullscreen` today, so the modal fallback is untested in
  the pane.
- Motion was not watched (hidden pane); only end states were read.

### Session 9 — Installed app (2026-11-28; device checks 2026-11-30)

**What changed.**

- **Declarative push.** `declarativePushMessage()` in `core/shared/notifications/push.ts` wraps the payload as WebKit's
  Declarative Web Push: `web_push: 8030`, `mutable: true` and a `notification` (`title`, `navigate`, `body`, `tag`),
  with the legacy top-level fields kept beside it. `sendPushToUser` sends that (`core/server/utils/push.ts`, `deliver`).
  Earnest builds `navigate` from one `appUrl`; HOA Connect has no single origin (each community has its own host), so the
  payload's own `url` decides: absolute (the caller passed an origin to `buildPushPayload`) → declarative, relative →
  the legacy shape alone, which Safari would otherwise reject. The declared body leads with the community's name, as
  `sw.js` does, so a notification Safari shows without the worker still says which building. `sw.js` (version 4) reads
  `notification` first and falls back to the legacy fields; it adds the name only to a legacy body, so it is never
  doubled. No `app_badge` field: the badge stays the worker's, as in Earnest. The subscription path is unchanged.
- **Launch intents.** Every shortcut's path already is its surface (Pay dues → `/{slug}/payments`, Requests, Documents,
  Channels → `/{slug}/admin/channels`), so the intent is only the param. `consumeLaunchParam()`
  (`core/shared/pwa/launch.ts`) reads `?source=pwa` / `?source=shortcut` and returns the query without it; a `source`
  that is not one of the two is left alone. `plugins/pwa-launch.client.ts` runs it once on the first page: it stamps
  `<html data-launch>` and drops the param with `router.replace`, so a reload, Back or a shared link carries no launch.
  Nothing read `source` before (grep).
- **Haptics on iPhone.** `App/HapticTick.vue`: a transparent `<label>` over its wrapper for a `display: none`
  `<input type="checkbox" switch>`, drawn only under `pointer: coarse`, emitting `tap`. Used by `AppSegmentedControl`,
  the one control that already called `haptic.selection()` on a tap: each item now sits in a `segmented__cell`
  (`role="none"`, what the thumb measures), with the button and, beside it, the tick. The selected item's tick is
  `idle` (no pointer events), so tapping it does nothing, as before. `useHaptic.ts`'s header now says there is no
  script path on iOS and points here. Detents, snaps and swipes (bottom sheet, map) keep `useHaptic()` alone: they
  land after the finger lifts and cannot tick on iOS.

**Two wrong turns, both found in the pane.**

- The launch `router.replace` sent on `router.isReady()` was dropped: Nuxt was still hydrating, and the URL kept its
  param. It now waits on `app:suspense:resolve`, as `useWidthClass` does.
- The first tick was `v-if`'d onto unselected items only. The switch never flipped (0 clicks reached it): the label's
  click listener selects, Vue re-renders in the microtask after that listener, the `v-if` removes the switch, and only
  then does the label hand the click to its switch. It stays mounted now (`idle`, not `v-if`). The first version also
  sat inside the `<button>`, invalid HTML, so the cell came in with the fix; whether a label in a button activates was
  not tested apart from the `v-if`.

**Checked, and how.** Dev server on 3000, Browser pane, signed in to Harborview Lofts.

- Launch: cold loads of `/demo/payments`, `/demo/requests`, `/demo/documents` and `/demo/admin/channels` with
  `?source=shortcut`, and `/demo?source=pwa`: each page renders (Documents, My Requests, Channels, Dashboard headings),
  the address ends without the param, and `data-launch` is set. `/demo/documents?source=email` keeps its param and no
  `data-launch`. The requests page took longer than 6s to hydrate in dev before the param went.
- Tick, at 375 (`pointer: coarse` emulated) on `/ui-kit`'s Tint control: the label is the top element over the
  unselected item; one tap flips its switch once (one `click`, one `change`), selects it once (one `vibrate` call,
  counted by a stub), and slides the thumb (3px → 57px). A second tap on the now-selected item lands on its text, not
  a label: no flip, no select. Tapping back works the same.
- Desktop (`pointer: fine`): the label is `display: none`; a click selects; ←, with the button focused, selects the
  first item and moves focus with it. Cell widths equal button widths on all five kit controls, fill mode included
  (three 292px cells); 375 dark screenshot: thumbs sit under the selected items.
- `pnpm test` (316 files, 5077 tests; new: `tests/shared/push-declarative.test.ts` 3, `tests/shared/pwa-launch.test.ts`
  4, the last checking that `start_url` and all four shortcuts carry a consumable param), `typecheck` (exit 0),
  `audit:all` (23 green), ESLint on the changed files (clean), `node --check` on `sw.js`.

**Not checked.**

- [x] **The tick on an iPhone** (2026-11-30). The Light / Dark / Auto segmented control on Appearance ticks on each
  tap. The switches on the same page (Tint, Show app names) do not, as expected: they are the stock shadcn `Switch`,
  which session 9 did not wrap.
- [x] **A declarative push on an iPhone** (2026-11-30). Send test on the deployed build arrives, and tapping it opens
  the app, so WebKit takes the extra keys without breaking delivery. Which path showed it (WebKit's declarative
  display or the service worker's fallback) cannot be told from the phone; the two show the same title and body.
  The test push (`/api/user/push/test`) goes through `sendPushToUser` with `url` set to `safeRequestOrigin(event)`, so
  on a deployed host it sends the declarative shape.
- [x] **Shortcuts from a launcher** (2026-11-30, Chrome app on the Mac). The Dock icon's menu lists the four, and each
  opens its page. Each opened a new window beside the open one; session 11 adds `launch_handler` so the open window is
  reused. Android not tried (none to hand).
- The 820 and 1440 widths were not looked at for the segmented control beyond the desktop click; Beaumont not opened.
- The shadcn switch, toggle group and checkbox rows do not tick yet; `AppHapticTick` is ready for them.

### Session 10 — Glass as a layer (2026-11-28)

**The list.** Every glass class in a template or `cn()` string under `app/` (`glass-surface`, `--strong`, `glass-ultra`,
`glass-bar`, bare `glass`, `glass-body`, `material-bar/-menu/-sheet`, `mat-blur-*`), plus every `earnest-ui.css`
selector that sets a `backdrop-filter`. No `.vue` file names `material-*` (as §1 said); the four materials reach
templates through their aliases. Of 36 uses, 34 are chrome and 2 are content, so the short path: fix, then gate. No
mockup, and nothing here needed Peter's yes.

- **Chrome, kept** (21 in `App/`): the shadcn wrappers (dialog, confirm, dropdown and its sub-menu, popover, select,
  combobox, sheet, tooltip), the bottom sheet, the channels panel, the dock's card, pill and fold, the update prompt, the
  Nav's `glass-bar`, the large-title bar, the sub-nav capsule, the slide-over's header, footer and scrim.
- **Chrome outside `App/`, kept and tagged** (13): the four auth cards (over the auth backdrop, as Earnest left its
  own), `LoadingOverlay` and the report dialog's scrims, the AI assistant panel (`glass-ultra`), the channel thread's
  search popover, Storage's floating bulk-action bar, and three swatches and the "+ New" menu in `ui-kit.vue`.
- **Content, fixed** (2): the Responsibilities map's Holders rail (`Map.vue`, a sticky grid column beside the map) and
  its "As of" slider (`MapSlider.vue`, a block above it) wore `.glass-surface` (menu glass) in the page. Both are
  `.ios-card` now; their scoped radius (1.25rem) still wins. Comments in both say why.
- **CSS-side.** Nothing content-shaped blurs from the stylesheet: `.ios-card` is opaque; `.glass-body` and `.glass`
  have no template users outside the kit; `.glass-widget` and `.landing-*` are the landing's own (`audit:materials`
  gates them by token).
- **Gate.** `audit:glass-content` (`scripts/audit-glass-content.ts`, in `audit:all`, so pre-commit) at 0: a glass
  class in a quoted string of an `app/**` .vue or .ts file, outside `components/ui/`, `components/App/` (the chrome
  primitives) and the landing scope, not tagged `allow-glass-chrome: <why>` on the line or up to five above (five, so
  a tag above a multi-line opening tag reaches its `class`). Comments are blanked; a string that reads as a sentence
  (a comma, a full stop, a capital first) is copy, not a class list. Run against the unfixed map files it reports the
  two. Earnest exempts `--strong` instead of a folder; here `--strong` also dresses popovers and bars, so the tag says
  what the surface is. `docs/ux-standards.md` gains a Glass row.

**Checked, and how.** In the Browser pane, a throwaway `hoa-s10` launch entry with Nuxt and the pane pinned to 3011
(removed afterwards), Harborview Lofts as the admin, `/demo/admin/responsibilities?view=map`.

- **1440 light**: rail and slider `rgb(255 255 255)`, `backdrop-filter: none`, radius 18.75px, the card ring and lift;
  the dock pill (`blur(20px) saturate(1.6)`) and the Nav (`saturate(1.8)`) keep theirs. Screenshot.
- **1440 dark**: both `rgb(21 29 37)` (the card ground) on the `rgb(11 16 21)` page, no blur. Screenshot.
- **820**: the rail a 255px column beside the map, the slider full width, no blur, no sideways scroll. **375**: both
  stacked at 345px, no blur, no sideways scroll.

Also run: `audit:all` (23 green, every count at baseline), `pnpm test` (314 files, 5068 tests), `typecheck` (exit 0),
ESLint on the changed files (clean).

**Not checked.**

- The member-side map (`/demo/responsibilities`) uses the same component and was not opened.
- The tagged chrome was classified by reading where each one sits, not opened one by one in the pane.
- Reduce Transparency and Solid surfaces on the two cards: they no longer blur, so those rules no longer reach them;
  not switched on to look.
- The rail is sticky under the chrome; it was not scrolled to see it pass under the Nav now that it is opaque.

### Session 11 — A community's own Home Screen (2026-11-30)

From the device walk: Add to Home Screen on 605 Lincoln Road offered its whole settings title under HOA Connect's icon,
and a Mac shortcut opened a second window.

**What changed.**

- `core/shared/pwa/app-icon.ts` (new, pure): `homeScreenName` (org name, then settings title, then `companyName`, then
  "HOA Connect"); `appIconUrl`, `parseAppIconFile`, `appIconSource` (icon, else logo), `staticAppIcon`,
  `communityManifestIcons`.
- `core/server/api/app-icon/[slug]/[file].get.ts` (new): `/api/app-icon/{slug}/{size}.png` and `maskable-512.png`. An
  icon is cropped square; a logo is trimmed and fitted to 80% of a white tile (60% for maskable, inside the safe
  circle); the PNG has no alpha, since iOS fills transparency with black. With neither, it redirects to
  `defaultIconId` or the static platform file. Unknown slug or size: 404. Cached an hour in the browser, a day at the
  CDN.
- The manifest lists a community's icons from that route and takes `short_name` from `homeScreenName`; `name` stays the
  settings title. `useOrgBranding` points `apple-touch-icon` at the same route and uses the same name. The platform
  host is unchanged.
- `buildManifest` adds `launch_handler: { client_mode: ["navigate-existing", "auto"] }`.
- `seo.metaDataFiles: false` in `core/nuxt.config.ts`: `@nuxtjs/seo` was adding an icon link for every icon file in
  `public/`, the second `apple-touch-icon` seen on the walk.

No community has `settings.icon` set today; 605 Lincoln Road and 1033 Lenox have logos, and the demo orgs neither (they
keep HOA Connect's icon).

**Checked, and how.** On the dev server by `curl`: 605 Lincoln Road's and 1033 Lenox's 180 render as opaque 180×180
PNGs (3 channels), looked at side by side with the maskable 512; `demo/180.png` redirects to `/apple-touch-icon.png`;
an unknown slug and `181.png` answer 404. `/605-lincoln` serves one `apple-touch-icon`
(`/api/app-icon/605-lincoln/180.png`) and `apple-mobile-web-app-title` "605 Lincoln Road"; its manifest has
`short_name` "605 Lincoln Road", nine route icons and the `launch_handler`. The platform host's login page keeps "HOA
Connect" and `/apple-touch-icon.png`, one link. `pnpm test` (317 files, 5085 tests; new
`tests/shared/pwa-app-icon.test.ts` 8), `typecheck` (exit 0), `audit:all` (23 green), ESLint on the changed files (the
existing unused `route` warning only). No layout changed, so no 375/820/1440 pass.

**Not checked.**

- [x] Add to Home Screen on 605 Lincoln Road offers "605 Lincoln Road" with its logo tile (2026-11-30, iPhone, after
  `ded17ec7` deployed; the old icon removed first). Live, by `curl`: the icon route answers 200 `image/png` on Vercel.
- [x] A Dock shortcut on the Mac reuses the open window (2026-11-30, Peter, after reinstalling 1033 Lenox's Chrome
  app on the deployed `f44c2c99`).
- [x] The route on Vercel: `/api/app-icon/605-lincoln/96.png` and `180.png` return 200 PNGs live (session 16, 2026-11-30).

### Session 12 — The public site is the community's (2026-11-30)

Asked after session 11: does the public site have its own SEO and PWA setup, and can an admin name the app? PWA and
branding are one setup for landing and app (`useOrgBranding`, from `app.vue`); the landings set their own SEO tags. The
check found the SEO wrong on a community's own domain and most of the SEO tab unread.

**What changed.**

- `core/server/plugins/site-config-tenant.ts` (new): on `site-config:init`, a host that `resolveOrgForHost` maps to a
  community pushes its own origin and name over the site config (priority 10). Before, www.605lincolnroad.com served
  `canonical` and `og:url` of `https://app.hoaconnect.info/`. A community reached as a path keeps the platform origin.
- `core/shared/seo/landing.ts` (new, pure) and `useLandingSeo` (new), used by both landings in place of their own
  `useSeoMeta`: title from the SEO tab's title, else the site title, else the org's name; description from the meta
  description, else the site description; share image from the SEO tab's image (cropped 1200×630), else the logo
  (fitted on white), else the platform's; `noindex` / `nofollow` from the two switches through `useRobotsRule`. The
  landing turns the title template off, so no "| HOA Connect - Premier Property Management App" follows. The old
  share image read `organization.logo` as a string; it never used the community's logo.
- **App name** (`block_settings.app_name`, new Directus field, varchar 40, in the metadata group; the policies already
  grant `*`): on Branding → Site Content, above Site Description. `homeScreenName` takes it first, then the org's name;
  the manifest's `short_name`, `apple-mobile-web-app-title` and `PUBLIC_ORG_FIELDS` carry it.

**Checked, and how.** On the dev server by `curl` (on `[::1]:3000`; Earnest's dev server holds `127.0.0.1:3000`):
as `X-Forwarded-Host: www.605lincolnroad.com`, `canonical` and `og:url` are `https://www.605lincolnroad.com/`; the
title is the SEO tab's own ("605 Lincoln Road - Premiere Office Space - Management Portal") with no platform suffix; the
share image is the logo URL. `/605-lincoln` on the platform host: the same title and image, canonical under the
platform origin. The platform host's canonical and `og:site_name` are unchanged. With `app_name` set to "605 Lincoln" by
hand in Directus, the manifest's `short_name` and the page's `apple-mobile-web-app-title` read "605 Lincoln"; set back
to null after. `pnpm test` (318 files, 5092 tests; new `tests/shared/seo-landing.test.ts` 6, App name cases in
`pwa-app-icon.test.ts`), `typecheck` (exit 0), `audit:all` (23 green), ESLint on the changed files (two existing
unused-variable warnings in `[slug]/index.vue`).

**After deploy (2026-11-30).** Live on www.605lincolnroad.com, by `curl`: `canonical` and `og:url` are the
community's domain, `robots` is `index, follow`, the share image is the logo card. Peter saved App name "1033" with
Site Title "Welcome to 1033 Lenox" on 1033 Lenox (one save, both fields in the Directus revision) and saw the Site
Title win. The page and `short_name` were right ("1033"); the manifest's `name` was still the Site Title, and Chrome on a
desktop or Android names the installed app from `name`. Fixed, and settled with Peter: the Site Title is for search
engines and the landing page and never names the app. `name`, `short_name` and `apple-mobile-web-app-title` are all
`homeScreenName`: App name, else the org's name (the title fallback is gone from it). On the dev server 1033 Lenox's
manifest reads "1033" for both, 605 Lincoln Road's "605 Lincoln Road".

**Not checked.**

- [x] The Branding form saves App name (Peter, deployed build; the revision shows `app_name` "1033").
- [x] After the `name` fix deployed (`f44c2c99`): 1033 Lenox's app, reinstalled, is called "1033" on the iPhone and
  on the Mac (2026-11-30, Peter).
- [x] `noindex` from the SEO tab on a production build: www.605lincolnroad.com served `noindex` in the meta and
  `X-Robots-Tag` (session 16, 2026-11-30). `nofollow` alone was not tried.
- `nofollow` from the SEO tab on a production build. Dev serves `noindex, nofollow` for the whole site
  (site config's non-production default), so the switches cannot be seen there.
- ~~The SEO tab's sitemap settings are still unread.~~ Read in session 13.
- A link shared from www.605lincolnroad.com in a messaging app, for the card.

### Session 13 — A community's own sitemap (2026-11-30)

The SEO tab saved `settings.seo.sitemap` (`change_frequency`, `priority`) and `no_index`, and nothing read the first.
On a community's own domain `/sitemap.xml` served the platform's sitemap on the community's origin: 36 URLs such as
`https://www.605lincolnroad.com/ops/health`, `/auth/login` and `/ui-kit`, none of them the community's.

**What changed.**

- `core/shared/seo/sitemap.ts` (new, pure): `communitySitemapEntries(seo)` is the landing (`/`) with the tab's change
  frequency (else weekly) and priority (the tab's string, else 0.5; junk or out of range falls back), or `[]` under
  No index. The landing is the only public page a community's domain has: every other slug route is behind sign-in
  (projects, feed, documents…) or is a sign-in form (signup, request-join, accept-invite).
- `core/server/plugins/sitemap-tenant.ts` (new): on `@nuxtjs/sitemap`'s `sitemap:input` hook (before it normalises the
  URLs), a host `resolveOrgForHost` maps to a community replaces the URLs with that community's, reading `settings.seo`
  in one Directus read. If that read fails, the landing with defaults, never the platform's pages. No multi-sitemap or
  `sources` config: the module already resolves URLs against the per-request site URL that `site-config-tenant.ts`
  pushes, and caches the XML per host (10 minutes, production only), so the hook is the whole change.
- `robots.txt` needed nothing: its `Sitemap:` line resolves against the same per-request site URL.

**Checked, and how.** On the dev server by `curl` (this worktree's server on `[::1]:3001`; see §8 for its `.env`):
as `X-Forwarded-Host: www.605lincolnroad.com`, `/sitemap.xml` lists one URL, `https://www.605lincolnroad.com/`, with
`weekly` and `0.5` (its saved settings); as `1033lenox.com` (no SEO settings) `https://1033lenox.com/` with the
defaults; `robots.txt?mockProductionEnv` on the community host reads `Sitemap: https://www.605lincolnroad.com/sitemap.xml`.
The platform host's sitemap still lists the same 36 URLs on its own origin, and its `robots.txt` the platform sitemap.
No index and other frequencies/priorities by unit test only (`tests/shared/seo-sitemap.test.ts`, 6). `pnpm test`
(319 files, 5098 tests), `typecheck` (exit 0, after typing the hook locally: the module's hook types do not reach the
layer), `audit:all` (green), ESLint on the changed files (clean).

**After deploy (2026-11-30).** Live by `curl`: www.605lincolnroad.com/sitemap.xml lists one URL,
`https://www.605lincolnroad.com/`, `weekly`, `0.5`; its `robots.txt` names that sitemap; app.hoaconnect.info still
lists its 36. 1033lenox.com redirects to www.1033lenox.com, which is another app on Vercel (no `/api/version`), so
its sitemap is not HOA Connect's.

**Not checked.**

- [x] No index on a live community: 605 Lincoln Road, session 16 (§7 session 15).
- [x] Search Console reading the community's sitemap: Success, 1 page (session 16, §7 session 15).
- [x] The platform's own sitemap still lists sign-in-only pages (`/ops/*`, `/ui-kit`, `/dashboard`): fixed in session 15.
- [x] No index on a community: an empty sitemap on 1033lenox.com's host (session 15, on the dev server).

### Session 14 — Toggles tick on iPhone (2026-11-30)

Session 9 made the segmented control tick; every on/off switch (45 of them, in 24 files) was still the stock shadcn
`Switch`, a `<button role="switch">` that iOS never ticks for.

**What changed.**

- `app/components/App/Switch.vue` (new, `<AppSwitch>`): the shadcn `Switch` (untouched in `ui/`) in a positioned span
  with `AppHapticTick` beside it. Same props and emits (`SwitchRootProps`, forwarded as `ui/switch` does); attributes
  (`aria-label`, `id`, `data-*`, a consumer's `@click.stop`) go to the switch, not the span. Under a coarse pointer the
  tap lands on the tick's label, the hidden native switch flips and ticks, and the tap then clicks the shadcn switch from
  script, so it flips through its own handler and its click travels up the page as before. The label's own click is
  stopped at the span, so a row that toggles on click (Appearance) or a menu item around the switch hears one click, not
  two. Disabled: the tick is `idle` and stays mounted.
- Every `<Switch>` (45 tags) and the four `@/components/ui/switch` imports moved to `<AppSwitch>`.
- `scripts/audit-raw-switches.ts` (new, in `audit:all`, gate at 0): a `<Switch>` tag or a `ui/switch` import outside
  `ui/` and the wrapper fails the commit.

**Checked, and how.** In the Browser pane at 375 (mobile preset: `pointer: coarse` matches, the tick label is drawn
and is what `elementFromPoint` finds over the switch), counting `click` on the hidden input and `data-state` changes
on the shadcn switch: on `/ui-kit` a tap on the v-model switch and on a module switch each gave one input click and
one flip. On `/account` → Preferences (demo account), "Show app names", whose row toggles on click and whose switch
has `@click.stop`: two taps, one input click and one flip each, on then off. At desktop width (`pointer: fine`, label
`display: none`): a mouse click flipped it once with no input click; Space on the focused switch flipped it back.
`pnpm test` (319 files, 5098 tests), `typecheck` (exit 0), `audit:all` (24 green), ESLint on the changed files (two
existing warnings: a prop mutation in `BlockCard.vue`, an unused import in `EmailComposePage.vue`).

**After deploy (2026-11-30): the update banner that would not go away.** Peter's iPhone showed "A new version is
available" again after every Refresh, so it was never on the new build to try the tick. Two causes. The deploy rolled
over for a minute or two, with `/api/version` answering from the old deployment and `/api/landing/*` from the new one,
which is expected and brief. The lasting one: the update plugin raised the banner on any response whose `x-app-build`
header differed from its own build, and the landing's weather (`max-age=1800`) and gallery (`max-age=600`) answers sit
in the browser's HTTP cache with the header of the build that served them. After Refresh the new page read the cached
weather, saw the old build and raised the banner again, until the cached copy expired, and today's deploys came every
40 minutes or so. Fix in `core/app/plugins/app-update.client.ts`: a mismatched header now only runs the
`/api/version` check (never cached), and the banner shows when that check disagrees. Not reproduced on a device: the
fix is from reading the headers live (`curl -D -` on both landing endpoints) and the plugin. It runs in production
only (inert in dev), so it can be seen only after the next deploy.

**Not checked.**

- [x] The tick on an iPhone: Account → Preferences → Show app names ticks (Peter, 2026-11-30, on `2.1.49616e6`).
- [x] The update banner clears: the phone reached the fixed build and stayed on it (same check).
- A disabled switch under a coarse pointer (idle tick, tap falls through), and a switch reached through an outside
  `<Label for>` (it flips through the shadcn switch and does not tick; only the switch itself carries the tick).
- The other 22 files' switches one by one; they are the same tag with the same props.

### Session 15 — The platform's own sitemap (2026-11-30)

app.hoaconnect.info/sitemap.xml listed 36 URLs, every route in `app/pages` without a parameter: `/dashboard`,
`/ops/health`, `/settings/subscription`, `/ui-kit`, `/auth/reset-password`, and the marketing pages that 404 on this
host (`/property-managers`, `/your-data`, `/experimental`). Four of them are pages a stranger can use.

**What changed.**

- `core/nuxt.config.ts`: `sitemap.include` is an allowlist, `/`, `/signup`, `/auth/login`, `/auth/register`. An
  allowlist rather than an exclude list, so a new sign-in page stays out without anyone adding it.
  `/auth/forgot-password` is public but a utility, and `/auth/reset-password`, `/unsubscribe`, `/accept-invite` only
  work from an emailed link, so all are left out.
- Why `/` stays: `@nuxtjs/sitemap` applies `include`/`exclude` (and route rules' `sitemap: false`) after the
  `sitemap:input` hook (`builder/sitemap.js`, `resolveSitemapEntries` then `nitro.js`), so it filters the URLs
  `sitemap-tenant.ts` has already swapped in for a community's domain, and those are just `/`. Dropping `/` would
  empty every community's sitemap. On the platform host `/` sends a visitor to `/auth/login`, so it is listed.
- `core/server/plugins/sitemap-tenant.ts` is untouched.

**Checked, and how.** On the dev server by `curl` (`[::1]:3000`): the platform host lists 4 URLs, `/`, `/signup`,
`/auth/login`, `/auth/register`. As `X-Forwarded-Host: www.605lincolnroad.com`, one URL, its landing, `weekly`, `0.5`,
the same as session 13. 1033 Lenox (a test org, no SEO settings) with `settings.seo` set to `{ "no_index": true }`
in Directus: as `1033lenox.com`, an empty `<urlset>`. Its `seo` was then put back to `null`, and it lists its landing
again. `typecheck` (exit 0), `audit:all` (24 green), ESLint on `core/nuxt.config.ts` (clean), `pnpm test` (319 files, 5098 tests).

**After deploy (2026-11-30).** Live by `curl` on `hoaconnect-8h3i8bs0x` (Ready 13:12 EST): app.hoaconnect.info/sitemap.xml
lists 4 URLs, `/`, `/signup`, `/auth/login`, `/auth/register`, and www.605lincolnroad.com/sitemap.xml lists one,
`https://www.605lincolnroad.com/`. A first `curl` a few minutes earlier still showed the 36: the deploy carrying this
commit was building, and the previous one was serving.

**No index on 605 Lincoln Road's live domain (session 16, 2026-11-30).** In Directus, its `block_settings` row's `seo`
was set to `{ "no_index": true }` at 18:24:59 UTC. By `curl` on www.605lincolnroad.com:
- The landing switched at once: `<meta name="robots" content="noindex">` and an `X-Robots-Tag: noindex` header.
- `/sitemap.xml` was an empty `<urlset>` by 18:25:07 (generated 18:25:07), with no 10-minute wait. The module's
  per-host cache lives in each function instance's memory, and that request reached an instance with no copy, so it
  rebuilt. Repeat requests then served the same copy (`cache-control: public, max-age=600`, `x-vercel-cache: MISS`),
  so 10 minutes is the most a stale sitemap lasts, not a fixed wait.
- `robots.txt` stayed `# nuxt-robots (indexable)`, `Disallow:` empty, with its `Sitemap:` line. That is what noindex
  needs: a crawler blocked by robots.txt would never fetch the page and see its noindex.

`seo` was then put back as it was (title, meta description, sitemap `weekly` / `0.5`) at 18:25:33. The landing read
`index, follow, …` straight away. The sitemap kept the cached empty copy until that copy expired. At 18:36:01 it listed
`https://www.605lincolnroad.com/` again, `weekly`, `0.5`.

**Not checked.**

- [x] Live by `curl` after deploy: app.hoaconnect.info's 4 URLs and www.605lincolnroad.com's one (above).
- [x] No index on a community's live domain: 605 Lincoln Road, session 16 (above).
- Search Console reading the shorter sitemap. Session 16 (2026-11-30): domain properties `605lincolnroad.com` and
  `hoaconnect.info` were added to Search Console, which had none before. Then `https://www.605lincolnroad.com/sitemap.xml`
  and `https://app.hoaconnect.info/sitemap.xml` were submitted. Both first read "Couldn't fetch", 0 discovered pages,
  which a brand-new submission often shows before Google's first real fetch. Fetched as Googlebot by `curl`, both
  return 200 `text/xml` (605 Lincoln Road's lists 1 URL, the platform's 4). Re-check their status and discovered pages.
  Re-checked later the same day: `605lincolnroad.com`'s sitemap reads **Success**, last read Nov 30, 1 discovered page
  (its landing). `hoaconnect.info`'s still reads "Couldn't fetch", 0 pages, with no "Last read" date, so Google has not
  tried it yet. As Googlebot by `curl`, `app.hoaconnect.info/sitemap.xml` returns 200 `text/xml` with
  `x-robots-tag: index, follow`, and its `robots.txt` (and www.hoaconnect.info's) allows all and names it. Tick this
  once it reads Success with 4 pages. If it shows "Couldn't fetch" with a "Last read" date, that is a real failure.

**A community's favicon is its own (session 16).** The new `605lincolnroad.com` property showed Search Console's
generic globe. Google's favicon service had nothing for the domain yet (404 for `605lincolnroad.com` and its `www`,
also for `app.hoaconnect.info`; `hoaconnect.info` already had one). Worse, a first crawl would have found the
platform's: www.605lincolnroad.com/favicon.ico was byte-for-byte HOA Connect's, because a community with a logo but
no icon fell back to `/favicon.ico`, while its touch icon already used its own tile.
- `faviconLink` (`core/shared/pwa/app-icon.ts`) picks one `<link rel="icon">`. It uses the community's icon if it has
  one. Otherwise, for a community, its `/api/app-icon/{slug}/96.png` tile (its logo on white, the touch icon's
  source). Otherwise the platform's Directus icon, then `/favicon.ico`. `useOrgBranding` emits that link alone in
  place of the old pair, which named one URL as both `image/x-icon` and a 32px PNG.
- 96px: Google shows a favicon only when it is square and a multiple of 48px, and 96 is a size the icon route
  already renders. A community's own icon from Directus is asked for at 96 too, not 32.
- Checked on the dev server by `curl`: as `X-Forwarded-Host: www.605lincolnroad.com` and at `/605-lincoln`, one
  `<link rel="icon" href="/api/app-icon/605-lincoln/96.png" type="image/png" sizes="96x96">`; that file is a 96×96
  PNG of its "605 / Lincoln Road" logo on white. The platform's `/auth/login` keeps `/favicon.ico` (`image/x-icon`).
  `typecheck` (exit 0), `pnpm test` (319 files, 5102 tests), `audit:all` (24 green), ESLint (no new findings).
- After deploy (2026-11-30, live 19:12 UTC, about 4 minutes after the push): www.605lincolnroad.com links
  `/api/app-icon/605-lincoln/96.png` (200 `image/png`) as its one icon, and app.hoaconnect.info/auth/login keeps
  `/favicon.ico`.
- A bolder icon (session 16): the tile drew the logo's thin "605" faintly. 605 Lincoln Road now has its own icon,
  "605 Lincoln Road Icon" (`948a79e5-5454-40da-b5d1-69ecafae8067`, in the logo's folder), set as its
  `settings.icon`. It is the logo's own "605", strokes thickened, charcoal `#2b2b2b` on white, 1024×1024. "LINCOLN
  ROAD" is left out because it cannot be read at favicon size. Its logo is unchanged. Live by `curl`: the landing's
  icon link is that asset at `?width=96&height=96&format=png` (200, 96×96 PNG), and
  `/api/app-icon/605-lincoln/180.png` renders the same mark (`max-age=3600`).
- Not checked: Search Console showing the icon once Google crawls the landing.

### Session 17 — ⌘↩ in every sheet form (2026-11-30)

Session 6 left four sheets without a `<form>`, so their ⌘↩ did nothing: Members' add/edit, and the three whose body
is a shared component. Every button inside was read first, child components too, and typed.

**What changed.**

- **Members' add/edit sheet.** The member's own fields (name, email, phone, company, type, role, unit, status) are
  `<form id="member-form">`; the footer's Save is `type="submit" form="member-form"`, Cancel `type="button"`. Service
  history, Helps with and Posting stay **outside** that form. They save themselves, so Enter or ⌘↩ in them must not
  save the member. What they hold: Service history has links only; Helps with is `AppSwitch`es (reka renders
  `type="button"`); Posting's "Lift pause" and "Pause posting" were typeless and are now `type="button"`.
- **The pause form is a form.** `RestrictionsPauseForm` was a `<div>` "because the member sheet may be a form". With
  the member form beside it rather than around it, it is now its own `<form>`, with "Pause posting" as its submit.
  ⌘↩ in its note pauses (the sheet picks the focused field's form) and does nothing while "Pause posting" is
  disabled.
- **`RequestForm`, `ChargeForm`, `BatchDocumentUpload`** have a `<form>` root, `@submit.prevent` calling the old save,
  with the primary `type="submit"` and every other button `type="button"`. RequestForm's type pills and the channel
  editor's toolbar, the file pickers and DateInput were already typed. In the batch upload, Clear All, Retry Failed,
  Cancel and each file's remove ✕ (now labelled "Remove {title}") are typed. The new-category field's
  `@keyup.enter` became `@keydown.enter.prevent`, so Enter there creates the category instead of uploading the queue.
- **`novalidate` on all five forms.** The save handlers were the only check before, and stay so. Without it Save
  would newly refuse a member with no email (`required` was on the field, unenforced), and a request's currency
  field (a number input, step 1) would refuse cents.
- **`sheet-form-buttons` follows child components.** A tag resolves to its file by Nuxt's auto-import name
  (directory prefix + file name, a repeated leading word dropped), and the walk continues through each child's
  template. A sheet whose `<form>` lives in a child (the requests pages) now counts as holding a form. AppButton is
  not followed (it is the button the test reads). A child's dialogs, menus and nested sheets are skipped: they
  teleport to `<body>`, out of the form. The tag pattern now reads past a `>` inside a quoted attribute
  (`v-if="n > 0"` cut a tag short before its `type`). Checked by removing `type` from PostingPause's "Lift pause" and
  ChargeForm's Cancel: both were reported, by sheet and via which component.
- **`.claude/launch.json`**: `NUXT_PORT=${PORT:-3000}`. With Earnest on 3000 (IPv4), the pinned 3000 bound IPv6
  `[::1]:3000` while the pane was sent to the assigned 3003, which refused. 3000 stays the default.

**Checked, and how.** In the Browser pane (hidden), this session's dev server on 3003, Harborview Lofts through "Try
the live demo". A capture-phase `submit` listener on `document` recorded and stopped each submit, so nothing was saved.
⌘↩ was dispatched as a `keydown` on the focused field.

- **Members, edit Daniel** (a non-admin, so Helps with and Posting render): 13 buttons in the sheet, all typed; the
  member form holds the 9 fields and Save only. ⌘↩ in First name submitted `member-form` with Save as the submitter.
  Pause posting opened its form (calendar, Until-lifted switch and Cancel `button`, Pause posting `submit`): ⌘↩ in
  the empty note did nothing; with a note, ⌘↩ submitted the pause form, not the member.
- **New request (admin requests)**: 15 buttons, all in the form, only Submit request `submit`. ⌘↩ in an empty title
  did nothing (disabled); with a title it submitted once, and ⌘↩ in the description editor submitted once too.
- **New charge (Finances)**: the Recurring switch toggled twice without submitting; ⌘↩ on the empty form did nothing;
  with a member, title and 125.50 it submitted once ("Create charge").
- **Batch upload (Documents › File library)**: ⌘↩ with an empty queue did nothing; after a file was added, ⌘↩ in its
  title submitted once ("Upload 1 File").

Also run: `pnpm test` (319 files, 5104 tests), `typecheck` (exit 0), `audit:all` (24 green), ESLint on the six
components and the test (only the three old unused-variable warnings).

**Not checked.**

- A real keyboard: ⌘↩ was dispatched, so implicit submission by plain Enter in a single-line field (the browser's
  own) was not exercised; nor was the new-category field's Enter.
- 375 and dark: the sheets' layout did not change, and only 1440 (the pane's default) was used.
- The Categories tab's "Upload Documents" is `DocumentCategoryView`'s own shadcn `Dialog`, not a sheet, so ⌘↩ does
  not reach it. It now holds a form too, so Enter in a title field uploads there as well.
- The channel editor's six toolbar buttons have no accessible name (seen in passing; not this session's).

### Session 18 — The last upload dialog becomes a sheet (2026-11-30)

**What changed.**

- **Categories › Upload Documents** (`DocumentCategoryView`) opens `BatchDocumentUpload` in `AppBottomSheet`
  (`size="lg"`), as `DocumentsPage` does: title and description moved to the sheet's props. The shadcn `Dialog`
  imports stay for the delete confirm.
- **`audit:form-dialogs` follows child components.** The component graph that `sheet-form-buttons` walked moved to
  `scripts/lib/vue-components.ts` (`nuxtName`, `componentIndex`, `reachedTemplates`, `inPage`); the test now imports
  it, unchanged in behaviour. `findFormDialogs(src, children?)` reads a Dialog's body and, when it holds no control of
  its own, every child template it reaches (each with its own teleported overlays cut), and names the child that
  holds the form: `… (form in DocumentsBatchDocumentUpload)`. With the old `DocumentCategoryView` stashed, the audit
  reported it at line 636. A unit case in `audit-matchers.test.ts` covers following and not following.
- **What else it found (4), now 0, baseline unchanged at 0.**
  - The unit page's pet / vehicle / lease form (`admin/units/[id].vue`) moved to `AppBottomSheet` (title "Add pet",
    "Edit lease"…). `UnitsPetForm`, `UnitsVehicleForm`, `UnitsLeaseForm` have a `<form novalidate
    @submit.prevent="submit">` root, Save/Add `type="submit"`, Cancel and the lease's "Choose the PDF" `type="button"`.
    `sheet-form-buttons` now reads this sheet too and passes.
  - Three Stripe checkouts (`[slug]/payments`, `payments`, `settings/subscription`) are tagged
    `allow-form-dialog`: the card fields are Stripe's iframe, so the sheet's dirty check and ⌘↩ cannot see them, and
    it is a payment, not a record form.
- **Channel editor toolbar named.** Bold, Italic, Strikethrough, Bulleted list, Numbered list (`aria-label`, `title`,
  and `aria-pressed` from `editor.isActive`), and the paperclip "Attach files" ("Uploading…" while busy), in both the
  toolbar and the no-toolbar corner. `StorageFilePickerButton` gives an icon-only button its title as `aria-label`
  ("Attach from library").

**Checked, and how.** Browser pane (hidden, 1024×768), this session's dev server on 3003, Harborview Lofts demo. Plain
Enter and ⌘↩ were pressed with real keys (`computer` key action) in a focused field. A capture-phase `submit` listener
on `document` recorded and stopped each submit; on the Categories tab `fetch` was also stubbed to reject non-GET
requests, so nothing was saved.

- **Categories › Upload Documents**: opens as the sheet (centred at this width) with its `<form>`. Enter in the
  new-category field made one category POST (blocked) and no submit. With a file queued, Enter in its title submitted
  once ("Upload 1 File"), and ⌘↩ once more. Escape with a file queued raised "Discard changes?"; Keep editing kept it.
- **Members › Add Member**: Enter in First name submitted `member-form` once, Save as submitter.
- **New request (admin requests)**: Enter in the empty title did nothing (Submit disabled); with a title, once.
- **New charge (Finances)**: Enter in the title with no member or amount did nothing; with Ava Bennett and 125.50,
  Enter in Amount submitted once ("Create charge"); `novalidate` let the cents through.
- **Unit 101 › Add pet**: opens as the sheet titled "Add pet"; Enter in the empty name did nothing, with "Bella" once
  ("Add pet"); Escape raised "Discard changes?".
- **Channel editor** (in the request sheet): the five toolbar buttons and "Attach files" read their names in the DOM.

Also run: `pnpm test` (319 files, 5105 tests), `typecheck` (exit 0), `audit:all` (24 green), ESLint on the changed
files (only six old warnings: unused vars, ternary-as-statement in the unit page).

**Not checked.**

- The pause form has only textareas (notes), so it has no single-line field: Enter there is a newline.
- Members' edit sheet (Add was used; the form is the same), the vehicle and lease sheets (same shape as the pet's),
  and the File library's batch upload (the same component as the Categories one).
- 375, 820 and dark: only 1024 was used. A screen reader was not run over the toolbar.
- "Attach from library" did not render in the request sheet (no upload source there), so its `aria-label` was read
  from the source only.

### Session 19 — Session 18's walk, finished (2026-11-30)

Session 18 left every sheet but the first unwalked at 375, 820 and dark, and four sheets unpressed. This session
walked all seven at the three widths in both schemes and pressed plain Enter and ⌘↩ in each.

**What changed.**

- **The batch upload's file row was white in dark.** `BatchDocumentUpload`'s queued-file row was `bg-white`, so in
  dark it was a white card holding the title in pale `t-text-secondary` (seen at 820, both upload sheets). It is
  `t-bg-elevated` now. The rest of the component's literal blues, greens and reds moved to tokens at the same time:
  the drop zone's drag and hover washes (`bg-blue-50`, a light wash on a dark sheet) to `primary/10` and `primary/5`;
  the row's uploading / done / failed states and their icon bubbles to `primary`, `success` and `destructive` at
  /10–/15; the progress bar, "click to browse", "Create New Category", the error line and the remove ✕'s hover to the
  same tokens; the Create Category button to `bg-primary text-primary-foreground`.
- **Members' edit sheet said "Adding a member".** The description was the Add copy in both modes. Editing now reads
  "Save keeps the member's details. The sections below them save as you change them.", which is also the rule
  session 17 built (Helps with and Posting sit outside `member-form`). Add is unchanged.

**Checked, and how.** Browser pane (hidden), this session's dev server (3003, then 3001 after a restart), Harborview
Lofts through "Try the live demo". `resize_window` set 1440×900, 820×1180 and 375×812, each with `colorScheme` light
and dark; animations were finished (`getAnimations().finish()`) before every screenshot, since the hidden pane stalls
transitions and the first dark frame of the upload sheet was mid-fade. Plain Enter and ⌘↩ were real keys
(`computer` key action) in a focused single-line field; a capture-phase `submit` listener on `document` recorded and
stopped each submit, so nothing was saved. On the Documents page `fetch` was also stubbed to reject non-GET requests.

| Sheet | Field pressed | Empty / disabled | Enter | ⌘↩ | Widths × schemes |
| ----- | ------------- | ---------------- | ----- | -- | ---------------- |
| Categories › Upload Documents | queued file's title | — | once, "Upload 1 File" | once | all six; dark row fixed |
| File library › Batch Upload Documents | queued file's title (at 375) | — | once | once | all six; same fix |
| Unit › Add pet | name, breed | Enter in empty breed: nothing | once, "Add pet" | once | all six |
| Unit › Add vehicle | make, plate (at 375) | Enter in empty make: nothing | once, "Add vehicle" | once | all six |
| Unit › Add lease | rent, deposit | Enter with no tenant: nothing | once, "Add lease" (2450.50 accepted) | once | all six |
| Members › Edit Daniel | company, last name (at 375) | — | once, `member-form` / Save | once | all six, scrolled to Helps with |
| New request (admin requests) | title | Enter in empty title: nothing | once, "Submit request" | once | all six |
| New charge (Finances) | title, amount | Enter in title with no member or amount: nothing | once in amount, "Create charge" (125.50) | once | all six |

- **Toolbar** (the request sheet's description editor): Bold, Italic, Strikethrough, Bulleted list and Numbered list
  carry `aria-label`, `title` and `aria-pressed`, all `false` at rest. A real click on Bold set it `true`, and a
  second click `false`; clicking toolbar buttons never submitted. In the hidden pane the flip shows only after
  ~1.4s: tiptap's Vue `Editor` updates its reactive state two `requestAnimationFrame`s after a transaction, and the
  hidden pane runs a frame every ~700ms. Not a bug.
- **"Attach from library"**: rendered in the channel composer (Board Room, `upload-source="message"`, no toolbar)
  beside "Attach files"; the accessibility tree names them "Attach files" and "Attach from library" (`type="button"`).
- The New charge "Recurring" switch has no text or `aria-label` but is named by its wrapping `<label>`.

Also run: `pnpm test` (319 files, 5105 tests), `typecheck` (exit 0), `audit:all` (24 green), ESLint on the two
changed files (only the three old unused-variable warnings in MembersPage).

**Not checked.**

- "Attach from library" beside a toolbar: only `CommentComposer` (non-compact) has both, and the demo has no open
  request and no member-visible document to comment on; Board Room has no messages, so no thread composer opened.
  The two halves were each checked (toolbar in the request sheet, library button in the channel composer).
- A screen reader over the toolbar or the sheets.
- The upload row's uploading / done / failed tints in dark (no upload was let through).
- Nuxt DevTools' floating panel ("189 ms" and the Nuxt mark) sits over the sheet footer's centre at 375. It is
  dev-only and was left alone.
- A real phone: 375 was the pane's emulation.

### Session 20 — The toolbar and the library together (2026-11-30)

Session 19 could not see "Attach from library" beside the toolbar because the demo had no open request and no
member-visible document. It did not need new seed rows: `seedScenario` (`core/shared/demo/scenario.ts`) already makes
three published documents (Bylaws, 2026 Operating Budget, November Board Minutes) and seven open requests on Harborview
Lofts. They were missing because the live database had been purged since the last `pnpm seed:demo`. This session
reseeded and used Bylaws and "Gate fob stopped working".

**What changed.**

- **The toolbar's divider was 0px tall.** The stock `Separator` sets `data-[orientation=vertical]:h-full`. That beats a
  plain `h-5` from the caller (an attribute variant is more specific), and in an auto-height flex row `h-full` is 0. So
  the line between Numbered list and "Attach files" never showed. The same thing happened with the seven `h-6`
  separators in `TiptapEditor`. All eight now pass `data-[orientation=vertical]:h-5` / `h-6`, which tailwind-merge
  puts in place of the stock `h-full`. `ui/` is untouched. Measured after the fix: 19px tall (rounded), between the two groups.
- **One Escape closed the library picker and the request panel together.** `SlideOverStack` pops on any Escape at
  `window` that has not been prevented. reka's Dialog closes on that same Escape but does not prevent it, so the
  picker (teleported to `<body>`) and the panel under it closed together. The stack now ignores an Escape aimed
  outside itself, the rule `BottomSheet` already uses: a key in a layer teleported above it belongs to that layer.
  This also covers the docked case, which used to check `activeElement` for the same thing. Escape with nothing
  focused, or from inside the panel, still closes it.
- **The upload row's state tints never showed.** `t-bg-elevated` is unlayered CSS in `theme.css`, so it beats
  Tailwind's layered `bg-primary/10`, `bg-success/15` and `bg-destructive/15` on the same element. Only the borders
  changed colour. The elevated background now applies only while the row is pending.
- `audit:color-literals` baseline lowered from 559 to 536 (session 19's token moves).

**Checked, and how.** Browser pane (hidden), this session's dev server on 3002, Harborview Lofts demo admin.
`resize_window` set 375×812, 820×1180 and 1440×900, each light and dark. Before each reading the script waited and
finished animations. The first readings after a scheme switch still showed the previous scheme's colours (the hidden
pane is slow), so colours were read again after ~3s. Layout was measured by script: the seven buttons' centres within
1px of each other, all inside the toolbar's box, no toolbar or page overflow, and the divider between Numbered list
and "Attach files".

| Composer | 375 L / D | 820 L / D | 1440 L / D | Names (7) | `aria-pressed` (5) |
| -------- | --------- | --------- | ---------- | --------- | ------------------ |
| Bylaws (document page) | one row, no clip | one row | one row | Bold, Italic, Strikethrough, Bulleted list, Numbered list, Attach files, Attach from library | all `false` |
| Gate fob stopped working (request slide-over; docked inspector at 1440) | one row, no clip | one row | one row | same seven | all `false` |

- **Library picker**: a real click opened "Attach from library" (Library / My uploads / Upload, six folders) at 375
  dark. On the document page, Escape closed it and focus returned to the button. In the request slide-over, before
  the fix, one Escape closed both. After the fix, the picker closed, the panel stayed (`?slide=` kept), focus returned
  to the button, and a second Escape (nothing in the panel focused) closed the panel. Docked at 1440, Escape with
  focus on the list's "Table" button left the inspector open, and Escape with nothing focused closed it.
- **Plain Enter** (real key, after typing with real keys), with a capture-phase `submit` listener and non-GET `fetch`
  rejected: on both composers Enter sends the comment once (one `POST /api/directus/items`, blocked), fires no form
  `submit` (the composer is not a form), adds no newline, and keeps the text after the failed post.
- **Upload row tints** (Documents › Upload Documents, 820): two files queued; `fetch` stubbed so `will-succeed.pdf`'s
  upload was held, then answered with an id (and its document create too), `will-fail.pdf`'s upload answered 500, and
  everything else non-GET rejected. Before the fix, the uploading, done and failed rows were all `rgb(21, 29, 37)`
  (elevated), with only the border tinted. After it, in dark: uploading `primary` at 10%, done `success` at 15%, failed
  `destructive` at 15%. Light shows the same tints. Toast: "1 uploaded, 1 failed. Check errors below." Nothing was
  saved.

Also run: `pnpm test` (319 files, 5105 tests), `typecheck` (exit 0), `audit:all` (24 green, color-literals 536 at
536), ESLint on the four changed files (only three old unused-variable warnings).

**Not checked.**

- Escape with focus **in** the composer's editor does not close the panel: something in the editor's key handling
  marks it handled before the stack's listener sees it. It was not traced. This edit does not touch that path (the
  target is inside the stack).
- A failed row shows ofetch's raw message (`[POST] "/api/directus/files/upload": 500`), not the server's reason.
- Other elements that pair an unlayered `t-bg-*` with a Tailwind `bg-*` were not looked for.
- A screen reader; a real phone (375 was the pane's emulation); the picker's own layout at 820 and 1440.

### Session 21 — Escape in the composer, the upload's reason, and the t-bg pairs (2026-11-30)

**What changed.**

- **Escape in the composer never closed the panel.** ProseMirror prevents every Escape: `prosemirror-view`'s
  `captureKeyDown` returns `true` for keyCode 27 whether or not anything used it, and `editHandlers.keydown` then calls
  `preventDefault()`. `SlideOverStack` reads `defaultPrevented` as "a layer above used this", so it never closed.
  A capture-phase probe in the request panel showed the `preventDefault` coming from ProseMirror's own keydown handler,
  not from tiptap's mention plugin (which only handles Escape while its list is open). The stack now asks
  `escapeClaimed(event)` (`core/shared/escape-passthrough.ts`) instead, and `ChannelEditor` decides what Escape means:
  - an open mention list: the list closes, nothing else (the editor leaves it to the suggestion plugin);
  - an empty editor: `passEscape(event)`, so the stack closes the panel;
  - text in the editor: the editor blurs and keeps the text, so one key does not throw a draft away (nothing stores
    comment drafts). The next Escape, with nothing focused, closes the panel.
  `BottomSheet` never read `defaultPrevented`, so the request form's editor in a sheet was not affected.
- **A failed upload row showed ofetch's line.** `useDirectusFiles().upload` threw `error.value.message`, which is
  ofetch's `[POST] "/api/directus/files/upload": 500 …`; the route's reason is in the body (`data.message`). The route
  itself turned a Directus SDK error (not an `Error`; its reason is `errors[0].message`) into "Failed to upload file".
  `failureReason(error, fallback)` (`core/shared/failure-reason.ts`) reads the body, then a Directus error, then a
  plain message that is not ofetch's transport line. The route, the composable and the batch row use it; the route
  also passes on a Directus status (`response.status`).
- `tests/shared/escape-and-failure-reason.test.ts`: pins ProseMirror's blanket prevent (a library change that drops
  it shows up there), the pass-through, and `failureReason`'s order.

**Checked, and how.** Browser pane (hidden), dev server on 3000, Harborview Lofts demo admin, 820×1180.

- Request slide-over ("Gate fob stopped working"), real clicks and keys. Before: focus in the empty editor, Escape,
  the panel stayed; the probe showed `preventDefault` from ProseMirror's `editHandlers.keydown`. After: empty editor,
  one Escape closes (`?slide=` gone). "draft note" typed, Escape: focus to `<body>`, text kept, panel open; a second
  Escape closes. `@` typed, mention list open, Escape: the list closes, focus stays in the editor, the panel stays.
- Documents › Upload Documents, `fetch` stubbed. Upload answered 413 `{ message: "File is larger than 50 MB" }`: the
  row reads "File is larger than 50 MB". Upload answered with an id and the document create 403
  `{ message: "You can't add documents to this category" }`: the row reads that. Nothing was saved.
- `pnpm test` (320 files, 5114 tests), `typecheck` (exit 0), `audit:all` (24 green), ESLint on the changed files (only
  two old unused-variable warnings).

**Unlayered `t-bg-*` beside a Tailwind `bg-*`.** `theme.css:646-690` defines `t-bg`, `-alt`, `-subtle`, `-elevated`,
`-overlay`, `-accent` and `-accent/10|15|20` unlayered (and `hover:` / `group-hover:` forms at `:713-735`). Unlayered
beats every layer, so on one element a Tailwind `bg-*` loses in every variant (`hover:`, `dark:`, `data-[…]:`), and an
unlayered `hover:t-bg-*` beats a Tailwind `bg-*` while hovered. Measured in the pane: `t-bg-subtle bg-primary/10`
computes to `t-bg-subtle`'s colour. Found by walking every `.vue` template's AST (static `class` and string literals
in `:class`, `ui/` excluded), then reading each hit's binding; components whose root paints a `bg-*`; and class
strings built in scripts.

Both apply at once, so the Tailwind colour never shows (or vanishes on hover):

| Element | Pair | What is lost |
| ------- | ---- | ------------ |
| `Documents/BatchDocumentUpload.vue:406` drop zone | `t-bg-subtle` + `hover:bg-primary/5` (same branch) | hover tint |
| `pages/DocumentsUploadPage.vue:261` drop zone | static `hover:bg-primary/5` + `t-bg-subtle` when not dragging | hover tint |
| `pages/EmailComposePage.vue:1129` "Merge fields" button | `t-bg-subtle hover:bg-primary/10` | hover tint (the text still turns primary) |
| `pages/EmailComposePage.vue:1185` each merge-field chip | `t-bg-subtle hover:bg-primary/10` | hover tint |
| `TreeNode.vue:126` | static `hover:t-bg-subtle` + `bg-blue-50` (drag over) / `bg-blue-100` (selected) | the selected / drop tint while hovered |
| `channels/ChannelsList.vue:503` archived channel | static `hover:t-bg-subtle` + `bg-primary/10` when selected | the selected tint while hovered |
| `pages/EmailComposePage.vue:1434` recipient row | `hover:t-bg-subtle` + `bg-primary/5` when picked | the picked tint while hovered |
| `pages/EmailComposePage.vue:1964` attachment tile | static `hover:t-bg-subtle` + `bg-primary/5` when picked | the picked tint while hovered |
| `[slug]/request-join.vue:256` member-type option | static `hover:t-bg-subtle` + `bg-primary/5` when chosen | the chosen tint while hovered |
| `CategoryManager.vue:288` category row | `bg-white hover:t-bg-subtle` | nothing: the hover is meant to win (but `bg-white` is a literal that stays white in dark) |

On a component whose root paints a Tailwind `bg-*`:

| Element | Pair | Effect |
| ------- | ---- | ------ |
| `TiptapEditor.vue:336-490` (14 toolbar buttons), `channels/ChannelEditor.vue:557` (the toolbar) | ghost `AppButton` (`hover:bg-accent`, `dark:hover:bg-accent/50`) + `t-bg-subtle` when active | an active button shows no hover |
| `Alert` at `InviteMemberForm.vue:203`, `MembersPage.vue:1040`; `AppCard` at `MembersPage.vue:987` | stock `bg-card` + `t-bg-accent/10` | the tint wins, as meant |

Exclusive branches, never both at once (no conflict): `BatchDocumentUpload.vue:417, 575, 589`, `Home/UpNext.vue:35`,
`Management/TransitionWizard.vue:255`, `Notification/Panel.vue:264`, `ai/AiAssistantPanel.vue:263, 415`,
`ai/DraftWithAi.vue:91`, `channels/ChannelThread.vue:590`, `comments/CommentItem.vue:131`,
`comments/ReactionBar.vue:38`, `pages/CommunityLedgerPage.vue:172, 179`, `pages/DocumentsUploadPage.vue:271`,
`subscription-expired.vue:184`, `ChannelsList.vue:329, 363, 413, 449`, `EmailComposePage.vue:1052, 1065, 1078`,
`[slug]/rules/index.vue:191, 198`. The 41 script-side hits (status → class maps such as `useChargesResource.ts:44`)
hold one value per key, and no template adds a literal `bg-*` beside one.

**Fixed, the nine above.** Two shapes:

- Hover tint lost (`BatchDocumentUpload` and `DocumentsUploadPage` drop zones, the two merge-field controls): the base
  is now `bg-[var(--theme-bg-tertiary)]`, the same colour as `t-bg-subtle` in the `utilities` layer, so
  `hover:bg-primary/*` wins in Tailwind's own order.
- Selected tint lost on hover (`TreeNode`, the archived channel, the recipient row, the attachment tile, the
  member-type option): `hover:t-bg-subtle` moved into the unselected branch, as `ChannelsList`'s other rows already
  do. A selected item no longer washes on hover.

Checked with a real pointer (`hover`) after each transition settled: the Upload Documents drop zone is `rgb(226, 232,
240)` at rest (same as `t-bg-subtle`) and `primary` at 5% hovered; "Insert merge field" goes to `primary` at 10%
hovered; on `/demo/request-join` the chosen "Owner" keeps `primary` at 5% while hovered, and "Tenant" hovers to
`t-bg-subtle`. A rescan finds only exclusive branches, plus `CategoryManager` and `TreeNode` (now guarded by a
condition the scan cannot read). `typecheck`, `pnpm test` (5114), `audit:all` (24 green). Not hovered in the pane:
`TreeNode`, the archived channel, the recipient row (the demo has no members to list) and the attachment tile.

Next to this, not a Tailwind pair: the outline `AppButton`s on `pages/DocumentsPage.vue:534, 579, 588` add
`t-bg-subtle` (active) and `hover:t-bg-subtle`, but they also wear `app-btn-soft`, another unlayered rule that
`earnest-ui.css` loads later. Measured: `app-btn-soft t-bg-subtle` computes to `app-btn-soft`'s colour, so the
"Categories" and "Select" toggles never show their active state.

**Fixed after, three more.**

- **One "on" class for buttons.** `.app-btn-on` (`earnest-ui.css`, after `.app-btn-soft`): tertiary at rest, a mix
  18% toward the text colour on hover. It is unlayered and repeats the soft pane's selectors, so it outranks
  `.dark .app-btn-soft:hover`. The toolbar buttons (`TiptapEditor`, 14 bindings; `ChannelEditor`, one) and the
  Documents "Manage categories" and "Select" toggles wear it when on. Why one class: the ghost variant's hover colour
  `bg-accent` is `light-dark(#e2e8f0, #1b242d)`, the same as `--theme-bg-tertiary`, so an active toolbar button could
  not show a hover even with the cascade fixed; and `.app-btn-soft` outranked `t-bg-subtle`, so the toggles never showed
  on. "Manage categories" also gets `aria-pressed`. "Select" does not, because its label changes to "Cancel Select".
  The dead `t-border`, `hover:t-bg-subtle` and `t-border-accent` on the outline buttons came off (`app-btn-soft` sets
  `border: 0`).
- **Archived channel row.** `t-text-muted` (unlayered) beat the selected `text-primary`; it now applies only when the
  row is not selected.

Checked with a real pointer, 1024×900. Bold in the request panel's composer, light: off and hovered `#e2e8f0` (the
ghost hover); on `rgb(226, 232, 240)` at rest, about `rgb(188, 194, 202)` hovered. Dark: on `rgb(27, 36, 45)` at
rest, about `rgb(64, 73, 81)` hovered. "Manage categories", light: off is the 62% pane, on `rgb(226, 232, 240)` , hovered about `rgb(188, 194, 202)`; dark: off the 55% pane, on `rgb(27, 36, 45)`, `aria-pressed="true"`. "Select" (File
library), dark: the same. `typecheck`, `pnpm test` (5114), `audit:all` (24 green).

**And the last of the list.**

- `CategoryManager`'s rows were `bg-white`, white in the dark. They now wear `t-bg-elevated`; the unlayered
  `hover:t-bg-subtle` still wins on hover (its `:hover` makes it more specific). `audit:color-literals` 536 -> 535.
- Checked with a real pointer, 1024×900. "Manage categories" on, light: hovered about `rgb(188, 194, 202)`. A
  category row: light `rgb(255, 255, 255)` at rest (the light elevated surface), `rgb(226, 232, 240)` hovered; dark
  `rgb(21, 29, 37)` at rest (was white), `rgb(27, 36, 45)` hovered. The archived channel row, with the archived list
  stubbed (a copy of Board Room, which was open, and "Old Committee"; no data changed): the selected row is
  `text-primary` `rgb(0, 122, 163)` on `primary` at 10%, unchanged while hovered; the other row is `t-text-muted`.

**Not checked.**

- Escape in `TiptapEditor` (email compose, rules) is prevented the same way. No slide-over hosts it today.
- Blurring leaves focus on `<body>`, not on the panel. A screen reader; a real phone; 375 and 1440 for the Escape walk.
- The scan reads templates and script string literals. A class assembled in a way neither shows (a prop forwarded
  through several components) could be missed.

### Session 22 — Escape leaves the composer for the panel (2026-11-30)

**What changed.**

- `leaveEditor(dom)` (`core/shared/escape-passthrough.ts`) moves focus to the nearest `[data-escape-home]` surface, or
  blurs when there is none. `ChannelEditor`'s "text in the box" Escape uses it instead of `view.dom.blur()`, so focus
  stays in the panel: a keyboard user keeps their place, and the next Escape is aimed inside the stack, not at
  `<body>`.
- The slide-over panel's inner box (`.app-slide-over-stack__panel-inner`) is `tabindex="-1"` and `data-escape-home`,
  with `outline: none` (it matches `:focus-visible` after a key, and a ring round the whole panel is noise).
  `BottomSheet`'s panel, already `tabindex="-1"` with its own `outline: none`, is marked `data-escape-home` too.
- `TiptapEditor` gets `ChannelEditor`'s rule: empty, `passEscape` (the surface's key); with text, `leaveEditor` and
  keep the draft. It has no mention list. Its two hosts (email compose, rules) are pages, so today it blurs.
- `tests/shared/escape-and-failure-reason.test.ts`: `leaveEditor` lands on the marked surface, and blurs without one.

**Checked, and how.** Browser pane, dev server on 3000, demo admin ("Try the live demo"), Harborview Lofts at `/demo`,
Requests › "Gate fob stopped working", real clicks and keys.

- 375 light and dark (modal panel): "draft note" typed, Escape: focus on `.app-slide-over-stack__panel-inner`, outline
  `none`, text kept, panel open, no scroll jump (screenshots). Second Escape: `?slide=` gone.
- 1440 light and dark (docked inspector): the same, and the list beside it kept its scroll. Dark, empty editor: one
  Escape closes.
- `pnpm test` (320 files, 5116 tests), `typecheck` (exit 0), ESLint on the changed files (only the two old
  unused-variable warnings).

**Not checked.**

- Escape in a page field beside the docked inspector: this route has no page-level text field (the guard is
  unchanged).
- After the panel closes, focus is on `<body>`, not the row that opened it (the row was clicked, not tabbed to).
- `TiptapEditor` inside a panel or sheet (none hosts it); a screen reader; a real phone; 820.

### Session 23 — Focus goes back to the row (2026-11-30)

**What changed.**

- `App/SlideOverStack.vue` returns focus when the stack empties. The opener is the last control pressed outside the
  stack (capture-phase `pointerdown` / `keydown`, then `closest` focusable) when the bottom panel changes, so a docked
  inspector re-pointed from the list takes the new row; a change made from inside the stack keeps the first row; a deep
  link has no opener and focus stays put. It only moves focus that is adrift (on `<body>` or still inside the stack), and
  it finds a re-rendered opener again by its `href` or the row's `data-flip-id`, looking for up to 1.5s while a list
  reloads. `ResourceIndex`'s own return to its row is unchanged; the two agree.
- Why it was `<body>`: reka's `FocusScope` refocuses whatever held focus when the panel mounted, or `<body>`, after the
  ~430ms slide-out. The stack now prevents that `unmountAutoFocus` once the stack is empty, or whenever focus is already
  somewhere real (a docked re-point no longer has the old panel take focus back from the new one).
- The admin Requests page refreshes on panel close (on purpose, to pick up status changes) and its `pending` swapped
  every row for the skeleton, so the list flashed and the opener's node was replaced. `pending` is now true only while
  there are no rows yet.

**Checked, and how.** Browser pane, own dev server on 3005, demo admin on Harborview Lofts, real clicks and keys.

- 1440 light, Requests board, "Gate fob stopped working" clicked, Escape: focus on the same `<a>` node, `:focus-visible`
  (ring), `scrollY` 669 before and after. Before the fix: `<body>` (traced: the link was focused by the click, the
  panel took focus, nothing returned it, and the refresh replaced the link).
- 820 light (modal, `aria-modal`): "draft note" typed in the composer, Escape: focus on the panel, text kept, panel open.
  Escape again: panel closed, focus on the row with the ring, body scroll lock released. 820 dark: closed with a real
  click on Close: focus on the row, no ring (pointer).
- Escape in a page field beside the docked inspector, Responsibilities at 1440: "dep" typed in "Search job, section or
  holder", Escape: the field cleared (the native search clear), inspector open, focus in the field. Escape in the empty
  field: inspector still open. Close: focus on the "Deposits funds" row (`<tr>`).
- Docked re-point: "Deposits funds" then "Records each payment" (`router.replace`, one history entry), focus in the new
  panel; Escape: focus on "Records each payment" with the ring.
- `pnpm test` (320 files, 5116 tests), `typecheck` (exit 0), ESLint on the changed files (clean).

**Not checked.**

- 375 (the same modal path as 820); a screen reader; a real phone; Safari, where a clicked link is not focused (the
  pointer path is the one that covers it, and it was exercised only in Chromium).
- The 1.5s look-again path: with the Requests skeleton fixed no list in the walk re-rendered on close.
- Two deep: closing the top panel returns focus by reka's own rule into the panel beneath; not walked.

### Session 24 — Session 23's walk, finished (2026-12-01)

**What changed.**

- Two deep, closing the top panel left focus on `<body>` at 375 and at 1440, not in the panel beneath as session 23
  assumed. reka fires `unmountAutoFocus` before it removes the leaving panel, while focus is still on a control
  inside it, so the handler read focus as placed, prevented reka's return, and the removal then dropped focus to
  `<body>`. `onUnmountAutoFocus` (`App/SlideOverStack.vue`) now always prevents reka's return and, with a panel still
  open, moves focus that is on `<body>` or inside the leaving panel to the new top panel's surface
  (`.app-slide-over-stack__panel-inner`, the `data-escape-home` box `leaveEditor` uses). reka's own target would
  have been what held focus when the leaving panel mounted: docked, the list row, with the inspector still open.

**Checked, and how.** Browser pane, dev server on 3000, demo admin on Harborview Lofts, Requests board, real clicks
and keys.

- 375 light: "Gate fob stopped working" clicked, Escape: focus on the same `<a>`, `:focus-visible`, `scrollY` 1427
  before and after, body scroll lock released. 375 dark: "Hallway light out on level 3", "draft note" typed in the
  composer, Escape: focus on the panel, draft kept; Escape: focus on the row with the ring, scroll unchanged.
- Two deep: no panel links to another and this admin's home shows none of the panel-opening "Needs you" widgets, so
  the second panel (`task:<missing id>`, "Task not found.") was pushed with `router.push` over a request opened by a
  real click; the closes were real Escapes. Before the fix, 375 light and 1440 light: `<body>`. After, 375 dark: first
  Escape, focus on the request panel's surface (`role="dialog"`, outline `none`); second, the row with the ring.
  1440 light (docked): first Escape, focus on the inspector (`role="complementary"`); second, the row.
- The look-again path, 1440 light: after the first Escape the row's `<a>` was detached and a clone re-inserted 587ms
  after the second Escape; focus landed on the clone (`:focus-visible`), the old node disconnected, `scrollY` 669
  before and after.
- `pnpm test` (320 files, 5116 tests), `typecheck` (exit 0), ESLint on the changed file (clean).

**Not checked.**

- A real two-deep path: nothing in the app opens a second panel from a click today (`BoardNeeds`, `ManagerQueue`
  and `TeamNeeds` would, docked, but the demo admin's home does not show them).
- 1440 dark two deep; a screen reader; a real phone; Safari.

### Session 25 — Wrap-up (2026-12-01)

**What changed.** No code. D1–D3 recorded as decided (§5); row 25 (§6); §8's open items settled or moved to the
device checklist at its end; the status line marks the plan closed apart from that checklist.

**Checked, and how.**

- **Two stacked panels, real clicks (Browser pane, dev server on 3003, 1440, docked).** No seeding was needed: the demo
  board login (Bea Board, `demo-board@`, `core/shared/demo/scenario.ts`) opens Harborview Lofts to a home whose
  `HomeBoardNeeds` lists four approvals. The waiver row opens a **charge** panel (its subject is a charge) and the three
  spend rows open an **approval** panel, so two panel types sit in one list beside the inspector.
  - Light: "Roof gutter repair" clicked (`?slide=approval:…`, `role="complementary"`), then "Waive $250.00…" clicked
    (`?slide=approval:…/charge:…`). Escape: focus on the approval inspector's surface
    (`.app-slide-over-stack__panel-inner`, outline `none`), URL back to one panel. Escape: focus on the "Roof gutter
    repair" `<a>`, `:focus-visible` (ring), still connected.
  - Dark: the same with "Elevator controller replacement" under "Waive". First Escape: the inspector; second: the
    Elevator row with the ring (outline `rgba(48, 186, 232, 0.85)`). Before opening, `scrollY` 2803 with the row at
    y 441; after the second Escape, 2803 and y 441.
  - Two movements were not the app. The page steps in by `--inspector-pad` when the inspector docks and steps back
    out on close (session 8, by design; the browser's scroll anchoring moves `scrollY` while the content holds still).
    And the 160px scroll on the second open was the Browser pane's own `scrollIntoView({block: 'center'})` before a ref
    click (traced by wrapping `scrollTo`, `scrollIntoView` and `focus`; the app's only calls were
    `focus({preventScroll: true})`).
- **iOS Simulator (iPhone 17, iOS 26; Safari, then the app added to the Home Screen; dev server on 3000).** Screenshots
  were kept outside the repo for this session.
  - **Tap to close (Safari).** Requests › "Garage door sensor is flaky" tapped, panel tapped Close: focus back on the
    row with a visible ring. Again with "Pet policy question": the same. WebKit does not focus a tapped link, so this
    is the stack's own pointer path finding the opener, which session 23 had walked only in Chromium. Unlike
    Chromium's pointer close, WebKit shows the ring. The list sat ~6pt higher than before the tap.
  - **Escape with a draft, Escape to close, two stacked panels.** Not walked. The Simulator runs headless behind the
    panel (no Simulator.app window to turn on I/O › Keyboard › Connect Hardware Keyboard), and the control tool has no
    Escape (an ESC character does not survive its text input). Two stacked panels cannot be reached by taps at compact:
    the first panel is modal and covers the list. Both are on the device checklist.
  - **Reduce Motion.** Turned on in Settings › Accessibility › Motion; `/media-probe.html` loaded fresh:
    `(prefers-reduced-motion: reduce)` **yes** and the probe's CSS block applied. Whether the panel's slide becomes the
    150ms fade could not be told. The Simulator's screen recording (`simctl io recordVideo`, frames read with
    AVFoundation) shows the panel arrive in one or two frames with the setting on **and** off, so it does not capture
    the CSS motion. Both recordings show a blank panel for ~370–530ms before its content, most likely the dev server
    loading the panel's module on demand; check in a production build.
  - **Bar colour.** Harborview's `theme-color` is `#2563eb`. Safari's status-bar and toolbar pixels read
    `rgb(247, 249, 251)`, the page background (`rgb(246, 248, 251)`). The installed app's status bar is the light
    `default` bar (`apple-mobile-web-app-status-bar-style`), `rgb(246, 246, 247)`, above the landing's dark hero. On
    iOS 26 neither surface takes `theme-color`.
  - **Installed app.** Add to Home Screen offered "Harborview Lofts" and `/demo?source=pwa`; the icon landed as
    "Harborview Lofts" (session 11 holds). The app opened signed out on the landing (Home Screen web apps keep their
    own storage); "Try the live demo" signed it in. The notification prompt names the community ("Harborview Lofts"
    Would Like to Send You Notifications). After Allow, `pushManager.subscribe` never resolved (30s+), so no push was
    sent and the declarative path was not seen.
  - **⌘N and ⌘,.** Not tried: no key path into the headless Simulator.
- `pnpm test` (320 files, 5116 tests) and `typecheck` (exit 0).

**Found and fixed.** `App/Footer.vue`: the signed-in footer's headings ("HOA Connect", "Platform", "Account") and its
link hovers were `text-white` on the light page background (`rgb(246, 248, 251)`), invisible in light mode (seen in the
Simulator). They are `t-text` / `hover:t-text` now. Browser pane at 402: light, headings `rgb(15, 21, 29)`; dark,
`rgb(233, 239, 245)` on `rgb(11, 16, 21)`.

Fixed after the wrap-up (2026-12-01): in `usePush`, a `subscribe()` that never settled left "Turn on" disabled with no
message. `enable()` now gives `register`, `serviceWorker.ready` and `subscribe` 15 seconds each (`withTimeout`, tested in
`tests/composables/usePush.test.ts`). After that it returns false, the switch works again and the account page says
"Couldn't turn on notifications. Try again." The permission prompt has no limit.

**Found, not fixed.**

- Once, after a fast fling to the footer and back with Reduce Motion on, the Requests list card painted blank while
  its rows were there (a tap opened one). Not reproduced after a reload with the setting on or off.

**Not checked.** Everything on the device checklist at the end of §8.

## 8. Lessons from Earnest, and what is not verified

Carry these over; each cost Earnest a round.

- The Browser pane cannot emulate `prefers-contrast`, `prefers-reduced-transparency` or reduced motion. Earnest switched
  the rules on through the CSSOM (E§6a). A hidden pane stalls `requestAnimationFrame`, so motion checks need it visible.
- A sheet released mid-drag jumped because `max-height` sprang from its limit, not its shown height (E§6d, Motion).
- Escape aimed at a teleported menu closed the menu and the sheet under it; keys from outside the sheet belong to that
  layer. The shadcn `Button` has no default `type`, so inside a new `<form>` it submits (E§6d).
- Shrinking the page's bottom padding mid-scroll reads as a scroll up and reopens a folded bar (E§6e).
- Deferring work to `requestAnimationFrame` stalls it in a hidden pane or background tab; `useWidthClass` waits on
  Nuxt's hydration hook instead (session 4).
- A hidden pane also throttles `scroll` events and plays `scrollTo` smoothly (the app sets smooth scrolling). Scroll
  with `behavior: 'instant'` and dispatch `scroll` yourself to test scroll logic (session 5).
- In dev, the Nuxt devtools frame sits between the page and teleported chrome in the DOM and takes Tab; focus by
  script right after a real key press to get `:focus-visible` (session 5).
- A filled CSS animation (`both` / `forwards`) outranks an inline style, so an enter keyframe on `transform` silently
  freezes any later inline drag; fill `backwards` (session 6).
- The shadcn `Button` / `AppButton` has no default `type`; `sheet-form-buttons.test.ts` gates it in sheet forms
  (session 6).
- A docked inspector that pushes history per row makes Close step back through every row looked at (E§6g).
- Teleported chrome (the dock) inherits nothing from the layout; a value both need goes on `<html>` (session 8).
- A dev server started from `.claude/launch.json` with a pinned `NUXT_PORT` lands on whatever port Nuxt finds free, not
  the one the pane was given, and the pane may only open its own port. Pin both to the same free port (session 8).
- ↩ (U+21A9) draws as an emoji tile on Android and some Windows fonts; key caps add U+FE0E (session 7).
- A `router.replace` sent while Nuxt hydrates is dropped; wait on `app:suspense:resolve` (session 9).
- A label hands its click to its control only after its own listeners and the microtask after them; a `v-if` that
  removes the control in that re-render means the control never sees the click (session 9).
- `@nuxtjs/seo` adds head links for icon files in `public/` unless `seo.metaDataFiles` is off, which doubles any icon
  set per host (session 11). sharp composites last in its pipeline, so `flatten` before `composite` leaves an alpha
  channel; drop it in a second pass (session 11).
- The site config is built from APP_URL, so every host shares one canonical origin until a `site-config:init` hook
  pushes the request's own (session 12). A new Nitro plugin needs a dev server restart.
- `@nuxtjs/sitemap` calls `sitemap:input` with the raw URLs before it normalises them and `sitemap:resolved` after;
  replacing the list in `sitemap:resolved` skips normalising unless the count changes, so swap in `sitemap:input`
  (session 13). A worktree's `.env` may not carry the Directus settings, and then every host resolves to no community;
  start its dev server with `pnpm dev --dotenv <main checkout>/.env` (session 13).
- A control that ticks through AppHapticTick and also has a click handler of its own: let the tick's tap click the
  control from script and stop the label's click, so ancestors that listen for clicks hear one per tap (session 14).
  In the Browser pane at the mobile preset, click by element ref: the screenshot's coordinate frame can lag the
  emulated viewport and send a coordinate click elsewhere (session 14).
- A header that says which build served a response is stale when the browser serves the response from its cache.
  Treat it as a hint and confirm against an uncached endpoint before telling anyone to refresh (session 14).
- reka's `FocusScope` refocuses what held focus at its mount (or `<body>`) when it unmounts, after any leave
  animation, whatever has focus by then. It fires that event before it removes the panel, so focus still inside the
  leaving panel is about to be lost, not placed; place it yourself and prevent the event (session 24). A list that
  shows its skeleton on every refresh replaces the nodes a focus return points at (session 23).
- The Browser pane's ref click scrolls its target to the centre first, and its hidden pane leaves CSS transitions at
  `currentTime 0`. Before calling a scroll or layout change the app's, finish the animations and wrap `scrollTo`,
  `scrollIntoView` and `focus` to see who moved the page (session 25).
- The iOS Simulator behind the Claude panel is headless: no hardware keyboard to turn on, no Escape or ⌘ keys, and its
  screen recording keeps changed frames only, which misses CSS motion. Use it for media queries (`/media-probe.html`),
  taps, bar colours and Add to Home Screen; keys and motion need a device. Its Settings deep link opens blank; launch
  `com.apple.Preferences` with `simctl` instead (session 25).

Not verified:

- ~~That `prefers-contrast` and `prefers-reduced-transparency` are dead on iOS in HOA Connect too.~~ Settled on a
  device 2026-11-30 (session 1): neither changes on iOS; Solid surfaces is the iOS route. ~~Reduce Motion not matching
  either is unexplained and wants one recheck with a reload.~~ Settled in the iOS 26 Simulator 2026-12-01 (session 25):
  with Reduce Motion on, a fresh load of `/media-probe.html` matches `(prefers-reduced-motion: reduce)` and applies its
  CSS. The device recheck and whether the slide becomes a fade are on the checklist below.
- Which path displays a declarative push on iOS: WebKit or the service worker's fallback (session 9). Both arrive and
  open the app. Still open: in the Simulator `pushManager.subscribe` never resolved (session 25). On the checklist.
- ~~An iOS haptic path.~~ Settled on a device 2026-11-28 (session 1): a switch ticks when the person's own tap lands on
  it or its label, hidden or not; a flip from script never does. No Apple or WebKit page was read for it.
- ~~Whether iOS 26 honours `theme-color` or tints its bars from the page background (E§7).~~ Settled in the iOS 26
  Simulator 2026-12-01 (session 25), by sampling screenshot pixels: Safari's bars take the page background
  (`rgb(247, 249, 251)` against Harborview's `#2563eb`), and the installed app's status bar is the light `default`
  bar. `theme-color` (set per org in `useOrgBranding.ts`) colours neither.
- Which browsers hand ⌘N and ⌘, to a page outside the installed app (E§6f). Still open: the Simulator has no key path
  (session 25). On the checklist.

### For Peter, on a real iPhone

Use the deployed app, with `main` deployed first so sessions 22–24's focus work is in it. Sign in at
<https://app.hoaconnect.info/auth/login> with **Try the live demo** unless an item says otherwise. The demo
community is Harborview Lofts; Requests is Requests in the dock (or `/demo/admin/requests`). "The panel" is the request
panel that opens when you tap a request row. For keyboard items, pair a Magic Keyboard or any Bluetooth keyboard first.

- [ ] **VoiceOver on the request panel.** Settings › Accessibility › VoiceOver on. In Safari, open Requests and
      double-tap "Garage door sensor is flaky". Expect: VoiceOver reads the panel as a dialog and starts inside it
      (Close, then the title); swiping right stays inside the panel and never reaches the list behind it. Double-tap
      Close. Expect: VoiceOver lands on the "Garage door sensor is flaky" row, not the top of the page. Turn VoiceOver
      off.
- [ ] **The pointer path in Safari, where a clicked link isn't focused.** On a Mac in Safari (not Chrome), open
      Requests in a window wider than 1280px and click "Garage door sensor is flaky"; the panel docks on the right. Click
      the panel's Close. Expect: a focus ring on that row, and the list has not scrolled. Repeat at a narrow window
      (under 1280px, the panel covers the page): the same. (The iPhone tap version passed in the Simulator.)
- [ ] **Escape with a draft (keyboard).** iPhone with the keyboard paired, Safari, Requests, tap a row, tap into the
      panel's comment box, type "draft note", press Escape. Expect: the panel stays open, "draft note" is still there,
      and the on-screen caret leaves the box.
- [ ] **Escape to close (keyboard).** Press Escape again. Expect: the panel closes and the row you opened has a focus
      ring; the list is where it was.
- [ ] **Two stacked panels (keyboard, iPad or Mac wider than 1280px).** Sign in instead as the demo board member (email
      `demo-board@hoaconnect.info`, password in `core/shared/demo/scenario.ts`). On the home, under "Needs you", click
      "$1,800.00 to Harbor Roofing for Roof gutter repair", then "Waive $250.00 owed by Owen Owner…". Press Escape.
      Expect: the Waive panel closes and the Roof gutter panel is still open. Press Escape. Expect: the panel closes
      and the Roof gutter row has a focus ring. (On a phone the first panel covers the list, so this cannot be reached
      there.)
- [ ] **Reduce Motion matches, and the slide becomes a fade.** Settings › Accessibility › Motion › Reduce Motion on.
      In Safari, load <https://app.hoaconnect.info/media-probe.html> fresh (pull to refresh). Expect:
      `(prefers-reduced-motion: reduce)` reads **yes**. Then open Requests and tap a row. Expect: the panel fades in
      place, no slide from the right; Close fades it out. Do both again from the Home Screen app. Turn Reduce Motion
      off.
- [ ] **Which path shows a declarative push.** In the Home Screen app (add it from Safari's Share › Add to Home Screen
      if it is not there), sign in, open My profile › Preferences › Push notifications, tap Turn on and Allow, then tap
      Send a test notification and lock the phone. Expect: "Notifications are on" arrives on the lock screen. Note
      whether tapping it opens the app at the community's home, and whether the alert shows while the app is open in
      the foreground (WebKit's declarative path shows it; the service worker fallback may not). Write down which.
- [ ] **⌘N and ⌘, in Safari and in the installed app.** With the keyboard paired, in Safari open Requests and press
      ⌘N, then Escape, then ⌘,. Expect, if the page receives them: ⌘N opens Spotlight with "new " typed (the demo admin
      may create), and ⌘, goes to My profile (`/account`). If Safari keeps a key, Safari acts instead (a new tab, or
      nothing). Press ⌘/ to confirm the page hears keys at all (the Keyboard Shortcuts list opens). Repeat in the Home
      Screen app. Write down which keys reached the page in each.
