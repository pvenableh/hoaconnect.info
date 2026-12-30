# H1: autosave, leave guard, builder drafts that reopen

Status 2026-12-30: code and tests done. **The schema change is written and not applied**, so blocks do not reopen on
the live database yet. Nothing was sent, pushed or merged.

## Schema change waiting for Peter's yes

One nullable JSON field, `builder_canvas`, on `hoa_emails` and on `hoa_email_templates`. No row is written and no
permission changes.

1. `pnpm add:email-canvas` (dry run, reads only). Read its permission lines: a role that lists its fields, rather than
   `*`, needs `builder_canvas` added, or its saved templates lose their blocks without a message.
2. `pnpm add:email-canvas --apply`
3. `pnpm generate:types`, then `pnpm snapshot:layout` (batched reads drop fields the snapshot does not know).

Script: `scripts/add-email-canvas-fields.ts`; the work and field spec: `scripts/lib/email-canvas-fields.ts`. The server
looks for the field and picks it up within a minute. Until then, saves leave the canvas out and a builder draft reopens
as MJML, as it does today.

## Built

- **`useEmailDraft`** (`core/app/composables/useEmailDraft.ts`): saves 1.5 s after the last change, one save at a time.
  Cmd-S saves at once. Send, Schedule and Save Draft wait for a save on its way. A failed save keeps the edits,
  shows "Couldn't save. Try again", and retries on the next change.
- **Leaving:** a route change saves first and asks only if that failed. A closing tab sends the save with `keepalive`,
  and shows the browser's "Leave site?" when that can't carry the last edits (over 60 KB, or a save already in flight).
- **Drafts only:** the composer does not autosave a scheduled, sending or sent email, and `save.post.ts` refuses one too
  (409 `not_a_draft`). An autosave never writes the status, schedule or web slug.
- **Unfinished drafts:** one with no subject is stored as "Untitled email" and reopens with the subject empty. The web
  slug is made at Save Draft, Schedule or Send, not from a half-typed subject.
- **Reload:** a new email's first save puts `?id=` in the address, so a reload opens the same draft.
- **Canvas:** each stored block keeps a copy of its library source, so a reopened email assembles to the same MJML even
  if the library changes. Editing the content outside the builder drops the canvas.

## Skipped, and why

- **Autosave in the NoticeComposer** (phones and Quick notice): it has its own form and save, and H1 names the composer.
- **Resend and retry drafts** (`email-resend-draft.ts`) do not copy the canvas, so they open as MJML. H2 covers duplicating.
- **A leave guard for edits to a scheduled email:** they are lost on leaving, as today.

## Verified

- Vitest: 13 files, 165 tests passed, covering this change and the email routes around it. New: `useEmailDraft`,
  `email-canvas`, `email-autosave`, `email-builder-canvas`, `add-email-canvas-fields`, and autosave cases in
  `email-compose-phone`.
- ESLint on the changed files is clean; the pre-commit audits pass. Prettier's reformatting of the existing files is
  its own commit (`bd24126e`).
- **Not verified:** no typecheck was run (the conductor runs it). Nothing was tried in a real browser, because the
  worktree's `.env` may point at live data. By hand, check closing a tab mid-edit, Cmd-S, and a builder draft after the apply.

## Limits

- If a closing tab's `keepalive` save is refused by the server (someone else changed the draft, or an outage), those last
  edits are lost: the page is gone and can't ask.
- The check for someone else's changes runs on drafts opened by id, as before. A new email in its first sitting saves
  without it.

## Questions for Peter

1. May the schema change above be applied?
2. Scheduling an email drops its CC and BCC: the composer has never sent them with Schedule. This phase left it alone
   because fixing it changes who gets mail. Should H5 fix it?
3. Cancel on a new email now leaves a saved draft behind, because leaving saves. Is that right, or should Cancel offer to
   discard it?

## Schema applied

The `builder_canvas` field is now applied to `hoa_emails` and `hoa_email_templates` in Directus. Types (`core/types/directus.ts`) and the layout snapshot were regenerated, and the H1 canvas tests pass (7 files, 60 tests).
