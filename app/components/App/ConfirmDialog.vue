<script setup lang="ts">
/**
 * The one host for `useConfirm()` — mounted once in app.vue, next to the
 * Toaster. Nothing else should render this; call `useConfirm().confirm()`.
 *
 * Built on the stock `AlertDialog`, dressed in glass here (role="alertdialog", focus trapped, Esc and
 * Cancel both answer "no"). The action is a plain Button rather than
 * `AlertDialogAction`, because that part hard-codes the primary tier and a
 * destructive confirm must read as destructive.
 *
 * Focus lands on Cancel, not on the action: Enter on a destructive dialog that
 * opened under your hands should be the safe answer. A prompt is the exception:
 * focus lands in its field, since typing is what it asks for. Enter accepts a
 * one-line field; a multi-line one takes Ctrl/⌘+Enter.
 *
 * A prompt with `save` writes before it closes: the text stays, frozen, while
 * it runs, and a refusal shows here over it (docs/spec-saving-state.md).
 */
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Label } from "@/components/ui/label";
import { appButtonClasses } from "./button-variants";
import { promptTextOk } from "#core/app/composables/useConfirm";
import { failureReason } from "#core/shared/failure-reason";

const { current, settle } = useConfirm();

// Held separately from `current` so the content stays rendered through the
// close animation instead of blanking the frame it starts.
const shown = ref<NonNullable<typeof current.value> | null>(null);
const text = ref("");
const fieldWrap = ref<HTMLElement | null>(null);
const saving = useSaving();
const error = ref("");
function holdField(el: unknown) {
  fieldWrap.value = el as HTMLElement | null;
  saving.root(el as HTMLElement | null);
}

function focusField() {
  const el = fieldWrap.value?.querySelector<HTMLInputElement | HTMLTextAreaElement>("input, textarea");
  if (!el) return false;
  el.focus();
  el.select();
  return true;
}

watch(
  current,
  (next, prev) => {
    if (!next) return;
    shown.value = next;
    text.value = next.field?.defaultValue ?? "";
    error.value = "";
    // A prompt that follows another dialog in the queue opens no new dialog,
    // so the open-focus hook below does not run for it.
    if (next.kind === "prompt" && prev) nextTick(focusField);
  },
  { immediate: true },
);

const open = computed({
  get: () => !!current.value,
  set: (v: boolean) => {
    if (!v && current.value && !saving.active.value) settle(current.value.id, false);
  },
});

const canAccept = computed(() => promptTextOk(shown.value?.field, text.value));

const accept = () => {
  const dialog = current.value;
  if (!dialog || !canAccept.value) return;
  const write = dialog.field?.save;
  if (!write) return settle(dialog.id, true, dialog.kind === "prompt" ? text.value : undefined);
  void saving.run(async () => {
    error.value = "";
    try {
      await write(text.value.trim());
      settle(dialog.id, true, text.value);
    } catch (e: any) {
      error.value = failureReason(e, "That didn't work.");
    }
  });
};

function onOpenFocus(e: Event) {
  if (shown.value?.kind !== "prompt") return;
  e.preventDefault();
  // reka-ui's AlertDialogContent focuses Cancel on a nextTick of its own,
  // queued after this handler; a task runs after every microtask, so the
  // field ends up with focus.
  setTimeout(focusField, 0);
}

function onFieldKeydown(e: KeyboardEvent) {
  if (e.key !== "Enter" || e.isComposing) return;
  if (shown.value?.field?.multiline && !(e.metaKey || e.ctrlKey)) return;
  e.preventDefault();
  accept();
}
</script>

<template>
  <AlertDialog v-model:open="open">
    <!-- z-[80]: above AppBottomSheet (z-index 70), so a confirm asked from inside a
         sheet is seen; at the primitive's z-50 it opened hidden behind it (2026-11-17).
         The glass is put on here; ui/alert-dialog stays stock. `.glass-surface` is
         unlayered, so it beats the stock bg-background / border / shadow-lg; its
         radius is layered, so rounded-2xl replaces the stock rounded-lg. The
         overlay's glass comes from its data-slot (earnest-ui.css).
         pointer-events-auto: the modal sets `pointer-events: none` on body and the
         content never received reka's inline `auto`, so it inherited `none` and the
         overlay took every click; only the keyboard worked (2026-12-03). -->
    <AlertDialogContent
      v-if="shown"
      data-confirm-dialog
      data-saving-scope
      class="lg lg--thick relative rounded-[32px] border-0 p-[20px] sm:max-w-md z-[80] pointer-events-auto"
      @open-auto-focus="onOpenFocus"
    >
      <AlertDialogHeader>
        <AlertDialogTitle>{{ shown.title }}</AlertDialogTitle>
        <AlertDialogDescription v-if="shown.body">{{ shown.body }}</AlertDialogDescription>
      </AlertDialogHeader>
      <div v-if="shown.field" :ref="holdField" class="space-y-2" data-confirm-field>
        <Label v-if="shown.field.label" :for="`confirm-field-${shown.id}`">{{ shown.field.label }}</Label>
        <AppTextarea
          v-if="shown.field.multiline"
          :id="`confirm-field-${shown.id}`"
          v-model="text"
          :placeholder="shown.field.placeholder"
          :maxlength="shown.field.maxLength"
          :aria-label="shown.field.label ? undefined : shown.title"
          rows="3"
          @keydown="onFieldKeydown"
        />
        <AppInput
          v-else
          :id="`confirm-field-${shown.id}`"
          v-model="text"
          :placeholder="shown.field.placeholder"
          :maxlength="shown.field.maxLength"
          :aria-label="shown.field.label ? undefined : shown.title"
          @keydown="onFieldKeydown"
        />
        <p v-if="error" role="alert" class="text-sm text-destructive">{{ error }}</p>
      </div>
      <p class="sr-only" role="status" data-saving-live />
      <AlertDialogFooter>
        <!-- Stock Cancel applies the stock outline itself; the pill + pane are added here. -->
        <AlertDialogCancel v-if="shown.kind !== 'alert'" :class="appButtonClasses({ variant: 'outline' })">
          {{ shown.cancelLabel }}
        </AlertDialogCancel>
        <AppButton
          :variant="shown.destructive ? 'destructive' : 'default'"
          :saving="saving.is()"
          :disabled="!canAccept"
          data-confirm-action
          @click="accept"
        >
          {{ shown.confirmLabel }}
        </AppButton>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
