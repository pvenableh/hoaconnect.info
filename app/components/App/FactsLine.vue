<script setup lang="ts">
// A string `:is` does not find NuxtLink (it is imported per use, not registered
// globally), so the row rendered an inert <nuxtlink> element.
const NuxtLink = resolveComponent("NuxtLink");
/**
 * AppFactsLine — a sentence under the title: "13 people · in 6 units · 2 need
 * follow-up". Text only. A fact with `to` is a text link, never a pill. The
 * default slot replaces the generated sentence.
 */
import type { Fact } from "./header-types";
defineProps<{ facts?: Fact[] }>();
</script>

<template>
  <p class="facts-line type-meta">
    <slot>
      <template v-for="(fact, i) in facts" :key="`${fact.noun}-${i}`">
        <span v-if="i > 0" class="facts-line__sep" aria-hidden="true">·</span>
        <component
          :is="fact.to ? NuxtLink : 'span'"
          :to="fact.to"
          class="facts-line__fact"
          :class="{ 'facts-line__fact--link': fact.to }"
          :data-tone="fact.tone"
        >
          <strong>{{ fact.value }}</strong> {{ fact.noun }}
        </component>
      </template>
    </slot>
  </p>
</template>

<style scoped>
.facts-line {
  color: var(--theme-text-muted);
  margin-top: 0.25rem;
}
.facts-line__sep {
  margin: 0 0.375rem;
}
.facts-line__fact strong {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--theme-text-secondary);
}
.facts-line__fact--link:hover {
  text-decoration: underline;
  text-underline-offset: 2px;
}
[data-tone="warn"] strong {
  color: var(--warning);
}
[data-tone="bad"] strong {
  color: var(--destructive);
}
</style>
