<script setup lang="ts">
/**
 * The pages list (docs/spec-pages.md, "Nav"; Decided 5): the published pages
 * this member may open with a nav slot other than `none`, in the board's
 * order, each as a card with its icon, title and intro. GET /api/org/pages
 * `pages` decides which; drafts never show here, an editor's included (they
 * have the editor's own list, linked when they edit).
 */
import type { PageList } from "#core/app/composables/usePages";
import { DEFAULT_PAGE_ICON, pagePath } from "#core/shared/nav/page-entries";

const pagesApi = usePages();
const { buildOrgPath } = useOrgNavigation();
const { isAdminOfCurrentDomain } = useCurrentDomainAccess();
await useSelectedOrg();

const { data, status, error, refresh } = await useAsyncData<PageList>(useScreenKey("community-pages-browse"), () => pagesApi.list(), {
  server: false,
});
const pending = computed(() => status.value === "idle" || status.value === "pending");
const pages = computed(() => data.value?.pages ?? []);
const editHref = computed(() => (data.value?.canEdit ? buildOrgPath(isAdminOfCurrentDomain.value ? "/admin/pages" : "/manage/pages") : null));
const iconOf = (icon: string | null) => `lucide:${icon || DEFAULT_PAGE_ICON}`;

useHead({ title: "Pages" });
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader title="Pages" description="What the community has written for its members.">
        <template v-if="editHref" #actions>
          <AppButton variant="outline" as-child>
            <NuxtLink :to="editHref" data-testid="pages-manage">
              <Icon name="lucide:pencil" class="size-4 mr-1.5" aria-hidden="true" />
              Edit pages
            </NuxtLink>
          </AppButton>
        </template>
      </AppPageHeader>

      <div v-if="pending" class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading pages" /></div>

      <div v-else-if="error" class="ios-card">
        <AppEmptyState icon="lucide:layout-template" title="Pages aren't available" description="The pages could not be loaded." size="sm">
          <template #actions>
            <AppButton variant="outline" @click="refresh()">Try again</AppButton>
          </template>
        </AppEmptyState>
      </div>

      <AppEmptyState
        v-else-if="!pages.length"
        icon="lucide:layout-template"
        title="Nothing here yet"
        description="Pages the board writes for members will show here."
      />

      <ul v-else class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="Pages">
        <li v-for="p in pages" :key="p.id">
          <NuxtLink :to="buildOrgPath(pagePath(p.slug))" class="ios-card ios-press flex h-full gap-4 p-4 sm:p-5" :data-page-card="p.slug">
            <span class="size-11 rounded-xl t-bg-subtle flex items-center justify-center shrink-0">
              <Icon :name="iconOf(p.nav_icon)" class="size-5 t-text-accent" aria-hidden="true" />
            </span>
            <span class="min-w-0 flex-1 space-y-1">
              <span class="block type-card t-text">{{ p.title }}</span>
              <span v-if="p.intro" class="block text-sm t-text-secondary line-clamp-3">{{ p.intro }}</span>
            </span>
            <Icon name="lucide:chevron-right" class="size-5 t-text-muted self-center shrink-0" aria-hidden="true" />
          </NuxtLink>
        </li>
      </ul>
    </PageContainer>
  </div>
</template>
