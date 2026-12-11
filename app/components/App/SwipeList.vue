<!--
  AppSwipeList — the list around AppSwipeRows (docs/plan-ux-rollout.md 2.3, W0.3).
  One pointerdown listener on this element serves every row inside it (window
  listeners only while a finger is down), and only one row is open at a time:
  opening one, or touching another row or outside the list, closes the last.
  Renders `as` (a `ul` by default, so rows are `li`); no styling of its own.
-->
<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { provideSwipeList } from "#core/app/composables/useSwipeRow";

withDefaults(defineProps<{ as?: string }>(), { as: "ul" });

const root = ref<HTMLElement | null>(null);
const ctx = provideSwipeList();
let detach: (() => void) | null = null;
onMounted(() => {
  if (root.value) detach = ctx.attach(root.value);
});
onBeforeUnmount(() => detach?.());
</script>

<template>
  <component :is="as" ref="root" data-swipe-list>
    <slot />
  </component>
</template>
