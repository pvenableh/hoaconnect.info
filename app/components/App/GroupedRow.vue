<!--
  AppGroupedRow — one row of an <AppGroupedList>: a title, a meta line, an
  optional status dot and trailing text, the whole row the link when `to` is set.
-->
<script setup lang="ts">
// A string `:is` does not find NuxtLink (it is imported per use, not registered
// globally), so the row rendered an inert <nuxtlink> element.
const NuxtLink = resolveComponent("NuxtLink");
defineProps<{
  title: string;
  meta?: string;
  to?: string;
  /** Right-aligned text, e.g. a balance or an age. */
  trailing?: string;
  status?: "ok" | "warn" | "bad" | "neutral";
  statusLabel?: string;
}>();
</script>

<template>
  <component
    :is="to ? NuxtLink : 'div'"
    :to="to"
    class="grouped-row"
    :class="{ 'grouped-row--link ios-press': to }"
  >
    <span
      v-if="status"
      class="status-dot"
      :class="`status-dot--${status}`"
      role="img"
      :aria-label="statusLabel"
    />
    <span class="min-w-0 flex-1">
      <span class="type-card block truncate">{{ title }}</span>
      <span v-if="meta" class="type-meta block truncate">{{ meta }}</span>
    </span>
    <span v-if="trailing" class="type-meta grouped-row__trailing">{{ trailing }}</span>
    <Icon v-if="to" name="lucide:chevron-right" class="size-4 shrink-0 t-text-muted" />
  </component>
</template>

<style scoped>
.grouped-row {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.75rem calc(var(--card-inset) + 0.375rem);
  color: inherit;
  text-decoration: none;
}
.grouped-row__trailing {
  font-variant-numeric: tabular-nums;
}
</style>
