# Spec — Spaces: parking, storage and the map

Origin: the 1033 project's `pages/parking-garage/index.vue` with `components/ParkingGarage.vue`: a hand-built map of 28 parking spots in fixed columns, drawn over the units' `parking_spot` text and their vehicles. A spot opened a panel with its unit, the unit's vehicles (with photos) and its residents. The board saw every spot; a resident saw their own unit's spot with a star and every other spot locked. (It still printed "Unit 4B · 2 vehicles" on every spot, locked or not: a leak this spec does not repeat.)

Builds on `docs/plan-community-building-blocks.md` (block 2), the units and vehicles records (`hoa_units`, `hoa_vehicles`, `core/server/api/hoa/units/records.get.ts`, `core/server/utils/change-requests.ts`), delegation areas (`core/shared/transition/grants.ts`, `core/shared/roles/area-grants.ts`), record files (`core/shared/records/files.ts`) and the PDF rendering the presentation import already does in the browser (`core/app/composables/usePresentationImport.ts`). Written 2026-12-04. Decisions confirmed with the operator 2026-12-04 ("Decided", at the end).

A **space** is something a community assigns to a unit: a parking space, a storage locker, a bike rack slot. It has a label ("P-14"), a type, an optional place on a map, and at most one current assignment to a unit. Assignments keep their history.

Spaces is for signed-in members only, like the rest of the community blocks.

Not in this spec (each is a later spec if wanted): fees for spaces (rented parking and storage through payments); waitlists; members requesting or swapping a space; guest or visitor parking; a live `space_map` slide in presentations and a map block in Pages (block 3); spaces assigned to a person rather than a unit; gate or access integration (block 4).

## What is there today

- `hoa_vehicles.parking_spot` is free text (`record-writes.ts` caps it at 80). It is read by the household read, the unit records read, change requests (a member asks to change a vehicle, an approver approves), the email merge token `{{parking_spot}}`, the member dashboard, the profile page, the admin unit page and the approvals page. Nothing checks it against anything, two vehicles can claim one spot, and a unit with no car has no spot at all.
- `scripts/migrate-1033.ts` wrote 1033's spot numbers into that field.
- Vehicles and pets are read by members straight from Directus (`memberLevel: read_only`, own rows) and written through change requests.

## The records

`scripts/create-spaces-collections.ts` (idempotent, `--dry-run`; the operator approves and runs it, then `pnpm generate:types`). Every collection starts at permission level none: reads and writes go through `/api/org/spaces` routes on the app token.

**`hoa_space_types`**: `organization` (M2O, CASCADE) · `label` (≤ 60, required) · `icon` (lucide name, from a short list) · `sort` · `archived` (boolean) · `date_created`. Seeded on first use with deterministic ids (as idea categories are): Parking space (`square-parking`), Storage locker (`archive`), Bike storage (`bike`). A community adds, renames, reorders and archives its own (Decided 5). A type in use is archived, never deleted.

**`hoa_space_maps`**: `organization` · `title` (≤ 120, "Garage level P1") · `kind` (floor_plan · grid) · `image` (M2O `directus_files`, SET NULL; floor plans; a record file) · `width` · `height` (the stored image's pixels) · `grid_rows` · `grid_columns` (grids; 1–40 each) · `sort` · `date_created` · `date_updated`.

**`hoa_spaces`**:

| Field | Type | Meaning |
|---|---|---|
| `organization` | M2O, required, CASCADE | |
| `type` | M2O `hoa_space_types`, SET NULL | |
| `label` | string ≤ 40, required | Unique per community, case ignored ("P-14", "Locker 7") |
| `map` | M2O `hoa_space_maps`, SET NULL | Null: on no map, still in the list |
| `pin_x` · `pin_y` | decimal 0–1, null | Floor plans: the pin's place as a share of the image, so it survives a resized image |
| `grid_row` · `grid_column` | integer, null | Grids: one space per cell |
| `status` | available · assigned · out_of_service | `assigned` is set by the assignment routes only |
| `current_unit` | M2O `hoa_units`, SET NULL | The current assignment's unit, kept by the routes so a list never reads history |
| `notes` | text ≤ 1 000, null | Board-only ("EV charger", "low clearance") |
| `member_note` | string ≤ 200, null | Shown to the unit it is assigned to ("Fob opens the left gate") |
| `sort` · `date_created` · `date_updated` | | |

**`hoa_space_assignments`** (history): `space` (M2O, CASCADE) · `organization` · `unit` (M2O `hoa_units`, SET NULL) · `unit_number` (frozen, so history reads after a unit is renamed or deleted) · `starts_on` (date, required) · `ends_on` (date, null = current) · `note` · `assigned_by` · `ended_by` (M2O `directus_users`, SET NULL) · `date_created`. At most one row per space with `ends_on` null; the route guarantees it, and a deterministic id per (space, starts_on) stops a double click writing two.

**`hoa_vehicles.space`** (new field): M2O `hoa_spaces`, SET NULL. Which of its unit's spaces the vehicle uses. `parking_spot` stays, read-only, until the step that drops it (below).

## Who may do what

`core/shared/spaces/access.ts` (pure), with the viewer from the role context.

- **Run** (types, maps, spaces, assign, release, history, every unit's spaces and vehicles on them): admin, a board seat, and whoever works the new **`spaces` area** (Decided 6), so an admin can hand parking to a manager or a parking committee without also handing over the directory. It joins `AREAS` with a gate in `core/server/utils/space-access.ts`, `HELPER_AREA_KEYS`, the manager grant settings and `helper-area-copy.ts` ("Assign parking, storage and other spaces, and keep their maps").
- **A member** sees the spaces currently assigned to a unit they currently occupy: as owner (`hoa_member_units` owner link with no end or a later end), or as tenant while their link is current. They see the space's label, type, `member_note`, its map with their spaces highlighted, and which of their unit's vehicles use it. A past occupant sees nothing of the unit's spaces.
- **Other spaces on the map** are **drawn but blank** (Decided 2): a member sees the shape of the map so their own pin makes sense, with no label, status or unit on any other space, and nothing to open. "Taken or free" says little without a waitlist, and it tells a neighbour which flats have a car.
- **History** (`hoa_space_assignments`) is for runners only. A member sees the start date of their unit's current assignment.
- **A pending, inactive or archived membership** sees nothing (403). Another community's space is a 404.

## Assigning

`POST /api/org/spaces/:id/assign` `{ unitId, startsOn?, note? }` (run): refused when the space is out of service or already assigned (release first, or `replace: true` ends the current assignment the day before `startsOn`). Writes the history row, sets `status` assigned and `current_unit`. `POST /:id/release` `{ endsOn?, note? }` ends it, sets `status` available, clears `current_unit`, and clears `space` on any vehicle that pointed at it.

- **A unit may hold any number of spaces.** No limit in this version.
- **Dates:** `startsOn` defaults to today in the community's time zone (`org-timezone.ts`). An assignment is current from the moment it is written, and `starts_on` is its date of record. Backdating is allowed (the board recording an old arrangement); future dating is not, so there is one rule for what "current" means.
- **Notifications** (in the app): the unit's current occupants when a space is assigned to or released from their unit. Never the other units.
- **Ledger: none** (Decided 7). An assignment is an arrangement the board can change any day, not an outcome the community decided, and an owner-visible row "P-14 assigned to 4B" publishes who parks where to every owner. The history table is the record and travels in the export.

## Maps

- **Floor plan** (Decided 1: floor plans and grids both ship): an image the board uploads (JPEG, PNG, WebP, or one page of a PDF rendered in the browser with the presentation import's code, long edge 2400 px), stored as a record file with the new mark `record-space-map` in `records/spaces`, counted toward storage. The board drops pins on it in the map editor (click to place, drag to move, keyboard arrows to nudge, a list beside it to pick the space being placed). Pins are stored as shares of the image.
- **Grid**: rows × columns, one space per cell, empty cells allowed. For a garage that is simply two rows of numbered bays, and for a wall of lockers.
- **Every map has a list view**, which is also the accessible view: the same spaces as a table, sorted by label.
- The asset proxy gains `mayOpenSpaceMapFile`: file → map → the caller runs spaces, or is a current occupant of a unit with a space on that map. A map image no map names is served to no one.
- A space may be on no map. A community with no map at all still has the list.

## Vehicles move to spaces

- **The vehicle form** (member change request and admin unit page) offers the unit's current spaces in a select instead of the free-text field; "None" is allowed.
- **Reads** that showed `parking_spot` show the space's label (`space.label`), falling back to `parking_spot` until the drop: household read, unit records read, change-request diffs, the approvals page, member dashboard, profile, admin unit page.
- **Email merge**: `{{parking_spot}}` keeps its name (templates already use it) and reads the space's label.
- **Migration** (`scripts/migrate-parking-spots.ts`, idempotent, `--dry-run`): for each community, each distinct non-empty `parking_spot` (trimmed, case ignored) becomes a Parking space with that label if none exists. If every vehicle naming it belongs to one unit, the space is assigned to that unit (history row with `starts_on` = the earliest vehicle's `start_date` or its `date_created`, note "From the vehicle records") and the vehicles get `space`. If vehicles of two units name the same spot, the space is created unassigned and the dry run lists the conflict for the board. Every org is test data, so the script runs once on the instance; it is kept for 1033-style imports.
- **The drop** of `hoa_vehicles.parking_spot` is the last step, after the operator approves it, as `hoa_polls.options` was dropped.

## Routes

All under `/api/org/spaces`, session required, `orgId` or `slug`, reads batched with the role context.

| Route | Who | Does |
|---|---|---|
| `GET /` | member / run | Member: their units' current spaces, with map ids and their vehicles. Run: every space with type, map, status, current unit number, vehicle count; filters `type`, `map`, `status`, `unit`, `q` |
| `GET /:id` | run (member: own) | One space; for runners its history and vehicles |
| `POST /` · `PATCH /:id` · `DELETE /:id` | run | Create, edit (label, type, map, pin or cell, status out_of_service, notes); delete only with no history, otherwise mark out of service |
| `POST /bulk` | run | Create many: a pattern ("P-1 … P-28") or pasted labels, one type and map; like the units bulk-add sheet |
| `POST /:id/assign` · `POST /:id/release` | run | As above |
| `GET /types` · `POST /types` · `PATCH /types/:id` · `PUT /types/order` · `DELETE /types/:id` | see / run | As idea categories: seeded on first read, archive when in use |
| `GET /maps` · `GET /maps/:id` | member / run | Member: only maps holding one of their spaces, with their pins and the blank shapes of the others (Decided 2). Run: everything |
| `POST /maps` · `PATCH /maps/:id` · `DELETE /maps/:id` · `POST /maps/:id/image` | run | Delete leaves its spaces on no map; image as a record file |
| `PUT /maps/:id/pins` | run | Every pin or cell on the map at once, so the editor saves one request |

Vehicle writes (change requests and the admin unit page) accept `space` (a space currently assigned to the vehicle's unit, or null).

## Pages

No file under `app/components/ui` changes.

- **Member: "My spaces"** (`/[slug]/spaces`, nav "Spaces", module key `spaces`): each of the unit's spaces as a card (label, type icon, member note, since when, vehicles on it), and the map with the member's pins highlighted. A member with more than one unit sees them grouped by unit. Empty state: "Your unit has no parking or storage space on record. Ask the board if you think it should."
- **Member dashboard**: a small "Your spaces" line when the unit has any (replacing the vehicle's free-text spot).
- **Run: Spaces** (`/[slug]/admin/spaces` and `/[slug]/manage/spaces`): a table of every space (label, type, map, status, unit, vehicles) with filters and search; Assign (unit picker, start date, note) and Release from a row; "Add spaces" sheet (single or pattern); a space's sheet with its history. Tabs or a segmented control for **Spaces**, **Maps** and **Types**.
- **Map editor**: upload a plan (image or a PDF page) or define a grid; place pins by clicking, drag to move, arrow keys to nudge; the unplaced spaces listed beside it; Save writes all pins at once. Zoom and pan for a large plan. Works at phone width for viewing, and the editor asks for a wider screen to place pins.
- **Admin unit page**: a "Spaces" section listing the unit's current spaces with Assign and Release, and the vehicle form's space select.
- **Module toggle** `spaces` in the Records group ("Spaces: parking, storage and other spaces assigned to units, with maps"). Nav: member entry `spaces`, admin and manager entries, as Ideas registered them.

## Exports

`core/shared/export/collections.ts`, all `BOTH`: `hoa_space_types`, `hoa_space_maps`, `hoa_spaces` (redact `notes` in the shareable copy: the board's notes), `hoa_space_assignments` (redact `assigned_by`, `ended_by`). `hoa_vehicles` already exports. The map images are record files and go with the files export as other record files do.

## Tests

- `tests/shared/space-access.test.ts`: run, member (owner, tenant, ended tenancy, past owner), what a member sees of other spaces under the chosen rule, pending and inactive.
- `tests/shared/space-assignments.test.ts`: one current per space, replace, backdating, no future dating, release clears vehicles.
- `tests/shared/space-migration.test.ts`: the parking-spot plan: new spaces, case and whitespace, one unit vs a conflict, idempotent rerun.
- `tests/server/spaces-routes.test.ts`: 401/403/404; member reads only their units' spaces and only their maps; nothing about other units in any member answer (labels, units, statuses, counts); runner reads; create, bulk, edit, delete vs out of service; types; maps and pins.
- `tests/server/space-assign-route.test.ts`: assign, refuse when taken, replace, release, notifications to the unit's occupants only, double click.
- `tests/server/space-files.test.ts`: the map image through the asset proxy.
- `tests/server/vehicle-space.test.ts`: a vehicle may only point at its unit's current space; reads show the label; email merge token.
- `tests/shared/export-collections.test.ts`: passes once the map is added.

## Build order

1. **Schema and pure rules.** Collections script (dry run; the operator approves the run), types, export entries; `core/shared/spaces/{records,access,assignments,types,migration}.ts` with tests; the record-file mark; the `spaces` area with its gate and copy.
2. **Routes.** Types, spaces (with bulk), assign and release with history and notifications, maps with image upload and pins, the asset proxy rule.
3. **Vehicles.** `hoa_vehicles.space` in the schema script's second part (operator approves), vehicle writes and every read listed above, email merge, the migration script (dry run, then the operator approves the run).
4. **Pages.** Member page and dashboard line, the run pages with the map editor, the unit page section and vehicle select, module toggle and nav.
5. **Seed and review.** Demo seed (a garage plan with ~20 pins, a locker grid, assignments across units, two vehicles on spaces); browser walk as owner, tenant, admin and a `spaces` helper; full suite and typecheck.
6. **Drop `parking_spot`.** Remove the fallbacks, then the operator approves dropping the field; `pnpm generate:types`.

## Decided (2026-12-04)

1. **Floor plans and grids both ship**, each with the list view.
2. **A member sees other spaces as blank shapes**: drawn on the map, with no label, status or unit, and nothing to open.
3. **Waitlists come later**, in their own spec, with members requesting a space.
4. **Fees come later, as a paid add-on.** That spec builds the server-side module check.
5. **Three default types, editable per community**: Parking space, Storage locker, Bike storage, seeded on first use; add, rename, reorder, archive.
6. **A new `spaces` area**, grantable to a manager, helper or committee on its own.
7. **No ledger rows** for assigning or releasing. The assignment history is the record, and it is exported.
8. **Tenants see their unit's spaces while their tenancy is current**; owners see their units' spaces whether or not they live there.

Applied 2026-12-04: `pnpm create:spaces` created the four collections at permission level none; `pnpm generate:types` matched the hand-written types; the permissions audit reports nothing to change.
Applied 2026-12-04: `hoa_vehicles.space` added (`pnpm create:spaces`), types regenerated (matched), and `pnpm migrate:parking-spots` moved 1033 Lenox's spots: 18 Parking spaces, 18 assignments, 26 vehicle links, 1 vehicle with no unit skipped; a rerun writes nothing.

## Built (step 5, 2026-12-04)

Where the build differs from the text above:

- **Board seats run Spaces.** Any board seat (the `money:read` stand-in the Board Room uses) gets a `spaces-board` dock entry for `/manage/spaces`. The run pages moved from the manager gate to the nav gate, so a board seat, a `spaces` helper and an admin all reach them, with one dock slot each.
- **The demo seed stores the garage plan over REST**, as the upload route does (file, mark, Records › Spaces folder, storage count), not by calling `storeSpaceMapImage`. The seed runs under tsx as well as Nitro. It keeps a stored plan that is still right, and rerunning it removes whatever is not in the demo, the walk's extra map and its file included.
- **The demo purge covers both demo communities** (`purgeDemoContent`), not only `demo`.
- **The space sheet offers Delete only when a space was never assigned.** Before, it offered Delete and the server refused it.
- **A pin clash cannot be made in the editor**, because it ignores a click on a taken cell. The server's 409 with labels, and the editor's alert, show only for a stale or hand-made request.

## Built (step 6, 2026-12-04)

- Nothing in the app reads or writes `hoa_vehicles.parking_spot`. The unit records routes refuse it with "Spaces replaced parking spots", a change request drops it, and `{{parking_spot}}` keeps its name and reads the space's label (empty when the vehicle is on no space of its unit).
- `scripts/migrate-parking-spots.ts` now reads an import file (`--from=<csv|json> --org=<id|slug>`, columns `vehicle`, `spot`); `scripts/migrate-1033.ts` writes that file instead of the field.
- The field was dropped with the operator's approval (`pnpm drop:vehicle-parking-spot --force`): one orphaned 1033 Lenox vehicle with no unit (Audi, spot "1", a space that already exists) lost its text. `pnpm generate:types` removed `parking_spot` from `HoaVehicle`; typecheck passes.
