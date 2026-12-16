<!-- A small tracked-capitals tag on a sample screen. `strong` darkens it for the one that needs a look. -->
<template>
  <span
    class="inline-block border px-2 py-0.5 rounded-full text-xs uppercase tracking-[0.08em] whitespace-nowrap"
    :class="strong ? 't-text border-current' : 't-text-tertiary t-border-secondary'"
  >
    <slot />
  </span>
</template>

<script setup lang="ts">
withDefaults(defineProps<{ strong?: boolean }>(), { strong: false });
</script>
