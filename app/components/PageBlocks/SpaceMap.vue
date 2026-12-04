<script setup lang="ts">
/**
 * A page's space map block (docs/spec-pages.md, "The records" › space_map):
 * the map as this viewer sees it on Spaces. A member sees their own spaces
 * highlighted and every other space as a blank shape (Spaces, Decided 2); a
 * runner sees every space. The route sends no block to a member with no space
 * on the map, so this never draws an empty map.
 */
import type { ResolvedSpaceMapBlock } from "#core/server/utils/page-blocks";
import type { CanvasMark } from "~/components/spaces/SpaceMapCanvas.vue";

const props = defineProps<{ block: ResolvedSpaceMapBlock }>();
const spacesApi = useSpaces();

const m = computed(() => props.block.map);
const marks = computed<CanvasMark[]>(() =>
  m.value.spaces.map((s, i) =>
    s.kind === "shape"
      ? { key: `shape-${i}`, placement: s.placement, tone: "shape" as const }
      : s.kind === "own"
        ? { key: s.id, placement: s.placement, label: s.label, tone: "own" as const, title: s.label }
        : { key: s.id, placement: s.placement, label: s.label, tone: s.status === "out_of_service" ? ("out" as const) : ("space" as const), title: s.label }
  )
);
const own = computed(() => m.value.spaces.flatMap((s) => (s.kind === "own" ? [s.label] : [])));
const runner = computed(() => m.value.spaces.some((s) => s.kind === "full"));
const image = computed(() => (m.value.image ? spacesApi.mapImageUrl(m.value.image) : null));
</script>

<template>
  <section class="space-y-2" :data-page-block="block.id" data-page-block-type="space_map" :aria-labelledby="`page-block-${block.id}`">
    <h2 :id="`page-block-${block.id}`" class="type-section t-text">{{ block.heading || m.title }}</h2>
    <p v-if="own.length" class="text-sm t-text-muted">Yours here: {{ own.join(", ") }}. Other spaces are shown as plain shapes.</p>
    <p v-else-if="runner" class="text-sm t-text-muted">Every space on {{ m.title }}.</p>
    <SpacesSpaceMapCanvas
      :kind="m.kind"
      :image="image"
      :width="m.width"
      :height="m.height"
      :rows="m.grid_rows"
      :columns="m.grid_columns"
      :marks="marks"
      :label="own.length ? `${m.title}: your spaces highlighted` : m.title"
    />
  </section>
</template>
