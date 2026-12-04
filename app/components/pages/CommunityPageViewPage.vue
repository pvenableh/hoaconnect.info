<script setup lang="ts">
/**
 * A members' page in the member shell (docs/spec-pages.md, "Pages" › Viewer):
 * the title and intro as the page's header, its cover, then its blocks in
 * order, every live block as GET /api/org/pages/by-slug resolved it for this
 * viewer. Whoever edits pages gets an Edit link to the editor.
 */
import type { PageRead } from "#core/app/composables/usePages";

const props = defineProps<{
  read: PageRead;
  imageUrl: (id: string, width?: number) => string;
  editHref?: string | null;
}>();

const page = computed(() => props.read.page);
const imageOf = (id: string) => props.imageUrl(id);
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
      <img
        v-if="page.cover"
        :src="imageUrl(page.cover.id, 1600)"
        alt=""
        class="w-full aspect-[21/9] object-cover rounded-xl"
      />
    </PageContainer>
    <PageBlocksBody :blocks="read.blocks" :image-url="imageOf" />
  </div>
</template>
