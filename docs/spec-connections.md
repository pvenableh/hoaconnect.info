# Spec — Connections: building access (Swiftlane) and cameras

Origin: the 1033 project's `server/api/swiftlane/{events,users,tenants}.get.js` and `server/api/camera/*.get.js`, with `components/Security/CameraGrid.vue` and `CameraFeed.vue`. Each Swiftlane route carried a long-lived API token in its source, sent as the `api-token` header to `https://admin.swiftlane.com/api/v1/` (`event-feed`, `users`, `tenants`). The camera route fetched a JPEG snapshot from a Hikvision recorder on a public IP (`/ISAPI/Streaming/channels/101/picture`) with a username and password written in the source. Nothing checked who asked, and nothing was logged.

Builds on `docs/plan-community-building-blocks.md` (block 4), delegation areas (`core/shared/transition/grants.ts`, `core/shared/roles/area-grants.ts`), paid add-ons (`core/shared/billing/addons.ts`, `core/server/api/org/storage/addon.post.ts`, `core/server/utils/storage-enforcement.ts`), the module toggles (`core/app/composables/useModules.ts`) and the Data Trust export map (`core/shared/export/collections.ts`). Written 2026-12-04. Decisions confirmed with the operator 2026-12-04 ("Decided", at the end).

A **connection** links one community to one outside system it already pays for: a door-access system or a camera system. HOA Connect reads from it on request and shows the result to the people allowed to see it. It stores the credentials (encrypted) and a log of who looked, never the data.

Not in this spec (each is a later spec if wanted): access sync (Decided 2 says when); unlocking a door from HOA Connect; visitor passes; video relay or recording; a camera or access block on Pages (block 3); intercom; residents seeing their own entries.

## Before anything is built

**The 1033 credentials.** The 1033 repository holds two Swiftlane API tokens (valid until 2075) and a camera login, in source, for a recorder on a public IP. The operator confirmed (Decided 6) that repository was never shared, so they are not rotated now. They are never copied into HOA Connect: a token goes in only through Setup › Connections, never into a file, a fixture or a test.

## What is there today

- **No secret storage.** Nothing in HOA Connect encrypts a value at rest. Credentials today live only in the deploy's environment (Stripe, SendGrid, Directus), one set for the whole platform.
- **No connector pattern** and no outside system read per community.
- **Module toggles are enforced only in the client.** `hoa_organizations.modules` hides nav entries; no route checks it, except where a block checked its own (Pages' public read).
- **Paid add-ons exist for storage only.** `active_addons` on the organization, a Stripe price per add-on and interval, toggled by `POST /api/org/storage/addon`, reconciled by the Stripe webhook, and enforced on the server by `storage-enforcement.ts`.
- **The activity log is client-written** (`hoa_activity`, `core/shared/activity/events.ts`: page views, downloads). It is no audit: the browser decides what to send.

## The records

`scripts/create-connections-collections.ts` (idempotent, `--dry-run`; the operator approves the run, then `pnpm generate:types`). Both collections start at permission level none: every read and write is a route on the app token.

**`hoa_connections`**: one row per community and provider.

| Field | Type | Meaning |
|---|---|---|
| `organization` | M2O, required, CASCADE | |
| `category` | access_control · cameras | What the page reads it as |
| `provider` | swiftlane · verkada · demo | The adapter. Unique per community with `organization` |
| `label` | string ≤ 80 | "Front entrance", shown to admins |
| `status` | active · paused · failing | `failing` is set when a read fails for an auth reason; an admin fixes the credentials |
| `secret` | text, required | The credentials as encrypted JSON (below). Never read by any route that answers a browser |
| `secret_hint` | string ≤ 12 | Last four characters of the token, so an admin can tell which one is saved |
| `key_version` | integer | Which encryption key sealed `secret` |
| `settings` | JSON, null | Non-secret choices: which doors or cameras to show, a site id |
| `last_ok_at` · `last_error` | timestamp · string ≤ 300 | From the last read or test |
| `user_created` · `date_created` · `user_updated` · `date_updated` | | Author set in a second write (app-token creates are authored as the token's user) |

**`hoa_connection_views`**: the audit, append-only.

| Field | Type | Meaning |
|---|---|---|
| `organization` | M2O, required, CASCADE | |
| `connection` | M2O `hoa_connections`, SET NULL | |
| `user` | M2O `directus_users`, SET NULL | Who looked |
| `kind` | event_list · event_photo · people_list · door_list · camera_list · camera_snapshot · camera_live | What they opened |
| `subject` | string ≤ 120, null | The provider's event or camera id |
| `date_created` | timestamp | |

One row per request that returns access or camera data, written by the route before it answers (a failed write fails the request: no unlogged view). Rows older than two years (Decided 4) are removed by the existing nightly cron's new task.

**Encryption** (`core/server/utils/connection-secrets.ts`): AES-256-GCM with a random 12-byte IV per seal, the key from `CONNECTIONS_SECRET_KEY` (32 bytes, base64) in the runtime config, never in a file. `key_version` lets a second key (`CONNECTIONS_SECRET_KEY_PREVIOUS`) open old rows while a rotation script reseals them. Sealed values are only opened inside an adapter call. The operator creates the key in each environment before step 2 runs against the instance.

## Adapters

`core/server/connections/` holds one adapter per provider, each implementing its category's interface (`core/shared/connections/categories.ts`, types only):

- **Access control:** `listEvents({ cursor, perPage, since? })` → `{ events: AccessEvent[], next }` where an `AccessEvent` is `{ id, at, door, person: { id, name } | null, method, result: granted | denied, hasPhoto }`; `eventPhoto(id)` → image bytes and type; `listPeople({ cursor })` → `{ id, name, email?, unit?, active }[]`; `listDoors()` → `{ id, name }[]`; `test()`.
- **Cameras:** `listCameras()` → `{ id, name, online }[]`; `snapshot(id)` → image bytes and type; `liveUrl(id)` → the vendor's own player URL, short-lived where the vendor supports it; `test()`.
- **Sync** (designed now, built when Decided 2 says): `findPerson({ email, name })`, `suspendPerson(id)`, `restorePerson(id)`. The interface is in the types file from step 1 so the adapters' shapes do not change later.

**Swiftlane** (`swiftlane.ts`): base `https://admin.swiftlane.com/api/v1/`, `api-token` header. Step 2 starts by probing the documented endpoints read-only with the operator's new token (event feed, users, tenants, doors or access points, and how a photo is reached from an event) and records the real answer shapes, with personal data removed, as test fixtures. Every read has a 10-second timeout; a 401 or 403 sets the connection `failing`.

**Verkada** (`verkada.ts`, Decided 1): Verkada's public API (an API key exchanged for a short-lived token) for the camera list, thumbnails as snapshots, and a link to Verkada's own player for live view. No video passes through HOA Connect. 1033's current Hikvision recorder is not supported; a community needs Verkada cameras to use this tab.

**Demo** (`demo.ts`): both categories, from fixed sample data, no network. The demo community and the tests use it, so no real credentials are ever needed to show or test the feature.

**Pass-through, not stored.** Answers are not written anywhere. A per-community in-memory cache of 30 seconds for lists (not photos or snapshots) keeps a page from hammering the provider; it dies with the server instance.

## Who sees what

`core/shared/connections/access.ts` (pure), viewer from the role context.

- **Set up** (add, change credentials, test, pause, delete a connection; read the audit): admin only. Credentials are write-only: an admin can replace a token, never read it back.
- **See** (the Building access page: events, people, doors, cameras, photos, snapshots, live view, Decided 3): admin and whoever works the new **`security` area**, which joins `AREAS` with a gate in `core/server/utils/security-access.ts`, `HELPER_AREA_KEYS`, the manager grant settings and `helper-area-copy.ts` ("See door activity and camera snapshots. Every photo you open is logged"). A board seat alone does not see it.
- **Members** see nothing of connections, including whether the community has one.
- **Every view is logged** (above), including an admin's.
- **The audit** is read by admins on the Connections screen: who, what, when, filterable by person and kind, exportable as CSV.

## Units and members (added 2026-12-05)

The People and Activity tabs match what the door system knows to the community's own records, at read time. Nothing is stored, and the view log is unchanged.

- **The unit.** The door system's unit number is matched to `hoa_units.unit_number` of the same community, ignoring case, spaces, a "Unit"/"Apt"/"#" prefix and leading zeros. Archived units are left out. A number the community lacks stays as the door system writes it, with no id. Swiftlane files a user under a tenant, whose `display_name` starts with the unit. A person with no unit in the door system gets their member's unit, when the member has exactly one.
- **The member.** Matched by email (case ignored) to `hoa_members.email` or the member's user email, in the same community. When two rows share an email, the active one wins. A home (`hoa_member_units`) that has ended does not count.
- **Flags**, only for someone the door system still lets in:

| Flag | When | Shown as |
|---|---|---|
| `no_member` | Filed under a unit, with an email no member here has | No member with this email |
| `member_inactive` | The matched member is not active | Member is inactive |
| `unit_differs` | The member's current units do not include the door system's | HOA Connect says unit 102 |
| `unknown_unit` | The community has no unit with this number | Unit not in HOA Connect |

- **Who sees what.** Admins see the matched member (id, name, status, units) and a link to the unit. A `security` helper sees the unit and the flags, never the member. Members and board seats without the area get the same plain 404 as before.
- **Reads.** The community's units, members and homes ride in the one batched read with the role context, for the People and Events routes only. The door system's person → unit map (`personUnits()` on the adapter; Swiftlane reads `tenants/`) goes through the 30-second list cache as kind `units`, and is read only when an events page has a person on it.
- **Pages.** People has an "Everyone / Needs a look (n)" filter over the pages loaded so far, the flags as chips, and "Member in HOA Connect" (with the member's name, for an admin, when it differs). Activity shows "Unit 101" beside each entry with a person.
- **1033 Lenox, checked read-only on 2026-12-05 (counts only):** all 28 Swiftlane units are the community's 28 units. 53 of 70 Swiftlane emails belong to members, and where both name a unit they agree 42 of 42 times.

## Paid add-on and the server check

Decided 5: each category of connection is a monthly add-on: `ADDONS` gains `connection_access` and `connection_cameras` (one per category, so a community with two door systems pays once). Stripe prices per interval come from the runtime config like storage's; the operator creates them in Stripe (test mode first).

**The server check is built here, once** (the plan says the first paid block builds it): `requireAddon(event, orgId, key)` in `core/server/utils/addons.ts` reads `active_addons` with the role context batch and answers 402 `addon_required`. Every connections route checks it; the demo community has both add-ons on. `requireModule(event, orgId, key)` sits beside it for module toggles, and the Building access routes check the `security` module too.

Turning an add-on off pauses the community's connections of that category (status `paused`, credentials kept for 90 days, then deleted by the cron), so turning it back on within that time needs no re-entry.

## Routes

All under `/api/org`, session required, `orgId` or `slug`, reads batched with the role context.

| Route | Who | Does |
|---|---|---|
| `GET /connections` | admin | The community's connections: category, provider, label, status, hint, last ok, last error. Never `secret` |
| `POST /connections` · `PATCH /connections/:id` · `DELETE /connections/:id` | admin | Create with credentials (sealed before the write), relabel, replace credentials, pause, settings; delete removes the sealed secret with the row |
| `POST /connections/:id/test` | admin | Calls `test()`, sets `last_ok_at` or `last_error` |
| `GET /connections/audit` | admin | The view log, paged, filters `user`, `kind`, `from`, `to`; `?format=csv` |
| `GET /security/access/events` | see | Paged events, door and result filters; logs `event_list` |
| `GET /security/access/events/:id/photo` | see | The photo bytes, `Cache-Control: private, no-store`; logs `event_photo`. With `feed=1` (the Activity feed showing the photo beside its entry) it logs nothing: the feed page's `event_list` row covers its photos (operator, 2026-12-17) |
| `GET /security/access/people` · `GET /security/access/doors` | see | Logged |
| `GET /security/cameras` | see | Camera list; logged |
| `GET /security/cameras/:id/snapshot` | see | JPEG, `private, no-store`; logged |
| `GET /security/cameras/:id/live` | see | `{ url }` of the vendor's player; logged |

Provider failures answer 502 with `data.reason` (`provider_auth`, `provider_down`, `provider_timeout`) and a sentence for the page; nothing from the provider's error body reaches the browser.

## Pages

No file under `app/components/ui` changes.

- **Setup › Connections** (`/[slug]/admin/settings/connections`, admin): a card per category. Add a connection (provider, label, the provider's credential fields as password inputs, a link to where the provider issues them), Test, Pause, Replace credentials, Delete behind a confirm. The add-on state and a button to turn it on (as storage's). An **Audit** tab with the log.
- **Building access** (`/[slug]/security` for the area's helpers and admins, and `/manage/security`): tabs **Activity** (events newest first, door and result filters, each entry's photo shown with the feed, covered by the feed page's one logged view, since 2026-12-17), **People**, **Doors**, **Cameras** (a grid of snapshots fetched when the tab opens and on Refresh, never on a timer; Live opens the vendor's player in a new tab).
- **Nav:** admin entry `connections` in Setup; area entry `security` for helpers and admins, needing the `security` module and the area. **Module toggle** `security` in the Records group ("Building access: door activity and camera snapshots from your access and camera systems. Paid add-on").

## Ledger

None. Viewing is audited in `hoa_connection_views`; nothing a connection does is a community decision.

## Exports

`core/shared/export/collections.ts`: `hoa_connections` in `full` only, with `secret`, `secret_hint` and `key_version` removed in every tier (a community leaving takes its settings, not a usable token). `hoa_connection_views` in `full` only (the shareable copy for an incoming manager does not carry who looked at which photo).

## Tests

- `tests/server/connection-secrets.test.ts`: seal and open, a fresh IV each time, a tampered value refused, the previous key opens old rows, a missing key fails closed.
- `tests/shared/connection-access.test.ts`: set up (admin only), see (admin, `security` area, board seat without it, member, pending).
- `tests/server/connections-routes.test.ts`: no route answers `secret`; create seals; replace; test; pause; delete; audit paging and CSV; 402 without the add-on; members get 404 for everything.
- `tests/server/security-routes.test.ts` (demo adapter): every route logs exactly one view before answering; a failed log write fails the request; photo and snapshot headers; provider errors mapped without their bodies; the 30-second list cache.
- `tests/server/swiftlane-adapter.test.ts`: against the recorded fixtures; timeouts; 401 sets `failing`.
- `tests/server/verkada-adapter.test.ts`: the same for cameras.
- `tests/server/addons-check.test.ts`: `requireAddon` and `requireModule`.
- `tests/shared/export-collections.test.ts`: passes once the map is added.

## Build order

1. **Schema, secrets and pure rules.** Collections script (dry run; the operator approves the run), types, export entries; `connection-secrets.ts` with tests (the operator adds `CONNECTIONS_SECRET_KEY` to each environment); `core/shared/connections/{categories,access,records}.ts`; the `security` area, module key and copy; the demo adapter.
2. **The server check and Connections admin.** `requireAddon` and `requireModule`; the two add-ons in `ADDONS` and the toggle route; `/connections` routes with test and audit; the retention and paused-credential cron tasks.
3. **Swiftlane.** The adapter from Swiftlane's API documentation and the 1033 routes' endpoints, with hand-written fixtures; the access routes with the audit. The live read-only probe waits for step 6, when the operator enters a token through Setup › Connections.
4. **Pages.** Setup › Connections with the audit tab; Building access with Activity, People and Doors; nav and module toggle.
5. **Cameras.** The Verkada adapter (fixtures from Verkada's documented samples), the camera routes, the Cameras tab.
6. **Seed and review.** Demo connections on the demo community (demo adapter), add-ons on; browser walk as admin, `security` helper, board member without the area, and member; when the operator has entered a Swiftlane token, a live read-only check of each access route and the fixtures corrected to the real shapes; full suite and typecheck.

## Decided (2026-12-04)

1. **Verkada is the first camera vendor.** Snapshots through its API, live view in its own player.
2. **Access sync ships in the second version.** The adapter interface carries `findPerson`, `suspendPerson` and `restorePerson` from step 1; nothing calls them yet.
3. **Admin and whoever works the new `security` area** see door activity, photos and cameras. A board seat alone does not. Setting up a connection is admin only.
4. **The view log is kept two years**, then removed by the nightly cron.
5. **Billing is per category**: one monthly add-on for access control, one for cameras. The server-side add-on and module checks are built in this block.
6. **The 1033 repository was never shared**, so its credentials are not rotated now. They are never copied into HOA Connect.

## Built (2026-12-04)

All six steps are committed on local `main` (not pushed).

| Step | Commits |
|---|---|
| 1. Schema, secrets and pure rules | `ca57a47d` collections script, types and export entries · `2999e2b0` sealed credentials and the reseal script · `ce4d33b7` adapter interfaces, who sees what, the `security` area · `6e0c2443` the demo adapter · `d49ba062` types regenerated after the apply · `d8ba022e` the collections script reads "absent" only when Directus says so |
| 2. The server check and Connections admin | `c16d7feb` `requireAddon` and `requireModule` · `309a6974` Full service leaves building access out · `7076dd01` the two add-ons and a shared toggle · `3523a0f8` the view log, written before answering · `5bcd96c4` the admin routes and the one adapter-call path · `10e2a934` the nightly retention sweep |
| 3. Swiftlane | `ca0712ee` the adapter, from hand-written fixtures · `38860653` the 30-second list cache · `518d8850` the Building access routes |
| 4. Pages | `9077131b` `useConnections` · `209286b5` Setup › Connections with the audit · `243285c8` the Building access page · `4430d6aa` nav entries · `12aefb53` no retry on security reads |
| 5. Cameras | `7ece50b9` the Verkada adapter · `842977e7` the camera routes · `2fdbfca4` the Cameras tab |
| 6. Seed and review | `ee4ef8bd` the demo seed · `ee3c4867` the demo takes the demo provider only · `352b3ef4` the audit sends no request for a half-typed year |

**The demo.** `core/shared/demo/connections.ts`, run by `pnpm seed:demo` and `/api/demo/reset`, gives Harborview Lofts:
- both add-ons on;
- "Lobby and garage doors" (access control) and "Lobby cameras" (cameras), both from the demo provider, each with `{}` sealed by the server's key;
- an empty view log.

The seed removes any other connection, puts back what a visitor changed, and reseals a secret that no longer opens. A second run writes nothing. Without `CONNECTIONS_SECRET_KEY` it creates no connection and says so.

**The review** walked admin, a `security` helper on a phone, a manager with and without `manager:security`, a board member without the area and a tenant, in dark and light. It found two defects and fixed both:
- **The demo accepted real credentials.** The demo is a shared public login. A visitor's Swiftlane token would have shown their building's door log to every later visitor. Create and credential replacement now answer 403 `demo_sample_only` there, and Setup offers only the demo provider.
- **The audit's date filter sent a request for each digit of the year,** such as `to=0002-12-03` while 2026 was typed.

Members and board seats without the area get the same plain `404 Not found` from all ten routes, and their pages redirect home with no mention of building access.

**Where the code differs from this spec, on purpose:**
- **The add-on check** guards the routes that read a provider or start reading again: create, test, resume, new credentials, and every Building access route. Listing, rename, pause, settings, delete, the audit and the add-on toggle do not check it, so an admin can always see, pause and remove a connection, and read the log.
- **Uniqueness** is per community, provider *and* category, so the demo provider can serve both categories on one community.

**Operator to-dos:**
1. **Stripe prices.** The prices exist in both modes, at $25/month and $250/year per category: test mode since 2026-12-04, live since 2026-12-05. Both runs used `pnpm stripe:addon-prices [--mode=live] --write-env`, which wrote all eight ids into the local `.env`. Still to do:
   - Add the four `_TEST` values to Vercel's Preview and Development environments.
   - Add the four `_LIVE` values to Vercel's Production environment.
   Until a mode's values are set, turning an add-on on answers 503.
2. **Prices confirmed** (2026-12-05): $25/month and $250/year for each category, kept until a few communities use it.
3. **Deploy**, so Vercel picks up the `connections-sweep` cron (`40 3 * * *`). Every environment needs `CONNECTIONS_SECRET_KEY`.
4. **Enter a Swiftlane token and a Verkada key** through Setup › Connections on a real community, then run the live checks below.

### Open: live checks

Both adapters were built from documentation and guesses, without real credentials. Whoever next has a Swiftlane token or a Verkada key runs these checks. They are read-only: use Test, then open each Building access tab once. Afterwards, replace the fixtures in `tests/fixtures/swiftlane/` and `tests/fixtures/verkada/` with the real shapes, personal data removed, and trim the loose readers to the real field names. Swiftlane was checked on 2026-12-05, and its list below is done. Verkada is still open: no community has a Verkada key yet.

**Swiftlane** (`core/server/connections/swiftlane.ts`; Swiftlane publishes no API reference). Checked live and read-only on 2026-12-05 against 1033 Lenox's account, with about 45 GET calls. The adapter, the fixtures and the tests now follow these answers.
- [x] **Envelope and paging.** Every list answers `{ data: { <name>: [...] }, metadata: { has_next, has_prev, total_count } }`. The names are `events_feed` (from `event-feed/`), `users`, `tenants` and `sites`. `page` and `per_page` work. `per_page` defaults to 20 and is capped at 100: asking for 500 answers 100 rows, with no error.
- [x] **Event fields.**
  - Ids are 18–19-digit integers, past JavaScript's safe range. Each id has an `*_str` twin (`id_str`, `access_point_id_str`, `user_id_str`), and only those are read. A missing id is the string `"None"`.
  - `created_at` is RFC 1123 in GMT ("Sat, 05 Dec 2026 12:28:10 GMT"). The site's `timezone` is `America/New_York`.
  - The door is `access_point_id_str` and `access_point_name`.
  - The person is `user_id_str`, `employee_name` and `user_email`. An exit button sets `employee_name` ("REX 1") with no user, so a person is read only with a user id.
  - The method is `access_type`: FACE_ONLY, Pin Unlock, MOBILE_ONLY, Remote Unlock, REX Unlock, VISITOR_ACCESS, Motion Detection. These are mapped to face, pin, mobile, remote, exit and visitor.
  - The result is `access_status`. Granted and completed (a visitor let in) are granted. Denied, Unrecognized Face and Incorrect Pin are denied.
  - **Motion Detected is its own result, `motion`** (method `motion`, no person, usually a photo). These rows were 30 of 200. Activity shows them in grey as "Motion", and the result filter offers Motion beside Let in and Refused.
  - The row also has `description` and `subject` (sentences with names, never read), `site_*`, `company_*`, `sequence_id`, `pass_name`, `card_num_hex`, `tailgate_metadata_v2` and `user_profile_photo_path` (the person's profile photo, never read).
- [x] **Doors.** There is no `doors/`, and `access-points/` answers 400 "user_id query param is required". The doors are the `access_points` inside each of `sites/`, read with `id_str` and `short_name` (`description` is the same name).
- [x] **Photos.**
  - The photo URL is on the event row, as `photo_path` (`""` when there is none). `event-feed/<id>/` does not exist: it answers 500.
  - The host is `prod-sp-workspaces.s3.amazonaws.com`. Entry photos are under `…/user_photos/` and refused or unknown faces under `…/failed_access/`. The allow-list in `swiftlanePhotoTarget` is that bucket only. The token is never sent to it.
  - The URL is signed with S3 query auth (`AWSAccessKeyId`, `Signature`, `Expires`) and expires 24 hours after the feed answers. It needs no token.
  - The image is served directly with 200, with no redirect, so redirects stay refused. The content type is `binary/octet-stream`, so the type is now taken from the image's first bytes (JPEG seen).
  - With no single-event endpoint, the adapter remembers each photo URL the feed gave, in memory per connection, until the URL expires.
  - When the URL is not remembered (another server instance), the photo route takes `near`: where the event's page started in the feed, sent by the Activity page. The adapter reads 4 pages of 100 from there onward, so an older event is found too. Without `near`, the search starts at the first page.
- [x] **Server-side filters: none found.** `access_point_id`, `access_point_ids`, `access_status`, `status`, `start_time`, `start_date`, `from`, `since` and `start_ts` all left `total_count` unchanged. Door, result and since stay filtered per page in the adapter.
- [x] **Status codes.**
  - No token answers 401. A wrong token answers 403. Both set the connection `failing`.
  - No 429 was seen in about 45 calls, and no answer carried rate-limit headers. The answers come through Cloudflare.
- [x] **Users and tenants.**
  - A user carries no unit or tenant. Instead, each tenant lists its `users` (`id_str`, names, email). A tenant's `display_name` is "<unit>: <name>", so the unit is the part before the colon.
  - A user's `status` is one of active, Invite Sent or Deactivated. Only Deactivated is shown as inactive. Users also carry `deactivation_date`, `role` (admin or user) and `phone_number`, which is never read.
- [x] **Trailing slashes.** A path without its slash answers 308 to `http://…/` (plain http). Every path keeps its slash, and `redirect: "error"` would refuse that redirect.

**Verkada** (`core/server/connections/verkada.ts`):
- [ ] The key's region is found. Which host answered `/token`, and how long does the search take for a non-US key? If slow, add `settings.region` to the Setup sheet.
- [ ] `/token` answers exactly `{ token }`; the token works for 30 minutes; the 401 body on expiry.
- [ ] `GET /v2/cameras`:
  - the real `status` values (fix `verkadaOnlineOf`);
  - whether `name` is always present;
  - whether `cursor` is null or absent on the last page.
- [ ] Thumbnails:
  - the content type and the size at low-res;
  - what an offline camera answers (404? 400? an old image?);
  - how stale the image is (`X-Verkada-Timestamp`), and whether to show that.
- [ ] The footage link:
  - its host (still `command.verkada.com`?);
  - whether it opens without a Command login;
  - how long it stays valid;
  - whether it is really live.
- [ ] A read-only camera key passes Test; 403 vs 401 for a key without camera access.
- [ ] No endpoint redirects (`redirect: "error"` would make it `provider_down`).
