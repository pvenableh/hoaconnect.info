# H2: New email sheet, duplicate, safe template apply, search

Status 2026-12-30: code and tests done. Nothing sent, pushed or merged. No schema change; `builder_canvas` is still not
applied, and everything here works with it absent.

## Built

- **Duplicate endpoint** `POST /api/email/:id/duplicate` (`core/server/api/email/[id]/duplicate.post.ts`, logic in
  `core/server/utils/email-duplicate.ts`). Same gate as sending (`requireAreaWork`). Works on any status. The copy is
  always a draft titled "Copy of …", authored as the caller. It carries content, design, class, header/footer, attachments,
  and the audience settings (`recipient_filter`, `recipient_ids`, `visibility`, cc, bcc), and the canvas when the field exists.
  It resets status, `scheduled_at`, `next_run_at`, recurrence (to `none`) and the web slug (new, unique). Counters, `sent_at`
  and run keys are not copied, and the copy has no recipient rows.
- **Duplicate action:** an icon on each desk list row and on the detail page (phone too). The phone list row keeps its
  existing "no ⋯ on a sent email" design, so Duplicate is on the detail page there. Both open the new draft in the composer.
- **New email sheet** (`app/components/email/NewEmailSheet.vue`), opened by the list's "New email" button (was "Compose"):
  Blank, From a template (pick one, goes to `?template=`), From an earlier email (search, pick, duplicate, open), and
  Write it with AI (shown only to those who may draft with AI). The AI start goes to `/compose?start=ai`: a new
  email in the builder with the existing AI wizard open (`EmailBuilder/Root.vue` takes `open-wizard`). Quick notice is untouched.
- **Safe template apply:** `applyTemplate` in the composer now asks "Replace this email…?" when the subject or content
  has words. Declining changes nothing.
- **Search:** a subject search box on the list (`search` param on `GET /api/email/list`, 300 ms pause, back to page 1).
  Counts stay the whole community's; an empty result says no emails match.

## Skipped, and why

- **New email sheet on the Templates page:** its "New email" still goes straight to the composer; the phase named the list.
- **A composer test for the replace prompt:** the page has no mounted-component test and building one is out of this budget.
- **Prettier churn:** prettier reformatted `EmailPage.vue` and `EmailDetailPage.vue` wholesale, so their diffs look large
  (about 1,000 lines); the real changes are small. Review with `git diff -w`.

## Verified

- Vitest, 6 files, 47 tests passed: new `email-duplicate` (attachments, audience settings, canvas carried; status, schedule,
  recurrence, counters, run key, recipient rows not; authored as the caller; gate refusal and 404 write nothing; canvas
  field absent), a search case in `email-list-reads`, a Duplicate case in `email-page`, plus `email-detail`,
  `email-retry-failed`, `email-autosave` around it. ESLint clean on changed files; pre-commit audits green.
- **Not verified:** no typecheck, no browser run (worktree `.env` may point at live data). By hand: the sheet's four
  starts, `?start=ai` opening the wizard, and the replace prompt.

## Questions for Peter

1. Duplicating a public email keeps `visibility: public` (an audience setting) with a new web slug. Should a copy start private?
2. A copy keeps cc/bcc; it never schedules, so the CC/BCC-with-Schedule question is untouched.
