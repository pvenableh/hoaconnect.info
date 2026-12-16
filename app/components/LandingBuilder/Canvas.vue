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
import { keepJoined } from "#core/shared/landing/section-kinds";

type CanvasBlock = LandingBlock | { id: string; type: string; enabled: boolean; [k: string]: any };

const props = withDefaults(
  defineProps<{
    blocks: CanvasBlock[];
    emptyTitle?: string;
    /** Replaces the landing's empty-state hint (which mentions Generate with AI). */
    emptyHint?: string;
    /** Which blocks can join the one above. Default: written sections. */
    joinable?: (block: any) => boolean;
  }>(),
  { emptyTitle: "No sections yet", emptyHint: undefined, joinable: (block: any) => block.type === "content" }
);
const emit = defineEmits<{
  (e: "remove", id: string): void;
  (e: "move", payload: { id: string; direction: "up" | "down" }): void;
  (e: "duplicate", id: string): void;
  (e: "reorder", blocks: any[]): void;
  /** The + between two cards: add a section at this place. */
  (e: "insert", at: number): void;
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

function onStrayDrag(e: DragEvent) {
  if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
}
let movedId = "";
function onDragStart(e: { oldIndex?: number }) {
  dragging.value = true;
  movedId = props.blocks[e.oldIndex ?? -1]?.id ?? "";
}
function onDragEnd() {
  dragging.value = false;
  const { blocks, loose } = keepJoined<CanvasBlock>(props.blocks, localBlocks.value, movedId);
  const alone = blocks.find((b) => b.id === loose);
  if (alone) alone.continues = false;
  localBlocks.value = blocks;
  emit("reorder", [...blocks]);
}

// The same move from the keyboard: the arrow keys on a card's drag handle. A
// section passes a whole joined run in one step, as it would when dragged.
const moved = ref("");
async function onHandleKey(e: KeyboardEvent, id: string) {
  const handle = (e.target as HTMLElement).closest<HTMLElement>(".drag-handle");
  if (!handle || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
  e.preventDefault();
  const before = localBlocks.value;
  const from = before.findIndex((b) => b.id === id);
  const step = e.key === "ArrowUp" ? -1 : 1;
  for (let to = from + step; to >= 0 && to < before.length; to += step) {
    const after = before.filter((b) => b.id !== id);
    after.splice(to, 0, before[from]!);
    const { blocks, loose } = keepJoined<CanvasBlock>(before, after, id);
    if (blocks.every((b, i) => b.id === before[i]!.id)) continue;
    const alone = blocks.find((b) => b.id === loose);
    if (alone) alone.continues = false;
    localBlocks.value = blocks;
    emit("reorder", [...blocks]);
    const block = blocks.find((b) => b.id === id);
    moved.value = `${titleOf(block)} is now ${blocks.indexOf(block!) + 1} of ${blocks.length}`;
    await nextTick();
    handle.focus(); // moving the card in the page drops its focus
    return;
  }
}

// A written section can join the one above it: one ground, one label, one number.
const canJoin = (block: CanvasBlock, index: number) => index > 0 && props.joinable(block);
const titleOf = (block?: CanvasBlock) => block?.title || block?.category || "this section";
function setExpanded(id: string, open: boolean) {
  expandedId.value = open ? id : null;
}

// The open section is brought into view: one just added, picked in the preview,
// or pushed off screen when the one above it closed.
const root = ref<HTMLElement | null>(null);
watch(expandedId, async (id) => {
  if (!id) return;
  await nextTick();
  await nextTick(); // a new section reaches the list a tick later
  // After a closing dialog has handed focus back, which scrolls to its button.
  setTimeout(() => {
    const card = [...(root.value?.querySelectorAll<HTMLElement>("[data-section]") ?? [])].find((el) => el.dataset.section === id);
    if (!card) return;
    const { top } = card.getBoundingClientRect();
    const margin = parseFloat(getComputedStyle(card).scrollMarginTop) || 0;
    if (top >= margin && top < window.innerHeight * 0.5) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    card.scrollIntoView({ block: "start", behavior: still ? "instant" : "smooth" });
  }, 60);
});
</script>

<template>
  <!-- A photo dropped between cards must not open in place of the builder. -->
  <div ref="root" class="min-h-full" @dragover="onStrayDrag" @drop="onStrayDrag">
    <div
      v-if="!localBlocks.length"
      class="rounded-xl border border-dashed t-border flex flex-col items-center justify-center text-center gap-2 py-14 px-6"
    >
      <span class="t-icon-chip !w-12 !h-12"><Icon name="lucide:layout-list" class="w-6 h-6" /></span>
      <p class="t-text font-medium">{{ emptyTitle }}</p>
      <p v-if="emptyHint" class="text-sm t-text-muted max-w-xs">{{ emptyHint }}</p>
      <p v-else class="text-sm t-text-muted max-w-xs">
        Add your first section, or use <strong>Generate with AI</strong> to draft a full site you can
        refine.
      </p>
    </div>

    <draggable
      v-else
      v-model="localBlocks"
      item-key="id"
      handle=".drag-handle"
      ghost-class="builder-ghost"
      animation="200"
      @start="onDragStart"
      @end="onDragEnd"
    >
      <template #item="{ element, index }">
        <div class="scroll-mt-[calc(var(--app-chrome-h,4rem)+4.5rem)]" :data-section="element.id" @keydown="onHandleKey($event, element.id)">
          <div class="flex items-center justify-center gap-1 py-1" :class="{ 'invisible': dragging }">
            <AppButton type="button" variant="ghost" size="sm" class="h-7 px-2 text-xs t-text-muted" :aria-label="`Add a section before ${titleOf(element)}`" data-testid="insert-section" @click="emit('insert', index)">
              <Icon name="lucide:plus" class="mr-1 size-3.5" /> Add
            </AppButton>
            <AppButton
              v-if="canJoin(element, index)"
              type="button"
              variant="ghost"
              size="sm"
              class="h-7 px-2 text-xs"
              :class="element.continues ? 't-text-accent' : 't-text-muted'"
              :aria-pressed="!!element.continues"
              :aria-label="`Join ${titleOf(element)} to ${titleOf(localBlocks[index - 1])}`"
              :title="element.continues ? 'These read as one section. Press to separate them.' : 'Make these two read as one section'"
              data-testid="join-sections"
              @click="element.continues = !element.continues"
            >
              <Icon :name="element.continues ? 'lucide:link' : 'lucide:unlink'" class="mr-1 size-3.5" /> {{ element.continues ? "Joined" : "Join" }}
            </AppButton>
          </div>
          <slot
            v-if="$slots.card"
            name="card"
            :block="element"
            :index="index"
            :is-first="index === 0"
            :is-last="index === localBlocks.length - 1"
            :expanded="expandedId === element.id"
            :set-expanded="(open: boolean) => setExpanded(element.id, open)"
          />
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
        </div>
      </template>
    </draggable>
    <p class="sr-only" aria-live="polite">{{ moved }}</p>
    <div v-if="localBlocks.length" class="flex justify-center py-1">
      <AppButton type="button" variant="ghost" size="sm" class="h-7 px-2 text-xs t-text-muted" aria-label="Add a section at the end" data-testid="insert-section-end" @click="emit('insert', localBlocks.length)">
        <Icon name="lucide:plus" class="mr-1 size-3.5" /> Add
      </AppButton>
    </div>
  </div>
</template>

<style scoped>
.builder-ghost {
  opacity: 0.5;
}
</style>
