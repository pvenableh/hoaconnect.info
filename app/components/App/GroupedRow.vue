<!--
  AppGroupedRow — one row of an <AppGroupedList>: a title, a meta line, an
  optional status dot and trailing text, the whole row the link when `to` is set,
  or a button when `button` is set (a settings row that opens a sheet: listen
  with @click). `accent` draws the title in the accent colour (an "Add …" row).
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
  /** The row is a button (opens a sheet); the chevron shows, as on a link. */
  button?: boolean;
  /** An action row ("Add a vehicle"): the title in the accent colour, a leading icon. */
  icon?: string;
  accent?: boolean;
}>();
</script>

<template>
  <component
    :is="to ? NuxtLink : button ? 'button' : 'div'"
    :to="to"
    :type="button && !to ? 'button' : undefined"
    class="grouped-row"
    :class="{ 'grouped-row--link ios-press': to || button, 'grouped-row--button': button && !to }"
  >
    <Icon v-if="icon" :name="icon" class="size-4 shrink-0" :class="accent ? 't-text-accent' : 't-text-muted'" />
    <span
      v-if="status"
      class="status-dot"
      :class="`status-dot--${status}`"
      role="img"
      :aria-label="statusLabel"
    />
    <span class="min-w-0 flex-1">
      <span class="type-card block truncate" :class="{ 't-text-accent': accent }">{{ title }}</span>
      <span v-if="meta" class="type-meta block truncate">{{ meta }}</span>
    </span>
    <span v-if="trailing" class="type-meta grouped-row__trailing">{{ trailing }}</span>
    <slot name="trailing" />
    <Icon v-if="(to || button) && !accent" name="lucide:chevron-right" class="size-4 shrink-0 t-text-muted" />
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
.grouped-row--button {
  width: 100%;
  text-align: left;
  background: none;
  border: 0;
  font: inherit;
  cursor: pointer;
}
.grouped-row--link:focus-visible {
  outline: 2px solid var(--theme-accent-primary);
  outline-offset: -2px;
}
.grouped-row__trailing {
  font-variant-numeric: tabular-nums;
}
</style>
