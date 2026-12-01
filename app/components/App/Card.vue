<!--
  AppCard — HOA Connect's card: the stock shadcn-vue <Card> (left as shipped in
  app/components/ui/, so it can be updated by re-pulling it) wearing the
  workspace's solid content material, `ios-card` (plan §2.4: cards are content,
  and content is solid, not glass).

  `ios-card` lives in `@layer components`, and the stock card's own utilities
  (`border`, `rounded-xl`, `shadow-sm`, `bg-card`) are in the utilities layer,
  which wins; so the material's radius, ring and lift are restated
  below, unlayered, as a read of the one composition (earnest-ui.css, `.ios-card`).

  Use <AppCard> in the app; <Card> only inside ui/. CardHeader, CardTitle,
  CardContent and the rest are used as they are, inside it.
-->
<script setup lang="ts">
import type { HTMLAttributes } from "vue";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

const props = defineProps<{
  class?: HTMLAttributes["class"];
}>();
</script>

<template>
  <Card :class="cn('ios-card app-card', props.class)">
    <slot />
  </Card>
</template>

<style scoped>
/* The ground stays the stock `bg-card` utility, so a caller's tint
   (`bg-info/10`) still replaces it. The composition itself is `.ios-card`'s
   (`--card-rest`, `--card-lift`); only the property is restated here. */
.app-card {
  border: 0;
  border-radius: var(--card-radius);
  box-shadow: var(--card-rest);
}
.app-card:hover {
  box-shadow: var(--card-lift);
}
</style>
