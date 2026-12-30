# RUNLOG-H4: tracking you can trust

## Built

- `core/shared/email/activity-totals.ts` (+ `tests/shared/activity-totals.test.ts`): grouped event rows to people totals; `OPENS_NOTE`.
- `GET /api/org/communications/activity-totals`: 2 aggregate reads, in sequence (events grouped by kind with `countDistinct(email)`; "No result yet" = distinct members with recipient status `unknown`). A failed read marks its own part `failed`, never 0.
- `activity.get.ts` no longer counts (4 count reads dropped from page 0). Activity page: six cards (Events, People delivered, People who opened (estimate), clicked, bounced, No result yet), failure line with retry, opens note. Totals never read the loaded rows.
- `GET /api/email/:id/activity` rewritten: stats by aggregate (was: counted the newest 500 rows), top links by grouped read, 50-row feed, "No result yet" distinct read; same response shape plus `noResult` and `failed`.
- `GET /api/email/:id/recipient-activity`: one person's events for the drawer.
- Detail page (desk table): status filter (chip wording, with counts) + search (`core/shared/email/recipient-filter.ts` + tests), row click opens a timeline drawer, opens labelled estimate, failed read says so.

## Skipped

- Phone layout's grouped list has no filter/drawer (the filter is on the desk table).
- No component/browser run of the pages; no live Directus aggregate run (see below).
- Recipient chip still says "Unknown" (shared wording with tests); the new stat calls it "No result yet"/"Nothing reported back".

## Verified

- vitest: tests/shared (all 468 files pass), delegated-area-routes pass. eslint + prettier on changed files. Repo audits pass in the pre-commit hook.
- NOT verified: the real Directus response shape of `aggregate` with `countDistinct` + `count` + `groupBy` (`numberOf` accepts number, text or `{field: n}`); the `sort: ["-count"]` on a grouped aggregate; filtering `email_recipient: { _and: [id, email] }`. Check once against dev Directus.
- Prettier reformatted all of `EmailActivityPage.vue` and `activity.get.ts` (large diff, mostly whitespace).

## Questions for Peter

- None new. Left alone: duplicate visibility, CC/BCC with Schedule, Cancel-leaves-a-draft. No schema change, no send queue file touched.

## Live read check (read-only GETs, 9 requests, ~2s apart)

- Fixed TS2353 in recipient-activity.get.ts: nested filter is now `email_recipient: { id: {_eq}, email: {_eq} }` (implicit AND, same meaning).
- Activity totals (org): 200; `groupBy=event` rows are `{event, count:"7", countDistinct:{email:"7"}}` (counts are strings, countDistinct is `{field: "n"}`); `numberOf` parses both. Seen: bounce 7, delivered 2, dropped 7, open 7, processed 9.
- One email's activity aggregates: 200, same shape, same numbers (all events belonged to one email).
- No result yet: 200, `[{countDistinct:{member:"0"}}]`, for the org and for the email.
- Top links with sort `-count`, limit 10: 200 and accepted; the email had no clicks, so 0 rows (row shape not seen live: `{clicked_url, count}` expected).
- Recipient filter by id and email: 200, 32 rows; fields id, event, clicked_url (null), reason (null), event_timestamp (string), date_created (string). `Number(event_timestamp)` handles the string.
- No code change needed for shapes. No writes made; no personal data recorded.
