<script setup lang="ts">
/**
 * A members-only page in the workspace (docs/spec-page-themes.md §1, as
 * changed 2026-12-17): the app's own shell, header and colours, so it reads
 * as one of the signed-in pages beside the dashboard. A public page wears the
 * community's site theme instead (PageBlocks/ThemedPage.vue).
 *
 * The blocks are the same components either way: they draw from the `t-*`
 * tokens and `--theme-*` variables, which the workspace defines as its own.
 */
import { PAGE_VISIBILITY_TEXT } from "#core/shared/pages/labels";
import type { PageRead } from "#core/app/composables/usePages";

const props = defineProps<{
  read: PageRead;
  imageUrl: (id: string, width?: number) => string;
  editHref?: string | null;
}>();

const page = computed(() => props.read.page as PageRead["page"] & { visibility?: string; status?: string });
const audienceMark = computed(() => {
  const v = page.value.visibility;
  return v && v !== "public" ? (PAGE_VISIBILITY_TEXT[v] ?? null) : null;
});
// Block images at most 1600px wide: originals can be 4000px phone photos.
const imageOf = (id: string) => props.imageUrl(id, 1600);
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition" data-testid="member-page">
    <PageContainer class="space-y-5 !pb-6">
      <AppPageHeader :title="page.title" :description="page.intro ?? undefined">
        <template v-if="editHref" #actions>
          <AppButton variant="outline" as-child>
            <NuxtLink :to="editHref" data-testid="page-edit">
              <Icon name="lucide:pencil" class="size-4 mr-1.5" aria-hidden="true" />
              Edit
            </NuxtLink>
          </AppButton>
        </template>
      </AppPageHeader>
      <p v-if="audienceMark || (editHref && page.status === 'draft')" class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm t-text-tertiary">
        <span v-if="audienceMark" class="inline-flex items-center gap-1.5" data-testid="page-audience">
          <Icon name="lucide:lock" class="size-3.5" aria-hidden="true" />{{ audienceMark }} only
        </span>
        <span v-if="editHref && page.status === 'draft'" data-testid="page-draft">Draft: only editors see this</span>
      </p>
      <img v-if="page.cover" :src="imageUrl(page.cover.id, 1600)" alt="" class="w-full aspect-[21/9] object-cover rounded-xl" />
    </PageContainer>
    <div class="member-page-body">
      <PageBlocksBody :blocks="read.blocks" :image-url="imageOf" />
    </div>
  </div>
</template>

<style scoped>
/* The page blocks at the workspace's scale. The same components draw a public
   page at the site theme's editorial scale (tall bands, display titles, square
   cards); here they sit like any signed-in page: the container's gutters,
   compact bands, the app's heading size, rounded cards and plain buttons.
   Colours and type come from the workspace's own tokens already. */
.member-page-body :deep(.landing-section) {
  padding: 0 1rem 2.5rem;
}
.member-page-body :deep(.landing-section.border-t) {
  padding-top: 2.5rem;
}
@media (min-width: 640px) {
  .member-page-body :deep(.landing-section) {
    padding-inline: 1.5rem;
  }
}
.member-page-body :deep(.landing-title) {
  font-size: 1.375rem;
  font-weight: 600;
  line-height: 1.3;
  letter-spacing: normal;
  margin-bottom: 1rem;
}
.member-page-body :deep(.page-card) {
  border-radius: 0.75rem;
}
.member-page-body :deep(.page-chip--tone) {
  border-radius: 0.375rem;
}
.member-page-body :deep(.page-btn) {
  border-color: var(--theme-border-secondary, var(--theme-border-light));
  border-radius: 0.5rem;
  font-size: 0.875rem;
  font-weight: 500;
  letter-spacing: normal;
  text-transform: none;
}
</style>
