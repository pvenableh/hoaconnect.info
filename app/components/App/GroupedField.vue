<!--
  AppGroupedField — one label and value row of an <AppGroupedList as="dl">: a
  record's fields as grouped inset rows (docs/plan-ux-rollout.md 2.9, Records).
  The label is muted on the left, the value on the right; the default slot
  replaces `value` (a link, a status dot). `mono` for references.
-->
<script setup lang="ts">
defineProps<{
  label: string;
  value?: string | number | null;
  mono?: boolean;
  /** Bold, tabular value: the amount on a receipt. */
  strong?: boolean;
}>();
</script>

<template>
  <div class="grouped-field text-sm">
    <dt class="grouped-field__label">{{ label }}</dt>
    <dd class="grouped-field__value" :class="{ 'font-mono text-xs': mono, 'grouped-field__value--strong': strong }">
      <slot>{{ value }}</slot>
    </dd>
  </div>
</template>

<style scoped>
.grouped-field {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.75rem calc(var(--card-inset) + 0.375rem);
}
.grouped-field__label {
  flex-shrink: 0;
  color: var(--theme-text-muted);
}
.grouped-field__value {
  min-width: 0;
  text-align: right;
  color: var(--theme-text-primary);
  overflow-wrap: anywhere;
}
.grouped-field__value--strong {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
</style>
