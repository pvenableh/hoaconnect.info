# UX standards — the one-page digest

_Phase 8 of Earnest Parity Round 3. The short version of `docs/button-type-case-system.md`
(buttons, case, the two-edges rule), adapted to HOA Connect's class names, and the list of
**audits that enforce it**. Earnest's `visual-hierarchy-plan` and `glass-nesting-plan` are the
long-form source; this is what you need while writing a component._

## The rules

| Concern | Do | Don't | Audit |
|---|---|---|---|
| **Cards** | `ios-card` (refracted rim). `glass-edge` on a quieter surface that keeps its own background. `ios-card--thing` for an _object_ (a receipt, a preview). | A hand-rolled `rounded-xl border t-border t-bg-subtle` — it keeps the pre-glass 1px line. | `hairline-surfaces` |
| **Glass** | Glass (`glass-surface`, `--strong`, `glass-bar`, `mat-blur-*`) on chrome only: bars, the rail and tab bar, menus, popovers, sheets, dialogs, scrims. The primitives in `App/` already wear it; chrome built elsewhere is tagged `allow-glass-chrome: <why>`. | Glass on a card, rail or panel that sits in the page — content wears `ios-card`. | `glass-content` |
| **Nesting** | An overlay (`AppBottomSheet`, `AppSlideOverShell`, `AppDialogContent`, `AppSheetContent`) **is** the card; a settings tab **is** one surface. Group with spacing, dividers and `t-text-*` hierarchy. | A card in an overlay; a stack of cards per settings section (glass on glass turns to mud). | `overlay-boxes`, `settings-boxes` |
| **Colour** | Theme tokens: `t-text-primary/secondary/muted`, `t-bg-subtle`, `text-destructive`, `bg-success/15`, `text-warning`, `text-info`. In CSS: `var(--theme-*)`, `var(--primary)`. | Palette classes (`text-gray-500`, `bg-emerald-600`, `bg-white`) and `#hex` / `rgb()` in a rule — they ignore dark mode, the org accent and the contrast audit. | `color-literals`, `css-colors`, `contrast-pairs` |
| **Type** | `type-display / section / card / body / meta / label / micro`, or Tailwind's scale. Meta-labels are UPPERCASE via `type-micro`. | `text-[13px]`, `leading-[15px]`, `font-size: 13px`. | `type-scale` |
| **Headings** | `<h1-6>` for the document outline only. | A `<h3 class="text-xs uppercase tracking-wide">` dressed as a label — use `<p class="type-micro">`. | `heading-labels` |
| **Buttons** | `<AppButton>` (T1 primary / T2 outline) and `<ActionButton>` (T3 28px capsule, T4 micro circle) — they carry focus ring, press state, haptic, disabled, and the shape: a labelled button is a capsule, an icon-only one a circle (`--shape-pill` / `--shape-circle`, `docs/plan-glass-shapes.md` §3). | A bare `<button>` re-doing all of that; a `rounded-md` or a literal `border-radius` on a button. | `raw-buttons`, `button-shape` |
| **Shapes** (calm shell) | Navigation is a text list or `AppTabLine`, never a pill. One filled primary action, a capsule, top right (`AppSplitButton` when it has two forms); the rest behind one ⋯ (`PageHeader` `more`). Views of one list: `AppTabLine`, counts as plain numbers. Filters: one Filter button, a chip only for an applied filter. Status: `AppStatusDot` (a dot and a word); a filled badge only for a count that needs action. Summary numbers: one `AppFactsLine` sentence (cards only where the number is the page's job, Money). Help text in the empty state or the control's own menu. Warnings: one line with its fix as a link. | A pill strip, a pill dock, loose outline pills, segmented pills with count badges, always-visible filter selects, filled status badges, a stat card per number, a standing help card. | `pill-budget` (the ratchet; `--pages [filter]` is the per-page report and `--calibrate` its check against the browser) |
| **Dialogs** | `useConfirm()` (an options **object**), toasts for notices. | `confirm()` / `alert()` / `prompt()`. | `native-dialogs` |
| **Dates** | The shared `DateInput` / `DateTimeInput` (`app/components/DateInput.vue`, `DateTimeInput.vue`). | `<input type="date">` / `datetime-local` / `month` / `week`. | `raw-date-inputs` |
| **Empty states** | `<AppEmptyState title description>` (+ an action). Search "No results" is not an empty state. | A naked `<p>No requests yet</p>`. | `empty-states` |
| **Theme classes** | Only `t-*` / `glass-*` / `ios-*` / `type-*` classes that exist in `core/app/assets/css/`. | A typo or renamed token — Tailwind ignores it and the element renders unstyled. | `dead-theme-classes` |
| **Components** | Nuxt names a component from its path and **de-duplicates a repeated prefix**: `feed/FeedItem.vue` → `<FeedItem>`, not `<FeedFeedItem>`. | A tag that resolves to nothing — Vue renders an unknown element, silently. | `unresolved-components` |
| **Scoped CSS** | `:global(.dark .child)` — the WHOLE selector inside. | `:global(.dark) .child` in `<style scoped>` — the compiler drops everything after `)`. | `vue-global` |
| **Saving** | `useSaving()` around the write, `:ref="saving.root"` on the form, `:saving="saving.is()"` on the pressed `AppButton` (`docs/spec-saving-state.md`). A reread keeps the old rows: `pending && !data`, or `useFirstLoad`. | A `saving` ref of your own, a label ternary, a spinner in the button; `v-if="pending"` around a page that saves; clearing the form before the answer. | `saving-states` |
| **A failed request** | `toast.error(failureReason(e, "Couldn't save that. Try again."))` (`core/shared/failure-reason.ts`): the route's sentence, else yours. A route that wants its own 500 read attaches `data` to it; any other 500 shows your fallback. | `e.message`, `e.data.message`, `e.statusMessage` — ofetch's text is `[POST] "/api/…": 422`. | `raw-error-text` |
| **Server work** | `await` it. | `void notify(…)`, a floating `.catch()`, a bare `waitUntil(` — Vercel freezes the function when the response is sent. | `detached-promises` |

## Phone-first, gestures and motion

_From `docs/plan-ux-rollout.md` section 2 (owner decisions of 2026-12-11). The plan is the long form;
this is what you need while building a page._

| Concern | Do | Don't |
|---|---|---|
| **Layout** | Lay a page out for 375 px first, leading with its most likely phone job, then add columns. The desk **keeps** every table column and sort, list + slide-over, board views, drag and drop, checkbox bulk select, keyboard shortcuts and charts. | A phone page and a desk page that drift apart. Where a desk-only part is truly needed (the Requests board), it is a child rendered at a width, never a copy of the list. |
| **Sheet or page** | `AppBottomSheet` (a centred dialog on desktop) for a task under a minute that returns you where you were: pay, vote, sign, RSVP, approve or decline, new request, assign, remind, record a payment, filter and sort, edit one group of fields, pick a person, audience or file. Medium detent for a choice or confirm, large for a form. A **page** for anything with a URL worth sharing, longer than a screen, every editor and every settings section. **On phones a record is a page** (below 768 px a row navigates to the record's route; the desk keeps the slide-over). Approval and task panels, which have no route, open as a sheet. | A sheet that opens a page beneath itself; more than one nested sheet. |
| **Recede** | The page recedes behind a bottom sheet by default. Only the first sheet recedes; a nested one leaves it. `:recede="false"` where the sheet opens over something that does not recede with the page: a slide-over, a dialog, a full-screen canvas or layer. Off by itself under reduced motion, the desktop dialog and `html.lite`. | Recede behind a slide-over or dialog (the page shrinks while the panel in front of it does not). |
| **Swipe rows** | `AppSwipeRow`, phone lists only, at most two actions, each **reversible and instant with Undo, or opening a sheet**: channel read/mute, task done, feed read; admin: profile-change Approve (Undo) / Decline (sheet), request Assign (sheet) / Close (Undo), moderation Hide (Undo), email draft Delete (Undo), scheduled email Unschedule. Every swipe action is also in the row's ⋯. | Money on a swipe (Remind and Record are sheets from ⋯ or the record), a swipe on Members or Units, a swipe on desktop, a swipe-only action. |
| **The stack** | `AppCardStack` on the home; elsewhere only as `AppReviewMode` (`Review one by one`, opt-in) on board approvals (`/approvals`) and my tasks (`/tasks`). The list stays the default and leaving the mode returns to the same scroll. A button for every gesture; money and destructive verbs open a sheet; instant verbs commit late with a 6 s Undo; 28 px edge dead zones. | A stack on Requests, Members or any admin or manager queue. |
| **Titles and lists** | Every page on `AppPageHeader` gets the large collapsing title (not editors and threads). `AppGroupedList` / `AppGroupedRow` is the default phone list; a record's fields are grouped rows. | A card per row on a phone list. |
| **Motion** | Read the tokens: `var(--spring)` / `var(--spring-out)` (springs from `core/shared/motion/spring.ts` as `linear()` where supported, W0.2), `--spring-smooth` / `-snappy` / `-lift` with their `-ms` durations, `transition()` and `springLinear()` from script. Transform and opacity only. Reduced motion: instant. `html.lite`: springs stay, recede and jiggle go, bars go solid. | A per-use `cubic-bezier()`, a `requestAnimationFrame` loop, animating layout properties. |
| **Admin and manager on a phone** | Per page type (plan 2.9): queues lead with what waits longest on me (`Open · Mine · Waiting`); tables keep identity, amount, status dot and one meta line; records pin their one verb above the tab bar; settings are grouped inset lists; selection via `Select`, with a bar of at most three verbs; one `Filter` button opening a sheet with filters and sort, applied filters as chips. | Losing anything the desk does today, or moving it behind a tap. |

### View and approve on the phone, edit on a computer

Below 768 px these show a read-only view, the verbs that make sense away from a desk, and one line
"Edit this on a computer" with `Copy link`. No phone editor is built (plan 2.8, decision D7).

| Page | On the phone |
|---|---|
| Designed email (`EmailBuilderRoot`) | Preview, recipients, Send, Schedule, Unschedule. Plain notices are phone-native (`NoticeComposer`, D8) |
| Community page editor (`admin/pages/[page]`, `manage/pages/[page]`) | Preview, Publish / Unpublish |
| Site and landing builder (`admin/settings/site`) | Preview, Publish |
| Presentation editor (`admin/presentations/[id]`, `manage/…`) | Present, view |
| Space map editor (`admin/spaces/maps/[id]`, `manage/…`) | View the map (bookings are phone-first) |
| Decision and poll editor (`admin/polls/[id]`, `manage/…`) | Results, Publish a prepared draft, Close, Extend |
| Minutes editor (`admin/meetings/minutes/[id]`) | Read, Approve minutes |
| Meeting minutes (`admin/meetings/[id]/minutes`, `manage/…`) | Read, Mark approved |
| Governing review, upload, audit | Read the flags and the summary |
| Bank feed matching and bank settings | Balance, unmatched count |
| QuickBooks | Connection status, last sync, errors |
| Funds settings and financial report builder | Read the reports |
| Member import (CSV), bulk unit add | "Import from a computer" in ⋯ |
| Domains, data export and import, connections | Status |
| Responsibilities map (drag to assign) | The list view assigns through a sheet |
| Email templates and audience segments (edit) | Pick a template, use a segment |
| Storage organisation (bulk move, categories) | Browse, upload one file, share |

## The assistant: one prompt table, two engines

_From `docs/plan-ai-access.md` (P1 to P9, 2026-12-12). The plan is the long form._

| Concern | Do | Don't |
|---|---|---|
| **Who gets it** | Ask `useAiAccess().can(surface)` (`ask`, `assistant`, `draft`, `notices`, `director`) after `load()`. It is the server's answer: role ceiling, the community's switch, its audience, the person's override. On the server, `requireAiAccess(event, surface, orgId)` after the route's own role gate; `{ spends: true }` on a route that calls a model. | `isEnabled("ai_*")` plus a hand-rolled role check; a setting that widens past the role (none can). |
| **Prompts** | Chips come from `promptsFor` (`GET /api/ai/prompts`, `useAiPrompts()`): one table, filled from the community's data and the caller's role, the same chips with AI on and off. On a record page, the record's own prompts. | A hard-coded chip list per component; a count chip the caller cannot open. |
| **Two engines** | AI on: a chip goes to the assistant, and the router answers from the records first. AI off, outside the audience, or out of credits (402): the same chip runs its no-model resolver (a quick answer, cited passages, or a link). | A blank where the assistant was; an error toast for a 403 or 402 from an AI route (the refusal plugin flips the surface to its fallback). |
| **Without AI** | The search box keeps its place, headed "Search your community's records". The Director strip becomes one shut line, "Common questions about this …", that opens to the page's prompts. "Worth a look" notices stay (they are arithmetic, on the `attention` key) with Open and no Propose. | A disabled Ask box; a credits meter on search. |
| **Answers from the records** | Labelled "From your records", with the citation and date, no credit charge, and "Ask the assistant anyway" one tap away. Passages are quoted, never reworded. | Dressing a fact card or a passage as model prose. |
| **Operator data** | Turn content, settings changes and the answer cache are App Admin only (`ai.content`), on the server token. Nothing about them reaches a community page, the ledger, the feed, notifications or the data export. | Showing a community admin what someone asked; a notice at the AI inputs (the privacy policy carries it). |

## Running them

```bash
pnpm audit:all                     # every gate, in parallel, ~10 s — what the hook and CI run
pnpm audit:<name>                  # report mode (always exits 0)
pnpm audit:<name> --list           # every finding with file:line
pnpm audit:<name> --top            # the worst files (ratchets)
pnpm audit:<name> --check          # the gate: exit 1 above the baseline
pnpm lint                          # ESLint (errors fail; warnings are capped by --max-warnings)
```

**Gate at 0** (`raw-date-inputs`, `vue-global`, `hairline-surfaces`, and since Phase 9 `unresolved-components`,
`dead-theme-classes`, `contrast-pairs`, `detached-promises`): any finding fails.
**Ratchet** (the rest): the count may go **down**, never up. The baseline lives in the script's
`BASELINE` constant and in the Phase 8 table of `docs/plan-earnest-parity-round3-gtm.md`.
When you fix findings the audit says _"lower BASELINE to N"_ — do it in the same commit.

> ⚠️ **Never raise a baseline to make a commit pass.** Fix the finding, or tag it.

## The escape hatches — `allow-*:` markers

A marker is a comment on the line or within two lines above it (six for the box audits), and
**must carry a reason** — it is the audit trail for "this one is deliberate".

| Marker | Where | For |
|---|---|---|
| `allow-hairline-surface` | template / `<style>` | A box that genuinely needs its own 1px hairline (a photo well, a mention popup). |
| `allow-native-dialog` | script | A native dialog with no in-app equivalent (none today). |
| `allow-raw-date-input` | template | A date input outside the app shell (a print form). |
| `allow-color-literal` | template | A colour that **is** the content (a brand swatch, a status legend). |
| `allow-css-color` | CSS / `<style>` | A colour that **is** the content (a printed design, a mock of someone else's UI). |
| `allow-dead-class` | template | A theme class applied at runtime and defined elsewhere. |
| `allow-unresolved-component` | template | A component registered at runtime. |
| `allow-heading-label` | template | A heading that is both outline and label. |
| `allow-raw-button` | template | A calendar cell, a drag handle, a table-sort header. |
| `allow-type-px` | template / `<style>` | A pixel size that cannot be on the scale (a glyph-fitted icon label). |
| `allow-bare-empty` | template | An inline "No pets on file" that is a field value, not an empty collection. |
| `allow-nested-box` | template | A card in an overlay / a second settings card that is content. |
| `allow-pill` | template | A non-button that is genuinely a pill (a person chip in a token field). Buttons are not counted. |
| `allow-shape` | template / `<style>` | A button that is deliberately a rectangle (a full-width menu row, a calendar cell). |
| `allow-detached-promise` | script | Deliberate fire-and-forget, with **why it wins its race**. |
| `allow-ai-access` | server route | An AI route that acts for the community, not a person (a cron), or calls no model. |
| `allow-ai-activity` | server route | A model call with no question and answer to review (OCR, flag suggestions). |
| `allow-saving-state` | script / template | Work that shows a busy state but saves nothing (an AI draft, reading a file). |

Example: `<!-- allow-raw-button: calendar day cell, 42 per month, its own material -->`.

## Scope notes

- **Excluded everywhere**: `app/components/ui/**` (vendored shadcn-vue — it _is_ the primitives).
  Those files stay stock; the app uses the `App*` wrappers that dress them (`AppButton`,
  `AppInput`, `AppTextarea`, `AppBadge`, `AppCard`, `AppCalendar`, `AppDialogContent`,
  `AppSheetContent` / `AppSheetHeader` / `AppSheetTitle`, `AppPopoverContent`,
  `AppDropdownMenuContent` / `AppDropdownMenuSubContent`, `AppSelectContent`, `AppSelectTrigger`,
  `AppTooltipContent`, `AppCombobox`, `AppPagination`, `AppToggleGroup` — see
  `docs/shadcn-census.md`). A stock part that calls `buttonVariants()` itself gets
  `appButtonClasses()` from `App/button-variants.ts`. Nothing project-authored lives in `ui/`.
- **Public surfaces** (`Marketing/`, `Org/Landing*/`, `LandingBuilder/` and the marketing pages)
  keep their own palette; `color-literals` skips them. The public landing is not the workspace.
- **Token definition files** (`theme.css`, `theme-app.css`, `variables.css`, `tailwind.css`):
  `--x: #hex` declarations are definitions, not uses, and are exempt from `css-colors`.
- `contrast-pairs` grades `theme-app.css` — light **and** dark — against WCAG AA (4.5:1 text).
  Change a token there and it re-grades the whole table.
- `unresolved-components` reads `.nuxt/components.d.ts` (written by `pnpm install` →
  `nuxt prepare`); it fails loudly if the file is missing.

## Adding an audit

1. A pure matcher in `scripts/lib/audit-matchers.ts` (source string in → hits out, honouring
   `allow-*`), with a table test in `tests/scripts/audit-matchers.test.ts` (a hit, a near miss,
   the marker).
2. `scripts/audit-<name>.ts` — a dozen lines on `runFileAudit` from `scripts/lib/audit-kit.ts`.
3. **Re-census the regex against this app's spelling** before trusting its count (the hairline
   regex matched nothing until it was rewritten for `t-border`). Prove it red with a deliberate
   violation, remove it.
4. Add the name to `AUDITS` in `scripts/audit-all.ts` and a `pnpm audit:<name>` script.
