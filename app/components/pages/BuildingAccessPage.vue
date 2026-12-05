<script setup lang="ts">
/**
 * Building access (docs/spec-connections.md, "Pages"): door activity, people
 * and doors from the community's door-access system, for admins and whoever
 * works the `security` area. One component behind /security and
 * /manage/security.
 *
 * **Every request logs a view** (`hoa_connection_views`), so only the open
 * tab reads anything: a tab mounts when opened (KeepAlive keeps what it read
 * when you come back), nothing is prefetched, and nothing polls. A tab's
 * refusal is a sentence (ConnectionsAccessRefusal); a plain 404 means the
 * person may not see this, and they are sent home instead.
 *
 * Cameras: a placeholder until the camera connection (build step 5). Shown
 * only to an admin whose community has a camera connection, read from
 * Setup's list (which logs nothing); a `security` helper has no unlogged way
 * to learn that yet, so it waits for step 5's camera route.
 */
import type { Connection } from "#core/app/composables/useConnections";

const route = useRoute();
const router = useRouter();
const api = useConnections();
const { buildOrgPath } = useOrgNavigation();
await useSelectedOrg();
const roles = useRoleContext();
await roles.load();
const admin = computed(() => roles.context.value?.hats.admin === true && roles.context.value?.active === true);

type Tab = "activity" | "people" | "doors" | "cameras";

// Admins only: does the community have a camera connection? No view is logged.
const cameraConnections = ref<Connection[]>([]);
onMounted(async () => {
  if (!admin.value) return;
  try {
    cameraConnections.value = (await api.setup()).connections.filter((c) => c.category === "cameras");
  } catch {
    // The tab simply stays hidden.
  }
});
const showCameras = computed(() => cameraConnections.value.length > 0);

const tabs = computed(() => [
  { value: "activity", label: "Activity", icon: "lucide:door-open" },
  { value: "people", label: "People", icon: "lucide:users" },
  { value: "doors", label: "Doors", icon: "lucide:door-closed" },
  ...(showCameras.value ? [{ value: "cameras", label: "Cameras", icon: "lucide:cctv" }] : []),
]);
const tab = computed<Tab>({
  get: () => {
    const t = route.query.tab as Tab;
    if (t === "people" || t === "doors") return t;
    if (t === "cameras" && showCameras.value) return t;
    return "activity";
  },
  set: (v) => void router.replace({ query: { ...route.query, tab: v === "activity" ? undefined : v } }),
});

/** A plain 404 from any tab: not theirs to see. Home, without an error. */
function sendAway() {
  void navigateTo(buildOrgPath("/"), { replace: true });
}

useHead({ title: "Building access" });
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader
        title="Building access"
        description="Who came and went through the community's doors, from your door-access system. What you open here is logged."
      >
        <template v-if="admin" #actions>
          <AppButton variant="outline" size="sm" as-child>
            <NuxtLink :to="buildOrgPath('/admin/settings/connections')">
              <Icon name="lucide:settings" class="size-4 mr-1.5" />
              Connections
            </NuxtLink>
          </AppButton>
        </template>
      </AppPageHeader>

      <AppSegmentedControl v-model="tab" :items="tabs" label="Building access views" />

      <KeepAlive>
        <ConnectionsAccessActivity v-if="tab === 'activity'" :admin="admin" @hidden="sendAway" />
        <ConnectionsAccessPeople v-else-if="tab === 'people'" :admin="admin" @hidden="sendAway" />
        <ConnectionsAccessDoors v-else-if="tab === 'doors'" :admin="admin" @hidden="sendAway" />
        <div v-else class="ios-card" data-testid="access-cameras">
          <AppEmptyState
            icon="lucide:cctv"
            title="Cameras are on their way"
            description="Camera snapshots and live view arrive with the camera connection. Your camera system is connected; nothing is read from it yet."
            size="sm"
          />
        </div>
      </KeepAlive>
    </PageContainer>
  </div>
</template>
