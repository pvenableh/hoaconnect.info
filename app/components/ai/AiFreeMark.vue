<!--
  AiFreeMark: the other side of AiSpendMark (docs/plan-ai-companion.md §3.4).

  "Free · from your records", only where someone might assume a cost: Worth a
  look, a records answer, guided search with AI off. It is not for every free
  control (most of the app is free and says nothing). The words are visible, so
  there is no tip to reach: a screen reader reads them as they stand.

  Props:
    label   the visible words (default "Free · from your records")
    muted   dim it for dense chrome (default true)
-->
<script setup lang="ts">
withDefaults(defineProps<{ label?: string; muted?: boolean }>(), { label: "Free · from your records", muted: true });
</script>

<template>
  <span
    class="ai-free-mark inline-flex items-center gap-1 align-middle"
    :class="{ 'opacity-80': muted }"
    title="No AI credits are spent. This comes from your community's own records."
    data-ai-mark="free"
  >
    <Icon name="lucide:database" class="ai-free-mark__icon" aria-hidden="true" />
    <span class="type-micro">{{ label }}</span>
  </span>
</template>

<style scoped>
.ai-free-mark {
  color: var(--success, currentColor);
}
.ai-free-mark__icon {
  width: 0.75rem;
  height: 0.75rem;
}
</style>
