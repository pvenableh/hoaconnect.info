<!--
  GoverningContentsSheet — a document's table of contents on a phone or tablet
  (below lg, where the desk's side column does not fit): one row per provision,
  indented by depth, the citation as the title and the heading as the meta line.
  Picking one emits `pick` with the provision id; the page closes the sheet and
  scrolls to it.
-->
<script setup lang="ts">
export interface ContentsEntry {
  id: string;
  citation: string | null;
  original_label?: string | null;
  heading: string | null;
}
const props = defineProps<{
  provisions: ContentsEntry[];
  depths: Map<string, number>;
}>();
const open = defineModel<boolean>("open", { required: true });
const emit = defineEmits<{ pick: [id: string] }>();

const indent = (id: string) => {
  const depth = Math.min(props.depths.get(id) ?? 0, 4);
  return depth ? { paddingLeft: `calc(var(--card-inset) + 0.375rem + ${depth * 0.875}rem)` } : undefined;
};
const pick = (id: string) => {
  open.value = false;
  emit("pick", id);
};
</script>

<template>
  <AppBottomSheet v-model:open="open" title="Contents" :recede="false" close-button>
    <AppGroupedList as="ol" aria-label="Table of contents" data-testid="governing-contents-sheet">
      <li v-for="p in provisions" :key="p.id">
        <AppGroupedRow
          button
          :title="p.citation ?? p.original_label ?? 'Draft'"
          :meta="p.heading ?? undefined"
          :style="indent(p.id)"
          :data-provision="p.id"
          @click="pick(p.id)"
        />
      </li>
    </AppGroupedList>
  </AppBottomSheet>
</template>
