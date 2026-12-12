# Plan: Earnest shell parity on desktop (rail, page nav, messages, header)

Status: **closed 2026-12-11** at P1 `cf39a47e`, P2 `00e31db3`, P3 `ab71af5c`, P4 `05954411`, P5 (this commit; see Shipped). Local `main`, not pushed. Conducted from one session; each package runs in its own nested session, one at a time, on a non-Fable model. Commits go to local `main`, never pushed.

Reference: `~/Sites/earnest/earnest` (Nuxt app root). Scope is desktop, 1024px and up. Below 1024px the tab bar and page-list sheet stay as they are.

## Decisions (Peter, 2026-12-11)

1. **Rail**: Earnest's bottom floating glass pill replaces the left labelled rail.
2. **Page nav**: Earnest's sticky floor strip replaces the 13rem page list.
3. **Messages**: a rail app opening a two-pane immersive page. The header Messages button and slide-over panel are retired on desktop.

## Where the two shells differ today

| Area | Earnest | HOA Connect now |
| --- | --- | --- |
| Rail (since glass shapes P3/P4/P6, 2026-12-12: one pill at every width, circle chips, Messages slot, `--float-inset` and the shared glass rim) | `app/components/App/Rail.vue`: fixed pill, bottom centre, `bottom: calc(.75rem + safe-bottom)`, 32px gradient chips with 19px icons, icon-only with tooltips (120ms delay, side top), active = accent outline, 16px badge at -6px inset, dock magnification at 980px+ with fine pointer | `app/components/App/Rail.vue`: left column, `--app-rail-w` 4.5rem, 18px icons with labels, no tooltips, fixed with the page list in `.app-shell__side` |
| Page nav | `App/FloorStrip.vue`: sticky sliding-pill tabs under the title, `useSlidingThumb`, spring `cubic-bezier(0.36,0.66,0.04,1)` 400ms | `App/FloorList.vue`: 13rem grouped list beside the rail, collapsible, pref `app_prefs.shell.list` |
| Messages | Rail app. `pages/apps/channels/[[channel]].vue`: 280px roster + thread, `max-w-3xl` message column, own in-page header, rail slides away (`--immersive`, cookie `channels-rail`), exit returns to the previous route | Header button opens `App/ChannelsPanel.vue` (right drawer, 440/640px). Full pages at `/admin/channels` use `ChannelsWorkspace.vue` with a 16rem roster. Not a rail item by design (`useAppNav.ts:55-59`) |
| Header (since glass shapes P2, 2026-12-12: Earnest's 56px grid at every width, three 34px circles, no Messages button) | `header.apps-shell__chrome.glass`: grid `1fr auto 1fr`, min-height 56px + safe-top, controls `--chrome-btn` 34px / `--chrome-face` 28px. Left org switcher, centre wordmark that rolls to the page title past 28px, right create, search icon button, avatar | `App/Nav.vue`: same three-column grid, unfixed height (`py-2.5 sm:py-4`), wide Spotlight pill, Messages button, account menu |
| Page padding | Scroller pads for the fixed rail: `4rem + safe-bottom`, `5rem` from 640px | Whole column pads left by `--app-shell-w` (17.5rem or 4.5rem) |

Kept on purpose: the window stays the scroller (Earnest scrolls `<main>`), unread stays realtime (Earnest polls), the nav registry `core/shared/nav/registry.ts` stays the single source, and DMs stay.

## Packages

Run in order. Each ends with its route-specific checks and a local commit; the full suite and typecheck run once in P5.

### P1 — Floor strip replaces the page list
- New `app/components/App/FloorStrip.vue` ported from Earnest's, fed by the same `appPages` data `FloorList` uses. Flat tabs in group order, count badges kept, overflow into a More menu, `aria-current="page"`.
- Mount it sticky under `AppHeaderOutlet` in `app/layouts/auth.vue` at 1024px+. Remove `AppFloorList` from the desktop shell, the collapse/expand handshake, and `.app-shell--pending`'s 17.5rem pre-pad. `--app-shell-w` becomes the rail width alone.
- Stop writing `app_prefs.shell.list`; leave the stored key ignored.
- Update `tests/components/calm-shell.test.ts`.

### P2 — Rail becomes the bottom floating pill
- Rewrite `app/components/App/Rail.vue` to Earnest's geometry and material: fixed bottom-centre pill, `.chrome-float` glass, 32px chips, icon-only with tooltips, accent-outline active state, 16px badge. Keep the `RailItem` props, roving keyboard (now Left/Right/Home/End) and the badge maths in `core/shared/nav/shell.ts`.
- Setup stays last in the pill after a hairline divider (Earnest's foot group is empty; HOA Connect's is not).
- Dock magnification behind `any-hover: hover` + fine pointer at 980px+, off under reduced motion.
- `auth.vue`: drop the left padding, pad the page bottom `5rem + safe-bottom`, remove the rail's expand button.
- Update rail tests.

### P3 — Messages as a rail app
- Add a Messages app to `NAV_APPS` / `APP_LAYOUTS` (after Community), gated exactly as `showChat` is today (channels module on, and admin, board or channel member). Its badge is `useChannelUnread().total`; take channel unread out of the Community badge so it is not counted twice.
- Rework `ChannelsWorkspace.vue` to Earnest's layout: 280px roster with border, in-page thread header, `max-w-3xl` message column and composer, Earnest's three empty states.
- Immersive: in Messages the rail slides off (420ms) with a roster toggle to bring it back, stored in a `channels-rail` cookie; a Close button returns to the route you came from.
- Retire the header Messages button and `ChannelsPanel` at 1024px+. Below that they stay.
- Tests: registry, badge counts, `useChannelUnread`.

### P4 — Header chrome
- `Nav.vue`: fixed `min-height: calc(56px + var(--safe-top))`, `--chrome-btn` 34px / `--chrome-face` 28px controls, Spotlight pill becomes Earnest's search icon button with the ⌘K shortcut, centre title rolls in at Earnest's thresholds.
- Fix `orgLogoUrl` to prefer the square icon the way the uncommitted `OrgSelector.vue` change does. Do not stage or revert that uncommitted work.
- Remove stale "floating dock" comments in `Nav.vue` and `auth.vue`.

### P5 — Close out
- Delete what the first four packages orphaned (`FloorList.vue`, desktop `ChannelsPanel` wiring, unused CSS vars and prefs helpers) after confirming no phone path uses them.
- `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm audit:all`, `pnpm check:phone`.
- Browser pass at 1024, 1280 and 1440px in light and dark: rail, strip, Messages, header, inspector docking.
- Update this file's status and the stale shell notes in `docs/plan-calm-shell.md`.

## Shipped

- **P1 `cf39a47e`**: `App/FloorStrip.vue`, a sticky sliding-pill strip under the title, replaced the 13rem page list on desktop. `FloorList` stays for the phone's page-list sheet. The `app_prefs.shell.list` write stopped.
- **P2 `00e31db3`**: the rail is Earnest's bottom floating glass pill (`App/Rail.vue`, `.material-rail`): icon-only 32px chips, tooltips, accent outline, 16px badges, magnification with a fine pointer at 980px and up, Left/Right/Home/End keys. Setup sits last after a divider. Pages pad `5rem` at the foot; toasts clear the pill.
- **P3 `ab71af5c`**: Messages is a rail app (gated as the old header button was) with a two-pane immersive page: 280px roster, `max-w-3xl` thread, the rail slides away (`channels-rail` cookie) and Close returns where you came from. Channel unread badges Messages, no longer Community. Below 1024px the header button and slide-over panel stay.
- **P4 `05954411`**: the header is Earnest's 56px chrome with 34px controls and 28px faces, a search glyph with ⌘K, and the page title handed to the bar at Earnest's scroll thresholds. The centre mark prefers the community's square icon.
- **P5**: removed the dead `app-shell` pref plumbing from `useAppearance` (the stored key is still parsed, and the old device cache is cleared). Fixed three regressions: the phone tab bar lights Community on the Messages pages (`phoneTabFor`), the Setup hub `/admin/settings` marks Setup on the rail (hub fallback in `activePage`), and the org switcher has the header pills' focus ring below 1024px. Gave `.material-rail` its Increase Contrast answer, and moved four tests to Messages' new home. All five checks pass.

Owner-facing changes worth knowing:
- Community's app icon is now `users-round`, so it differs from Messages (`messages-square`).
- The channels page is labelled "Messages" (in Spotlight too).
- Badges stay red.
- The bar takes the page title at 28px of scroll, as Earnest does, while the large title is still partly visible.
- The header's centre shows the community's square icon where it has one, not the wide logo.

## Not in this plan
- Phone and tablet shell.
- Directus schema or permission changes. None are expected; if a package finds one is needed, it stops and reports.
- Earnest's assistant column, floating dock and weather widget.
