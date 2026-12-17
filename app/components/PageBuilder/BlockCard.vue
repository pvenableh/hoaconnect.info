<!--
  PageBuilderBlockCard — one block of a page on the editor's canvas. The
  landing builder's card (LandingBuilderBlockCard: drag handle, show/hide,
  edit, remove) with the page's own titles and editors:

    content    the landing's content editor, without its menu-link switch
    faq        the section head and the questions, inline on the block
    banner, info_cards, option_cards, compare
               one editor each (docs/spec-page-themes.md §4)
    live       the block's heading and the record it names (LiveBlockEditor)

  `missing` flags a block whose record is gone ("This decision no longer
  exists"); the block stays and renders nothing to viewers.
-->
<script setup lang="ts">
import { isLivePageBlock, type PageBlock } from "#core/shared/pages/blocks";
import { customSectionOf } from "#core/shared/pages/custom";
import { LIVE_BLOCK_TEXT, WRITTEN_BLOCK_TEXT } from "#core/shared/pages/labels";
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
  if (b.type === "content") return b.title || undefined;
  if (b.type === "faq") return b.title || "Questions and answers";
  if (b.type === "custom") return customSectionOf(b.key)?.label ?? WRITTEN_BLOCK_TEXT.custom.label;
  if (!isLivePageBlock(b)) return ("title" in b && b.title) || WRITTEN_BLOCK_TEXT[b.type].label;
  return b.heading || recordName.value || LIVE_BLOCK_TEXT[b.type].label;
});
const icon = computed(() => {
  const b = props.block;
  if (b.type === "content") return undefined; // drawn from its kind
  if (b.type === "faq") return "lucide:circle-help";
  if (!isLivePageBlock(b)) return WRITTEN_BLOCK_TEXT[b.type].icon;
  return LIVE_BLOCK_TEXT[b.type].icon;
});
const subtitle = computed(() => {
  const b = props.block;
  if (b.type === "content") return undefined; // the card names its kind
  if (b.type === "faq") return `FAQ · ${b.items.length} ${b.items.length === 1 ? "question" : "questions"}`;
  const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
  if (b.type === "banner") return b.tagline || "The page's title over its cover";
  if (b.type === "info_cards") return `${WRITTEN_BLOCK_TEXT[b.type].label} · ${count(b.items.length, "card")}`;
  if (b.type === "option_cards") return `${WRITTEN_BLOCK_TEXT[b.type].label} · ${count(b.options.length, "option")}`;
  if (b.type === "compare") return `${WRITTEN_BLOCK_TEXT[b.type].label} · ${count(b.rows.length, "row")}`;
  if (b.type === "custom") return "Built for this community by HOA Connect";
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
        <PageBuilderSectionHeadFields :block="block" title-placeholder="Frequently asked" />
        <LandingBuilderFaqEditor :items="block.items" />
      </div>
      <PageBuilderBannerEditor v-else-if="block.type === 'banner'" :block="block" />
      <PageBuilderInfoCardsEditor v-else-if="block.type === 'info_cards'" :block="block" />
      <PageBuilderOptionCardsEditor v-else-if="block.type === 'option_cards'" :block="block" />
      <PageBuilderCompareEditor v-else-if="block.type === 'compare'" :block="block" />
      <p v-else-if="block.type === 'custom'" class="text-sm t-text-muted" data-testid="custom-section-note">
        HOA Connect built this section for your community, so it has nothing to fill in here. You can move it, switch it off or remove
        it. To change what it shows, contact HOA Connect.
      </p>
      <PageBuilderLiveBlockEditor v-else-if="isLivePageBlock(block)" :block="block" :sources="sources" :loading="sourcesLoading" />
    </template>
  </LandingBuilderBlockCard>
</template>
