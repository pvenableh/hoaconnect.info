<script setup lang="ts">
/**
 * A page's ideas block (docs/spec-pages.md, "The records" › ideas): the ideas
 * this viewer would see on the board, in the block's sort and number, with
 * their support counts; a link to the board, and "Share an idea" when the
 * board would let them share one (`canSubmit`, from the route). Supporting
 * works in place, as on the board.
 */
import type { ResolvedIdeasBlock } from "#core/server/utils/page-blocks";
import type { Idea } from "#core/app/composables/useIdeas";

const props = defineProps<{ block: ResolvedIdeasBlock }>();
const { buildOrgPath } = useOrgNavigation();

// Support changes in place; keep the cards' counts with them.
const ideas = ref<Idea[]>([...props.block.ideas]);
watch(
  () => props.block.ideas,
  (next) => (ideas.value = [...next])
);
function onSupport(id: string, state: { supported: boolean; supportCount: number }) {
  ideas.value = ideas.value.map((i) => (i.id === id ? { ...i, ...state } : i));
}

const heading = computed(() => props.block.heading || props.block.category?.label || "Ideas");
const boardHref = computed(() => buildOrgPath("/ideas"));
const shareHref = computed(() => buildOrgPath("/ideas?share=1"));
</script>

<template>
  <section class="space-y-4" :data-page-block="block.id" data-page-block-type="ideas" :aria-labelledby="`page-block-${block.id}`">
    <div class="flex flex-wrap items-end justify-between gap-3">
      <div class="space-y-1 min-w-0">
        <h2 :id="`page-block-${block.id}`" class="type-section t-text">{{ heading }}</h2>
        <p class="text-sm t-text-muted">
          {{ block.sort === "supported" ? "Most supported" : "Newest" }}<template v-if="block.category && block.heading"> · {{ block.category.label }}</template>
        </p>
      </div>
      <div class="flex flex-wrap gap-2">
        <AppButton variant="outline" size="sm" as-child>
          <NuxtLink :to="boardHref">All ideas</NuxtLink>
        </AppButton>
        <AppButton v-if="block.canSubmit" size="sm" as-child>
          <NuxtLink :to="shareHref" data-testid="page-ideas-share">
            <Icon name="lucide:plus" class="size-4 mr-1.5" aria-hidden="true" />
            Share an idea
          </NuxtLink>
        </AppButton>
      </div>
    </div>

    <div v-if="ideas.length" class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <IdeasIdeaCard
        v-for="idea in ideas"
        :key="idea.id"
        :idea="idea"
        :to="buildOrgPath(`/ideas/${idea.id}`)"
        :can-submit="block.canSubmit"
        @support-changed="onSupport(idea.id, $event)"
      />
    </div>
    <AppEmptyState
      v-else
      size="sm"
      icon="lucide:lightbulb"
      title="Nothing shared here yet"
      :description="block.canSubmit ? 'Be the first to share an idea.' : 'Ideas members share will show here.'"
    />
  </section>
</template>
