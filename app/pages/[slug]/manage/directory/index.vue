<script setup lang="ts">
/**
 * Manager directory — a read-only lookup (docs/plan-ux-rollout.md W8.6):
 * search, then the members A–Z, a row opening the person's details with
 * Call · Text · Email. Page access requires the "directory" area; the list
 * comes from /api/org/directory, which checks it again and reads with the
 * app's token, so a helper holding the area sees what a manager sees
 * (docs/spec-delegation.md).
 *
 * A manager often serves several communities: "All my communities" asks the
 * same route for every community the caller belongs to, and the route keeps
 * only those where they hold the directory area (or admin or manager access),
 * each row naming its community. Reads: one request for this community; for
 * all, one per community (see the route).
 */
import type { Fact } from "~/components/App/header-types";
import type { DirectoryMember } from "~/components/ManageDirectory/directory-rows";

definePageMeta({
  middleware: ["manager", "subscription"],
  layout: "auth",
  managerCapability: "directory",
});

const { selectedOrgId, memberships } = await useSelectedOrg();
/** `?q=`: Spotlight's Members and Units hits open the lookup searched for what they found. */
const route = useRoute();
const initialQuery = typeof route.query.q === "string" ? route.query.q.slice(0, 200) : "";

/** The caller's other communities (active memberships), the toggle's reason to show. */
const otherOrgIds = computed(() => {
  const ids = new Set<string>();
  for (const m of (memberships.value ?? []) as any[]) {
    const id = m?.organization?.id;
    if (id && id !== selectedOrgId.value && (m.status ?? "active") === "active") ids.add(String(id));
  }
  return [...ids];
});

type Scope = "this" | "all";
const scope = ref<Scope>("this");
const scopeItems = [
  { value: "this", label: "This community" },
  { value: "all", label: "All my communities" },
];

const { data, status } = await useAsyncData(
  () => `manage-directory-${selectedOrgId.value}-${scope.value}`,
  () =>
    $fetch<{ members: DirectoryMember[]; communities?: { id: string; name: string | null }[] }>("/api/org/directory", {
      query:
        scope.value === "all"
          ? { orgId: selectedOrgId.value, orgIds: otherOrgIds.value.join(",") }
          : { orgId: selectedOrgId.value },
    }),
  { watch: [selectedOrgId, scope], server: false }
);
// "idle" on the server and the client's first render: "Loading…" on both, so hydration matches.
const pending = computed(() => status.value === "idle" || status.value === "pending");
const members = computed(() => data.value?.members ?? []);
/** Names by community, only when the list spans more than one. */
const communityNames = computed(() => {
  const list = data.value?.communities ?? [];
  return list.length > 1 ? Object.fromEntries(list.map((c) => [c.id, c.name])) : null;
});
const facts = computed<Fact[]>(() => (pending.value ? [] : [{ value: members.value.length, noun: members.value.length === 1 ? "member" : "members" }]));
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-4">
      <AppPageHeader title="Directory" :facts="facts" />

      <AppSegmentedControl
        v-if="otherOrgIds.length"
        v-model="scope"
        :items="scopeItems"
        size="sm"
        fill
        label="Which communities"
        class="max-w-sm"
        data-testid="directory-scope"
      />

      <div v-if="pending" class="py-16 text-center t-text-muted">Loading…</div>
      <AppGroupedList v-else-if="!members.length" :empty="true" empty-icon="lucide:users" empty-title="No members found" />
      <ManageDirectoryLookup v-else :members="members" :communities="communityNames" :initial-query="initialQuery" />
    </PageContainer>
  </div>
</template>
