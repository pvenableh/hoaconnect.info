# Spec — Connections: marking a door event and keeping its photo

Builds on `docs/spec-connections.md` (the Connections block, built 2026-12-04). Read that first: this spec changes one of its rules on purpose. Written 2026-12-05. A plan only: nothing is built, and no collection exists yet.

The operator asked: "should we allow an admin to save or mark an event?" The answer here is yes, as a **deliberate record**, in two separate steps:

- **Mark for follow-up.** A person who may see door activity marks one event with a note. HOA Connect stores a small, fixed copy of what the event said, who marked it and whether the follow-up is open or resolved.
- **Keep photo.** A second, explicit step copies that event's photo into the community's private storage, with a stated reason and a time limit.

Nothing else changes: the feed, the people and door lists, camera snapshots and every unmarked photo stay pass-through.

Not in this spec (each is a later spec if wanted): an incidents or case collection; marking a camera snapshot; emailing or notifying anyone about a mark; downloading a kept photo; marks shown to residents; marking in bulk; matching faces or people across events.

## What changes from spec-connections.md

"Pass-through, not stored" said answers are never written anywhere. After this spec, that stays true for everything a person only **looks at**. A mark stores a few fields of one event, and a kept photo stores one image, only when a person chooses to, gives a reason, and is logged doing it. The Connections header line ("It stores the credentials (encrypted) and a log of who looked, never the data") gains: "and, when someone marks an event, a short record of that event".

## What is there today

- **No single-event read.** Swiftlane has no `event-feed/<id>/`. The photo route finds an event again by reading up to 4 pages of 100 from `near`, where the event's page started (`photo.get.ts`).
- **Photo URLs expire 24 hours** after the feed answers. A re-read of the feed gives a fresh URL, so a photo can be kept as long as the event can still be found in the feed, not only within 24 hours.
- **A private-file pattern exists** (`core/server/utils/private-uploads.ts`, `core/shared/records/files.ts`). A record's file goes into the community's **Records** folder for its kind, with a `record-` mark in its description. The mark keeps it out of the public file rule (`scripts/lib/public-files.ts`, checked by `pnpm audit:public-policy`), stops members changing it, and makes the asset proxy ask the record's own rule. Meeting images, page images and idea photos already use it.
- **The asset proxy fails closed** (`core/server/api/directus/assets/[id].get.ts`, `file-owner.ts`): a marked file that no rule claims is refused.
- **The files export walks every folder** under the community's root (`scripts/data-export-worker.ts`, `collectFiles`), in both tiers, when "include files" is ticked. It does not look at marks.
- **The Records folder** is shown in the library to admins only (`core/server/api/org/storage/list.post.ts`).
- **No incidents collection exists.** Nothing in `core/shared` or `core/server` records an incident. "Tied to an incident" needs its own small rule here (a **hold**, below).
- **Units from Swiftlane.** A Swiftlane user carries no unit; the adapter reads it from tenants' `display_name` ("12: Name"). Since 2026-12-05 each person and entry is matched to an HOA unit and member at read time ("Units and members" in `docs/spec-connections.md`), so a mark can be offered the match to confirm.

## The records

A new script, `scripts/create-connection-marks-collection.ts` (idempotent, `--dry-run`; the operator approves the run, then `pnpm generate:types`). The collection starts at permission level none: every read and write is a route on the app token, as for the other two.

**`hoa_connection_marks`**: one row per marked event.

| Field | Type | Meaning |
|---|---|---|
| `organization` | M2O, required, CASCADE | |
| `connection` | M2O `hoa_connections`, SET NULL | The connection it was read from. SET NULL so a deleted or swept connection does not take the community's marks with it |
| `provider` | swiftlane · demo | Kept beside `connection` so the mark still says where it came from after SET NULL |
| `event_id` | string ≤ 120, required | The provider's event id (`id_str`). Unique with `organization` and `provider` |
| `event_at` | timestamp, required | When the event happened |
| `door` | string ≤ 120 | The door's name as shown |
| `door_id` | string ≤ 120, null | |
| `person_name` | string ≤ 120, null | The name as shown at the time. Null for motion and exit-button rows |
| `person_ref` | string ≤ 120, null | The provider's person id. Needed to find every mark of one person on request |
| `method` | string ≤ 40 | face, pin, mobile, remote, exit, visitor, motion |
| `result` | granted · denied · motion | |
| `unit` | M2O `hoa_units`, SET NULL, null | See "Linking" |
| `member` | M2O `hoa_members`, SET NULL, null | See "Linking" |
| `note` | text ≤ 2000, required | Why it was marked. Required: a mark without a reason is not a follow-up |
| `status` | open · resolved | Default open |
| `resolution` | text ≤ 1000, null | What was done. Asked for, not required, on resolve |
| `resolved_by` · `resolved_at` | M2O `directus_users` SET NULL · timestamp | |
| `photo` | M2O `directus_files`, SET NULL, null | The kept photo. Never set except by the keep route |
| `photo_reason` | string ≤ 300, null | Required when `photo` is set |
| `photo_kept_by` · `photo_kept_at` | M2O `directus_users` SET NULL · timestamp | |
| `photo_until` | timestamp, null | When the sweep deletes the photo |
| `hold` | boolean, default false | Keeps the photo past 90 days (an incident, an insurance claim, a police request) |
| `hold_reason` · `hold_until` | string ≤ 300 · timestamp, null | Required with `hold`. `hold_until` at most 1 year ahead, renewable |
| `marked_by` | M2O `directus_users`, SET NULL | Who marked it. A plain M2O, so the app token's create keeps it (as `user` on the view log) |
| `date_created` · `user_updated` · `date_updated` | | `user_updated` set in a second write (app-token writes are authored as the token's user) |

**Where the event fields come from.** The server, never the browser. Create takes `eventId` and `near`; the route reads the event again from the provider (a new adapter method, below) and stores what the provider says. A page cannot write a door, time or name the feed never gave.

**The kept photo** follows the private-file pattern exactly:

- A new mark, `record-access-photo`, in `RECORD_FILE_MARKS` (key `accessPhoto`), and a new Records subfolder, `records/access-photos` ("Door photos"), in `STORAGE_TREE` and `RECORD_FOLDER_KEYS`.
- Stored by `storeRecordUpload` (JPEG or PNG by its first bytes, at most 5 MB, counted against the community's storage), with `uploaded_by` set to the person who kept it.
- The public file rule already leaves out every `record-` file. The step that adds the mark runs `pnpm audit:public-policy` to prove it.
- **Opened only through its mark's route,** which logs the view. The asset proxy refuses `record-access-photo` outright, with 403 and a pointer to Building access, the way it refuses support attachments. A rule branch that allowed it would serve the photo unlogged.
- **The library never lists it.** `list.post.ts` hides `records/access-photos` from everyone, admins included, because opening a file there would not be logged. The file routes already refuse to change or delete a `record-` file (`RECORD_FILE_ELSEWHERE` names door photos too).
- `file-owner.ts` gains `{ collection: "hoa_connection_marks", field: "photo" }` so the file still resolves to its community (storage counting, the export's containment rule).
- Deleting a photo deletes the Directus file first, then clears the mark's photo fields. A mark deleted with a photo deletes the file in the same route. No orphan file is left.

**New adapter method.** `findEvent(id, hint?: { near })` → `AccessEvent | null` in `AccessControlAdapter`, by the same bounded search `eventPhoto` uses. The demo adapter answers from its sample data. `eventPhoto` is unchanged.

## Who

`core/shared/connections/access.ts` gains four pure rules, all needing an **active** membership, like the existing two.

| Action | Who | Rule |
|---|---|---|
| See marks (list, open one) | admin, `security` area | `canSeeConnectionData` |
| Mark an event, edit its note, resolve, reopen | admin, `security` area | `canSeeConnectionData` |
| Keep a photo | admin, `security` area | `canKeepAccessPhoto` (same people; a reason is required) |
| Open a kept photo | admin, `security` area | `canSeeConnectionData`; every open is logged |
| Delete a kept photo | admin, or the person who kept it | `canDeleteAccessPhoto` |
| Put a photo on hold, renew or lift it | admin only | `canHoldAccessPhoto` |
| Delete a mark | admin only | `canDeleteAccessMark` |
| Change a mark's unit or member link | admin, `security` area | `canSeeConnectionData` |

A board seat alone sees no marks. **Members see nothing**, including whether any mark exists: every route answers them the same plain 404 as the other Building access routes.

## Audit

**Recommended: new `kind` values on `hoa_connection_views`,** not a separate log.

- One place already holds "who looked at whose movements". The admin audit tab, its filters, its CSV and its two-year sweep work unchanged.
- A second log would split one question ("who touched this event?") across two screens and two exports.
- The cost: the table's name says "views". Its `kind` already means "what was done", and Setup calls it the audit, so the name is only internal.

New kinds (`CONNECTION_VIEW_KINDS`, `VIEW_KIND_CATEGORY` all `access_control`, `VIEW_KIND_LABELS`, and the field's choices in Directus):

| Kind | Label | Subject |
|---|---|---|
| `mark_list` | Marked entries | null |
| `mark_create` | Marked an entry | event id |
| `mark_update` | Changed a mark (note, status, link) | event id |
| `mark_delete` | Deleted a mark | event id |
| `photo_keep` | Kept an entry photo | event id |
| `photo_view` | Opened a kept photo | event id |
| `photo_hold` | Held, renewed or released a kept photo | event id |
| `photo_delete` | Deleted a kept photo | event id |
| `photo_expired` | Kept photo removed by the nightly sweep | event id, `user` null |

The subject stays the event id, so the audit links a mark to the photo views that came before it. As today, the row is written **before** the route answers, and a failed write fails the request. A write route writes its row after its change succeeds and before it answers; if the log write fails, the route answers 503 and says the change was made but not logged (the change is not rolled back: a half-undone delete is worse). `logConnectionView` gains a system form with `user` null, only for the sweep.

## Retention

Numbers in `core/shared/connections/records.ts`, cut-offs as pure functions taking `now`, removed by the nightly `connections-sweep` (`core/server/connections/sweep.ts`), which gains two tasks.

| What | Kept | Then |
|---|---|---|
| Kept photo, no hold | **90 days** from when it was kept (`photo_until`) | File deleted, photo fields cleared, `photo_expired` logged. The mark stays |
| Kept photo, on hold | Until `hold_until` (at most 1 year from each renewal) | As above when the hold ends unrenewed |
| Resolved mark | **2 years** after `resolved_at` | Row deleted (its photo with it, if any is left) |
| Open mark | **2 years** after `date_created` | Row deleted, as above. A mark open that long is not a follow-up any more |
| Audit rows about marks | 2 years, like every view row | Unchanged sweep |

Seven days before a kept photo or a hold runs out, the mark shows "Photo removed on 4 Mar" on the Marked tab. No email (none in this spec).

Resolving a mark offers "Delete the kept photo now", checked by default when there is no hold. The minimum is kept unless someone says why.

The sweep deletes files one by one through Directus (`deleteFiles` by id, in the existing chunks), then the rows. A dry run counts both.

## Add-on and module

Marks are the community's own records, so reading and tidying them never depends on paying for the provider read:

- **Every marks route** checks who (404), then the `security` module (404 `module_off`).
- **Create and keep photo** also check the `connection_access` add-on (402) and need a connection that is not paused, because they read the provider.
- **List, open, edit, resolve, open a kept photo, hold, delete** do not check the add-on, matching the spec's note that an admin can always see, pause, remove and read the log.

## Routes

All under `/api/org/security/access/marks`, session required, `orgId` or `slug`, reads batched with the role context (`readConnectionsAs`). Errors as today: 502 `provider_*` with no provider body; 503 `view_not_logged`.

| Route | Who | Add-on | Does | Logs |
|---|---|---|---|---|
| `GET /marks` | see | no | Paged, newest event first. Filters `status`, `door`, `result`, `from`, `to`, `unit`, `person_ref` | `mark_list` |
| `POST /marks` | see | yes | `{ eventId, near, note }`. Reads the event with `findEvent`; 404 `event_not_found` when it can't be found; 409 `already_marked` with the existing mark's id | `mark_create` |
| `PATCH /marks/:id` | see (unit, member, note, status); admin (hold) | no | Note, status with `resolution`, unit and member link, hold with reason and date. Resolve may carry `deletePhoto: true` | `mark_update`, `photo_hold`, `photo_delete` as they apply |
| `DELETE /marks/:id` | admin | no | Deletes the kept photo's file, then the row | `mark_delete` (and `photo_delete` if a photo went) |
| `POST /marks/:id/photo` | see | yes | `{ reason, near }`. Fetches the photo with `eventPhoto(event_id, { near })`, stores it, sets `photo_until` to 90 days. 404 `no_photo`; 409 `photo_kept` if one is kept already | `photo_keep` |
| `GET /marks/:id/photo` | see | no | Streams the file with `streamDirectusFile`, transforms off, `Cache-Control: private, no-store`, `Content-Disposition: inline`, `X-Content-Type-Options: nosniff` | `photo_view` |
| `DELETE /marks/:id/photo` | admin or keeper | no | Deletes the file, clears the photo fields | `photo_delete` |

`GET /security/access/events` gains `mark: { id, status, hasPhoto } | null` on each event, read in the same role-context batch (one filter on `event_id _in` the page's ids). One more spec in the batch, not one more read per row: Directus reads queue.

`core/server/connections/access-routes.ts` gains `readMarksAs(event, { addon })`: who, module, and the add-on only when asked. The mark routes use it in place of `readAccessAs`.

## Pages

No file under `app/components/ui` changes. New pieces are project components in `app/components/connections/`.

- **Activity** (`AccessActivity.vue`): each row gets a **Mark** button (a flag, with a label for screen readers). It opens `ConnectionsMarkSheet`: the event's facts, a **Note** field (required), and "Marking keeps a short record of this entry. It's logged." A marked row shows a **Marked** badge (or **Resolved**), and opens its mark instead.
- **Marked** tab, beside Activity, People, Doors and Cameras in `BuildingAccessPage.vue`, with an Open and Resolved filter (Open by default). Each mark shows time, door, name as shown, result, the note's first line, who marked it, and a photo badge with its removal date.
- **A mark's sheet**: the facts as recorded ("as shown on 5 Dec 2026"), note, status, resolution, unit and member link, and its history from the audit (marked, photo kept, opened, resolved).
- **Keep photo**: a button on the mark's sheet when the event has a photo. A confirm dialog asks for the **reason** (required) and says: "This copies the photo into your community's private records for 90 days. Every opening is logged. You can delete it sooner."
- **A kept photo**: shown on the sheet on request (a **Show photo** button, never on load), with "Kept by Dana on 5 Dec for: tailgating. Removed 5 Mar 2027. Opening it is logged." Admins see **Hold** and **Delete photo**; the keeper sees **Delete photo**.
- **Setup › Connections, Audit tab**: the new kinds in its kind filter. No other change.

## Linking

**Recommended: store `unit` and `member` ids, but only when someone confirms them.**

- When the read-time unit matching lands, the mark sheet offers its match ("Unit 12, matched by name") with **Link** and **Not this unit**. Nothing is linked without a click.
- Why store them: a follow-up is usually about a unit ("whose guest tailgated?"), the Marked tab filters by unit, and a resident's request to delete their data can find every mark tied to them.
- Why only on confirmation: a wrong name match stored on a security record wrongly ties a resident to an event. A read-time guess can be wrong without harm; a stored one can't.
- `person_ref` is stored either way, so a person's marks can be found without a link.
- Both SET NULL: a unit or member deleted later leaves the mark, with the name as shown.

Until the matching lands, the sheet offers a plain unit picker for admins and the `security` area.

## Exports

`core/shared/export/collections.ts`: `direct("hoa_connection_marks", "Building access marked entries", FULL_ONLY)`. The shareable copy for an incoming manager does not carry which resident was followed up about, as with the view log.

**Kept photos are left out of every files export,** both tiers. `collectFiles` skips files whose description is `record-access-photo`. Why: an export is a copy no log sees and no sweep reaches, and these are images of residents and visitors kept for a short, stated purpose. The full tier keeps the mark's `photo_reason` and dates, so the archive says a photo existed. (Open decision 6.)

## Ledger

None. A mark is operational follow-up, not a community decision. The audit is in `hoa_connection_views`.

## Privacy and law

Not legal advice. Plain design consequences:

- **Kept photos are images of faces**, of residents, guests and passers-by, taken by a face-recognition system. Some places regulate such images strictly; HOA Connect cannot know which law applies to each community. So the design keeps the minimum, by default:
  - nothing is stored unless a person chooses to, one event at a time;
  - a photo needs its own second step and a written reason;
  - 90 days by default, a hold only with a reason and at most a year at a time;
  - no face matching, no derived data, no profile photo (`user_profile_photo_path` stays unread);
  - no download, no email, no link that works outside Building access, no export.
- **Every touch is logged,** including opening a kept photo, and the log is kept two years.
- **Delete on request.** An admin can find a person's marks by `person_ref`, name, or linked unit or member, and delete the photo or the whole mark, logged. That is the whole flow in this version; a resident cannot ask through the app.
- **Tell the community.** Setup › Connections gains one line for admins: "If you keep door photos, tell residents in your rules or a notice: what you keep, why and for how long." HOA Connect does not write that notice.
- **Visitors and motion rows** can be marked and their photos kept like any other. The reason field matters most there: these people never agreed to anything with the community.

## Tests

- `tests/shared/connection-access.test.ts`: the four new rules for admin, `security` helper, keeper versus another helper, board seat without the area, member, pending.
- `tests/shared/connection-records.test.ts`: the new kinds, labels and categories; the photo, hold, resolved and open cut-offs; field limits.
- `tests/server/connection-marks-routes.test.ts` (demo adapter): create reads the event from the provider and ignores browser-sent fields; 409 on a second mark; 404 `event_not_found`; every route logs exactly one row (or the stated rows) before answering; a failed log write answers 503; add-on checked on create and keep only; module off 404; members 404 everywhere; admin-only delete and hold; the keeper may delete their photo, another helper may not.
- `tests/server/connection-marks-photo.test.ts`: keep stores a `record-access-photo` file in Records › Door photos with `uploaded_by`; refuses a non-image; counts storage; the photo route's headers; delete removes the file before the fields; a mark delete leaves no file.
- `tests/server/assets-proxy.test.ts` (existing): a `record-access-photo` file answers 403 to everyone, an admin included.
- `tests/server/storage-list.test.ts` (existing or new): the Door photos folder is hidden from an admin's library.
- `tests/server/connections-sweep.test.ts` (existing): expired photos deleted with `photo_expired` logged and the mark kept; a hold keeps the photo until `hold_until`; resolved and open marks removed at 2 years with their files; dry run counts and deletes nothing.
- `tests/server/swiftlane-adapter.test.ts`: `findEvent` from `near`, across pages, null when not found.
- `tests/scripts/data-export-files.test.ts`: `collectFiles` skips `record-access-photo` in both tiers.
- `tests/shared/export-collections.test.ts`: passes with the new entry.

## Build order

1. **Pure rules and schema.** Kinds, labels, limits and cut-offs in `records.ts`; the four rules in `access.ts`; `accessPhoto` mark and `records/access-photos` folder; the collection script (dry run; the operator approves the run, then the kinds' choices are added to `hoa_connection_views.kind`), types, export entry, `file-owner.ts` entry.
2. **Private photo plumbing.** Asset proxy refusal; library hides the folder; `collectFiles` skip; `pnpm audit:public-policy` on the instance.
3. **Adapter.** `findEvent` on the interface, Swiftlane and demo, with fixture tests.
4. **Routes.** `readMarksAs`; list, create, update, delete; photo keep, read, delete; `mark` on the events list; the audit kinds.
5. **Sweep.** The photo and mark tasks, dry run first.
6. **Pages.** Mark button and sheet on Activity; the Marked tab; keep, show, hold and delete photo; the Setup line and audit filter.
7. **Seed and review.** Two demo marks on Harborview Lofts (one open with a kept sample photo, one resolved), put back by `pnpm seed:demo` and `/api/demo/reset`. A browser walk as admin, `security` helper, a second helper (cannot delete the first's photo), board member without the area and member, in dark and light. Full suite and typecheck once at the end.

## Open decisions for the operator

1. **Who may keep a photo?** Recommended: admins and the `security` area, with a required reason. The alternative is admins only, which is stricter but leaves the person on duty unable to save evidence before it rolls out of the feed.
2. **How long is a kept photo kept?** Recommended: 90 days, a hold of at most 1 year at a time, by an admin with a reason.
3. **How long are marks kept?** Recommended: 2 years after resolving, and 2 years after marking for one never resolved.
4. **Does resolving delete the photo?** Recommended: offered, checked by default when there is no hold.
5. **Store unit and member links?** Recommended: yes, only when someone confirms the match; `person_ref` always.
6. **Kept photos in exports?** Recommended: never, in either tier; the full tier carries the mark and says a photo existed. The alternative is the full tier only, with the board told it is an unlogged copy.
7. **One audit log or two?** Recommended: new kinds on `hoa_connection_views`.
8. **Download a kept photo?** Recommended: not in this version. If police or an insurer asks, an admin views it in Building access; a logged download can follow as its own small spec.
9. **Can visitors' and motion events be marked and their photos kept?** Recommended: yes, the same rules, since tailgating and unknown visitors are the main reason to mark.
10. **Delete a mark: admin only?** Recommended: yes. Helpers resolve; only an admin removes a record.
