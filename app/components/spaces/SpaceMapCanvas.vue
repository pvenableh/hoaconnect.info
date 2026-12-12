<!--
  SpacesSpaceMapCanvas — one map drawn (docs/spec-spaces.md, "Maps"): a floor
  plan with its pins, or a grid of cells. It only draws what it is given; the
  caller decides what each mark is (`own`: the viewer's, highlighted; `space`:
  a runner's view of any space; `out`: out of service; `shape`: a member's
  view of someone else's space, blank, with nothing to open).

  Floor plans zoom (buttons, or Ctrl/⌘ + wheel) and pan (drag the plan, or
  scroll). With `editable`, a click on the plan or an empty cell asks to place
  (`place`), a pin drags to a new place (`move`), arrow keys nudge the focused
  pin (Shift for a bigger step), Delete takes it off (`remove`), and a click on
  a filled cell clears it. With `pickable`, a click on a mark opens it (`pick`).

  The canvas is a picture: every map also has a list view (the caller's table),
  which is the accessible view.
-->
<script setup lang="ts">
import type { Placement, SpaceMapKind } from "#core/shared/spaces/records";

export interface CanvasMark {
  key: string;
  placement: Placement;
  /** Printed on the pin or cell. Shapes have none. */
  label?: string | null;
  tone: "own" | "space" | "out" | "shape";
  /** For a pin's accessible name. */
  title?: string;
}

const props = withDefaults(
  defineProps<{
    kind: SpaceMapKind;
    /** The floor plan's served URL. */
    image?: string | null;
    width?: number | null;
    height?: number | null;
    rows?: number | null;
    columns?: number | null;
    marks: CanvasMark[];
    editable?: boolean;
    pickable?: boolean;
    selectedKey?: string | null;
    /** Accessible name of the drawing. */
    label?: string;
  }>(),
  { image: null, width: null, height: null, rows: null, columns: null, editable: false, pickable: false, selectedKey: null, label: "Map" }
);

const emit = defineEmits<{
  place: [placement: Placement];
  move: [key: string, placement: Placement];
  remove: [key: string];
  pick: [key: string];
}>();

const interactive = computed(() => props.editable || props.pickable);

// ── Floor plan: zoom and pan ────────────────────────────────────────────────
const ZOOMS = [1, 1.5, 2, 3, 4] as const;
const zoomIndex = ref(0);
const zoom = computed(() => ZOOMS[zoomIndex.value]!);
const viewport = ref<HTMLElement | null>(null);
const plane = ref<HTMLElement | null>(null);

const natural = ref<{ w: number; h: number } | null>(null);
const aspect = computed(() => {
  const w = props.width || natural.value?.w || 4;
  const h = props.height || natural.value?.h || 3;
  return `${w} / ${h}`;
});
function onImageLoad(e: Event) {
  const img = e.target as HTMLImageElement;
  if (img.naturalWidth && img.naturalHeight) natural.value = { w: img.naturalWidth, h: img.naturalHeight };
}

/** Zoom keeping the viewport's centre where it was. */
function setZoom(index: number) {
  const next = Math.min(ZOOMS.length - 1, Math.max(0, index));
  if (next === zoomIndex.value) return;
  const vp = viewport.value;
  const before = zoom.value;
  const cx = vp ? (vp.scrollLeft + vp.clientWidth / 2) / before : 0;
  const cy = vp ? (vp.scrollTop + vp.clientHeight / 2) / before : 0;
  zoomIndex.value = next;
  nextTick(() => {
    if (!vp) return;
    vp.scrollLeft = cx * zoom.value - vp.clientWidth / 2;
    vp.scrollTop = cy * zoom.value - vp.clientHeight / 2;
  });
}
function onWheel(e: WheelEvent) {
  if (!(e.ctrlKey || e.metaKey)) return;
  e.preventDefault();
  setZoom(zoomIndex.value + (e.deltaY < 0 ? 1 : -1));
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const round = (n: number) => Math.round(n * 10_000) / 10_000;

function shareAt(clientX: number, clientY: number): { x: number; y: number } | null {
  const el = plane.value;
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  return { x: round(clamp01((clientX - r.left) / r.width)), y: round(clamp01((clientY - r.top) / r.height)) };
}

// A press on the plan pans when it moves, and places (editable) when it doesn't.
let press: { x: number; y: number; left: number; top: number; panned: boolean; id: number } | null = null;
function onPlanePointerDown(e: PointerEvent) {
  if (e.button !== 0 || !viewport.value) return;
  press = { x: e.clientX, y: e.clientY, left: viewport.value.scrollLeft, top: viewport.value.scrollTop, panned: false, id: e.pointerId };
}
function onPlanePointerMove(e: PointerEvent) {
  if (dragging.value) return onPinDrag(e);
  if (!press || press.id !== e.pointerId || !viewport.value) return;
  const dx = e.clientX - press.x;
  const dy = e.clientY - press.y;
  if (!press.panned && Math.hypot(dx, dy) < 5) return;
  press.panned = true;
  viewport.value.scrollLeft = press.left - dx;
  viewport.value.scrollTop = press.top - dy;
}
function onPlanePointerUp(e: PointerEvent) {
  if (dragging.value) return onPinDrop(e);
  const p = press;
  press = null;
  if (!p || p.panned || !props.editable) return;
  const share = shareAt(e.clientX, e.clientY);
  if (share) emit("place", { kind: "pin", ...share });
}

// ── Pins ────────────────────────────────────────────────────────────────────
const pins = computed(() => props.marks.filter((m): m is CanvasMark & { placement: { kind: "pin"; x: number; y: number } } => m.placement.kind === "pin"));
const dragging = ref<{ key: string; x: number; y: number; moved: boolean; id: number } | null>(null);

function onPinPointerDown(m: CanvasMark, e: PointerEvent) {
  if (!interactive.value || m.tone === "shape" || e.button !== 0) return;
  e.stopPropagation();
  press = null;
  if (!props.editable || m.placement.kind !== "pin") return;
  (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  dragging.value = { key: m.key, x: m.placement.x, y: m.placement.y, moved: false, id: e.pointerId };
}
function onPinDrag(e: PointerEvent) {
  const d = dragging.value;
  if (!d || d.id !== e.pointerId) return;
  const share = shareAt(e.clientX, e.clientY);
  if (!share) return;
  if (!d.moved && Math.hypot(share.x - d.x, share.y - d.y) < 0.004) return;
  dragging.value = { ...d, ...share, moved: true };
}
function onPinDrop(e: PointerEvent) {
  const d = dragging.value;
  dragging.value = null;
  if (!d || d.id !== e.pointerId) return;
  if (d.moved) emit("move", d.key, { kind: "pin", x: d.x, y: d.y });
  else emit("pick", d.key);
}
function onPinClick(m: CanvasMark) {
  // Editable pins pick on pointer-up (above); a click here is a keyboard Enter or a pickable view.
  if (m.tone === "shape" || !interactive.value || (props.editable && dragging.value)) return;
  if (!props.editable) emit("pick", m.key);
}
function pinPosition(m: CanvasMark & { placement: { kind: "pin"; x: number; y: number } }) {
  const d = dragging.value;
  const x = d && d.key === m.key ? d.x : m.placement.x;
  const y = d && d.key === m.key ? d.y : m.placement.y;
  return { left: `${x * 100}%`, top: `${y * 100}%` };
}
function onPinKey(m: CanvasMark, e: KeyboardEvent) {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    emit("pick", m.key);
    return;
  }
  if (!props.editable || m.placement.kind !== "pin") return;
  if (e.key === "Delete" || e.key === "Backspace") {
    e.preventDefault();
    emit("remove", m.key);
    return;
  }
  const step = e.shiftKey ? 0.02 : 0.004;
  const delta: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
  const d = delta[e.key];
  if (!d) return;
  e.preventDefault();
  emit("move", m.key, { kind: "pin", x: round(clamp01(m.placement.x + d[0])), y: round(clamp01(m.placement.y + d[1])) });
}

// ── Grid ────────────────────────────────────────────────────────────────────
const cellMarks = computed(() => {
  const out = new Map<string, CanvasMark>();
  for (const m of props.marks) if (m.placement.kind === "cell") out.set(`${m.placement.row}:${m.placement.column}`, m);
  return out;
});
const cells = computed(() => {
  const rows = props.rows ?? 0;
  const cols = props.columns ?? 0;
  const out: { row: number; column: number; mark: CanvasMark | null }[] = [];
  for (let r = 1; r <= rows; r++) for (let c = 1; c <= cols; c++) out.push({ row: r, column: c, mark: cellMarks.value.get(`${r}:${c}`) ?? null });
  return out;
});
function onCell(cell: { row: number; column: number; mark: CanvasMark | null }) {
  if (props.editable) {
    if (cell.mark && cell.mark.tone !== "shape") emit("remove", cell.mark.key);
    else if (!cell.mark) emit("place", { kind: "cell", row: cell.row, column: cell.column });
    return;
  }
  if (props.pickable && cell.mark && cell.mark.tone !== "shape") emit("pick", cell.mark.key);
}
const cellInteractive = (cell: { mark: CanvasMark | null }) =>
  props.editable || (props.pickable && !!cell.mark && cell.mark.tone !== "shape");

const toneClass = (m: CanvasMark | null, selected = false) => {
  if (!m) return "space-map__cell--empty";
  if (selected) return "space-map__mark--selected";
  return `space-map__mark--${m.tone}`;
};
const markName = (m: CanvasMark) => m.title || m.label || "Space";
</script>

<template>
  <div class="space-map grid gap-2" :data-kind="kind">
    <template v-if="kind === 'floor_plan'">
      <div class="flex items-center justify-end gap-1">
        <AppButton type="button" size="icon" variant="ghost" class="size-8" :disabled="zoomIndex === 0" aria-label="Zoom out" @click="setZoom(zoomIndex - 1)">
          <Icon name="lucide:zoom-out" class="size-4" />
        </AppButton>
        <span class="text-xs t-text-muted tabular-nums w-10 text-center" aria-live="polite">{{ Math.round(zoom * 100) }}%</span>
        <AppButton type="button" size="icon" variant="ghost" class="size-8" :disabled="zoomIndex === ZOOMS.length - 1" aria-label="Zoom in" @click="setZoom(zoomIndex + 1)">
          <Icon name="lucide:zoom-in" class="size-4" />
        </AppButton>
        <AppButton type="button" size="icon" variant="ghost" class="size-8" :disabled="zoomIndex === 0" aria-label="Fit the plan" @click="setZoom(0)">
          <Icon name="lucide:maximize" class="size-4" />
        </AppButton>
      </div>
      <div
        ref="viewport"
        class="space-map__viewport glass-edge rounded-xl t-bg-subtle"
        :class="{ 'space-map__viewport--edit': editable }"
        role="group"
        :aria-label="label"
        @wheel="onWheel"
      >
        <div
          ref="plane"
          class="space-map__plane"
          :style="{ width: `${zoom * 100}%`, aspectRatio: aspect }"
          @pointerdown="onPlanePointerDown"
          @pointermove="onPlanePointerMove"
          @pointerup="onPlanePointerUp"
          @pointercancel="press = null; dragging = null"
        >
          <img v-if="image" :src="image" alt="" class="space-map__image" draggable="false" @load="onImageLoad" />
          <div v-else class="space-map__no-image t-text-muted text-sm">No plan uploaded yet</div>
          <template v-for="m in pins" :key="m.key">
            <span v-if="m.tone === 'shape'" class="space-map__pin space-map__pin--shape" :style="pinPosition(m)" aria-hidden="true" />
            <span
              v-else
              class="space-map__pin text-xs font-semibold"
              :class="[toneClass(m, m.key === selectedKey), { 'space-map__pin--live': interactive, 'space-map__pin--dragging': dragging?.key === m.key }]"
              :style="pinPosition(m)"
              :role="interactive ? 'button' : undefined"
              :tabindex="interactive ? 0 : undefined"
              :aria-label="interactive ? markName(m) : undefined"
              :aria-pressed="editable ? m.key === selectedKey : undefined"
              :data-pin="m.key"
              @pointerdown="onPinPointerDown(m, $event)"
              @click.stop="onPinClick(m)"
              @keydown="onPinKey(m, $event)"
            >
              <span class="space-map__pin-label">{{ m.label }}</span>
            </span>
          </template>
        </div>
      </div>
    </template>

    <div v-else class="space-map__grid-scroll glass-edge rounded-xl t-bg-subtle" role="group" :aria-label="label">
      <div class="space-map__grid" :style="{ gridTemplateColumns: `repeat(${columns || 1}, minmax(2.75rem, 1fr))` }">
        <template v-for="cell in cells" :key="`${cell.row}:${cell.column}`">
          <AppButton
            v-if="cellInteractive(cell)"
            type="button"
            variant="ghost"
            class="space-map__cell text-xs font-semibold"
            :class="toneClass(cell.mark, !!cell.mark && cell.mark.key === selectedKey)"
            :aria-label="cell.mark ? `${markName(cell.mark)}, row ${cell.row}, column ${cell.column}${editable ? ': clear' : ''}` : `Row ${cell.row}, column ${cell.column}: place here`"
            :data-cell="`${cell.row}:${cell.column}`"
            @click="onCell(cell)"
          >
            <span class="truncate">{{ cell.mark?.label }}</span>
          </AppButton>
          <div
            v-else
            class="space-map__cell text-xs font-semibold"
            :class="toneClass(cell.mark)"
            :data-cell="`${cell.row}:${cell.column}`"
            :aria-hidden="!cell.mark || cell.mark.tone === 'shape' ? 'true' : undefined"
          >
            <span class="truncate">{{ cell.mark?.label }}</span>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.space-map__viewport {
  position: relative;
  overflow: auto;
  max-height: 70vh;
  max-height: 70dvh;
  touch-action: pan-x pan-y pinch-zoom;
  cursor: grab;
}
.space-map__viewport--edit {
  cursor: crosshair;
}
.space-map__plane {
  position: relative;
  min-width: 100%;
  user-select: none;
}
.space-map__image {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  pointer-events: none;
}
.space-map__no-image {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}
.space-map__pin {
  position: absolute;
  transform: translate(-50%, -50%);
  min-width: 1.75rem;
  height: 1.75rem;
  padding: 0 0.375rem;
  border-radius: 9999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
  box-shadow: 0 1px 3px color-mix(in srgb, var(--theme-text-primary, currentColor) 25%, transparent);
  white-space: nowrap;
}
.space-map__pin--live {
  cursor: pointer;
  touch-action: none;
}
.space-map__pin--dragging {
  cursor: grabbing;
  z-index: 2;
}
.space-map__pin:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
}
.space-map__pin--shape {
  min-width: 0.875rem;
  width: 0.875rem;
  height: 0.875rem;
  padding: 0;
  background: color-mix(in srgb, var(--theme-text-muted) 45%, transparent);
  box-shadow: none;
}
.space-map__grid-scroll {
  overflow: auto;
  max-height: 70vh;
  max-height: 70dvh;
  padding: 0.5rem;
}
.space-map__grid {
  display: grid;
  gap: 0.25rem;
}
.space-map__cell {
  height: 2.75rem;
  min-width: 2.75rem;
  border-radius: 0.5rem; /* allow-shape: a plan grid cell, like a calendar cell */
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 0.25rem;
  overflow: hidden;
}
.space-map__cell--empty {
  border: 1px dashed color-mix(in srgb, var(--theme-text-muted) 55%, transparent);
  background: color-mix(in srgb, var(--theme-text-muted) 6%, transparent);
}
.space-map__mark--own,
.space-map__mark--selected {
  background: var(--primary);
  color: var(--primary-foreground);
}
.space-map__mark--selected {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
}
.space-map__mark--space {
  background: var(--theme-bg-elevated, var(--card));
  color: var(--theme-text-primary, var(--foreground));
  border: 1px solid var(--theme-border-light, var(--border));
}
.space-map__mark--out {
  background: color-mix(in srgb, var(--destructive) 15%, transparent);
  color: var(--destructive);
  border: 1px solid color-mix(in srgb, var(--destructive) 40%, transparent);
}
.space-map__mark--shape {
  background: color-mix(in srgb, var(--theme-text-muted) 30%, transparent);
}
</style>
