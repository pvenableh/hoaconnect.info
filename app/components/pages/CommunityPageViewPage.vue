<script setup lang="ts">
/**
 * A members-only page in the workspace (docs/spec-page-themes.md §1, as
 * changed 2026-12-17): the app's own shell, header and colours, so it reads
 * as one of the signed-in pages beside the dashboard. A public page wears the
 * community's site theme instead (PageBlocks/ThemedPage.vue).
 *
 * The blocks are the same components either way: they draw from the `t-*`
 * tokens and `--theme-*` variables, which the workspace defines as its own,
 * at the workspace's scale (`.page-workspace-scale`, landing.css). The page
 * editor's preview draws a members-only page the same way.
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
      <img v-if="page.cover" :src="imageUrl(page.cover.id, 1600)" :data-tone="page.cover.tone ?? undefined" alt="" class="w-full aspect-[21/9] object-cover rounded-xl" />
    </PageContainer>
    <div class="page-workspace-scale">
      <PageBlocksBody :blocks="read.blocks" :image-url="imageOf" />
    </div>
  </div>
</template>
