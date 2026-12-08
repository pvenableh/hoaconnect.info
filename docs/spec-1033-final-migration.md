# Spec: the final 1033 Lenox migration

## 1. Site census

Read-only census of the legacy Nuxt site at `~/Sites/1033/1033`, taken 2026-12-08 for package M1a. Covers every file under `pages/` (86 files) and `server/api/` (76 files): 162 rows.

**Method and limits.** Each file was read by its title, headings, data calls and comments. Verdict wording:
- **Existing (concept)**: the job already exists in HOA Connect under the named concept. The route path is **not confirmed**: the Explore agent that was to map HOA Connect routes was denied Bash access and returned nothing. Confirm each route before M2.
- **hoa_pages**: a written page to rebuild as `hoa_pages` blocks (§1.2).
- **Redirect**: an old URL pattern that must resolve to a new target.
- **Dropped**: not carried over; reason given.

Verdict counts: see §1.5.

### 1.1 Pages (`pages/`)

| Path | What it does | Verdict |
|---|---|---|
| `2024-budget-surplus.vue` | Written vote on the 2024 surplus; three options; votes by mailto | hoa_pages (§1.2) |
| `access-control.vue` | Written comparison of UniFi, Swiftlane and Amazon Key with charts | hoa_pages (§1.2) |
| `account/index.vue` | Resident's own account settings | Existing (My account / profile) |
| `admin/analytics.vue` | GA4 analytics dashboard (admin) | Dropped: GA one-off, no HOA Connect need |
| `admin/analytics/setup.vue` | GA4 setup guide (admin) | Dropped: same as above |
| `admin/announcements.vue` | Send email announcements (admin) | Existing (Announcements / email send) |
| `admin/approvals.vue` | Approve pets, vehicles, leases | Existing (Approvals) |
| `admin/documents.vue` | Manage documents (admin) | Existing (Documents) |
| `admin/email-activity.vue` | View email send/activity log | Existing (Email activity; 10,345 rows still to copy) |
| `admin/email/compose.vue` | Compose and send an email (admin) | Existing (Email send), confirm no gap |
| `admin/financial-directions.vue` | Finance system how-to (admin) | Dropped: finance engine (plan rule) |
| `admin/financial-documents.vue` | Finance document uploads (admin) | Dropped: finance engine |
| `admin/ideas.vue` | Moderate community ideas (admin) | Existing (Community ideas moderation) |
| `admin/index.vue` | Admin home | Existing (Admin home) |
| `admin/invite.vue` | Invite a user (admin) | Existing (Invitations) |
| `admin/meetings.vue` | Manage meetings (admin) | Existing (Meetings admin) |
| `admin/notices.vue` | Manage notices (admin) | Existing (Notices; 2 notices not yet moved) |
| `admin/permissions.vue` | Edit user permissions (admin) | Existing (Permissions) |
| `admin/polls.vue` | Manage polls (admin) | Existing (Polls); polls have 0 rows, drop unless §6 says otherwise |
| `admin/projects.vue` | Project list (admin) | Existing (Projects) |
| `admin/projects/[id].vue` | One project, admin view | Existing (Projects, detail) |
| `admin/requests/[id].vue` | One request, admin view | Existing (Requests, detail) |
| `admin/requests/index.vue` | Request list, admin | Existing (Requests) |
| `admin/tasks.vue` | Task list and AI task generation (admin) | Existing (Tasks); AI generator dropped |
| `admin/units.vue` | Unit management (admin) | Existing (Units) |
| `admin/users.vue` | User management (admin) | Existing (Users / People) |
| `announcements/email/[url].vue` | One emailed announcement, public by link | Redirect: `/announcements/email/:url` → HOA Connect announcement view (map each `url` to its announcement id) |
| `announcements/index.vue` | Announcements list | Existing (Announcements) |
| `auth/logout.vue` | Sign-out page | Existing (Sign out) |
| `auth/password-reset/index.vue` | Password reset form | Existing (Password reset) |
| `auth/signin.vue` | Sign-in page | Existing (Sign in) |
| `auth/user-invite/index.vue` | Accept invite and set password | Existing (Accept invite) |
| `board-meetings.vue` | Public board meeting pages, passphrase-gated | Existing (Meetings; public view). Passphrase gate needs a decision (§6) |
| `channels/index.vue` | Channels list | Existing (Channels; 2 channels, 19 messages not yet moved) |
| `community-ideas.vue` | Public idea submission form | Existing (Community ideas) |
| `corporation/index.vue` | Corporation / governing documents | Existing (Governing documents; 7 already in HOA Connect) |
| `dashboard.vue` | Resident dashboard (redirect stub, 21 lines) | Existing (Dashboard) |
| `documents/index.vue` | Resident documents | Existing (Documents) |
| `door-numbers.vue` | Written vote on door number designs | hoa_pages (§1.2) |
| `doorbell-cameras.vue` | Written vote on doorbell camera models | hoa_pages (§1.2) |
| `elevator-interiors.vue` | Written vote on elevator interior finishes | hoa_pages (§1.2) |
| `exterior-floor-colors.vue` | Written vote on exterior floor colors | hoa_pages (§1.2) |
| `feed.vue` | "Before and After" gallery, images from a public endpoint | hoa_pages (gallery) or Dropped; §6 decision |
| `financials/budget-management.vue` | Budget management | Dropped: finance engine |
| `financials/budget.vue` | Budget view | Dropped: finance engine |
| `financials/dashboard-v2.vue` | Finance dashboard v2 | Dropped: finance engine |
| `financials/financial-analysis.vue` | Finance analysis | Dropped: finance engine |
| `financials/import-center.vue` | Bank statement import center (3,887 lines) | Dropped: finance engine |
| `financials/import-one.vue` | CSV import, step one | Dropped: finance engine |
| `financials/import-two.vue` | CSV import, step two with debug | Dropped: finance engine |
| `financials/import.vue` | Chase CSV batch import | Dropped: finance engine |
| `financials/index-old.vue` | Old finance dashboard | Dropped: finance engine |
| `financials/index.vue` | Finance home | Dropped: finance engine |
| `financials/monthly-report/[month].vue` | Monthly reconciliation report | Dropped: finance engine (7 reports already in HOA Connect as drafts) |
| `financials/reconciliation.vue` | Account reconciliation | Dropped: finance engine |
| `financials/reports.vue` | Finance reports list | Dropped: finance engine |
| `financials/simple.vue` | Simple finance overview | Dropped: finance engine |
| `financials/vendor-management.vue` | Vendor management | Dropped: finance engine (2 vendors already in HOA Connect; 16 payees not moved, §6) |
| `financials/yearly-reconciliation.vue` | Yearly reconciliation | Dropped: finance engine |
| `index-landing.vue` | Old public landing page | Dropped: superseded by `index.vue` rebuild (org landing) |
| `index.vue` | Public home ("BEACH"), 1,485 lines | Existing (org landing) for the shell; written content inside it → hoa_pages candidate, §6 |
| `intro.vue` | Written intro: location, amenities, proposed items | hoa_pages (§1.2) |
| `meetings/index.vue` | Board meetings list | Existing (Meetings) |
| `my-finances/index.vue` | Resident's own finances | Dropped: finance engine |
| `paint-railings.vue` | Written vote on paint and railings | hoa_pages (§1.2) |
| `parking-garage/index.vue` | Parking garage info (7 lines) | Redirect target: Spaces / parking. Content is a stub; §6 |
| `pending.vue` | "Access pending" screen for unapproved users | Existing (Pending approval) |
| `presentations/[url].vue` | One presentation, by link | Redirect: `/presentations/:url` → HOA Connect presentations view (map `url` to id) |
| `projects/[id].vue` | Project detail, not available page | Existing (Projects, detail) |
| `projects/index.vue` | Projects list | Existing (Projects) |
| `request.vue` | Submit a request form | Existing (Requests, new) |
| `requests/[id].vue` | One request, resident view | Existing (Requests, detail) |
| `requests/index.vue` | My requests | Existing (Requests) |
| `requests/inquiry.vue` | Submit an inquiry | Existing (Requests, new, inquiry type) |
| `requests/new.vue` | New request form (emails board) | Existing (Requests, new) |
| `requests/question.vue` | Ask a question | Existing (Requests, new, question type) |
| `rules-regulations/garbage-room/index.vue` | Garbage room reminders | hoa_pages (written content, §1.2 list below) |
| `rules-regulations/index.vue` | Rules and regulations index | Existing (House rules; 11 already in HOA Connect) |
| `rules-regulations/rentals/index.vue` | Rental rules and procedures | hoa_pages (written content) |
| `security/index.vue` | "Access control" page: live Swiftlane tenants, activity feed, resident directory | hoa_pages for the static intro; live panels Dropped (see §1.3) |
| `storage-lockers.vue` | Written vote on storage room lockers | hoa_pages (§1.2) |
| `tasks/[id].vue` | Task detail | Existing (Tasks, detail) |
| `tasks/index.vue` | My tasks | Existing (Tasks) |
| `units/[unit].vue` | Unit detail | Existing (Units, detail) |
| `volunteer.vue` | Volunteer sign-up form (posts to email API) | hoa_pages page with a form, or Existing (Requests, new); §6 |
| `welcome.vue` | Welcome page: amenities, trash, parking, rules, Swiftlane onboarding; personal section for signed-in users | hoa_pages (§1.2); personal section Dropped |

### 1.2 The 12 written pages (→ `hoa_pages`)

Images are Directus asset ids unless noted. Remote URLs (`admin.1033lenox.com/assets/…`) are Directus files on the legacy instance. No `public/` paths were found in these pages. Live data: none unless noted. All vote pages use **mailto** to `lenoxplazaboard@gmail.com` (not a form), so votes are not stored.

**1. `intro.vue` (158 lines)**
- Sections in order: hero with background image; "Prime Location"; "Exclusive Amenities"; a "Proposed" item (figure); footer with link to 1033lenox.com and a logo.
- Images: background `bda84bff-e6e1-4bfb-ac82-f44a999d7073` (remote, `?` none); footer logo `22f2b886-0804-4fa4-9661-27da9d2ce6a6`.

**2. `welcome.vue` (820 lines)**
- Sections: hero "Welcome Home" (image `48693e40-9f54-45e7-83cb-3c537b7effda?key=large-png`); personal "Directory Listing" (signed-in only, Dropped); "Building Amenities"; "Laundry Room" (external app/help links); "Trash & Recycling" (city link); "Garage & Parking" (image `81a4cf9a-88cc-4215-9d21-5a82e91ab276`, external permit links); "Zone 2 Resident Parking" (city and permit links); "Rules & Regulations" summary (Unit usage, Pets, Balcony, Rentals, Bikes); "Swiftlane Access Control" (image `6f5f0c1f-1b7f-45ea-9f79-f4c763a7bbbd`, link to announcement `swiftlane-onboarding-guide`); "Getting Connected" (WiFi, WhatsApp, system, stay in touch); footer (logo `22f2b886-0804-4fa4-9661-27da9d2ce6a6`).
- Live data: signed-in user's person record (`people` via `peopleCollection.get`). Personal section Dropped.

**3. `2024-budget-surplus.vue` (308 lines)**
- Sections: H1 "2024 Surplus Vote"; three option cards (40YR Balance, HOA Dues, Reserves with a 75% note); vote panel (mailto).
- Images: none (`image: null`). **Defect:** Reserves has `id: 2`, same as HOA Dues; fix the id when rebuilt.

**4. `volunteer.vue` (330 lines)**
- Sections: form only: category, name, email, unit, phone, contact preference, subject. Submits to `/api/email/request`, which emails the board.
- Live data: none. **Outward action:** it sends email, so the rebuild must not reuse this endpoint without Peter's OK.

**5. `paint-railings.vue` (239 lines)**
- Sections: H1 "Paint and Railings"; renderings grid; "Submit Your Vote!" (mailto).
- Images: from the `renderings` collection, not inline. Image URLs use `?key=large` and `?key=medium`. The asset ids are in that collection (9 rows total across `renderings`; listing them is part of M2). **Gap:** the ids were not extracted here.

**6. `door-numbers.vue` (304 lines)**
- Sections: H1 "Door Number Designs"; two options: "Top Justified" (`57ffe374-f854-4e8a-9b32-121cde84afb0`), "Vertically Stacked" (`8536fd24-7622-4524-ae63-c5bd5dac9ca7`); vote panel (mailto).

**7. `doorbell-cameras.vue` (399 lines)**
- Sections: H1 "Doorbell Cameras"; two options: "Blink Video Doorbell" (`5d769212-d30f-4fcb-a143-7322d65ae5ae`), "Google Nest Doorbell [Similar]" (`28bedf75-dda8-432a-9940-868f7146b357`); external shop links (Best Buy, two product pages); vote panel (mailto).
- Live data: none.

**8. `elevator-interiors.vue` (332 lines)**
- Sections: H1; three options: "Metallic Border" (`37f7f6da-312e-4f9c-8039-016ab69b3fad`, second image `ef99b133-98ad-410f-b588-8a9289d474bb`), "Hotel Chic Dark" (`c32894e7-9958-4747-9973-793425d45bd4`, second `910771af-2507-4260-be6f-45b3e97c454d`), "Hotel Chic Neutral" (`40ae1108-66ac-4558-ad6c-177a7c133be3`, second `5452fdd8-b42d-43e2-ba63-c3dd9f4375d7`); vote panel (mailto, **cc to a named outside consultant**; check before rebuild).

**9. `exterior-floor-colors.vue` (323 lines)**
- Sections: H1 "Exterior Floors"; two options: "Bluestone" (`4d4036a1-a449-47e9-bf30-78562f1b235a`), "Dark Slate" (`dccfb63c-e9d5-45c6-8ebf-c03c41ae970f`); background image `d5ceaa72-63ca-44fe-abc7-ef38a76e15d4` (line 229); vote panel (mailto).

**10. `storage-lockers.vue` (718 lines)**
- Sections: H1 "Storage Room Lockers"; "Why the room needs a system" (eight problem and benefit cards); "The proposal" (locker image `fc12d1b5-7ad5-4566-bfcf-18a84c79eb82`, rendering `b2a911c2-ed65-4698-81c9-4616138e209e`, cost math: 28 units × ~$320); "Layout options" (room diagram; Perimeter, Center island, Building wall storage); "Before" photo grid of six (`bb172d1b-1aed-49ab-9765-6661751dfe27`, `ba49c187-9f4c-40b3-a49d-be872f1aba0f`, `30b08aed-9903-4e5d-9ca6-23697323bd85`, `60e91496-6e56-4059-8443-fd516494f6ad`, `c7c3e98f-03a2-43d4-b15c-d7e104f5c976`, `18d0799f-fba0-4a0e-967d-1e2b78f1be8c`); "Vote" (YES/NO, deadline Monday 28 Sep 2026 11:59 PM EST; 28 unit list).
- Live data: none. Deadline is a hard-coded date; rebuild must keep or remove it.

**11. `access-control.vue` (1,577 lines)**
- Sections in order: system cards UniFi / Swiftlane / Amazon Key (images `0fc7187b-6e83-48e0-b3e3-45fdcf1bfca6`, `ef8d28d1-7ad6-47ec-9e7a-4373ad9cb9d7`, `aefbb2a4-cc01-460d-a79b-2a627e80df38`, `9e63d591-d814-439a-b68f-a9de7945c979`, `f2db37c1-82cb-48c7-b3cd-162fcfbc120b`, `dcb739e1-93bd-4fea-b187-9e9d3263f987`); "Executive Summary"; "Requirements Compliance"; "Cost Breakdown Analysis" (cumulative cost line chart; 1/3/5-year tabs); "UniFi System", "Swiftlane", "Amazon Key" detail blocks; "Budget choice: UniFi G3"; "Monthly savings"; "Amazon Key security concerns"; "Recommendation & next steps"; "Detailed feature comparison" table.
- Attached files (remote, Directus): `1ac95363-f78a-442f-b76b-719242771aef`, `4d3b8941-86ce-4e66-b363-814369ecf7f5`, `b6fd998a-045d-4c8c-9708-dcc1d437f8fb`, `bfe9fc3a-2a1e-4aa9-851c-dda04b15d39e`.
- External links: swiftlane.com, ui.com, paxton-access.com, teleco.com, amazon.com. Charts are inline data. Live data: none.

**12. `security/index.vue` (1,011 lines)**: not a static page; see §1.3 for the live parts. Static intro headings: "Access Control" H1; activity feed; resident directory.

**Remaining rebuild candidates listed in §1.1**: `garbage-room`, `rentals`, `parking-garage`, `feed` (gallery), `index` (org landing content) and `volunteer` are hoa_pages candidates; each needs a §6 decision.

### 1.3 Server routes (`server/api/`)

Live data and outward effects are called out. Verdicts follow the same convention as §1.1.

| Path | What it does | Verdict |
|---|---|---|
| `admin/anomaly-review.post.ts` | Finds duplicate/odd transactions (Claude) | Dropped: finance engine |
| `admin/approvals/leases/[id].patch.ts` | Approve/reject a lease | Existing (Approvals; 1 lease already in HOA Connect) |
| `admin/approvals/pending.get.ts` | List pending pets, vehicles, leases | Existing (Approvals) |
| `admin/approvals/pets/[id].patch.ts` | Approve/reject a pet | Existing (Approvals; pets already in HOA Connect) |
| `admin/approvals/vehicles/[id].patch.ts` | Approve/reject a vehicle | Existing (Approvals; vehicle `color` and `state` not moved, §6) |
| `admin/attach-statement-pdf.post.ts` | Attach a PDF to a monthly statement | Dropped: finance engine (44 statements not moved, §6) |
| `admin/auto-categorize-transactions.post.ts` | Auto-categorize transactions | Dropped: finance engine |
| `admin/auto-link-transfers.post.ts` | Link transfer pairs | Dropped: finance engine |
| `admin/backfill-monthly-statements.post.ts` | Build monthly statements from transactions | Dropped: finance engine |
| `admin/extract-pdf-transactions.post.ts` | Claude PDF extraction | Dropped: finance engine |
| `admin/learn-categorization-rules.post.ts` | Learn categorization from corrections | Dropped: finance engine |
| `admin/parse-statement.post.ts` | Parse statement upload | Dropped: finance engine |
| `admin/payment-allocations.post.ts` | Split deposit allocations | Dropped: finance engine |
| `admin/pdf-to-csv.post.ts` | PDF to CSV via Claude | Dropped: finance engine |
| `admin/reconciliation-assistant.post.ts` | Claude reconciliation helper | Dropped: finance engine |
| `admin/token.get.ts` | Return admin token to admin users | Dropped: credential endpoint, not carried over |
| `admin/vendor-consolidation.post.ts` | Merge vendor name variants | Dropped: finance engine |
| `ai/generate-tasks.post.ts` | Claude to-do list for a user | Dropped: AI task generation |
| `analytics/devices.get.ts` | GA4 device split | Dropped: GA one-off |
| `analytics/engagement.get.ts` | GA4 engagement | Dropped: GA one-off |
| `analytics/events.get.ts` | GA4 event counts | Dropped: GA one-off |
| `analytics/overview.get.ts` | GA4 overview | Dropped: GA one-off |
| `analytics/pageviews-chart.get.ts` | GA4 page views chart | Dropped: GA one-off |
| `analytics/realtime.get.ts` | GA4 realtime users | Dropped: GA one-off (live) |
| `analytics/top-pages.get.ts` | GA4 top pages | Dropped: GA one-off |
| `analytics/traffic-sources.get.ts` | GA4 traffic sources | Dropped: GA one-off |
| `analytics/user-metrics.get.ts` | GA4 per-user metrics | Dropped: GA one-off |
| `auth/login.post.ts` | Sign in via Directus, set session | Existing (Sign in) |
| `auth/logout.post.ts` | Clear session | Existing (Sign out) |
| `auth/refresh-session.post.ts` | Refresh session user data | Existing (Session) |
| `auth/refresh.post.ts` | Refresh tokens | Existing (Session) |
| `auth/register.post.ts` | Register user | Existing (Invitations / sign-up; 0 invitations so far, confirm) |
| `camera/stream-unsafe.get.js` | Camera snapshot, ignores SSL errors | Dropped: live camera proxy, unsafe; security |
| `camera/stream.get.js` | Camera snapshot proxy | Dropped: live camera proxy |
| `camera/test-all.get.js` | Camera connectivity test | Dropped: live camera test |
| `directus/files/upload.post.ts` | Upload a file to Directus | Dropped: replaced by HOA Connect uploads |
| `directus/items.post.ts` | Generic CRUD for Directus collections | Dropped: replaced by HOA Connect's own API |
| `directus/pets/[id].delete.ts` | Delete a pet | Existing (Pets, delete) |
| `directus/pets/[id].patch.ts` | Update a pet | Existing (Pets, edit) |
| `directus/pets/index.post.ts` | Create a pet | Existing (Pets, create) |
| `directus/roles.get.ts` | List roles (admin) | Dropped: replaced by HOA Connect roles |
| `directus/users/accept-invite.post.ts` | Accept invite, set password | Existing (Accept invite) |
| `directus/users/board-members.get.ts` | Active board members | Existing (Board terms; 25 already in HOA Connect) |
| `directus/users/index.post.ts` | Create user (admin) | Existing (Users; no logins created by migration) |
| `directus/users/invite.post.ts` | Invite user (admin) | Existing (Invitations) |
| `directus/users/list-for-channels.get.ts` | Users for channel invites | Existing (Channels) |
| `directus/users/me.get.ts` | Current user | Existing (Account) |
| `directus/users/me.patch.ts` | Update current user | Existing (Account) |
| `directus/users/me/units.get.ts` | Current user's units, pets, vehicles | Existing (Units; my units) |
| `directus/users/password-reset-request.post.ts` | Request reset email | Existing (Password reset) |
| `directus/users/password-reset.post.ts` | Reset password with token | Existing (Password reset) |
| `directus/vehicles/[id].delete.ts` | Delete a vehicle | Existing (Vehicles, delete) |
| `directus/vehicles/[id].patch.ts` | Update a vehicle | Existing (Vehicles, edit) |
| `directus/vehicles/index.post.ts` | Create a vehicle | Existing (Vehicles, create) |
| `email/access-request.post.js` | Email on access request (SendGrid template) | Existing (Access request email); SendGrid is shared, see §1.4 |
| `email/activity.post.js` | Log SendGrid event into `email_activity` | Existing (Email activity). **SendGrid webhook still points here**; re-point at cutover (§2) |
| `email/announcement.post.js` | Send an announcement email (all types) | Existing (Announcements send); outward, see §1.4 |
| `email/announcementFiles.post.js` | Attach announcement files, fetch from legacy `admin.1033lenox.com/assets` | Existing (Announcement files). Depends on legacy asset host, see §1.4 |
| `email/passwordreset.post.js` | Send password reset email | Existing (Password reset email) |
| `email/request.post.js` | Email the board on a request (used by `volunteer.vue`, `requests/new.vue`) | Existing (Request email) |
| `ideas/mine.get.ts` | A user's own idea submissions | Existing (Community ideas, mine) |
| `ideas/upload.post.ts` | Public idea image upload | Existing (Community ideas upload) |
| `polls/results.get.ts` | Poll vote counts (public) | Dropped unless §6 keeps polls; polls have 0 rows |
| `polls/vote.post.ts` | Public poll voting | Dropped unless §6 keeps polls; polls have 0 rows |
| `public/access-request.post.ts` | Public access request | Existing (Access request) |
| `public/before-after.get.ts` | Image ids for "Before and After" gallery | hoa_pages gallery (`feed.vue`) or Dropped; §6 |
| `public/board-meetings.get.ts` | Public board meetings for a year | Existing (Meetings, public) |
| `public/board-meetings/unlock.post.ts` | Passphrase unlock for board meetings | Existing (Meetings gate); **needs a §6 decision**: keep the passphrase or drop it |
| `public/check-email.post.ts` | Check if email is registered | Existing (Access request / sign-in check) |
| `public/units.get.ts` | Unit list for access form | Existing (Units, public list) |
| `residents/lookup.post.ts` | Look up whether an email belongs to a resident | Existing (People lookup) |
| `swiftlane/events.get.js` | Swiftlane event feed (live, 3rd-party token) | Dropped: live access feed; see §1.4 |
| `swiftlane/sites.get.js` | Swiftlane sites | Dropped: live third-party |
| `swiftlane/tenants.get.js` | Swiftlane tenants | Dropped: live third-party |
| `swiftlane/users.get.js` | Swiftlane users | Dropped: live third-party |
| `websocket/token.get.ts` | Token for websocket auth | Dropped: legacy realtime, replaced by HOA Connect |

### 1.4 Live data, outward calls and open items

- **Live reads that the rebuild must not copy:** Swiftlane (`security/index.vue`, `welcome.vue` via `/api/swiftlane/*`; `security` polls events on an interval and shows each event's photo), camera snapshots (`camera/*`, which fetch local IPs), GA4 (`analytics/*`), and the signed-in person record on `welcome.vue`.
- **Outward calls:** SendGrid (`email/*`); `email/announcementFiles` fetches from `admin.1033lenox.com/assets`, so any legacy email still linking to that host depends on the legacy Directus staying up until cutover (§2 of the plan). `volunteer.vue` and `requests/new.vue` post to `/api/email/request`, which emails the board. The vote pages send nothing: they open a mailto.
- **Redirect candidates (§1.1):** `announcements/email/[url]`, `presentations/[url]`. Map each `url` slug to its new id before cutover.
- **Gaps:** HOA Connect route paths are unconfirmed (route mapping blocked; see Method). Paint-railings asset ids (from `renderings`) not extracted. `board-meetings` passphrase needs a decision.

### 1.5 Count check

- `pages/`: 86 files. `server/api/`: 76 files. Total: 162 rows, one per file, across §1.1 and §1.3.
