<!-- The card every sample screen sits in. Presentational: read as one picture by a screen reader. -->
<template>
  <div
    class="t-card border t-border p-5 text-sm t-text"
    role="img"
    :aria-label="label"
  >
    <slot />
  </div>
</template>

<script setup lang="ts">
defineProps<{ label: string }>();
</script>
