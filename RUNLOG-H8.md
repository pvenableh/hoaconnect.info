# RUNLOG-H8: three small fixes

2026-12-30. All three are fixed, each with a test that failed on the old code. No email was sent or scheduled, nothing was pushed or merged
into main, no schema change, no send queue file touched. `main` was merged in first.

## Built

| Fix | What changed | Commit |
| --- | --- | --- |
| 1. CC/BCC on Schedule | The composer no longer strips the two lists before it saves a scheduled email | `0e0bac81` |
| 2. Cancel on a new email | An emptied draft that saved itself is deleted without asking. One with words asks "Delete this draft?": Keep draft or Delete | `406f894e` |
| 3. Ticks in the file browser | `TreeNode.vue` passes `:model-value` to the checkbox | `e3cfbec2` |

How Cancel behaves at the edges:

- Pressed before the first autosave, it stores the words and then asks, because leaving would have stored them anyway.
- Escape on the dialog counts as Keep draft. Both answers leave the page.
- An email opened from the list, or one that was sent, may have been sent, or is being sent, is only left, as before. A new email reloaded after its
  first save counts as opened from the list.
- The server also refuses to delete a scheduled, sending or sent email. If a delete is refused, the page stays and says so; for an empty draft it just leaves.
- "Empty" is autosave's own test: no subject, no content, no attachments. Recipients or CC/BCC alone do not count as content.
- After a delete the address loses its `?id=`, so Back does not open a deleted draft.

## Verified

- **Fix 1:** by test, Schedule's save carries both lists. A second test, which passed before and after the fix, covers Save Draft and Send now.
  By reading, `save.post.ts` stores them and `enqueueScheduled` reads them into the same `plannedFor`. Not tried in the browser, since that
  would schedule an email.
- **Fix 2:** a test for each case. In the browser on Payments Test HOA, with two drafts made for this and both deleted: the dialog and Delete, and
  the emptied draft going without a question.
- **Fix 3:** by component test (tick, untick, one toggle per click). Not seen in the browser: Payments Test HOA has no documents.
- **Wider run:** 1,659 passed and 1 failed, in email, documents and saving tests. ESLint is clean on the changed files; the pre-commit audits pass.
- **The one failure is not from H8:** `tests/components/saving-lists.test.ts`, "EmailDetailPage deletes the draft once" (`Cannot add property
  showDeleteDialog, object is not extensible`). H8 changed neither the page nor that test. The cause was not traced.
- **Not run:** the typecheck (the conductor runs it).

## Skipped, and why

- **Prettier on `TreeNode.vue`:** it reformats lines this change does not touch.

## Found, left alone

- No other `<Checkbox :checked>` exists. `Documents/CategoryManager.vue` (about line 430) makes the same mistake on a switch: "Sort documents
  by date" uses `:checked` and `@update:checked`, which `AppSwitch` does not have. From the code, it never shows its saved value and a change is not kept.
- The phone and Quick notice form (`NoticeComposer.vue`) has no CC/BCC and leaves them out of its saves, and the server then clears them. A plain email
  given CC/BCC at the desk loses them if it is saved or rescheduled from that form. This now matters for scheduled emails too.

## Questions for Peter

1. Should the phone form keep the CC/BCC set at the desk, and show that they are there?
2. Fix the "Sort documents by date" switch?
