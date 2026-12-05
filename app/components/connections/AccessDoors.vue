<!--
  ConnectionsAccessDoors — the Doors tab of Building access: the doors the
  door-access system controls (one request, logged as `door_list`).
-->
<script setup lang="ts">
import type { AccessDoor } from "#core/shared/connections/categories";
import type { ConnectionError } from "#core/app/composables/useConnections";

defineProps<{ admin: boolean }>();
const emit = defineEmits<{ hidden: [] }>();
const api = useConnections();

const doors = ref<AccessDoor[] | null>(null);
const error = ref<ConnectionError | null>(null);

async function load() {
  error.value = null;
  doors.value = null;
  try {
    doors.value = (await api.doors()).doors;
  } catch (e) {
    const err = connectionErrorOf(e, "The doors could not be loaded.");
    if (err.hidden) return emit("hidden");
    error.value = err;
  }
}
onMounted(load);
</script>

<template>
  <section class="space-y-4" aria-label="Doors" data-testid="access-doors">
    <ConnectionsAccessRefusal v-if="error" :error="error" :admin="admin" @retry="load()" />
    <div v-else-if="!doors" class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading doors" /></div>
    <div v-else-if="!doors.length" class="ios-card">
      <AppEmptyState icon="lucide:door-closed" title="No doors" description="The door-access system lists no doors." size="sm" />
    </div>
    <ul v-else class="ios-card divide-y">
      <li v-for="d in doors" :key="d.id" class="px-4 py-3 flex items-center gap-3" :data-door="d.id">
        <Icon name="lucide:door-closed" class="size-4 t-text-muted shrink-0" aria-hidden="true" />
        <span class="text-sm t-text">{{ d.name }}</span>
      </li>
    </ul>
  </section>
</template>
