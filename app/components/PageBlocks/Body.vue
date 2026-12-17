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
// A banner is not part of the body: ThemedPage draws it as the page's header.
type Drawn = { continues: boolean; alt: boolean } & (
  | { kind: "content" | "faq" | "info_cards" | "option_cards" | "compare" | "custom"; block: any }
  | { kind: "decision"; block: ResolvedDecisionBlock }
  | { kind: "ideas"; block: ResolvedIdeasBlock }
  | { kind: "documents"; block: ResolvedDocumentsBlock }
  | { kind: "space_map"; block: ResolvedSpaceMapBlock }
);

/** Does this block have anything to draw? A half-made one draws nothing. */
function drawable(x: any): boolean {
  if (x.enabled === false || x.sample) return false;
  const head = !!(x.title || x.body);
  if (x.type === "content") return true;
  if (x.type === "faq") return !!x.items?.length;
  if (x.type === "info_cards") return head || !!x.items?.length;
  if (x.type === "option_cards") return head || !!x.options?.length;
  if (x.type === "compare") return head || (x.columns?.length >= 2 && !!x.rows?.length);
  if (x.type === "custom") return !!x.key;
  if (x.type === "decision") return !!x.decision;
  if (x.type === "ideas") return Array.isArray(x.ideas);
  if (x.type === "documents") return Array.isArray(x.documents);
  if (x.type === "space_map") return !!x.map;
  return false;
}

// Backgrounds alternate per SECTION: a continuing block stays in the band above.
const drawn = computed<Drawn[]>(() => {
  let alt = true;
  return (props.blocks as any[]).filter(drawable).map((block, i) => {
    const continues = i > 0 && block.continues === true;
    if (!continues) alt = !alt;
    return { kind: block.type, block, continues, alt } as Drawn;
  });
});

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
    <template v-for="d in drawn" :key="d.block.id">
      <OrgLandingContentSection v-if="d.kind === 'content'" :block="d.block" :alt="d.alt" :continues="d.continues" :image-url="imageUrl" />
      <PageBlocksSection
        v-else-if="d.kind === 'faq' || d.kind === 'info_cards' || d.kind === 'option_cards' || d.kind === 'compare'"
        :id="d.block.id"
        :head="d.kind === 'faq' ? { ...d.block, title: d.block.title || 'Frequently Asked' } : d.block"
        :alt="d.alt"
        :continues="d.continues"
      >
        <OrgLandingFAQ v-if="d.kind === 'faq'" :items="d.block.items" bare />
        <PageBlocksInfoCards v-else-if="d.kind === 'info_cards'" :block="d.block" />
        <PageBlocksOptionCards v-else-if="d.kind === 'option_cards'" :block="d.block" :image-url="imageUrl" />
        <PageBlocksCompare v-else :block="d.block" />
      </PageBlocksSection>
      <PageBlocksCustom v-else-if="d.kind === 'custom'" :block="d.block" :image-url="imageUrl" :alt="d.alt" :continues="d.continues" />
      <div v-else class="page-body__live px-4 sm:px-6 lg:px-16 py-10 border-t t-border" :class="d.alt ? 't-bg-alt' : 't-bg'">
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
