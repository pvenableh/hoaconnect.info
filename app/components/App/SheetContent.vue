<!--
  AppSheetContent — HOA Connect's side sheet: the stock shadcn-vue <SheetContent>
  (left as shipped in app/components/ui/, so it can be updated by re-pulling it)
  wearing the strong glass pane. Its corners are square on every side (Peter,
  2026-12-31); dialogs and the bottom sheet keep their rounded ones.

  The overlay's glass comes from its stock data-slot (earnest-ui.css).

  The stock new-york-v4 pane is an unpadded flex column whose header and footer
  pad themselves. The workspace's sheets are written as a padded block (body
  content follows the header with its own `mt-*`), so `block p-[20px]` restores that;
  <AppSheetHeader> drops the header's own padding to match.

  Use <AppSheetContent> in the app; <SheetContent> only inside ui/. Sheet,
  SheetHeader, SheetTitle and the rest are used as they are, around and inside it.
-->
<script setup lang="ts">
import type { HTMLAttributes } from "vue";
import { SheetContent } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

type SheetSide = "top" | "right" | "bottom" | "left";

const props = withDefaults(
  defineProps<{
    side?: SheetSide;
    class?: HTMLAttributes["class"];
  }>(),
  { side: "right" },
);
</script>

<template>
  <SheetContent
    :side="props.side"
    :class="cn('lg lg--thick block border-0 p-[20px]', props.class)"
  >
    <slot />
  </SheetContent>
</template>
