<script setup lang="ts">
/**
 * The one dialog for a stale save (docs/plan-inbox-and-presence.md §3.2),
 * opened by `useSaveGuard`. Mounted once, in app.vue. Wraps the stock
 * AlertDialog the way AppConfirmDialog does; ui/alert-dialog stays stock.
 * Esc or a click outside is "Review theirs": nothing is overwritten.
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
import { appButtonClasses } from "./button-variants";
import { useSaveConflict } from "#core/app/composables/useSaveGuard";

const { pending, choose } = useSaveConflict();

// Held so the content stays through the close animation.
const shown = ref(pending.value);
watch(pending, (p) => { if (p) shown.value = p; });

const open = computed({
  get: () => !!pending.value,
  set: (v) => { if (!v && pending.value) choose("theirs"); },
});

const who = computed(() => shown.value?.by || "Someone else");
const when = computed(() => {
  const at = shown.value?.at;
  if (!at) return "";
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
});
</script>

<template>
  <AlertDialog v-model:open="open">
    <AlertDialogContent
      v-if="shown"
      data-save-conflict-dialog
      class="lg lg--thick relative rounded-[32px] border-0 p-[20px] sm:max-w-md z-[80] pointer-events-auto"
    >
      <AlertDialogHeader>
        <AlertDialogTitle>{{ who }} saved changes while you were editing.</AlertDialogTitle>
        <AlertDialogDescription>
          <template v-if="when">Saved at {{ when }}. </template>Review theirs to see what changed (what you typed is copied first), or save yours over it.
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel :class="appButtonClasses({ variant: 'outline' })" data-conflict-theirs>Review theirs</AlertDialogCancel>
        <AppButton data-conflict-mine @click="choose('mine')">Save mine anyway</AppButton>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
