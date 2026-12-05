<!--
  ConnectionsAccessPeople — the People tab of Building access: who the
  door-access system knows, a page at a time (each page logged as
  `people_list`). Read when the tab opens, and on "Load more".
-->
<script setup lang="ts">
import type { AccessPerson } from "#core/shared/connections/categories";
import type { ConnectionError } from "#core/app/composables/useConnections";

defineProps<{ admin: boolean }>();
const emit = defineEmits<{ hidden: [] }>();
const api = useConnections();

const people = ref<AccessPerson[]>([]);
const next = ref<string | null>(null);
const loading = ref(false);
const loadedOnce = ref(false);
const error = ref<ConnectionError | null>(null);

async function load(more = false) {
  loading.value = true;
  error.value = null;
  try {
    const res = await api.people(more ? next.value : null);
    people.value = more ? [...people.value, ...res.people] : res.people;
    next.value = res.next;
    loadedOnce.value = true;
  } catch (e) {
    const err = connectionErrorOf(e, "People could not be loaded.");
    if (err.hidden) return emit("hidden");
    error.value = err;
  } finally {
    loading.value = false;
  }
}
onMounted(() => load());
</script>

<template>
  <section class="space-y-4" aria-label="People" data-testid="access-people">
    <ConnectionsAccessRefusal v-if="error" :error="error" :admin="admin" @retry="load()" />
    <div v-else-if="!loadedOnce" class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading people" /></div>
    <template v-else>
      <div v-if="!people.length" class="ios-card">
        <AppEmptyState icon="lucide:users" title="Nobody yet" description="The door-access system lists nobody." size="sm" />
      </div>
      <ul v-else class="ios-card divide-y" :aria-busy="loading">
        <li v-for="p in people" :key="p.id" class="px-4 py-3 flex items-center gap-3" :data-person="p.id">
          <div class="min-w-0 flex-1">
            <p class="text-sm font-medium t-text truncate">{{ p.name }}</p>
            <p class="text-xs t-text-muted truncate">
              <template v-if="p.unit">Unit {{ p.unit }}</template>
              <template v-if="p.unit && p.email"> · </template>
              <template v-if="p.email">{{ p.email }}</template>
            </p>
          </div>
          <span
            class="shrink-0 rounded-full px-2 py-0.5 text-xs font-medium"
            :class="p.active ? 'bg-success/15 text-success' : 't-bg-subtle t-text-muted'"
          >{{ p.active ? "Active" : "Suspended" }}</span>
        </li>
      </ul>
      <div v-if="next" class="flex justify-center">
        <AppButton variant="outline" :disabled="loading" @click="load(true)">{{ loading ? "Loading…" : "Load more" }}</AppButton>
      </div>
    </template>
  </section>
</template>
