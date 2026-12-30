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
