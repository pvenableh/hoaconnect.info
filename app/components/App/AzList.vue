<!--
  AppAzList — a lookup list (docs/plan-ux-rollout.md 2.9 "Member management",
  W8.2): a sticky search field, then the rows grouped A–Z under small letter
  headings, each letter one grouped inset list. Grouping and search are the
  caller's (core/shared/people/az-groups: `azGroups`, `matchesQuery`), so the
  same rows feed a phone list and a desk table.

    <AppAzList v-model:query="q" :groups="groups" search-label="Search members" :row-key="(m) => m.id">
      <template #row="{ row }"><AppGroupedRow :title="row.name" :to="…" /></template>
    </AppAzList>
-->
<script setup lang="ts" generic="T">
import type { AzGroup } from "#core/shared/people/az-groups";

defineProps<{
  groups: AzGroup<T>[];
  rowKey: (row: T) => string | number;
  /* A group with letter "" is drawn without a heading (one list in another order). */
  /** The search field's label (also its placeholder). Omit for no search. */
  searchLabel?: string;
  emptyTitle?: string;
  emptyDescription?: string;
}>();
const query = defineModel<string>("query", { default: "" });
</script>

<template>
  <div class="az-list" data-testid="az-list">
    <div v-if="searchLabel" class="az-list__search">
      <label class="sr-only" for="az-list-search">{{ searchLabel }}</label>
      <div class="relative">
        <Icon name="lucide:search" class="size-4 t-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
        <AppInput id="az-list-search" v-model="query" type="search" enterkeyhint="search" :placeholder="searchLabel" class="pl-9" data-testid="az-list-search" />
      </div>
      <!-- A Filter button and its chips sit under the search, in the same sticky band. -->
      <div v-if="$slots.toolbar" class="az-list__toolbar"><slot name="toolbar" /></div>
    </div>
    <AppGroupedList v-if="!groups.length" :empty="true" empty-icon="lucide:search" :empty-title="emptyTitle ?? 'No one matches'" :empty-description="emptyDescription" />
    <section v-for="g in groups" :key="g.letter || 'all'" class="az-list__group" :aria-labelledby="g.letter ? `az-${g.letter}` : undefined">
      <h3 v-if="g.letter" :id="`az-${g.letter}`" class="az-list__letter type-meta">{{ g.letter }}</h3>
      <AppGroupedList as="ul">
        <li v-for="row in g.rows" :key="rowKey(row)" data-record-row>
          <slot name="row" :row="row" />
        </li>
      </AppGroupedList>
    </section>
  </div>
</template>

<style scoped>
.az-list {
  display: grid;
  gap: 0.75rem;
}
/* The search stays in reach while the list scrolls under it. */
.az-list__search {
  position: sticky;
  top: var(--app-chrome-h, 4rem);
  z-index: 5;
  padding-block: 0.5rem;
  background: var(--theme-bg-primary);
}
.az-list__toolbar {
  margin-top: 0.5rem;
}
.az-list__group {
  display: grid;
  gap: 0.25rem;
}
.az-list__letter {
  padding-inline: calc(var(--card-inset, 0.75rem) + 0.375rem);
  font-weight: 600;
}
</style>
