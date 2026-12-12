<!--
  RequestsAssignSheet — who takes a request (docs/plan-ux-rollout.md W7.1, 2.2
  "pick a person"): the people who work requests here (admins, managers and
  the seated board, `useRequestAssignees`), each a row; "Unassigned" first.
  A tap picks and closes. Opened by the queue's swipe Assign, the row's ⋯,
  the selection's Assign (the title names the count) and the board card's
  Assign. Medium detent; a search field once the list is long.
-->
<script setup lang="ts">
import type { RequestAssignee } from "#core/app/composables/useRequestQueueActions";

const props = withDefaults(
  defineProps<{
    orgId: string | null | undefined;
    /** "Assign Leaky faucet" or "Assign 3 requests". */
    title?: string;
    /** The current assignee's login, ticked. */
    current?: string | null;
  }>(),
  { title: "Assign", current: null },
);
const emit = defineEmits<{ pick: [person: RequestAssignee | null] }>();
const open = defineModel<boolean>("open", { default: false });

const { people, loading, load } = useRequestAssignees(() => props.orgId);
watch(open, (v) => v && void load(), { immediate: true });

const query = ref("");
watch(open, (v) => v && (query.value = ""));
const shown = computed(() => {
  const q = query.value.trim().toLowerCase();
  const list = people.value ?? [];
  return q ? list.filter((p) => p.name.toLowerCase().includes(q)) : list;
});

function pick(p: RequestAssignee | null) {
  open.value = false;
  emit("pick", p);
}
</script>

<template>
  <AppBottomSheet v-model:open="open" :title="title" :detents="['medium', 'large']" :confirm-discard="false">
    <div class="space-y-3 p-1" data-testid="assign-sheet">
      <AppInput
        v-if="(people?.length ?? 0) > 8"
        v-model="query"
        type="search"
        placeholder="Search people"
        aria-label="Search people"
        class="min-h-11"
      />
      <div v-if="loading && !people" class="py-8 flex justify-center"><div class="spinner-ios" /></div>
      <AppGroupedList v-else as="ul" aria-label="People">
        <li v-if="!query">
          <AppGroupedRow button title="Unassigned" icon="lucide:user-x" :aria-pressed="current === null" data-testid="assign-none" @click="pick(null)">
            <template v-if="current === null" #trailing>
              <Icon name="lucide:check" class="size-4 t-text-accent" aria-hidden="true" />
            </template>
          </AppGroupedRow>
        </li>
        <li v-for="p in shown" :key="p.id">
          <AppGroupedRow button :title="p.name" :meta="p.role" :aria-pressed="current === p.id" data-testid="assign-person" @click="pick(p)">
            <template v-if="current === p.id" #trailing>
              <Icon name="lucide:check" class="size-4 t-text-accent" aria-hidden="true" />
            </template>
          </AppGroupedRow>
        </li>
        <li v-if="people && !shown.length" class="px-4 py-3 type-meta t-text-muted">No one matches.</li>
      </AppGroupedList>
    </div>
  </AppBottomSheet>
</template>
