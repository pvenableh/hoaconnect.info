<script setup lang="ts">
/**
 * A page's body (docs/spec-pages.md, "Pages" › Viewer): its blocks in order,
 * as GET /api/org/pages/by-slug or the public read answered them. Written
 * blocks use the landing's own sections; each live block its renderer here.
 * A block the answer leaves out (one this viewer may not see) is simply not
 * drawn, and a sample (the editor's "Preview as") never reaches a viewer.
 */
import type { ResolvedBlock } from "#core/app/composables/usePages";
import type {
  ResolvedDecisionBlock,
  ResolvedDocumentsBlock,
  ResolvedIdeasBlock,
  ResolvedSpaceMapBlock,
} from "#core/server/utils/page-blocks";

const props = defineProps<{
  blocks: readonly ResolvedBlock[];
  /** A page image's URL by file id (usePages().imageUrl with the page's visibility). */
  imageUrl: (id: string) => string;
}>();

// Only what the route resolved: a live block arrives with its record's data.
type Drawn =
  | { kind: "content" | "faq"; block: any }
  | { kind: "decision"; block: ResolvedDecisionBlock }
  | { kind: "ideas"; block: ResolvedIdeasBlock }
  | { kind: "documents"; block: ResolvedDocumentsBlock }
  | { kind: "space_map"; block: ResolvedSpaceMapBlock };
const drawn = computed<Drawn[]>(() =>
  props.blocks.flatMap((b): Drawn[] => {
    const x = b as any;
    if (x.enabled === false || x.sample) return [];
    if (x.type === "content") return [{ kind: "content", block: x }];
    if (x.type === "faq") return Array.isArray(x.items) && x.items.length ? [{ kind: "faq", block: x }] : [];
    if (x.type === "decision" && x.decision) return [{ kind: "decision", block: x }];
    if (x.type === "ideas" && Array.isArray(x.ideas)) return [{ kind: "ideas", block: x }];
    if (x.type === "documents" && Array.isArray(x.documents)) return [{ kind: "documents", block: x }];
    if (x.type === "space_map" && x.map) return [{ kind: "space_map", block: x }];
    return [];
  })
);

// The landing's sections fade in on scroll (`.reveal`), a script the landing
// runs; a page shows them at once.
const root = ref<HTMLElement | null>(null);
function reveal() {
  root.value?.querySelectorAll(".reveal:not(.is-in)").forEach((el) => el.classList.add("is-in"));
}
onMounted(reveal);
onUpdated(reveal);
</script>

<template>
  <div ref="root" class="page-body" data-testid="page-body">
    <template v-for="(d, i) in drawn" :key="d.block.id">
      <OrgLandingContentSection v-if="d.kind === 'content'" :block="d.block" :alt="i % 2 === 1" :image-url="imageUrl" />
      <OrgLandingFAQ v-else-if="d.kind === 'faq'" :items="d.block.items" :block="d.block" />
      <div v-else class="page-body__live px-4 sm:px-6 lg:px-16 py-10 border-t t-border">
        <div class="max-w-6xl mx-auto">
          <PageBlocksDecision v-if="d.kind === 'decision'" :block="d.block" />
          <PageBlocksIdeas v-else-if="d.kind === 'ideas'" :block="d.block" />
          <PageBlocksDocuments v-else-if="d.kind === 'documents'" :block="d.block" />
          <PageBlocksSpaceMap v-else-if="d.kind === 'space_map'" :block="d.block" />
        </div>
      </div>
    </template>
  </div>
</template>
