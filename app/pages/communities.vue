<!-- All the communities whose money you look after (docs/spec-payment-options.md §7). -->
<script setup lang="ts">
import type { CommunityRow } from "#core/shared/payments/communities";

definePageMeta({ middleware: ["auth"], layout: "auth" });

const { setOrganization } = await useSelectedOrg();
const { data, status, error } = await useAsyncData(
  "communities-money",
  () => $fetch<{ communities: Array<CommunityRow & { admin: boolean }> }>("/api/user/communities-money"),
  { server: false, default: () => null },
);
const pending = useFirstLoad(() => status.value === "pending" || status.value === "idle");

const COLUMNS = [
  { key: "toMatch", label: "Payments to match", path: "/admin/receivables" },
  { key: "notices", label: "Told us they sent it", path: "/admin/receivables" },
  { key: "transfers", label: "Transfers waiting", path: "/approvals" },
  { key: "quickbooks", label: "QuickBooks", path: "/admin/settings/quickbooks" },
] as const;

async function go(c: CommunityRow, path: string) {
  await setOrganization(c.id);
  await navigateTo(`/${c.slug}${path}`);
}
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-6">
      <AppPageHeader title="All Communities" description="What waits in each community you look after." back-to="/organizations" back-label="My Organizations">
        <template #actions><GuidePanel screen="communities" /></template>
      </AppPageHeader>
      <div v-if="pending" class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading communities" /></div>
      <div v-else-if="error || !data" class="ios-card">
        <AppEmptyState icon="lucide:building-2" title="The list isn't available" description="Try again in a moment." size="sm" />
      </div>
      <div v-else-if="!data.communities.length" class="ios-card">
        <AppEmptyState icon="lucide:building-2" title="No communities" description="Communities whose money you look after appear here." size="sm" />
      </div>
      <ul v-else class="space-y-3">
        <li v-for="c in data.communities" :key="c.id" class="ios-card p-4 space-y-3">
          <p class="font-medium">{{ c.name }}</p>
          <dl class="grid gap-3 sm:grid-cols-4 text-sm">
            <div v-for="col in COLUMNS" :key="col.key">
              <dt class="type-meta">{{ col.label }}</dt>
              <dd>
                <ActionButton v-if="c[col.key] !== '—'" link :aria-label="`${col.label} in ${c.name}: ${c[col.key]}`" @click="go(c, col.path)">{{ c[col.key] }}</ActionButton>
                <span v-else>—</span>
              </dd>
            </div>
          </dl>
        </li>
      </ul>
    </PageContainer>
  </div>
</template>
