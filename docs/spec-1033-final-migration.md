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

### 1.6 Routes for the "Existing" rows (fills the §1.4 route gap)

Confirmed against `app/pages/` on 2026-12-08. `<o>` is `/1033-lenox`.

| Concept in §1.1 / §1.3 | Route |
|---|---|
| My account / profile | `<o>/profile`, `/account` |
| Announcements (member / admin) | `<o>/feed` / `<o>/admin/communications` (`<o>/announcements` and `<o>/admin/announcements` redirect there) |
| Emailed announcement, public by link | `<o>/announcements/email/<web_slug or id>` |
| Email send, templates / activity | `<o>/admin/communications/compose` / `<o>/admin/communications/activity` |
| Approvals (pets, vehicles, leases) | `<o>/approvals` / `<o>/admin/approvals` |
| Documents (member / admin) | `<o>/documents` / `<o>/admin/documents` |
| Community ideas / moderation | `<o>/ideas` / `<o>/admin/moderation` |
| Admin home | `<o>/admin` (redirects to `<o>`) |
| Invitations, members | `<o>/admin/members` (`<o>/admin/users`, `<o>/admin/people` also exist) |
| Meetings (member / admin) | `<o>/meetings` / `<o>/admin/meetings`; no signed-out public meetings page found |
| Presentation | `<o>/presentations/<id>` |
| Polls / Decisions | `<o>/polls` |
| Projects | `<o>/projects`, `<o>/projects/<id>`; `<o>/admin/projects` |
| Requests | `<o>/requests`, `<o>/requests/<id>`; `<o>/admin/requests` |
| Tasks | `<o>/tasks` (no detail route) |
| Units | `/units`, `<o>/admin/units/<id>` |
| Dashboard | `/dashboard` |
| Sign in / sign up / reset | `/auth/login`, `/auth/register`, `/auth/forgot-password`, `/auth/reset-password`; sign out is a button |
| Accept invite / ask to join | `<o>/accept-invite` / `<o>/request-join` |
| Channels | `<o>/admin/channels` |
| Governing documents / house rules | `<o>/governing` / `<o>/rules` |
| Parking and storage | `<o>/spaces` |
| Security (Swiftlane connection) | `<o>/security` |
| Notices, permissions, pending approval | No route of the same name found. Notices: archive only (§6 row 3). Permissions: `<o>/admin/users` and Settings. Pending: `<o>/request-join` |

## 2. Build order

| Package | Owns (no other package edits these) | Starts after |
|---|---|---|
| M2a | `scripts/migrate-1033/final-archive.ts`; `tests/shared/final-archive.test.ts` | now |
| M2b | `scripts/add-vehicle-color.ts`, `scripts/add-unit-mailbox.ts`, `scripts/migrate-1033/{phase1-drift,phase6-fixes,phase12-leftovers}.ts`, `core/types/directus.ts` (generated) | now |
| M2c | `scripts/migrate-1033/{finance1-reports,finance2-funds,finance3-listings}.ts`, `docs/plan-1033-finance-migration.md` | now |
| M2d | `scripts/migrate-1033/final-cleanup.ts` | M2a (a delete wants an archive first) |
| M2r | none (findings in plan §8) | M2a–M2d |
| M3a | `scripts/migrate-1033/landing.ts` | now |
| M3b | `scripts/lib/migrate-1033-pages.ts`, `scripts/migrate-1033/pages-a.ts` | now |
| M3c | `scripts/migrate-1033/pages-b.ts` | M3b has committed the lib |
| M3d | `core/shared/domains/redirects.ts`, `core/server/middleware/legacy-redirects.ts`, `core/server/utils/host-resolver.ts`, `core/server/api/domains/connect.post.ts`, `scripts/migrate-1033/redirects.ts`, tests | now (page slugs are fixed in §5) |
| M3r | none | M3a–M3d |
| M4a | `docs/runbook-1033-cutover.md` | M3d |

Side by side: M2a, M2b, M2c, M3a, M3b, M3d. Every package appends its real runs to
`logs/1033-migration-<name>.md`; every script has `--dry` and uses `scripts/lib/migrate-1033.ts`
(no package edits that file). The conductor writes the plan's §8; workers do not.

## 3. Data verdicts

Full table: [spec-1033-final-migration-data.md](spec-1033-final-migration-data.md) (M1b, 2026-12-08).

- **Moved:** people, units, unit links, vehicles, pets, lease, meetings and files, board terms,
  presentations, announcements (108, as `hoa_emails`), email activity (10,292 of 10,345 rows; the rest are
  duplicates apart from the new tail), rules, governing documents, requests, project, comments, 2 vendors.
  Every shortfall is a skipped empty or duplicate row.
- **Report (PDFs, not rows):** accounts, budgets, fiscal years, monthly statements, transactions.
- **Archive only:** channels, messages, reactions, tasks, notices, reserves, violation reports, payee
  vendors, site content (`features`, `renderings`, `newsletters`), legacy logins, meeting ↔ announcement links.
- **Empty at source:** the rest.
- **Dry runs:** the only creates reported are the PCCM56 vehicle and photo and one activity event, both
  handled in M2b.
- **Correction to M1b:** its "403 on legacy `directus_users` and `directus_files`" is wrong. The server
  token reads `/users` and `/files` (11 users, 501 files); the 403 was on `/items/directus_*`.
- Its matching 403 on the target's `directus_users` / `directus_files` is probably the same mistake;
  re-check through `/users` and `/files` (not verified).

## 4. M2 packages

### M2a: full archive

`final-archive.ts` writes to `~/Sites/1033/archive-<date>/` (outside git): `schema.json`
(`/schema/snapshot`, or `/collections` + `/fields` + `/relations` if refused), `items/<collection>.json`
(`limit=-1`, paged for `email_activity`), `users.json` from `/users` without `password`, `token`,
`tfa_secret`, `auth_data`, `external_identifier`, `files.json` from `/files`, every file as
`files/<id><ext>`, and `manifest.json` (counts, bytes, SHA-256). `--verify` re-hashes. GET only.
`Finances` and `Projects` answer 403: likely folder collections with no table (88 − 2 = the plan's 86).
Confirm by `schema: null` in `/collections` and record it; if they have tables, stop and ask Peter.
**Done when:** manifest counts equal live counts, `--verify` passes on every file, and the test covers
the secret-field stripping.

### M2b: leftovers

**Schema.** `add-vehicle-color.ts` adds `hoa_vehicles.color` (string, nullable); `add-unit-mailbox.ts`
adds `hoa_units.mailbox` (string, nullable). Both idempotent with `--dry-run` (not `--dry`). Check whether
the role permissions on those two collections list fields; if they do, the script's dry run prints the
permission change too. **Peter approves each apply.** Then `pnpm generate:types`.

**Fills.** In `phase1-drift.ts`, add `color` (cleaned) to the vehicle data and `mailbox` to the unit data,
so its existing legacy ↔ target matching and fill-only-if-empty rule do the work. Expected: mailbox
202 → "2", 304 → "2", 314 → "12". Color: 35 legacy values; fewer fills is expected (empty drafts and
PCCM56 are skipped). List every unfilled value in the log.

**Color map** (trim, including non-breaking space, then exact lookup; an unknown value stops the run):

| Legacy | Cleaned |
|---|---|
| `Black`, `BLACK`, `BLK` | Black |
| `White`, `WHITE`, `white`, `WHIT` | White |
| `Silver`, `SILVER`, `silver` | Silver |
| `Blue`, `BLUE`, `blue` | Blue |
| `Gray`, `gray`, `Grey` | Gray (question 2) |
| `DARK GRAY ` | Dark Gray |
| `BEIGE` | Beige |
| `Red` | Red |
| `dark` | Dark |
| `Red/Black` | Red/Black |
| `Black/Red/White` | Black/Red/White |
| `Yellow and Black` | Yellow and Black |

**Avatar and the rest** (`phase12-leftovers.ts`): the one legacy `people.image` is Peter's. Copy it and set
it as that user's `directus_users.avatar` **only if empty**. The census saw 403 on target `directus_users`;
if the script's token cannot read it, do not widen anything: report it and Peter uploads the photo in his
profile. `state`, `people.url` and meeting ↔ announcement links stay archive only.

**Re-run hazards (fix here):**
1. `phase1-drift.ts` would recreate vehicle PCCM56 (legacy #15) and its photo, which Peter deleted on
   2026-12-05. Add a permanent `SKIP_VEHICLES = new Set([15])`, checked before `copyFile`, tallied as skipped.
2. `phase6-fixes.ts` and `phase7-open-items.ts` would both write the same new `email_activity` event.
   **Phase 7 owns the activity tail** (it compares all history). Remove or disable the activity block in
   phase 6 (about lines 165–195). Delta order is phase6 → phase7 → phase11, so new emails exist before
   events are linked to them. The older `scripts/migrate-1033.ts` also writes activity: do not run it.

**Done when:** a second `--dry` of phase1-drift, phase6, phase7 and phase12 reports zero creates and zero
fills; types are committed.

### M2c: finance close

`finance3-listings.ts` builds two PDF transaction listings (2025; 2026 January to May) from legacy
`transactions`, uploads them as **draft**, board-only financial reports, and skips an existing one by title
and period. Follow `finance1-reports.ts` for the PDF and report row, and apply the same corrections and
caveats (data census, "Findings"). Opening balances through `finance2-funds.ts` only once Peter supplies the
November 2026 statements; this does not block the listings. Then run finance F3.
**Done when:** F3 results are under "Built" in the finance plan and a second `--dry` creates nothing.

### M2d: target cleanup

`final-cleanup.ts` lists the two "[TEST]" sends with their recipients and activity rows, plus anything else
that matches no legacy row and no real use. It deletes **only** the two sends and their child rows, only
with `--delete-test-sends`, **after Peter approves**. The two test accounts (Oscar, Obie) stay (§6 row 10).
**Done when:** `hoa_emails` for the org holds no "[TEST]" row and before/after counts are in the log.

### M2r: review
Full suite and typecheck once; 20 rows spot-checked against the M2a archive. **Done when:** findings are in
plan §8.

## 5. M3: landing and pages

### M3a: landing parity

`landing.ts` copies the `features` (31) and `renderings` (9) images it uses into the org's public folder
(legacy ids kept) and fills `block_settings.landing` / `block_hero` only where empty; where the live landing
already has content, list the difference for Peter and write nothing. A gap that needs app code is listed,
not built. **Done when:** side-by-side screenshots (legacy home and the org landing) at 375 and 1440.

### M3b, M3c: the written pages

**Common rules.** Pages are `hoa_pages` rows: `status: draft`, `nav_slot: none`, visibility as below; the
script creates by `(organization, slug)` and never updates an existing page. The author is set in a second
write. Only `content` and `faq` blocks (shape: `core/shared/pages/blocks.ts`, `LandingBlock` in
`core/shared/utils/landing.ts`); run bodies through the page normalizer before writing and fail if anything
is dropped. Limits: 40 blocks, 12 pages per community (these 12 use all of them).

**Images.** Copy with `copyFile` (legacy id kept) into `records/pages`, set the `record-page` file mark as
`phase2-governance.ts` marks record files, and count the bytes (`phase9-storage.ts` re-checks the counter).
If the id already exists in the target with another mark or in the public folder, do not re-mark it; report
it. Drop the footer logo `22f2b886…` (the app has its own chrome).

**What blocks cannot do.** Content bodies and FAQ answers are **plain text**: no links, buttons, tables,
charts, forms or lightbox. So:
- a vote panel becomes a closing `callout`: "To vote, email lenoxplazaboard@gmail.com with the subject
  '<legacy subject>'." No cc: the elevator page's outside consultant is dropped. A Decision block can
  replace it later if Peter opens a decision (question 5);
- the volunteer form becomes text: "Open Requests in the menu and send a new request." Never the legacy
  `/api/email/request`;
- other legacy links are written as plain addresses.

Read the wording from the legacy `.vue` file; do not invent facts. Headline figures and defects: §1.2.

**M3b set** (`pages-a.ts`): six pages.

| Slug (visibility) | Blocks in order | Images |
|---|---|---|
| `intro` (public) | content image-below "intro hero"; content "Prime Location"; content features "Exclusive Amenities"; content "Proposed" | `bda84bff-e6e1-4bfb-ac82-f44a999d7073` plus any image the "Proposed" figure names |
| `welcome` (members) | content image-below "Welcome Home"; content features "Building Amenities"; content "Laundry Room"; content "Trash & Recycling"; content text-image "Garage & Parking"; content "Zone 2 Resident Parking"; faq "Rules & Regulations" (unit usage, pets, balcony, rentals, bikes); content text-image "Swiftlane Access Control"; content "Getting Connected". Personal directory section dropped | `48693e40-9f54-45e7-83cb-3c537b7effda`, `81a4cf9a-88cc-4215-9d21-5a82e91ab276`, `6f5f0c1f-1b7f-45ea-9f79-f4c763a7bbbd` |
| `volunteer` (members) | content "Volunteer": categories from the form, then the Requests line | none |
| `budget-surplus-2024` (members) | content features (cards) with three options, 75% note on Reserves; callout vote | none |
| `storage-lockers` (members) | content features "Why the room needs a system" (8); content image-grid "The proposal" with cost stats; content features "Layout options" (3; diagram described in text); content gallery "Before"; callout "Vote YES or NO", deadline kept and marked past | `fc12d1b5-7ad5-4566-bfcf-18a84c79eb82`, `b2a911c2-ed65-4698-81c9-4616138e209e`, `bb172d1b-1aed-49ab-9765-6661751dfe27`, `ba49c187-9f4c-40b3-a49d-be872f1aba0f`, `30b08aed-9903-4e5d-9ca6-23697323bd85`, `60e91496-6e56-4059-8443-fd516494f6ad`, `c7c3e98f-03a2-43d4-b15c-d7e104f5c976`, `18d0799f-fba0-4a0e-967d-1e2b78f1be8c` |
| `security` (members) | content "Access Control" intro; content "Where it lives now": open Security in the menu. Live Swiftlane feed and directory dropped | none |

**M3c set** (`pages-b.ts`): six pages.

| Slug (visibility) | Blocks in order | Images |
|---|---|---|
| `paint-railings` (members) | content "Paint and Railings"; one content gallery with a caption per option (building / railing / gate colors, cost, extra cost); callout vote | Published renderings, in sort order: option 1 `c29bf74d-3729-4da7-bccb-31042041f12f`, 3 `828c98ec-91ca-4f99-831a-3efab8824175`, 4 `96c7abf8-fe6a-46f4-bd9a-bb9dec061f81`, 5 `0d144670-221c-447b-9168-af9df63e8f32`, 6 `ae20f7fd-4fae-4ab4-9387-6c8c38f3750c`, 9 `0a71c613-effa-4d30-82d1-ede7c370133f`. Draft options 2, 7, 8 left out |
| `door-numbers` (members) | content image-grid, two captioned options; callout vote | `57ffe374-f854-4e8a-9b32-121cde84afb0`, `8536fd24-7622-4524-ae63-c5bd5dac9ca7` |
| `doorbell-cameras` (members) | content image-grid, two options, shop addresses as text; callout vote (question 1) | `5d769212-d30f-4fcb-a143-7322d65ae5ae`, `28bedf75-dda8-432a-9940-868f7146b357` |
| `elevator-interiors` (members) | one content image-grid per option (3, two images each); callout vote, no cc | `37f7f6da-312e-4f9c-8039-016ab69b3fad`, `ef99b133-98ad-410f-b588-8a9289d474bb`, `c32894e7-9958-4747-9973-793425d45bd4`, `910771af-2507-4260-be6f-45b3e97c454d`, `40ae1108-66ac-4558-ad6c-177a7c133be3`, `5452fdd8-b42d-43e2-ba63-c3dd9f4375d7` |
| `exterior-floor-colors` (members) | content image-below "Exterior Floors"; content image-grid, two options; callout vote | `d5ceaa72-63ca-44fe-abc7-ef38a76e15d4`, `4d4036a1-a449-47e9-bf30-78562f1b235a`, `dccfb63c-e9d5-45c6-8ebf-c03c41ae970f` |
| `access-control` (members) | content image-grid for the three systems; content "Executive Summary"; content features "Requirements Compliance"; content stats "Cost Breakdown" (1, 3, 5 year totals in place of the chart and tabs); content per system (UniFi, Swiftlane, Amazon Key); content "Budget choice"; content stats "Monthly savings"; content "Security concerns"; content "Recommendation"; content features cards in place of the comparison table | `0fc7187b-6e83-48e0-b3e3-45fdcf1bfca6`, `ef8d28d1-7ad6-47ec-9e7a-4373ad9cb9d7`, `aefbb2a4-cc01-460d-a79b-2a627e80df38`, `9e63d591-d814-439a-b68f-a9de7945c979`, `f2db37c1-82cb-48c7-b3cd-162fcfbc120b`, `dcb739e1-93bd-4fea-b187-9e9d3263f987` |

`access-control` also links four PDFs (`1ac95363-f78a-442f-b76b-719242771aef`,
`4d3b8941-86ce-4e66-b363-814369ecf7f5`, `b6fd998a-045d-4c8c-9708-dcc1d437f8fb`,
`bfe9fc3a-2a1e-4aa9-851c-dda04b15d39e`): see question 4.

**Done when (each):** its six drafts render for an admin, light and dark; the image count per page equals
the table; a second `--dry` creates nothing.

### M3d: old links on a custom domain

**Storage.** `hoa_organizations.domain_config.redirects` (no new field):

```json
{ "paths": { "/corporation": "/1033-lenox/governing", "/units/*": "/units" },
  "asset_hosts": ["admin.1033lenox.com"],
  "assets": ["<file id>"] }
```

**Pure rules** (`core/shared/domains/redirects.ts`): normalize the path (lowercase, no trailing slash),
exact match first, then the longest `prefix/*`. A target must start with a single `/` (never `//` or a
scheme), so the map cannot become an open redirect. Keep the query string. Ignore anything malformed.

**Resolver.** `host-resolver.ts` also reads `domain_config.redirects` into the cached org (60 s TTL).
`by-domain` keeps returning only id, slug, name. An asset host resolves only when it is a subdomain of a
verified `custom_domain` **and** is listed in that org's `asset_hosts`.

**Middleware** (`core/server/middleware/legacy-redirects.ts`): GET and HEAD only; skip platform hosts,
`/api/`, `/_nuxt/`; 302 (301 after the soak). No map or no match: do nothing. It runs before app routes, so
a legacy `/documents` wins over the app's root page on that domain.

**Keep the map.** `connect.post.ts` writes a fresh `domain_config`; it must carry `redirects` over when the
domain is unchanged. `disconnect.post.ts` may keep clearing it. `verify.post.ts` already spreads it.

**Assets.** On an asset host, `/assets/<id>`: if the id is in `assets`, 302 to the target Directus
`/assets/<id>`, keeping `width`, `height`, `fit`, `quality` and mapping legacy `key=small|medium|large` to
widths 400 / 800 / 1600. Any other id, and any other path on that host: **410** with a one-line page, "This
file moved. Sign in at 1033lenox.com", never a proxy to legacy. `redirects.ts` builds the list: every id in
`admin.1033lenox.com/assets/<id>` found in `hoa_emails` bodies (and legacy announcement content), copied
into the org's public folder with `copyFile` if missing. It then fetches each anonymously and reports any
that is refused (a record file is not public; leave it refused and list it).

**The 1033 map**, written by `scripts/migrate-1033/redirects.ts` (`--dry` prints it):

| Legacy path | Target |
|---|---|
| `/announcements/email/<url>` | `/1033-lenox/announcements/email/<web_slug or id>`, one entry per sent announcement; match as phase6 does (title + `date_sent`). Legacy `url` and `web_slug` differ |
| `/presentations/<url>` | `/1033-lenox/presentations/<id>` (2: `february-8-2023`, `june-17-2026`; match by title; needs sign-in) |
| `/parking-garage` | `/1033-lenox/spaces` |
| `/rules-regulations`, `/rules-regulations/*` | `/1033-lenox/rules` |
| `/corporation` | `/1033-lenox/governing` |
| `/board-meetings`, `/meetings` | `/1033-lenox/meetings` |
| `/announcements` | `/1033-lenox/announcements` |
| `/access-control`, `/door-numbers`, `/doorbell-cameras`, `/elevator-interiors`, `/exterior-floor-colors`, `/paint-railings`, `/storage-lockers`, `/volunteer`, `/welcome`, `/intro` | `/1033-lenox/p/<same slug>` |
| `/2024-budget-surplus` | `/1033-lenox/p/budget-surplus-2024` |
| `/security` | `/1033-lenox/security` |
| `/community-ideas` | `/1033-lenox/ideas` |
| `/documents` | `/1033-lenox/documents` |
| `/request`, `/requests`, `/requests/*` | `/1033-lenox/requests` |
| `/projects`, `/projects/*` | `/1033-lenox/projects` |
| `/tasks`, `/tasks/*` | `/1033-lenox/tasks` |
| `/channels` | `/1033-lenox/admin/channels` |
| `/units/*` | `/units` |
| `/admin/*` | `/1033-lenox/admin` |
| `/financials`, `/financials/*`, `/my-finances` | `/1033-lenox/financials` |
| `/auth/signin`, `/auth/logout`, `/auth/user-invite`, `/pending` | `/auth/login` |
| `/auth/password-reset` | `/auth/forgot-password` |
| `/feed`, `/index-landing` | `/` |

`/`, `/account`, `/dashboard` already answer and get no entry. A page still in draft would 404 for
residents, so the script points that path at `/1033-lenox` and is re-run after Peter publishes.

**Tests:** `tests/shared/domain-redirects.test.ts` (matching, unsafe targets, asset ids and presets, every
§1.1 legacy path answered by the 1033 map or an app route); `tests/server/legacy-redirects.test.ts`
(platform host untouched, unverified domain untouched, asset host rules, map survives reconnect); the
existing `tests/server/{host-resolver,domains-org-routes}.test.ts` still pass.
**Done when:** every legacy path answers 200 or a redirect with a `Host` override. A `.localhost` host
counts as ours, so use `1033lenox.test` set on the org for the walk and **restore it afterwards**.

### M3r: review
Screenshots, light and dark; Peter publishes the pages Peter wants, then `redirects.ts` is re-run.
**Done when:** screenshots and findings are in plan §8.

## 6. M4a: cutover runbook outline

Write `docs/runbook-1033-cutover.md`: each step with who (**P** = Peter), how to check, how to back out.

**Days before**
1. **P** Lower DNS TTL. Record every current record, MX, SPF, DKIM and DMARC included; those do not change.
2. **P** Add `1033lenox.com` and `www` to the HOA Connect Vercel project; connect the domain in Settings →
   Custom domain, add the TXT, Verify. TXT verification works while A/CNAME still point at legacy.
3. Run `redirects.ts` (after connect, so the map is not overwritten). Rehearse every script step with `--dry`.

**Cutover (plan §5)**
4. **P** Legacy Directus roles read-only.
5. Delta: all phase scripts `--dry`, real where a create is reported (phase6 → phase7 → phase11); refresh
   and verify the archive.
6. **P** Change A/CNAME for the apex and `www`. Check: TLS valid, landing at `/`.
7. **P** SendGrid event webhook → `https://app.hoaconnect.info/api/email/activity`; check the sender domain
   against the org's email settings. Then one more phase7 + phase11 for the tail. HOA Connect ignores events
   for legacy-sent mail, so later opens of old emails are not recorded.
8. Walk the emailed-link list (M3d map) and a real old email's images (still served by legacy).
9. No invitations. **Back-out:** DNS and webhook back to legacy; nothing in the target is destroyed.

**At shutdown (M5a, 30 days later), not at cutover**
10. `admin.1033lenox.com` is the legacy Directus itself (`1033_DIRECTUS_URL`). Only after the last tail and
    archive: **P** add it to the Vercel project and point its DNS there; check one emailed image redirects;
    then turn legacy off.

**Done when:** Peter has read the runbook and the script steps were rehearsed with `--dry`.

## 7. Open questions

**Decided 2026-12-08 by the conductor:** every recommendation below is taken. Question 3 becomes
package **M2e** (UI for `color` and `mailbox`), after M2b's applies.

| # | Question | Recommendation |
|---|---|---|
| 1 | §6 row 7 says "Doorbell cameras dropped"; row 6 says all 12 pages. Does the written vote page go too? | Build it as a draft: row 7 is about the camera streams. Peter simply does not publish it if not wanted |
| 2 | Unify `Grey` to `Gray`? | Yes |
| 3 | `color` and `mailbox` will not show in the app without UI | A small separate package after M2b: color in the vehicle editor and lists, mailbox on the unit page |
| 4 | The four access-control PDFs: blocks cannot link them | Archive only; if Peter wants them shown, upload as draft documents in one folder and add a documents block |
| 5 | Vote pages: open real Decisions? | No: these votes are past or informal. Keep the email line |
| 6 | Page visibility | `intro` public, the other 11 members (`welcome` may hold building details) |
| 7 | Garbage-room and rentals pages (not in the 12; the page limit is used up) | Check their text against the 11 house rules; add anything missing as a house rule |
| 8 | Legacy public board-meetings passphrase | Drop it: members sign in to see meetings |
| 9 | Plain-text blocks cannot link to Requests or Decisions | Leave the text; a general "link button" on content blocks is a ROADMAP item, not part of this migration |
