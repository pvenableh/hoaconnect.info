<!--
  AppSummaryStrip — a Summary strip (plan §3.5): a page's figures side by side on
  ONE surface, not one card each. At most 96 px tall on a phone; the figures sit in
  equal columns and, when they do not fit, scroll sideways rather than wrapping.
  With no items it says so in one quiet line.
-->
<script setup lang="ts">
// A string `:is` does not find NuxtLink (it is imported per use, not registered
// globally), so the row rendered an inert <nuxtlink> element.
const NuxtLink = resolveComponent("NuxtLink");
defineProps<{
  /** `to` makes the figure a link (it taps through to the page that owns it). */
  items: { label: string; value: string | number; tone?: "default" | "bad"; to?: string; hint?: string }[];
  loading?: boolean;
}>();
</script>

<template>
  <div class="summary-strip ios-card" role="group" aria-label="Summary">
    <p v-if="!items.length && !loading" class="type-meta summary-strip__empty">
      Nothing to total yet.
    </p>
    <template v-else>
      <component
        :is="item.to ? NuxtLink : 'div'"
        v-for="item in items"
        :key="item.label"
        :to="item.to"
        class="summary-strip__item"
        :class="{ 'summary-strip__item--link ios-press': item.to }"
      >
        <div v-if="loading" class="river-skeleton h-6 w-12" />
        <p
          v-else
          class="summary-strip__value type-section"
          :class="{ 'summary-strip__value--bad': item.tone === 'bad' }"
        >
          {{ item.value }}
        </p>
        <p class="type-meta truncate">{{ item.label }}</p>
        <p v-if="item.hint" class="type-meta truncate summary-strip__hint">{{ item.hint }}</p>
      </component>
    </template>
  </div>
</template>

<style scoped>
.summary-strip {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(6rem, 1fr);
  max-height: 96px;
  padding: 0.625rem 0;
  overflow-x: auto;
  scrollbar-width: none;
}
.summary-strip::-webkit-scrollbar {
  display: none;
}
.summary-strip__item {
  min-width: 0;
  padding: 0 calc(var(--card-inset) + 0.25rem);
}
.summary-strip__item + .summary-strip__item {
  border-left: 0.5px solid color-mix(in srgb, var(--theme-border-primary) 70%, transparent);
}
.summary-strip__item--link {
  color: inherit;
  text-decoration: none;
}
.summary-strip__hint {
  font-size: 0.7rem;
}
.summary-strip__value {
  font-variant-numeric: tabular-nums;
  line-height: 1.15;
}
.summary-strip__value--bad {
  color: var(--destructive);
}
.summary-strip__empty {
  padding: 0.25rem 1rem;
}
</style>
