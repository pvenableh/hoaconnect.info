# Spec — meeting presentations: decks, PDF import and live slides

Origin: the 1033 project's `presentations` collection and `/presentations/[url]` viewer, attached to meetings. Builds on `docs/spec-delegation.md` (the `meetings` area) and the record-file rules in `core/shared/records/files.ts`. Written 2026-12-03. Decisions confirmed with the operator 2026-12-03 ("Decided", at the end). Collections applied 2026-12-03.

A **presentation** is an ordered deck of slides a community shows at a meeting and keeps with that meeting afterwards. A slide is an **image** (uploaded, or one page of an imported PDF) or a **live slide** that renders current data from another record (first kind: a poll). A deck can be attached to any number of meetings, or to none.

Not in this spec: public share links (1033 had them; here every read needs a session), synced follow-along for remote attendees, speaker notes, voting from a slide, tying a deck to one agenda line (the agenda is text lines, `core/shared/meetings/agenda-order.ts`).

## The records

`scripts/create-presentations-collections.ts` (idempotent, `--dry-run`; the operator runs it, then `pnpm generate:types`).

| Collection | Fields |
|---|---|
| `hoa_presentations` | `organization` (M2O, required, CASCADE) · `title` (required, ≤ 300) · `description` (text, null) · `status` (draft · published; default draft) · `show_before_meeting` (boolean, default false) · `user_created` · `date_created` · `user_updated` · `date_updated` |
| `hoa_presentation_slides` | `presentation` (M2O, required, CASCADE) · `organization` (M2O, required, CASCADE; copied from the deck so a slide read is scoped on its own query) · `sort` (integer, required) · `kind` (a key of `SLIDE_KINDS`) · `file` (M2O `directus_files`, SET NULL; image slides) · `width` · `height` (integers, from the stored image) · `alt_text` (text ≤ 2000, null) · `live_ref` (string, null; the id of the record a live slide shows) · `live_options` (JSON, null) · `date_created` |
| `hoa_meetings_presentations` | `hoa_meetings_id` (M2O, CASCADE) · `hoa_presentations_id` (M2O, CASCADE) · `sort` (integer) |

- **No Directus policy reads or writes any of the three.** Every read and write is a route with the app's token, as with area grants. A member is a plain HOA Member in Directus and never sees a draft.
- **A slide is exactly one thing:** `kind = image` has `file` and no `live_ref`; a live kind has `live_ref` and no `file`. The route checks it.
- **Deleting a deck** deletes its slides and their image files. Detaching it from a meeting, or deleting the meeting, leaves the deck.
- **Creates are authored as the caller** with `createAsCaller`, because Directus stamps the token's user otherwise.

## Slide kinds

`SLIDE_KINDS` in `core/shared/presentations/slides.ts` (pure): one entry per kind with `label`, `icon`, `live: boolean`, and for live kinds the collection `live_ref` points at. The viewer and the editor render from this registry, so a new kind is one entry, one reader and one component.

| Kind | Now? | Shows |
|---|---|---|
| `image` | yes | The stored image, contained in the screen |
| `poll` | yes | A poll of the same community: title, options, and the tally under the rules below |
| `decision` | later | A Decision's options with images and costs (after polls become Decisions) |
| `space_map` | later | A parking or storage map |
| `project` | later | A project's timeline |

## Who may do what

`core/shared/presentations/access.ts`, a pure function like `core/shared/polls/access.ts`. Server half: `core/server/utils/presentation-access.ts`.

- **Work** (create, edit, import, attach, delete, read drafts and unattached decks): `requireAreaWork(event, orgId, "meetings")`. Admin, a manager with the `meetings` grant, or a helper or committee holding it. No new area and no new module key: presentations ride on the `meetings` module.
- **View:** an active member of the community may open a deck when its `status` is published **and** it is attached to at least one meeting with `is_published` true that has **started** (`meeting_date ≤ now`; a meeting with no date has not started). With the deck's `show_before_meeting` on, the meeting need not have started. The switch is off by default and sits in the deck editor ("Let members see this before the meeting"). The pure function takes `now` as an argument.
- Until then the deck is absent from a member's reads, as a draft is: not listed on the meeting and a 404 if opened.
- **A deck of another community is a 404**, never a 403.
- **The meeting's audience applies.** A meeting counts only if it reaches the caller (`meetingReaches`, `docs/spec-meeting-audience.md`); a board seat and whoever works meetings see every meeting. Until that spec is built, every published meeting reaches every member, as today.

## Slide images are record files

A slide image must not be a library document or a public image.

- New mark `record-presentation-slide` and folder key `records/presentations` in `RECORD_FILE_MARKS` / `RECORD_FOLDER_KEYS` and `STORAGE_TREE`. Uploaded with the app's token through `private-uploads.ts`, `uploaded_by` set to the caller.
- The asset proxy (`core/server/api/directus/assets/[id].get.ts`) gains `mayOpenPresentationSlide(event, fileId)`: file → slide → deck → the View or Work rule above. Until a slide names the file, the proxy serves it to no one. Transforms stay allowed (`width`, `format`, `quality`) so the viewer can ask for a size.
- **No operator step.** The public file rule already leaves out every file marked `record-` (`PRIVATE_FILE_PREFIXES` in `scripts/lib/public-files.ts`), and it is applied on the live instance: `pnpm audit:public-policy` reports the live grant matches (checked 2026-12-03). A slide image is never served publicly by its id.
- **Stored as JPEG or PNG.** An upload is re-encoded by `image-optimize.ts` (`auto` format: PNG when it has transparency, else JPEG; long edge capped there, 2560 px by default). The viewer asks for WebP at the screen's width through the proxy's transform.
- **Slides count toward the community's storage**: an upload adds its stored bytes to the community's counter (`addOrgStorageUsage`) and a deleted slide or deck gives them back.
- **Deleting files is best-effort.** A deck's slides are deleted first, then the deck, then the files; a file that cannot be deleted is left as an orphan the proxy serves to no one, and logged.

## PDF import

Rendered **in the browser**, page by page, with `pdfjs-dist` (already a dependency; `useGoverningPageRender.ts` uses it). The PDF itself is never uploaded.

Why the browser: a Vercel function body is limited to 4.5 MB, which most decks exceed, and rendering PDF pages on the server needs a native canvas. One page per request stays well under the limit.

`core/app/composables/usePresentationImport.ts`:

1. The user picks a `.pdf` (or drops it on the editor). Refuse over **100 pages** with a message naming the count; refuse a password-protected file.
2. For each page in order: render to a canvas with the long edge at **1920 px**, export JPEG at quality 0.85, read `getTextContent()` and keep the first 2000 characters as `alt_text`.
3. `POST` the page as one slide (route below). Pages are sent one at a time, in order; each success appends to the deck.
4. Progress shows "Page 7 of 24". Cancel stops after the current page.
5. **A failure keeps what was stored** and offers "Retry from page N". Nothing is rolled back, so a dropped connection never loses the first twenty pages.

Import works on a new deck (title pre-filled from the file name) or appends to an existing one after its last slide. Multi-select image upload (`.jpg`, `.png`, `.webp`) uses the same route, one image per request; the server runs `image-optimize.ts` (long edge capped, `auto` format, so a WebP is stored as JPEG or PNG) on what it receives.

## Live slides: the poll kind

- **Adding one:** the editor lists the community's polls (any status) through the existing polls read; the route checks the poll is this community's and stores its id in `live_ref`.
- **Reading one:** `GET /api/org/presentations/:id/live/:slideId` returns `{ kind, poll: { id, title, status, options, closes_at }, tally: { results, votesCast }, viewer: { canWork, canVote, voted } }`, counted by `tallyVotes` in `poll-tally.ts` over the poll and its votes read in one batch. **Only counts leave the server**: `results` is per option, and the vote rows are reduced to whether the caller voted. Whoever works meetings always gets `results`; anyone else gets them only when the polls page would show them (closed, voted, or no ballot), otherwise `results` is null. The decisions are pure, in `core/shared/presentations/live-poll.ts`.
- **A draft poll's slide is left out of a member's deck read** (a draft belongs to whoever runs polls, `visibleStatusesFor`). Whoever works meetings sees it with a "Draft poll: members will not see this slide" line.
- **A poll that no longer exists** renders "This poll is no longer available". The deck never fails because of one slide.
- **Refresh:** while the slide is the active one and the tab is visible, re-read every **10 s** if the poll is open; never when it is closed. One request per tick, because Directus serves reads one after another.
- **Reveal:** in the room, a running tally on screen can sway a vote. A presenter who works meetings sees options (and the number of votes cast) only until they press **R** (or the Reveal button); the choice lives in the viewer's state, per slide, until the viewer is reloaded, and is not stored. A closed poll shows its result at once. A member opening the deck on their own sees what the polls page already shows them.
- **Voting** stays on the polls page; an open poll's slide links to it for members.

`live_options` is reserved for per-slide settings of later kinds; the poll kind stores nothing there.

## Routes

All under `/api/org`, session required, `orgId` in the query or body, reads batched with the caller's access snapshot (`readForArea` / `readBeforeGate`).

| Route | Who | Does |
|---|---|---|
| `GET /presentations` | work | Every deck: title, status, slide count, first slide's file, the meetings it is attached to |
| `POST /presentations` | work | `{ title, description? }` → a draft deck |
| `GET /presentations/:id` | work or view | The deck and its slides in order (members: published only, draft-poll slides left out) |
| `PATCH /presentations/:id` | work | `title`, `description`, `status`, `show_before_meeting`. Publishing a deck with no slides is refused (400, "Add a slide before publishing") |
| `DELETE /presentations/:id` | work | The deck, its slides, their files |
| `POST /presentations/:id/slides` | work | Multipart, one image, optional `alt_text` → an image slide at the end |
| `POST /presentations/:id/slides/live` | work | `{ kind, ref }` → a live slide at the end |
| `PATCH /presentations/:id/slides/:slideId` | work | `alt_text` |
| `DELETE /presentations/:id/slides/:slideId` | work | The slide and its file |
| `PUT /presentations/:id/slides/order` | work | `{ ids }`: the full list, in order; refused unless it names exactly the deck's slides |
| `GET /presentations/:id/live/:slideId` | work or view | A live slide's current data |
| `PUT /meetings/:id/presentations` | work | `{ ids }`: the meeting's decks, all of them, in order (empty detaches every deck); each must be this community's (else 404), each once, at most 20. Only what changed is written |
| `GET /meetings/mine?with=presentations` | member | For the member meetings page: each meeting carries `presentations: [{ id, title, status, slideCount }]`, read in the same batch as the meetings. A member gets a deck under a meeting only when **that** meeting opens it (published deck, the meeting reaches them, started or `show_before_meeting` on), so a deck never shows on a meeting before that meeting allows it; whoever works meetings gets every deck on it, drafts included. Without `with`, the feed and home read as before |

`MEETING_FIELDS` gains the junction (`presentations.id`, `presentations.sort`, `presentations.hoa_presentations_id.id`, `.title`, `.status`) so the work page's existing read carries it with no extra request. The pure parts (list validation, the write plan, who gets which deck) are `core/shared/presentations/meeting-decks.ts`.

Limits, checked by the routes: 200 slides a deck; an image part ≤ 4 MB; 20 decks a meeting.

## Pages and components

No file under `app/components/ui` changes; shadcn parts are wrapped.

- **Meetings work page** (`MeetingsAdminPage.vue`, at `/admin/meetings` and `/manage/meetings`): a **Presentations** tab listing decks (thumbnail, title, status, slide count, attached meetings) with New and Import PDF; in the meeting form, a Presentations field to attach, order (drag, arrows, Alt + arrow keys) and detach decks, saved with the meeting; and each meeting's decks on its card, linking to the editor.
- **Deck editor** (`app/components/pages/PresentationEditorPage.vue`, mounted at `/admin/presentations/[id]` and `/manage/presentations/[id]`, navigating under the base it was opened from as the email pages do): title, description, a slide grid reordered with `vuedraggable` (already a dependency) and with keyboard moves, Add (Import PDF · Upload images · Live slide), alt text per slide, Publish, Present, and the meetings the deck is on (attached from the meeting's form).
- **Member meetings page** (`MeetingsPage.vue`): a Presentations group in the meeting detail, beside agenda, minutes and recording: each deck opens the viewer, with a Present button when it has slides; a meeting's card says it has presentations.
- **Viewer** (`app/pages/[slug]/presentations/[id].vue`, `layout: false`): Swiper (already a dependency, used by `LandingGallery.vue`), one slide per view, contained on a dark stage.
  - Keys: ← → and Space to move, Home / End, **F** full screen, **R** reveal, Esc leaves full screen.
  - Slide counter and previous / next buttons; `?slide=n` opens at a slide and updates as you move.
  - First image eager, the next one preloaded, the rest lazy; images requested at the screen's width as WebP.
  - Each image carries its `alt_text`; controls are buttons with labels; reduced-motion users get a cut instead of a slide transition.
- **Present** opens the viewer and asks for full screen. It appears on the meeting detail for anyone who may view the deck, and in the editor.

No nav entry: decks are reached from Meetings.

## Tests

- `tests/shared/presentations-access.test.ts`: work and view for admin, board seat, manager with and without the grant, helper, member, non-member; draft and unattached decks; a deck on an unpublished meeting; a deck before and after its meeting starts, with the switch off and on; a meeting with no date.
- `tests/shared/presentation-slides.test.ts`: the kind registry, the one-thing-per-slide rule, order validation.
- `tests/server/presentations-routes.test.ts`: 401, 400, 403 and another community's 404 for each route; what each writes; a member's read leaves out draft-poll slides; delete removes files.
- `tests/server/presentation-slide-assets.test.ts`: the proxy refuses a slide file to a non-member, a member of another community, and a member when the deck is a draft.
- `tests/composables/presentation-import.test.ts`: page count refusal, in-order sends, retry from the failed page.
- The helper-area test in `spec-delegation.md` already requires the `meetings` gate to be a server file; the new routes sit behind the same one.

## Build order

1. Collections script, types, `slides.ts` and `access.ts` with their tests.
2. Deck and slide routes, the record-file mark and the asset proxy rule.
3. Editor with image upload and reorder; the viewer.
4. PDF import.
   - Between 4 and 5: `docs/spec-meeting-audience.md`.
5. Attach to meetings; both meetings pages. (Built 2026-12-03.)
6. Poll live slide, refresh and reveal. (Built 2026-12-03.)

Each step is usable on its own; 1–3 already replace what 1033 had.

## Decided (2026-12-03)

1. **The source PDF is not kept.** Pages become slide images; there is no "Download deck".
2. **Members see a deck only once its meeting has started**, unless whoever works the deck switches on `show_before_meeting` (off by default).
3. **Poll results stay hidden in the room until the presenter reveals them.**
4. **A meeting's audience limits who can see it, and its decks.** Its own spec: `docs/spec-meeting-audience.md`, built after step 4 here and before step 5. A member may view a deck only on a meeting that reaches them.
