<!--
  AppSelectContent — a select's option list: thick Liquid Glass.
  Pair it with <AppSelectTrigger>.

  The stock shadcn-vue <SelectContent> (left as shipped in app/components/ui/, so it can
  be updated by re-pulling it) wearing the workspace material. `.glass-surface`
  paints its background, border and shadow unlayered, so it beats the stock
  `bg-*`, `border` and `shadow-*` utilities; its radius is layered, so the
  rounded-* here replaces the stock one (tailwind-merge).

  Use <AppSelectContent> in the app; <SelectContent> only inside ui/. Every other prop and
  listener (align, side-offset, …) falls through to the stock component.

  z-[80]: above AppBottomSheet (z-index 70), as ConfirmDialog is. The stock
  list is z-50 and reka copies it to the teleported wrapper, so a Select inside
  a sheet opened under the sheet, out of sight and out of reach.
-->
<script setup lang="ts">
import type { HTMLAttributes } from "vue";
import { SelectContent } from "@/components/ui/select";
import { cn } from "@/lib/utils";

const props = defineProps<{
  class?: HTMLAttributes["class"];
}>();
</script>

<template>
  <SelectContent :class="cn('lg lg--thick chrome-float relative rounded-[24px] border-0 p-[8px] z-[80]', props.class)">
    <slot />
  </SelectContent>
</template>
