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

**Failure.** `run` always thaws, whether the work threw or not, and never swallows the error. The
screen shows it as it did before. Nothing typed is cleared until the save has worked.

**Closing a sheet.** Held until the answer: Escape, the backdrop, ✕, a drag and Cancel all wait, as
the approval sheet already did. `:persistent` remains for sheets that are never dismissed that way.
A page or slide-over can still be left; the write goes on, and its toast arrives wherever the
person is.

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
