<script setup lang="ts">
// The open app's pages as one sticky row of tabs ("floors"), at 1024px and up
// (docs/plan-earnest-shell-parity.md, P1; ported from Earnest's AppFloorStrip).
// Presentational: useCalmShell supplies the groups. Each tab is a link to its
// page. Left and Right move along the row; Home and End jump. Tabs that do not
// fit go behind More, under their group's heading.
import { DropdownMenu, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { stripFit, type FloorGroup } from "#core/shared/nav/shell";
import { onRowKeydown } from "#core/app/utils/list-keys";

const props = defineProps<{
  /** The app's name, for the row's accessible name. */
  title: string;
  groups: FloorGroup[];
  activeId?: string | null;
}>();

// What sticks under the chrome (table headers, side rails) clears the strip too.
const strip = ref<HTMLElement | null>(null);
useChromeHeight(strip, "--app-strip-h");

// The strip names the page, so the bar keeps the community's name (App/Nav.vue).
const floorStrip = useFloorStripShown();
let unregister: (() => void) | null = null;
onMounted(() => (unregister = floorStrip.register()));
onBeforeUnmount(() => unregister?.());

// ── Floating (iOS 26) ───────────────────────────────────────────────────────
// No band of its own: the tabs are a glass capsule over the page. Once the
// strip is about to stick under the bar it takes over the bar's scroll-edge
// fade (`data-stuck`, earnest-ui.css .lg-edge), one soft fade under both rows
// of floating controls, so content slides under them rather than meeting an
// edge. A little early (STICK_EARLY), so the bar's fade never lies across the
// tabs as they arrive.
const STICK_EARLY = 24;
const stuck = ref(false);
let frame = 0;
function measureStuck() {
  frame = 0;
  const el = strip.value;
  if (!el) return;
  const top = parseFloat(getComputedStyle(el).top) || 0;
  stuck.value = el.getBoundingClientRect().top <= top + STICK_EARLY;
}
const onScroll = () => {
  if (!frame) frame = requestAnimationFrame(measureStuck);
};
// The title above arrives after the strip on a cold load and pushes it down with
// no scroll: measured only then, the strip stayed "stuck" and its fade lay over
// the title.
let titleSize: ResizeObserver | null = null;
onMounted(() => {
  measureStuck();
  const title = document.getElementById("app-header-outlet");
  if (title && typeof ResizeObserver !== "undefined") {
    titleSize = new ResizeObserver(onScroll);
    titleSize.observe(title);
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onScroll, { passive: true });
});
onBeforeUnmount(() => {
  titleSize?.disconnect();
  window.removeEventListener("scroll", onScroll);
  window.removeEventListener("resize", onScroll);
  if (frame) cancelAnimationFrame(frame);
});

// The page's own column, so the tabs line up with the title and the content.
const { pageWide } = usePageWidth();

const items = computed(() => props.groups.flatMap((g) => g.items));
const totalBadge = computed(() => items.value.reduce((n, i) => n + (i.badge ?? 0), 0));

// ── What fits ───────────────────────────────────────────────────────────────
// A hidden copy of the whole row is measured, so a tab behind More still has a
// width and the row can take it back when the window grows.
const row = ref<HTMLElement | null>(null);
const ghost = ref<HTMLElement | null>(null);
const available = ref(0);
const widths = ref<number[]>([]);
const moreWidth = ref(0);
/** The track's own padding, both sides (with a pixel to spare), and the gap before More. */
const TRACK_EDGE = 10;
const MORE_GAP = 4;

function measureRow() {
  if (!row.value || !ghost.value) return;
  const cells = Array.from(ghost.value.children, (el) => el.getBoundingClientRect().width);
  moreWidth.value = (cells.pop() ?? 0) + MORE_GAP;
  widths.value = cells;
  available.value = row.value.getBoundingClientRect().width - TRACK_EDGE;
}

const fit = computed(() =>
  // A stale measurement (the pages just changed) says nothing about these.
  widths.value.length === items.value.length
    ? stripFit(widths.value, available.value, moreWidth.value, items.value.findIndex((i) => i.id === props.activeId))
    : { shown: items.value.map((_, i) => i), more: [] }
);
const shown = computed(() => fit.value.shown.map((i) => items.value[i]!));
const hidden = computed(() => {
  const ids = new Set(fit.value.more.map((i) => items.value[i]!.id));
  return props.groups
    .map((g) => ({ ...g, items: g.items.filter((i) => ids.has(i.id)) }))
    .filter((g) => g.items.length > 0);
});
const hiddenBadge = computed(() => hidden.value.flatMap((g) => g.items).reduce((n, i) => n + (i.badge ?? 0), 0));

// ── The thumb ───────────────────────────────────────────────────────────────
const activeIndex = computed(() => shown.value.findIndex((i) => i.id === props.activeId));
const { trackEl, setItemRef, thumbStyle, measured } = useSlidingThumb(activeIndex, {
  liquid: false,
  watchSource: () => shown.value.map((i) => `${i.id}${i.label}${i.badge ?? ""}`).join("|"),
});
// The track is the glass: its light follows the pointer as the bar's capsules' does.
const { onLightMove, onLightLeave } = useGlassLight(trackEl);

// The first placement is not a move: the thumb appears where it belongs.
const settled = ref(false);
watch(measured, (on) => on && requestAnimationFrame(() => (settled.value = true)), { flush: "post" });

let ro: ResizeObserver | null = null;
onMounted(() => {
  measureRow();
  if (typeof ResizeObserver === "undefined") return;
  // The row for the window, the ghost for labels, counts and late fonts.
  ro = new ResizeObserver(measureRow);
  if (row.value) ro.observe(row.value);
  if (ghost.value) ro.observe(ghost.value);
});
onBeforeUnmount(() => ro?.disconnect());
watch(items, () => nextTick(measureRow));
</script>

<template>
  <nav
    ref="strip"
    class="app-strip lg-edge"
    :aria-label="`${title} pages`"
    data-app-strip
    :data-stuck="stuck || undefined"
    @keydown="onRowKeydown"
  >
    <div class="mx-auto w-full px-6" :class="pageWide ? 'max-w-7xl' : 'max-w-6xl'">
      <div ref="row" class="app-strip__row">
        <div
          ref="trackEl"
          class="app-strip__track lg"
          @pointermove="onLightMove"
          @pointerleave="onLightLeave"
        >
          <span
            class="app-strip__thumb glass-active-thumb"
            :class="{ 'app-strip__thumb--settled': settled }"
            :style="thumbStyle"
            aria-hidden="true"
          />
          <NuxtLink
            v-for="(item, i) in shown"
            :key="item.id"
            :ref="setItemRef(i)"
            :to="item.to"
            class="app-strip__item"
            :class="{ 'app-strip__item--on': item.id === activeId }"
            :aria-current="item.id === activeId ? 'page' : undefined"
            :data-strip-tab="item.id"
          >
            <span>{{ item.label }}</span>
            <template v-if="item.badge">
              <span class="app-strip__count" aria-hidden="true">{{ item.badge }}</span>
              <span class="sr-only">, {{ item.badge }} waiting</span>
            </template>
          </NuxtLink>

          <!-- More is the capsule's last cell, so the tabs read as one pill. -->
          <DropdownMenu v-if="hidden.length">
            <DropdownMenuTrigger as-child>
              <!-- allow-raw-button: the row's last tab, the same cell as its link siblings -->
              <button type="button" class="app-strip__item app-strip__more" data-strip-more>
                <span>More</span>
                <template v-if="hiddenBadge">
                  <span class="app-strip__count" aria-hidden="true">{{ hiddenBadge }}</span>
                  <span class="sr-only">, {{ hiddenBadge }} waiting</span>
                </template>
                <Icon name="lucide:chevron-down" class="app-strip__chevron" aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <AppDropdownMenuContent align="end" class="min-w-56">
              <template v-for="group in hidden" :key="group.id">
                <!-- A heading, not a choice: small muted capitals, a rule and room above (but the first). -->
                <DropdownMenuLabel v-if="group.label" class="app-strip__group type-micro">{{ group.label }}</DropdownMenuLabel>
                <DropdownMenuItem v-for="item in group.items" :key="item.id" as-child class="cursor-pointer">
                  <NuxtLink :to="item.to" :data-strip-more-item="item.id">
                    {{ item.label }}
                    <template v-if="item.badge">
                      <span class="app-strip__count ml-auto" aria-hidden="true">{{ item.badge }}</span>
                      <span class="sr-only">, {{ item.badge }} waiting</span>
                    </template>
                  </NuxtLink>
                </DropdownMenuItem>
              </template>
            </AppDropdownMenuContent>
          </DropdownMenu>
        </div>

        <!-- Every tab and More, laid out but never seen: what the row is fitted from. -->
        <div class="app-strip__ghost-clip" aria-hidden="true">
          <div ref="ghost" class="app-strip__ghost">
            <span v-for="item in items" :key="item.id" class="app-strip__item">
              <span>{{ item.label }}</span>
              <span v-if="item.badge" class="app-strip__count">{{ item.badge }}</span>
            </span>
            <span class="app-strip__item app-strip__more">
              <span>More</span>
              <span v-if="totalBadge" class="app-strip__count">{{ totalBadge }}</span>
              <span class="app-strip__chevron" />
            </span>
          </div>
        </div>
      </div>
    </div>
  </nav>
</template>

<style scoped>
/* The More menu's group headings: read as a title over its links, never as one. */
.app-strip__group {
  margin: 0.375rem -0.25rem 0.125rem;
  padding: 0.625rem 0.75rem 0.25rem;
  border-top: 1px solid var(--theme-border-light);
  color: var(--theme-text-muted);
  font-size: 0.65rem;
  font-weight: 600;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  pointer-events: none;
}
.app-strip__group:first-child {
  margin-top: 0;
  padding-top: 0.375rem;
  border-top: 0;
}
/* Floating: no band, the tabs are glass over the page, on the page's column.
   Under the top bar (z 40), over the page. Stuck, it carries the bar's
   scroll-edge fade (.lg-edge, earnest-ui.css) for both rows. */
.app-strip {
  position: sticky;
  top: var(--app-nav-h, 4rem);
  z-index: 30;
  flex: none;
  margin-top: 0.75rem;
  padding-block: 0.25rem;
}
.app-strip__row {
  position: relative;
  display: flex;
  align-items: center;
  min-width: 0;
}
.app-strip__track {
  position: relative;
  display: inline-flex;
  align-items: center;
  min-width: 0;
  padding: 4px;
  border-radius: 999px;
}
.app-strip__item {
  position: relative;
  z-index: 1;
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 0.375rem;
  min-height: 36px;
  padding-inline: 0.875rem;
  border-radius: 999px;
  font-size: var(--text-sm);
  font-weight: 500;
  white-space: nowrap;
  color: var(--theme-text-tertiary);
  transition:
    color var(--motion-fast, 160ms) ease,
    background-color var(--motion-fast, 160ms) ease;
}
.app-strip__item:hover,
.app-strip__item[data-state="open"],
.app-strip__item--on {
  color: var(--theme-text-primary);
}
/* Inside the glass every label is full ink (earnest-ui.css .lg), so colour no
   longer marks hover or an open More: a soft wash of the ink does, under the
   lit tab's own thumb, and always lighter than it, so a hovered tab never
   passes for the page you are on. */
.app-strip__item:hover:not(.app-strip__item--on) {
  background-color: color-mix(in srgb, var(--theme-text-primary) 4%, transparent);
}
.app-strip__item[data-state="open"] {
  background-color: color-mix(in srgb, var(--theme-text-primary) 5%, transparent);
}
/* The ring inside the cell: offset outward it lay on the capsule's rim. */
.app-strip__item:focus-visible {
  outline: 2px solid var(--theme-accent-primary);
  outline-offset: -2px;
}
/* Things waiting on you, not a total: a pill in the app's accent, so it reads
   as a badge beside the label. The ink stays the text's own, legible on any accent. */
.app-strip__count {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  min-width: 1.25rem;
  height: 1.25rem;
  padding-inline: 0.375rem;
  border-radius: 999px;
  background-color: color-mix(in srgb, hsl(var(--app-accent-h) var(--app-accent-s) var(--app-accent-l)) var(--_wash, 26%), transparent);
  font-size: var(--text-xs);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  color: var(--theme-text-primary);
}
/* On the dark glass the same wash all but vanished. */
:global(.dark .app-strip__count) {
  --_wash: 45%;
}
.app-strip__more {
  margin-left: 0.25rem;
}
.app-strip__chevron {
  width: 0.875rem;
  height: 0.875rem;
  transition: rotate var(--motion-fast, 160ms) ease;
}
.app-strip__more[data-state="open"] .app-strip__chevron {
  rotate: 180deg;
}
/* The person's accent, washed over the elevated ground. Tint off leaves the ground. */
.app-strip__thumb {
  --_accent: hsl(var(--app-accent-h) var(--app-accent-s) var(--app-accent-l));
  --_ground: var(--theme-bg-tertiary);
  position: absolute;
  top: 4px;
  bottom: 4px;
  left: 0;
  border-radius: 999px;
  background: linear-gradient(
    to bottom,
    color-mix(in srgb, var(--_accent) calc(10% * var(--glass-tint, 1)), var(--_ground)),
    color-mix(in srgb, var(--_accent) calc(28% * var(--glass-tint, 1)), var(--_ground))
  );
  pointer-events: none;
}
/* Dark, with Tint off, the tertiary ground sat as bright as an open More's
   wash: the two read as twins. A tenth of the ink lifts the lit tab clear. */
:global(.dark .app-strip__thumb) {
  --_ground: color-mix(in srgb, var(--theme-text-primary) 10%, var(--theme-bg-tertiary));
}
.app-strip__thumb--settled {
  transition:
    transform 400ms var(--spring),
    width 400ms var(--spring),
    opacity 200ms ease;
}
.app-strip__ghost-clip {
  position: absolute;
  inset: 0 0 auto;
  height: 0;
  overflow: hidden;
  visibility: hidden;
}
.app-strip__ghost {
  display: flex;
  width: max-content;
}
/* A finger needs 44px; a pointer keeps the compact row. */
@media (pointer: coarse) {
  .app-strip__item {
    min-height: 44px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .app-strip__thumb--settled {
    transition: opacity 120ms ease;
  }
}
</style>
