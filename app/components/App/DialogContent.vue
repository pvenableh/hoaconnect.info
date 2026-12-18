<!--
  AppDialogContent — a dialog pane: thick Liquid Glass (`.lg .lg--thick`), radius 32, padding 20. The overlay
  behind it gets its glass from the stock data-slot (earnest-ui.css), since the
  stock DialogContent renders it inside itself.

  The stock shadcn-vue <DialogContent> (left as shipped in app/components/ui/, so it can
  be updated by re-pulling it) wearing the workspace material. `.glass-surface`
  paints its background, border and shadow unlayered, so it beats the stock
  `bg-*`, `border` and `shadow-*` utilities; its radius is layered, so the
  rounded-* here replaces the stock one (tailwind-merge).

  A save running inside (useSaving, docs/spec-saving-state.md) holds the dialog
  open: Escape, a press outside and the ✕ wait for the answer, as in a sheet.

  Use <AppDialogContent> in the app; <DialogContent> only inside ui/. Every other prop and
  listener (align, side-offset, …) falls through to the stock component.
-->
<script setup lang="ts">
import { ref, type HTMLAttributes } from "vue";
import { DialogContent } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

const props = defineProps<{
  class?: HTMLAttributes["class"];
}>();

const live = ref<HTMLElement | null>(null);
function hold(e: Event) {
  if (live.value?.closest("[data-saving-active]")) e.preventDefault();
}
</script>

<template>
  <DialogContent
    :class="cn('lg lg--thick relative rounded-[32px] border-0 p-[20px]', props.class)"
    data-saving-scope
    @escape-key-down="hold"
    @interact-outside="hold"
  >
    <slot />
    <p ref="live" class="sr-only" role="status" data-saving-live />
  </DialogContent>
</template>
