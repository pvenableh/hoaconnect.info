<script setup lang="ts">
import type { HeaderMoreItem } from "~/components/App/header-types";
/**
 * Building access (docs/spec-connections.md, "Pages"): door activity, people
 * and doors from the community's door-access system, and camera snapshots
 * from its camera system, for admins and whoever works the `security` area. One component behind /security and
 * /manage/security.
 *
 * **Every request logs a view** (`hoa_connection_views`), so only the open
 * tab reads anything: a tab mounts when opened (KeepAlive keeps what it read
 * when you come back), nothing is prefetched, and nothing polls. A tab's
 * refusal is a sentence (ConnectionsAccessRefusal); a plain 404 means the
 * person may not see this, and they are sent home instead.
 *
 * Cameras (build step 5) is shown to everyone who sees the page. Whether the
 * community has cameras is learned by opening the tab: its first read (the
 * camera list) is itself the logged view, and its refusals say what is
 * missing (no camera connection, the add-on off, a provider failure).
 */

const route = useRoute();
const router = useRouter();
const { buildOrgPath } = useOrgNavigation();
await useSelectedOrg();
const roles = useRoleContext();
await roles.load();
const admin = computed(() => roles.context.value?.hats.admin === true && roles.context.value?.active === true);

type Tab = "activity" | "people" | "doors" | "cameras";

const tabs = [
  { value: "activity", label: "Activity", icon: "lucide:door-open" },
  { value: "people", label: "People", icon: "lucide:users" },
  { value: "doors", label: "Doors", icon: "lucide:door-closed" },
  { value: "cameras", label: "Cameras", icon: "lucide:cctv" },
];
const tab = computed<Tab>({
  get: () => {
    const t = route.query.tab as Tab;
    return t === "people" || t === "doors" || t === "cameras" ? t : "activity";
  },
  set: (v) => void router.replace({ query: { ...route.query, tab: v === "activity" ? undefined : v } }),
});

/** A plain 404 from any tab: not theirs to see. Home, without an error. */
function sendAway() {
  void navigateTo(buildOrgPath("/"), { replace: true });
}

// Connections (admins only) sits in the header's ⋯: a prop, not a slot behind
// `v-if`, which AppPageHeader would read once (docs/plan-ux-rollout.md W1.1).
const more = computed<HeaderMoreItem[]>(() =>
  admin.value ? [{ label: "Connections", icon: "lucide:settings", to: buildOrgPath("/admin/settings/connections"), testid: "access-connections" }] : [],
);

useHead({ title: "Building access" });
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader
        title="Building access"
        description="Who came and went through the community's doors, and what its cameras see. What you open here is logged."
        :more="more"
      />

      <AppTabLine v-model="tab" :items="tabs" label="Building access views" />

      <KeepAlive>
        <ConnectionsAccessActivity v-if="tab === 'activity'" :admin="admin" @hidden="sendAway" />
        <ConnectionsAccessPeople v-else-if="tab === 'people'" :admin="admin" @hidden="sendAway" />
        <ConnectionsAccessDoors v-else-if="tab === 'doors'" :admin="admin" @hidden="sendAway" />
        <ConnectionsCameraGrid v-else :admin="admin" @hidden="sendAway" />
      </KeepAlive>
    </PageContainer>
  </div>
</template>
