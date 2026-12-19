# Plan: Glass shapes. One header at every width, pill buttons, round rail icons

> Drafted 2026-12-12 on `main` at `ae36a2b7`. Status: **P1–P6 shipped 2026-12-12** on local `main` (not pushed; see Shipped). **P7 held** until `payments-easy` merges.
> Reference: `~/Sites/earnest/earnest` (read only). Its header is `app/layouts/apps.vue` (`.apps-shell__chrome`), its rail `app/components/App/Rail.vue`, its buttons `app/lib/button-variants.ts`, its shape tokens `app/assets/css/main.css:150-170`.
> Run by a **conductor session** that hands each package to a nested session, one at a time. See §6 before starting.
> Models: conductor and the P6 review on Opus 5.5, every other package on Sonnet 5.5. No Fable.

**Start with:** `You are the conductor for docs/plan-glass-shapes.md. Read that file, then run P1 to P6 in order, each in its own nested session, on local main, never pushing.`

---

## 1. What is wrong today

Measured as the demo admin on `/demo/admin/members` at 390, 700 and 900px, and in the code.

| Finding | Evidence |
|---|---|
| The community name is off centre below 1024px | `App/Nav.vue` uses `grid-cols-[auto_minmax(0,1fr)_auto]` on a phone, so the centre cell is whatever the two sides leave. At 390px the name sits left of centre and truncates ("HARBORVIEW LOF…"). At 700 and 900px the grid is `1fr auto 1fr` but the right cluster is about 360px wide, so the centre is squeezed against it. |
| The right cluster has three shapes and four controls | At 390px: a glass circle (+), two bare glyphs (search, messages), a filled avatar. From 640 to 1023px: a labelled "New" pill, a "Search or ask · Ctrl K" field-like pill, a round messages pill, the avatar. At 1024px and up: three matching 34px circles. |
| The bar has no fixed height below 1024px | `py-2.5 sm:py-4 lg:py-0`; the 56px band (`min-height: calc(56px + var(--safe-top))`) applies from 1024px only. |
| The search control looks like an input and is not one | It is a button that opens the Spotlight dialog. Earnest uses a 34px glyph button at every width. |
| Buttons are 8px rectangles | `App/button-variants.ts` returns `rounded-md app-hit` (plan-calm-shell §3, "not a pill"). `App/SplitButton.vue` hard-codes `border-radius: 8px`. The ⋯ and Filter buttons are rounded squares. Earnest's `appButtonClasses` returns `rounded-full`. |
| Rail icons are rounded squares | `App/Rail.vue` `.app-rail__chip` is `border-radius: 10px`, the item `12px`. Earnest drives both from `--app-icon-radius` and has a circle setting (`50%`, badge inset `-4px`). |
| Two navigation shapes | Below 1024px `App/TabBar.vue` is a rounded-rectangle bar (`1.125rem`) with labelled tabs. From 1024px it is the floating glass pill. Earnest uses the one pill at every width (`max-width: calc(100vw - 32px)`, labels hidden under 768px). |

Counts that size the sweep (`app/**`, outside `components/ui`): 1,161 `<AppButton>`, 20 `<ActionButton>`, 300 raw `<button>`, 10 stock `<Button>`, 119 button lines carrying their own `rounded-md|lg|xl`. Because the shape lives in `button-variants.ts`, P1 turns most of the 1,161 into pills without touching a call site; the sweep is the 119 overrides and the raw buttons.

## 2. Decisions

Recommended answers are written in; the conductor proceeds on them unless Peter changes one before the package that needs it starts.

1. **Search is a glyph button at every width.** It opens a dialog, so a field-shaped control promises typing in place and takes 180px the centre needs. The ⌘K hint moves to the tooltip (fine pointers only).
2. **Buttons are pills; icon-only buttons are circles.** This reverses plan-calm-shell §3's "8px, not a pill" for actions only. Navigation stays text (tab line, floor strip), status stays a dot and a word, filters stay one Filter button. The "one filled button per view" rule and the T1 to T4 tiers in `docs/button-type-case-system.md` are unchanged.
3. **Rail chips are circles**, with Earnest's circle badge inset.
4. **The floating pill is the app bar at every width, and Messages has its own slot in it** (Peter, 2026-12-12: option C). The tab bar below 1024px is replaced by the same glass pill, icon-only: four apps, Messages, More. Messages is meant to replace text messages and WhatsApp for the building, so it is one tap away at every width with its own unread badge, never under More and never merged into More's badge. Its header button and slide-over go.
5. **Liquid glass means shape and edge, not more blur.** Capsules and circles, concentric corners (an inner radius is the outer radius minus the padding between them), the existing lit rim (`--glass-rim-shadow`) with one specular top edge, floating chrome that clears the screen edge, and the existing spring press. No new backdrop-filter layers over content; `prefers-reduced-transparency`, Increase Contrast and `html.lite` keep their current answers.

## 3. Shape rules (the contract P1 writes down)

| Thing | Shape | Token |
|---|---|---|
| Labelled button, any tier | Capsule | `--shape-pill: calc(infinity * 1px)` |
| Icon-only button, avatar, org mark, rail chip | Circle | `--shape-circle: 50%` |
| Split button | One capsule, hairline between the two parts, each end capped | `--shape-pill` |
| Floating chrome (rail pill, selection bar, toasts) | Capsule when one row tall, else `--shape-float` | `--shape-float: 1.375rem` |
| Search and filter fields | Capsule | `--shape-pill` |
| Single-line fields: text inputs, selects (`AppSelectTrigger` and native), date fields | Capsule, in forms and filters alike (2026-12-19; they already were, except where a call site forced `rounded-md`) | `--shape-pill` |
| Textareas, list boxes | `0.875rem` | existing |
| Cards, sheets, dialogs, menus | Unchanged | existing |
| Tabs, floor strip, segmented control | Unchanged | existing |

Chrome controls keep Earnest's contract at every width: `--chrome-btn: 34px` box, `--chrome-face: 28px` face, and a 44px hit area on coarse pointers through `app-hit`.

## 4. Packages

Run in order. Each ends with its own checks and a local commit on `main`. Checks are sized to the change; the full suite runs once in P6.

### P1. Shape tokens and the button family (Sonnet)
- Add the §3 tokens to `core/app/assets/css/variables.css`.
- `app/components/App/button-variants.ts`: `rounded-md` becomes `rounded-full`. Confirm `size="icon*"` renders a true circle and `xs`/`sm`/`lg` lose their stock `rounded-md` through tailwind-merge. Rewrite the header comment (it cites plan-calm-shell §3).
- `App/SplitButton.vue`: one capsule, divider, capped ends. `App/HeaderMore.vue`, `App/FilterSheet.vue`'s trigger, `ActionButton.vue` (`circle`, `md`): circles and capsules from the tokens.
- Stock parts that call `appButtonClasses` (AlertDialog actions, pagination, calendar nav): check each in the kit.
- Port `loading` from Earnest's `App/Button.vue` only if it is a drop-in; otherwise leave it.
- New ratchet `scripts/audit-button-shape.ts` (`pnpm audit:button-shape`, added to `scripts/audit-all.ts`): flags `rounded-(sm|md|lg|xl|2xl|3xl)` or a literal `border-radius` on `<AppButton>`, `<ActionButton>`, `<button>` and `appButtonVariants()` sites outside `components/ui`. Baseline is today's count; `allow-shape: <why>` exempts a line.
- `scripts/lib/pill-budget.ts`: buttons no longer count as pills (they are meant to be). Re-measure and set `BASELINE` once, with a dated comment naming this plan. This is the only baseline this plan may raise or re-base.
- Docs: `docs/button-type-case-system.md` (tiers table says pill and circle), `docs/ux-standards.md`, a superseded note in `docs/plan-calm-shell.md` §3 and `docs/spec-calm-shell.md` §4 (SplitButton) and §5.
- `app/pages/ui-kit.vue`: a Shapes section showing every tier, size, the split button and icon circles in light and dark.
- Done when: the kit shows no rectangle buttons, `audit:button-shape --check`, `audit:pill-budget --check`, `audit:raw-buttons --check` and lint pass, and the button component tests pass. Screenshots of the kit at 375 and 1440.

### P2. Header at every width (Sonnet)
- `App/Nav.vue`: `grid-template-columns: 1fr auto 1fr` and `min-height: calc(56px + var(--safe-top))` at every width; drop `py-2.5 sm:py-4`. Side padding `0.75rem` / `1rem` / `1.5rem` as Earnest (`px-3 sm:px-4 lg:px-6`).
- Left: the org switcher circle. Centre: the community mark or name, which rolls to the page title once the large title is under the bar (already built for 1024px and up; use it everywhere, and drop the two-line centre below 640px). Centre `max-width` is the space the sides leave, so it truncates without moving.
- Right: at most three circles, `+`, search, avatar, on one `gap-2`. `App/CreateMenu.vue` is the `+` circle at every width (no "New" label). Search is one button, not two. Remove `.header-pill--wide`, the labelled search and its `kbd`.
- Messages button: P4 removes it. Until P4 lands it is a fourth circle with its badge, shown below 1024px only, so Messages is never unreachable between the two commits.
- `OrgSelector.vue`, `App/AccountMenu.vue`, `App/CreateMenu.vue`: read `--chrome-btn` / `--chrome-face` at every width, not from 1024px.
- Signed-out and marketing header: Login link and a pill "Get Started"; the phone marketing links row keeps working.
- Done when, at 320, 375, 414, 640, 768, 900 and 1024px in light and dark: the centre's midpoint is within 1px of the bar's midpoint (measure with `getBoundingClientRect`), the bar is 56px plus the safe area, no control overlaps the name at 320px with a 40-character community name, and focus rings show on all four controls. `pnpm check:phone` passes. Update `tests/components` for the nav.

### P3. Rail chips become circles (Sonnet)
- `core/app/assets/css/variables.css`: `--app-icon-radius: 50%`, `--app-badge-inset: -4px`. `App/Rail.vue` chip and item read them (`.app-rail__item` focus ring follows the circle); badge moves to the circle inset.
- Check dock magnification still grows from the bottom centre without clipping, the accent outline is a ring, and Setup's divider is unchanged.
- Any other "app icon" tile that should match (page-list sheet rows, Spotlight app results, `App/InstallCard.vue`): list them, convert those that show an app's chip, leave record icons alone.
- Done when: rail tests pass, screenshots at 1024 and 1440 in light and dark, Increase Contrast and `html.lite` still read.

### P4. One app bar below 1024px, with Messages in it (Sonnet)
- `App/Rail.vue` renders at every width. Below 1024px it shows the four phone slots (`shell.phoneApps.slots`), then Messages, then More: icon-only with `sr-only` labels, capped at `calc(100vw - 2rem)`, no magnification, 44px targets. Six targets must fit at 320px (6 × 44px plus gaps and padding inside 288px: tighten the gap to 2px and the pill's side padding to 6px there; do not shrink a target).
- A tap on an app opens its page-list sheet as the tab bar does today (`openPageSheet`); a one-page app navigates. More lists the apps that have no slot.
- Messages is a fixed slot wherever the viewer passes the `showChat` gate (channels module on, and admin, board or channel member), in the same position on every width (after the apps, before More and Setup). Its badge is `useChannelUnread().total`, live, and is not added to More's badge. A tap goes straight to the Messages page (roster first on a phone), not to a sheet. `phoneTabFor` no longer lights Community for it.
- Where the gate fails the slot is absent and the pill has five targets.
- The Messages page below 1024px: roster, then thread, with a back control from thread to roster. The pill stays on the roster and slides away inside a thread so the composer has the foot of the screen; leaving the thread brings it back. This replaces the desktop `channels-rail` cookie behaviour below 1024px only.
- **Leaving Messages must be obvious at every width.** Today (1024px and up) the only exit while the pill is away is a bare 30px ghost `×` in the roster header (`[data-messages-close]`, `ChannelsWorkspace.vue`), sitting mid-row beside an unlabelled rail-toggle glyph; it reads as "dismiss this sidebar", and there is no exit control at all below 1024px. Replace it with a back control at the leading edge of the roster header, before the "Messages" title: a glass circle with a left chevron and, from 640px, a label naming where it returns ("Members", from `exitTo`; "Home" when there is none). `aria-label` "Back to {place}", tooltip the same, `Esc` does the same when no dialog, sheet or menu is open and the composer is empty. The rail toggle moves into the roster's ⋯ menu as "Show app bar" / "Hide app bar". Below 1024px inside a thread the header's leading control is "‹ Messages" (back to the roster, where the pill is). Both controls are 34px circles with a 44px hit area and pass 3:1 against the roster ground.
- Remove `App/TabBar.vue`, the header Messages button (both forms) and `App/ChannelsPanel.vue` with `useChannelsPanel`, after confirming nothing else opens the panel (deep links from notifications and emails must land on the Messages page instead).
- `--app-dock-h` becomes the pill's height plus its offset, so page padding, toasts, the selection bar and the Storage drop pill still clear it.
- Done when: `pnpm check:phone` passes for every role (`--role`); as demo admin at 320, 375 and 768px Messages is one tap from any page and shows its own unread count; a member with no channel access sees no slot; a notification link to a channel opens that thread; the keyboard order is header, page, pill; nothing is hidden under the pill at 320px; and the nav tests (`tests/shared/nav-*.test.ts`, `tests/components/calm-shell.test.ts`, the `useChannelUnread` test) are updated and pass. Screenshots at 320, 375 and 768.

### P5. Sweep the call sites (Sonnet, three sessions in sequence)
Driven by `pnpm audit:button-shape --list --top` and `pnpm audit:raw-buttons --list --top`. Each session lowers both baselines in its commit and lists before and after.
- **P5a Homes and Work:** `app/components/{Members,Users,units,spaces,requests,projects,Tasks,Leads,moderation,ManageDirectory}`, their pages.
- **P5b Community and shell:** `app/components/{Communications,email,EmailBuilder,channels,Meetings,decisions,ideas,polls,Documents,Governing,storage,pages,PageBuilder,Boardroom,Responsibilities,feed,comments,Home,Notification,panels,ai}`, their pages, and what is left in `app/components/App`. Skip the two `Home` files the payments branch changed.
- **P5c Setup, account, operator:** `app/components/{Settings,Org,Profile,Auth,Admin,Ops,Support,Management,PropertyManagement,Delegation,Restrictions,connections,Legal}`, their pages, `app/pages/ui-kit.vue`.
- In each: remove per-button radius overrides, turn a raw `<button>` that is an action into `<AppButton>` or `<ActionButton>`, make icon-only buttons circles with an accessible name, and make inner corners concentric where a button sits inside a capsule (search fields, the selection bar). Leave marketing and landing-builder output (`Marketing`, `LandingBuilder`, `PageBlocks`, `core/app/assets/css/landing.css`) alone: those carry each community's public theme.
- Done when: `audit:button-shape` baseline is 0 for the session's folders (or each survivor has `allow-shape`), lint and the touched folders' component tests pass, screenshots of two pages per app at 375 and 1440.

### P6. Glass finish and review (Opus)
- One pass over floating chrome for decision 5: rail pill, selection bar, toasts, the Storage drop pill, sheets' grabbers. Same rim, same offset from the edge, concentric inner shapes.
- `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm audit:all`, `pnpm check:phone`.
- Browser pass at 375, 768, 1024 and 1440px, light and dark, plus reduced transparency and reduced motion: header, pill, Members, Requests, Meetings, Documents, a settings form, a destructive confirm, a sheet with a footer.
- Update this file's status with a Shipped list, and the header and rail rows in `docs/plan-earnest-shell-parity.md`.

### P7. Money, after payments-easy merges (held)
Not started by this conductor. Once `payments-easy` is on `main`: run the P5 recipe over `app/components/{Payment,Finance,Receivables,Funds,Bank,BillingAccount,Expenses,QuickBooks}`, `app/pages/[slug]/payments/**` and the admin Money pages, then bring `audit:button-shape` to 0.
- What is left after P6 is money only: `audit:button-shape` 37 and `audit:raw-buttons` 8, all in those folders and `pages/billing/[accountId].vue`. Bring both to 0.
- `app/components/Funds/AssessmentWizard.vue` uses the stock `<Button>` in five places; the audits do not catch it. Make them `<AppButton>`.
- Apply P6's rule to every raw button you convert: keep its old look apart from the shape (`docs/button-type-case-system.md`, "A converted raw button keeps its old look").

## Shipped

- **P1 `1dfe9901`**: shape tokens (`--shape-pill`, `--shape-circle`, `--shape-float`); every `AppButton` a capsule, icon sizes circles; `SplitButton` one capsule; `audit:button-shape` ratchet; the kit's Shapes section.
- **P2 `27f3da97`**: one 56px header at every width with a true centre; `+`, search glyph and avatar as 34px circles on the right.
- **P3 `691327be`**: rail chips are circles with the circle badge inset.
- **P4 `67955f71`**: the floating app pill at every width with Messages in its own slot and its own badge; the tab bar, header Messages button and slide-over are gone; a labelled way back from Messages.
- **P5a `d0935b9c`**, **P5b `0a622eea`**, **P5c `94fb669e`**: call sites swept by folder (Homes and Work; Community and shell; Setup, account, operator and page bodies).
- **P6 `2af84a38`**: converted buttons keep their old look apart from the corner (`<ActionButton link>` added for add-row text actions); comment actions are T3 `ActionButton`s (circles below 640px); Messages' back control is a 34px chrome capsule; floating chrome shares one rim and `--float-inset` / `--float-gap`; the two button audits skip the public-theme folders (§7) and sit at 37 and 8, money only; a row's ⋯ in a data table no longer opens the row from the keyboard; `/organizations` draws one header.

Owner-facing changes worth knowing:
- Every action button is a pill and every icon-only button a circle; colours and weights are what they were.
- Messages is one tap from anywhere, at every width, with its own unread count. Its way back says where it goes ("‹ Members") and Esc does the same.
- Comments show Reply / Edit / Delete / Report as small labelled pills (icons on a phone).
- The app pill, the selection bar, Storage's bulk bar and toasts float the same distance from the edge with the same lit edge.
- Keyboard: pressing Enter on a row's ⋯ in Storage's list opens the menu, not the folder.

## 5. Working beside the payments conductor

Another conductor is running `docs/plan-payments-easy.md` on branch `payments-easy` (worktree `~/Sites/hoaconnect/hoaconnect-payments-easy`), with nested worktrees `claude/pay-*` under `.claude/worktrees/`.

- This plan commits to local `main` in the main checkout. Never check out, merge, rebase, or edit `payments-easy`, any `claude/pay-*` branch, or anything under `.claude/worktrees/`.
- At the start of every package run `git diff --name-only main...payments-easy` and do not edit any file it lists. Today that is 27 files; the UI ones are `app/pages/[slug]/payments/*` (2), `app/components/Payment/*` (2) and `app/components/Home/*` (2). None of the shell or button files are on it.
- Money folders are P7's, whether or not the branch has touched them yet.
- Central changes (P1 to P4) reach the payments screens when that branch merges `main`. If that merge would conflict in a file this plan changed, this plan's version of shape and that plan's version of behaviour both stand; report it, do not resolve it on their branch.
- Leave untracked files that are not this plan's alone (today: `docs/prompts/payments-easy-plan-with-additions.md`). Stage by path, never `git add -A`.
- A dev server is usually already running from the main checkout on port 3000. Use it; do not start a second one or stop it.

## 6. Conductor rules

- One nested session per package, one at a time, on the model §4 names. Brief each with: this file, its package, §3, §5, and the commit of the package before it.
- Check each package's result yourself (diff, the audits it names, one screenshot) before starting the next. Fix small misses in a follow-up to the same session.
- Run to the end without asking between packages. Stop only for: a Directus schema or permission change (none expected), or a conflict with the payments branch under §5.
- Never edit `app/components/ui/**`; wrap instead. Never push or deploy. Never lower a test's strictness or raise a baseline, apart from the one re-base in P1.
- Browser checks sign in through the demo ("Try the demo" on `/demo`, or `POST /api/demo/login`); `pnpm check:phone --role` walks the other personas.
- When done, report what shipped, what P7 still holds, and the commits.

## 7. Not in this plan
- Card, sheet, dialog and input radii; type; colour.
- Public community sites and the marketing site.
- Directus schema or permissions.
- Earnest's assistant column, weather widget and squircle (`corner-shape`) option.
