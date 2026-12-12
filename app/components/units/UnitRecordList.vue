<script setup lang="ts" generic="T extends { id: string; end_date?: string | null; start_date?: string | null }">
// A category of unit records (pets, vehicles, leases) as grouped rows
// (docs/plan-ux-rollout.md 2.9 "Records"): the current ones, an "Add …" row for
// admins, then the past ones, latest three first with "Show all". A current row
// opens its edit sheet (the parent's, through `edit`); every edit is a sheet,
// and ending a record is in that sheet, so nothing hides behind a hover.
import { latest } from "./unit-phone";

const props = defineProps<{
  title: string;
  current: T[];
  history: T[];
  canManage?: boolean;
  /** "Pet": the add row reads "Add a pet". */
  addLabel?: string;
  titleOf: (item: T) => string;
  metaOf?: (item: T) => string | undefined;
}>();
const emit = defineEmits<{ add: []; edit: [item: T] }>();
defineSlots<{ trailing?(p: { item: T }): any }>();

const showAll = ref(false);
const past = computed(() => latest(props.history));
const shownPast = computed(() => (showAll.value ? past.value.all : past.value.rows));
</script>

<template>
  <section class="space-y-2" :aria-label="title" data-testid="unit-record-list">
    <h2 class="type-meta px-4">{{ title }}</h2>
    <AppGroupedList
      as="ul"
      :empty="!current.length && !canManage"
      :empty-title="`No ${title.toLowerCase()} registered`"
      :empty-icon="'lucide:inbox'"
    >
      <li v-for="item in current" :key="item.id">
        <AppGroupedRow
          :title="titleOf(item)"
          :meta="metaOf?.(item)"
          :button="canManage"
          data-testid="unit-record-row"
          @click="canManage && emit('edit', item)"
        >
          <template #trailing><slot name="trailing" :item="item" /></template>
        </AppGroupedRow>
      </li>
      <li v-if="canManage">
        <AppGroupedRow
          :title="`Add ${addLabel ? `a ${addLabel.toLowerCase()}` : ''}`.trim()"
          icon="lucide:plus"
          accent
          button
          data-testid="unit-record-add"
          @click="emit('add')"
        />
      </li>
    </AppGroupedList>

    <template v-if="history.length">
      <h3 class="type-meta px-4 pt-2">Past {{ title.toLowerCase() }}</h3>
      <AppGroupedList as="ul">
        <li v-for="item in shownPast" :key="item.id">
          <AppGroupedRow :title="titleOf(item)" :meta="metaOf?.(item)" data-testid="unit-record-past">
            <template #trailing><slot name="trailing" :item="item" /></template>
          </AppGroupedRow>
        </li>
      </AppGroupedList>
      <AppButton v-if="past.more" variant="link" size="sm" class="px-4" @click="showAll = !showAll">
        {{ showAll ? "Show fewer" : `Show all ${history.length}` }}
      </AppButton>
    </template>
  </section>
</template>
