<!--
  HomeTileRow — "At a glance" (was "Your tiles") (docs/plan-home-hybrid.md (b) "The tiles").

  At rest: a phone gets a horizontal scroll-snap row, each tile 42 % wide so
  the next one peeks (the cue that it scrolls); from 768 px, a 3-column grid.
  Each tile is a link to its page.

  Edit mode: a wrapping grid on every width (2 columns on a phone, so a drag
  never fights a sideways scroll), links off, tiles jiggle (owner decision vi),
  each has a `−` badge and a `⋯` Move to… menu, the `+ Add tile` tile asks for
  the catalog (emit `add`) unless at the cap, and a hint line. Reorder is
  AppSortable's: drag, Alt + ←/→/↑/↓, Alt + Home/End, Move to…, its Undo toast
  and live region. `Done` or Escape leaves.

  Every gesture has a visible twin: press and hold a tile at rest (400 ms,
  under 8 px of movement) enters edit mode and lifts that tile; the
  `Edit tiles` button does the same without the hold.

  Owns no data: the caller passes the tiles (useHomeTiles' order, with their
  numbers) and applies `update:order` / `remove` / `add`.
-->
<script setup lang="ts">
import { DropdownMenu, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { TILE_CAP } from "#core/shared/home/tiles";

export interface TileRowItem {
  key: string;
  label: string;
  value: string;
  sub?: string | null;
  tone?: "bad" | "warn" | "good" | null;
  route?: string | null;
  actionLabel?: string | null;
  loading?: boolean;
  error?: boolean;
}

const props = withDefaults(
  defineProps<{
    tiles: TileRowItem[];
    editing?: boolean;
    atCap?: boolean;
  }>(),
  { editing: false, atCap: false },
);
const emit = defineEmits<{
  "update:editing": [value: boolean];
  "update:order": [keys: string[]];
  remove: [key: string];
  /** Open the catalog sheet. */
  add: [];
  retry: [key: string];
}>();
defineSlots<{ mark?: (props: { tile: TileRowItem }) => unknown }>();

/** Press-and-hold to enter edit mode (plan (b)). */
const HOLD_MS = 400;
const HOLD_SLOP = 8;

const haptic = useHaptic();
const titleId = useId();
const root = ref<HTMLElement | null>(null);
const editButton = ref<{ $el?: HTMLElement } | null>(null);
const lifted = ref<string | null>(null);
const full = computed(() => props.atCap || props.tiles.length >= TILE_CAP);

function setEditing(on: boolean) {
  if (on === props.editing) return;
  if (!on) lifted.value = null;
  emit("update:editing", on);
}
function toggleEditing() {
  haptic.tap();
  setEditing(!props.editing);
}

// ── Press and hold (at rest) ────────────────────────────────────────────────
let hold: { timer: ReturnType<typeof setTimeout>; x: number; y: number; key: string } | null = null;
/** The hold fired: the click that ends the press must not follow the link. */
let swallowClick = false;

function cancelHold() {
  if (hold) clearTimeout(hold.timer);
  hold = null;
}
function onPointerDown(e: PointerEvent, key: string) {
  if (props.editing || (e.pointerType === "mouse" && e.button !== 0)) return;
  cancelHold();
  hold = {
    x: e.clientX,
    y: e.clientY,
    key,
    timer: setTimeout(() => {
      hold = null;
      swallowClick = true;
      lifted.value = key;
      haptic.fire("medium");
      setEditing(true);
    }, HOLD_MS),
  };
}
function onPointerMove(e: PointerEvent) {
  if (!hold) return;
  if (Math.hypot(e.clientX - hold.x, e.clientY - hold.y) >= HOLD_SLOP) cancelHold();
}
function onPointerEnd() {
  cancelHold();
  // The held tile settles once the finger lifts (a drag keeps it lifted
  // through AppSortable's choose / unchoose instead).
  if (lifted.value && !dragging) lifted.value = null;
}
function onClickCapture(e: MouseEvent) {
  if (!swallowClick) return;
  swallowClick = false;
  e.preventDefault();
  e.stopPropagation();
}
function onContextMenu(e: Event) {
  // A long press on a link opens the browser's menu on Android; the hold is ours.
  if (hold || lifted.value) e.preventDefault();
}

// ── Drag lift (edit mode) ───────────────────────────────────────────────────
let dragging = false;
function onChoose(e: { oldIndex?: number }) {
  dragging = true;
  const t = props.tiles[e.oldIndex ?? -1];
  if (t) lifted.value = t.key;
}
function onUnchoose() {
  dragging = false;
  lifted.value = null;
}

// ── Edits ───────────────────────────────────────────────────────────────────
function onReorder(items: TileRowItem[]) {
  emit("update:order", items.map((t) => t.key));
}

function focusAfterRemove(index: number) {
  nextTick(() => {
    const tiles = root.value?.querySelectorAll<HTMLElement>("[data-home-tile]");
    const next = tiles?.[Math.min(index, tiles.length - 1)];
    (next ?? root.value?.querySelector<HTMLElement>("[data-tile-add]") ?? editButton.value?.$el)?.focus();
  });
}
function removeTile(key: string) {
  const index = props.tiles.findIndex((t) => t.key === key);
  emit("remove", key);
  focusAfterRemove(Math.max(0, index));
}
function openCatalog() {
  if (full.value) return;
  haptic.tap();
  emit("add");
}

/** Each tile its own phase, so the grid never wobbles in lockstep. */
const jiggleStyle = (i: number) => ({
  "--jiggle-angle": i % 2 ? "-1.25deg" : "1.25deg",
  "--jiggle-delay": `${-((i * 97) % 260)}ms`,
});

// ── Escape leaves edit mode ─────────────────────────────────────────────────
// On window: an open sheet (the catalog) stops Escape at `document`, so it
// closes the sheet first and edit mode stays.
function onEscape(e: KeyboardEvent) {
  if (e.key !== "Escape" || !props.editing || e.defaultPrevented) return;
  e.preventDefault();
  setEditing(false);
  nextTick(() => editButton.value?.$el?.focus());
}
onMounted(() => window.addEventListener("keydown", onEscape));
onBeforeUnmount(() => {
  window.removeEventListener("keydown", onEscape);
  cancelHold();
});
</script>

<template>
  <section ref="root" class="tile-row" :class="{ 'tile-row--editing': editing }" :aria-labelledby="titleId">
    <div class="tile-row__head">
      <h2 :id="titleId" class="t-eyebrow">At a glance</h2>
      <span class="tile-row__tick">
        <AppButton
          ref="editButton"
          type="button"
          variant="link"
          size="sm"
          class="tile-row__edit"
          :aria-pressed="editing"
          data-tile-edit
          @click="toggleEditing"
        >
          {{ editing ? "Done" : "Edit tiles" }}
        </AppButton>
        <AppHapticTick @tap="toggleEditing" />
      </span>
    </div>

    <AppSortable
      :model-value="tiles"
      item-key="key"
      label="tiles"
      orientation="both"
      :disabled="!editing"
      :item-name="(t: TileRowItem) => t.label"
      item-class="tile-row__cell"
      draggable=".tile-row__cell"
      class="tile-row__list"
      :class="editing ? 'tile-row__list--grid' : 'tile-row__list--rest'"
      @update:model-value="onReorder"
      @choose="onChoose"
      @unchoose="onUnchoose"
    >
      <template #item="{ element, index, options, moveTo }">
        <div
          class="tile-row__hold"
          @pointerdown="onPointerDown($event, element.key)"
          @pointermove="onPointerMove"
          @pointerup="onPointerEnd"
          @pointercancel="onPointerEnd"
          @pointerleave="onPointerEnd"
          @click.capture="onClickCapture"
          @contextmenu="onContextMenu"
        >
          <HomeTile
            :label="element.label"
            :value="element.value"
            :sub="element.sub"
            :tone="element.tone"
            :route="element.route"
            :action="element.actionLabel"
            :loading="element.loading"
            :error="element.error"
            :editing="editing"
            :lifted="lifted === element.key"
            :style="editing ? jiggleStyle(index) : undefined"
            @remove="removeTile(element.key)"
            @retry="emit('retry', element.key)"
          >
            <template v-if="$slots.mark" #mark><slot name="mark" :tile="element" /></template>
          </HomeTile>
          <DropdownMenu v-if="editing && tiles.length > 1">
            <DropdownMenuTrigger as-child>
              <AppButton
                type="button"
                variant="ghost"
                size="icon-sm"
                class="tile-row__more"
                :aria-label="`Move ${element.label}`"
              >
                <Icon name="lucide:ellipsis" class="size-4" />
              </AppButton>
            </DropdownMenuTrigger>
            <AppDropdownMenuContent align="end">
              <DropdownMenuItem v-for="o in options" :key="o.to" @select="moveTo(o.to)">
                Move to position {{ o.position }}
              </DropdownMenuItem>
            </AppDropdownMenuContent>
          </DropdownMenu>
        </div>
      </template>
      <template v-if="editing && !full" #footer>
        <span class="tile-row__add-cell">
          <AppButton
            type="button"
            variant="outline"
            class="tile-row__add"
            aria-label="Add a tile"
            data-tile-add
            @click="openCatalog"
          >
            + Add tile
          </AppButton>
          <AppHapticTick @tap="openCatalog" />
        </span>
      </template>
    </AppSortable>

    <p v-if="editing" class="type-meta tile-row__hint">
      Drag to reorder. Tap − to remove.
      <span class="sr-only">Alt and the arrow keys move a focused tile; Delete removes it; Escape is Done.</span>
    </p>
  </section>
</template>

<style scoped>
/* Every home band's title row is one height, so two columns line up. */
.tile-row__head {
  display: flex;
  min-height: 2.75rem;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin-bottom: 0.5rem;
  padding-inline: 0.25rem;
}
.tile-row__tick {
  position: relative;
  display: inline-flex;
}
.tile-row__edit {
  padding-inline: 0.25rem;
}

/* AppSortable hands its attrs to vuedraggable's element: this is the list. It
   is inside AppSortable, not this component's root, so the rules reach it with
   :deep(). */
.tile-row :deep(.tile-row__list--rest) {
  display: flex;
  gap: 10px;
  overflow-x: auto;
  scroll-snap-type: x mandatory;
  scrollbar-width: none;
  /* Room for the lift and the card shadow inside the scroller. */
  padding: 2px 2px 8px;
  margin: 0 -2px;
}
.tile-row :deep(.tile-row__list--rest::-webkit-scrollbar) {
  display: none;
}
.tile-row :deep(.tile-row__list--rest > .tile-row__cell) {
  flex: 0 0 42%;
  min-width: 0;
  scroll-snap-align: start;
}
@media (min-width: 768px) {
  .tile-row :deep(.tile-row__list--rest) {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
    overflow: visible;
    padding: 0;
    margin: 0;
  }
}

.tile-row :deep(.tile-row__list--grid) {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 10px;
  /* The `−` badges sit 10px outside each tile. */
  padding: 10px 10px 0 0;
}
@media (min-width: 768px) {
  .tile-row :deep(.tile-row__list--grid) {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 16px 12px;
  }
}

.tile-row__hold {
  position: relative;
  height: 100%;
  -webkit-touch-callout: none;
}
.tile-row__hold > :deep(.home-tile) {
  height: 100%;
}
.tile-row--editing .tile-row__hold > :deep(.home-tile) {
  min-height: 132px;
  /* Room for the ⋯ menu at the foot. */
  padding-bottom: 40px;
}
.tile-row__more {
  position: absolute;
  right: 6px;
  bottom: 4px;
  z-index: 3;
}

.tile-row__add-cell {
  position: relative;
  display: flex;
}
.tile-row__add {
  flex: 1;
  height: auto;
  min-height: 132px;
  border-style: dashed;
}

.tile-row__hint {
  margin-top: 0.5rem;
}
</style>
