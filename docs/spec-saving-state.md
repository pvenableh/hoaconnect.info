# Spec: one saving state for the whole app

`docs/plan-payments-easy.md` §14, first item (Peter, 2026-12-14). Built 2026-12-15.

Peter was adding a bank account and the form emptied while Stripe answered. Every screen had its
own "saving" flag: about 250 of them, most leaving the fields live, some letting a press send twice,
a few losing what was typed when the save failed. Now there is one.

**The rule a person sees:** what you typed stays, the form holds still, the button you pressed says
"Saving…", then you see the result. If it failed, the message shows over what you typed and you can
try again.

## 1. The shared piece

| Piece | Where | What it does |
|---|---|---|
| `useSaving()` | `core/app/composables/useSaving.ts` | Runs the save: one at a time, freeze, focus, announcement, thaw |
| `saving`, `saving-label` | `AppButton`, `ActionButton` | The pressed button's "Saving…", no narrower than its own label |
| The hold | `AppBottomSheet` | A sheet with a save running inside it cannot be dismissed. No prop needed |
| The hold | `AppDialogContent` | The same, for the dialogs still in use |
| `prompt({ save })` | `useConfirm()` | A prompt that writes before it closes, so a refusal keeps the typed reason |
| `useFirstLoad()` | `core/app/composables/useFirstLoad.ts` | A reread after a save is not a first load, so the skeleton doesn't come back |

```vue
<script setup lang="ts">
const saving = useSaving();
async function save() {
  if (!valid.value) return;
  await saving.run(async () => {
    try {
      await $fetch(…);
      toast.success("Saved");
      emit("update:open", false);
    } catch (e: any) {
      error.value = e?.data?.message || "Could not save";
    }
  });
}
</script>

<template>
  <form :ref="saving.root" @submit.prevent="save">
    …
    <AppButton type="button" variant="outline" @click="close">Cancel</AppButton>
    <AppButton type="submit" :saving="saving.is()" :disabled="!valid">Save</AppButton>
  </form>
</template>
```

## 2. How it behaves

**Several buttons.** Each has a key: `saving.run("decline", …)` and `:saving="saving.is('decline')"`.
Only the pressed one changes its label; the others freeze.

**Rows that save on their own.** `useSaving({ rows: true })`, with the row's id as the key. Rows
save side by side, each once. A row with several buttons names the pressed one
(`{ button: "remove" }`, `saving.is(id, "remove")`). Rows are not frozen: the row's other controls
take `:disabled="saving.is(id)"`.

**Pickers and switches that save as they change.** `{ choice: value }` and
`saving.choice(key, current)` keep the new value on screen until the reread lands. On a failure the
old value returns with the message.

**The freeze.** Every control under `saving.root` gets `inert`, not `disabled`: Vue never manages it,
so it can't fight a screen's own `:disabled`, and it also holds the rich text editor, the stock
selects and switches, and labels. The value stays and the field dims. Fields drawn during the save
freeze too. Links stay live, so nobody is stuck on a page behind a slow save. In a sheet the freeze
covers the whole sheet, because its footer sits outside the form.

**A second press.** `run` checks before it awaits anything, so a double click, Enter on Enter, or
⌘↩ does nothing while a save runs. This is a courtesy to the person; money writes keep their
server-side replay keys.

**A save that finishes half.** When the first write worked and a later one failed (the person was
added, their home was not), the form goes on as an edit of what was made, so pressing Save again
never makes a second one.

**Failure.** `run` always thaws, whether the work threw or not, and never swallows the error. The
screen shows it as it did before. Nothing typed is cleared until the save has worked.

**Closing a sheet.** Held until the answer: Escape, the backdrop, ✕, a drag and Cancel all wait, as
the approval sheet already did. `:persistent` remains for sheets that are never dismissed that way.
A page or slide-over can still be left; the write goes on, and its toast arrives wherever the
person is.

**Stripe's fields** are Stripe's own iframe and can't be frozen from here. Everything around them is,
and the press is guarded.

**Focus.** The pressed button is `aria-disabled`, not `disabled`, because a disabled button drops
keyboard focus. If Enter was pressed in a field, focus waits on the button and then returns to the
field. It does not return under a finger: the keyboard would rise over the message.

**Screen readers.** The button is `aria-busy` and renamed; "Saving…" is announced once through a
polite live region (the sheet's own inside a sheet, since `aria-modal` hides the page's). Errors
keep `role="alert"` or the toast.

**Reduced motion.** Nothing moves: the label changes and the fields dim, with no transition. The
spinner that sat in many buttons is gone; an icon-only `ActionButton` keeps its small one.

**A silent app update** waits for a running save, through `useUnsavedWork`.

**A reread must not blank the page.** Many "the form went blank" cases were not the save but the
read after it: `v-if="pending"` drew the skeleton again. Use `pending && !data`, or `useFirstLoad`
where the data starts as a list or an object.

## 3. Choices made here

- **The bank account numbers stay in the form until the account is added.** `spec-fund-routing.md`
  had them cleared as soon as Stripe answered, which is what emptied the form. They still go only to
  Stripe, are never logged, and are cleared when the account is added or the sheet closes. A refusal
  by our server used to lose them.
- **Not a save, so not moved:** an AI draft, reading a file, a preview, a search, a first load.
  Their screens keep their own state.
- **Not moved, because nothing waits:** a write shown as done at once with Undo or a rollback (turn
  off autopay, a reaction, a card dragged on a board, the moderation queue).

## 4. The inventory

Every screen is in `docs/spec-saving-state-inventory.md`: what it saves, how it saved before, what
went wrong, and what it does now. 276 files: 259 moved or fixed, 17 not, each with its reason.

## 5. Keeping it

`pnpm audit:saving-states` counts screens that keep their own saving flag or write their own
"Saving…". It found 248 in 193 files before this work and 0 after, and the gate is 0. Work that is
not a save is tagged `allow-saving-state: <why>`. The audit reads names, so it won't see a flag
called something new, or a save with no state at all.

## 6. Left for later

Found on the way and not part of this:

- Editing a comment deletes its attachments and mentions (`useComments.ts`).
- **Fixed 2026-12-15.** Opening the platform subscription's card form created the subscription, so
  leaving and coming back was refused. An unpaid attempt is now reused or replaced, and nothing is
  recorded until payment (`core/server/utils/platform-checkout.ts`).
- Changing who attended an existing meeting says it saved but is never sent; there is no route.
- Saving notification preferences replaces the whole list on the server, so two devices can
  overwrite each other.
- Approving an assistant proposal marks it decided only after it has run. The screen sends it once;
  two people at once are not guarded on the server.
- A single charge, and Opening's first setup, have no key to make a retry safe after a lost answer.
- Editing a dues plan is several writes; a failure half way leaves some of them.
- An email domain is removed, and selected files are deleted, without asking first.
- The rich text editor can be saved while a picture in it is still uploading.
