# RUNLOG-H7: the four bugs from H6

2026-12-30. All four are fixed, each with a test that failed on the old code. Nothing was sent, pushed or merged into main; no schema
change; no send queue file touched. `main` was merged in first.

## Built

| Bug | Cause | Fix | Commit |
| --- | --- | --- | --- |
| 1. A quick second edit loses the first | `VariableEditor.vue`: one 250 ms wait shared by every field, so the second field cancelled the first. Closing the panel within the wait lost the edit too | Each change goes to the block at once. The history still groups a burst into one undo step | `436cf7fd` |
| 2. The editor remounts on tab return | A session refresh replaces the user object, `useSelectedOrg` rereads the memberships, `isLoading` turns on, and the page's `v-if="isLoading"` takes the form down | `EmailComposePage.vue` shows the spinner on the first load only (`useFirstLoad`), at the desk and on phones | `c58745d7` |
| 2b. Found while checking 2 | If the session can't be read (a laptop waking before its network), the community goes empty and the form was replaced by "No organization found", and did not come back | Once a community has been on screen, the form stays | `c58745d7` |
| 3. The timeline stays on "Loading..." | `EmailDetailPage.vue`: a deep `ref` holds a proxy, so the check for a late answer never matched the row | `shallowRef` | `4a1c766c` |
| 4. Chosen members look unticked | The checkbox takes `modelValue`; the page passed `checked` | `:model-value` | `2a59c7db` |

## Verified

- **Tests, run on the old code first and seen to fail:** `email-variable-editor` (new, 2 cases), `email-compose-phone` (refresh at the desk,
  refresh on a phone, unreadable session, ticks), `email-detail` (events, failed read; a late answer for another person is ignored).
  `email-detail`'s stand-in for `useAsyncData` now uses `shallowRef`, as Nuxt does; with `ref` the bug could not show.
- **Email and related tests:** 76 files, 812 passed. ESLint is clean on the changed files; the pre-commit audits pass.
- **Browser, local dev server, Payments Test HOA:**
  - Bug 2 was reproduced on the old code with a visibility event: the editor was replaced. After the fix it survived three refreshes, and an
    unreadable session followed by a good one, with its block panel open and undo working.
  - Two fields set back to back were both kept, and both were in the autosave's body. Saves were blocked in the page, so the draft was not changed.
  - The reopened draft showed its two people ticked. The timeline listed processed, delivered and opened.
- **Not verified:** no typecheck (the conductor runs it). The visibility events were dispatched by script, not by switching tabs. The
  10-minute token refresh was not waited for; it goes through the same reread.

## Skipped, and why

- **Prettier on `VariableEditor.vue`:** it reformats lines this change does not touch. The other changed files pass.
- **`useSelectedOrg` itself:** 137 app files use it, so the fix stays in the composer. Other pages that gate on its `isLoading` can still blink
  on tab return.
- **`TreeNode.vue` line 191** passes `:checked` to the same checkbox, so its ticks are probably wrong too. Outside this phase.
- **After an unreadable session** the app still believes it is signed out until a reload; the composer only keeps its form.
- H6's smaller notes: a heading running into the next paragraph, and the test-send box refilling with the user's own address.

## Questions for Peter

None new. Left alone: CC/BCC with Schedule, duplicate visibility, Cancel leaving a draft.
