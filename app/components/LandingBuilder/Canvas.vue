<script setup lang="ts">
// The drag-drop section canvas. vuedraggable reorders the blocks (new sections
// are added from the palette); a local mirror guarded by a `dragging` flag keeps
// vuedraggable from fighting the parent's prop updates. One section expands at a
// time (expandedId, v-model). Mirrors EmailBuilder/Canvas.
//
// Takes any block list with ids: the landing's sections, or a page's blocks.
// A host with its own block types renders each card through the `card` slot
// (block, index, isFirst, isLast, expanded, setExpanded); the landing uses the
// default, LandingBuilderBlockCard. The empty state's copy is a prop. The slot
// sits in a <div>: vuedraggable drags only an item root it can mark
// `data-draggable`, and a bare <slot> (a fragment) can't carry the mark.
import draggable from "vuedraggable";
import type { LandingBlock } from "#core/shared/utils/landing";

type CanvasBlock = LandingBlock | { id: string; type: string; enabled: boolean; [k: string]: any };

const props = withDefaults(
  defineProps<{
    blocks: CanvasBlock[];
    emptyTitle?: string;
    /** Replaces the landing's empty-state hint (which mentions Generate with AI). */
    emptyHint?: string;
  }>(),
  { emptyTitle: "No sections yet", emptyHint: undefined }
);
const emit = defineEmits<{
  (e: "remove", id: string): void;
  (e: "move", payload: { id: string; direction: "up" | "down" }): void;
  (e: "duplicate", id: string): void;
  (e: "reorder", blocks: any[]): void;
}>();

const expandedId = defineModel<string | null>("expandedId", { default: null });

const dragging = ref(false);
const localBlocks = ref<CanvasBlock[]>([...props.blocks]);

watch(
  () => props.blocks,
  (next) => {
    if (!dragging.value) localBlocks.value = [...next];
  },
  { deep: false }
);

function onDragEnd() {
  dragging.value = false;
  emit("reorder", [...localBlocks.value]);
}
function setExpanded(id: string, open: boolean) {
  expandedId.value = open ? id : null;
}
</script>

<template>
  <div class="min-h-full">
    <div
      v-if="!localBlocks.length"
      class="rounded-xl border border-dashed t-border flex flex-col items-center justify-center text-center gap-2 py-14 px-6"
    >
      <span class="t-icon-chip !w-12 !h-12"><Icon name="lucide:layout-list" class="w-6 h-6" /></span>
      <p class="t-text font-medium">{{ emptyTitle }}</p>
      <p v-if="emptyHint" class="text-sm t-text-muted max-w-xs">{{ emptyHint }}</p>
      <p v-else class="text-sm t-text-muted max-w-xs">
        Add sections from the palette, or use <strong>Generate with AI</strong> to draft a full site
        you can refine.
      </p>
    </div>

    <draggable
      v-else
      v-model="localBlocks"
      item-key="id"
      handle=".drag-handle"
      ghost-class="builder-ghost"
      animation="200"
      class="space-y-2"
      @start="dragging = true"
      @end="onDragEnd"
    >
      <template #item="{ element, index }">
        <div v-if="$slots.card">
          <slot
            name="card"
            :block="element"
            :index="index"
            :is-first="index === 0"
            :is-last="index === localBlocks.length - 1"
            :expanded="expandedId === element.id"
            :set-expanded="(open: boolean) => setExpanded(element.id, open)"
          />
        </div>
        <LandingBuilderBlockCard
          v-else
          :block="element"
          :is-first="index === 0"
          :is-last="index === localBlocks.length - 1"
          :expanded="expandedId === element.id"
          @update:expanded="setExpanded(element.id, $event)"
          @remove="emit('remove', $event)"
          @move="emit('move', $event)"
          @duplicate="emit('duplicate', $event)"
        />
      </template>
    </draggable>
  </div>
</template>

<style scoped>
.builder-ghost {
  opacity: 0.5;
}
</style>
