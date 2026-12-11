# Home, option D: "Hybrid" (a stack, your tiles, What's new)

_The owner's pick after reading A "Focus", B "Brief" and C "Trim", with an added requirement that it
feel iOS-native (section "The iOS-native feel" in (b)): A's ranked next action, as a
touch-first card stack; a small row of tiles each person chooses; What's new. Plan only; nothing here
is built. Mock-up: `docs/home-mockups-hybrid.html` (open from disk; role switcher, desktop and phone
frames, working gestures)._

**The idea in one line.** Every home is the same three parts: **the stack** (things that need you,
ranked, one card on top, swipe or tap to clear it), **your tiles** (two to six numbers you chose, in the
order you chose, synced across devices), **What's new**. Nothing else.

The inventories of today's home are in A (a) and B (a) and are not repeated. The counts that matter:
today an admin meets 19 blocks and about 34 standing controls, a resident 10 to 17 blocks and about 20.
D's home is **3 blocks** for everyone and **4 to 8 standing controls** (the top card's two verbs, See
all, the tiles, Edit tiles, What's new's See all, one header action).

---

## (a) The design per role

### The shape (every role)

```
Good morning, Dana                                    [ header action ]
Owner, unit 214 · Board treasurer          (hats line, only with 2+ hats)

NEEDS YOU · 1 of 5                                          See all 5
┌──────────────────────────────── top card ──┐
│ ● DUE FRIDAY                       Board   │   ← eyebrow: why now; hat word with 2+ hats
│ Approve the Bayside Roofing invoice        │
│ $12,400 · needs 2 of 3 · Priya signed      │
│ [ Review & approve ]          Later        │   ← verb (opens its sheet) · Later
└────────────────────────────────────────────┘
  └──── 2 ghost cards peek beneath (depth cue) ──┘

YOUR TILES                                                 Edit tiles
[ Past due $4,180 ] [ Collected ▁▃▅▇ ] [ Contracts 2 ] [ + ]    (phone: snap row · desktop: grid)

WHAT'S NEW                                                    See all
  4 rows (announcements, documents; admin/board: insight notices)
```

**Header action** (one, top right, per the calm-shell shape rule): admin `New ▾` (Announcement, Email,
Document, Invite member, Form to sign: locked with "Plus" if the plan lacks it); owner and tenant `New
request`; manager, board-only and team none.

**No facts line, no glance band.** In A and C the admin and manager kept one facts sentence; in D the
tiles are that sentence, chosen by the person. One place for numbers.

### What feeds the stack, and how it is ranked

Every source becomes a `NeedItem` (A's `FocusItem`, renamed because it is now a card, not a hero):

```ts
interface NeedItem {
  key: string;              // stable, de-dup by the stacks' factKey rule
  hat: HomeRole;            // whose responsibility
  tier: 0 | 1 | 2 | 3;      // see below
  due?: string; age?: number;
  eyebrow: string;          // "Due Friday", "Waiting 6 days", "Payment failed"
  title: string;            // a plain sentence (B's wording, not B's template engine)
  detail?: string;
  verb: { label: string; kind: "sheet" | "instant" | "link"; money?: boolean; destructive?: boolean };
  snoozable: boolean;       // false for tier 0
}
```

| Tier | Meaning | Examples |
|---|---|---|
| **0 Blocking** | Broken, or money at risk | **Billing: a payment failed** (`setupIssues` → `subscription_status === "past_due"`) · **Billing: trial ends in ≤ 7 days** · payouts off with payments on · owner's balance overdue · an approval waiting only on you for > 7 days |
| **1 Due soon** | Has a date within 3 days or past it | dues ≤ 3 days · notice or form due · vote closing · task due today · request past its SLA (manager) |
| **2 Waiting on you** | No date pressure | approvals · AI proposals (Decide) · queue rows · tasks · undated notices and forms · trial ends in 8 to 14 days |
| **3 Soft** | Worth doing | RSVP for a meeting in the next 14 days · unread conversations · area-queue counts |

Order: tier, then overdue, then soonest due, then oldest, ties to the higher hat (`HOME_ROLE_ORDER`).
Tier 3 never sits on top while tiers 0 to 2 have anything, and never at all for admin and manager.

Rules carried from A, because the code forces them: **settle, then pick** (sources are `server:
false` and answer at different times; the stack shows a fixed-height skeleton card until all answer,
then deals); **the top card is sticky** (a late source joins underneath, it never replaces the card
you are reading); **a failed source is never "caught up"** (a one-line "Couldn't load approvals ·
Retry" card is dealt at the bottom); **waiting on someone else is not a need** (a resident's own open
request is a tile, not a card).

Caught-up wording borrows B's plain sentences, without B's template system: one pure function,
`caughtUpLine(roles, facts)`, returns one sentence and an optional second line.

### Admin (running community)

- **Stack sources**: setup health (billing tier 0) · money approvals (new for the admin, as A) · stacks
  Decide (AI proposals) and Do (overdue requests, lapsed vendor cover, minutes) · acknowledgment and
  form tracking with a due date ≤ 3 days and people missing · unread channels (tier 3, list only).
- **Default tiles (3)**: Past due · Open requests (with "3 over 30 days") · Members.
- **Catalog (largest, 12)**: Past due · Collected, 12 months (sparkline) · Open requests by age (bars)
  · Members · Owners vs tenants · Occupancy · Email engagement (open rate) · Acknowledgments outstanding
  · Forms to sign outstanding (**locked** without Forms: "On Plus · See plans") · AI briefing
  (**locked** without the AI tier) · Payments (**locked** state "Turn on payments" when the module is
  off: the module, not a plan, but the payments revenue line) · Unread messages.
- **Caught up**: "You're all caught up. 12 requests are moving with your team." Under it, at most one
  plan suggestion (A's slot): "Collect signatures online with Forms to sign — on Plus. See plans".
- Pre-launch: `HomeSetupChecklist` stays the whole home until Go live (unchanged).

### Manager

- **Stack**: the delegated queue (`useManagerHome`), oldest past SLA first; approvals where they hold
  `money:read`; unread (tier 3, list only). The card's verb is **Reply** (opens the request
  slide-over); **Assign** is the second button (the existing Move-to picker as a menu). The drag-to-
  person strip stays on Inquiries.
- **Default tiles (2)**: Open across communities · Hours to finish, 8 weeks (sparkline).
- **Catalog (5)**: + Oldest open · Open by community (bars) · Unread messages.
- **Caught up**: "Your queue is clear. Median 14 h to finish this month." No household, no portal (a
  manager with no home here no longer gets a resident's page).

### Board member

- **Stack**: approvals (`/api/org/money/approvals`, with who signed) · votes · acknowledgment and form
  tracking when due ≤ 3 days · plus the owner's or tenant's sources.
- **Default tiles (3)**: Past due, of all owed (meter) · Collected this month (sparkline) · Contracts
  ending in 90 days.
- **Catalog (7)**: + Signatures outstanding (ring) · Members · Next meeting · Budget used this year
  (only with Funds on).
- **Caught up**: "Nothing needs the board right now. Owners owe $4,180 past due." (if $0: "Every
  account is current.")

### Team / committee member

- **Stack**: my tasks, soonest due · my area's queue counts (tier 3) · plus residency sources. Verb:
  **Mark done** (instant, swipe-completable, undoable).
- **Default tiles (2)**: Tasks done this month (ring) · Due this week (strip).
- **Catalog (4)**: + Area queue · Next meeting.
- **Caught up**: "No tasks are waiting on you. 3 are due next week."

### Owner

- **Stack**: dues (`buildUpNext`) · votes · forms to sign · notices to acknowledge · RSVP (tier 3).
  With QuickBooks leading (`payable: false`) the dues card's verb is "How to pay" (a link), as today.
- **Default tiles (2)**: Balance (due now, or "Paid up · next $385 Apr 15") · My requests.
- **Catalog (5)**: + Paid this year (ring) · Next meeting · Management contact.
- **Caught up**: "You're all set. Next dues: $385 on April 15."

### Tenant

- **Stack**: notices to acknowledge · forms to sign · a charge only if billed (`hasOpenCharge`) ·
  building events to RSVP (tier 3).
- **Default tiles (2)**: My requests (count and the latest state, replacing the duplicated status
  tracks) · Next in your building.
- **Catalog (4)**: + Management contact · Recent documents.
- **Caught up**: "You're all set. If something in your home needs fixing, report it." (`New request`).

### Multi-hat (board member who owns, the common case)

- **One stack** across hats, ranked by tier, not by hat. Every card carries a hat word ("Board", "Your
  home") only when the person holds two or more hats. Own dues overdue (tier 0) beats a fresh approval
  (tier 2); an approval waiting > 7 days only on you (tier 0) beats dues due next week (tier 1).
- **Tiles**: the catalog is the union of the hats' catalogs; the cap stays 6. Defaults for several hats
  are dealt round-robin in role order up to **4**: board's first, owner's first, board's second,
  owner's second (Past due · Balance · Collected · My requests). A person with more hats does not get
  a busier home, only a bigger catalog.
- **See all** groups by hat: Board (3) · Your home (2).

### Loading, empty and failure

- Loading: one skeleton card with two ghosts, tiles as fixed-size skeletons from the saved layout (the
  layout is known before the data, so nothing jumps).
- Caught up: the stack becomes one calm card (check mark, the sentence, the optional second line);
  the ghosts go. Never a blank page.
- A tile whose source fails reads "—" with a retry on tap; it never disappears (the layout is the
  person's, not the data's).

---

## (b) The interaction spec

One rule over all of it: **every gesture is a shortcut for a visible button**. Nothing can only be
done by gesture.

### The stack

| Gesture | Meaning | Button | Keyboard (focus on the stack's top card) |
|---|---|---|---|
| Swipe **right** | **Do it.** For a `sheet` verb (pay, vote, sign, approve, reply): opens its sheet; nothing is committed by the swipe. For an `instant` verb (acknowledge, mark done, dismiss notice): completes it, with Undo. | The card's filled verb | `Enter` or `→` |
| Swipe **left** | **Later.** The card goes to the bottom of the stack for this visit; after a second Later it is snoozed until tomorrow (per device). Tier 0 cards cannot be snoozed past this visit: they come back next visit. | `Later` (text button) | `←` or `L` |
| Tap the stack (not a control), or **See all N** | **Fan open**: the stack unfolds into the full ranked list in place, grouped by hat for multi-hat people; each row has the same verb and Later. **Fold** returns to the stack. | `See all N` / `Fold` | `Enter` on See all; `Esc` folds |
| Undo | Restores the last card to the top (and reverts an instant verb). | `Undo` in the toast, 6 s | `⌘Z` / `Ctrl+Z` while focus is in the stack |
| Vertical drag on a card | **Page scroll.** Never captured. | — | — |

**Money and destruction never complete on a swipe.** `verb.money` (pay, approve, record a payment) and
`verb.destructive` (decline, cancel, delete) open a sheet or a confirm; the commit is an explicit tap
inside it. Decline is never on a swipe at all: it is the second button inside the approve sheet.

**Instant verbs commit late.** A swipe-completed acknowledge or mark-done is shown as done at once,
but the write is held for the 6 s Undo window (flushed on `pagehide`/`visibilitychange` so leaving
does not lose it). Undo inside the window costs no server call. This matters because an acknowledgment
is a record the board relies on and has no server-side un-acknowledge.

**Thresholds** (pure, in `core/shared/motion/kit-b.ts`, next to the swipe-row and sheet constants):

| Constant | Value | Why |
|---|---|---|
| Axis lock (`SWIPE_LOCK_PX`, existing) | 8 px | Below it nothing is decided; above it, the larger axis wins. Vertical → the card lets go and the page scrolls. |
| `CARD_COMMIT_FRACTION` | 0.35 of the card width, capped at 120 px | A deliberate move, reachable one-handed on a 375 px phone (≈ 115 px) |
| `CARD_COMMIT_VELOCITY` | 0.5 px/ms with at least 32 px travel | A flick commits; a twitch does not |
| `CARD_EDGE_DEADZONE` | a pointerdown within 28 px of the viewport's left or right edge is ignored | `useEdgeSwipeBack` claims 24 px from the left; iOS and Android system back gestures claim the edges. The stack never competes. |
| Tilt | `dx / 22` degrees, max 8° | Reads as a card; off under reduced motion |
| Return | release below threshold springs back on `SPRING.snappy`, seeded with the release velocity | A spring, not a curve: see "The iOS-native feel" |
| Peek coupling | the next card scales from 0.95 toward 1 and rises from 12 px toward 0 in step with `|dx| / threshold` | The next card visibly gets ready while you drag |

`touch-action: pan-y` on the card: the browser keeps vertical scrolling native, and the card gets
horizontal moves. Mouse drags work too (a fling with a mouse is natural on a card, unlike a row), but
a mouse click without travel is a tap.

**Reduced motion.** The drag still follows the finger (that is input, not animation), but there is no
tilt, no fly-out, no rise and no fan: release past the threshold swaps the card instantly; See all
shows the list instantly. GSAP is never imported (the guard runs first, as `Stack.vue` does).

**Screen readers.** The stack is a `region` named "Needs you, 5 items"; the top card is an `article`
with its position ("1 of 5"); the peek cards are `aria-hidden` and `inert`; after an action a polite live region says
"Done: Pool rules acknowledged. Next: Vote on the 2027 budget. Undo available."

### The tiles

| Gesture | Meaning | Button | Keyboard |
|---|---|---|---|
| Tap a tile | Open its page (Payments, Requests, Money…) | the tile is a link | `Enter` |
| **Press and hold** a tile (400 ms, < 8 px movement) | Enter **edit mode** (haptic tick). Keep holding and move to drag it at once. | `Edit tiles` | `Enter` on Edit tiles |
| Drag in edit mode | Reorder; others make room | each tile's `⋯ Move to…` menu (AppSortable's) | focus a tile, `Alt+←/→` (AppSortable's), `Home`/`End` |
| `−` on a tile in edit mode | Remove (Undo toast) | the `−` button (44 × 44 hit area) | `Delete` / `Backspace` on a focused tile |
| `+` tile | Open the **catalog sheet** | `+ Add tile` | `Enter` |
| `Done` | Leave edit mode, save | `Done` | `Esc` |

- **Resting layout**: phone, a horizontal row with CSS `scroll-snap-type: x mandatory`, tiles 42 % of
  the width so the next one peeks (the cue that it scrolls); desktop (≥ 768 px), a 3-column grid.
- **Edit mode** lays the tiles out as a wrapping grid on every width (2 columns on a phone). Dragging
  inside a horizontally scrolling row fights its scroll; a grid does not, so the conflict never arises.
  Edit mode also turns off the tiles' links.
- **Cap 6.** At the cap, catalog `Add` buttons are disabled with "Remove one to add another".
- **Lift.** When the long press fires, the held tile lifts (scale 1.06, a deeper shadow) and stays lifted
  while it is dragged; the others move out of its way on a spring. **No jiggle** (see the iOS section).
- **Catalog sheet** (`AppBottomSheet`): the role's catalog, each row with a tiny preview, `Add` or
  `Added ✓`; locked rows (admin only) say what unlocks them, with `See plans` / `Turn on payments`.
  Residents and board are never shown a locked row: upsell only to the person who pays.
- **Saving**: each change saves (debounced 800 ms) to the account; the device cache paints first.

**Stackable tiles: decided against.** A board member's two money tiles as one swipeable mini-stack
would hide the second number, add a second horizontal gesture inside a horizontally scrolling row,
and teach a gesture for one role only. Six plain tiles are simpler than three stacks.

### Sheets (pay, vote, sign, approve, catalog)

All are `AppBottomSheet`, which already has what the brief asks for: drag the header down to settle
at medium or dismiss (`SHEET_DISMISS_DISTANCE` 100 px, `SHEET_DISMISS_VELOCITY` 0.5 px/ms, fling
260 px / 1.5), a grabber, a ✕ on wide screens, `Esc`, focus trap and return, and "Discard changes?"
on a dirty form. D adds nothing to it. The pay and approve sheets set the existing "disable drag,
Escape and backdrop" prop **while a payment or decision is submitting**, so a stray pull cannot
dismiss a sheet mid-charge.

### Touch targets and conflicts

- Every control ≥ 44 × 44 px (the `Later` text button and the tile `−` get padded hit areas).
- Gestures never start in the 28 px edge zones; the stack never captures vertical movement; the
  tile row's horizontal scroll is native (and `useEdgeSwipeBack` already aborts inside sideways
  scrollers); edit mode removes horizontal scrolling instead of fighting it.
- Long-press is the only hidden entry, and it has a visible twin (`Edit tiles`).

### Discoverability (older residents)

- The verbs are buttons with words; a resident who never swipes loses nothing.
- First visit only, per account (`app_prefs.home.hinted`): the top card nudges 24 px left and back
  once, with the line "Swipe or tap Later to come back to it" under it. Never again, never under
  reduced motion.
- "1 of 5" and the ghost cards say "there is more"; See all is a word, not an icon.


### The iOS-native feel

The owner asked that the home feel iOS-native. Here that means **behaving** like iOS (physics, depth,
direct manipulation, the right surfaces), not dressing up as an iPhone: the same motion on Android and
with a mouse, nothing copied from Apple's art, and every rule above (buttons for every gesture,
keyboard, 44 px, reduced motion) still holds. Most of the surface layer already exists in the app; the
new work is motion.

| Quality | How, here | Exists or new |
|---|---|---|
| **Springs, not curves** | One pure damped-spring solver, `spring({ response, damping, velocity })` in `core/shared/motion/spring.ts` (SwiftUI-style response and damping fraction). It gives a progress function **and** a sampled CSS `linear(…)` easing with its settle duration. GSAP takes the function as its `ease` (GSAP accepts a function ease, so no plugin is needed); CSS transitions and WAAPI take the `linear()` string. Presets: `snappy` (0.35 s, 0.86), `smooth` (0.5 s, 1.0), `lift` (0.3 s, 0.7). The existing `EASING.spring*` cubic-béziers stay as the fallback where `linear()` is unsupported (Safari < 17.2, Chrome < 113). | **New** (≈ 80 lines + tests) |
| **1:1 tracking, interruptible** | Pointer events write the transform every move, no ticker (as `AppBottomSheet` and `useSwipeRow` already do). Grabbing a card or sheet mid-spring reads its live position from the computed matrix, cancels the animation and continues from there. | Pattern exists; interrupt is **new** in `CardStack` |
| **Velocity into release** | The release velocity (last two moves) both decides (flick commits / dismisses) and seeds the spring's initial velocity, normalised by the distance left, so a fast throw keeps its speed. | **New**, uses the existing velocity code |
| **Rubber-banding** | iOS's curve, `rubberBand(offset, dimension, 0.55)`, past every limit: a sheet above its large detent, a card dragged on a stack of one, a tile at the grid edge. Replaces the linear `SHEET_RUBBER_BAND` factor. | **New** pure fn; `kit-b.ts` |
| **Stack as Wallet / notifications** | The two cards under the top are **real cards** (the next items' eyebrow and title, faded), scaled 0.95 / 0.90 and offset 12 / 24 px, replacing `Stack.vue`'s pseudo-element ghosts. While dragging, they move toward the next pose; on commit the top card leaves on a velocity-seeded spring and the peek settles into the top slot: the same elements, so the rise is continuous. **Fan-open** is a GSAP **Flip** from those very cards into the list rows (rows 1–3 start where the three cards were), one continuous motion. | **New** (`CardStack`) |
| **Sheets with detents** | `AppBottomSheet` already has the grabber, medium (50 dvh) and large detents, drag-to-dismiss, flick, and a detent haptic. **Missing: the page receding** (scale 0.94, rounded, dimmed) behind a sheet. Add an opt-in `recede` prop to `AppBottomSheet` (a project component in `App/`, not `ui/`): it transforms the app root on open and tracks the sheet's drag position. Opt-in because a global change would touch every sheet in the app. The scrim is a dim, not a blur. | Detents **exist**; recede **new** |
| **Tiles like the Home Screen** | Long press lifts (scale 1.06 + shadow, the shadow on a pseudo-element whose opacity animates, never an animated `box-shadow`); `AppSortable`'s siblings get the `lift` spring as their move easing; edit mode shows a remove badge and the `+` tile. **Jiggle: no.** It is charming on a personal phone, but for this audience (older residents, board members on a laptop) a whole grid wobbling reads as "something is wrong", it is perpetual motion with no information in it, and it costs battery while the page is idle. Edit mode is said by the badges, the dashed outline, the Done button and the hint line instead. | Lift **new** CSS; sortable **exists** |
| **Large title** | `AppLargeTitle` / `HeaderOutlet` already collapse the large title into the bar on scroll (opacity and transform, reduced-motion switch at halfway). The greeting is that large title on phones. | **Exists** |
| **Grouped inset lists** | What's new renders with `AppGroupedList` / `AppGroupedRow` (inset rows, hairline separators inset past the icon). | **Exists** |
| **Translucent bars** | `glass-bar` / `mat-blur-*` (20 px blur + saturate) with the `prefers-reduced-transparency` / `prefers-contrast` fallback to a solid elevated ground. | **Exists** |
| **Continuous corners** | `ios-card`'s radius, plus `corner-shape: superellipse(…)` under `@supports` as progressive enhancement (Chromium only today; Safari and Firefox keep plain radii, which is fine). One rule in `earnest-ui.css`. | **New**, one line |
| **Hairlines, safe areas, 44 px** | `--mat-hairline`, `--card-edge`; `--safe-top/right/bottom/left` in `variables.css`; 44 px is already the rule (b). | **Exist** |
| **Type** | The app's type is Proxima Nova, the brand face, with the `type-*` scale. A system font stack would be a parallel style; keep the brand face, use tabular numerals on tiles. **Open call for the owner** if "system font" was meant literally. | **Exists** |
| **Light and dark** | Every colour is a theme token with `light-dark()` pairs; contrast is audited. | **Exists** |
| **Pressed states** | `earnest-ui.css`'s press (`scale(0.97)` on touch down) on buttons, tiles, rows and the card itself. | **Exists**; applied to the new parts |

**Haptics, plainly.**
- **iPhone Safari** has no Vibration API. The only haptic the web gets is the switch-control tick when
  the person's own tap lands on a switch's label (`AppHapticTick`). So on iPhone a **tap** on the card's
  verb, Later, Done or Add can tick (wrap those buttons with `AppHapticTick`), but a **swipe commit, a
  detent snap and the long-press lift cannot**: they happen without a tap on a label. The visual press
  state and the motion are the feedback; a haptic is never the only signal.
- **Android Chrome** supports `navigator.vibrate`: `useHaptic()` already fires `detent` on snaps, and
  the stack adds `light` on swipe commit and `medium` on lift (all silenced under reduced motion).
- **Installed PWA**: on iPhone it changes nothing for haptics; it gives full screen, real safe-area
  insets and the system's own edge-swipe back (which is why `useEdgeSwipeBack` is off there, and why the
  stack's edge dead zones matter more). On Android an installed PWA behaves like Chrome for vibration.

**Desktop and Android.** Springs, peeks, lift and Flip are the same with a mouse; tilt is kept (it
reads as a card, not as an iPhone). Desktop sheets stay the centred dialog with ✕ (no detents, no
recede: a receding desktop page would be a costume). Android's back gesture comes from **both** edges,
which the 28 px dead zones on both sides already respect. Keyboard paths are unchanged.

**Performance on low-end phones, and the fallback.**
- **Springs cost nothing at run time**: the solver runs once per release (≈ 60 samples), and the motion
  is a compositor-run `linear()` transition on transform and opacity. No `requestAnimationFrame` loop
  (which also stalls in background tabs).
- **Backdrop blur is the expensive part**: every frame of scrolling re-blurs what is under the bar. The
  home has exactly two blurred bars (top, tab bar) and **no blurred scrim**. Fallback ladder: the
  existing `prefers-reduced-transparency` / `prefers-contrast` → solid bars; plus a new `html.lite` class
  set once at boot when `navigator.deviceMemory <= 2` or `hardwareConcurrency <= 4` (Chromium reports
  these; Safari does not, and iPhones handle the blur well) → solid bars and no page recede (dim only).
- **Page recede** scales one large layer: `will-change: transform` only while a sheet is open, removed
  on close; skipped under `lite`.
- **Peek cards** are two extra DOM nodes; their shadows are static.
- **Reduced motion**: no springs, no tilt, no recede, no lift scale (the outline still shows the held
  tile), no Flip; state changes are instant. Detent snapping still happens, just without travel.

---

## (c) The components

### New primitives (project components, role-agnostic)

| Component | What it is | Motion |
|---|---|---|
| `app/components/Home/CardStack.vue` | Generic stack: `items`, a default slot rendering the top card, `#peek` slot for the two cards beneath, `#row` slot for the fanned list, emits `do`, `later`, `undo`, `fan`. Owns swipe (pointer events + pure decisions), interrupt, peek coupling, count, fan/fold, the live region, the reduced-motion path. Knows nothing about HOAs. | GSAP core + **Flip** (fan/fold, undo return), eased by the spring function; drag and spring-back are pointer events + `linear()` springs |
| `core/shared/motion/spring.ts` | `spring()`, `springEase()`, `springLinear()`, presets; `rubberBand()` joins `kit-b.ts`. Pure. | — |
| `app/components/Home/NeedCard.vue` | Renders one `NeedItem`: eyebrow, hat word, title, detail, verb + Later. | none (CSS) |
| `app/components/Home/TileRow.vue` | The tile row: snap row / grid, edit mode, long-press, add tile, remove, wraps `AppSortable` for the reorder. | CSS only |
| `app/components/Home/Tile.vue` | One tile: label, value, optional mark slot (existing `Sparkline`, `Ring`, `Meter`). | CSS |
| `app/components/Home/TileCatalogSheet.vue` | The catalog on `AppBottomSheet`. | CSS (the sheet's own) |
| `app/components/Home/CaughtUp.vue` | The empty stack card, sentence + optional plan suggestion. | CSS |
| `core/app/composables/useNeeds.ts` | Gathers the role's sources, adapts to `NeedItem`, settle-then-pick, sticky top, deferred instant commits, snooze. | — |
| `core/app/composables/useHomeTiles.ts` | Layout (device cache → account), catalog for the roles, add/remove/move, debounced save. Replaces `useDashboardWidgets`. | — |
| `core/shared/home/needs.ts` | `NeedItem`, `rankNeeds`, tiers, `caughtUpLine`. Pure. | — |
| `core/shared/home/need-sources.ts` | Adapters from today's row types (A's step 2 list). Pure. | — |
| `core/shared/home/tiles.ts` | `TILE_CATALOG`, per-role catalogs and defaults, `tilesFor(roles, modules, plan)`, `mergeLayout`. Pure. | — |

### GSAP: exactly where

Loaded the way `Stack.vue` loads it: **reduced-motion guard first**, then a memoised dynamic
`import("gsap")` (and `import("gsap/Flip")`), transform and opacity only, `clearProps` on landing,
tweens killed on unmount (or `useGsap`'s context, which reverts everything).

| Part | Tool | Why |
|---|---|---|
| Card follows the finger | **Pointer events + inline transform** (no GSAP) | Same as `useSwipeRow` and `AppBottomSheet`; per-frame 1:1 drag needs no ticker; decisions are pure and unit-tested |
| Fly-out after release, next card rising, peeks shifting | **GSAP timeline** (core) with `ease: springEase(…)` seeded by the release velocity | Three elements in sequence, velocity-matched, interruptible if a second swipe starts mid-rise |
| Spring-back, sheet detent snap, tile siblings moving | **CSS `linear()` springs** (WAAPI / transitions) from `springLinear()` | Compositor-run, no ticker; fallback `--spring-out` |
| Page recede behind a sheet | **CSS transform** on the app root, tracked to the sheet's drag | One layer, `will-change` only while open |
| Fan open / fold, undo returning a card | **GSAP Flip** | A layout change (stacked → list) is what Flip is for; the plugin file already names it so |
| Sheet drag and dismiss | **CSS** (`AppBottomSheet`, unchanged) | The app's policy: sheets are compositor transitions |
| Tile row scroll | **CSS scroll-snap** | Native momentum, zero JS, best on low-end phones |
| Tile reorder | **`AppSortable` (vuedraggable / SortableJS)** with its built-in 150 ms animation | Already has press-and-hold delay, `Alt+arrows`, Move to…, Undo toast, live region |
| Edit-mode entry, tile add/remove | **CSS transitions** | Simple enters and leaves |

**Not used: Draggable, InertiaPlugin, Observer.** Draggable would duplicate the pointer code the kit
already has and fight `touch-action`; inertia is unnecessary for a card that only needs a release
velocity; Observer is for page-level gestures. (The client plugin registers all six plugins at boot;
that is a separate, existing cost, noted in (e).)

**`swiper`**: not used on the home (it is not today either); it stays for `LandingGallery` and
presentations. **`vuedraggable`**: kept, through `AppSortable` only; no direct import on the home.

### Reused from `app/components/Home/`

| Today | In D |
|---|---|
| `Stack.vue` | **Generalised** into `CardStack.vue`: its `light-dark()` alpha reasoning (now on the peek cards' fade; the pseudo-element ghosts themselves are **replaced** by real peek cards), its motion policy comment, the memoised loader, the height-tween-with-the-stagger fan, `closing` keeping rows mounted through the fold. Then deleted. |
| `StackItemRow.vue` | **Reused** as `NeedCard`'s evidence slot for admin AI items (proposal text, Edit, Propose) until folded in; deleted at the end. |
| `useStackItems` (composable) | **Kept** as a source (Decide, Do); Know rows go to What's new. |
| `PaySheet.vue`, `VoteSheet.vue`, `Rsvp.vue` | **Reused** as the sheets cards open. |
| `SignForms.vue`, `Acknowledge.vue`, `BoardNeeds.vue` | Their verbs **extracted** (A's step 3: sign sheet, `useAcknowledge`, `useApprovalDecide`), the list UIs deleted. |
| `WhatsNew.vue` | **Reused**, gains the Know rows. |
| `SetupChecklist.vue`, `AdminSetup.vue` | **Kept** (pre-launch home). |
| `KeyFigures.vue`, `BoardGlance.vue`, `ManagerGlance.vue`, `TeamGlance.vue`, `GlanceRail.vue`, `ChartRail.vue` | Their **data** (`useHomeGlances`, `glances.ts`) feeds tiles; the components are **deleted**. |
| `useSwipeRow`, `AcknowledgeRow.vue` | The row swipe is **replaced** by the card swipe (an acknowledgment is a card now); `useSwipeRow` stays for other lists. |

### Deleted

`Stacks.vue`, `Stack.vue`, `StackClearWizard.vue` (the stack is the walk now), `StackItemRow.vue` (at
the end), `UpNext.vue`, `BoardNeeds.vue`, `TeamNeeds.vue`, `TeamQueue.vue`, `ManagerQueue.vue`,
`AckPending.vue`, `FormTracking.vue`, `AcknowledgeRow.vue`, `TaskRow.vue` (if unused elsewhere),
the glance components above, `AmbientBackground.vue` + `useHomeAmbient` (see the open call in (f)),
`dashboard/WidgetCard.vue`, `WidgetGallery.vue`, `ActivityTimelineChart.vue` (two fake series),
`useDashboardWidgets.ts` and its test.

### Where the charts and the widget grid go

C's finding holds: every chart already has a hub home (`Admin/MoneyGlance` on Payments,
`Admin/RequestsGlance` on Requests, `Admin/PeopleGlance` on Members, `EmailActivityPage`). The full
charts live there; the home's tiles carry one number and one small mark each and link there. **No
Insights page** (A's), no dashboard page: the tile catalog is the personal dashboard, at the right
size for a home.

---

## (d) The per-user layout preference

**Finding: no new collection is needed.** `directus_users.app_prefs` (JSON) already exists for
exactly this kind of thing (dock names, tint, attention line), with `GET`/`PATCH /api/user/app-prefs`,
a sanitizer that drops unknown keys, and a device-cache-then-account resolution in `useAppearance`.
The home layout becomes one more section of it.

```ts
// core/shared/nav/app-prefs.ts, new section
interface HomePrefs {
  hinted?: boolean;                       // the one-time swipe hint was shown
  orgs?: Record<string /* org id */, {
    tiles: string[];                      // ordered tile keys, ≤ 6, known keys only
    roles: HomeRole[];                    // the hats held when last saved
    at: string;                           // ISO, for pruning
  }>;
}
```

- **Route**: `PATCH /api/user/app-prefs` gains `home: { orgId, tiles }` (and `home.hinted`). The
  server checks the session user holds a role context in `orgId` (the helper behind
  `api/org/role-context.get.ts`), filters `tiles` through `tilesFor(roles, modules, plan)` from
  `core/shared/home/tiles.ts`, caps at 6, stamps `roles` and `at`, and replaces only that org's
  entry (`mergeAppPrefs` learns a per-key merge for `home.orgs`). At most 50 org entries; the
  oldest `at` is pruned first.
- **Read**: no new read. `useAppearance` already fetches `app_prefs` once per session; `useHomeTiles`
  reads the same object (cache in `localStorage` key `home-tiles:<orgId>` for first paint).
- **Permissions**: none change. As today, the field is read and written only by these routes, with
  the admin token, for the session's own user.
- **Merge rules** (pure `mergeLayout(saved, catalog, defaults, roles)`, tested):
  1. No saved entry → the roles' defaults (round-robin for several hats, ≤ 4).
  2. Saved keys not in today's catalog (hat lost, module off, tile retired) are **hidden on read but
     kept in storage** until the person's next save, so a module switched off and on brings its tile
     back.
  3. New catalog tiles are **never** auto-added (the widget registry's lesson: a default-on addition
     rearranges every home without asking). They appear in the catalog sheet with a "New" word.
  4. A **new hat** (a role in `roles` now that the saved `roles` lacks) appends that role's first
     default if under the cap. Losing a hat removes nothing from storage (rule 2 hides it).
  5. Truncate to 6 on read and on write.
- **Schema change: none, if `app_prefs` is provisioned on the live instance.** `scripts/add-user-app-
  prefs-field.ts` exists and `core/types/directus.ts` has the field, but the Directus MCP was down and
  I could not confirm it on the instance. **Owner: confirm the field exists** (or run `pnpm run
  add:user-app-prefs`, which is idempotent). If you would rather keep layouts out of the user row,
  the alternative is a `home_layouts` collection (`user` m2o, `organization` m2o, `tiles` json,
  unique on user+organization, read/write own rows only): a schema and permission change for you to
  approve and apply. I recommend `app_prefs`: no schema change, no new read, the pattern exists.

---

## (e) Rationale, costs, risks, revenue

**Why D is simpler than today and than A, B, C.** One shape for six roles; three blocks; the person
never decides where to look first (the stack), and the numbers they keep are the ones they chose (the
tiles), which answers A's biggest cost ("the overview is gone") without C's fixed charts. B's best part
(plain sentences) is kept as wording, without its template engine.

**Why it feels modern.** The stack is direct manipulation of the one thing that matters; the next card
rising is the reward; tiles are personal and arrangeable like a phone's home screen. All of it has
buttons, so nothing modern is required.

**Costs.**
- **The stack is the most complex component in the app's home** (gesture, springs, interrupt, peek
  coupling, deferred commit, undo, live region, reduced-motion path). The iOS-native requirement adds
  most of its motion weight. It is one primitive, tested in pure functions, but it is
  the biggest cost and the biggest risk of the plan.
- The gatherer and adapters (A's) are still needed: most of the engineering is not motion.
- The admin loses the 13-widget dashboard and its 5-chart rail; their numbers survive as tiles, their
  charts on the hub pages.
- A ranker makes a judgement for people; See all is one tap away and the tiers are in one tested file.

**Risks.**
- **Low-end phones.** The home gets lighter, not heavier: the chart rail, the widget grid, the ambient
  canvas and about seven reads go (Directus reads serialise, so fewer reads is the win). Motion is
  transform and opacity only, three elements at most at once; ghost cards are pseudo-elements; the
  tile row is native scroll. The one cost D does not fix: `gsap.client.js` registers six plugins at
  boot on every page. A follow-up can lazy-register Flip/Draggable/Inertia/Observer/ScrollTrigger
  where used; it is outside this plan.
- **Gesture discoverability for older residents**: covered by words-first buttons, the one-time nudge
  and "1 of 5". Measure: count swipe vs. button use per action for a month; if swipes are rare among
  residents, nothing is lost.
- **Accidental swipes**: the 35 % / 120 px threshold, the edge dead zones, axis lock, money never on a
  swipe, deferred commit + Undo for instant verbs.
- **Hero flicker**: settle-then-pick and the sticky top card.
- **Layout churn**: merge rules 2 to 4 keep a person's layout stable across catalog changes.

**Revenue surfaces.**
- **Billing warnings are tier 0 cards** for admins: "A payment failed — update your card" and "Your
  trial ends in 5 days — choose a plan" sit on top of the stack until handled and cannot be snoozed
  past the visit. Today they sit inside setup health among other rows.
- **Locked tiles in the admin catalog**: Forms to sign, AI briefing, Payments. Shown greyed with what
  unlocks them; tapping opens the plan sheet. Impression is at the moment of intent (browsing tiles),
  never on the home itself.
- **One plan suggestion in the caught-up card** (A's slot), at most one, picked by a small pure list,
  only for admins, only when the stack is empty.
- **AI tier visibility**: Decide proposals are cards; a proposal can be the top card. "Propose" (which
  spends credits) is only in the card's opened detail, never on a swipe (it bills).
- The `New ▾` locked "Form to sign" entry (C's idea) is kept.
- Net: today one upgrade line, every visit, mid-band. D: billing as blocking cards, upsells in the
  catalog and the caught-up card, nothing that competes with a resident's task. Residents see no
  upsell.

### What changed from the brief, and why

1. **No schema change** for the layout: `app_prefs` already exists for per-user prefs; per-community
   is a keyed section. Kept the collection design as the alternative if the owner prefers.
2. **No GSAP Draggable or Inertia.** The app's own motion kit (`swipeIntent`, the sheet constants,
   `useSwipeRow`) already does pointer gestures with pure, tested decisions; GSAP is used only where
   the plugin file's own policy says (Flip for layout, a timeline for the sequence).
3. **Sheets get no new primitive.** `AppBottomSheet` already drags to dismiss with detents.
4. **Tile reorder reuses `AppSortable`** (press-and-hold, keyboard, Move to…, Undo) rather than a new
   sortable.
5. **No stackable tiles** (above). **No Insights page** (charts stay on hub pages, as C found).
6. **Edit mode is a grid on every width**, to remove the drag-vs-horizontal-scroll conflict.
7. **No facts line**: the tiles replace it.
8. **iOS-native, refined against the code**: no jiggle; the brand face stays (system font is an open
   call); springs come from one pure solver fed to GSAP as an ease and to CSS as `linear()`, so no
   spring plugin; page recede is opt-in on `AppBottomSheet`; haptics are honest about iPhone Safari.

---

## (f) Implementation plan

Each step is one commit, tests green at each, committed to local `main` (no push). No step touches
`app/components/ui`. Per the perf note: route-specific checks per commit, full suite + typecheck once
at the end. "‖" = can run in a parallel session (disjoint files).

1. **Needs model and ranker (pure).** `core/shared/home/needs.ts` (`NeedItem`, tiers incl. billing,
   `rankNeeds`, `caughtUpLine`). Tests: `tests/shared/home-needs.test.ts` (tier order, billing tier 0,
   tier 3 never on top for admin/manager, hat tie-break, de-dup, multi-hat grouping, caught-up lines).
2. **Source adapters (pure).** `core/shared/home/need-sources.ts` (A's list plus `fromSetupIssues` with
   the billing rule). Tests: `tests/shared/home-need-sources.test.ts`.
3. ‖ **Tile catalog and merge (pure).** `core/shared/home/tiles.ts` (catalog, per-role catalogs and
   defaults, locked rules, `tilesFor`, `mergeLayout`). Tests: `tests/shared/home-tiles.test.ts` (round-
   robin defaults, cap, hidden-not-dropped, no auto-add, new-hat append, residents never see locked).
4. ‖ **Card swipe decisions and springs (pure).** Add `CARD_COMMIT_FRACTION`, `CARD_COMMIT_VELOCITY`,
   `CARD_EDGE_DEADZONE`, `cardSwipeRelease()`, `cardTilt()`, `peekPose()`, `rubberBand()` to
   `core/shared/motion/kit-b.ts`, and `core/shared/motion/spring.ts` (`spring`, `springEase`,
   `springLinear`, presets). Tests: settle time, overshoot bounded by damping, velocity seeding,
   `linear()` string well-formed and ending at 1, rubber band monotonic and below the dimension.
5. **⏸ STOP for the owner: layout storage.** Confirm `directus_users.app_prefs` exists on the instance
   (or run `pnpm run add:user-app-prefs`), and confirm `app_prefs` over a `home_layouts` collection.
   If the owner picks the collection, this step becomes writing `scripts/add-home-layouts.ts` and the
   owner applies it.
6. **Prefs route.** `core/shared/nav/app-prefs.ts` (`HomePrefs`, sanitize, per-org merge, prune),
   `core/server/api/user/app-prefs.patch.ts` (membership check, `tilesFor` filter). Tests:
   `tests/shared/app-prefs.test.ts` additions, route test for a foreign org id (rejected) and unknown
   keys (dropped).
7. ‖ **Extract the verbs** (A's step 3): `useApprovalDecide`, `useAcknowledge` (with deferred commit
   and flush on `pagehide`), `Home/SignSheet.vue`. Old components call them; behaviour unchanged.
8. **`useNeeds` gatherer.** Settle-then-pick, sticky top, snooze (device), deferred instant commits,
   undo. Tests: `tests/composables/useNeeds.test.ts` (late source does not swap the top card; failure
   is never caught up; undo reverts within the window with no write; flush on pagehide).
9. **`CardStack.vue` + `NeedCard.vue` + `CaughtUp.vue`.** Generalised from `Stack.vue` (motion policy
   carried over), real peek cards, interrupt, spring-eased GSAP timeline and Flip, reduced-motion path,
   live region, keyboard, `AppHapticTick` on the verb and Later. Component tests: keyboard `→`/`←`/`Esc`,
   buttons present for every gesture, no GSAP import under reduced motion (mock `matchMedia`), edge dead
   zone ignored, peeks `inert`.
9b. ‖ **Surfaces.** `AppBottomSheet` gains the opt-in `recede` prop (tracks drag; off under reduced
   motion and `lite`); `html.lite` set at boot in a small client plugin; `corner-shape` enhancement and
   the tile lift rule in `earnest-ui.css`. Tests: `tests/components/BottomSheet.test.ts` (recede applied
   and removed, absent by default), a unit test for the `lite` heuristic. Disjoint from 8–9.
10. ‖ **`useHomeTiles` + `Tile.vue` + `TileRow.vue` + `TileCatalogSheet.vue`.** On `AppSortable` and
    `AppBottomSheet`. Tests: `tests/composables/useHomeTiles.test.ts` (cache then account, debounced
    save, cap), component test for edit mode (long-press twin `Edit tiles`, remove, catalog disabled at
    cap).
11. **⏸ STOP for the owner: design calls**, with the mockup and the components on a scratch route:
    (i) Later's second press snoozes until tomorrow, or only to the bottom? (ii) keep the ambient
    background anywhere, or delete it? (iii) the admin's default tiles. (iv) the one-time swipe nudge:
    yes or no. (v) keep Proxima Nova or move to the system font. (vi) no jiggle in edit mode (this plan
    says no). (vii) `recede` on the home's sheets only, or app-wide later. Each has a default in this plan; the run can continue on defaults if the owner says so.
12. **Role config.** Rewrite `core/shared/home/roles.ts`: drop `lead`, `glance`, `acts`; each role
    lists its need `sources` and its tile catalog/defaults (from `tiles.ts`). Update
    `tests/shared/home-roles.test.ts`, `board-team-home.test.ts`, `demo-homes.test.ts`.
13. **Shell.** Rewrite `app/components/Home/Page.vue` to stack · tiles · What's new; header action;
    hats line. `WhatsNew.vue` gains the Know rows.
14. **Admin page.** `app/components/pages/DashboardPage.vue` onto the shell (≈ 609 → ≈ 110 lines):
    delete tabs, widget grid, gallery, toolbar, chart rail, ambient layer and the reads that only fed
    widgets; `New ▾` with the locked Form entry.
15. **Member page.** `app/components/pages/MemberDashboardPage.vue` onto the shell (≈ 1244 → ≈ 260):
    delete pills, tabs, glance cards, board stat cards, portal grid, household, board status, contact
    card (→ management-contact tile), admin link.
16. ‖ **Building feed off the home** (A's step 11): registry `building` → `/feed`, redirect
    `?tab=building`. Test in the registry suite.
17. **Delete the dead** (list in (c)), `useDashboardWidgets` and its test; run `pnpm audit:all` and
    ratchet `pill-budget` and others down in the same commit.
18. **Verify.** Full suite + typecheck once; browser at desktop and 375 px for each role and one
    multi-hat account: clear the stack, undo, fan, Later, tile reorder/add/remove, a sheet dismissed
    by drag, reduced motion on, keyboard only; layout seen on a second device (sync).

**Parallel lanes.** After step 2: steps 3, 4, 7, 9b and 16 at once (disjoint files). Step 10 can run
beside 8–9 once 3 and 6 land. Steps 8 → 9 → 12 → 13 → 14 → 15 are one lane. Step 17 waits for all.

**Stops for the owner:** step 5 (layout storage: confirm the field, or approve and apply the
collection) and step 11 (seven design calls, each with a default).

---

## (g) Size

- **19 steps** (17 code commits, 2 owner stops).
- New code ≈ 1,950 lines: needs model + adapters ≈ 400, tiles + merge ≈ 220, motion decisions and
  springs ≈ 160, `useNeeds` ≈ 250, `CardStack` ≈ 400, the other components ≈ 300, `useHomeTiles` ≈ 140,
  surfaces (recede, lite, lift) ≈ 80; plus ≈ 900 lines of tests.
- Deleted ≈ 3,400 lines (the two pages shrink by ≈ 1,480; stacks UI, glance and chart rails, widgets,
  gallery, ambient, `useDashboardWidgets` ≈ 1,900).
- Effort: **medium-large**, about 4 days of agent sessions. The risky half is steps 8–9 (the
  gatherer and the stack); the tiles are mostly assembly of existing primitives; the page rewrites
  and deletions are mechanical.

---

## Owner decisions (2026-12-11)

Option D is the chosen direction. These settle the stops in (f) and win over any earlier text in this
plan that disagrees.

- **Step 5, layout storage:** `directus_users.app_prefs`, as (d) proposes. The build verifies the field
  is on the instance; if it is missing, it stops (the owner applies schema changes).
- **(i) Later:** the second Later snoozes the card until tomorrow. Tier 0 cards still cannot be snoozed.
- **(ii) Ambient background (revised 2026-12-11):** kept behind the new home for every role, and the
  person can turn it off. The choice (Waves · Orbs · Off) sits in tile edit mode, the home's one place
  for personal settings, and is stored in `app_prefs.home.ambient` so it follows the account; the
  device keeps a copy as the instant first read, and a stored account value wins. Off under `html.lite`;
  under reduced motion it holds still (no GSAP). On the home it runs calmer than as tuned: half the
  alpha and half again as slow (`intensity` 0.5, `pace` 1.5), so it stays behind the springing cards.
  Text on the page ground (band headings, muted and accent text links) takes the secondary or primary
  text colour while it is on: measured worst case with every band stacked is 6.1:1 in light and 4.8:1
  in dark.
- **(iii) Admin default tiles:** Past due · Open requests · Members, as in (a), unless the owner changes
  them.
- **(iv) One-time swipe hint:** yes.
- **(v) Type:** Proxima Nova stays. No system font stack.
- **(vi) Tile edit mode:** jiggle, like the Home Screen. This reverses the plan's "no jiggle". Keep it
  small (about 1–1.5 degrees), only while edit mode is on, never under `prefers-reduced-motion` or the
  low-end fallback, and edit mode must have a visible Done button so the motion can always be stopped.
- **(vii) Page recede:** app-wide, not home only. `AppBottomSheet` recedes the page behind every sheet
  on touch-sized screens; desktop dialogs, reduced motion and the low-end fallback stay as specified.
- **Follow-on:** the owner wants a separate plan to bring this UX (the stack, sheets, tiles, springs)
  to the rest of the app. It is not part of this build. Build the primitives role-agnostic and
  home-agnostic so that plan can reuse them.
