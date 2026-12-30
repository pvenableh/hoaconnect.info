# RUNLOG-H9: two small fixes

2026-12-30. Both fixed, each with a test that failed on the old code. No email sent, no push, no merge into main, no schema change, no send queue file touched.

## Built

| Fix | What changed |
| --- | --- |
| 1. CC/BCC on the phone form | `Communications/NoticeComposer.vue` loads the email's `cc`/`bcc`, shows them (Board and Property Manager toggles, address chips with remove, an add field like the desk's), and puts them in every save, schedule and send payload. Empty lists are sent as undefined, as the desk does, so a new notice behaves as before. They also count in the "someone else is editing" check. |
| 2. Sort documents by date | `Documents/CategoryManager.vue` uses `v-model` on the switch instead of `:checked` / `@update:checked`. |

## Verified

- Fix 1: three tests in `tests/components/notice-composer.test.ts` (existing lists shown and kept on Save draft; kept on Schedule; an edit saves) failed before the fix; a fourth (a new notice sends no lists) passes before and after. Fix 2: `tests/components/category-sort-switch.test.ts` (shows saved value; a change is kept and saved) failed before the fix.
- Related email, documents and saving tests pass; ESLint clean. The known `saving-lists` "EmailDetailPage deletes the draft once" failure remains. Not tried in the browser (it would save emails). Typecheck not run.

## Skipped

- Prettier on `CategoryManager.vue` and `notice-composer.test.ts`: both reformat lines this change does not touch (the test file was already unformatted at HEAD).

## Other switches

`grep` for `:checked` found no other `AppSwitch`/shadcn component with the mistake; the rest are native `<input type="checkbox">`, where `:checked` is correct. Nothing else changed.

## Questions for Peter

None.
