<!-- One ruled line of a sample screen: text on the left, a value or tag on the right. -->
<template>
  <div class="flex items-center justify-between gap-3 py-2.5 border-b t-border last:border-b-0">
    <span :class="muted ? 't-text-tertiary text-xs' : ''"><slot /></span>
    <span class="shrink-0"><slot name="end" /></span>
  </div>
</template>

<script setup lang="ts">
withDefaults(defineProps<{ muted?: boolean }>(), { muted: false });
</script>
