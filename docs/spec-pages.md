# Spec — Pages: many pages per community, with live blocks

Origin: the 1033 project's hand-built pages (`pages/community-ideas.vue`, the vote pages, `pages/parking-garage/index.vue`), each a one-off Vue file that mixed a written introduction with live data. Blocks 1 and 2 turned the live parts into Ideas and Spaces. This block lets a community write its own pages around them, instead of us writing a Vue file per community.

Builds on `docs/plan-community-building-blocks.md` (block 3), the public-site builder (`core/shared/utils/landing.ts`, `core/app/composables/useLandingBuilder.ts`, `app/components/LandingBuilder/*`, `app/components/Org/Landing/*`, `app/components/pages/LandingBuilderPage.vue`), the audience rule (`core/shared/audience/reach.ts`), the nav registry (`core/shared/nav/registry.ts`), record files (`core/shared/records/files.ts`) and the read routes of Decisions (`/api/org/polls`), Ideas (`/api/org/ideas`), Spaces (`/api/org/spaces/maps`) and documents. Written 2026-12-04. Decisions confirmed with the operator 2026-12-04 ("Decided", at the end).

A **page** is a titled, ordered list of blocks with a visibility and a place in the nav. Most blocks are written content (the landing's sections). A **live block** shows a community record as the viewer would see it on that record's own page: a decision, the ideas board, a document list, a space map.

Not in this spec (each is a later spec if wanted): the connection feed block (block 4 builds Connections first); comments or reactions on pages; page version history and scheduled publishing; per-page custom domains; forms on pages (notices and forms cover that); one-off designs, which stay a Signature-tier service (`docs/plan-bespoke-removal.md`).

## What is there today

- **The landing is one page, and its sections are JSON, not rows.** The plan names "the `block_*` collections", but only two exist: `block_hero` (one hero per community, `hoa_organizations.hero`) and `block_settings` (branding, email sender, and `landing`). The sections themselves are `LandingBlock[]` in `block_settings.landing.blocks`, typed and normalized by `core/shared/utils/landing.ts` (`about`, `content`, `amenities`, `listings`, `faq`, `board`, `contact`, `location`, `gallery`). The `content` block is the flexible one (layouts, images, stats, features, callout); the rest are singletons that read the community's own data.
- **The builder writes Directus directly.** `LandingBuilderPage.vue` saves `block_settings`, `block_hero`, `hoa_amenities` with the admin's token (`useDirectusItems`), under the `admin` middleware. There is no `/api/org` route for the site.
- **Public reads** go through `/api/hoa/find` and `/api/hoa/by-slug` with the field list in `core/server/utils/public-org.ts`. The landing renders at `/[slug]` (`app/pages/[slug]/index.vue`, `Org/PublicLanding.vue`), with its own nav (`useLandingNav`: the page's public anchors and public pages only; no member page is listed, locked or not).
- **Images.** Landing images are plain files, served to anyone by the Directus public image rule. Record files (`RECORD_FILE_MARKS`) are refused by that rule and served only by the asset proxy (`core/server/api/directus/assets/[id].get.ts`), which needs a session and asks a per-mark rule (`mayOpenIdeaFile`, `mayOpenSpaceMapFile`, …).
- **Documents have no audience.** `hoa_documents` (title, file, folder, category, status) is read by members straight from Directus: every active member sees every published document. Nothing marks a document as public.
- **The nav is static.** `NAV_ENTRIES` is a fixed list; an entry is offered when its `needs` hold. Nothing per-community can add an entry today.

## The records

`scripts/create-pages-collections.ts` (idempotent, `--dry-run`; the operator approves the run, then `pnpm generate:types`). The collection starts at permission level none: every read and write is a route on the app token.

**`hoa_pages`**:

| Field | Type | Meaning |
|---|---|---|
| `organization` | M2O, required, CASCADE | |
| `title` | string ≤ 80, required | The page heading and its tab title |
| `slug` | string ≤ 60, required | Lowercase letters, digits and dashes; unique per community. The URL is `/[slug]/p/<slug>`, so no page slug can collide with an app route |
| `intro` | text ≤ 600, null | A line under the title |
| `cover` | M2O `directus_files`, SET NULL | Optional header image; a record file (below) |
| `visibility` | public · members · owners · tenants · board | Who may open it (below) |
| `status` | draft · published | A draft is seen only by those who edit pages |
| `nav_slot` | none · pages · pinned · public_menu | Where it is offered (below) |
| `nav_icon` | lucide name, null | For a pinned or menu link |
| `blocks` | JSON, `PageBlock[]` | The body, in order |
| `sort` | integer | Order in the pages list and the nav |
| `published_at` | timestamp, null | First publish |
| `user_created` · `date_created` · `user_updated` · `date_updated` | | The author is set in a second write (app-token creates are authored as the token's user) |

**Why the body is JSON, not rows.** It is how the landing already stores sections, so the builder's canvas (`useLandingBuilder`), its editors (`LandingBuilder/ContentEditor.vue`, `ImageField.vue`, …) and its renderers (`Org/Landing/LandingContentSection.vue`) are reused as they are. A page is read and saved whole; nothing queries inside a block.

**`PageBlock`** (`core/shared/pages/blocks.ts`, pure, with a normalizer like `normalizeLandingConfig`):

- **Written blocks:** the landing's `content` block, unchanged (`LandingBlock` with `type: "content"`), and `faq` with its items inline (the landing keeps its FAQ in `landing.faq`; a page's goes on the block). The landing's community singletons (about, amenities, board, contact, location, gallery, listings) stay on the landing only.
- **Live blocks** (Decided 1 says which ship): `{ id, type, enabled, heading?, ...ref }` where the ref names a record, never copies it:
  - `decision` — `pollId`. Shows the question, the options with their images, the status and closing date, and a button to the decision's page to vote. Results only as the decision's own results rule allows (`docs/spec-decisions.md`, "Results visibility").
  - `ideas` — `categoryId?`, `limit` (3–12), `sort` (newest · most supported). The ideas the viewer would see on the board, with support counts, and a link to the board and to "Share an idea".
  - `documents` — `categoryId` or `folderId`, `limit`. The published documents in it, each opening through the documents page. Whoever edits the page also reads `draftCount`, the drafts the list leaves out, shown as a note under it ("4 drafts here aren't listed until they're published"); a member's answer has no such field.
  - `space_map` — `mapId`. The map as the viewer would see it on `/[slug]/spaces`: their own pins highlighted, every other space a blank shape (Spaces, Decided 2). A viewer with no space on that map sees the block's empty line.
  - `connection_feed` — reserved for block 4; the normalizer drops it until then.

**Page images** (cover, and images inside content blocks): record files with the new mark `record-page`, in `records/pages`, counted toward storage (`addOrgStorageUsage`). The public image rule does not serve them, so a members' page's photos never leak by file id. `mayOpenPageFile` (`core/server/utils/page-files.ts`): file → the page naming it → the caller may open that page. A file no page names is served to no one. Signed-out visitors of a public page get its images through `GET /api/public/page-files/:id`, which serves only a `record-page` file named by a published public page.

## Who sees a page

`core/shared/pages/access.ts` (pure), with the viewer from the role context (`AudienceWho` plus admin and the `pages` area).

- **Visibility** maps onto `reach.ts`: `members` → `all`, `owners` → `owners`, `tenants` → `tenants`, `board` → `board_members`, so a page reaches exactly whom a meeting or a decision with that audience reaches. `public` adds signed-out visitors and any signed-in person.
- **A pending, inactive or archived membership** sees public pages only, as a visitor does.
- **Drafts** are seen only by those who edit pages (Decided 3).
- **A page's visibility narrows, never widens.** Each live block is resolved on the server for the viewer with its record's own rule: a decision whose audience is owners shows nothing to a tenant even on a members' page; a space map shows only the viewer's own pins. A block the viewer may not see renders nothing at all (no "locked" placeholder that names the record).
- **Public pages and live blocks** (Decided 2): every live block reads member data, so a public page refuses them. The editor does not offer them on a public page, `PATCH` refuses a public page holding one (400 `live_block_on_public`), and the public render route drops any it finds. A signed-in member opening a public page still sees only its written blocks.
- **Another community's page** is a 404. An unknown slug is a 404 to everyone, and so is a page the viewer may not open (no 403 that confirms it exists).

## Who may edit

Decided 3: admin, and whoever works the new **`pages` area**, which joins `AREAS` with a gate in `core/server/utils/page-access.ts`, `HELPER_AREA_KEYS`, the manager grant settings and `helper-area-copy.ts` ("Write the community's pages and choose who sees them"). A board seat alone does not edit pages; an admin hands the area to a board member or a committee as with any area.

Editing a page includes publishing it and setting its visibility. Changing a published page from members to public asks for confirmation in the editor ("Anyone on the internet will see this page").

## Limits

Decided 4: **12 pages per community, drafts included**, on every plan; `POST` refuses the 13th (409 `page_limit`) with the count in the answer. The limit lives in `core/shared/pages/records.ts` as one constant so a later add-on can raise it per community; no add-on is built now. 40 blocks per page, 200 KB of JSON per page.

## Nav (Decided 5)

- **`/[slug]/pages`**: the list of pages the viewer may open, in `sort` order. Every page with `nav_slot` other than `none` is listed. Member nav entry `pages` (module `pages`), shown when the community has at least one page the viewer may open.
- **`pinned`**: the page also gets its own entry in the member layout (dock, Apps card, Spotlight), after the registry's own entries, at most **3 pinned** per community. The registry stays static: `core/shared/nav/page-entries.ts` (pure) turns the viewer's pinned pages, already filtered by the server, into `NavEntry` values (`id: "page:<slug>"`, `needs: [module("pages")]`, path `/p/<slug>`) that the layouts append. `nav-gate` lets `/p/*` through on the module alone; the page route does the visibility check.
- **`public_menu`** (public pages only): a link in the landing's own nav (`useLandingNav` explore links), after the landing's sections, and in the public footer (`publicSiteLinks`), in `sort` order. A public page left off the menu stays unlisted.
- **`none`**: reachable only by its link (a page the board shares in an announcement).
- **Admin:** "Pages" under the Community hub (`pages-admin`, needs admin or the `pages` area), and a manager entry for the area.

## Routes

All under `/api/org/pages`, session required, `orgId` or `slug`, reads batched with the role context.

| Route | Who | Does |
|---|---|---|
| `GET /` | member / edit | Member: the pages they may open (title, slug, intro, icon, nav slot), no bodies. Edit: every page with status, visibility, block count, author, dates, and the count against the limit |
| `GET /by-slug/:pageSlug` | member / edit | One page with its blocks, every live block resolved for the caller in one batch (below). Edit: drafts too, and `?preview=members|owners|tenants|board` renders it as that audience would see it, with live blocks shown as samples |
| `POST /` · `PATCH /:id` · `DELETE /:id` | edit | Create (title, slug from the title, visibility members, draft), edit any field, delete (its record files given back to the storage counter) |
| `PUT /order` | edit | Every page's `sort` at once |
| `POST /:id/files` | edit | Upload a cover or block image as a `record-page` file; JPEG, PNG, WebP; resized with `image-optimize.ts` |
| `GET /api/public/pages/:orgSlug/:pageSlug` | anyone | A published public page, written blocks only; `PUBLIC_ORG_FIELDS`-style allow list of what it returns |
| `GET /api/public/page-files/:id` | anyone | A `record-page` file a published public page names |

**Live block resolution** (`core/server/utils/page-blocks.ts`): collect every ref on the page, read them in one `getRoleContextWith` batch (polls with their options, the ideas list, documents in the categories and folders, maps with the caller's spaces), then hand each block to the same pure view function its own route uses (`decisionView`, `ideaOut`, the member map answer). No live block reads anything its own page would not; a test pins that the answers match.

**Writes validate refs**: a live block must name a record of this community (`400 bad_ref`); a decision block may name a draft decision, which renders nothing until it opens. A deleted record leaves the block in place, rendered as nothing to viewers and flagged "This decision no longer exists" in the editor.

## Pages

No file under `app/components/ui` changes.

- **Viewer** `/[slug]/p/[page]`: title, intro, cover, then the blocks. Every page, whatever its visibility, renders in the community's public site theme (mode, palette, the landing's nav and footer): see `docs/spec-page-themes.md` §1. A public page is server-rendered with `useSeoMeta` from the title and intro, so it is indexed like the landing; any other page is `noindex`.
- **Pages list** `/[slug]/pages`: cards (icon, title, intro).
- **Editor** `/[slug]/admin/pages` and `/[slug]/manage/pages`: the list (drag to reorder, status, visibility, nav slot, count against the limit, "New page"), and per page the landing builder's three panes: canvas (`LandingBuilder/Canvas.vue`, `BlockCard.vue`), the block's editor, and a live preview, with a "Preview as" audience switch. The palette offers written blocks and, on a non-public page, the live blocks with a record picker (decision, idea category, document category or folder, space map). Page settings in a sheet: title, slug, intro, cover, visibility, nav slot, icon. Save writes the whole page; unsaved work is guarded (`useUnsavedWork`). The builder components are made to take a block list and an image uploader as props where they now read the landing; the landing builder keeps working unchanged.
- **Module toggle** `pages` in the Community group ("Pages: your own pages for members or the public, with live decisions, ideas, documents and maps").

## Ledger

None. Publishing a page is not an outcome the community decided; the records a page shows write their own rows.

## Exports

`core/shared/export/collections.ts`: `hoa_pages`, `BOTH`, redacting `user_created` and `user_updated` in the shareable copy. The page images are record files and go with the files export.

## Tests

- `tests/shared/page-blocks.test.ts`: the normalizer (unknown types dropped, `connection_feed` dropped, limits, a public page's live blocks dropped).
- `tests/shared/page-access.test.ts`: every visibility against owner, tenant, ended tenancy, board seat, pending and inactive members, signed-out; drafts; the `pages` area.
- `tests/shared/page-nav.test.ts`: pinned entries, at most 3, module off.
- `tests/server/pages-routes.test.ts`: 401/404 (a page the caller may not open is a 404); CRUD, slug rules and uniqueness, the limit, order; `live_block_on_public`; `bad_ref`; drafts hidden; preview as an audience.
- `tests/server/page-live-blocks.test.ts`: one batch for a page with every live block; each block's answer equals its own route's answer for the same viewer (decision audience and results rule, idea visibility, a document list, a map with blank shapes); a block the viewer may not see is absent, not locked; nothing of another community.
- `tests/server/public-pages.test.ts`: published public pages only, written blocks only, the allow list, the file route.
- `tests/server/page-files.test.ts`: the asset proxy rule for `record-page`.
- `tests/shared/export-collections.test.ts`: passes once the map is added.

## Build order

1. **Schema and pure rules.** Collections script (dry run; the operator approves the run), types, export entry; `core/shared/pages/{records,blocks,access}.ts` and `core/shared/nav/page-entries.ts` with tests; the `record-page` mark; the `pages` area with its gate and copy; the `pages` module key.
2. **Routes.** CRUD, order, files, the member read with live block resolution, the public read and file route, the asset proxy rule.
3. **Editor.** The builder components taking a block list and uploader as props, the pages list and the page editor with preview as an audience, the live block pickers, the module toggle and admin and manager nav entries.
4. **Viewer and nav.** `/[slug]/p/[page]` in both shells (SSR and SEO for public), `/[slug]/pages`, pinned entries in the member layouts and Spotlight, `public_menu` links in the landing nav.
5. **Seed and review.** Demo seed (a public "About the building" page, a members' "Garage renovation" page with a decision, the ideas board filtered to a category, a document folder and the garage map, and a board-only draft); browser walk as signed-out visitor, owner, tenant, board member, admin and a `pages` helper; full suite and typecheck.

## Decided (2026-12-04)

1. **All four live blocks ship**: decision, ideas board, document list, space map. The connection feed waits for block 4.
2. **Live blocks only on non-public pages.** A public page refuses them in the editor, on `PATCH` (400 `live_block_on_public`) and in the public read.
3. **Admin and whoever works the new `pages` area** create, edit and publish pages. A board seat alone does not.
4. **12 pages per community, drafts included, on every plan.** One constant, so a later add-on can raise it; no add-on now.
5. **Nav: one "Pages" list entry, plus up to 3 pinned pages** as their own member entries (dock, Apps card, Spotlight).
6. **Every page uses the community's site theme** (theme, palette, nav, footer; changed 2026-12-08, `docs/spec-page-themes.md`). A public page is server-rendered with SEO and may be linked from the landing menu.
7. **URLs are `/[slug]/p/<page>`**; the list is `/[slug]/pages`.

## Built (step 5, 2026-12-04)

The demo seed (`core/shared/demo/pages.ts`, run by `pnpm seed:demo` and the nightly reset) gives Harborview Lofts three pages with fixed ids:
- **About the building:** public, on the site menu, with the hero photo as a record-page file for the cover and a content block, plus an FAQ.
- **Garage renovation:** members, pinned. It has content and FAQ blocks and every live block: the bike-room decision, an owners-only reserves decision, the Building ideas, the Financials documents and the garage map.
- **Board handbook:** a board-only draft.

The demo decisions are reopened with closing dates that move with each reseed. The seed puts back anything a visitor changed and removes pages it didn't make, with their files. A second run writes nothing.

The review walked every persona in the browser, in light, dark and phone widths. It fixed three bugs:
- the documents block's folder picker now offers subfolders, through `GET /api/org/pages/folders`;
- a block image shows before the save;
- the page-limit alert says its sentence once.

Adding the page nav to the role context costs nothing measurable (a 3 ms paired median).
