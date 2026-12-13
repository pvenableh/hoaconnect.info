<!--
  ManageDirectoryLookup — the manager directory as a lookup
  (docs/plan-ux-rollout.md W8.6, 2.9 "Member management"): a sticky search
  over name, unit, email and phone, then the members A–Z by last name. A row
  opens a sheet with the person's details and Call · Text · Email. Read-only:
  no edits, no swipe (2.3).
-->
<script setup lang="ts">
import { directoryGroups, directoryRow, type DirectoryMember, type DirectoryRow } from "./directory-rows";

const props = defineProps<{
  members: DirectoryMember[];
  /** Community names by id: set when the list spans communities, so each row names its own. */
  communities?: Record<string, string | null> | null;
  /** What the search starts with: a Spotlight hit lands here with the name or unit it found. */
  initialQuery?: string;
}>();

const query = ref(props.initialQuery ?? "");
const rows = computed(() =>
  props.members.map((m) => directoryRow(m, props.communities && m.organization ? props.communities[m.organization] : null))
);
const groups = computed(() => directoryGroups(rows.value, query.value));

const picked = ref<DirectoryRow | null>(null);
const open = ref(false);
function show(row: DirectoryRow) {
  picked.value = row;
  open.value = true;
}
</script>

<template>
  <div class="manage-directory" data-testid="manage-directory">
    <AppAzList
      v-model:query="query"
      :groups="groups"
      search-label="Search by name, unit, email or phone"
      :row-key="(r: DirectoryRow) => r.id"
      empty-description="Try a last name, a unit number or part of a phone number."
    >
      <template #row="{ row }">
        <AppGroupedRow :title="row.name" :meta="row.meta" button data-testid="directory-row" @click="show(row)" />
      </template>
    </AppAzList>

    <AppBottomSheet v-model:open="open" :title="picked?.name" :confirm-discard="false" :detents="['medium', 'large']" size="sm">
      <div v-if="picked" class="space-y-4" data-testid="directory-person">
        <AppContactActions :name="picked.name" :phone="picked.phone" :email="picked.email" />
        <AppGroupedList as="dl">
          <AppGroupedField label="Unit" :value="picked.unit ?? '—'" />
          <AppGroupedField label="Residency" :value="picked.residency ?? '—'" />
          <AppGroupedField v-if="picked.community" label="Community" :value="picked.community" />
        </AppGroupedList>
        <AppGroupedList as="dl">
          <AppGroupedField label="Email" :value="picked.email ?? '—'" />
          <AppGroupedField label="Phone" :value="picked.phone ?? '—'" />
        </AppGroupedList>
      </div>
    </AppBottomSheet>
  </div>
</template>

<style scoped>
/* The desk reads the same list, held to a readable width. */
@media (min-width: 768px) {
  .manage-directory {
    max-width: 48rem;
  }
}
</style>
