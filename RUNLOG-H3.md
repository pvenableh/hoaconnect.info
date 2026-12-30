# RUNLOG H3 — undo, redo, device preview

Built
- `core/shared/email/history.ts` and `tests/shared/email-history.test.ts` copied from Earnest (prettier reformatted quotes/indent; test import now `#core/shared/email/history`). No app imports.
- `useEmailBuilder`: snapshots of blocks + background, `undo`/`redo`/`canUndo`/`canRedo`; add, remove, move, duplicate, reorder, field edits (coalesced per burst), background, AI populate, clear and load (load resets history).
- `EmailBuilder/Root.vue`: Undo/Redo toolbar buttons, Cmd/Ctrl-Z, Shift-Cmd-Z (Ctrl-Y), emits `edit`; the page calls `draft.touch`, so an undo counts as an edit for autosave.
- `EmailComposePage.vue`: Desktop/Mobile toggle in the preview dialog (frame max-width 375px; same HTML, no request).
- Test: `tests/composables/useEmailBuilder-history.test.ts`.

Skipped / notes
- Cmd-Z inside a text field is left to the browser's own undo (keeps typing intact); the toolbar buttons undo field edits from anywhere.
- History lives in the builder instance; autosave doesn't remount it (key only changes on openContent). Not exercised in a browser.
- builder_canvas untouched; nothing about the field absence changed. No send queue files touched.

Verified: vitest on history, builder-history, email-builder-canvas, useEmailDraft, email-compose-phone, email-page: all pass. eslint clean on changed files. No typecheck.

Questions for Peter: none new.
