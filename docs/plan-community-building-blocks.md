# Plan — community building blocks after Decisions

Written 2026-12-04. Follows the concept agreed with the operator on 2026-12-03. That concept came from the 1033 project (`~/Sites/1033/1033`):
- the voting pages: `elevator-interiors.vue`, `paint-railings.vue`, `storage-lockers.vue`;
- `community-ideas.vue`;
- `parking-garage/index.vue` with `components/ParkingGarage.vue`;
- `security/index.vue` (Swiftlane and a camera).

Decisions shipped first (`docs/spec-decisions.md`), along with meeting presentations (`docs/spec-meeting-presentations.md`). This plan covers the four blocks that remain, in order:

1. Ideas and the loop
2. Spaces and the map
3. Pages with live blocks
4. Connections: Swiftlane first, then one camera vendor

**Status (2026-12-04): all four blocks are built.**
- **Ideas:** built. See `docs/spec-ideas.md`.
- **Spaces:** built. See `docs/spec-spaces.md`.
- **Pages:** built. See `docs/spec-pages.md`.
- **Connections:** built, with Swiftlane and Verkada. Their live read-only checks wait for real credentials ("Open: live checks"). See `docs/spec-connections.md`.

The principle is unchanged. The 1033 features do not become bespoke pages per community. They become reusable blocks that a community switches on through the module toggles (`core/app/composables/useModules.ts`), the nav registry and add-ons. Per-org schema stays off the table (see `plan-bespoke-removal.md`).

## How this plan is run

A **conductor session** runs this plan the way Decisions was run.

- **Spec first.** For each block, the conductor writes `docs/spec-<block>.md` from the codebase as it is: records, who sees what, routes, pages, tests and a numbered build order.
- **Questions go to the operator before any build starts.** Each block lists its questions below. Ask them once the spec is drafted, record the answers in a "Decided" section of the spec, and commit the spec.
- **One fresh session per build step.** Brief each session completely, since a fresh session knows only its brief. Review its commits and report between steps. Re-run `pnpm vitest run` and `pnpm typecheck` at the end of each step.
- **Directus schema and permission changes are prepared with `--dry-run` and applied only with the operator's per-action approval.** That covers collection scripts, `scripts/setup-directus-permissions.ts`, and field drops. After a schema change, run `pnpm generate:types` and add the new collections to `core/shared/export/collections.ts`. The export test fails until every collection is decided there.
- **Standing rules:**
  - commit locally to `main` and never push;
  - never edit `app/components/ui`;
  - every org is test data;
  - Directus reads serialize, so batch them;
  - new collections start at permission level none, with access through `/api/org/...` routes on the app token;
  - files are record files served through the asset proxy.
- **One block at a time.** Finish, review and apply each block before starting the next, unless the operator asks otherwise.

## 1. Ideas and the loop

**What it was.** In 1033 this was a moderated board with categories, and polls alongside it.

**What it becomes.** The front of the community loop:

> Idea → under review → put to a vote (Decision) → approved → Project → Ledger

HOA Connect already has every stage after the idea. Ideas is the missing entry point.

**Scope.**
- A new ideas collection, reusing the existing comments, reactions and moderation queue.
- Categories, and statuses: submitted, under review, put to a vote, approved, declined, done.
- "Put to a vote" creates a draft Decision linked back to its idea.
- "Approved" can start a Project.
- Each status change writes to the Community Ledger.
- Members only, like Decisions. Members are signed in; there is no public page and no emailed links (operator decision for voting, 2026-12-03).

**Questions for the operator.**
- Who can submit an idea: every active member, owners only, or tenants too?
- Should ideas be moderated before they show, or shown at once and reported after?
- Can members support or upvote an idea, and is that by person or by unit?
- Can the submitter stay anonymous to other members, while the board still sees who it is?
- Module key: its own `ideas` toggle, or part of `polls` (Decisions)?

## 2. Spaces and the map

**What it was.** A hard-coded map of 28 parking spots over unit and vehicle data. Members saw their own spot and the board saw all.

**What it becomes.** Spaces: assignable things such as parking spots, storage lockers and bike racks, each linked to a unit.

**Scope.**
- Spaces replace the free-text `parking_spot` on vehicles (`HoaVehicle.parking_spot` today). Plan the migration of existing values.
- Space types, an assignment history and a map.
- **The map** is an uploaded floor plan with spaces pinned on it, or a simple grid of rows and columns. Map images are record files.
- **Privacy carries over from 1033:** a member sees their own unit's spaces, and the board and managers see all.
- **Income:** spaces can carry a fee, which adds rented parking and storage to payment volume through the existing payments module.

**Questions for the operator.**
- Floor plan with pins, a grid, or both, for the first version?
- Should members see which spaces are taken, without who holds them, or only their own?
- Waitlists for spaces that are all taken: now or later?
- Fees in the first version, or a later add-on?
- Which space types come built in?

## 3. Pages with live blocks

**What it becomes.** Instead of bespoke pages per community, the site builder is extended inward.

**Scope.**
- Many pages per org, reusing the landing block model (`block_*` collections, `BlockHero`, `BlockSetting`).
- Each page has a visibility (public, members, owners, board) and a nav slot.
- **Live blocks:** a decision, the ideas board, a document list, a space map, a connection feed.
- Visibility uses the same audience rule as meetings and decisions (`core/shared/audience/reach.ts`), enforced on the server.
- Truly one-off designs stay a Signature-tier service, not code.

**Questions for the operator.**
- Which blocks ship first?
- Can a public page show any live block, or only members' pages? A decision on a public page would leak results.
- Who can edit pages: admin only, or board and managers too?
- How many pages per community, and is a higher limit a plan feature?

## 4. Connections: Swiftlane first, then one camera vendor

**What it was.** A server proxy to Swiftlane and a camera, with credentials hard-coded in source.

**What it becomes.** Connections, organised by category rather than vendor. Nothing like it exists yet: there is no per-org secret storage and no connector pattern.

**Scope.**
- **One record per org and provider.** Credentials are encrypted on the server and never sent to the browser.
- **Adapters implement a category interface.**
  - Access control: events, people, doors.
  - Cameras: a camera list and snapshots.
  - A "Building access" page is written once against the category.
  - Swiftlane is the first adapter.
- **Gated and audited:**
  - a new security capability gates access;
  - every view of an access photo or camera image is logged;
  - data is passed through, not stored.
- **Cameras.** Start with snapshots from a cloud-managed camera vendor, with the vendor's own player for live view. No video relay through serverless functions; a recorder on a public IP does not generalise.
- **The bigger prize is sync.** When a lease ends or a member is removed in HOA Connect, their access is revoked at the door. Design the adapter interface for it from the start, even if it ships second.
- **Income:** each connection is a monthly add-on, checked on the server, because module enforcement is client-only today.

**Questions for the operator.**
- Which camera vendor first?
- Should access sync (revoke at the door) be in the first version or the second?
- Who sees access events and photos: board and managers only, or a dedicated security role?
- How long to keep the view audit?
- Before building, rotate the Swiftlane token and camera login that are hard-coded in the 1033 repo, if that repo is shared anywhere.

## Across all four

- **Module keys and nav entries** for each block. A paid block needs a server-side module check, because module enforcement is client-only today. Build that check once, in the first block that needs it.
- **Income split:**
  - included: ideas, basic pages;
  - add-ons: spaces with fees, each connection;
  - service: Signature pages.

  Confirm with the operator in each spec.
- **Exports:** each new collection gets an entry in the Data Trust export map, with redaction for anything personal in the shareable tier, as votes were.

## Conductor starter

```text
Run docs/plan-community-building-blocks.md as conductor: write the Ideas spec first, bring me its questions, then build it step by step in fresh sessions.
```
