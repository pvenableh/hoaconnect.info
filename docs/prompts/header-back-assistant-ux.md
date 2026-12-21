# Header, back button and Assistant — UX plan

Model: Opus (design work, then a walk in the browser).
Start it with: "Run docs/prompts/header-back-assistant-ux.md with the picks marked ✅. Start with the back capsule, then the top bar's page line, then the Assistant."

Status: picks made 2026-12-19: A, A, A (✅ below). Ready to run.

Overlap: another session is working on the organization settings pages. Those pages show all three pieces, but none of the files here belong to the settings pages (`App/Nav.vue`, `App/HeaderOutlet.vue`, `App/PageHeader.vue`, `ai/AiAssistantPanel.vue`, `core/app/composables/usePageTitle.ts`). Run this after that session lands, or check `git status` for those files first.

---

## 1. The "breadcrumbs" in the top bar

**Today.** The top bar's centre has two lines: the community's name, then `Hub › Page` in small type (for example `Setup › Members`). It's `app-nav__page` / `hubCrumb` in `app/components/App/Nav.vue` (~line 126 and ~377). The hub is said twice on most pages: the large title's eyebrow already reads "SETUP" right under it. Once the large title scrolls under the bar, the line darkens and acts as back-to-top.

**Options**

- ✅ **A. iOS large-title hand-off (picked).** At rest the bar shows only the community's name. The page's name only appears in the bar once the large title has scrolled under it. It rolls up into the bar, as on iPhone (the phone layout already works this way: carry it to every width). There's no crumb at all, and the eyebrow carries the hub. That gives the calmest bar with one name in one place.
- **B. Page name only.** Keep the second line, drop `Hub ›`. Smallest change. The page name still appears twice (bar and large title) until you scroll.
- **C. Hub as a menu.** The second line becomes `Setup ⌄`, a capsule that opens the hub's pages (the same list the title menu shows below 1024px). It's wayfinding *and* navigation, but it's another control in the bar, and the SubNav strip already lists those pages on Setup.
- **D. Move it out of the bar.** The bar is brand only (name or logo). The hub lives only in the eyebrow above the large title. When scrolled, the bar gets the page name as in A. This is A with the bar also losing its second line on phones. It reads the same as A in practice.

**Work (A).** Remove `hubCrumb` and its `sm:inline` span. Make the page line hidden (`visibility`, not `v-if`, so the bar's height never changes) until `titleCollapsed`. Reuse the phone hand-over rules (`--motion-fast` out, delayed in) at every width. Make sure the logo keeps its larger size when the line is away (`pageLabel ? 'h-8' : 'h-9 sm:h-12'` today keys off the label, so key it off `showChromeTitle` instead, or the logo will jump on scroll, so probably keep `h-8` always).

---

## 2. The back button

**Today.** `HeaderOutlet.vue` draws a text link (`‹ Checklist`) *above* the large title, behind `v-if="mounted && pageTitle.backTo"`. On a page with a back target the link mounts after hydration and pushes the title, blurb, SubNav and page down by ~28px. A second style also exists: `<BackLink>` placed inside eight detail pages' bodies (requests, projects, teams, governing, inquiries).

**Options**

- ✅ **A. A glass back capsule in the top bar's leading slot (picked).** This is the Liquid Glass toolbar pattern from iOS 26 on: a round glass capsule with a chevron, at the bar's top-left, where the org switcher (`PT`) sits. On a page with a back target the switcher morphs into the back capsule: same capsule, the content cross-fades, a short spring scale 0.9→1. Leaving the page reverses it. The label ("Checklist") shows in a tooltip, and from `md` up it shows beside the chevron inside the capsule, which springs wider. The capsule has a fixed slot in a fixed-height bar, so **nothing in the page moves**. The org switcher stays one tap away on the top-level pages, and from the account menu. Bonus: Esc / browser back already work, and a swipe-from-left-edge on phones could come later.
- **B. Keep it above the title, reserve its line.** The outlet always keeps the back line's height, and the link fades/slides in. No shift, but every top-level page carries an empty 28px gap above its title, or the gap appears and disappears between top-level and inner pages, which is the same jump one level up.
- **C. Inline before the large title.** A small round chevron capsule on the title's own line, left of the heading. The width animates from 0, so the title slides right instead of the page moving down. It's less jarring than today but still moves the title, and it fights the title's text swap.

**Work (A).**
1. `usePageTitle` already carries `backTo` / `backLabel`. Nav reads them.
2. Nav's leading slot: one `AppGlassCapsule` that holds either the switcher or the chevron. Use a `<Transition mode="out-in">` *inside* the capsule only, so the capsule box never leaves the DOM. Width spring for the labelled `md+` form. Reduced motion: an instant swap.
3. Drop the link from `HeaderOutlet.vue`.
4. Move the eight `<BackLink>` pages to `AppPageHeader`'s `back-to` / `back-label` props, then delete `BackLink.vue` (or keep it for the few places outside the shell, such as `AuthShell` and `Ops/Shell`).
5. Walk: Checklist → Members → back; a request detail; a cold load on an inner page (the capsule must render on the server too, since the bar is server-rendered, so there's no swap after hydration); a phone width; reduced motion.

---

## 3. The Assistant

**Today** (`app/components/ai/AiAssistantPanel.vue`, mounted once in `layouts/auth.vue`):
- The panel is `absolute inset-0`: it fills the whole window edge to edge. The 30% backdrop (`.dialog-overlay-glass`) sits behind it, but nothing of the page is ever visible, so the backdrop does nothing, and you can't click outside to close.
- The header runs the full window width while the conversation is a 768px column in the middle, so the close ✕ sits alone in the far corner, away from everything you're looking at. Esc closes it, but nothing says so.
- Motion: a 200ms fade with a 1.5% scale on open. On close, the outer `v-if` removes the panel before the inner leave runs, so it's a 150ms fade only. Full-screen, both read as a cut.

**Options**

- ✅ **A. A floating centred sheet over a receding page (picked).** The panel is a glass card of about 760px wide and `min(86vh, 880px)` tall, with continuous corners (`ios-card`), and the header sits inside the card's width. Behind it the page recedes: scale 0.97, a light blur (~6px), and a 25–35% dim, so you feel where you were without reading it. Click outside, Esc, or **Done** closes it. Use a labelled "Done" capsule at the card's top-right in place of the bare ✕, which is iOS's sheet convention and is unmistakable. Open: the card rises from the point that opened it (the ✦ Ask mark or ⌘K), on the spring, ~420ms. Close: it sinks back toward that point, ~240ms on the exit curve, and the page comes forward. Phone: a full-height bottom sheet with a grabber (reuse `AppBottomSheet`'s recede), drag down to close.
- **B. A side panel docked right.** ~440px, full height, glass. The page stays visible and usable beside it (pushed over by `--inspector-pad`, which the layout already supports). Light dim, no blur. It's best for "ask about this page" while looking at it. It's narrower for long drafts, and it competes with the inspector panel where one is open.
- **C. Keep full-screen, frame it.** Put the header in the same 768px column as the content. Add a clear "Done" button and an "Esc to close" hint, plus a proper open/close (slide up / slide down). It's the least change, but the page still vanishes, and that's the thing that makes it feel like you've left.
- **A + B later.** Ship A. Later, a "dock to side" button in the sheet's header switches to B and is remembered per person.

**On the blur.** Yes, but light, and on a *receding* page rather than a frosted wall. Heavy blur hides the page, and the point is that you can still feel it. The receding scale already exists for `AppBottomSheet`, and `.dialog-overlay-glass--dim` notes that blurring a layer that is also scaling costs a blur every frame. So either blur the page once, statically (scale + `filter: blur(6px)` on the app root, no backdrop-filter), or skip the scale and use `backdrop-filter` on the scrim. Pick one by checking frame times in the walk. Respect reduced transparency (no blur) and reduced motion (a fade only).

**Work (A).**
1. Restructure the shell: the scrim and the card are siblings under one `<Transition>`, with JS hooks or matched CSS classes so *both* enter and leave run (fixes the missing close motion).
2. Card sizing and the header moved inside it. Swap ✕ for a "Done" capsule, and add a `title`/tooltip "Close (Esc)".
3. Origin: `useAiAssistant().open()` records the opener's rect, and the card's `transform-origin` and start offset come from it.
4. The page recede: a class on the layout root while open (shared with `AppBottomSheet` if it already exposes one).
5. Focus: trap focus in the card, return focus to the opener on close (check what Reka gives if this moves onto `Dialog`).
6. Phone: route below 640px to `AppBottomSheet`.
6b. **Received reaction (Peter, 2026-12-19, after Gemini).** When a prompt is sent and the reply starts streaming, a small 👍 reaction pops onto the bottom corner of the person's own message bubble, iMessage tapback style. It's a tiny glass circle overlapping the bubble's corner, springing in (scale 0.6→1) when the reply's first chunk arrives, not on send, so it means "got it, here it comes". **Then a beat:** the first chunk is held back (buffered, not dropped) and the reply starts showing ~300ms after the thumbs-up lands, so the order reads reaction → pause → answer, like a person nodding before they speak. Chunks that arrive during the beat are added when it ends, then streaming carries on as today. Reduced motion keeps the order with a shorter beat (~150ms). Make the beat one named constant in the motion tokens (`DURATION`), not a number in the panel, so it can be tuned in the walk. It stays on that message afterwards. If the reply fails, no reaction appears (the error shows as today). Reduced motion: it just appears. It's decoration, so `aria-hidden`. The streaming state already exists (`chat.isStreaming`), so it needs no new data; it's tied to the message the reply answers. User bubbles render around line ~646 of `AiAssistantPanel.vue`.
7. Walk: send a prompt and watch the 👍 land, then the reply follow a beat later (does ~300ms feel natural, or too slow on a quick reply?); open from the Ask mark, from ⌘K, and from the account menu's Review row. Close by Done, Esc, outside click and drag. Check dark mode, reduced motion, reduced transparency, and long replies scrolling inside the card.

---

## Order and checks

1. Back capsule (it removes the layout jump, the most visible bug).
2. Top bar page line (the same file, Nav.vue, so do it right after).
3. Assistant sheet.

Per commit: walk only the touched routes. At the end: the full check suite + typecheck once. Commit to local main, no push.

When done: end with the next starter sentence and the model to run it on.
