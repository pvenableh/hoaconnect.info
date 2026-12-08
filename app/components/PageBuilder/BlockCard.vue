<!--
  PageBuilderBlockCard — one block of a page on the editor's canvas. The
  landing builder's card (LandingBuilderBlockCard: drag handle, show/hide,
  edit, remove) with the page's own titles and editors:

    content    the landing's content editor, without its menu-link switch
    faq        a heading and the questions, inline on the block
    live       the block's heading and the record it names (LiveBlockEditor)
    others     (banner, cards, comparison) no editor yet: shown, movable, and
               saved as they are

  `missing` flags a block whose record is gone ("This decision no longer
  exists"); the block stays and renders nothing to viewers.
-->
<script setup lang="ts">
import { isLivePageBlock, type PageBlock } from "#core/shared/pages/blocks";
import { LIVE_BLOCK_TEXT, UNEDITABLE_BLOCK_TEXT } from "#core/shared/pages/labels";
import type { PageBlockSources } from "#core/app/composables/usePages";

const props = defineProps<{
  block: PageBlock;
  isFirst: boolean;
  isLast: boolean;
  expanded: boolean;
  missing: boolean;
  sources: PageBlockSources;
  sourcesLoading?: boolean;
}>();
const emit = defineEmits<{
  (e: "remove", id: string): void;
  (e: "update:expanded", value: boolean): void;
}>();

const LAYOUT_LABELS: Record<string, string> = {
  "text-image": "Text + image",
  "image-text": "Image + text",
  "image-grid": "Image grid",
  stats: "Stat band",
  gallery: "Gallery / marquee",
};

/** The picked record's name, from the picker lists. */
const recordName = computed<string | null>(() => {
  const b = props.block;
  const find = (list: { id: string; label: string }[], id: string | null | undefined) =>
    id ? (list.find((s) => s.id === id)?.label ?? null) : null;
  if (b.type === "decision") return find(props.sources.polls, b.pollId);
  if (b.type === "ideas") return b.categoryId ? find(props.sources.ideaCategories, b.categoryId) : "Every category";
  if (b.type === "documents")
    return b.folderId ? find(props.sources.documentFolders, b.folderId) : find(props.sources.documentCategories, b.categoryId);
  if (b.type === "space_map") return find(props.sources.maps, b.mapId);
  return null;
});

const unpicked = computed(() => {
  const b = props.block;
  if (b.type === "decision") return !b.pollId;
  if (b.type === "documents") return !b.folderId && !b.categoryId;
  if (b.type === "space_map") return !b.mapId;
  return false;
});

const label = computed(() => {
  const b = props.block;
  if (b.type === "content") return b.title || "Custom section";
  if (b.type === "faq") return b.title || "Questions and answers";
  if (!isLivePageBlock(b)) return ("title" in b && b.title) || UNEDITABLE_BLOCK_TEXT[b.type].label;
  return b.heading || recordName.value || LIVE_BLOCK_TEXT[b.type].label;
});
const icon = computed(() => {
  const b = props.block;
  if (b.type === "content") return "lucide:layout-template";
  if (b.type === "faq") return "lucide:circle-help";
  if (!isLivePageBlock(b)) return UNEDITABLE_BLOCK_TEXT[b.type].icon;
  return LIVE_BLOCK_TEXT[b.type].icon;
});
const subtitle = computed(() => {
  const b = props.block;
  if (b.type === "content") return LAYOUT_LABELS[b.layout || "text-image"] ?? "Custom section";
  if (b.type === "faq") return `FAQ · ${b.items.length} ${b.items.length === 1 ? "question" : "questions"}`;
  if (!isLivePageBlock(b)) return `${UNEDITABLE_BLOCK_TEXT[b.type].label} · edit not yet available`;
  const kind = LIVE_BLOCK_TEXT[b.type].label;
  if (unpicked.value) return `${kind} · nothing picked yet`;
  return recordName.value && recordName.value !== label.value ? `${kind} · ${recordName.value}` : `Live · ${kind}`;
});
const warning = computed(() => {
  const b = props.block;
  if (!isLivePageBlock(b)) return null;
  if (props.missing) return LIVE_BLOCK_TEXT[b.type].missing;
  return null;
});
</script>

<template>
  <LandingBuilderBlockCard
    :block="block"
    :is-first="isFirst"
    :is-last="isLast"
    :expanded="expanded"
    :label="label"
    :icon="icon"
    :subtitle="subtitle"
    :warning="warning"
    :data-block="block.id"
    @update:expanded="emit('update:expanded', $event)"
    @remove="emit('remove', $event)"
  >
    <template #editor>
      <LandingBuilderContentEditor v-if="block.type === 'content'" :block="block" :menu-link="false" />
      <div v-else-if="block.type === 'faq'" class="grid gap-3">
        <div class="grid gap-1.5">
          <Label :for="`faq-title-${block.id}`">Heading</Label>
          <AppInput :id="`faq-title-${block.id}`" v-model="block.title" placeholder="Frequently asked" />
        </div>
        <LandingBuilderFaqEditor :items="block.items" />
      </div>
      <PageBuilderLiveBlockEditor v-else-if="isLivePageBlock(block)" :block="block" :sources="sources" :loading="sourcesLoading" />
      <p v-else class="text-sm text-muted-foreground">
        Editing this block is not yet available. It stays on the page as it is when you save.
      </p>
    </template>
  </LandingBuilderBlockCard>
</template>
