<script setup lang="ts">
/**
 * Library (docs/plan-community-simple.md §2.3): one page, up to four tabs — Documents · Governing
 * documents · House rules · Files — on the documents route (`/admin/documents` for an admin,
 * `/documents` otherwise; spec §7 point 3). A tab shows when its feature is on and the viewer may open
 * it (`tabsOf`); Files is admin only, as Storage is today. The tab is `?tab=`.
 */
import { tabsOf } from "#core/shared/nav/registry";

const props = defineProps<{ admin: boolean }>();

const nav = useNavContext();
await nav.ready();
const tabs = computed(() => tabsOf("library", nav.ctx.value));
const route = useRoute();
const active = computed(() => {
  const q = route.query.tab;
  const v = Array.isArray(q) ? q[0] : q;
  return tabs.value.some((t) => t.key === v) ? (v as string) : (tabs.value[0]?.key ?? "");
});
</script>

<template>
  <PagesDocumentsPage v-if="active === 'documents' && props.admin">
    <template #tabs><LibraryBar :items="tabs" :active="active" :admin="props.admin" /></template>
  </PagesDocumentsPage>
  <PagesMemberDocumentsPage v-else-if="active === 'documents'">
    <template #tabs><LibraryBar :items="tabs" :active="active" :admin="props.admin" /></template>
  </PagesMemberDocumentsPage>
  <LibraryGoverningTab v-else-if="active === 'governing'">
    <template #tabs><LibraryBar :items="tabs" :active="active" :admin="props.admin" /></template>
  </LibraryGoverningTab>
  <LibraryRulesTab v-else-if="active === 'rules'">
    <template #tabs><LibraryBar :items="tabs" :active="active" :admin="props.admin" /></template>
  </LibraryRulesTab>
  <PagesStorageManagerPage v-else-if="active === 'files'">
    <template #tabs><LibraryBar :items="tabs" :active="active" :admin="props.admin" /></template>
  </PagesStorageManagerPage>
</template>
