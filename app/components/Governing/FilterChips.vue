<!--
  GoverningFilterChips — the filters applied on a phone, as removable chips
  under the search (docs/ux-standards.md "Phone-first": one Filter button opens
  a sheet; what it applied shows here). Each chip clears its own filter.
-->
<script setup lang="ts">
export interface FilterChip {
  key: string;
  label: string;
}
defineProps<{ chips: FilterChip[] }>();
const emit = defineEmits<{ remove: [key: string] }>();
</script>

<template>
  <ul v-if="chips.length" class="flex flex-wrap gap-1.5" aria-label="Applied filters" data-testid="filter-chips">
    <li v-for="chip in chips" :key="chip.key">
      <AppButton
        variant="secondary"
        size="sm"
        class="h-8 gap-1 max-w-full"
        :aria-label="`Remove filter: ${chip.label}`"
        :data-chip="chip.key"
        @click="emit('remove', chip.key)"
      >
        <span class="truncate">{{ chip.label }}</span>
        <Icon name="lucide:x" class="size-3.5 shrink-0" aria-hidden="true" />
      </AppButton>
    </li>
  </ul>
</template>
