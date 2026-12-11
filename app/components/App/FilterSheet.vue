<!--
  AppFilterSheet — a list's filters and sort on a phone (docs/plan-ux-rollout.md
  W5.2, 2.9 "Bulk and filters on a phone"): one `Filter` button (with how many
  are set) opening a medium sheet with the page's filter fields and a Sort
  choice; each applied filter shows under the search as a chip that removes it.
  The desk keeps its inline Filters control; this is the phone's form.

  The fields are the default slot (Selects, a segmented control); they write
  the page's own models, so the list refilters live and Done only closes.

    <AppFilterSheet
      :chips="[{ key: 'status', label: 'Overdue' }]"
      :sort-items="[{ value: 'due:asc', label: 'Due, soonest first' }]"
      v-model:sort="sortValue"
      @remove="(key) => …"
      @clear="…"
    >
      <Select v-model="filters.type">…</Select>
    </AppFilterSheet>
-->
<script setup lang="ts">
export interface FilterChip {
  key: string;
  label: string;
}

const props = withDefaults(
  defineProps<{
    chips: FilterChip[];
    /** The sheet's title. */
    title?: string;
    /** Sort choices; leave out for a list with no sort. The first is the default. */
    sortItems?: { value: string; label: string }[];
  }>(),
  { title: "Filter", sortItems: () => [] },
);
const emit = defineEmits<{ remove: [key: string]; clear: [] }>();
const open = defineModel<boolean>("open", { default: false });
const sort = defineModel<string>("sort", { default: "" });

const sortChoice = computed({
  get: () => sort.value || props.sortItems[0]?.value || "",
  set: (v: string) => (sort.value = v),
});
const sortNotDefault = computed(() => !!sort.value && sort.value !== props.sortItems[0]?.value);
const setCount = computed(() => props.chips.length);

function clearAll() {
  emit("clear");
  if (props.sortItems.length) sort.value = props.sortItems[0]!.value;
}
</script>

<template>
  <div class="app-filter-sheet" data-testid="filter-sheet-bar">
    <AppButton
      variant="outline"
      class="app-filter-sheet__open"
      :aria-label="setCount ? `Filter, ${setCount} set` : 'Filter'"
      data-testid="filter-sheet-open"
      @click="open = true"
    >
      <Icon name="lucide:sliders-horizontal" class="size-4 mr-1.5" aria-hidden="true" />
      Filter<span v-if="setCount" class="tabular-nums">&nbsp;· {{ setCount }}</span>
    </AppButton>

    <AppBottomSheet v-model:open="open" :title="title" :detents="['medium', 'large']" :confirm-discard="false">
      <div class="app-filter-sheet__fields" data-testid="filter-sheet-fields">
        <slot />
        <div v-if="sortItems.length" class="app-filter-sheet__field">
          <Label for="filter-sheet-sort" class="type-label t-text-muted">Sort</Label>
          <Select v-model="sortChoice">
            <AppSelectTrigger id="filter-sheet-sort" class="w-full rounded-md" data-testid="filter-sheet-sort">
              <SelectValue />
            </AppSelectTrigger>
            <AppSelectContent>
              <SelectItem v-for="s in sortItems" :key="s.value" :value="s.value">{{ s.label }}</SelectItem>
            </AppSelectContent>
          </Select>
        </div>
      </div>
      <template #footer>
        <AppButton v-if="chips.length || sortNotDefault" variant="outline" data-testid="filter-sheet-clear" @click="clearAll">
          Clear Filters
        </AppButton>
        <AppButton data-testid="filter-sheet-done" @click="open = false">Done</AppButton>
      </template>
    </AppBottomSheet>
  </div>
  <div v-if="chips.length" class="app-filter-sheet__chips" role="group" aria-label="Applied filters">
    <!-- allow-pill: selected-filter chip (removes its filter), docs/plan-ux-rollout.md W5.2 -->
    <AppButton
      v-for="c in chips"
      :key="c.key"
      variant="secondary"
      size="sm"
      class="rounded-full"
      :aria-label="`Remove filter: ${c.label}`"
      :data-testid="`filter-chip-${c.key}`"
      @click="emit('remove', c.key)"
    >
      {{ c.label }}
      <Icon name="lucide:x" class="size-3.5 ml-1" aria-hidden="true" />
    </AppButton>
  </div>
</template>

<style scoped>
.app-filter-sheet__open {
  min-height: 44px;
}
.app-filter-sheet__chips {
  display: flex;
  flex: 1 0 100%;
  flex-wrap: wrap;
  gap: 0.375rem;
}
.app-filter-sheet__fields {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  padding-block: 0.5rem;
}
.app-filter-sheet__field {
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
}
/* The page's desk-sized fields fill the sheet. */
.app-filter-sheet__fields :deep(button[role="combobox"]),
.app-filter-sheet__fields :deep(input) {
  width: 100%;
  min-height: 44px;
}
</style>
