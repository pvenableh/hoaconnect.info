# Spec — Ideas: the front of the community loop

Origin: the 1033 project's `pages/community-ideas.vue` (with `composables/useIdeas.ts`): a moderated board where residents shared ideas for the building's shared spaces, by category, with photos, and polls alongside. In 1033 the board was public: anyone could submit with a name and email, submissions waited as `pending` until the board published them, and a "verified resident" badge showed when the email matched the roster.

Builds on `docs/plan-community-building-blocks.md` (block 1), `docs/spec-decisions.md` (Decisions, which an idea can be put to), the projects routes (`core/server/api/org/projects/*`), the Community Ledger (`core/shared/ledger/*`), comments (`hoa_comments`, `core/app/config/commentCapabilities.ts`) and record files (`core/shared/records/files.ts`). Written 2026-12-04. Decisions confirmed with the operator 2026-12-04 ("Decided", at the end).

An **idea** is something a member would like the community to do. It is not binding: the binding question is a Decision. Ideas is the missing entry point of the loop:

> Idea → under review → put to a vote (Decision) → approved → Project → Ledger

Ideas is for signed-in, active members only. There is no public board, no emailed link to act on, and no submission by email address as in 1033.

Not in this spec: ideas on the public site or a Pages block (Pages, block 3, will add a live "ideas board" block); merging duplicate ideas; per-unit support; an AI summary of the board; ideas from people who are not members (inquiries cover that).

## The records

`scripts/create-ideas-collections.ts` (idempotent, `--dry-run`; the operator approves and runs it, then `pnpm generate:types`).

**`hoa_ideas`**

| Field | Type | Meaning |
|---|---|---|
| `organization` | M2O, required, CASCADE | |
| `title` | string ≤ 140, required | |
| `body` | text ≤ 5 000, required | Plain text with line breaks (no rich text: a member's idea is a paragraph, and plain text needs no sanitizer) |
| `category` | M2O `hoa_idea_categories`, SET NULL | The community's category (below). Null shows as "Other" |
| `status` | submitted · under_review · voting · approved · declined · done | Default `submitted` |
| `status_note` | text ≤ 1 000, null | The board's words on the latest status change ("Declined: the reserve study covers this next year") |
| `status_changed_at` | timestamp | |
| `is_anonymous` | boolean, default false | Hide the author from other members (see Decided) |
| `is_hidden` | boolean, default false | Hidden by a moderator: absent for members, kept for the author and whoever runs ideas |
| `hidden_reason` | string ≤ 300, null | |
| `decision` | M2O `hoa_polls`, SET NULL | The Decision it was put to |
| `project` | M2O `hoa_projects`, SET NULL | The project it started |
| `support_count` | integer, default 0 | Kept by the support route, so a list never reads every support row |
| `comment_count` | integer, default 0 | Kept by the comment routes, as above |
| `images` | M2M `directus_files`, ordered, ≤ 4 | Record files (below). Junction `hoa_ideas_images` |
| `user_created` · `date_created` · `user_updated` · `date_updated` | | Created with `createAsCaller`, so the author is the member and not the token's user |

**`hoa_idea_supports`**: `idea` (M2O, CASCADE) · `organization` (M2O, CASCADE) · `member` (M2O `hoa_members`, CASCADE) · `user` (M2O `directus_users`, SET NULL) · `date_created`. The row id is a UUIDv5 of (idea, member), so a double click cannot support twice (the Decisions trick, `decision-ids.ts`).

**`hoa_idea_reports`**: `idea` (M2O, CASCADE) · `organization` · `reporter` (M2O `directus_users`, SET NULL) · `reason` (spam · offensive · personal · duplicate · other) · `details` (≤ 1 000) · `status` (open · dismissed · actioned) · `resolution_note` · `resolved_by` · `resolved_at` · `date_created`. One open report per (idea, reporter): the id is a UUIDv5 of the pair while open.

**`hoa_idea_events`** (append-only): `idea` (M2O, CASCADE) · `organization` · `from_status` · `to_status` · `note` · `actor` (M2O `directus_users`, SET NULL) · `at`. The idea's own history, shown on its page as a timeline. The ledger carries only the outcomes (below).

- **No Directus policy reads or writes any of these.** Every read and write is a route under `/api/org/ideas` with the app's token, as Decisions and presentations are. The collections are created at permission level none.
**`hoa_idea_categories`**: `organization` (M2O, CASCADE) · `label` (≤ 60, required) · `sort` (integer) · `archived` (boolean, default false) · `date_created`. Each community edits its own list (Decided 7).

- **Seeded on first use.** The first read of a community's categories that finds none writes the defaults from `core/shared/ideas/categories.ts` (pure): Amenities and shared spaces, Building and grounds, Safety and security, Social and events, Sustainability, Rules and policies, Other. The seed is idempotent: ids are a UUIDv5 of (organization, default key), so two first reads at once write one set.
- **Editing** (whoever runs ideas): add, rename, reorder, archive. A category in use is archived, never deleted: its ideas keep it and show it, and it is no longer offered for new ideas. An unused one may be deleted. At most 20 active categories, labels unique per community (case ignored).

## Statuses and the loop

`core/shared/ideas/status.ts` (pure) holds the transition table, the member-facing words and the ledger mapping.

| Status | Members see | Set by | Moves to |
|---|---|---|---|
| `submitted` | "New" | Created | under_review, declined, voting, approved |
| `under_review` | "Board is reviewing" | Whoever runs ideas | voting, approved, declined, submitted |
| `voting` | "Put to a vote", with a link to the decision | The decision **opening** | approved, declined, under_review |
| `approved` | "Approved" | Whoever runs ideas | done, declined |
| `declined` | "Not going ahead", with the note | Whoever runs ideas | under_review |
| `done` | "Done" | Whoever runs ideas | approved |

- **Every change writes an `hoa_idea_events` row** and sets `status_changed_at`. A change to `declined` requires a note; any other may carry one.
- **Put to a vote.** `POST /api/org/ideas/:id/decision` creates a **draft** Decision through the same code as `POST /api/org/polls/create` (`kind` chosen by the caller: poll by default, or ballot), titled from the idea, with the idea's body as the decision's `body` (escaped into paragraphs) and its first image as the cover. Options start empty; the editor opens on the draft. The idea's `decision` is set, and its status stays where it was: a draft decision is invisible to members, so the idea does not say "put to a vote" until the decision **opens**. The open route (`/api/org/polls/:id/open`) then moves every idea linked to it to `voting` and writes the event.
- **A decision closing does not decide the idea.** A poll is advisory and a ballot's result may still need the board. The idea page shows the decision's outcome sentence once closed, and whoever runs ideas then marks it approved or declined. Deleting a draft decision clears the link (SET NULL) and leaves the idea's status alone.
- **Start a project.** `POST /api/org/ideas/:id/project`, on an approved idea, creates a project through the same rules as `POST /api/org/projects` (status `planning`, title and description from the idea, `member_visible` true) and sets the idea's `project`. It needs **project write access** (`getProjectAccess().canWriteAll`) as well as running ideas: the `feedback` area alone does not create projects. Without it the button is absent and the page says who can. An existing project can be linked instead.
- **Done** is set by hand. A project finishing does not move the idea; the idea page links the project and shows its status.

## The ledger

The ledger records outcomes (`core/shared/ledger/entry.ts`), not activity. `create.post.ts` for polls writes nothing on create for that reason. So (Decided 6):

| Event | When | Visibility |
|---|---|---|
| `idea_approved` | → approved | owners (from the catalogue) |
| `idea_declined` | → declined | owners |
| `idea_done` | → done | owners |
| `idea_reconsidered` | declined → under_review | owners: corrects the `idea_declined` row, naming the outcome set aside, as `poll_reopened` does (Decided 9) |

Each carries the idea's title, category, the note, the linked decision's and project's ids and titles, and the support count. **Never the author**, even on a named idea: the ledger is permanent and owner-visible, and the author's standing in a decision the board took is not the record. `submitted`, `under_review` and `voting` write no ledger row (the decision writes its own on close). A reversal (approved → declined, done → approved) writes the entry of the new status, carrying the one it replaces, as `poll_reopened` does. Builders in `core/shared/ledger/entries.ts`; catalogue entries in `events.ts`, category `governance`.

## Who sees what

`core/shared/ideas/access.ts` (pure), with the viewer built from the role context as `decisionViewerOf` does.

- **Run** (change a status, hide, resolve reports, put to a vote, start a project, set an idea's category, edit the community's categories, see who supports): admin, board seat, a manager with the `feedback` grant, a helper or committee holding `feedback`. The same set as Decisions; the area's description in `helper-area-copy.ts` gains "and move ideas through review".
- **See**: an active member sees every idea of the community that is not hidden, in any status. Whoever runs ideas sees all, hidden ones included. A pending, inactive or archived membership sees nothing (403). Another community's idea is a 404.
- **Author**: the author always sees their own idea, hidden or not, and its status history. They may edit title, body, category and images, and delete it, while it is `submitted` and has no supports and no comments from anyone else. After that the idea belongs to the discussion, and only the board can hide it.
- **Anonymous ideas**: members see "A neighbour" in place of the author's name, and no avatar; the author field is never sent to a member who is not the author. Whoever runs ideas sees the name. The author's own comments on the thread still carry their name (the page says so when they tick the box).
- **Supports**: everyone who sees an idea sees its count and whether they themselves support it. **Whoever runs ideas also sees who supports** (Decided 3), in the board panel, as names with dates. Other members never see the names. The support button says so ("The board can see who supports an idea"). Supports are never in the ledger.
- **Submit**: every active member, owners and tenants (Decided 1). Board seats and managers with no residency may submit too (it is a suggestion, not a vote).
- **Support**: every active member who may submit, once per idea, withdrawable, on an idea in `submitted`, `under_review` or `voting`. Not on your own idea.
- **Comment**: as Decisions: active members comment and react; internal notes for whoever runs ideas. `hoa_ideas` is added to `commentCapabilities` (`comment: member, react: member, internal: board`). The thread reads and writes through `/api/org/ideas/:id/comments`, like `decision-comments.ts`.
- **Report**: any active member, on an idea they can see that is not their own.

## Moderation

**Shown at once, reported after** (Decided 2).

- A new idea is visible to members as soon as it is created.
- A member can report it. The report lands in the existing **Moderation** page (`/[slug]/admin/moderation`, module key `moderation`) as a second section, "Reported ideas", read through `GET /api/org/ideas/reports` (the comment reports stay where they are).
- Whoever runs ideas dismisses the report (the idea stays) or hides the idea with a reason (the author is notified in the app, with the reason). Hiding resolves every open report on it as actioned. Unhiding is allowed and logged.
- Rate limit: 5 new ideas per member per day (`rate-limit.ts`), so a bad day cannot flood the board.

## Images are record files

- New mark `record-idea` and folder key `records/ideas` in `RECORD_FILE_MARKS`, `RECORD_FOLDER_KEYS` and `STORAGE_TREE`. Uploaded with the app's token through `private-uploads.ts`, re-encoded by `image-optimize.ts`, counted toward the community's storage (`addOrgStorageUsage`), and given back when removed.
- The asset proxy gains `mayOpenIdeaFile(event, fileId)`: file → idea → the See rule (a hidden idea's images: its author and whoever runs ideas). Until an idea names the file, the proxy serves it to no one.
- Limits: 4 images, 4 MB each, JPEG, PNG or WebP (stored as JPEG or PNG).
- Deleting an idea deletes its image files (best effort, as with decisions).

## Notifications

In the app (`notifyUsers`), never email in this version:

- the **author**, on every status change and on hiding (with the note or reason), unless they made the change;
- **supporters**, when the idea goes to `voting` (with the link to the decision), `approved`, `declined` or `done`;
- **whoever runs ideas**, when a new idea is submitted and when one is reported (batched into the existing bell, not one push each).

## Routes

All under `/api/org/ideas`, session required, `orgId` or `slug`, reads batched with the caller's role context in one request (`getRoleContextWith`), as the decision routes do.

| Route | Who | Does |
|---|---|---|
| `GET /` | see | List: `?status=`, `?category=`, `?sort=new|supported|updated`, `?mine=1`. Each with counts, the caller's support, decision and project titles, author as allowed. Hidden ideas only for runners (and the author's own) |
| `GET /:id` | see | One idea with images, history, the decision's status and outcome sentence, the project's status, and the caller's `canEdit`, `canSupport`, `canReport`, `canRun`, `canStartProject` |
| `POST /` | submit | Create (`submitted`). Rate-limited |
| `PATCH /:id` | author (rules above), run | Author: title, body, category, `is_anonymous`. Run: category |
| `DELETE /:id` | author (rules above), run | Deletes the idea, its images, supports, reports, events and comments |
| `POST /:id/images` · `DELETE /:id/images/:fileId` | author (while editable), run | One image |
| `POST /:id/status` | run | `{ status, note? }`: checks the transition table; writes the event, the ledger row when it is an outcome, notifications |
| `POST /:id/hide` · `POST /:id/unhide` | run | `{ reason }`; resolves open reports |
| `POST /:id/support` · `DELETE /:id/support` | support | Idempotent; updates `support_count` |
| `POST /:id/report` | member | `{ reason, details? }` |
| `GET /reports` · `POST /reports/:reportId/dismiss` | run | The moderation section |
| `GET /:id/supporters` | run | Names and dates of who supports the idea |
| `GET /categories` | see | The community's categories (seeds the defaults on first read) |
| `POST /categories` · `PATCH /categories/:id` · `DELETE /categories/:id` · `PUT /categories/order` | run | Edit the list; delete refused (409) when in use, archive instead |
| `POST /:id/decision` | run | Creates the draft decision and links it; refused if one is linked and not deleted |
| `POST /:id/project` | run + project write | `{ projectId? }`: links an existing project, or creates one |
| `GET /:id/comments` · `POST /:id/comments` | see / comment | As `polls/:id/comments` |

`POST /api/org/polls/:id/open` gains: move linked ideas to `voting`. `GET /api/org/polls/:id` gains the linked idea (id, title) so the decision page can say "From an idea". `DELETE /api/org/polls/:id` needs no change (SET NULL).

## Pages

No file under `app/components/ui` changes. Built from the existing project components (cards, `Sheet`, `ConfirmDialog` patterns, the comment thread used on decisions).

- **Ideas board** (`/[slug]/ideas`, nav "Ideas", module key `ideas`, Decided 5): a short intro; "Share an idea" (opens a sheet: title, category, body, up to 4 photos, "Don't show my name to neighbours"); filters by category and status; sort by newest, most supported, recently updated; cards with the first image, category, status chip, support button with count, comment count, author or "A neighbour". A "Your ideas" strip above the board for the caller's own ideas, as 1033 had. Empty state: "No ideas yet. Be the first to share one."
- **Idea page** (`/[slug]/ideas/[id]`): photos (lightbox), body, author, support, status with the board's note, a timeline of the history, the linked decision (card with its status, and the outcome sentence once closed) and project (card with its status), report, comments. For whoever runs ideas: a "Board" panel with who supports it, the status control (the allowed next statuses only, note required for decline), Put to a vote (poll or ballot, opens the new draft in the decisions editor), Start or link a project, Hide.
- **Moderation page**: the "Reported ideas" section (above).
- **Categories**: a "Categories" sheet opened from the ideas board by whoever runs ideas (add, rename, drag to reorder with `vuedraggable`, archive), so the list is edited where it is used.
- **Decision page**: "From an idea: <title>" when linked. **Project page**: "From an idea" when an idea links it (read in the project's existing batch).
- **Module toggle**: `ideas` added to `ModuleKey` and to the Community group of `MODULE_GROUPS` (`core/app/composables/useModules.ts`), label "Ideas", description "Members share ideas; the board moves them to a vote or a project."
- **Nav**: a member entry `ideas` under Community, and a run entry for admins and `feedback` holders pointing at the same page (the board works in place, as the 1033 board did). Mirrors how `polls` and `feedback` are registered in `core/shared/nav/registry.ts`.
- **Home**: none in this version. (A "new ideas" card is a later idea.)

## Exports

`core/shared/export/collections.ts`:

- `direct("hoa_ideas", "Ideas", BOTH, { redact: ["user_created", "user_updated"] })`: the shareable copy keeps the ideas and their outcomes and drops who wrote them.
- `via("hoa_ideas_images", "Idea images", "hoa_ideas", "hoa_ideas_id", BOTH)`
- `direct("hoa_idea_categories", "Idea categories", BOTH)`
- `direct("hoa_idea_supports", "Idea supports", FULL_ONLY)`: the board sees supporters, so its verbatim copy carries them; the shareable copy does not.
- `direct("hoa_idea_reports", "Idea reports", FULL_ONLY)`, as comment reports are.
- `direct("hoa_idea_events", "Idea history", BOTH, { redact: ["actor"] })`.

`tests/shared/export-collections.test.ts` fails until these are added.

## Tests

- `tests/shared/idea-access.test.ts`: run, see, submit, support, edit, delete, report for each hat and residency; hidden ideas; anonymous author never in a member's view; pending and inactive memberships.
- `tests/shared/idea-categories.test.ts`: default seed ids stable per community; label rules; archive vs delete.
- `tests/server/idea-categories-routes.test.ts`: seed once under two concurrent first reads; edit gated to run; delete in use refused; archived not offered for a new idea but kept on old ones; another community's category refused on create.
- `tests/shared/idea-status.test.ts`: every allowed and refused transition; note required on decline; which changes are ledger outcomes; reversals.
- `tests/shared/ledger-idea-entries.test.ts`: the entries carry no author, on named and anonymous ideas.
- `tests/server/ideas-routes.test.ts`: 401/403/404; create and rate limit; list filters and sort; author edit window closes on first support or another's comment; delete cascade; anonymous redaction in list and detail.
- `tests/server/idea-support-route.test.ts`: idempotent support, count kept, no self-support, refused once approved; supporter names only for whoever runs ideas.
- `tests/server/idea-moderation.test.ts`: report once per member while open; dismiss; hide resolves reports and notifies; unhide.
- `tests/server/idea-loop.test.ts`: put to a vote creates a draft decision and links it; the idea stays put until the decision opens; open moves it to voting; deleting the draft clears the link; start a project needs project write; link an existing project of the same community only.
- `tests/server/idea-files.test.ts`: the asset proxy rule, hidden idea images.
- `tests/shared/export-collections.test.ts`: already exists; passes once the map is added.

## Build order

1. **Schema and pure rules.** `scripts/create-ideas-collections.ts` (dry run; the operator approves the run), types, export map entries; `core/shared/ideas/{categories,status,access}.ts` with tests; ledger catalogue entries and builders with tests; record-file mark and folder.
2. **Core routes.** Categories (seed and edit), list, read, create, edit, delete, support (with the supporters read); images as record files and the asset proxy rule; comments through the route and `commentCapabilities`.
3. **Board and moderation routes.** Status changes with events, ledger rows and notifications; hide and unhide; reports and the moderation section's route.
4. **The loop.** Put to a vote (draft decision, link, `open` moves to voting, decision page shows the idea); start or link a project (project page shows the idea).
5. **Pages.** Ideas board with the categories sheet, idea page with the board panel, moderation section, nav entries and the module toggle, helper-area copy.
6. **Seed and review.** Demo community seed (a handful of ideas across statuses, one put to a vote, one with a project) in the existing demo seed; browser check of the whole loop as a member, a tenant, an admin and a `feedback` helper; full suite and typecheck.

No permission script change is needed: the collections start at level none and nothing reads them from the browser.

## Decided (2026-12-04)

1. **Every active member submits**, owners and tenants. Board seats and managers with no residency may submit too. Ballots stay owners-only in Decisions.
2. **Shown at once, reported after.** Reports go to the Moderation page; whoever runs ideas hides with a reason. 5 new ideas per member per day.
3. **Support is by person; the count is public and the names are the board's.** One support per member, withdrawable. Whoever runs ideas sees who supports; other members see only the count. Never in the ledger; full export only.
4. **The author may stay anonymous to other members.** Members see "A neighbour"; whoever runs ideas sees the name. The author's own comments still carry their name, and the form says so.
5. **Its own module key, `ideas`.** Included, not paid, so no server-side module check in this block. Unknown keys default on, so it appears for every community (all test data).
6. **The ledger records outcomes only**: `idea_approved`, `idea_declined`, `idea_done`, never naming the author. Every status change is kept in the idea's own history (`hoa_idea_events`).
7. **Each community edits its own categories** (`hoa_idea_categories`), seeded with the defaults on first use, edited by whoever runs ideas; a category in use is archived, never deleted.
8. **Starting a project needs project write access** (admin, a manager with the `projects` grant, a `projects` helper) as well as running ideas. A `feedback`-only helper can approve the idea and link a project someone else made.
9. **Reopening a declined idea writes `idea_reconsidered`** (2026-12-04), owner-visible, carrying the declined outcome it sets aside, so the ledger never leaves a "not going ahead" row uncorrected. Built with the status route (step 3).
10. **Schema applied** (2026-12-04): `pnpm create:ideas` created the six collections at permission level none; `pnpm generate:types` matched the hand-written types; the permissions audit reports nothing to change.
11. **Idea threads are route-only in Directus too** (2026-12-04): `NOT_AN_IDEA` joined `ROUTED_THREAD_CLAUSES` (8eb5a4cf) and `pnpm setup:permissions` narrowed the HOA Member and Property Manager `hoa_comments` read and create rules (4 updates; audit clean after).
12. **Reported ideas for a `feedback` helper** (2026-12-04): runners see a "Reported ideas" strip on the Ideas board with Dismiss and Hide, and the reported-idea bell notice links there for anyone who is not an admin. The Moderation page stays admin-only (it also moderates every comment).
13. **Step 6 seeds the live demo community** (operator approved 2026-12-04): about 8 ideas across every status through the demo seed, idempotent, with supports, an open poll, a project, a hidden idea with a report; the outcome ledger rows stay.

## Built (2026-12-04, step 6)

- **Report notice routing.** The stored notice and its push link go to `/ideas` for every runner in one send; the bell rebuilds an admin's row to open `/admin/moderation` (`IDEA_REPORTS_ADMIN_PATH`, `notificationTargetPath(n, { admin })`), and the sheet's button says "Open Moderation" there.
- **Reported strip.** `IdeaReportsSection` takes `variant="board"`: open reports only, shown only when there are some, refreshing the board after Dismiss or Hide.
- **Demo seed** (`core/shared/demo/ideas.ts`, run by `pnpm seed:demo` for the `demo` community): 9 ideas with deterministic ids, put back on every run. Hiding marks open reports actioned, so the hidden idea carries an actioned report and another idea carries the open one. Photos mirror `storeIdeaImage` over REST (a transform crop of the hero image, Records › Ideas, counted in storage). The nightly purge removes ideas visitors add and keeps the seeded nine.
